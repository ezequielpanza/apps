export class StationState {
  constructor(state, env) { this.state = state; this.env = env; }

  async fetch(request) {
    const url = new URL(request.url);
    const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || url.searchParams.get('token') || '';
    const storedToken = await this.state.storage.get('token');

    if (request.method === 'POST' && url.pathname.endsWith('/state')) {
      const body = await request.json();
      if (!body || !body.token) return json({error: 'missing token'}, 400);
      if (storedToken && storedToken !== body.token) return json({error: 'unauthorized'}, 401);
      if (!storedToken) await this.state.storage.put('token', body.token);
      const previous = await this.state.storage.get('state');
      const snapshot = body.snapshot || {};
      const historySql = this.state.storage.sql;
      if (historySql && !(await this.state.storage.get('battery-history-legacy-seeded'))) {
        historySql.exec('CREATE TABLE IF NOT EXISTS battery_history_rows(time_ms INTEGER PRIMARY KEY,row_json TEXT NOT NULL,sources_json TEXT NOT NULL,origin TEXT NOT NULL,batch_id TEXT,created_at INTEGER NOT NULL)');
        historySql.exec('CREATE INDEX IF NOT EXISTS battery_history_time_idx ON battery_history_rows(time_ms)');
        historySql.exec('CREATE TABLE IF NOT EXISTS battery_history_batches(batch_id TEXT PRIMARY KEY,payload_hash TEXT NOT NULL,result_json TEXT NOT NULL,created_at INTEGER NOT NULL)');
        const oldRows = previous?.snapshot?.telemetry?.batteryState?.history || snapshot?.telemetry?.batteryState?.history;
        for (const row of Array.isArray(oldRows) ? oldRows : []) {
          const time = Number(row?.time); if (!Number.isSafeInteger(time) || time <= 0) continue;
          const sources = {}, markers = row?.fieldEstimates || {};
          for (const key of Object.keys(row || {})) if (!['time','batteries','fieldEstimates','estimated','estimateBatchId','estimateDescription'].includes(key)) sources[key] = markers[key] ? (markers[key].estimated === true ? 'estimated' : 'legacy') : row?.estimated === true ? 'estimated' : 'legacy';
          for (const part of row?.batteries || []) for (const key of Object.keys(part || {})) if (!['id','name','fieldEstimates'].includes(key)) sources[`batteries.${encodeURIComponent(String(part.id || part.name || 'battery'))}.${key}`] = part.fieldEstimates?.[key] ? (part.fieldEstimates[key].estimated === true ? 'estimated' : 'legacy') : row?.estimated === true ? 'estimated' : 'legacy';
          historySql.exec('INSERT OR IGNORE INTO battery_history_rows(time_ms,row_json,sources_json,origin,batch_id,created_at) VALUES(?,?,?,?,?,?)', time, JSON.stringify(row), JSON.stringify(sources), 'legacy', null, Date.now());
        }
        await this.state.storage.put('battery-history-legacy-seeded', true);
      }
      const previousGps = previous?.snapshot?.telemetry?.gpsState;
      const nextGps = snapshot.telemetry?.gpsState;
      // GPS history is sent in a periodic full batch. Keep it across the
      // shorter telemetry snapshots that intentionally omit historyRoute.
      if (nextGps?.alwaysRecord && Number(nextGps.historyHours) > 0 &&
          !Array.isArray(nextGps.historyRoute) && Array.isArray(previousGps?.historyRoute)) {
        const cutoff = Date.now() - Number(nextGps.historyHours) * 60 * 60 * 1000;
        nextGps.historyRoute = previousGps.historyRoute.filter(point =>
          Number.isFinite(Number(point?.time)) && Number(point.time) >= cutoff
        );
        nextGps.historyPointCount = nextGps.historyRoute.length;
      }
      const record = {updatedAt: Date.now(), boatName: body.boatName || 'Boat Station', snapshot, version: body.version || null};
      await this.state.storage.put('state', record);
      return json({ok: true, updatedAt: record.updatedAt});
    }

    if (!storedToken || token !== storedToken) return json({error: 'unauthorized'}, 401);

    if (request.method === 'GET' && url.pathname.endsWith('/state')) {
      const clientId = url.searchParams.get('clientId');
      const clientName = url.searchParams.get('clientName') || 'Remote';
      if (clientId) {
        const clients = (await this.state.storage.get('clients')) || {};
        clients[clientId] = {name: clientName, lastSeen: Date.now()};
        for (const [id, client] of Object.entries(clients)) if (Date.now() - client.lastSeen > 120000) delete clients[id];
        await this.state.storage.put('clients', clients);
      }
      return json((await this.state.storage.get('state')) || {updatedAt: 0, boatName: 'Boat Station', snapshot: {}});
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


    const batteryHistoryRoute = url.pathname.match(/\/battery-history\/(sync|range|inject|status)$/);
    if (batteryHistoryRoute) return this.handleBatteryHistory(request, batteryHistoryRoute[1]);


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


  async handleBatteryHistory(request, action) {
    const sql = this.state.storage.sql;
    if (!sql) return json({error: 'battery history database unavailable'}, 503);
    sql.exec(`CREATE TABLE IF NOT EXISTS battery_history_rows (
      time_ms INTEGER PRIMARY KEY, row_json TEXT NOT NULL, sources_json TEXT NOT NULL,
      origin TEXT NOT NULL, batch_id TEXT, created_at INTEGER NOT NULL
    )`);
    sql.exec('CREATE INDEX IF NOT EXISTS battery_history_time_idx ON battery_history_rows(time_ms)');
    sql.exec('CREATE TABLE IF NOT EXISTS battery_history_batches (batch_id TEXT PRIMARY KEY, payload_hash TEXT NOT NULL, result_json TEXT NOT NULL, created_at INTEGER NOT NULL)');
    const legacyDone = await this.state.storage.get('battery-history-legacy-seeded');
    if (!legacyDone) {
      const current = await this.state.storage.get('state');
      const legacy = current?.snapshot?.telemetry?.batteryState?.history;
      if (Array.isArray(legacy)) {
        for (const row of legacy) {
          const time = Number(row?.time);
          if (!Number.isSafeInteger(time) || time <= 0) continue;
          const sources = {};
          const estimate = row?.fieldEstimates || {};
          for (const key of Object.keys(row || {})) if (!['time','batteries','fieldEstimates','estimated','estimateBatchId','estimateDescription'].includes(key)) sources[key] = estimate[key] ? (estimate[key].estimated === true ? 'estimated' : 'legacy') : row?.estimated === true ? 'estimated' : 'legacy';
          for (const part of row?.batteries || []) for (const key of Object.keys(part || {})) if (!['id','name','fieldEstimates'].includes(key)) sources[`batteries.${encodeURIComponent(String(part.id || part.name || 'battery'))}.${key}`] = part.fieldEstimates?.[key] ? (part.fieldEstimates[key].estimated === true ? 'estimated' : 'legacy') : row?.estimated === true ? 'estimated' : 'legacy';
          sql.exec('INSERT OR IGNORE INTO battery_history_rows(time_ms,row_json,sources_json,origin,batch_id,created_at) VALUES(?,?,?,?,?,?)', time, JSON.stringify(row), JSON.stringify(sources), 'legacy', null, Date.now());
        }
      }
      await this.state.storage.put('battery-history-legacy-seeded', true);
    }
    const rowsForRange = (from, to, limit, offset=0) => sql.exec(
      'SELECT row_json FROM battery_history_rows WHERE time_ms>=? AND time_ms<=? ORDER BY time_ms ASC LIMIT ? OFFSET ?',
      from, to, limit, offset
    ).toArray().map(item => JSON.parse(item.row_json));
    if (request.method === 'GET' && action === 'range') {
      const url = new URL(request.url), from = Number(url.searchParams.get('from')), to = Number(url.searchParams.get('to'));
      const limit = Math.max(1, Math.min(5000, Number(url.searchParams.get('limit')) || 1000)), offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || to < from) return json({error: 'invalid time range'}, 400);
      const total = Number(sql.exec('SELECT COUNT(*) AS count FROM battery_history_rows WHERE time_ms>=? AND time_ms<=?', from, to).toArray()[0]?.count) || 0;
      const sample = url.searchParams.get('sample') === '1';
      const stride = sample && total ? Math.max(1, Math.ceil(total / limit)) : 1;
      const rows = sample
        ? sql.exec(`SELECT row_json FROM (SELECT row_json,ROW_NUMBER() OVER(ORDER BY time_ms) AS rn,COUNT(*) OVER() AS n FROM battery_history_rows WHERE time_ms>=? AND time_ms<=?) WHERE (rn-1)%?=0 OR rn=n ORDER BY rn LIMIT ?`, from, to, stride, limit).toArray().map(item => JSON.parse(item.row_json))
        : rowsForRange(from, to, limit, offset);
      const bounds=sql.exec('SELECT MIN(time_ms) AS first,MAX(time_ms) AS last FROM battery_history_rows').toArray()[0]||{};
      return json({rows, returned: rows.length, total, from, to, offset, firstTime:bounds.first??null,lastTime:bounds.last??null,hasMore: offset + rows.length < total});
    }
    if (request.method === 'GET' && action === 'status') {
      const row = sql.exec('SELECT COUNT(*) AS count,MIN(time_ms) AS first,MAX(time_ms) AS last FROM battery_history_rows').toArray()[0] || {};
      return json({total: Number(row.count) || 0, first: row.first ?? null, last: row.last ?? null});
    }
    if (request.method !== 'POST') return json({error: 'method not allowed'}, 405);
    const body = await request.json();
    if (action === 'sync') {
      const rows = body?.rows;
      if (!Array.isArray(rows) || !rows.length || rows.length > 100) return json({error: 'expected 1 to 100 rows'}, 400);
      if (JSON.stringify(rows).length > 500000) return json({error: 'batch exceeds 500 KiB'}, 413);
      const normalized = [];
      let prior = 0;
      for (const row of rows) {
        const time = Number(row?.time), encoded = JSON.stringify(row);
        if (!Number.isSafeInteger(time) || time <= prior || encoded.length > 65536) return json({error: 'rows must be FIFO, unique, and at most 64 KiB each'}, 400);
        normalized.push({time, encoded}); prior = time;
      }
      const batchId = String(body?.batchId || '');
      if (!/^[A-Za-z0-9_-]{1,96}$/.test(batchId)) return json({error: 'invalid batchId'}, 400);
      const payloadHash = await sha256(JSON.stringify(rows));
      const priorBatch = sql.exec('SELECT payload_hash,result_json FROM battery_history_batches WHERE batch_id=?', batchId).toArray()[0];
      if (priorBatch) return priorBatch.payload_hash === payloadHash ? json(JSON.parse(priorBatch.result_json)) : json({error: 'batchId reused with different content'}, 409);
      for (const row of normalized) {
        const existing = sql.exec('SELECT row_json,origin FROM battery_history_rows WHERE time_ms=?', row.time).toArray()[0];
        if (existing && ['legacy','bms'].includes(existing.origin) && stableJson(JSON.parse(existing.row_json)) !== stableJson(JSON.parse(row.encoded)))
          return json({error: 'timestamp already contains different preserved history; row was not changed', time: row.time}, 409);
      }
      const response = {ok: true, batchId, confirmedThrough: normalized[normalized.length - 1].time, confirmedRows: normalized.length};
      this.state.storage.transactionSync(() => {
        for (const row of normalized) {
          const existing = sql.exec('SELECT row_json,sources_json,origin FROM battery_history_rows WHERE time_ms=?', row.time).toArray()[0];
          if (!existing) {
            const record = JSON.parse(row.encoded), sources = {};
            for (const key of Object.keys(record)) if (!['time','batteries','fieldEstimates','estimated','estimateBatchId','estimateDescription'].includes(key)) sources[key] = 'bms';
            for (const part of record.batteries || []) for (const key of Object.keys(part)) if (!['id','name','fieldEstimates'].includes(key)) sources[`batteries.${encodeURIComponent(String(part.id || part.name || 'battery'))}.${key}`] = part.fieldEstimates?.[key]?.estimated ? 'estimated' : 'bms';
            sql.exec('INSERT INTO battery_history_rows(time_ms,row_json,sources_json,origin,batch_id,created_at) VALUES(?,?,?,?,?,?)', row.time, row.encoded, JSON.stringify(sources), 'bms', batchId, Date.now());
          } else if (existing.origin !== 'bms') {
            const record = JSON.parse(existing.row_json), incoming = JSON.parse(row.encoded), sources = JSON.parse(existing.sources_json || '{}');
            for (const [key, value] of Object.entries(incoming)) {
              if (key === 'batteries' && Array.isArray(value)) {
                record.batteries = Array.isArray(record.batteries) ? record.batteries : [];
                for (const nextPart of value) {
                  const id = String(nextPart.id || nextPart.name || 'battery'), oldPart = record.batteries.find(p => String(p.id || p.name || 'battery') === id);
                  if (!oldPart) {
                    record.batteries.push(nextPart);
                    for (const field of Object.keys(nextPart)) if (!['id','name','fieldEstimates'].includes(field)) sources[`batteries.${encodeURIComponent(id)}.${field}`] = nextPart.fieldEstimates?.[field]?.estimated === true ? 'estimated' : 'bms';
                    continue;
                  }
                  for (const [field, fieldValue] of Object.entries(nextPart)) {
                    const path = `batteries.${encodeURIComponent(id)}.${field}`;
                    if (field === 'fieldEstimates' || ['id','name'].includes(field) || sources[path] !== 'estimated') continue;
                    oldPart[field] = fieldValue; sources[path] = 'bms';
                  }
                }
              } else if (!['time','fieldEstimates','estimated','estimateBatchId','estimateDescription'].includes(key) && sources[key] === 'estimated') { record[key] = value; sources[key] = 'bms'; }
            }
            record._fieldSources = sources;
            sql.exec('UPDATE battery_history_rows SET row_json=?,sources_json=?,origin=?,batch_id=? WHERE time_ms=?', JSON.stringify(record), JSON.stringify(sources), 'bms', batchId, row.time);
          }
        }
        sql.exec('INSERT INTO battery_history_batches(batch_id,payload_hash,result_json,created_at) VALUES(?,?,?,?)', batchId, payloadHash, JSON.stringify(response), Date.now());
      });
      return json(response);
    }
    if (action === 'inject') {
      const source = body?.source, batchId = String(body?.batchId || ''), rows = body?.rows;
      if (!['manual','estimated'].includes(source) || !/^[A-Za-z0-9_-]{1,96}$/.test(batchId) || !Array.isArray(rows) || !rows.length || rows.length > 1000) return json({error: 'invalid insertion'}, 400);
      if (JSON.stringify(body).length > 500000) return json({error: 'insertion exceeds 500 KiB'}, 413);
      const payloadHash = await sha256(JSON.stringify(body));
      const priorBatch = sql.exec('SELECT payload_hash,result_json FROM battery_history_batches WHERE batch_id=?', batchId).toArray()[0];
      if (priorBatch) return priorBatch.payload_hash === payloadHash ? json(JSON.parse(priorBatch.result_json)) : json({error: 'batchId reused with different content'}, 409);
      let inserted = 0, updated = 0, protectedFields = 0, fieldCount = 0;
      const batchResult = {ok: true, source, batchId, inserted: 0, updated: 0, protectedFields: 0, fields: 0};
      this.state.storage.transactionSync(() => {
        for (const item of rows) {
          const time = Number(item?.time), fields = item?.fields || item;
          if (!Number.isSafeInteger(time) || time <= 0 || !fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('invalid row');
          const existing = sql.exec('SELECT row_json,sources_json,origin FROM battery_history_rows WHERE time_ms=?', time).toArray()[0];
          const record = existing ? JSON.parse(existing.row_json) : {time, batteries: []};
          const sources = existing ? JSON.parse(existing.sources_json || '{}') : {};
          const targetTime = item.newTime === undefined ? time : Number(item.newTime);
          if (!Number.isSafeInteger(targetTime) || targetTime <= 0 || (targetTime !== time && sql.exec('SELECT time_ms FROM battery_history_rows WHERE time_ms=?', targetTime).toArray().length)) throw new Error('target timestamp conflict');
          if (existing && targetTime !== time && (existing.origin !== 'injected' || Object.values(sources).some(value => value === 'bms' || value === 'legacy'))) throw new Error('measured or preserved history timestamps cannot be moved');
          record.time = targetTime;
          const rowFieldStart = fieldCount;
          for (const [key, value] of Object.entries(fields)) {
            if ((key !== 'batteries' && ['time','id','batteries','fieldEstimates','estimated','estimateBatchId','estimateDescription','_fieldSources','__proto__','prototype','constructor'].includes(key)) || key.length > 120 || /[\u0000-\u001f]/.test(key)) throw new Error('unsafe field name');
            if (key === 'batteries' && value && typeof value === 'object') {
              record.batteries = Array.isArray(record.batteries) ? record.batteries : [];
              for (const [batteryId, batteryFields] of Object.entries(value)) {
                if (!batteryFields || typeof batteryFields !== 'object' || Array.isArray(batteryFields)) throw new Error('invalid battery fields');
                let part = record.batteries.find(p => String(p.id || p.name || '') === batteryId);
                if (!part) { part = {id: batteryId, name: batteryId}; record.batteries.push(part); }
                for (const [field, entry] of Object.entries(batteryFields)) {
                  if (['id','time','batteries','fieldEstimates','estimated','estimateBatchId','estimateDescription','_fieldSources','__proto__','prototype','constructor'].includes(field) || field.length > 120 || /[\u0000-\u001f]/.test(field)) throw new Error('unsafe battery field name');
                  const path = `batteries.${encodeURIComponent(batteryId)}.${field}`;
                  if (!entry || typeof entry !== 'object' || !Object.hasOwn(entry,'value')) throw new Error('invalid field entry');
                  if (['bms','legacy'].includes(sources[path])) { protectedFields++; continue; }
                  const fieldSource = entry.estimated === true ? 'estimated' : 'manual';
                  part[field] = entry.value; sources[path] = fieldSource; fieldCount++;
                  part.fieldEstimates = {...(part.fieldEstimates || {}), [field]: {estimated: fieldSource === 'estimated', source: fieldSource, batchId}};
                }
              }
            } else {
              if (!value || typeof value !== 'object' || !Object.hasOwn(value, 'value')) throw new Error('invalid field entry');
              if (['bms','legacy'].includes(sources[key])) { protectedFields++; continue; }
              const fieldSource = value.estimated === true ? 'estimated' : 'manual';
              record[key] = value.value; sources[key] = fieldSource; fieldCount++;
              record.fieldEstimates = {...(record.fieldEstimates || {}), [key]: {estimated: fieldSource === 'estimated', source: fieldSource, batchId}};
            }
          }
          if (fieldCount === rowFieldStart) continue;
          record._fieldSources = sources;
          if (source === 'estimated') { record.estimated = true; record.estimateBatchId = batchId; record.estimateDescription = String(body.description || 'Estimación MCP').slice(0,240); }
          const existingOrigin = existing?.origin;
          if (existing) {
            sql.exec('UPDATE battery_history_rows SET time_ms=?,row_json=?,sources_json=?,origin=?,batch_id=? WHERE time_ms=?', targetTime, JSON.stringify(record), JSON.stringify(sources), existingOrigin === 'legacy' ? 'legacy' : 'injected', batchId, time);
            updated++;
          } else {
            sql.exec('INSERT INTO battery_history_rows(time_ms,row_json,sources_json,origin,batch_id,created_at) VALUES(?,?,?,?,?,?)', targetTime, JSON.stringify(record), JSON.stringify(sources), 'injected', batchId, Date.now());
            inserted++;
          }
        }
        Object.assign(batchResult, {inserted,updated,protectedFields,fields:fieldCount});
        sql.exec('INSERT INTO battery_history_batches(batch_id,payload_hash,result_json,created_at) VALUES(?,?,?,?)', batchId, payloadHash, JSON.stringify(batchResult), Date.now());
      });
      return json(batchResult);
    }
    return json({error: 'not found'}, 404);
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

async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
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

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return json({ok: true});
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/station\/([^/]+)\/(state|clients|commands|diagnostics\/[A-Za-z0-9-]{16,64}(?:\/result)?|battery-history\/(?:sync|range|inject|status)|exports\/[A-Za-z0-9-]+(?:\/(?:chunks\/\d+|complete|error|file))?)$/);
    if (!match) return json({error: 'not found'}, 404);
    const id = env.STATIONS.idFromName(decodeURIComponent(match[1]));
    return env.STATIONS.get(id).fetch(request);
  }
};
