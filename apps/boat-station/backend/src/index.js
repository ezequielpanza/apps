import {legacyPbkdf2Sha256} from './password-kdf.js';

export class StationState {
  constructor(state, env) { this.state = state; this.env = env; this.snapshotSchemaReady = false; }

  ensureSnapshotSchema() {
    if (this.snapshotSchemaReady) return;
    this.state.storage.sql.exec("CREATE TABLE IF NOT EXISTS snapshots (time_ms INTEGER NOT NULL, record_type TEXT NOT NULL, source_key TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL, provenance_json TEXT NOT NULL, completeness TEXT NOT NULL, received_at INTEGER NOT NULL, PRIMARY KEY (time_ms, record_type, source_key))");
    this.state.storage.sql.exec("CREATE INDEX IF NOT EXISTS snapshots_by_received_at ON snapshots(received_at)");
    this.snapshotSchemaReady = true;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname.endsWith('/boat-client-presence')) {
      const body = await request.json().catch(() => null), clientId = String(body?.clientId || ''), clientName = String(body?.clientName || 'Boat Station Client');
      if (!routeStationId(url.pathname) || !/^[A-Za-z0-9_.:-]{8,120}$/.test(clientId)) return json({error: 'invalid client identity'}, 400);
      const now = Date.now(), clients = (await this.state.storage.get('clients')) || {};
      for (const [id, client] of Object.entries(clients)) if (now - Number(client?.lastSeen || 0) > 120000) delete clients[id];
      clients[clientId] = {name: clientName.slice(0, 80), lastSeen: now};
      await this.state.storage.put('clients', clients);
      const lastPublishRequestAt = Number(await this.state.storage.get('dashboardPublishRequestAt')) || 0;
      if (now - lastPublishRequestAt >= 30000) {
        const commands = (await this.state.storage.get('commands')) || [];
        commands.push({id: crypto.randomUUID(), command: 'station.live.request', payload: {clientId, requestedAt: now}, createdAt: now});
        while (commands.length > 50) commands.shift();
        await this.state.storage.put('commands', commands);
        await this.state.storage.put('dashboardPublishRequestAt', now);
      }
      return json({ok: true});
    }
    if (request.method === 'GET' && url.pathname.endsWith('/boat-association')) {
      const stationId = routeStationId(url.pathname), token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || url.searchParams.get('token') || '';
      const storedToken = await this.state.storage.get('token');
      if (!stationId || !storedToken || token !== storedToken) return json({error: 'unauthorized'}, 401);
      const storedBoatId = await this.state.storage.get('boatId'), explicit = await this.state.storage.get('boatAssociationExplicit') === true;
      const linked = explicit || !!storedBoatId && storedBoatId !== stationId;
      return json({ok: true, stationId, linked, boatId: linked ? storedBoatId : null, boatName: linked ? String(await this.state.storage.get('associatedBoatName') || '') : ''});
    }
    if (request.method === 'POST' && url.pathname.endsWith('/boat-association/invite')) {
      const body = await request.json().catch(() => null);
      const stationId = routeStationId(url.pathname), boatId = String(body?.boatId || '').trim(), token = String(body?.stationToken || '').trim();
      if (!stationId || !/^[A-Za-z0-9_-]{1,120}$/.test(boatId) || !/^pc-[A-Z0-9]{16}$/.test(token) || stationId !== 'bs-' + token.slice(3)) return json({error: 'invalid station association'}, 400);
      const existingToken = await this.state.storage.get('token');
      if (existingToken && existingToken !== token) return json({error: 'station token does not match'}, 409);
      await this.state.storage.put('token', token);
      // An explicitly redeemed, one-time Boat invitation may move this station
      // to another Boat; existing rows in its previous Boat remain untouched.
      await this.state.storage.put('boatId', boatId);
      const boatName = String(body?.boatName || '').trim().slice(0, 80);
      await this.state.storage.put('associatedBoatName', boatName);
      await this.state.storage.put('boatAssociationExplicit', true);
      const current = await this.state.storage.get('state');
      if (this.env.BOATS) {
        const currentSnapshot = current?.snapshot && typeof current.snapshot === 'object' ? current.snapshot : {};
        const currentTelemetry = currentSnapshot.telemetry && typeof currentSnapshot.telemetry === 'object' ? currentSnapshot.telemetry : currentSnapshot;
        const stationName = String(currentTelemetry.stationName || current?.boatName || body?.stationName || 'Station').trim().slice(0, 80);
        const snapshot = {...currentSnapshot, telemetry: {...currentTelemetry, stationName}};
        try {
          const id = this.env.BOATS.idFromName(boatId);
          await this.env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/live', {
            method: 'POST', headers: {'content-type': 'application/json'},
            body: JSON.stringify({boatId, stationId, updatedAt: current?.updatedAt || Date.now(), boatName: current?.boatName || stationName, version: current?.version || null, snapshot})
          }));
        } catch { /* The next station snapshot will retry the additive live mirror. */ }
      }
      return json({ok: true, boatId, boatName, stationId});
    }
    if (request.method === 'POST' && url.pathname.endsWith('/internal/disconnect')) {
      const stationId = routeStationId(url.pathname), body = await request.json().catch(() => null), expectedBoatId = String(body?.boatId || '').trim();
      if (!stationId || !/^[A-Za-z0-9_-]{1,120}$/.test(expectedBoatId)) return json({error: 'invalid station or Boat identity'}, 400);
      const currentBoatId = String(await this.state.storage.get('boatId') || stationId);
      if (currentBoatId !== expectedBoatId) return json({error: 'station is no longer linked to this Boat'}, 409);
      await this.state.storage.put('boatId', stationId);
      await this.state.storage.put('boatAssociationExplicit', false);
      await this.state.storage.delete('associatedBoatName');
      return json({ok: true, stationId, boatId: expectedBoatId});
    }
    if (request.method === 'POST' && url.pathname.endsWith('/boat-association')) {
      const associationToken = this.env.BOAT_ASSOCIATION_TOKEN;
      const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] || '';
      if (!associationToken) return json({error: 'boat association is not configured'}, 503);
      if (!bearer || bearer !== associationToken) return json({error: 'unauthorized'}, 401);
      const stationId = routeStationId(url.pathname);
      const body = await request.json().catch(() => null);
      const boatId = String(body?.boatId || '').trim();
      if (!stationId || !/^[A-Za-z0-9_-]{1,120}$/.test(boatId)) return json({error: 'invalid boatId'}, 400);
      await this.state.storage.put('boatId', boatId);
      await this.state.storage.put('boatAssociationExplicit', true);
      const boatName = String(body?.boatName || '').trim().slice(0, 80);
      if (boatName) await this.state.storage.put('associatedBoatName', boatName);
      return json({ok: true, stationId, boatId, boatName: String(await this.state.storage.get('associatedBoatName') || '')});
    }
    const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || url.searchParams.get('token') || '';
    let storedToken = await this.state.storage.get('token');

    if (request.method === 'POST' && url.pathname.endsWith('/state')) {
      const rawBody = await request.text(), body = JSON.parse(rawBody);
      const sourcePayloadBytes = new TextEncoder().encode(rawBody).byteLength;
      if (!body || !body.token) return json({error: 'missing token'}, 400);
      if (storedToken && storedToken !== body.token) return json({error: 'unauthorized'}, 401);
      if (!storedToken) await this.state.storage.put('token', body.token);
      const snapshot = stripSnapshotHistory(body.snapshot || {});
      const record = {updatedAt: Date.now(), boatName: body.boatName || 'Boat Station', snapshot, version: body.version || null};
      await this.state.storage.put('state', record);
      const stationId = routeStationId(url.pathname);
      let boatId = await this.state.storage.get('boatId');
      if (!boatId && stationId) {
        boatId = stationId;
        await this.state.storage.put('boatId', boatId);
      }
      if (boatId && stationId) {
        if (!this.env.BOATS) return json({error: 'station state saved but Boat live mirror is unavailable', code: 'boat_mirror_unavailable', stationId, boatId, updatedAt: record.updatedAt}, 503);
        try {
          const id = this.env.BOATS.idFromName(boatId);
          const mirror = await this.env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/live', {
            method: 'POST', headers: {'content-type': 'application/json'},
            body: JSON.stringify({boatId, stationId, updatedAt: record.updatedAt, boatName: record.boatName, version: record.version, sourcePayloadBytes, snapshot})
          }));
          if (!mirror.ok) return json({error: 'station state saved but Boat live mirror rejected the snapshot', code: 'boat_mirror_rejected', stationId, boatId, mirrorStatus: mirror.status, updatedAt: record.updatedAt}, 503);
        } catch (error) {
          console.error('Boat live mirror failed', {stationId, boatId, error: String(error?.message || error).slice(0, 180)});
          return json({error: 'station state saved but Boat live mirror failed', code: 'boat_mirror_failed', stationId, boatId, updatedAt: record.updatedAt}, 503);
        }
      }
      return json({ok: true, updatedAt: record.updatedAt});
    }

    const isFullSnapshotSync = request.method === 'POST' && url.pathname.endsWith('/snapshots');
    const isBatteryHistoryImport = request.method === 'POST' && url.pathname.endsWith('/snapshot-imports/battery-history');
    if (!storedToken && isFullSnapshotSync && token) {
      storedToken = token;
      await this.state.storage.put('token', storedToken);
    }
    if (isBatteryHistoryImport) {
      // Historical import is a server-to-server operation. Never authorize it
      // with the station pairing token, which is also held by client apps.
      const importToken = this.env.SNAPSHOT_IMPORT_TOKEN;
      const authorization = request.headers.get('authorization') || '';
      const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || '';
      if (!importToken) return json({error: 'snapshot import is not configured'}, 503);
      if (!bearer || bearer !== importToken) return json({error: 'unauthorized'}, 401);
    } else if (!storedToken || token !== storedToken) {
      return json({error: 'unauthorized'}, 401);
    }

    if (isFullSnapshotSync || isBatteryHistoryImport) {
      const body = await request.json().catch(() => null);
      const existingBoatId = await this.state.storage.get('boatId');
      const identity = resolveSnapshotIdentity(body, url.pathname, existingBoatId);
      if (!identity) return json({error: 'stationId must match the route and boatId must be valid'}, 400);
      if (isBatteryHistoryImport && !body?.boatId) return json({error: 'boatId is required for historical import'}, 400);
      if (!existingBoatId) await this.state.storage.put('boatId', identity.boatId);
      const forwardBody = {...body, ...identity};
      return forwardBoatSnapshotRequest(this.env.BOATS, isBatteryHistoryImport ? '/snapshot-imports/battery-history' : '/snapshots', forwardBody);
    }

    if (request.method === 'GET' && url.pathname.endsWith('/state')) {
      const clientId = url.searchParams.get('clientId');
      const clientName = url.searchParams.get('clientName') || 'Remote';
      if (clientId) {
        const clients = (await this.state.storage.get('clients')) || {};
        clients[clientId] = {name: clientName, lastSeen: Date.now()};
        for (const [id, client] of Object.entries(clients)) if (Date.now() - client.lastSeen > 120000) delete clients[id];
        await this.state.storage.put('clients', clients);
      }
      return json(stripSnapshotHistory((await this.state.storage.get('state')) || {updatedAt: 0, boatName: 'Boat Station', snapshot: {}}));
    }

    if (request.method === 'POST' && url.pathname === '/internal/live-interval') {
      const body = await request.json().catch(() => null), intervalSeconds = Number(body?.intervalSeconds);
      if (![5,10,30,60].includes(intervalSeconds)) return json({error:'invalid interval'},400);
      const commands = (await this.state.storage.get('commands')) || [], commandId = crypto.randomUUID();
      commands.push({id:commandId,command:'station.live.interval',payload:{intervalSeconds,commandId},createdAt:Date.now()});
      while(commands.length>50) commands.shift();
      await this.state.storage.put('commands',commands);
      return json({ok:true,commandId});
    }
    if (request.method === 'POST' && url.pathname === '/internal/snapshot-backfill') {
      const body = await request.json().catch(() => null), requestId = String(body?.requestId || ''), hours = Number(body?.hours);
      if (!/^[A-Za-z0-9-]{16,64}$/.test(requestId) || ![24,168].includes(hours)) return json({error:'invalid backfill request'},400);
      const commands = (await this.state.storage.get('commands')) || [];
      commands.push({id:requestId,command:'station.snapshots.backfill',payload:{requestId,hours},createdAt:Date.now()});
      while(commands.length>50) commands.shift();
      await this.state.storage.put('commands',commands);
      return json({ok:true,requestId});
    }
    if (request.method === 'POST' && /\/snapshot-backfill\/[A-Za-z0-9-]{16,64}\/result$/.test(url.pathname)) {
      const token = request.headers.get('authorization')?.match(/^Bearer\s+([a-f0-9]{64})$/i)?.[1] || '';
      const storedToken = await this.state.storage.get('token');
      if (!storedToken || storedToken !== token) return json({error:'unauthorized'},401);
      const body=await request.json().catch(()=>null), routeMatch=url.pathname.match(/\/snapshot-backfill\/([A-Za-z0-9-]{16,64})\/result$/), requestId=String(body?.requestId||routeMatch?.[1]||''), stationId=routeStationId(url.pathname), boatId=await this.state.storage.get('boatId');
      if (!/^[A-Za-z0-9-]{16,64}$/.test(requestId) || !stationId || !boatId || !this.env.BOATS) return json({error:'invalid result'},400);
      const id=this.env.BOATS.idFromName(boatId);
      return this.env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/stations/snapshot-backfill-result',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,stationId,ok:body?.ok===true,uploadedCount:Math.max(0,Number(body?.uploadedCount)||0),error:String(body?.error||'').slice(0,240)})}));
    }
    if (url.pathname.endsWith('/commands')) {
      if (request.method === 'POST') {
        const body = await request.json();
        const command = String(body?.command || '');
        // TTS payloads are spoken by the server Core with its locally configured alarm voice.
        const allowed = ['system.refresh', 'gps.new', 'gps.resume', 'gps.stop', 'gps.clear', 'gps.import', 'gps.anchor.command', 'gps.anchor.settings', 'battery.scan', 'battery.add', 'battery.remove', 'battery.renameBank', 'battery.edit', 'battery.diagnostics.exportCsv', 'battery.diagnostics.query', 'battery.history.insertEstimated', 'battery.history.writeFields', 'battery.chargeCalculation', 'battery.currentHistoryColor', 'battery.bankHistoryColor', 'gps.history.settings', 'gps.vessel.settings', 'boatStatus.adjustHeading', 'boatStatus.action', 'audio.tts.speak'];
        if (!allowed.includes(command)) return json({error: 'invalid command'}, 400);
        const commands = (await this.state.storage.get('commands')) || [];
        commands.push({id: crypto.randomUUID(), command, payload: body?.payload ?? null, createdAt: Date.now()});
        while (commands.length > 50) commands.shift();
        await this.state.storage.put('commands', commands);
        return json({ok: true});
      }
      if (request.method === 'GET') {
        const commands = (await this.state.storage.get('commands')) || [];
        if (url.searchParams.get('consumer') === 'live-interval') {
          const intervalCommands = [], remainingCommands = [];
          for (const item of commands) {
            if (item?.command === 'station.live.interval' || item?.command === 'station.live.request') intervalCommands.push(item);
            else remainingCommands.push(item);
          }
          await this.state.storage.put('commands', remainingCommands);
          return json({commands: intervalCommands});
        }
        if (url.searchParams.get('consumer') === 'tts') {
          const ttsCommands = [];
          const remainingCommands = [];
          for (const item of commands) {
            if (item?.command === 'audio.tts.speak') ttsCommands.push(item);
            else remainingCommands.push(item);
          }
          await this.state.storage.put('commands', remainingCommands);
          return json({commands: ttsCommands});
        }
        await this.state.storage.put('commands', []);
        return json({commands});
      }
    }

    const diagnosticRoute = url.pathname.match(/\/diagnostics\/([A-Za-z0-9-]{16,64})(?:\/(result))?$/);
    if (diagnosticRoute) return this.handleDiagnosticQuery(request, diagnosticRoute[1], diagnosticRoute[2] || "");

    const exportRoute = url.pathname.match(/\/exports\/([A-Za-z0-9-]+)(?:\/(chunks\/(\d+)|complete|error|file))?$/);
    if (exportRoute) return this.handleExport(request, exportRoute);

    if (request.method === 'GET' && url.pathname.endsWith('/clients')) {
      const clients = (await this.state.storage.get('clients')) || {};
      const now = Date.now();
      const active = Object.entries(clients).filter(([, client]) => now - client.lastSeen <= 30000).map(([id, client]) => ({id, ...client}));
      return json({clients: active, count: active.length});
    }
    return json({error: 'not found'}, 404);
  }

  async handleDiagnosticQuery(request, requestId, action) {
    const metaKey = `diagnostic-query-meta:${requestId}`;
    const resultKey = `diagnostic-query-result:${requestId}`;
    if (request.method === "POST" && !action) {
      const body = await request.json();
      if (body?.action !== "request") return json({error: "invalid diagnostic query action"}, 400);
      const from = Number(body.from), to = Number(body.to), offset = Number(body.offset || 0), limit = Number(body.limit || 100);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return json({error: "invalid range or page size"}, 400);
      const existing = await this.state.storage.get(metaKey);
      if (existing) return json(existing);
      const oldQueries = await this.state.storage.list({prefix: "diagnostic-query-meta:"});
      for (const [key, old] of oldQueries) if (Date.now() - Number(old?.createdAt || 0) > 15 * 60 * 1000) {
        const oldId = key.slice("diagnostic-query-meta:".length);
        await this.state.storage.delete(key);
        await this.state.storage.delete(`diagnostic-query-result:${oldId}`);
      }
      const meta = {requestId, status: "pending", from, to, offset, limit, createdAt: Date.now()};
      await this.state.storage.put(metaKey, meta);
      const commands = (await this.state.storage.get("commands")) || [];
      commands.push({id: crypto.randomUUID(), command: "battery.diagnostics.query", payload: {requestId, from, to, offset, limit}, createdAt: Date.now()});
      while (commands.length > 50) commands.shift();
      await this.state.storage.put("commands", commands);
      return json(meta);
    }
    const meta = await this.state.storage.get(metaKey);
    if (!meta) return json({error: "diagnostic query not found"}, 404);
    if (request.method === "POST" && action === "result") {
      if (meta.status !== "pending") return json({error: "diagnostic query is no longer pending"}, 409);
      const body = await request.json();
      const encoded = JSON.stringify(body?.result ?? {});
      if (new TextEncoder().encode(encoded).byteLength > 80000) return json({error: "diagnostic page exceeds the transfer limit"}, 413);
      meta.status = body?.ok && !body?.result?.error ? "ready" : "error";
      meta.message = meta.status === "error" ? String(body?.result?.error || "The station could not read its diagnostic database.").slice(0, 240) : "";
      meta.completedAt = Date.now();
      await this.state.storage.put(resultKey, body?.result ?? {});
      await this.state.storage.put(metaKey, meta);
      return json({ok: true, status: meta.status});
    }
    if (request.method === "GET" && !action) {
      const result = meta.status === "ready" ? await this.state.storage.get(resultKey) : null;
      const response = {...meta, result};
      if (meta.status !== "pending") {
        await this.state.storage.delete(metaKey);
        await this.state.storage.delete(resultKey);
      }
      return json(response);
    }
    return json({error: "method not allowed"}, 405);
  }

  async handleExport(request, match) {
    const [, id, action, chunkIndexRaw] = match;
    const metaKey = 'export-meta:' + id;
    const chunkKey = index => 'export:' + id + ':' + index;

    if (!action && request.method === 'POST') {
      const body = await request.json();
      if (body?.action !== 'create') return json({error: 'invalid export action'}, 400);
      await this.cleanupExports();
      const existing = await this.state.storage.get(metaKey);
      if (existing) return json(existing);
      const active = await this.state.storage.list({prefix: 'export-meta:'});
      if ([...active.values()].some(item => item.status === 'pending')) return json({error: 'another export is already running'}, 409);
      let filename = String(body.filename || 'BoatStation-diagnostico-baterias.csv').replace(/[^A-Za-z0-9._-]/g, '_');
      if (!filename.endsWith('.csv')) filename += '.csv';
      const meta = {id, filename, status: 'pending', createdAt: Date.now(), chunkCount: 0, size: 0};
      await this.state.storage.put(metaKey, meta);
      return json(meta);
    }

    const meta = await this.state.storage.get(metaKey);
    if (!meta) return json({error: 'export not found'}, 404);
    if (!action && request.method === 'GET') return json(meta);

    if (action?.startsWith('chunks/') && request.method === 'POST') {
      if (meta.status !== 'pending') return json({error: 'export is not accepting data'}, 409);
      const index = Number(chunkIndexRaw);
      if (!Number.isSafeInteger(index) || index !== meta.chunkCount) return json({error: 'unexpected chunk index'}, 409);
      const bytes = await request.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > 65536) return json({error: 'chunk size must be between 1 and 65536 bytes'}, 413);
      await this.state.storage.put(chunkKey(index), new Uint8Array(bytes));
      meta.chunkCount += 1;
      meta.size += bytes.byteLength;
      await this.state.storage.put(metaKey, meta);
      return json({ok: true, chunkCount: meta.chunkCount, size: meta.size});
    }

    if (action === 'complete' && request.method === 'POST') {
      if (meta.status !== 'pending') return json({error: 'export is not pending'}, 409);
      const body = await request.json();
      if (Number(body?.chunkCount) !== meta.chunkCount || Number(body?.size) !== meta.size) return json({error: 'export length does not match uploaded data'}, 400);
      meta.status = 'ready';
      meta.readyAt = Date.now();
      await this.state.storage.put(metaKey, meta);
      return json(meta);
    }

    if (action === 'error' && request.method === 'POST') {
      if (meta.status !== 'pending') return json({error: 'export is not pending'}, 409);
      const body = await request.json();
      meta.status = 'error';
      meta.message = String(body?.message || 'La estación no pudo generar el CSV.').slice(0, 180);
      meta.updatedAt = Date.now();
      await this.state.storage.put(metaKey, meta);
      return json(meta);
    }

    if (action === 'file' && request.method === 'GET') {
      if (meta.status !== 'ready') return json({error: 'export is not ready'}, 409);
      const storage = this.state.storage;
      let index = 0;
      const stream = new ReadableStream({
        async pull(controller) {
          if (index >= meta.chunkCount) { controller.close(); return; }
          try {
            const value = await storage.get(chunkKey(index++));
            if (!value) throw new Error('missing export chunk');
            controller.enqueue(value instanceof Uint8Array ? value : new Uint8Array(value));
          } catch (error) { controller.error(error); }
        }
      });
      return new Response(stream, {status: 200, headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="' + meta.filename + '"',
        'content-length': String(meta.size),
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
        'access-control-expose-headers': 'Content-Disposition'
      }});
    }

    if (!action && request.method === 'DELETE') {
      await this.deleteExport(id, meta);
      return json({ok: true});
    }
    return json({error: 'not found'}, 404);
  }

  async cleanupExports() {
    const now = Date.now();
    const items = await this.state.storage.list({prefix: 'export-meta:'});
    for (const [key, meta] of items) {
      const age = now - Number(meta?.createdAt || 0);
      if (age <= 6 * 60 * 60 * 1000 && !(meta?.status === 'pending' && age > 30 * 60 * 1000)) continue;
      const id = key.slice('export-meta:'.length);
      await this.deleteExport(id, meta);
    }
  }

  async deleteExport(id, meta) {
    const keys = ['export-meta:' + id];
    const count = Math.max(0, Math.min(100000, Number(meta?.chunkCount) || 0));
    for (let index = 0; index < count; index++) keys.push('export:' + id + ':' + index);
    await this.state.storage.delete(keys);
  }
}

export class BoatSnapshots {
  constructor(state, env) { this.state = state; this.env = env; this.schemaReady = false; }

  ensureSchema() {
    if (this.schemaReady) return;
    this.state.storage.sql.exec("CREATE TABLE IF NOT EXISTS snapshots (time_ms INTEGER NOT NULL, station_id TEXT NOT NULL, record_type TEXT NOT NULL, source_key TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL, provenance_json TEXT NOT NULL, completeness TEXT NOT NULL, received_at INTEGER NOT NULL, PRIMARY KEY (time_ms, station_id, record_type, source_key))");
    this.state.storage.sql.exec("CREATE INDEX IF NOT EXISTS snapshots_by_time ON snapshots(time_ms)");
    this.state.storage.sql.exec("CREATE INDEX IF NOT EXISTS snapshots_by_station_time ON snapshots(station_id, time_ms)");
    this.schemaReady = true;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/sessions/create') {
      const body = await request.json().catch(() => null);
      const token = String(body?.token || '');
      const expiresAt = Number(body?.expiresAt);
      const role = String(body?.role || '');
      if (!/^[a-f0-9]{64}$/.test(token) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || !['dashboard', 'client'].includes(role)) return json({error: 'invalid session'}, 400);
      const tokenHash = await sha256Hex(token);
      await this.state.storage.put('session:' + tokenHash, {role, clientId: String(body?.clientId || ''), clientName: String(body?.clientName || ''), boatName: String(body?.boatName || ''), expiresAt});
      return json({ok: true});
    }
    if (request.method === 'POST' && url.pathname === '/sessions/revoke') {
      const token = request.headers.get('authorization')?.match(/^Bearer\s+([a-f0-9]{64})$/i)?.[1] || '';
      if (!token) return json({error: 'unauthorized'}, 401);
      const tokenHash = await sha256Hex(token), session = await this.state.storage.get('session:' + tokenHash);
      if (!session) return json({ok: true});
      await this.state.storage.delete('session:' + tokenHash);
      if (session.clientId) await this.state.storage.delete('client:' + session.clientId);
      return json({ok: true});
    }
    if (request.method === 'POST' && url.pathname === '/invites/create') {
      const session = await this.sessionFor(request);
      if (session?.role !== 'dashboard') return json({error: 'unauthorized'}, 401);
      const body = await request.json().catch(() => null), role = String(body?.role || ''), boatId = String(body?.boatId || '');
      if (!['station', 'client'].includes(role) || !/^[A-Za-z0-9_-]{1,120}$/.test(boatId)) return json({error: 'role or boatId is invalid'}, 400);
      const secret = randomHex(24), inviteHash = await sha256Hex(secret), expiresAt = Date.now() + 10 * 60 * 1000;
      const boatName = String(session.boatName || '').trim().slice(0, 80);
      await this.state.storage.put('invite:' + inviteHash, {role, boatName, expiresAt, createdAt: Date.now(), usedAt: 0, redeeming: false});
      return json({ok: true, code: 'BSI1.' + boatId + '.' + secret, role, boatName, expiresAt});
    }
    if (request.method === 'POST' && url.pathname === '/invites/redeem') {
      const body = await request.json().catch(() => null);
      const match = String(body?.code || '').match(/^BSI1\.([A-Za-z0-9_-]{1,120})\.([a-f0-9]{48})$/);
      const role = String(body?.role || '');
      if (!match || !['station', 'client'].includes(role)) return json({error: 'Código de invitación inválido.'}, 400);
      const boatId = match[1], secret = match[2], inviteHash = await sha256Hex(secret), key = 'invite:' + inviteHash;
      if (body?.boatId && body.boatId !== boatId) return json({error: 'Boat mismatch'}, 400);
      const invite = await this.state.storage.get(key);
      if (!invite || invite.role !== role || invite.usedAt || invite.expiresAt <= Date.now() || invite.redeeming) return json({error: 'La invitación venció, ya se usó o no corresponde a este tipo de dispositivo.'}, 410);
      invite.redeeming = true;
      await this.state.storage.put(key, invite);
      if (role === 'station') {
        const stationId = String(body?.stationId || ''), stationToken = String(body?.stationToken || '');
        if (!this.env.STATIONS || !/^bs-[A-Z0-9]{16}$/.test(stationId) || !/^pc-[A-Z0-9]{16}$/.test(stationToken) || stationId !== 'bs-' + stationToken.slice(3)) {
          invite.redeeming = false; await this.state.storage.put(key, invite);
          return json({error: 'Identidad de estación inválida.'}, 400);
        }
        const stationObjectId = this.env.STATIONS.idFromName(stationId);
        const response = await this.env.STATIONS.get(stationObjectId).fetch(new Request('https://station.internal/api/station/' + encodeURIComponent(stationId) + '/boat-association/invite', {
          method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({boatId, boatName: String(invite.boatName || ''), stationName: String(body?.stationName || 'Station'), stationToken})
        }));
        if (!response.ok) {
          invite.redeeming = false; await this.state.storage.put(key, invite);
          return json({error: 'No se pudo asociar la estación existente. La invitación sigue disponible.'}, response.status);
        }
        invite.usedAt = Date.now(); invite.stationId = stationId; invite.redeeming = false; await this.state.storage.put(key, invite);
        return json({ok: true, role, boatId, boatName: String(invite.boatName || ''), stationId});
      }
      const clientId = String(body?.clientId || ''), clientName = String(body?.clientName || 'Boat Station Client').slice(0, 80);
      if (!/^[A-Za-z0-9_.:-]{8,120}$/.test(clientId)) {
        invite.redeeming = false; await this.state.storage.put(key, invite);
        return json({error: 'Identidad de cliente inválida.'}, 400);
      }
      const clientToken = randomHex(32), expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000, tokenHash = await sha256Hex(clientToken);
      await this.state.storage.put('session:' + tokenHash, {role: 'client', clientId, clientName, expiresAt});
      invite.usedAt = Date.now(); invite.clientId = clientId; invite.redeeming = false; await this.state.storage.put(key, invite);
      return json({ok: true, role, boatId, boatName: String(invite.boatName || ''), clientId, clientToken, expiresAt});
    }
    if (request.method === 'POST' && url.pathname === '/live') {
      const body = await request.json().catch(() => null);
      const identity = validateBoatSource(body);
      if (!identity || !body?.snapshot || typeof body.snapshot !== 'object') return json({error: 'invalid live snapshot'}, 400);
      const stationId = identity.stationId, key = 'live:' + stationId, prior = await this.state.storage.get(key);
      const updatedAt = Number(body.updatedAt) || Date.now(), priorUpdatedAt = Number(prior?.updatedAt) || 0, isNewSnapshot = updatedAt > priorUpdatedAt;
      const sourcePayloadBytes = Number(body.sourcePayloadBytes), snapshotBytes = Number.isSafeInteger(sourcePayloadBytes) && sourcePayloadBytes >= 0 ? sourcePayloadBytes : new TextEncoder().encode(JSON.stringify(body.snapshot)).byteLength;
      const receivedCount = Math.max(0, Number(prior?.receivedCount) || 0) + (isNewSnapshot ? 1 : 0);
      const receivedBytes = Math.max(0, Number(prior?.receivedBytes) || 0) + (isNewSnapshot ? snapshotBytes : 0);
      const receivedSince = Number(prior?.receivedSince) || Date.now();
      const live = updatedAt >= priorUpdatedAt
        ? {stationId, boatName: String(body.boatName || 'Boat Station'), updatedAt, version: body.version || null, snapshot: stripSnapshotHistory(body.snapshot), receivedCount, receivedBytes, receivedSince}
        : prior;
      if (updatedAt >= priorUpdatedAt) await this.state.storage.put(key, live);
      const telemetry = body.snapshot?.telemetry || body.snapshot;
      const sampleTime = Number(telemetry?.time) || updatedAt;
      if (Number.isSafeInteger(Math.floor(sampleTime)) && sampleTime > 0) {
        const payload = JSON.stringify({time: Math.floor(sampleTime), telemetry, boatName: String(body.boatName || 'Boat Station')});
        await this.writeRows([[Math.floor(sampleTime), stationId, 'full', '', payload, JSON.stringify({...identity, source: 'live'}), 'complete']], {completeness: 'complete'});
      }
      const intervalPreference = await this.state.storage.get('live-interval:' + stationId);
      if (intervalPreference?.status === 'pending' && Number(telemetry?.livePublishIntervalSeconds) === Number(intervalPreference.intervalSeconds)) {
        intervalPreference.status = 'applied'; intervalPreference.appliedAt = updatedAt;
        await this.state.storage.put('live-interval:' + stationId, intervalPreference);
      }
      return json({ok: true, snapshotStored: Number.isSafeInteger(Math.floor(sampleTime)) && sampleTime > 0});
    }
    if (request.method === 'POST' && url.pathname === '/stations/counter-reset') {
      const session = await this.sessionFor(request);
      if (session?.role !== 'dashboard') return json({error: 'unauthorized'}, 401);
      const body = await request.json().catch(() => null), stationId = String(body?.stationId || '').trim();
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(stationId)) return json({error: 'invalid station id'}, 400);
      const key = 'live:' + stationId, live = await this.state.storage.get(key);
      if (!live) return json({error: 'station is not linked to this Boat'}, 404);
      const resetAt = Date.now();
      live.receivedCount = 0; live.receivedBytes = 0; live.receivedSince = resetAt;
      await this.state.storage.put(key, live);
      return json({ok: true, stationId, receivedCount: 0, receivedBytes: 0, receivedSince: resetAt});
    }
    if (request.method === 'POST' && url.pathname === '/stations/live-interval') {
      const session = await this.sessionFor(request);
      if (session?.role !== 'dashboard') return json({error: 'unauthorized'}, 401);
      const body = await request.json().catch(() => null), stationId = String(body?.stationId || '').trim(), intervalSeconds = Number(body?.intervalSeconds);
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(stationId) || ![5,10,30,60].includes(intervalSeconds)) return json({error: 'invalid station or interval'}, 400);
      if (!await this.state.storage.get('live:' + stationId)) return json({error: 'station is not linked to this Boat'}, 404);
      if (!this.env.STATIONS) return json({error: 'station storage is not configured'}, 503);
      const stationObjectId = this.env.STATIONS.idFromName(stationId);
      const queued = await this.env.STATIONS.get(stationObjectId).fetch(new Request('https://station.internal/internal/live-interval', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({intervalSeconds})}));
      if (!queued.ok) return queued;
      const command = await queued.json().catch(()=>({}));
      await this.state.storage.put('live-interval:' + stationId, {intervalSeconds, commandId: command.commandId, requestedAt:Date.now(), status:'pending'});
      return json({ok:true,stationId,intervalSeconds,commandId:command.commandId,status:'pending'});
    }
    if (request.method === 'POST' && url.pathname === '/stations/snapshot-backfill') {
      const session=await this.sessionFor(request);
      if(session?.role!=='dashboard')return json({error:'unauthorized'},401);
      const body=await request.json().catch(()=>null),stationId=String(body?.stationId||''),hours=Number(body?.hours);
      if(!/^[A-Za-z0-9_-]{1,120}$/.test(stationId)||![24,168].includes(hours))return json({error:'invalid station or hours'},400);
      if(!await this.state.storage.get('live:'+stationId))return json({error:'station is not linked to this Boat'},404);
      if(!this.env.STATIONS)return json({error:'station storage is not configured'},503);
      const oldRequests=await this.state.storage.list({prefix:'snapshot-backfill:'});
      for(const [oldKey,old] of oldRequests){
        if(Date.now()-Number(old?.createdAt||0)>24*60*60*1000){await this.state.storage.delete(oldKey);continue}
        if(old?.status==='pending'&&old.stationId===stationId&&Number(old.hours)===hours)return json({ok:true,...old,reused:true});
      }
      const requestId=crypto.randomUUID(),createdAt=Date.now(),key='snapshot-backfill:'+requestId;
      const state={requestId,stationId,hours,status:'pending',uploadedCount:0,createdAt};
      await this.state.storage.put(key,state);
      const stationObjectId=this.env.STATIONS.idFromName(stationId);
      const queued=await this.env.STATIONS.get(stationObjectId).fetch(new Request('https://station.internal/internal/snapshot-backfill',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId,hours})}));
      if(!queued.ok){await this.state.storage.delete(key);return queued}
      return json({ok:true,...state});
    }
    if (request.method === 'GET' && url.pathname === '/stations/snapshot-backfill-status') {
      const session=await this.sessionFor(request);
      if(session?.role!=='dashboard')return json({error:'unauthorized'},401);
      const stationId=String(url.searchParams.get('stationId')||''),requestId=String(url.searchParams.get('requestId')||'');
      if(!/^[A-Za-z0-9_-]{1,120}$/.test(stationId)||!/^[A-Za-z0-9-]{16,64}$/.test(requestId))return json({error:'invalid station or request id'},400);
      const state=await this.state.storage.get('snapshot-backfill:'+requestId);
      if(!state||state.stationId!==stationId)return json({error:'backfill request not found'},404);
      return json(state);
    }
    if (request.method === 'POST' && url.pathname === '/stations/snapshot-backfill-result') {
      const body=await request.json().catch(()=>null),requestId=String(body?.requestId||''),stationId=String(body?.stationId||'');
      const key='snapshot-backfill:'+requestId,state=await this.state.storage.get(key);
      if(!state||state.stationId!==stationId)return json({error:'backfill request not found'},404);
      if(state.status!=='pending')return json({ok:true,status:state.status});
      state.status=body?.ok===true?'complete':'failed';state.uploadedCount=Math.max(0,Number(body?.uploadedCount)||0);state.error=String(body?.error||'').slice(0,240);state.completedAt=Date.now();
      await this.state.storage.put(key,state);
      return json({ok:true,status:state.status,uploadedCount:state.uploadedCount});
    }
    if (request.method === 'GET' && url.pathname === '/snapshot-retention') {
      const session=await this.sessionFor(request);
      if(session?.role!=='dashboard')return json({error:'unauthorized'},401);
      const stored=await this.state.storage.get('snapshot-retention-days'),days=stored===undefined||stored===null?7:Number(stored);
      return json({days,options:[7,30,90,365,0]});
    }
    if (request.method === 'POST' && url.pathname === '/snapshot-retention') {
      const session=await this.sessionFor(request);
      if(session?.role!=='dashboard')return json({error:'unauthorized'},401);
      const body=await request.json().catch(()=>null),days=Number(body?.days);
      if(![7,30,90,365,0].includes(days))return json({error:'retention must be 7, 30, 90, 365, or 0 for unlimited'},400);
      const previousValue=await this.state.storage.get('snapshot-retention-days'),previous=previousValue===undefined||previousValue===null?7:Number(previousValue);
      if(previous>0&&(days===0||days>previous)){/* Increasing retention never deletes existing rows. */}
      const isReduction=days>0&&(previous===0||days<previous);
      if(isReduction&&body?.confirmPurge!==true)return json({error:'confirmation required to purge older snapshots'},409);
      let purged=0;
      if(isReduction){
        const cutoff=Date.now()-days*24*60*60*1000;
        this.ensureSchema();
        purged=Number(this.state.storage.sql.exec("SELECT COUNT(*) AS count FROM snapshots WHERE time_ms < ?",cutoff).toArray()[0]?.count)||0;
        this.state.storage.sql.exec("DELETE FROM snapshots WHERE time_ms < ?",cutoff);
      }
      await this.state.storage.put('snapshot-retention-days',days);
      return json({ok:true,days,previous,purged});
    }
    if (request.method === 'POST' && url.pathname === '/stations/disconnect') {
      const session = await this.sessionFor(request);
      if (session?.role !== 'dashboard') return json({error: 'unauthorized'}, 401);
      const body = await request.json().catch(() => null), stationId = String(body?.stationId || '').trim(), boatId = String(body?.boatId || '').trim();
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(stationId) || !/^[A-Za-z0-9_-]{1,120}$/.test(boatId)) return json({error: 'invalid station or Boat identity'}, 400);
      const live = await this.state.storage.get('live:' + stationId);
      if (!live) return json({error: 'station is not linked to this Boat'}, 404);
      if (!this.env.STATIONS) return json({error: 'station storage is not configured'}, 503);
      const stationObjectId = this.env.STATIONS.idFromName(stationId);
      const response = await this.env.STATIONS.get(stationObjectId).fetch(new Request('https://station.internal/api/station/' + encodeURIComponent(stationId) + '/internal/disconnect', {
        method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({boatId})
      }));
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return json({error: result.error || 'could not disconnect station'}, response.status);
      await this.state.storage.delete('live:' + stationId);
      return json({ok: true, stationId});
    }
    if (request.method === 'GET' && url.pathname === '/state') {
      const session = await this.sessionFor(request);
      if (!session || !['dashboard', 'client'].includes(session.role)) return json({error: 'unauthorized'}, 401);
      const liveRows = await this.state.storage.list({prefix: 'live:'});
      const intervalRows = await this.state.storage.list({prefix: 'live-interval:'});
      const stations = [...liveRows.values()].map(row => ({stationId: row.stationId, name: row.boatName, updatedAt: row.updatedAt, telemetry: row.snapshot?.telemetry || row.snapshot || {}, receivedCount: Number(row.receivedCount) || 0, receivedBytes: Number(row.receivedBytes) || 0, receivedSince: Number(row.receivedSince) || 0, liveIntervalPreference: intervalRows.get('live-interval:' + row.stationId) || null})).sort((a, b) => a.name.localeCompare(b.name));
      const clientPresence = ['client', 'dashboard'].includes(session.role) ? {clientId: session.clientId, clientName: session.clientName || 'Boat Station Dashboard'} : null;
      if (clientPresence?.clientId) await this.state.storage.put('client:' + session.clientId, {name: clientPresence.clientName, lastSeen: Date.now()});
      return json({stations, updatedAt: Date.now(), clientPresence});
    }
    if (request.method === 'POST' && url.pathname === '/snapshots') {
      const body = await request.json().catch(() => null);
      const identity = validateBoatSource(body);
      const rows = Array.isArray(body?.snapshots) ? body.snapshots : [];
      if (!identity) return json({error: 'invalid boatId or stationId'}, 400);
      if (!rows.length || rows.length > 500) return json({error: 'snapshots must contain 1 to 500 rows'}, 400);
      const batch = [];
      let totalBytes = 0;
      for (const snapshot of rows) {
        const time = Number(snapshot?.time);
        if (!Number.isSafeInteger(Math.floor(time)) || time <= 0) return json({error: 'invalid snapshot timestamp'}, 400);
        const payload = JSON.stringify(snapshot);
        totalBytes += new TextEncoder().encode(payload).byteLength;
        if (totalBytes > 1024 * 1024) return json({error: 'snapshot batch exceeds 1 MB'}, 413);
        batch.push([Math.floor(time), identity.stationId, 'full', '', payload, JSON.stringify(identity), 'complete']);
      }
      return this.writeRows(batch, {completeness: 'complete'});
    }
    if (request.method === 'POST' && url.pathname === '/snapshot-imports/battery-history') {
      const body = await request.json().catch(() => null);
      const identity = validateBoatSource(body);
      const rows = Array.isArray(body?.records) ? body.records : [];
      if (!identity) return json({error: 'invalid boatId or stationId'}, 400);
      if (!rows.length || rows.length > 500) return json({error: 'records must contain 1 to 500 rows'}, 400);
      const batch = [];
      let totalBytes = 0;
      for (const row of rows) {
        const time = Number(row?.time);
        const sourceKey = String(row?.sourceKey || 'bank').slice(0, 120);
        if (!Number.isSafeInteger(Math.floor(time)) || time <= 0 || !row?.fields || typeof row.fields !== 'object' || Array.isArray(row.fields)) return json({error: 'invalid partial battery-history record'}, 400);
        const payload = JSON.stringify({time: Math.floor(time), fields: row.fields});
        const rowProvenance = row.provenance && typeof row.provenance === 'object' && !Array.isArray(row.provenance) ? row.provenance : {};
        const provenance = JSON.stringify({...rowProvenance, ...identity});
        totalBytes += new TextEncoder().encode(payload).byteLength + new TextEncoder().encode(provenance).byteLength;
        if (totalBytes > 1024 * 1024) return json({error: 'snapshot batch exceeds 1 MB'}, 413);
        batch.push([Math.floor(time), identity.stationId, 'battery_history', sourceKey, payload, provenance, 'partial']);
      }
      return this.writeRows(batch, {completeness: 'partial'});
    }
    if (request.method === 'GET' && url.pathname === '/client-module-history') {
      const session = await this.sessionFor(request);
      if (!session || !['dashboard', 'client'].includes(session.role)) return json({error: 'unauthorized'}, 401);
      const module = url.searchParams.get('module') || '';
      const stationId = url.searchParams.get('stationId') || '';
      if (!['batteryHistory', 'seastateHistory'].includes(module)) return json({error: 'unsupported module'}, 400);
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(stationId)) return json({error: 'invalid stationId'}, 400);
      const now = Date.now();
      const since = Number(url.searchParams.get('since') || now - 24 * 60 * 60 * 1000);
      const until = Number(url.searchParams.get('until') || now);
      const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit')) || 500));
      if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || since <= 0 || until < since || until - since > 7 * 24 * 60 * 60 * 1000) return json({error: 'invalid module history range (maximum 7 days)'}, 400);
      this.ensureSchema();
      const recordTypes = module === 'batteryHistory' ? "record_type IN ('full','battery_history')" : "record_type = 'full'";
      const sampleBucketMs = Math.max(1, Math.ceil((until - since) / limit));
      const rows = this.state.storage.sql.exec("SELECT time_ms, record_type, source_key, payload FROM (SELECT time_ms, record_type, source_key, payload, ROW_NUMBER() OVER (PARTITION BY COALESCE(source_key, ''), CAST((time_ms - ?) / ? AS INTEGER) ORDER BY time_ms DESC) AS sample_rank FROM snapshots WHERE time_ms >= ? AND time_ms <= ? AND station_id = ? AND " + recordTypes + ") WHERE sample_rank = 1 ORDER BY time_ms DESC LIMIT ?", since, sampleBucketMs, since, until, stationId, limit).toArray();
      const points = [];
      for (const row of rows) {
        const payload = JSON.parse(row.payload || '{}');
        if (row.record_type === 'battery_history') {
          points.push({time: Number(payload.time) || row.time_ms, sourceKey: row.source_key || '', fields: payload.fields && typeof payload.fields === 'object' ? payload.fields : {}});
          continue;
        }
        const telemetry = payload.telemetry || payload.snapshot?.telemetry || payload.snapshot || payload;
        const history = module === 'batteryHistory' ? telemetry.batteryState?.history : telemetry.boatStatus?.history;
        if (!Array.isArray(history)) continue;
        for (const sample of history) {
          const time = Number(sample?.time);
          if (!Number.isFinite(time) || time < since || time > until) continue;
          if (module === 'batteryHistory') points.push({time, fields: sample});
          else points.push({time, intensity: Number(sample?.intensity)});
        }
      }
      points.sort((a, b) => b.time - a.time);
      return json({module, stationId, since, until, limit, points: points.slice(0, limit), count: Math.min(points.length, limit)});
    }
    if (request.method === 'GET' && url.pathname === '/snapshots') {
      this.ensureSchema();
      const now = Date.now();
      const since = Number(url.searchParams.get('since') || now - 24 * 60 * 60 * 1000);
      const until = Number(url.searchParams.get('until') || now);
      const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit')) || 500));
      const stationId = url.searchParams.get('stationId');
      if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || since <= 0 || until < since || until - since > 7 * 24 * 60 * 60 * 1000) return json({error: 'invalid snapshot range (maximum 7 days)'}, 400);
      const result = stationId
        ? this.state.storage.sql.exec("SELECT time_ms, station_id, record_type, source_key, payload, provenance_json, completeness, received_at FROM snapshots WHERE time_ms >= ? AND time_ms <= ? AND station_id = ? ORDER BY time_ms DESC LIMIT ?", since, until, stationId, limit).toArray()
        : this.state.storage.sql.exec("SELECT time_ms, station_id, record_type, source_key, payload, provenance_json, completeness, received_at FROM snapshots WHERE time_ms >= ? AND time_ms <= ? ORDER BY time_ms DESC LIMIT ?", since, until, limit).toArray();
      const snapshots = result.map(row => ({time: row.time_ms, stationId: row.station_id, recordType: row.record_type, sourceKey: row.source_key, payload: JSON.parse(row.payload), provenance: JSON.parse(row.provenance_json), completeness: row.completeness, receivedAt: row.received_at}));
      return json({snapshots, count: snapshots.length, since, until});
    }
    return json({error: 'not found'}, 404);
  }

  async sessionFor(request) {
    const token = request.headers.get('authorization')?.match(/^Bearer\s+([a-f0-9]{64})$/i)?.[1] || '';
    if (!token) return null;
    const tokenHash = await sha256Hex(token);
    const session = await this.state.storage.get('session:' + tokenHash);
    if (!session || Number(session.expiresAt) <= Date.now()) {
      if (session) await this.state.storage.delete('session:' + tokenHash);
      return null;
    }
    return session;
  }

  async writeRows(batch, response) {
    this.ensureSchema();
    const receivedAt = Date.now();
    let protectedFields = 0;
    for (const [time, stationId, recordType, sourceKey, payload, provenance, completeness] of batch) {
      let nextPayload = payload, nextProvenance = provenance;
      if (recordType === 'battery_history') {
        const existing = this.state.storage.sql.exec("SELECT payload, provenance_json FROM snapshots WHERE time_ms = ? AND station_id = ? AND record_type = ? AND source_key = ?", time, stationId, recordType, sourceKey).toArray()[0];
        if (existing) {
          const merged = mergePartialBatteryHistory(JSON.parse(existing.payload), JSON.parse(existing.provenance_json), JSON.parse(payload), JSON.parse(provenance));
          nextPayload = JSON.stringify(merged.payload);
          nextProvenance = JSON.stringify(merged.provenance);
          protectedFields += merged.protectedFields;
        }
      }
      this.state.storage.sql.exec("INSERT INTO snapshots (time_ms, station_id, record_type, source_key, payload, provenance_json, completeness, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(time_ms, station_id, record_type, source_key) DO UPDATE SET payload=excluded.payload, provenance_json=excluded.provenance_json, completeness=excluded.completeness, received_at=excluded.received_at", time, stationId, recordType, sourceKey, nextPayload, nextProvenance, completeness, receivedAt);
    }
    const storedRetention = await this.state.storage.get('snapshot-retention-days');
    const retentionDays = storedRetention === undefined || storedRetention === null ? 7 : Number(storedRetention);
    if (retentionDays > 0) this.state.storage.sql.exec("DELETE FROM snapshots WHERE time_ms < ?", receivedAt - retentionDays * 24 * 60 * 60 * 1000);
    return json({ok: true, accepted: batch.length, protectedFields, receivedAt, completeness: response.completeness});
  }
}

function mergePartialBatteryHistory(existingPayload, existingProvenance, incomingPayload, incomingProvenance) {
  const existingFields = existingPayload?.fields && typeof existingPayload.fields === 'object' ? existingPayload.fields : {};
  const incomingFields = incomingPayload?.fields && typeof incomingPayload.fields === 'object' ? incomingPayload.fields : {};
  const previousSources = existingProvenance?.fieldSources && typeof existingProvenance.fieldSources === 'object' ? existingProvenance.fieldSources : {};
  const incomingSources = incomingProvenance?.fieldSources && typeof incomingProvenance.fieldSources === 'object' ? incomingProvenance.fieldSources : {};
  const fieldSources = {...previousSources};
  let protectedFields = 0;
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const isValueWrapper = value => isRecord(value) && Object.prototype.hasOwnProperty.call(value, 'value');
  const isEstimate = (value, provenance, path) => {
    if (Object.prototype.hasOwnProperty.call(provenance?.fieldSources || {}, path)) return provenance.fieldSources[path] === 'estimated';
    return value?.estimated === true || provenance?.estimated === true || provenance?.source === 'estimated';
  };
  const seedSources = (value, path) => {
    if (isRecord(value) && !isValueWrapper(value)) {
      for (const [key, child] of Object.entries(value)) seedSources(child, path ? `${path}.${key}` : key);
    } else if (value !== undefined && !Object.prototype.hasOwnProperty.call(fieldSources, path)) {
      fieldSources[path] = isEstimate(value, existingProvenance, path) ? 'estimated' : existingProvenance?.source || 'measured';
    }
  };
  seedSources(existingFields, '');
  const merge = (oldValue, newValue, path) => {
    if (isRecord(oldValue) && isRecord(newValue) && !isValueWrapper(oldValue) && !isValueWrapper(newValue)) {
      const out = {...oldValue};
      for (const [key, value] of Object.entries(newValue)) out[key] = merge(oldValue[key], value, path ? `${path}.${key}` : key);
      return out;
    }
    const oldExists = oldValue !== undefined;
    const newEstimated = isEstimate(newValue, incomingProvenance, path);
    const oldEstimated = oldExists && isEstimate(oldValue, existingProvenance, path);
    const incomingSource = incomingSources[path] || (newEstimated ? 'estimated' : incomingProvenance?.source || 'measured');
    const oldSource = previousSources[path] || (oldEstimated ? 'estimated' : existingProvenance?.source || 'measured');
    if (oldExists && newEstimated && !oldEstimated) {
      protectedFields++;
      fieldSources[path] = oldSource;
      return oldValue;
    }
    fieldSources[path] = incomingSource;
    return newValue;
  };
  const fields = {...existingFields};
  for (const [key, value] of Object.entries(incomingFields)) fields[key] = merge(existingFields[key], value, key);
  const provenance = {...existingProvenance, ...incomingProvenance, fieldSources};
  delete provenance.estimated;
  return {payload: {...existingPayload, ...incomingPayload, fields}, provenance, protectedFields};
}

export class BoatAccounts {
  constructor(state, env) { this.state = state; this.env = env; }

  async fetch(request) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/account') return json({error: 'not found'}, 404);
    const body = await request.json().catch(() => null);
    const identity = normalizeBoatName(body?.name);
    const password = typeof body?.password === 'string' ? body.password : '';
    const action = String(body?.action || '');
    if (!identity || !password.length || !['create', 'connect'].includes(action)) return json({error: 'Ingresá un nombre válido y una contraseña.'}, 400);

    const account = await this.state.storage.get('account');
    if (action === 'create') {
      if (account) return json({error: 'No se pudo crear el Boat con ese nombre. Probá conectarte o elegí otro nombre.'}, 409);
      const salt = randomHex(16);
      const passwordHash = await derivePasswordHash(password, salt);
      if (await this.state.storage.get('account')) return json({error: 'No se pudo crear el Boat con ese nombre. Probá conectarte o elegí otro nombre.'}, 409);
      const created = {boatId: crypto.randomUUID(), boatName: identity.displayName, normalizedName: identity.normalizedName, salt, passwordHash, iterations: 100000, createdAt: Date.now()};
      await this.state.storage.put('account', created);
      return json({ok: true, boatId: created.boatId, boatName: created.boatName});
    }

    if (!account) {
      await derivePasswordHash(password, '00112233445566778899aabbccddeeff');
      return json({error: 'Nombre o contraseña incorrectos.'}, 401);
    }
    const loginGuard = await this.state.storage.get('login-guard') || {windowStart: Date.now(), failures: 0};
    if (Date.now() - loginGuard.windowStart < 15 * 60 * 1000 && loginGuard.failures >= 12) return json({error: 'Demasiados intentos. Esperá 15 minutos y probá otra vez.'}, 429);
    const actual = await derivePasswordHash(password, account.salt, account.iterations || 310000);
    if (!constantTimeEqual(actual, account.passwordHash)) {
      const guard = Date.now() - loginGuard.windowStart >= 15 * 60 * 1000 ? {windowStart: Date.now(), failures: 1} : {...loginGuard, failures: loginGuard.failures + 1};
      await this.state.storage.put('login-guard', guard);
      return json({error: 'Nombre o contraseña incorrectos.'}, 401);
    }
    await this.state.storage.delete('login-guard');
    return json({ok: true, boatId: account.boatId, boatName: account.boatName});
  }
}

function forwardBoatSnapshotRequest(namespace, path, body) {
  if (!namespace) return Promise.resolve(json({error: 'Boat snapshot storage is not configured'}, 503));
  const boatId = body.boatId;
  const id = namespace.idFromName(boatId);
  return namespace.get(id).fetch(new Request('https://boat-snapshots.internal' + path, {
    method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)
  }));
}

function validateBoatSource(body) {
  const boatId = String(body?.boatId || '').trim();
  const stationId = String(body?.stationId || '').trim();
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId) || !/^[A-Za-z0-9_-]{1,120}$/.test(stationId)) return null;
  return {boatId, stationId};
}

function normalizeBoatName(value) {
  const displayName = String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (displayName.length < 2 || displayName.length > 64 || /[\u0000-\u001f\u007f]/.test(displayName)) return null;
  const normalizedName = displayName.toLowerCase();
  return {displayName, normalizedName};
}

async function boatAccountKey(normalizedName) {
  return sha256Hex(normalizedName);
}

async function derivePasswordHash(password, saltHex, iterations = 100000) {
  const salt = new Uint8Array(saltHex.match(/.{2}/g).map(byte => parseInt(byte, 16)));
  const passwordBytes = new TextEncoder().encode(password);
  let bytes;
  if (iterations > 100000) {
    // Existing accounts retain their original PBKDF2 output. Workers limits
    // Web Crypto PBKDF2 iterations, so use the bundled implementation here.
    bytes = await legacyPbkdf2Sha256(passwordBytes, salt, iterations);
  } else {
    const key = await crypto.subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveBits']);
    bytes = new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations}, key, 256));
  }
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(left, right) {
  const a = String(left || ''), b = String(right || '');
  let mismatch = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index++) mismatch |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  return mismatch === 0;
}

function randomHex(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {status, headers: {
    'content-type': 'application/json;charset=UTF-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization,content-type',
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
    'access-control-expose-headers': 'Content-Disposition',
    'cache-control': 'no-store'
  }});
}

function stripSnapshotHistory(record) {
  const copy = JSON.parse(JSON.stringify(record || {}));
  const telemetry = copy.snapshot?.telemetry || copy.snapshot || copy;
  if (telemetry && typeof telemetry === 'object') {
    if (telemetry.batteryState && typeof telemetry.batteryState === 'object') {
      delete telemetry.batteryState.history;
      delete telemetry.batteryState.statsSummary;
    }
    if (telemetry.gpsState && typeof telemetry.gpsState === 'object') {
      for (const key of ['route', 'historyRoute', 'historyPointCount', 'routePointCount', 'routeId', 'routeStartedAt', 'routeStoppedAt', 'importName']) delete telemetry.gpsState[key];
    }
    if (telemetry.boatStatus && typeof telemetry.boatStatus === 'object') delete telemetry.boatStatus.history;
  }
  return copy;
}

function routeStationId(pathname) {
  const match = pathname.match(/^\/api\/station\/([^/]+)\//);
  try { return match ? decodeURIComponent(match[1]) : ''; } catch { return ''; }
}

function resolveSnapshotIdentity(body, pathname, assignedBoatId = '') {
  const routeId = routeStationId(pathname);
  const routeStation = routeId;
  const stationId = String(body?.stationId || routeStation).trim();
  const requestedBoatId = String(body?.boatId || '').trim();
  const boatId = String(assignedBoatId || requestedBoatId || stationId).trim();
  if (!routeStation || !stationId || stationId !== routeStation || (assignedBoatId && requestedBoatId && requestedBoatId !== assignedBoatId) || (!assignedBoatId && requestedBoatId && requestedBoatId !== stationId) || !/^[A-Za-z0-9_-]{1,120}$/.test(boatId)) return null;
  return {boatId, stationId};
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return json({ok: true});
    const url = new URL(request.url);
    if (url.pathname === '/api/boat/accounts') {
      if (request.method !== 'POST') return json({error: 'method not allowed'}, 405);
      if (!env.BOAT_ACCOUNTS || !env.BOATS) return json({error: 'Boat accounts are not configured'}, 503);
      const body = await request.json().catch(() => null);
      const identity = normalizeBoatName(body?.name);
      if (!identity) return json({error: 'Ingresá un nombre de Boat válido.'}, 400);
      const accountId = env.BOAT_ACCOUNTS.idFromName(await boatAccountKey(identity.normalizedName));
      const accountResponse = await env.BOAT_ACCOUNTS.get(accountId).fetch(new Request('https://boat-accounts.internal/account', {
        method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({...body, name: identity.displayName})
      }));
      if (!accountResponse.ok) return accountResponse;
      const account = await accountResponse.json();
      const sessionToken = randomHex(32), expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
      const clientId = 'dashboard-' + randomHex(8);
      const boatObjectId = env.BOATS.idFromName(account.boatId);
      const sessionResponse = await env.BOATS.get(boatObjectId).fetch(new Request('https://boat-snapshots.internal/sessions/create', {
        method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({token: sessionToken, expiresAt, role: 'dashboard', clientId, clientName: account.boatName + ' Dashboard', boatName: account.boatName})
      }));
      if (!sessionResponse.ok) return json({error: 'No se pudo iniciar la sesión del Boat.'}, 503);
      return json({ok: true, boatId: account.boatId, boatName: account.boatName, sessionToken, expiresAt});
    }
    const inviteCreateMatch = url.pathname.match(/^\/api\/boat\/([^/]+)\/invites$/);
    if (inviteCreateMatch) {
      if (request.method !== 'POST') return json({error: 'method not allowed'}, 405);
      let boatId = '';
      try { boatId = decodeURIComponent(inviteCreateMatch[1]); } catch { return json({error: 'invalid boatId'}, 400); }
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId)) return json({error: 'invalid boatId'}, 400);
      if (!env.BOATS) return json({error: 'Boat storage is not configured'}, 503);
      const body = await request.json().catch(() => null), id = env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/invites/create', {
        method: 'POST', headers: {Authorization: request.headers.get('authorization') || '', 'content-type': 'application/json'},
        body: JSON.stringify({...body, boatId})
      }));
    }
    if (url.pathname === '/api/boat/invites/redeem') {
      if (request.method !== 'POST') return json({error: 'method not allowed'}, 405);
      const body = await request.json().catch(() => null), match = String(body?.code || '').match(/^BSI1\.([A-Za-z0-9_-]{1,120})\.[a-f0-9]{48}$/);
      if (!match || !env.BOATS) return json({error: 'Código de invitación inválido.'}, 400);
      const boatId = match[1], id = env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/invites/redeem', {
        method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({...body, boatId})
      }));
    }
    const boatLogoutMatch = url.pathname.match(/^\/api\/boat\/([^/]+)\/logout$/);
    if (boatLogoutMatch) {
      if (request.method !== 'POST') return json({error: 'method not allowed'}, 405);
      let boatId = '';
      try { boatId = decodeURIComponent(boatLogoutMatch[1]); } catch { return json({error: 'invalid boatId'}, 400); }
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId) || !env.BOATS) return json({error: 'invalid boatId'}, 400);
      const id = env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/sessions/revoke', {method: 'POST', headers: {Authorization: request.headers.get('authorization') || ''}}));
    }
    const stationDisconnectMatch = url.pathname.match(/^\/api\/boat\/([^/]+)\/stations\/([^/]+)\/disconnect$/);
    if (stationDisconnectMatch) {
      if (request.method !== 'POST') return json({error: 'method not allowed'}, 405);
      let boatId = '', stationId = '';
      try { boatId = decodeURIComponent(stationDisconnectMatch[1]); stationId = decodeURIComponent(stationDisconnectMatch[2]); } catch { return json({error: 'invalid Boat or station id'}, 400); }
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId) || !/^[A-Za-z0-9_-]{1,120}$/.test(stationId) || !env.BOATS) return json({error: 'invalid Boat or station id'}, 400);
      const id = env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/stations/disconnect', {
        method: 'POST', headers: {Authorization: request.headers.get('authorization') || '', 'content-type': 'application/json'},
        body: JSON.stringify({boatId, stationId})
      }));
    }
    const liveIntervalMatch = url.pathname.match(/^\/api\/boat\/([^/]+)\/stations\/([^/]+)\/live-interval$/);
    if (liveIntervalMatch) {
      if (request.method !== 'POST') return json({error:'method not allowed'},405);
      let boatId='',stationId='';
      try { boatId=decodeURIComponent(liveIntervalMatch[1]); stationId=decodeURIComponent(liveIntervalMatch[2]); } catch { return json({error:'invalid Boat or station id'},400); }
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId)||!/^[A-Za-z0-9_-]{1,120}$/.test(stationId)||!env.BOATS) return json({error:'invalid Boat or station id'},400);
      const body=await request.json().catch(()=>null), intervalSeconds=Number(body?.intervalSeconds);
      if (![5,10,30,60].includes(intervalSeconds)) return json({error:'interval must be 5, 10, 30 or 60 seconds'},400);
      const id=env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/stations/live-interval',{method:'POST',headers:{Authorization:request.headers.get('authorization')||'','content-type':'application/json'},body:JSON.stringify({stationId,intervalSeconds})}));
    }
    const snapshotRetentionRoute = url.pathname.match(/^\/api\/boat\/([^/]+)\/snapshot-retention$/);
    if(snapshotRetentionRoute){
      if(!['GET','POST'].includes(request.method))return json({error:'method not allowed'},405);
      let boatId='';try{boatId=decodeURIComponent(snapshotRetentionRoute[1])}catch{return json({error:'invalid boat id'},400)}
      if(!/^[A-Za-z0-9_-]{1,120}$/.test(boatId)||!env.BOATS)return json({error:'invalid boat id'},400);
      const id=env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/snapshot-retention',{method:request.method,headers:{Authorization:request.headers.get('authorization')||'','content-type':'application/json'},body:request.method==='POST'?await request.text():undefined}));
    }
    const snapshotBackfillRoute=url.pathname.match(/^\/api\/boat\/([^/]+)\/stations\/([^/]+)\/snapshot-backfill(?:\/([A-Za-z0-9-]{16,64}))?$/);
    if(snapshotBackfillRoute){
      const isStatus=!!snapshotBackfillRoute[3];
      if((isStatus&&request.method!=='GET')||(!isStatus&&request.method!=='POST'))return json({error:'method not allowed'},405);
      let boatId='',stationId='';try{boatId=decodeURIComponent(snapshotBackfillRoute[1]);stationId=decodeURIComponent(snapshotBackfillRoute[2])}catch{return json({error:'invalid Boat or station id'},400)}
      if(!/^[A-Za-z0-9_-]{1,120}$/.test(boatId)||!/^[A-Za-z0-9_-]{1,120}$/.test(stationId)||!env.BOATS)return json({error:'invalid Boat or station id'},400);
      const id=env.BOATS.idFromName(boatId);
      if(isStatus){const query=new URLSearchParams({stationId,requestId:snapshotBackfillRoute[3]});return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/stations/snapshot-backfill-status?'+query,{method:'GET',headers:{Authorization:request.headers.get('authorization')||''}}))}
      const body=await request.json().catch(()=>null),hours=Number(body?.hours);
      if(![24,168].includes(hours))return json({error:'hours must be 24 or 168'},400);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/stations/snapshot-backfill',{method:'POST',headers:{Authorization:request.headers.get('authorization')||'','content-type':'application/json'},body:JSON.stringify({stationId,hours})}));
    }

    const stationCounterResetMatch = url.pathname.match(/^\/api\/boat\/([^/]+)\/stations\/([^/]+)\/counter-reset$/);
    if (stationCounterResetMatch) {
      if (request.method !== 'POST') return json({error: 'method not allowed'}, 405);
      let boatId = '', stationId = '';
      try { boatId = decodeURIComponent(stationCounterResetMatch[1]); stationId = decodeURIComponent(stationCounterResetMatch[2]); } catch { return json({error: 'invalid Boat or station id'}, 400); }
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId) || !/^[A-Za-z0-9_-]{1,120}$/.test(stationId) || !env.BOATS) return json({error: 'invalid Boat or station id'}, 400);
      const id = env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/stations/counter-reset', {
        method: 'POST', headers: {Authorization: request.headers.get('authorization') || '', 'content-type': 'application/json'},
        body: JSON.stringify({stationId})
      }));
    }
    const boatStateMatch = url.pathname.match(/^\/api\/boat\/([^/]+)\/state$/);
    if (boatStateMatch) {
      if (request.method !== 'GET') return json({error: 'method not allowed'}, 405);
      let boatId = '';
      try { boatId = decodeURIComponent(boatStateMatch[1]); } catch { return json({error: 'invalid boatId'}, 400); }
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId)) return json({error: 'invalid boatId'}, 400);
      if (!env.BOATS) return json({error: 'Boat snapshot storage is not configured'}, 503);
      const id = env.BOATS.idFromName(boatId);
      const response = await env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/state', {method: 'GET', headers: {Authorization: request.headers.get('authorization') || ''}}));
      if (!response.ok) return response;
      const data = await response.json();
      const presence = data.clientPresence;
      if (presence?.clientId && Array.isArray(data.stations)) {
        await Promise.all(data.stations.map(row => {
          if (!row?.stationId) return null;
          const stationObjectId = env.STATIONS.idFromName(row.stationId);
          return env.STATIONS.get(stationObjectId).fetch(new Request('https://station.internal/api/station/' + encodeURIComponent(row.stationId) + '/boat-client-presence', {
            method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(presence)
          })).catch(() => null);
        }));
      }
      delete data.clientPresence;
      return json(data);
    }
    const boatModuleHistoryMatch = url.pathname.match(/^\/api\/boat\/([^/]+)\/module-history$/);
    if (boatModuleHistoryMatch) {
      if (request.method !== 'GET') return json({error: 'method not allowed'}, 405);
      let boatId = '';
      try { boatId = decodeURIComponent(boatModuleHistoryMatch[1]); } catch { return json({error: 'invalid boatId'}, 400); }
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId) || !env.BOATS) return json({error: 'invalid boatId'}, 400);
      const id = env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/client-module-history' + url.search, {method: 'GET', headers: {Authorization: request.headers.get('authorization') || ''}}));
    }
    const boatReadMatch = url.pathname.match(/^\/api\/boat\/([^/]+)\/snapshots$/);
    if (boatReadMatch) {
      if (request.method !== 'GET') return json({error: 'method not allowed'}, 405);
      const readToken = env.SNAPSHOT_READ_TOKEN;
      const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] || '';
      if (!readToken) return json({error: 'snapshot read is not configured'}, 503);
      if (!bearer || bearer !== readToken) return json({error: 'unauthorized'}, 401);
      let boatId = '';
      try { boatId = decodeURIComponent(boatReadMatch[1]); } catch { return json({error: 'invalid boatId'}, 400); }
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(boatId)) return json({error: 'invalid boatId'}, 400);
      if (!env.BOATS) return json({error: 'Boat snapshot storage is not configured'}, 503);
      const id = env.BOATS.idFromName(boatId);
      return env.BOATS.get(id).fetch(new Request('https://boat-snapshots.internal/snapshots' + url.search, {method: 'GET'}));
    }
    const match = url.pathname.match(/^\/api\/station\/([^/]+)\/(state|clients|commands|snapshots|snapshot-imports\/battery-history|boat-association|diagnostics\/[A-Za-z0-9-]+(?:\/result)?|snapshot-backfill\/[A-Za-z0-9-]+\/result|exports\/[A-Za-z0-9-]+(?:\/(?:chunks\/\d+|complete|error|file))?)$/);
    if (!match) return json({error: 'not found'}, 404);
    const id = env.STATIONS.idFromName(decodeURIComponent(match[1]));
    return env.STATIONS.get(id).fetch(request);
  }
};
