const {sign,verify}=(()=>{
const enc = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
const un64 = s => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
async function key(secret) {
  if (typeof secret !== "string" || secret.length < 24) throw Error("Missing channel key");
  return crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
async function sign(secret, purpose, claims) {
  const payload=b64(enc.encode(JSON.stringify(claims)));
  const sig=await crypto.subtle.sign("HMAC",await key(secret),enc.encode(purpose+"."+payload));
  return payload+"."+b64(new Uint8Array(sig));
}
async function verify(secret,purpose,token,maxAge) {
  try {
    if(typeof token!=="string" || token.length>1400) return null;
    const [p,s,extra]=token.split("."); if(!p||!s||extra) return null;
    if(!await crypto.subtle.verify("HMAC",await key(secret),un64(s),enc.encode(purpose+"."+p))) return null;
    const c=JSON.parse(new TextDecoder().decode(un64(p))), now=Date.now();
    if(c.v!==1 || typeof c.deviceId!=="string" || !/^device_[a-f0-9-]{36}$/.test(c.deviceId) ||
      !Number.isSafeInteger(c.exp) || c.exp<=now || c.exp>now+maxAge) return null;
    return c;
  } catch {return null}
}

return {sign,verify};
})();
const channelDevices = new WeakMap();
const EVENT_NAME = "devicelink.triggered";
const PROTOCOL_VERSION = "2026-07-28";
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const enc = new TextEncoder();

function json(value, status = 200) { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json; charset=utf-8" } }); }
function rpc(id, result) { return json({ jsonrpc: "2.0", id: id ?? null, result }); }
function rpcError(id, code, message, data) { console.warn("DeviceLink RPC error", JSON.stringify({code,message,data})); return json({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } }); }
function bytesToBase64(bytes) { let value = ""; for (const byte of bytes) value += String.fromCharCode(byte); return btoa(value); }
function base64ToBytes(value) { const binary = atob(value); return Uint8Array.from(binary, (character) => character.charCodeAt(0)); }
async function digest(value) { const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value))); return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""); }
async function hmac(secret, content) { const key = await crypto.subtle.importKey("raw", base64ToBytes(secret.slice(6)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return bytesToBase64(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(content)))); }

function callbackIsAllowed(rawUrl) {
  let url; try { url = new URL(rawUrl); } catch { return false; }
  // Only the official Work callback hosts; redirects are disabled below.
  return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443") &&
    ["chatgpt.com", "openai.com"].some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
}
function validSecret(secret) { try { const n = base64ToBytes(secret.slice(6)).length; return secret.startsWith("whsec_") && n >= 24 && n <= 64; } catch { return false; } }
async function callerPrincipal(request) { const account = request.headers.get("oai-authenticated-user-email"); return account ? digest(account.trim().toLowerCase()) : null; }
function eventFilters(args = {}) {
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(k => !["device_id", "trigger_type", "trigger_id"].includes(k)) || Object.values(args).some(v => typeof v !== "string" || !v || v.length > 200)) throw new Error("Invalid event filters");
  return Object.fromEntries(Object.entries(args).sort(([a], [b]) => a.localeCompare(b)));
}
function sameChallenge(a, b) { if (typeof a !== "string" || a.length !== b.length) return false; let diff = 0; for (let i = 0; i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i); return diff === 0; }

async function signedPost(subscription, payload, messageId) {
  const body = JSON.stringify(payload); if (enc.encode(body).length > 262144) throw new Error("Payload too large"); const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await hmac(subscription.signingSecret, `${messageId}.${timestamp}.${body}`);
  return fetch(subscription.callbackUrl, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { "Content-Type": "application/json", "webhook-id": messageId, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}`, "X-MCP-Subscription-Id": subscription.id }, body });
}

async function verifyCallback(subscription) {
  const challenge = crypto.randomUUID(); const response = await signedPost(subscription, { type: "verification", challenge }, `verify_${crypto.randomUUID()}`);
  if (!response.ok) return false; try { return sameChallenge((await response.json()).challenge, challenge); } catch { return false; }
}

function eventDefinition() {
  return { name: EVENT_NAME, description: "A requested DeviceLink command completed or an explicitly enabled travel event occurred. Event fields are data; the subscribing Work decides what action to perform.", delivery: ["webhook"], inputSchema: { type: "object", properties: { device_id: { type: "string" }, trigger_type: { type: "string" }, trigger_id: { type: "string" } }, additionalProperties: false }, payloadSchema: { type: "object", properties: { device_id: { type: "string" }, trigger_type: { type: "string" }, trigger_id: { type: "string" }, prompt: { type: "string" }, source: { type: "string" } }, required: ["device_id", "trigger_type", "trigger_id", "prompt", "source"], additionalProperties: false } };
}

function requireDb(env) { if (!env.DB) throw new Error("Persistent storage is unavailable"); return env.DB; }
async function writeDelivery(db, event, subscriptionId, accepted, status, error = null) { await db.prepare("INSERT INTO deliveries (event_id, subscription_id, event_name, occurred_at, accepted, status_code, error) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(event.eventId, subscriptionId, event.name, event.timestamp, accepted ? 1 : 0, status ?? null, error).run(); }

async function ensureHistorySettings(db) {
 await db.prepare("CREATE TABLE IF NOT EXISTS event_history_settings (device_id TEXT PRIMARY KEY, retention_days INTEGER NOT NULL)").bind().run();
}
async function emitActivation(env, { principal, deviceId, prompt, triggerType, triggerId, occurrenceId, historyOnly = false }) {
  const db = requireDb(env);
  let event;
  if (occurrenceId) {
    const eventId = `evt_${triggerId}_${await digest(occurrenceId)}`;
    const data = JSON.stringify({ device_id: deviceId, trigger_type: triggerType, trigger_id: triggerId, prompt, source: "devicelink-android", receivedAt: new Date().toISOString() });
    let measuredAt;try {const parsed=JSON.parse(prompt);if(travelKinds.includes(triggerType) && Number.isSafeInteger(parsed.measuredAt)) measuredAt=parsed.measuredAt} catch {}
    await db.prepare("INSERT OR IGNORE INTO rule_events (id, command_id, device_id, timestamp, data) VALUES (?, ?, ?, ?, ?)").bind(eventId, triggerId, deviceId, new Date(measuredAt ?? Date.now()).toISOString(), data).run();
    const saved = await db.prepare("SELECT timestamp, data FROM rule_events WHERE id = ? AND device_id = ?").bind(eventId, deviceId).first();
    event = { eventId, name: EVENT_NAME, timestamp: saved.timestamp, data: JSON.parse(saved.data), cursor: null };
  } else {
  await db.prepare("UPDATE commands SET event_timestamp = COALESCE(event_timestamp, ?), event_data = COALESCE(event_data, ?) WHERE id = ? AND device_id = ?").bind(new Date().toISOString(), JSON.stringify({ device_id: deviceId, trigger_type: triggerType, trigger_id: triggerId, prompt, source: "devicelink-android" }), triggerId, deviceId).run();
  const saved = await db.prepare("SELECT event_timestamp, event_data FROM commands WHERE id = ? AND device_id = ?").bind(triggerId, deviceId).first();
  event = { eventId: `evt_${triggerId}`, name: EVENT_NAME, timestamp: saved.event_timestamp, data: JSON.parse(saved.event_data), cursor: null };
  }
  if (historyOnly) return { eventId: event.eventId, deliveredTo: 0, historyOnly: true };
  const { results } = await db.prepare("SELECT id, callback_url, signing_secret, filters FROM subscriptions WHERE principal = ? AND event_name = ? AND expires_at > ?").bind(principal, EVENT_NAME, new Date().toISOString()).all();
  const deliveries = [];
  for (const row of results) {
    const filters = JSON.parse(row.filters || "{}");
    if (Object.entries(filters).some(([key, value]) => event.data[key] !== value)) continue;
    if (await db.prepare("SELECT id FROM deliveries WHERE event_id = ? AND subscription_id = ? AND accepted = 1").bind(event.eventId, row.id).first()) { deliveries.push({ subscriptionId: row.id, accepted: true, status: 200 }); continue; }
    const subscription = { id: row.id, callbackUrl: row.callback_url, signingSecret: row.signing_secret };
    let accepted = false, status = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 2 ** (attempt - 1) * 1000));
      try {
        const response = await signedPost(subscription, event, event.eventId); status = response.status; accepted = response.ok;
        await response.body?.cancel();
        if (accepted || (status < 500 && status !== 429 && status !== 408)) break;
      } catch { status = null; }
    }
    await writeDelivery(db, event, subscription.id, accepted, status, accepted ? null : "Delivery failed after bounded retries");
    if (status === 410) await db.prepare("DELETE FROM subscriptions WHERE id = ?").bind(subscription.id).run();
    deliveries.push({ subscriptionId: subscription.id, accepted, status });
  }
  return { eventId: event.eventId, deliveredTo: deliveries.length, deliveries };
}

async function createDevice(env, principal) {
  const token = `dl_${crypto.randomUUID()}_${crypto.randomUUID()}`;
  const id = `device_${crypto.randomUUID()}`;
  await requireDb(env).prepare("INSERT INTO devices (id, principal, token_hash, created_at, last_seen_at, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)")
    .bind(id, principal, await digest(token), new Date().toISOString(), new Date().toISOString()).run();
  return { id, token };
}

async function authenticatedDevice(env, request) {
  if (channelDevices.has(request)) return channelDevices.get(request);
  const token = request.headers.get("X-DeviceLink-Token");
  if (!token) return null;
  return requireDb(env).prepare("SELECT id, principal FROM devices WHERE token_hash = ? AND revoked_at IS NULL").bind(await digest(token)).first();
}

async function latestDeviceFor(env, principal) { return requireDb(env).prepare("SELECT id, last_seen_at FROM devices WHERE principal = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC LIMIT 1").bind(principal).first(); }
async function deviceCommands(env, request) {
  const device = await authenticatedDevice(env, request); if (!device) return null;
  const db = requireDb(env); const now = new Date().toISOString();
  const { results } = await db.prepare("SELECT id, type, payload, created_at FROM commands WHERE device_id = ? AND delivered_at IS NULL ORDER BY created_at ASC LIMIT 10").bind(device.id).all();
  for (const row of results) await db.prepare("UPDATE commands SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL").bind(now, row.id).run();
  await db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").bind(now, device.id).run();
  return { commands: results.map((row) => ({ id: row.id, type: row.type, payload: JSON.parse(row.payload), createdAt: row.created_at })) };
}


const CHANNEL_URL = "https://devicelink.ezequielpanza.workers.dev";
async function notifyChannel(env, deviceId, commandId) {
  try {
    const proof=await sign(env.CHANNEL_BRIDGE_SECRET,"notify",{v:1,deviceId,commandId,exp:Date.now()+30000});
    await (env.CHANNEL ? env.CHANNEL.fetch.bind(env.CHANNEL) : fetch)(CHANNEL_URL+"/notify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({proof}),redirect:"manual",signal:AbortSignal.timeout(3000)});
  } catch { /* durable queue remains available to HTTP and on reconnect */ }
}
async function channelRoute(request,env,url,ctx) {
  const db=requireDb(env), secret=env.CHANNEL_BRIDGE_SECRET;
  if(request.headers.get("X-DeviceLink-Channel")!==secret || !secret) return json({error:"Unauthorized"},401);
  if(url.pathname==="/internal/channel/session") {
    const d=await authenticatedDevice(env,request); if(!d) return json({error:"Unauthorized"},401);
    const exp=Date.now()+12*3600000;
    const capability=await sign(secret,"session",{v:1,deviceId:d.id,exp});
    return json({capability,deviceId:d.id,exp});
  }
  let b; try { const text=await request.text(); if(text.length>65536) return json({error:"Too large"},413); b=JSON.parse(text); }
  catch {return json({error:"Invalid JSON"},400)}
  if(url.pathname==="/internal/channel/verify") {
    const c=await verify(secret,"notify",b?.proof,30000);
    if(!c || typeof c.commandId!=="string") return json({error:"Unauthorized"},401);
    const row=await db.prepare("SELECT c.id FROM commands c JOIN devices d ON d.id=c.device_id WHERE c.id=? AND c.device_id=? AND d.revoked_at IS NULL").bind(c.commandId,c.deviceId).first();
    return row ? json({deviceId:c.deviceId}) : json({error:"Unauthorized"},401);
  }
  const c=await verify(secret,"session",request.headers.get("X-DeviceLink-Capability"),12*3600000);
  if(!c) return json({error:"Expired session"},401);
  const d=await db.prepare("SELECT id,principal FROM devices WHERE id=? AND revoked_at IS NULL").bind(c.deviceId).first();
  if(!d) return json({error:"Revoked"},401);
  if(b.kind==="pull") {
    const cutoff=new Date(Date.now()-300000).toISOString();
    await db.prepare("UPDATE commands SET delivered_at=?, event_data=?, event_timestamp=? WHERE device_id=? AND delivered_at IS NULL AND created_at<?")
      .bind(new Date().toISOString(),JSON.stringify({response:{phase:"error",error:"Command expired"},completedAt:new Date().toISOString()}),new Date().toISOString(),d.id,cutoff).run();
    const {results}=await db.prepare("SELECT id,type,payload,created_at FROM commands WHERE device_id=? AND delivered_at IS NULL AND created_at>=? ORDER BY created_at LIMIT 10").bind(d.id,cutoff).all();
    return json({commands:results.map(r=>({id:r.id,type:r.type,payload:JSON.parse(r.payload),createdAt:r.created_at,expiresAt:new Date(Date.parse(r.created_at)+300000).toISOString()}))});
  }
  if(b.kind==="ack" && typeof b.commandId==="string" && b.commandId.length<=200) {
    await db.prepare("UPDATE commands SET delivered_at=COALESCE(delivered_at,?) WHERE id=? AND device_id=? AND created_at>=?")
      .bind(new Date().toISOString(),b.commandId,d.id,new Date(Date.now()-300000).toISOString()).run();
    return json({accepted:true});
  }
  if(b.kind==="route_points") return storeRouteBatch(env,d,b.body,ctx);
  const paths={result:"/internal/device/result",event:"/internal/events/trigger",live:"/internal/device/live"};
  if(!Object.hasOwn(paths,b.kind) || !b.body || typeof b.body!=="object") return json({error:"Invalid operation"},400);
  const internal=new Request("https://internal"+paths[b.kind],{method:"POST",headers:{"X-DeviceLink-Pairing":env.PAIRING_SECRET,"Content-Type":"application/json"},body:JSON.stringify(b.body)});
  channelDevices.set(internal,d);
  return await backend.fetch(internal,env);
}


// An authenticated diagnostic uses a disposable synthetic principal only.
async function channelSelfTest(env) {
  const canonical=await channelSelfTestOne(env,CHANNEL_URL,false);
  const legacy=await channelSelfTestOne(env,"https://devicelink-channel.ezequielpanza.workers.dev",true);
  return {synthetic:true,canonical,legacy,result:canonical.result===true && legacy.result===true};
}
async function channelSelfTestOne(env,channelUrl,legacy) {
  const email="channel-test-"+crypto.randomUUID()+"@example.invalid";
  const db=requireDb(env), device=await createDevice(env,await digest(email));
  let ws, stage="connect";
  const rpcTest=async (name,args)=>{
    const req=new Request("https://internal/mcp",{method:"POST",
      headers:{"Content-Type":"application/json","oai-authenticated-user-email":email},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})});
    const res=await handleMcp(req,env); const data=await res.json();
    if(data.error) throw Error("Synthetic MCP failed");
    return JSON.parse(data.result.content[0].text);
  };
  try {
    stage="http";
    const httpGet=async (base,binding)=> {
      const response=await (binding ? binding.fetch.bind(binding) : fetch)(base+"/api/device/commands",{
        headers:{Authorization:"Bearer "+device.token},redirect:"manual",signal:AbortSignal.timeout(10000)});
      if(response.status!==200) throw Error("HTTP failed");
      const data=await response.json();
      if(!Array.isArray(data.commands) || data.commands.length) throw Error("Unexpected HTTP response");
    };
    await httpGet(CHANNEL_URL,env.CHANNEL);
    await httpGet("https://devicelink-pair.ezequielpanza.chatgpt.site",env.PAIR);
    stage="connect";
    const connect=await (legacy && env.LEGACY_CHANNEL ? env.LEGACY_CHANNEL.fetch.bind(env.LEGACY_CHANNEL) : env.CHANNEL && !legacy ? env.CHANNEL.fetch.bind(env.CHANNEL) : fetch)(channelUrl+"/socket",{
      headers:{Upgrade:"websocket",Authorization:"Bearer "+device.token},redirect:"manual",signal:AbortSignal.timeout(10000)});
    if(connect.status!==101 || !connect.webSocket) {stage="connect_http_"+connect.status; throw Error("Upgrade failed");}
    stage="ping"; ws=connect.webSocket; const messages=[];
    ws.addEventListener("message",e=>messages.push(String(e.data))); ws.accept();
    const wait=async predicate=>{
      for(let i=0;i<150;i++){const found=messages.find(predicate);if(found!==undefined)return found;
        await new Promise(resolve=>setTimeout(resolve,50))}
      throw Error("Synthetic channel timeout");
    };
    ws.send("ping"); await wait(x=>x==="pong");
    stage="delivery"; const start=Date.now(), queued=await rpcTest("devicelink_send_command",{type:"ping"});
    const raw=await wait(x=>x.startsWith("{") && JSON.parse(x).kind==="command");
    const command=JSON.parse(raw).command;
    if(command.id!==queued.commandId) throw Error("Unexpected command");
    const latencyMs=Date.now()-start;
    stage="result"; ws.send(JSON.stringify({kind:"ack",commandId:command.id}));
    ws.send(JSON.stringify({kind:"result",id:"test-result",body:{commandId:command.id,response:{phase:"executed",synthetic:true}}}));
    const reply=JSON.parse(await wait(x=>x.startsWith("{") && JSON.parse(x).id==="test-result"));
    if(!reply.ok) throw Error("Result rejected");
    const result=await rpcTest("devicelink_get_command_result",{commandId:command.id});
    if(result.status!=="completed") throw Error("Result not persisted");
    stage="reconnect";
    ws.close(1000,"Reconnect test"); messages.length=0;
    const again=await (legacy && env.LEGACY_CHANNEL ? env.LEGACY_CHANNEL.fetch.bind(env.LEGACY_CHANNEL) : env.CHANNEL && !legacy ? env.CHANNEL.fetch.bind(env.CHANNEL) : fetch)(channelUrl+"/socket",{
      headers:{Upgrade:"websocket",Authorization:"Bearer "+device.token},redirect:"manual",signal:AbortSignal.timeout(10000)});
    if(again.status!==101 || !again.webSocket) throw Error("Reconnect failed");
    ws=again.webSocket; ws.addEventListener("message",e=>messages.push(String(e.data))); ws.accept();
    ws.send("ping"); await wait(x=>x==="pong");
    if(messages.some(x=>x.startsWith("{") && JSON.parse(x).kind==="command")) throw Error("Duplicate command");
    return {synthetic:true,http:true,upgrade:true,ping:true,delivery:true,ack:true,result:true,reconnect:true,latencyMs};
  } catch (e) {return {synthetic:true,passed:false,stage,errorType:e instanceof Error ? e.name : "unknown"}}
  finally {
    try{ws?.close(1000,"Test complete")}catch{}
    await db.prepare("DELETE FROM commands WHERE device_id=?").bind(device.id).run();
    await db.prepare("DELETE FROM devices WHERE id=?").bind(device.id).run();
  }
}
// Versioned application settings. System permissions, app allowlists and secrets are never writable.
const routeOptionsSchema={type:"object",properties:{
  mode:{type:"string",enum:["time","distance","both"]},seconds:{type:"integer",minimum:60,maximum:86400},
  meters:{type:"number",minimum:100,maximum:100000},policy:{type:"string",enum:["local","query","auto"]},
  notify:{type:"boolean"}},additionalProperties:false};
const flags=["cloud","wifi_only","notifications","gps","speed","motion","heading","battery","voice","voice_silent",
 "continuous_gps","geofences","speed_alarms","recurring_timers","no_sleep"];
const settingProperties=Object.fromEntries(flags.map(k=>[k,{type:"boolean"}]));
Object.assign(settingProperties,{
 ping_seconds:{type:"integer",enum:[30,60,120,300,600]},
 gps_seconds:{type:"integer",enum:[5,10,30,60,120]},
 gps_disconnect_seconds:{type:"integer",enum:[5,15,30,60,120]},
 voice_rate:{type:"number",minimum:0.5,maximum:2,multipleOf:0.1},
 voice_language:{type:"string",minLength:1,maxLength:200},voice_name:{type:"string",minLength:1,maxLength:200},
 route_end_mode:{type:"string",enum:["duration","manual","stop"]},
 trip_start_kmh:{type:"number",minimum:2,maximum:150},trip_start_seconds:{type:"integer",minimum:10,maximum:600},
 trip_stop_kmh:{type:"number",minimum:0.1,maximum:100},trip_stop_seconds:{type:"integer",minimum:30,maximum:86400},
 route_options:routeOptionsSchema,route_duration_minutes:{type:"integer",minimum:1,maximum:10080},route_deadline:{type:"string",maxLength:40}
});
const patchSchema={type:"object",properties:settingProperties,minProperties:1,additionalProperties:false};
const uuid=x=>typeof x==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
function validValue(v,s) {
 if(s.type==="object") return v && typeof v==="object" && !Array.isArray(v) && Object.entries(v).every(([k,x])=>Object.hasOwn(s.properties,k) && validValue(x,s.properties[k]));
 if(s.type==="boolean") return typeof v==="boolean";
 if(s.type==="string") return typeof v==="string" && v.length>=(s.minLength||0) && v.length<=(s.maxLength||1000) && (!s.enum || s.enum.includes(v));
 if(typeof v!=="number" || !Number.isFinite(v) || (s.type==="integer" && !Number.isInteger(v))) return false;
 return (s.minimum===undefined || v>=s.minimum) && (s.maximum===undefined || v<=s.maximum) &&
   (!s.enum || s.enum.includes(v)) && (!s.multipleOf || Math.abs(v/s.multipleOf-Math.round(v/s.multipleOf))<1e-7);
}
const travelKinds=["trip_started","trip_ended","geofence_enter","geofence_exit","speed_alarm","distance_alarm","altitude_alarm","time_alarm","battery_alarm","charger","connectivity","connection_lost","connection_restored","heading_change","acceleration","braking","tilt","rotation","pressure","temperature","bluetooth_connected","bluetooth_disconnected","audio_output","audio_started","audio_stopped","steps","activity_change","screen_on","screen_off","volume_media","volume_ring","volume_call","volume_alarm","ambient_above","ambient_below","voice_started","voice_ended"];
const travelRuleSchema={type:"object",properties:{
 id:{type:"string",maxLength:36},kind:{type:"string",enum:travelKinds},
 threshold:{type:"number",minimum:-500,maximum:1000000},durationSeconds:{type:"integer",minimum:0,maximum:86400},
 cooldownSeconds:{type:"integer",minimum:30,maximum:86400},repeat:{type:"boolean"},
 comparison:{type:"string",enum:["above","below"]},mode:{type:"string",enum:["threshold","traveled","reference"]},
 latitude:{type:"number",minimum:-90,maximum:90},longitude:{type:"number",minimum:-180,maximum:180},
 hysteresis:{type:"number",minimum:1,maximum:20},atMillis:{type:"integer",minimum:0},includeFix:{type:"boolean"},edge:{type:"string",enum:["any","connected","disconnected","recovered","changed","headphones","car","speaker","other","still","moving","level","mute","unmute"]}},additionalProperties:false};
const eventActionSchema={type:"object",properties:{speak:{type:"boolean"},text:{type:"string",maxLength:500},
 notify:{type:"boolean"},confirm:{type:"boolean"},ttlSeconds:{type:"integer",minimum:5,maximum:86400}},additionalProperties:false};
const deviceIdSchema={type:"string",pattern:"^device_[a-f0-9-]{36}$"};
const poiSchema={type:"object",properties:{
 id:{type:"string",maxLength:36},name:{type:"string",minLength:1,maxLength:120},
 latitude:{type:"number",minimum:-90,maximum:90},longitude:{type:"number",minimum:-180,maximum:180},
 category:{type:"string",minLength:1,maxLength:80},group:{type:"string",maxLength:120},description:{type:"string",maxLength:2000},
 radiusMeters:{type:"number",minimum:10,maximum:100000},boundaryMeters:{type:"number",minimum:10,maximum:100000},
 condition:{type:"string",enum:["approach","enter","exit"]},armed:{type:"boolean"},speak:{type:"boolean"},
 text:{type:"string",maxLength:500},notify:{type:"boolean"}},additionalProperties:false};
const extraTools=[
 {name:"devicelink_event_history_retention",description:"Consulta o cambia la retención cloud de eventos de un dispositivo propio (1 a 90 días). No modifica reglas ni retención local. La limpieza se realiza al recibir eventos.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,days:{type:"integer",minimum:1,maximum:90}},required:["deviceId"],additionalProperties:false}},
 {name:"devicelink_delete_event_history",description:"Borra definitivamente historial cloud de un dispositivo propio. No modifica reglas ni datos locales. Requiere confirmación explícita.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,confirm:{type:"boolean"},before:{type:"string"}},required:["deviceId","confirm"],additionalProperties:false}},

 {name:"devicelink_event_history",description:"Historial cloud de alarmas autorizadas. Sin efectos ni suscripciones. Incluye eventos antiguos disponibles; no reconstruye eventos nunca enviados. Cursor opaco para continuar. ACK cloud no confirma lectura por ChatGPT.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,mode:{type:"string",enum:["latest","range","after"]},from:{type:"string"},to:{type:"string"},kind:{type:"string",enum:travelKinds},cursor:{type:"string",maxLength:512},limit:{type:"integer",minimum:1,maximum:100}},required:["mode"],additionalProperties:false}},

 {name:"devicelink_pois",description:"Gestiona puntos locales con consentimiento remoto específico en Android. list admite offset/limit; save acepta cambios parciales; arm activa o desactiva. Consultá el resultado del comando. No concede permisos Android.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,op:{type:"string",enum:["list","get","save","arm","delete"]},id:{type:"string",maxLength:36},point:poiSchema,armed:{type:"boolean"},confirm:{type:"boolean"},offset:{type:"integer",minimum:0,maximum:1000},limit:{type:"integer",minimum:1,maximum:50}},required:["deviceId","op"],additionalProperties:false}},
 {name:"devicelink_travel_events",description:"Lista y configura reglas o consulta el diagnóstico GPS con consentimiento remoto local. Consultá el resultado del comando. No concede permisos Android.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,action:{type:"string",enum:["list","enable","save","delete","legacy_update","legacy_delete","gps_diagnostics","audio_status","actions_get","actions_set","actions_reset"]},kind:{type:"string",enum:travelKinds},enabled:{type:"boolean"},rule:travelRuleSchema,actions:eventActionSchema,ruleId:{type:"string",maxLength:200},source:{type:"string",enum:["location","timer"]},value:{type:"number",minimum:1,maximum:604800}},required:["deviceId","action"],additionalProperties:false}},
 {name:"devicelink_settings_schema",description:"Esquema v1 de ajustes de aplicación. Requiere consentimiento local para leer o modificar. Permisos Android, aplicaciones permitidas y armado automático son locales.",inputSchema:{type:"object",properties:{},additionalProperties:false}},
 {name:"devicelink_app_version",description:"Lee la versión instalada en vivo desde Android. Devuelve commandId; consultá devicelink_get_command_result. Offline queda pendiente y APK antiguas pueden no soportarlo.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema},required:["deviceId"],additionalProperties:false}},
 {name:"devicelink_get_settings",description:"Solicita los valores actuales al dispositivo indicado. Consultá el resultado del comando devuelto.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema},required:["deviceId"],additionalProperties:false}},
 {name:"devicelink_set_settings",description:"Modifica ajustes autorizados localmente. Cloud y Solo Wi-Fi deben enviarse por separado. Pueden desconectar el canal. Verificá el resultado aplicado.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,schemaVersion:{type:"integer",enum:[1]},values:patchSchema},required:["deviceId","schemaVersion","values"],additionalProperties:false}},
 {name:"devicelink_route_command",description:"Inicia, pausa, reanuda, termina, consulta o sincroniza rutas locales con consentimiento remoto local. Las rutas solo locales nunca se suben.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,action:{type:"string",enum:["start","pause","resume","stop","status","sync","rename"]},routeId:{type:"string"},name:{type:["string","null"],maxLength:160},expectedRevision:{type:"integer",minimum:0},options:routeOptionsSchema,durationSeconds:{type:"integer",minimum:60,maximum:604800},deadline:{type:"string"}},required:["deviceId","action"],additionalProperties:false}},
 {name:"devicelink_route_data",description:"Consulta rutas o puntos confirmados de un dispositivo propio. Retención cloud de 30 días desde recepción, limpieza al acceder. Los datos locales requieren sincronización explícita.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,routeId:{type:"string"},from:{type:"string"},to:{type:"string"},afterSequence:{type:"integer",minimum:0}},required:["deviceId"],additionalProperties:false}},
 {name:"devicelink_delete_route_data",description:"Borra definitivamente una ruta cloud propia. Requiere confirm=true. No borra la copia local.",inputSchema:{type:"object",properties:{deviceId:deviceIdSchema,routeId:{type:"string"},confirm:{type:"boolean"}},required:["deviceId","routeId","confirm"],additionalProperties:false}}
];
async function ownedDevice(env,principal,id) {
 if(typeof id!=="string" || !/^device_[a-f0-9-]{36}$/.test(id)) return null;
 return requireDb(env).prepare("SELECT id FROM devices WHERE id=? AND principal=? AND revoked_at IS NULL").bind(id,principal).first();
}
async function purgeRoutes(db) {
 await ensureRouteNames(db);
 const cutoff=new Date(Date.now()-30*86400000).toISOString();
 await db.prepare("DELETE FROM route_points WHERE received_at < ?").bind(cutoff).run();
 await db.prepare("DELETE FROM route_delivery WHERE NOT EXISTS (SELECT 1 FROM route_points p WHERE p.device_id=route_delivery.device_id AND p.route_id=route_delivery.route_id)").run();
 await db.prepare("DELETE FROM route_names WHERE NOT EXISTS (SELECT 1 FROM route_points p WHERE p.device_id=route_names.device_id AND p.route_id=route_names.route_id)").run();
}
// Names are optional metadata. Only the authenticated device writes them.
// The idempotent migration is also shipped in drizzle/0006_route_names.sql.
async function ensureRouteNames(db) {
 await db.prepare("CREATE TABLE IF NOT EXISTS route_names (device_id TEXT NOT NULL, route_id TEXT NOT NULL, name TEXT, revision INTEGER NOT NULL, PRIMARY KEY(device_id,route_id))").run();
}
function validRouteName(value) {
 return value===null || (typeof value==="string" && value.length<=320 &&
  [...value].length<=80 && value.length>0 && value===value.trim().normalize("NFC") &&
  !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value));
}
async function storeRouteBatch(env,d,b,ctx) {
 const db=requireDb(env);
 if(!uuid(b?.routeId) || !Array.isArray(b.points) || b.points.length<1 || b.points.length>10 ||
    (b.notify!==undefined && typeof b.notify!=="boolean")) return json({error:"Invalid route batch"},400);
 if(b.routeName!==undefined && (!b.routeName || typeof b.routeName!=="object" ||
    !validRouteName(b.routeName.name) || !Number.isSafeInteger(b.routeName.revision) || b.routeName.revision<1))
  return json({error:"Invalid route name"},400);
 const normalized=[];
 for(const p of b.points) {
  if(!p || !uuid(p.id) || p.routeId!==b.routeId || !Number.isSafeInteger(p.sequence) || p.sequence<1 ||
     typeof p.latitude!=="number" || !Number.isFinite(p.latitude) || Math.abs(p.latitude)>90 ||
     typeof p.longitude!=="number" || !Number.isFinite(p.longitude) || Math.abs(p.longitude)>180 ||
     typeof p.accuracyMeters!=="number" || !Number.isFinite(p.accuracyMeters) || p.accuracyMeters<=0 || p.accuracyMeters>50 ||
     !(p.speedKmh===null || (typeof p.speedKmh==="number" && Number.isFinite(p.speedKmh) && p.speedKmh>=0 && p.speedKmh<=540)) ||
     typeof p.measuredAt!=="string" || !Number.isFinite(Date.parse(p.measuredAt)) || Date.parse(p.measuredAt)>Date.now()+300000)
    return json({error:"Invalid point"},400);
  const data=JSON.stringify({id:p.id,routeId:p.routeId,sequence:p.sequence,measuredAt:new Date(p.measuredAt).toISOString(),
    latitude:p.latitude,longitude:p.longitude,accuracyMeters:p.accuracyMeters,speedKmh:p.speedKmh});
  normalized.push({p,data});
 }
 await purgeRoutes(db);
 const received=new Date().toISOString();
 const placeholders=normalized.map(()=>"(?,?,?,?,?,?,?)").join(",");
 await db.prepare("INSERT OR IGNORE INTO route_points (device_id,id,route_id,sequence,measured_at,received_at,data) VALUES "+placeholders)
   .bind(...normalized.flatMap(({p,data})=>[d.id,p.id,b.routeId,p.sequence,new Date(p.measuredAt).toISOString(),received,data])).run();
 const marks=normalized.map(()=>"?").join(",");
 const stored=(await db.prepare("SELECT id,data FROM route_points WHERE device_id=? AND id IN ("+marks+")")
   .bind(d.id,...normalized.map(({p})=>p.id)).all()).results;
 const byId=new Map(stored.map(row=>[row.id,row.data]));
 const acceptedIds=[];
 for(const {p,data} of normalized) {
   if(byId.get(p.id)!==data) return json({error:"Point identity conflict"},409);
   acceptedIds.push(p.id);
 }
 let nameRevision;
 if(b.routeName!==undefined) {
  await ensureRouteNames(db);
  const {name,revision}=b.routeName;
  await db.prepare("INSERT INTO route_names(device_id,route_id,name,revision) VALUES (?,?,?,?) ON CONFLICT(device_id,route_id) DO UPDATE SET name=excluded.name,revision=excluded.revision WHERE excluded.revision>route_names.revision")
   .bind(d.id,b.routeId,name,revision).run();
  const saved=await db.prepare("SELECT name,revision FROM route_names WHERE device_id=? AND route_id=?").bind(d.id,b.routeId).first();
  if(!saved || saved.revision!==revision || saved.name!==name) return json({error:"Route name revision conflict"},409);
  nameRevision=revision;
 }
 let eventState="disabled";
 if(b.notify===true) {
  await db.prepare("INSERT OR IGNORE INTO route_delivery (device_id,route_id,last_notify_at) VALUES (?,?,0)").bind(d.id,b.routeId).run();
  const claim=await db.prepare("UPDATE route_delivery SET last_notify_at=? WHERE device_id=? AND route_id=? AND last_notify_at<=?")
    .bind(Date.now(),d.id,b.routeId,Date.now()-900000).run();
  if(claim.meta?.changes) {
   const deliver=()=>emitActivation(env,{principal:d.principal,deviceId:d.id,triggerType:"route_batch",triggerId:b.routeId,
      occurrenceId:acceptedIds[0],prompt:"Lote de seguimiento de ruta guardado. Ruta "+b.routeId+"."}).catch(()=>null);
   if(ctx?.waitUntil) ctx.waitUntil(deliver()); else await deliver();
   eventState="scheduled";
  } else eventState="rate_limited";
 }
 return json({acceptedIds:[...new Set(acceptedIds)],eventState,...(nameRevision===undefined?{}:{nameRevision})});
}
async function extraCall(request,env,id,name,args) {
 const principal=await callerPrincipal(request);
 if(!principal) return rpcError(id,-32001,"Authenticated user required");
 if(name==="devicelink_event_history") {
  if(!["latest","range","after"].includes(args.mode) || (args.kind!==undefined && !travelKinds.includes(args.kind)) ||
     !Number.isInteger(args.limit??50) || (args.limit??50)<1 || (args.limit??50)>100 ||
     (args.mode==="after" && args.cursor!==undefined && !args.cursor)) return rpcError(id,-32602,"Invalid history request");
  if(args.deviceId && !await ownedDevice(env,principal,args.deviceId)) return rpcError(id,-32004,"Device not available");
  const date=v=>typeof v==="string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
  const from=args.from===undefined?null:date(args.from),to=args.to===undefined?null:date(args.to);
  if((args.from!==undefined&&!from)||(args.to!==undefined&&!to)||(from&&to&&from>to)) return rpcError(id,-32602,"Invalid date range");
  let cursor=null;
  if(args.cursor) {
   try { cursor=JSON.parse(atob(args.cursor)); if(!Array.isArray(cursor)||cursor.length!==2||!date(cursor[0])||typeof cursor[1]!=="string"||cursor[1].length>200) throw Error(); }
   catch { return rpcError(id,-32602,"Invalid cursor"); }
  }
  const db=requireDb(env);
  await ensureHistorySettings(db); // Idempotent schema initialization for older installations.
  // Read-only history query. Expired rows are excluded; cleanup runs on device ingestion.
  let sql="SELECT e.id,e.device_id,e.timestamp,e.data,COALESCE(json_extract(e.data,'$.receivedAt'),e.timestamp) AS cursor_time FROM rule_events e JOIN devices d ON d.id=e.device_id WHERE d.principal=? AND d.revoked_at IS NULL AND json_extract(e.data,'$.trigger_type') IN ("+travelKinds.map(()=>"?").join(",")+") AND COALESCE(json_extract(json_extract(e.data,'$.prompt'),'$.data.phase'),'') <> 'tts_playback'";
  const bind=[principal,...travelKinds];
  sql+=" AND julianday(COALESCE(json_extract(e.data,'$.receivedAt'),e.timestamp)) >= julianday('now') - COALESCE((SELECT retention_days FROM event_history_settings h WHERE h.device_id=e.device_id),30)";
  if(args.deviceId){sql+=" AND e.device_id=?";bind.push(args.deviceId)}
  if(args.kind){sql+=" AND json_extract(e.data,'$.trigger_type')=?";bind.push(args.kind)}
  if(from){sql+=" AND e.timestamp>=?";bind.push(from)}
  if(to){sql+=" AND e.timestamp<=?";bind.push(to)}
  const asc=args.mode==="after";
  const orderTime=asc?"COALESCE(json_extract(e.data,'$.receivedAt'),e.timestamp)":"e.timestamp";
  if(cursor){sql+=asc?" AND (COALESCE(json_extract(e.data,'$.receivedAt'),e.timestamp)>? OR (COALESCE(json_extract(e.data,'$.receivedAt'),e.timestamp)=? AND e.id>?))":" AND (e.timestamp<? OR (e.timestamp=? AND e.id<?))";bind.push(cursor[0],cursor[0],cursor[1])}
  sql+=asc?" ORDER BY COALESCE(json_extract(e.data,'$.receivedAt'),e.timestamp) ASC,e.id ASC LIMIT ?":" ORDER BY e.timestamp DESC,e.id DESC LIMIT ?";
  const limit=args.mode==="latest"?1:(args.limit??50);bind.push(limit+1);
  const rows=(await db.prepare(sql).bind(...bind).all()).results;
  const more=rows.length>limit, page=rows.slice(0,limit);
  const events=page.map(r=>{
   const envelope=JSON.parse(r.data);let payload={};try{payload=JSON.parse(envelope.prompt)}catch{}
   const safe={};for(const k of ["value","dbfs","estimated","durationSeconds","distanceMeters","points","state","accuracyMeters"])
    if(typeof payload.data?.[k]==="number" || typeof payload.data?.[k]==="boolean") safe[k]=payload.data[k];
   return {id:r.id,deviceId:r.device_id,kind:envelope.trigger_type,measuredAt:payload.measuredAt??r.timestamp,
    receivedAt:envelope.receivedAt??null,ruleId:payload.ruleId??null,data:safe,
    transport:"cloud_stored",chatRead:"unknown"};
  });
  const last=page.at(-1);
  const coverage=(await db.prepare("SELECT d.id,d.last_seen_at,h.retention_days,MAX(json_extract(e.data,'$.receivedAt')) AS last_history_received FROM devices d LEFT JOIN event_history_settings h ON h.device_id=d.id LEFT JOIN rule_events e ON e.device_id=d.id WHERE d.principal=? AND d.revoked_at IS NULL"+(args.deviceId?" AND d.id=?":"")+" GROUP BY d.id,d.last_seen_at,h.retention_days").bind(...(args.deviceId?[principal,args.deviceId]:[principal])).all()).results;
  return rpc(id,{content:[{type:"text",text:JSON.stringify({events,devices:coverage.map(d=>({deviceId:d.id,lastCheckIn:d.last_seen_at,lastHistoryReceived:d.last_history_received,retentionDays:d.retention_days??30})),nextCursor:last?btoa(JSON.stringify([asc?last.cursor_time:last.timestamp,last.id])):null,hasMore:more,coverage:"Sólo eventos sincronizados; registros anteriores no almacenados y eventos locales no son recuperables aquí",defaultRetentionDays:30,chatRead:"unknown",queriedAt:new Date().toISOString()})}]});
 }
 if(name==="devicelink_settings_schema") return rpc(id,{content:[{type:"text",text:JSON.stringify({schemaVersion:1,values:patchSchema,readOnly:["Android permissions","authorized apps","Android control","remote consent"],transportChanges:"separate"})}]});
 const d=await ownedDevice(env,principal,args?.deviceId);
 if(!d) return rpcError(id,-32004,"Device not available");
 const db=requireDb(env);
 if(name==="devicelink_event_history_retention") {
  if(args.days!==undefined && (!Number.isInteger(args.days)||args.days<1||args.days>90)) return rpcError(id,-32602,"Invalid retention");
  await ensureHistorySettings(db);
  if(args.days!==undefined) await db.prepare("INSERT INTO event_history_settings(device_id,retention_days) VALUES(?,?) ON CONFLICT(device_id) DO UPDATE SET retention_days=excluded.retention_days").bind(d.id,args.days).run();
  const setting=await db.prepare("SELECT retention_days FROM event_history_settings WHERE device_id=?").bind(d.id).first();
  return rpc(id,{content:[{type:"text",text:JSON.stringify({deviceId:d.id,retentionDays:setting?.retention_days??30,localUnchanged:true})}]});
 }
 if(name==="devicelink_delete_event_history") {
  if(args.confirm!==true || (args.before!==undefined && !Number.isFinite(Date.parse(args.before)))) return rpcError(id,-32602,"Explicit confirmation and valid date required");
  const q="DELETE FROM rule_events WHERE device_id=? AND json_extract(data,'$.trigger_type') IN ("+travelKinds.map(()=>"?").join(",")+")"+(args.before?" AND timestamp < ?":"");
  const result=await db.prepare(q).bind(d.id,...travelKinds,...(args.before?[new Date(args.before).toISOString()]:[])).run();
  return rpc(id,{content:[{type:"text",text:JSON.stringify({deleted:true,localUnchanged:true})}]});
 }
 if(name==="devicelink_route_data" || name==="devicelink_delete_route_data") {
  if(args.routeId!==undefined && !uuid(args.routeId)) return rpcError(id,-32602,"Invalid routeId");
  await purgeRoutes(db);
  await ensureRouteNames(db);
  if(name==="devicelink_delete_route_data") {
   if(!args.routeId || args.confirm!==true) return rpcError(id,-32602,"routeId and confirm=true required");
   await db.batch([db.prepare("DELETE FROM route_points WHERE device_id=? AND route_id=?").bind(d.id,args.routeId),
    db.prepare("DELETE FROM route_delivery WHERE device_id=? AND route_id=?").bind(d.id,args.routeId),
    db.prepare("DELETE FROM route_names WHERE device_id=? AND route_id=?").bind(d.id,args.routeId)]);
   return rpc(id,{content:[{type:"text",text:JSON.stringify({deleted:true,localCopyUnchanged:true})}]});
  }
  if(args.from && !Number.isFinite(Date.parse(args.from)) || args.to && !Number.isFinite(Date.parse(args.to)) ||
     args.afterSequence!==undefined && (!Number.isSafeInteger(args.afterSequence)||args.afterSequence<0))
   return rpcError(id,-32602,"Invalid time range or cursor");
  let rows;
  if(!args.routeId) rows=(await db.prepare("SELECT route_id,COUNT(*) AS points,MIN(measured_at) AS first,MAX(measured_at) AS last FROM route_points WHERE device_id=? AND measured_at>=? AND measured_at<=? GROUP BY route_id ORDER BY last DESC LIMIT 100")
    .bind(d.id,args.from?new Date(args.from).toISOString():"",args.to?new Date(args.to).toISOString():"9999").all()).results;
  else rows=(await db.prepare("SELECT data FROM route_points WHERE device_id=? AND route_id=? AND sequence>? AND measured_at>=? AND measured_at<=? ORDER BY sequence LIMIT 500")
    .bind(d.id,args.routeId,args.afterSequence||0,args.from?new Date(args.from).toISOString():"",args.to?new Date(args.to).toISOString():"9999").all()).results.map(r=>JSON.parse(r.data));
  const names=(await db.prepare("SELECT route_id,name,revision FROM route_names WHERE device_id=?").bind(d.id).all()).results;
  const byRoute=new Map(names.map(n=>[n.route_id,n]));
  if(!args.routeId) rows=rows.map(r=>({...r,name:byRoute.get(r.route_id)?.name ?? null,nameRevision:byRoute.get(r.route_id)?.revision ?? 0}));
  const routeName=args.routeId ? (byRoute.get(args.routeId)?.name ?? null) : null;
  const events=args.routeId ? (await db.prepare("SELECT e.id,e.timestamp,COALESCE((SELECT MAX(d.accepted) FROM deliveries d WHERE d.event_id=e.id),0) AS webhook_accepted FROM rule_events e WHERE e.device_id=? AND e.command_id=? ORDER BY e.timestamp DESC LIMIT 20").bind(d.id,args.routeId).all()).results : [];
  return rpc(id,{content:[{type:"text",text:JSON.stringify({retentionDays:30,...(args.routeId?{routeName}:{}),rows,events,chatDelivery:"Webhook acceptance does not confirm a chat message"})}]});
 }
 let type,payload={};
 if(name==="devicelink_pois") {
  if(!["list","get","save","arm","delete"].includes(args.op) ||
    (["get","arm","delete"].includes(args.op) && !uuid(args.id)) ||
    (args.op==="save" && (!validValue(args.point,poiSchema) || (args.point.id!==undefined && !uuid(args.point.id)))) ||
    (args.op==="arm" && typeof args.armed!=="boolean") || (args.op==="delete" && args.confirm!==true) ||
    (args.offset!==undefined && (!Number.isInteger(args.offset)||args.offset<0||args.offset>1000)) ||
    (args.limit!==undefined && (!Number.isInteger(args.limit)||args.limit<1||args.limit>50)))
    return rpcError(id,-32602,"Invalid POI operation");
  type="travel_events";payload={action:"poi",poi:{op:args.op}};
  for(const k of ["id","point","armed","offset","limit","confirm"]) if(args[k]!==undefined) payload.poi[k]=args[k];
 } else if(name==="devicelink_travel_events") {
  if(!["list","enable","save","delete","legacy_update","legacy_delete","gps_diagnostics","audio_status","actions_get","actions_set","actions_reset"].includes(args.action) ||
     (args.action==="enable" && (!travelKinds.includes(args.kind) || typeof args.enabled!=="boolean")) ||
     (args.action==="save" && (!validValue(args.rule,travelRuleSchema) ||
       (args.rule?.id!==undefined && !uuid(args.rule.id)) || !travelKinds.includes(args.rule?.kind))) ||
     (args.action==="delete" && !uuid(args.ruleId)) ||
     (args.action.startsWith("actions_") && (!travelKinds.includes(args.kind) ||
       (args.ruleId!==undefined && (typeof args.ruleId!=="string" || !args.ruleId.length || args.ruleId.length>200)) ||
       (args.action==="actions_set" && (!validValue(args.actions,eventActionSchema) ||
         typeof args.actions?.speak!=="boolean" || typeof args.actions?.notify!=="boolean" ||
         typeof args.actions?.confirm!=="boolean" || typeof args.actions?.text!=="string" ||
         !Number.isInteger(args.actions?.ttlSeconds) || (args.actions.speak && !args.actions.text.trim()) ||
         (args.actions.confirm && !(args.actions.speak && args.actions.notify)))))) ||
     (args.action.startsWith("legacy_") && (typeof args.ruleId!=="string" || !args.ruleId || args.ruleId.length>200 ||
       !["location","timer"].includes(args.source) ||
       (args.action==="legacy_update" && (!Number.isFinite(args.value) || args.value<1 || args.value>604800)))))
   return rpcError(id,-32602,"Invalid travel event rule");
  type="travel_events";payload={action:args.action};
  for(const k of ["kind","enabled","rule","ruleId","source","value","actions"]) if(args[k]!==undefined) payload[k]=args[k];
 } else if(name==="devicelink_app_version") type="app_version";
 else if(name==="devicelink_get_settings") type="get_settings";
 else if(name==="devicelink_set_settings") {
  if(args.schemaVersion!==1 || !args.values || !Object.keys(args.values).length || !validValue(args.values,patchSchema) ||
     (Object.hasOwn(args.values,"route_duration_minutes") && Object.hasOwn(args.values,"route_deadline")) ||
     (args.values.route_deadline && !Number.isFinite(Date.parse(args.values.route_deadline))) ||
     ((Object.hasOwn(args.values,"cloud") || Object.hasOwn(args.values,"wifi_only")) && Object.keys(args.values).length!==1))
   return rpcError(id,-32602,"Invalid settings patch or schema version");
  type="set_settings";payload={schemaVersion:1,values:args.values};
 } else if(name==="devicelink_route_command") {
  if(!["start","pause","resume","stop","status","sync","rename"].includes(args.action) ||
     (["pause","resume","stop","sync","rename"].includes(args.action) && !uuid(args.routeId)) ||
     (args.action==="rename" && (!Object.hasOwn(args,"name") || !validRouteName(args.name) || !Number.isSafeInteger(args.expectedRevision) || args.expectedRevision<0)) ||
     (args.options && !validValue(args.options,routeOptionsSchema)) ||
     (args.durationSeconds!==undefined && (!Number.isSafeInteger(args.durationSeconds)||args.durationSeconds<60||args.durationSeconds>604800)) ||
     (args.deadline!==undefined && !Number.isFinite(Date.parse(args.deadline))))
   return rpcError(id,-32602,"Invalid route command");
  type="route_"+args.action;
  for(const k of ["routeId","options","durationSeconds","deadline","name","expectedRevision"]) if(args[k]!==undefined) payload[k]=args[k];
 } else return rpcError(id,-32601,"Unknown tool");
 const commandId="cmd_"+crypto.randomUUID();
 await db.prepare("INSERT INTO commands (id,device_id,type,payload,created_at,delivered_at) VALUES (?,?,?,?,?,NULL)")
   .bind(commandId,d.id,type,JSON.stringify(payload),new Date().toISOString()).run();
 await notifyChannel(env,d.id,commandId);
 return rpc(id,{content:[{type:"text",text:JSON.stringify({queued:true,commandId,deviceId:d.id})}]});
}

async function handleMcp(request, env) {
  const call = await request.json(); const { id, method, params = {} } = call; console.info("DeviceLink MCP", JSON.stringify({method, event: method.startsWith("events/") ? params.name : undefined, callbackHost: method === "events/subscribe" ? (() => { try { return new URL(params.delivery?.url).hostname; } catch { return "invalid"; } })() : undefined}));
  if (method === "server/discover") return rpc(id, { resultType: "complete", supportedVersions: [PROTOCOL_VERSION], capabilities: { tools: {}, events: {} } });
  if (method === "initialize") return rpc(id, { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {}, events: {} }, serverInfo: { name: "DeviceLink", version: "0.5.0" } });
  if (method === "notifications/initialized") return new Response(null, { status: 204 });
  if (method === "events/list") { if (!await callerPrincipal(request)) return rpcError(id, -32001, "Authenticated user required"); return rpc(id, { events: [eventDefinition()] }); }
  if (method === "tools/list") return rpc(id, { tools: [{ name: "devicelink_get_command_result", description: "Retrieve the response to a queued command in the current chat. No callback or task is needed. Pass commandId returned by send_command. Returns pending, completed or error; wait briefly and retry pending responses. For speak_text, it reports received, started, played, muted or error separately. Results are scoped to the authenticated user.", inputSchema: {type:"object", properties:{commandId:{type:"string"}}, required:["commandId"], additionalProperties:false}}, { name: "devicelink_list_devices", description: "Lists the caller's linked DeviceLink devices and their last check-in.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }, { name: "devicelink_send_command", description: "Queues a requested command for the caller's latest linked Android device. speak_text requires payload.text (1..500 characters) and reads it aloud when Voice is enabled in APK Settings; it returns receipt and playback state through devicelink_get_command_result, without a subscription. get_location/get_speed request a fresh GPS reading (timeoutSeconds 5..120). set_geofence: latitude, longitude, radiusMeters, transition enter (default) or exit, durationSeconds, oneShot, text. set_speed_alarm: comparison above/below, thresholdKmh, durationSeconds, oneShot, text. list_location_rules/remove_location_rule (ruleId). set_recurring_timer: intervalSeconds (1..604800), text. list_recurring_timers/remove_recurring_timer/pause_recurring_timer (ruleId, paused). start_live requests a bounded live session with fields array (gps, speed, battery), intervalSeconds (1..60), durationSeconds (1..3600); stop_live ends the current session. Read the start command result for the latest sample. Features must be enabled in APK Settings. Only timers, ping and fulfilled rules activate devicelink.triggered.", inputSchema: { type: "object", properties: { type: { type: "string" }, payload: { type: "object" } }, required: ["type"], additionalProperties: false } }, ...extraTools] });
  if (method === "tools/call") {
    if(extraTools.some(t=>t.name===params.name)) return extraCall(request,env,id,params.name,params.arguments || {});
    const account = request.headers.get("oai-authenticated-user-email"); if (!account) return rpcError(id, -32001, "Authenticated user required"); const principal = await digest(account.trim().toLowerCase());
    if (params.name === "devicelink_list_devices") { const { results } = await requireDb(env).prepare("SELECT id, created_at, last_seen_at FROM devices WHERE principal = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC").bind(principal).all(); return rpc(id, { content: [{ type: "text", text: JSON.stringify(results) }] }); }
    if (params.name === "devicelink_get_command_result") {
      const commandId = params.arguments?.commandId;
      if (typeof commandId !== "string" || commandId.length > 200) return rpcError(id, -32602, "commandId is required");
      const row = await requireDb(env).prepare("SELECT c.id, c.type, c.created_at, c.delivered_at, c.event_data FROM commands c JOIN devices d ON d.id = c.device_id WHERE c.id = ? AND d.principal = ? AND d.revoked_at IS NULL").bind(commandId, principal).first();
      if (!row) return rpcError(id, -32004, "Command not available");
      const saved = row.event_data ? JSON.parse(row.event_data) : null;
      const updates = Array.isArray(saved?.responses) ? saved.responses : saved?.response ? [{response:saved.response, completedAt:saved.completedAt}] : [];
      const latest = updates.at(-1);
      const waitingForVoice = ["received", "started", "accepted"].includes(latest?.response?.phase);
      const result = {commandId:row.id, type:row.type, status:!latest ? "pending" : latest.response?.error || latest.response?.phase === "error" ? "error" : waitingForVoice ? "pending" : "completed", createdAt:row.created_at, receivedAt:row.delivered_at, ...(latest ? {response:latest.response, completedAt:latest.completedAt, updates} : {})};
      if(row.type==="app_version" && latest && latest.response?.known!==true) {
        result.versionState="unknown";result.response={known:false,reason:"La APK no informa su versión instalada"};
      } else if(row.type==="app_version") result.versionState=latest ? "read" : "pending";
      return rpc(id, {content:[{type:"text",text:JSON.stringify(result)}]});
    }
    if (params.name === "devicelink_send_command" && params.arguments?.type === "__channel_self_test") { const result=await channelSelfTest(env); return rpc(id,{content:[{type:"text",text:JSON.stringify(result)}]}); }
    if (params.name === "devicelink_send_command") { const type = params.arguments?.type; if (typeof type !== "string" || !type) return rpcError(id, -32602, "A command type is required"); const device = await latestDeviceFor(env, principal); if (!device) return rpcError(id, -32004, "No linked DeviceLink device"); const command = { id: `cmd_${crypto.randomUUID()}`, deviceId: device.id, type, payload: params.arguments?.payload ?? {} }; await requireDb(env).prepare("INSERT INTO commands (id, device_id, type, payload, created_at, delivered_at) VALUES (?, ?, ?, ?, ?, NULL)").bind(command.id, command.deviceId, command.type, JSON.stringify(command.payload), new Date().toISOString()).run(); await notifyChannel(env,device.id,command.id); if (type === "work_test") { const result = await emitActivation(env, { principal, deviceId: device.id, triggerType: "work_test", triggerId: command.id, prompt: "Prueba de entrega DeviceLink → Work" }); return rpc(id, { content: [{ type: "text", text: JSON.stringify(result) }] }); }
    return rpc(id, { content: [{ type: "text", text: JSON.stringify({ queued: true, commandId: command.id, deviceId: command.deviceId }) }] }); }
    return rpcError(id, -32601, "Unknown tool");
  }
  if (method === "events/subscribe") {
    const delivery = params.delivery;
    if (params.name !== EVENT_NAME || delivery?.mode !== "webhook") return rpcError(id, -32602, "Unsupported event subscription");
    if (!validSecret(delivery.secret || "") || !callbackIsAllowed(delivery.url)) return rpcError(id, -32602, "Invalid webhook delivery details");
    const principal = await callerPrincipal(request); if (!principal) return rpcError(id, -32001, "Authenticated user required");
    let filters; try { filters = eventFilters(params.arguments); } catch { return rpcError(id, -32602, "Invalid event filters"); }
    if (filters.device_id && !await requireDb(env).prepare("SELECT id FROM devices WHERE id = ? AND principal = ? AND revoked_at IS NULL").bind(filters.device_id, principal).first()) return rpcError(id, -32004, "Device not available");
    const ttl = typeof params.ttlMs === "number" ? Math.min(Math.max(params.ttlMs, 60_000), DEFAULT_TTL_MS) : DEFAULT_TTL_MS; const expiresAt = new Date(Date.now() + ttl).toISOString();
    const subscription = { id: `sub_${(await digest(`${principal}\n${delivery.url}\n${EVENT_NAME}\n${JSON.stringify(filters)}`)).slice(0, 32)}`, callbackUrl: delivery.url, signingSecret: delivery.secret };
    const db = requireDb(env);
    const verified = await db.prepare("SELECT id FROM subscriptions WHERE id = ? AND signing_secret = ? AND updated_at > ?").bind(subscription.id, subscription.signingSecret, new Date(Date.now() - 300000).toISOString()).first();
    try { if (!verified && !(await verifyCallback(subscription))) return rpcError(id, -32015, "Callback verification failed", { reason: "challenge_failed" }); }
    catch (error) { console.warn("DeviceLink callback exception", JSON.stringify({name:error?.name, message:String(error?.message).replace(/https?:\/\/\S+/g,"[URL]").slice(0,300)})); return rpcError(id, -32015, "Callback verification failed", { reason: "connection_failed" }); }
    await db.prepare("INSERT INTO subscriptions (id, principal, event_name, callback_url, signing_secret, expires_at, updated_at, filters) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET signing_secret = excluded.signing_secret, expires_at = excluded.expires_at, updated_at = excluded.updated_at").bind(subscription.id, principal, EVENT_NAME, subscription.callbackUrl, subscription.signingSecret, expiresAt, new Date().toISOString(), JSON.stringify(filters)).run();
    return rpc(id, { id: subscription.id, refreshBefore: expiresAt, cursor: null, truncated: false });
  }
  if (method === "events/unsubscribe") {
    const principal = await callerPrincipal(request); if (!principal) return rpcError(id, -32001, "Authenticated user required");
    let filters; try { filters = eventFilters(params.arguments); } catch { return rpcError(id, -32602, "Invalid event filters"); }
    if (params.name !== EVENT_NAME || params.delivery?.mode !== "webhook" || typeof params.delivery?.url !== "string") return rpcError(id, -32602, "Invalid subscription identity");
    const subscriptionId = `sub_${(await digest(`${principal}\n${params.delivery.url}\n${EVENT_NAME}\n${JSON.stringify(filters)}`)).slice(0, 32)}`;
    await requireDb(env).prepare("DELETE FROM subscriptions WHERE principal = ? AND id = ?").bind(principal, subscriptionId).run(); return rpc(id, {});
  }
  return rpcError(id, -32601, `Unsupported method: ${method}`);
}

const backend = { async fetch(request, env, ctx) {
  const url = new URL(request.url);
  try {
    if(request.method==="POST" && ["/internal/channel/session","/internal/channel/verify","/internal/channel/op"].includes(url.pathname)) return await channelRoute(request,env,url,ctx);
    if (request.method === "GET" && url.pathname === "/") return new Response("<!doctype html><html lang=es><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>DeviceLink</title><body><main><h1>DeviceLink</h1><p>Puente bidireccional entre Android y ChatGPT Work.</p></main></body></html>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
    if (request.method === "POST" && url.pathname === "/mcp") return handleMcp(request, env);
    if (request.method === "POST" && url.pathname === "/internal/devices") { if (request.headers.get("X-DeviceLink-Pairing") !== env.PAIRING_SECRET) return json({ error: "Unauthorized" }, 401); const account = request.headers.get("X-DeviceLink-Principal"); if (!account) return json({ error: "principal is required" }, 400); return json(await createDevice(env, await digest(account.trim().toLowerCase()))); }
    if (request.method === "POST" && url.pathname === "/internal/events/trigger") { if (request.headers.get("X-DeviceLink-Pairing") !== env.PAIRING_SECRET) return json({ error: "Unauthorized" }, 401); const device = await authenticatedDevice(env, request); if (!device) return json({ error: "Unauthorized" }, 401); const body = await request.json(); if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 4096) return json({ error: "prompt is required" }, 400); await requireDb(env).prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").bind(new Date().toISOString(), device.id).run(); const triggerType = typeof body.triggerType === "string" && body.triggerType ? body.triggerType : "manual"; const triggerId = typeof body.triggerId === "string" && body.triggerId ? body.triggerId : crypto.randomUUID(); const command = await requireDb(env).prepare("SELECT id FROM commands WHERE id = ? AND device_id = ?").bind(triggerId, device.id).first();
      if (body.occurrenceId !== undefined && (typeof body.occurrenceId !== "string" || !body.occurrenceId || body.occurrenceId.length > 100)) return json({error:"Invalid occurrenceId"}, 400);
      if (!command) {
        if(!travelKinds.includes(triggerType) || !uuid(triggerId) || body.occurrenceId!==triggerId)
          return json({error:"Event must reference a requested command or valid travel occurrence"},403);
        let data;try {data=JSON.parse(body.prompt)} catch {return json({error:"Invalid travel event"},400)}
        if(data.eventId!==triggerId || typeof data.ruleId!=="string" || data.ruleId.length>100 ||
           !Number.isSafeInteger(data.measuredAt) || data.measuredAt<946684800000 || data.measuredAt>Date.now()+300000 ||
           !data.data || typeof data.data!=="object" || Array.isArray(data.data)) return json({error:"Invalid travel event"},400);
      }
      await ensureHistorySettings(requireDb(env));
      await requireDb(env).prepare("DELETE FROM rule_events WHERE device_id=? AND julianday(COALESCE(json_extract(data,'$.receivedAt'),timestamp)) < julianday('now') - COALESCE((SELECT retention_days FROM event_history_settings WHERE device_id=?),30)").bind(device.id,device.id).run();
      if(body.historyOnly===true && (command || !travelKinds.includes(triggerType))) return json({error:"Invalid history request"},400);
      if(body.retentionDays!==undefined && !command && travelKinds.includes(triggerType)) {
        if(!Number.isInteger(body.retentionDays) || body.retentionDays<1 || body.retentionDays>90) return json({error:"Invalid retention"},400);
        await ensureHistorySettings(requireDb(env));
        await requireDb(env).prepare("INSERT INTO event_history_settings(device_id,retention_days) VALUES(?,?) ON CONFLICT(device_id) DO NOTHING").bind(device.id,body.retentionDays).run();
      }
      return json(await emitActivation(env, { principal: device.principal, deviceId: device.id, prompt: body.prompt.trim(), triggerType, triggerId, occurrenceId: body.occurrenceId, historyOnly: body.historyOnly === true })); }
    if (request.method === "POST" && url.pathname === "/internal/device/live") {
      if (request.headers.get("X-DeviceLink-Pairing") !== env.PAIRING_SECRET) return json({error:"Unauthorized"},401);
      const device = await authenticatedDevice(env, request); if (!device) return json({error:"Unauthorized"},401);
      let body; try { body = await request.json(); } catch { return json({error:"Invalid JSON"},400); }
      if (!body || typeof body.sessionId !== "string" || body.sessionId.length > 200 || !["live","stopped"].includes(body.phase))
        return json({error:"Invalid session"},400);
      const db = requireDb(env);
      const command = await db.prepare("SELECT type, payload, event_data FROM commands WHERE id = ? AND device_id = ?").bind(body.sessionId,device.id).first();
      if (!command || command.type !== "start_live") return json({error:"Session not available"},403);
      const prior = command.event_data ? JSON.parse(command.event_data) : null;
      if (prior?.response?.phase === "stopped") return json({accepted:true,closed:true});
      const options = JSON.parse(command.payload);
      const allowed = new Set(Array.isArray(options.fields) ? options.fields.filter(x => ["gps","speed","battery"].includes(x)) : []);
      const data = body.data;
      if (body.phase === "live" && (!data || typeof data !== "object" || Array.isArray(data) ||
          Object.keys(data).some(k => !((["latitude","longitude","accuracyMeters"].includes(k) && allowed.has("gps")) ||
              (k === "speedKmh" && allowed.has("speed")) || (k === "batteryPercent" && allowed.has("battery")))) ||
          Object.values(data).some(v => v !== null && (typeof v !== "number" || !Number.isFinite(v)))))
        return json({error:"Invalid sample"},400);
      const completedAt = new Date().toISOString();
      const response = {phase:body.phase, ...(body.phase === "live" ? {measuredAt: String(body.measuredAt ?? "").slice(0,50), data} : {})};
      const saved = {response,completedAt,responses:[{response,completedAt}]};
      await db.prepare("UPDATE commands SET event_data = ?, event_timestamp = COALESCE(event_timestamp, ?) WHERE id = ? AND device_id = ?")
        .bind(JSON.stringify(saved),completedAt,body.sessionId,device.id).run();
      return json({accepted:true});
    }
    if (request.method === "POST" && url.pathname === "/internal/device/result") {
      if (request.headers.get("X-DeviceLink-Pairing") !== env.PAIRING_SECRET) return json({error:"Unauthorized"},401);
      const device = await authenticatedDevice(env, request); if (!device) return json({error:"Unauthorized"},401);
      const body = await request.json();
      if (typeof body.commandId !== "string" || !body.response || typeof body.response !== "object" || Array.isArray(body.response) || JSON.stringify(body.response).length > 64000) return json({error:"Invalid response"},400);
      const db = requireDb(env);
      const command = await db.prepare("SELECT id, type, event_data FROM commands WHERE id = ? AND device_id = ?").bind(body.commandId,device.id).first();
      if (!command) return json({error:"Command not available"},403);
      const completedAt = new Date().toISOString();
      const prior = command.event_data ? JSON.parse(command.event_data) : null;
      const previous = Array.isArray(prior?.responses) ? prior.responses : prior?.response ? [{response:prior.response,completedAt:prior.completedAt}] : [];
      const multi = ["speak_text","set_settings","route_sync"].includes(command.type);
      const updates = multi ? previous : previous.slice(0, 1);
      const fingerprint = JSON.stringify(body.response);
      if (multi) {
        if (!updates.some((update) => JSON.stringify(update.response) === fingerprint)) updates.push({response:body.response,completedAt});
      } else if (updates.length === 0) updates.push({response:body.response,completedAt});
      const saved = {response:updates.at(-1)?.response,completedAt:updates.at(-1)?.completedAt,responses:updates};
      await db.prepare("UPDATE commands SET event_data = ?, event_timestamp = COALESCE(event_timestamp, ?) WHERE id = ? AND device_id = ?").bind(JSON.stringify(saved),completedAt,body.commandId,device.id).run();
      return json({accepted:true});
    }
    if (request.method === "GET" && url.pathname === "/internal/device/commands") { if (request.headers.get("X-DeviceLink-Pairing") !== env.PAIRING_SECRET) return json({ error: "Unauthorized" }, 401); const commands = await deviceCommands(env, request); return commands ? json(commands) : json({ error: "Unauthorized" }, 401); }
    if (request.method === "GET" && url.pathname === "/api/status") {
      const principal = await callerPrincipal(request); if (!principal) return json({ error: "Unauthorized" }, 401);
      const db = requireDb(env); const [subscriptions, deliveries] = await Promise.all([
        db.prepare("SELECT COUNT(*) AS count FROM subscriptions WHERE principal = ? AND expires_at > ?").bind(principal, new Date().toISOString()).first(),
        db.prepare("SELECT d.event_id, d.subscription_id, d.occurred_at, d.accepted, d.status_code FROM deliveries d JOIN subscriptions s ON s.id = d.subscription_id WHERE s.principal = ? ORDER BY d.id DESC LIMIT 10").bind(principal).all()]);
      return json({ activeSubscriptions: subscriptions.count, recentDeliveries: deliveries.results });
    }
    return new Response("Not found", { status: 404 });
  } catch (error) { console.error("DeviceLink failure", error instanceof Error ? error.message : "Unknown error"); return json({ error: "Service unavailable" }, 503); }
} };

export default backend;
