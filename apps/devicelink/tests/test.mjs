import {Miniflare} from "miniflare";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import path from "node:path";
const root=path.resolve(import.meta.dirname,".."), secret="synthetic-test-secret-not-for-production";
const mf=new Miniflare({workers:[
 {name:"backend",modules:true,modulesRoot:root,scriptPath:root+"/mcp/dist/server/index.js",compatibilityDate:"2026-07-28",d1Databases:{DB:"test"},serviceBindings:{CHANNEL:"channel",LEGACY_CHANNEL:"legacy",PAIR:"pair"},bindings:{PAIRING_SECRET:secret,CHANNEL_BRIDGE_SECRET:secret}},
 {name:"pair",modules:true,modulesRoot:root,scriptPath:root+"/pairing/dist/server/index.js",compatibilityDate:"2026-07-28",serviceBindings:{BACKEND:"backend"},bindings:{PAIRING_SECRET:secret,PRIVATE_SITE_URL:"https://backend.test",PRIVATE_SITE_BEARER:"synthetic",CHANNEL_SITE_URL:"https://backend.test",CHANNEL_SITE_BEARER:"synthetic",CHANNEL_BRIDGE_SECRET:secret}},
 {name:"legacy",modules:true,modulesRoot:root,scriptPath:root+"/cloudflare/legacy-worker.mjs",compatibilityDate:"2026-07-28",durableObjects:{DEVICELINK_SOCKETS:{className:"DeviceSocket",useSQLite:true}},serviceBindings:{PAIR:"pair"}},
 {name:"channel",modules:true,modulesRoot:root,scriptPath:root+"/cloudflare/worker.mjs",compatibilityDate:"2026-07-28",durableObjects:{DEVICELINK_SOCKETS:{className:"DeviceSocket",scriptName:"legacy",useSQLite:true}},serviceBindings:{PAIR:"pair"}}
]});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try {
 const db=await mf.getD1Database("DB","backend");
 for(const f of ["0000_activador.sql","0001_devices.sql","0002_commands.sql","0003_event_filters.sql","0004_rule_events.sql","0005_route_points.sql","0006_route_names.sql"]) {
  const sql=await readFile(root+"/mcp/drizzle/"+f,"utf8");
  for(const s of sql.split(";").map(x=>x.trim()).filter(Boolean)) await db.prepare(s).run();
 }
 const backend=await mf.getWorker("backend"), channel=await mf.getWorker("channel"),pair=await mf.getWorker("pair");
 const post=(worker,url,body,headers={})=>worker.fetch(url,{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
 const pairing={"X-DeviceLink-Pairing":secret,"X-DeviceLink-Principal":"test@example.invalid"};
 const register=async principal=>(await (await post(backend,"https://backend.test/internal/devices",{},{...pairing,"X-DeviceLink-Principal":principal})).json());
 const a=await register("a@example.invalid"), b=await register("b@example.invalid");
 const connect=token=>channel.fetch("https://channel.test/socket",{headers:{Upgrade:"websocket",Authorization:"Bearer "+token}});
 assert.equal((await connect("bad")).status,401);
 assert.equal((await post(channel,"https://channel.test/notify",{proof:"forged"})).status,401);
 assert.equal((await channel.fetch("https://channel.test/api/device/commands",{headers:{Authorization:"Bearer bad"}})).status,401);
 const beat=await channel.fetch("https://channel.test/api/device/commands",{headers:{Authorization:"Bearer "+a.token}});
 assert.equal(beat.status,200); assert.equal((await beat.json()).commands.length,0);
 assert.equal((await channel.fetch("https://channel.test/api/device/commands",{method:"POST",headers:{Authorization:"Bearer "+a.token}})).status,405);
 const sa=await connect(a.token), sb=await connect(b.token); assert.equal(sa.status,101);assert.equal(sb.status,101);
 const wa=sa.webSocket,wb=sb.webSocket;wa.accept();wb.accept();
 const ma=[],mb=[];wa.addEventListener("message",e=>ma.push(e.data));wb.addEventListener("message",e=>mb.push(e.data));
 async function wait(arr,fn) {for(let i=0;i<200;i++){const v=arr.find(fn);if(v!==undefined)return v;await sleep(20)}throw Error("message timeout")}
 wa.send("ping"); await wait(ma,x=>x==="pong");
 const start=performance.now();
 const rpc=async (email,name,args)=>(await (await post(backend,"https://backend.test/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}},{"oai-authenticated-user-email":email})).json());
 const diagnostic=await rpc("a@example.invalid","devicelink_send_command",{type:"__channel_self_test"});
 const diag=JSON.parse(diagnostic.result.content[0].text); assert.equal(diag.result,true); assert.equal(diag.canonical.result,true); assert.equal(diag.legacy.result,true);
 const sent=await rpc("a@example.invalid","devicelink_send_command",{type:"speak_text",payload:{text:"synthetic test"}});
 const id=JSON.parse(sent.result.content[0].text).commandId;
 const cmd=JSON.parse(await wait(ma,x=>typeof x==="string"&&x.startsWith("{")&&JSON.parse(x).kind==="command"));
 assert.equal(cmd.command.id,id);assert.equal(mb.filter(x=>String(x).includes(id)).length,0);
 const latency=performance.now()-start;
 wa.send(JSON.stringify({kind:"ack",commandId:id}));await sleep(100);
 assert.ok((await db.prepare("SELECT delivered_at FROM commands WHERE id=?").bind(id).first()).delivered_at);
 wa.send(JSON.stringify({kind:"result",id:"r1",body:{commandId:id,response:{phase:"played"}}}));
 const reply=JSON.parse(await wait(ma,x=>typeof x==="string"&&x.startsWith("{")&&JSON.parse(x).id==="r1"));assert.equal(reply.ok,true);
 const result=await rpc("a@example.invalid","devicelink_get_command_result",{commandId:id});assert.ok(result.result);
 const other=await rpc("b@example.invalid","devicelink_get_command_result",{commandId:id});assert.ok(other.error);
 wa.close();await sleep(60);
 const next=await rpc("a@example.invalid","devicelink_send_command",{type:"ping"});
 const nextId=JSON.parse(next.result.content[0].text).commandId;
 const again=await connect(a.token);again.webSocket.accept();const replay=[];again.webSocket.addEventListener("message",e=>replay.push(e.data));
 const nextCmd=JSON.parse(await wait(replay,x=>String(x).includes('"kind":"command"')));
 assert.equal(nextCmd.command.id,nextId);assert.ok(!replay.some(x=>String(x).includes(id)));
 again.webSocket.send(JSON.stringify({kind:"ack",commandId:nextId}));await sleep(100);
 const legacy=await pair.fetch("https://pair.test/api/device/commands",{headers:{Authorization:"Bearer "+a.token}});
 assert.equal(legacy.status,200);assert.equal((await legacy.json()).commands.length,0);
 // New MCP tools use explicit device ownership and the same WSS channel.
 const schema=await rpc("a@example.invalid","devicelink_settings_schema",{});
 assert.equal(JSON.parse(schema.result.content[0].text).schemaVersion,1);
 assert.ok((await rpc("b@example.invalid","devicelink_get_settings",{deviceId:a.id})).error);
 assert.ok((await rpc("a@example.invalid","devicelink_set_settings",{deviceId:a.id,schemaVersion:1,values:{gps_seconds:999}})).error);
 assert.ok((await rpc("a@example.invalid","devicelink_set_settings",{deviceId:a.id,schemaVersion:1,values:{android_apps:true}})).error);
 assert.ok((await rpc("a@example.invalid","devicelink_set_settings",{deviceId:a.id,schemaVersion:1,values:{trip_armed:true}})).error);
 assert.ok((await rpc("a@example.invalid","devicelink_set_settings",{deviceId:a.id,schemaVersion:1,values:{trip_stop_seconds:1}})).error);
 const tripConfig=await rpc("a@example.invalid","devicelink_set_settings",{deviceId:a.id,schemaVersion:1,values:{route_end_mode:"stop",trip_stop_seconds:600,trip_start_kmh:5}});
 assert.ok(tripConfig.result);
 // Drain the synthetic settings command before the next assertion.
 const tripId=JSON.parse(tripConfig.result.content[0].text).commandId;
 await wait(replay,x=>String(x).includes(tripId));
 again.webSocket.send(JSON.stringify({kind:"ack",commandId:tripId}));

 const setting=await rpc("a@example.invalid","devicelink_set_settings",{deviceId:a.id,schemaVersion:1,values:{gps_seconds:30}});
 const sid=JSON.parse(setting.result.content[0].text).commandId;
 const sc=JSON.parse(await wait(replay,x=>String(x).includes(sid)));
 assert.equal(sc.command.type,"set_settings");
 again.webSocket.send(JSON.stringify({kind:"ack",commandId:sid}));
 again.webSocket.send(JSON.stringify({kind:"result",id:"settings-result",body:{commandId:sid,response:{phase:"applied",settings:{schemaVersion:1}}}}));
 await wait(replay,x=>String(x).includes('"id":"settings-result"'));
 const route=crypto.randomUUID(), point=crypto.randomUUID();
 const body={routeId:route,notify:false,points:[{id:point,routeId:route,sequence:1,measuredAt:new Date().toISOString(),latitude:12,longitude:34,accuracyMeters:5,speedKmh:null}]};
 const upload=async (ws,id,b)=>{ws.send(JSON.stringify({kind:"route_points",id,body:b}));return JSON.parse(await wait(replay,x=>String(x).includes('"id":"'+id+'"')))};
 const saved=await upload(again.webSocket,"route1",body);assert.equal(saved.ok,true);assert.deepEqual(saved.data.acceptedIds,[point]);
 assert.equal((await upload(again.webSocket,"route-retry",body)).ok,true);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM route_points WHERE device_id=?").bind(a.id).first()).n,1);
 const conflict=structuredClone(body);conflict.points[0].latitude=13;
 assert.equal((await upload(again.webSocket,"route-conflict",conflict)).ok,false);
 const invalid=structuredClone(body);invalid.points[0].accuracyMeters=999;
 assert.equal((await upload(again.webSocket,"route-invalid",invalid)).ok,false);
 const named={...body,routeName:{name:"Ruta café",revision:1}};
 const namedAck=await upload(again.webSocket,"name-1",named);assert.equal(namedAck.data.nameRevision,1);
 assert.equal((await upload(again.webSocket,"name-retry",named)).data.nameRevision,1);
 const newer={...body,routeName:{name:"Ruta norte",revision:2}};
 assert.equal((await upload(again.webSocket,"name-2",newer)).data.nameRevision,2);
 assert.equal((await upload(again.webSocket,"name-stale",named)).ok,false);
 assert.equal((await upload(again.webSocket,"name-invalid",{...body,routeName:{name:"bad\nname",revision:3}})).ok,false);
 const namedRows=JSON.parse((await rpc("a@example.invalid","devicelink_route_data",{deviceId:a.id})).result.content[0].text).rows;
 assert.equal(namedRows.find(x=>x.route_id===route).name,"Ruta norte");
 assert.ok((await rpc("b@example.invalid","devicelink_route_data",{deviceId:a.id})).error);
 assert.ok((await rpc("a@example.invalid","devicelink_route_command",{deviceId:a.id,action:"rename",routeId:route,name:"bad\nname",expectedRevision:2})).error);
 const rename=await rpc("a@example.invalid","devicelink_route_command",{deviceId:a.id,action:"rename",routeId:route,name:"Nuevo",expectedRevision:2});
 assert.ok(rename.result);
 const renameId=JSON.parse(rename.result.content[0].text).commandId;
 const renameCommand=JSON.parse(await wait(replay,x=>String(x).includes(renameId)));
 assert.equal(renameCommand.command.type,"route_rename");
 again.webSocket.send(JSON.stringify({kind:"ack",commandId:renameId}));
 const eventRoute=crypto.randomUUID(), eventPoint=crypto.randomUUID();
 const eventBatch={routeId:eventRoute,notify:true,points:[{...body.points[0],id:eventPoint,routeId:eventRoute}]};
 const eventReply=await upload(again.webSocket,"route-event",eventBatch);
 assert.equal(eventReply.ok,true);assert.equal(eventReply.data.eventState,"scheduled");
 assert.equal((await upload(again.webSocket,"route-event-retry",eventBatch)).data.eventState,"rate_limited");
 const deleted=await rpc("a@example.invalid","devicelink_delete_route_data",{deviceId:a.id,routeId:eventRoute,confirm:true});
 assert.equal(JSON.parse(deleted.result.content[0].text).deleted,true);
 const own=await rpc("a@example.invalid","devicelink_route_data",{deviceId:a.id,routeId:route});
 assert.equal(JSON.parse(own.result.content[0].text).rows.length,1);
 assert.ok((await rpc("b@example.invalid","devicelink_route_data",{deviceId:a.id,routeId:route})).error);
 assert.ok((await rpc("a@example.invalid","devicelink_delete_route_data",{deviceId:a.id,routeId:route,confirm:false})).error);
 await db.prepare("UPDATE route_points SET received_at=? WHERE device_id=?").bind("2000-01-01T00:00:00.000Z",a.id).run();
 const expired=await rpc("a@example.invalid","devicelink_route_data",{deviceId:a.id,routeId:route});
 assert.equal(JSON.parse(expired.result.content[0].text).rows.length,0);
 await db.prepare("UPDATE devices SET revoked_at=? WHERE id=?").bind(new Date().toISOString(),a.id).run();
 assert.equal((await connect(a.token)).status,401);
 wb.close();again.webSocket.close();
 console.log(JSON.stringify({runtime:"workerd",auth:"pass",isolation:"pass",notify:"pass",ack:"pass",result:"pass",reconnect:"pass",legacy:"pass",revocation:"pass",localRoundTripMs:Math.round(latency)}));
} finally {await mf.dispose()}
