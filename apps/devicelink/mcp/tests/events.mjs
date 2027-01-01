import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { webcrypto, createHmac } from 'node:crypto';
const root = new URL('../', import.meta.url);
const worker = (await import(`data:text/javascript;base64,${Buffer.from(readFileSync(new URL('dist/server/index.js', root))).toString('base64')}`)).default;
const file = `${mkdtempSync(`${tmpdir()}/devicelink-test-`)}/test.sqlite`;
function sql(query, args=[], script=false) {
 const code = 'import sqlite3,json,sys\nc=sqlite3.connect(sys.argv[1]);c.row_factory=sqlite3.Row\np=json.load(sys.stdin)\nif p["script"]: c.executescript(p["sql"]); rows=[]\nelse: rows=[dict(x) for x in c.execute(p["sql"],p["args"])]\nc.commit();print(json.dumps(rows))';
 const r=spawnSync('python',['-c',code,file],{input:JSON.stringify({sql:query,args,script}),encoding:'utf8'});
 if(r.status) throw Error(r.stderr);return JSON.parse(r.stdout);
}
for (const name of ['0000_activador','0001_devices','0002_commands','0003_event_filters','0004_rule_events']) sql(readFileSync(new URL(`drizzle/${name}.sql`,root),'utf8'),[],true);
const env={PAIRING_SECRET:'test',DB:{prepare(query){return {bind(...args){return {async first(){return sql(query,args)[0]||null},async all(){return {results:sql(query,args)}},async run(){sql(query,args);return {success:true}}}}}}}};
const secret='whsec_'+Buffer.alloc(32,7).toString('base64');let received=[];
globalThis.fetch=async (url, options)=>{
 const headers=options.headers, body=JSON.parse(options.body);
 assert.equal(headers['webhook-signature'],'v1,'+createHmac('sha256',Buffer.alloc(32,7)).update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${options.body}`).digest('base64'));
 assert.equal(options.redirect,'manual');
 if(body.type==='verification')return Response.json({challenge:body.challenge});
 received.push({url,event:body});return new Response(null,{status:202});
};
async function mcp(account,method,params={}){return (await worker.fetch(new Request('https://test/mcp',{method:'POST',headers:{'oai-authenticated-user-email':account,'Content-Type':'application/json'},body:JSON.stringify({id:1,method,params})}),env)).json()}
async function pair(account){return (await worker.fetch(new Request('https://test/internal/devices',{method:'POST',headers:{'X-DeviceLink-Pairing':'test','X-DeviceLink-Principal':account}}),env)).json()}
const a=await pair('a@example.com'),b=await pair('b@example.com');
function subscription(url,args={}){return {name:'devicelink.triggered',arguments:args,delivery:{mode:'webhook',url,secret}}}
const s1=subscription('https://chatgpt.com/callback/a');
const s2=subscription('https://chatgpt.com/callback/a2',{trigger_type:'ping',device_id:a.id});
const first=await mcp('a@example.com','events/subscribe',s1);assert.ok(first.result.id);
assert.equal((await mcp('a@example.com','events/subscribe',s1)).result.id,first.result.id);
const filtered=await mcp('a@example.com','events/subscribe',s2);assert.ok(filtered.result.id);
assert.equal((await mcp('a@example.com','events/subscribe',subscription('https://chatgpt.com/callback/a2',{device_id:a.id,trigger_type:'ping'}))).result.id,filtered.result.id);
await mcp('b@example.com','events/subscribe',subscription('https://chatgpt.com/callback/b'));
assert.ok((await mcp('a@example.com','events/subscribe',subscription('https://127.0.0.1/callback'))).error);
assert.ok((await mcp('a@example.com','events/subscribe',subscription('https://chatgpt.com/callback/x',{device_id:b.id}))).error);
const queued=await mcp('a@example.com','tools/call',{name:'devicelink_send_command',arguments:{type:'ping'}});
const command=JSON.parse(queued.result.content[0].text);
async function trigger(id){return worker.fetch(new Request('https://test/internal/events/trigger',{method:'POST',headers:{'X-DeviceLink-Pairing':'test','X-DeviceLink-Token':a.token},body:JSON.stringify({triggerId:id,triggerType:'ping',prompt:'pong'})}),env)}
assert.equal((await trigger('unsolicited')).status,403);
assert.equal((await trigger(command.commandId)).status,200);
assert.equal(received.length,2);assert.ok(received.every(x=>x.url!=='https://chatgpt.com/callback/b'));
await trigger(command.commandId);assert.equal(received.length,2,'successful deliveries must not repeat');
async function occurrence(occurrenceId){return worker.fetch(new Request('https://test/internal/events/trigger',{method:'POST',headers:{'X-DeviceLink-Pairing':'test','X-DeviceLink-Token':a.token},body:JSON.stringify({triggerId:command.commandId,triggerType:'recurring_timer',prompt:'Check',occurrenceId})}),env)}
assert.equal((await occurrence('tick1')).status,200);
assert.equal(received.length,3);
await occurrence('tick1');assert.equal(received.length,3,'same tick must be idempotent');
await occurrence('tick2');assert.equal(received.length,4,'new tick must deliver a distinct event');
assert.notEqual(received[2].event.eventId,received[3].event.eventId);
assert.equal((await occurrence({bad:true})).status,400);
await mcp('a@example.com','events/unsubscribe',s1);
await mcp('a@example.com','events/unsubscribe',s1);
assert.equal(sql('SELECT COUNT(*) n FROM subscriptions WHERE principal = (SELECT principal FROM devices WHERE id = ?)',[a.id])[0].n,1);
console.log('PASS: subscriptions, account isolation, filters, callback signatures, unsolicited-event rejection, deduplication, unsubscribe');

const query = JSON.parse((await mcp('a@example.com','tools/call',{name:'devicelink_send_command',arguments:{type:'get_location'}})).result.content[0].text);
const resultParams={name:'devicelink_get_command_result',arguments:{commandId:query.commandId}};
assert.equal(JSON.parse((await mcp('a@example.com','tools/call',resultParams)).result.content[0].text).status,'pending');
assert.ok((await mcp('b@example.com','tools/call',resultParams)).error);
const before=received.length;
async function reply(token, commandId, response){return worker.fetch(new Request('https://test/internal/device/result',{method:'POST',headers:{'X-DeviceLink-Pairing':'test','X-DeviceLink-Token':token},body:JSON.stringify({commandId,response})}),env)}
assert.equal((await reply(b.token,query.commandId,{latitude:1})).status,403);
assert.equal((await reply(a.token,query.commandId,{latitude:40,longitude:-3,speedKmh:null})).status,200);
assert.equal(received.length,before,'queries must not invoke any callback');
assert.equal((await reply(a.token,query.commandId,{latitude:99})).status,200);
const answer=JSON.parse((await mcp('a@example.com','tools/call',resultParams)).result.content[0].text);
assert.equal(answer.status,'completed');assert.equal(answer.response.latitude,40,'response retries are idempotent');assert.equal(answer.response.speedKmh,null);
console.log('PASS: direct responses, pending/completed, account/device isolation, no callbacks, idempotent replies');

const voice = JSON.parse((await mcp('a@example.com','tools/call',{name:'devicelink_send_command',arguments:{type:'speak_text',payload:{text:'Prueba'}}})).result.content[0].text);
const voiceParams={name:'devicelink_get_command_result',arguments:{commandId:voice.commandId}};
assert.equal((await reply(a.token,voice.commandId,{phase:'received'})).status,200);
let voiceResult=JSON.parse((await mcp('a@example.com','tools/call',voiceParams)).result.content[0].text);
assert.equal(voiceResult.status,'pending');assert.equal(voiceResult.response.phase,'received');
assert.equal((await reply(a.token,voice.commandId,{phase:'played'})).status,200);
voiceResult=JSON.parse((await mcp('a@example.com','tools/call',voiceParams)).result.content[0].text);
assert.equal(voiceResult.status,'completed');assert.equal(voiceResult.response.phase,'played');assert.equal(voiceResult.updates.length,2);
console.log('PASS: voice command receipt and playback states stay separate without callbacks');

const liveCommand = JSON.parse((await mcp('a@example.com','tools/call',{name:'devicelink_send_command',arguments:{type:'start_live',payload:{fields:['gps','battery'],durationSeconds:30}}})).result.content[0].text);
async function sample(token, body) {
 return worker.fetch(new Request('https://test/internal/device/live',{method:'POST',headers:{'X-DeviceLink-Pairing':'test','X-DeviceLink-Token':token},body:JSON.stringify(body)}),env);
}
assert.equal((await sample(b.token,{sessionId:liveCommand.commandId,phase:'live',data:{latitude:1}})).status,403);
assert.equal((await sample(a.token,{sessionId:liveCommand.commandId,phase:'live',data:{speedKmh:10}})).status,400);
assert.equal((await sample(a.token,{sessionId:liveCommand.commandId,phase:'live',data:{latitude:1,longitude:2,batteryPercent:75}})).status,200);
const liveResult = JSON.parse((await mcp('a@example.com','tools/call',{name:'devicelink_get_command_result',arguments:{commandId:liveCommand.commandId}})).result.content[0].text);
assert.equal(liveResult.response.data.batteryPercent,75);
assert.equal((await sample(a.token,{sessionId:liveCommand.commandId,phase:'stopped'})).status,200);
assert.equal((await (await sample(a.token,{sessionId:liveCommand.commandId,phase:'live',data:{latitude:3}})).json()).closed,true);
console.log('PASS: live session isolation, allowed fields, latest sample, closed session');

const {randomUUID}=await import('node:crypto');
const eid=randomUUID(), stamp=Date.now();
async function travel(token,kind,id=eid,prompt=JSON.stringify({eventId:id,ruleId:'test-rule',measuredAt:stamp,data:{value:12}})) {
 return worker.fetch(new Request('https://test/internal/events/trigger',{method:'POST',
   headers:{'X-DeviceLink-Pairing':'test','X-DeviceLink-Token':token},
   body:JSON.stringify({triggerId:id,triggerType:kind,occurrenceId:id,prompt})}),env);
}
await mcp('a@example.com','events/subscribe',subscription('https://chatgpt.com/callback/travel',{trigger_type:'trip_started',device_id:a.id}));
const prior=received.length;
const accepted=await travel(a.token,'trip_started');assert.equal(accepted.status,200);
assert.ok((await accepted.json()).eventId);
const delivered=received.length;await travel(a.token,'trip_started');assert.equal(received.length,delivered);
assert.ok(delivered>prior);assert.ok(received.slice(prior).every(x=>x.url!=='https://chatgpt.com/callback/b'));
assert.equal((await travel(a.token,'not_allowed',randomUUID())).status,403);
assert.equal((await travel(a.token,'trip_ended',randomUUID(),'invalid')).status,400);
assert.equal((await travel('invalid','trip_started',randomUUID())).status,401);
const list=await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'list'}});
assert.ok(JSON.parse(list.result.content[0].text).commandId);
assert.ok((await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:b.id,action:'list'}})).error);
assert.ok((await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'enable',kind:'unknown',enabled:true}})).error);
console.log('PASS: travel event durable idempotency, account isolation, validation, MCP command');
for (const kind of ['bluetooth_connected','bluetooth_disconnected','audio_output','audio_started','audio_stopped','steps','activity_change','screen_on','screen_off']) {
 const result=await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'enable',kind,enabled:true}});
 assert.ok(result.result,JSON.stringify(result));
 const denied=await mcp('b@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'enable',kind,enabled:true}});
 assert.ok(denied.error,JSON.stringify(denied));
}
const step=await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'save',rule:{kind:'steps',threshold:500,cooldownSeconds:60,repeat:true,comparison:'above',edge:'any'}}});
assert.ok(step.result,JSON.stringify(step));
const invalid=await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'save',rule:{kind:'activity_change',edge:'secret'}}});
assert.ok(invalid.error);
console.log('PASS: new signal MCP commands, scoped access and invalid filters');
const poiCall=async(account,deviceId,extra)=>mcp(account,'tools/call',{name:'devicelink_pois',arguments:{deviceId,...extra}});
assert.ok((await poiCall('a@example.com',a.id,{op:'list',limit:50})).result);
assert.ok((await poiCall('b@example.com',a.id,{op:'list'})).error);
assert.ok((await poiCall('a@example.com',a.id,{op:'delete',id:crypto.randomUUID()})).error);
assert.ok((await poiCall('a@example.com',a.id,{op:'save',point:{latitude:91}})).error);
assert.ok((await poiCall('a@example.com',a.id,{op:'save',point:{name:'Fixture',latitude:10,longitude:20}})).result);
console.log('PASS: POI MCP validation and account isolation');
for(const kind of ['volume_media','volume_ring','volume_call','volume_alarm','ambient_above','ambient_below','voice_started','voice_ended']) {
 const res=await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'enable',kind,enabled:true}});
 assert.ok(res.result,JSON.stringify(res));
}
const audioStatus=await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'audio_status'}});
assert.ok(audioStatus.result);
assert.ok((await mcp('b@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'audio_status'}})).error);
const audioRule=await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'save',rule:{kind:'ambient_above',threshold:-35,hysteresis:3,durationSeconds:2,cooldownSeconds:60,repeat:true,comparison:'above'}}});
assert.ok(audioRule.result);
const captureRemote=await mcp('a@example.com','tools/call',{name:'devicelink_travel_events',arguments:{deviceId:a.id,action:'start_capture'}});
assert.ok(captureRemote.error);
console.log('PASS: audio event schemas, read-only status, account isolation and no remote microphone activation');
const historyCall=async(account,args)=>mcp(account,'tools/call',{name:'devicelink_event_history',arguments:args});
const c=await pair('c@example.com');
async function historyEvent(token,id,measuredAt,historyOnly=true) {
 return worker.fetch(new Request('https://test/internal/events/trigger',{method:'POST',headers:{'X-DeviceLink-Pairing':'test','X-DeviceLink-Token':token},
 body:JSON.stringify({triggerId:id,occurrenceId:id,triggerType:'speed_alarm',historyOnly,retentionDays:45,
 prompt:JSON.stringify({eventId:id,ruleId:'fixture-rule',measuredAt,data:{value:42,latitude:1}})})}),env);
}
const h1=randomUUID(),h2=randomUUID(),h3=randomUUID(),hnow=Date.now();
assert.equal((await historyEvent(c.token,h1,hnow-2000)).status,200);
assert.equal((await historyEvent(c.token,h2,hnow-1000)).status,200);
assert.equal((await historyEvent(c.token,h1,hnow-2000)).status,200);
const read=async(account,args)=>JSON.parse((await historyCall(account,args)).result.content[0].text);
let page=await read('c@example.com',{deviceId:c.id,mode:'range',limit:1});
assert.equal(page.events.length,1);assert.equal(page.hasMore,true);assert.equal(page.devices[0].retentionDays,45);
assert.equal(page.events[0].data.latitude,undefined);
let next=await read('c@example.com',{deviceId:c.id,mode:'range',limit:1,cursor:page.nextCursor});
assert.notEqual(next.events[0].id,page.events[0].id);
assert.ok((await historyCall('a@example.com',{deviceId:c.id,mode:'latest'})).error);
assert.ok((await historyCall('c@example.com',{mode:'after',cursor:'bad'})).error);
let forward=await read('c@example.com',{deviceId:c.id,mode:'after',limit:10});assert.equal(forward.events.length,2);
const beforeCallbacks=received.length;
assert.equal((await historyEvent(a.token,h3,hnow)).status,200);
assert.equal(received.length,beforeCallbacks,'history-only never wakes subscribers');
console.log('PASS: history without subscriptions, dedup, pagination, isolation, privacy and no wake');
const retentionArgs={deviceId:a.id,days:14};
const retention=await mcp('a@example.com','tools/call',{name:'devicelink_event_history_retention',arguments:retentionArgs});
assert.equal(JSON.parse(retention.result.content[0].text).retentionDays,14);
assert.ok((await mcp('b@example.com','tools/call',{name:'devicelink_event_history_retention',arguments:retentionArgs})).error);
assert.ok((await mcp('a@example.com','tools/call',{name:'devicelink_event_history_retention',arguments:{deviceId:a.id,days:91}})).error);
console.log('PASS: scoped cloud retention configuration');
