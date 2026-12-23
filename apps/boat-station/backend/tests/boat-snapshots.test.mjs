import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker,{BoatSnapshots,StationState} from '../src/index.js';

class SqlStorage {
  constructor(){this.values=new Map();this.db=new DatabaseSync(':memory:');this.sql={exec:(statement,...params)=>{
    if(/^\s*(CREATE|DROP|ALTER)/i.test(statement)){this.db.exec(statement);return{toArray:()=>[]}}
    const query=this.db.prepare(statement);
    if(/^\s*(SELECT|PRAGMA)/i.test(statement))return{toArray:()=>query.all(...params)};
    query.run(...params);return{toArray:()=>[]};
  }}}
  async get(key){return this.values.get(key)}
  async put(key,value){this.values.set(key,value)}
  async delete(key){this.values.delete(key)}
  async list({prefix=''}){return new Map([...this.values].filter(([key])=>key.startsWith(prefix)))}
}

test('full snapshots are grouped by Boat and station, retry-safe, and preserve partial history separately',async()=>{
  const storage=new SqlStorage(),doObject=new BoatSnapshots({storage},{}),time=Date.now()-1000;
  const post=(body,path='/snapshots')=>doObject.fetch(new Request('https://boat-snapshots.internal'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
  const get=()=>doObject.fetch(new Request(`https://boat-snapshots.internal/snapshots?since=${time-1}&until=${time+1}`));
  const base={boatId:'chez-boat',snapshots:[{time,telemetry:{batteryState:{soc:71}}}]};
  assert.equal((await post({...base,stationId:'station-a'})).status,200);
  assert.equal((await post({...base,stationId:'station-b',snapshots:[{time,telemetry:{batteryState:{soc:68}}}]})).status,200);
  assert.equal((await post({...base,stationId:'station-a',snapshots:[{time,telemetry:{batteryState:{soc:72}}}]})).status,200);
  const partial=await post({boatId:'chez-boat',stationId:'station-a',records:[{time,sourceKey:'battery-a',fields:{currentA:-4},provenance:{estimated:true}}]},'/snapshot-imports/battery-history');
  assert.equal(partial.status,200);
  const rows=(await (await get()).json()).snapshots;
  assert.equal(rows.length,3,'one full row per station and a separate partial row share the same timestamp');
  assert.equal(rows.find(row=>row.recordType==='full'&&row.stationId==='station-a').payload.telemetry.batteryState.soc,72);
  assert.equal(rows.find(row=>row.recordType==='full'&&row.stationId==='station-b').completeness,'complete');
  assert.equal(rows.find(row=>row.recordType==='battery_history').completeness,'partial');
});

test('the public router requires a station bearer for uploads and a separate read token for history',async()=>{
  const snapshots=new BoatSnapshots({storage:new SqlStorage()},{}),stationState=new StationState({storage:new SqlStorage()},{});
  await stationState.state.storage.put('token','pc-ABCDEFGHIJKLMNOP');
  await stationState.state.storage.put('boatId','chez-boat');
  const env={SNAPSHOT_READ_TOKEN:'private-read-token',STATIONS:{idFromName:id=>id,get:()=>({fetch:req=>stationState.fetch(req)})},BOATS:{idFromName:id=>id,get:()=>({fetch:req=>snapshots.fetch(req)})}};stationState.env=env;
  const stationUrl='https://backend.test/api/station/bs-ABCDEFGHIJKLMNOP/snapshots',time=Date.now()-500;
  const upload=await worker.fetch(new Request(stationUrl,{method:'POST',headers:{authorization:'Bearer pc-ABCDEFGHIJKLMNOP','content-type':'application/json'},body:JSON.stringify({boatId:'chez-boat',stationId:'bs-ABCDEFGHIJKLMNOP',snapshots:[{time,telemetry:{gpsState:{fix:{lat:18,lon:-66},historyRoute:[1,2]}}}]})}),env);
  assert.equal(upload.status,200,await upload.clone().text());
  const wrongRead=await worker.fetch(new Request(`https://backend.test/api/boat/chez-boat/snapshots?since=${time-1}&until=${time+1}`,{headers:{authorization:'Bearer wrong'}}),env);
  assert.equal(wrongRead.status,401);
  const read=await worker.fetch(new Request(`https://backend.test/api/boat/chez-boat/snapshots?since=${time-1}&until=${time+1}`,{headers:{authorization:'Bearer private-read-token'}}),env);
  assert.equal(read.status,200);
  assert.equal((await read.json()).snapshots.length,1);
});

test('live state requires an approved-session identity and strips historical arrays',async()=>{
  const storage=new SqlStorage(),doObject=new BoatSnapshots({storage},{}),token='a'.repeat(64),expiresAt=Date.now()+60000;
  await doObject.fetch(new Request('https://boat-snapshots.internal/sessions/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token,expiresAt,role:'client',clientId:'client-12345678'})}));
  const live=await doObject.fetch(new Request('https://boat-snapshots.internal/live',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({boatId:'chez-boat',stationId:'station-a',snapshot:{batteryState:{soc:75,history:[1]},gpsState:{fix:{lat:18,lon:-66},route:[1],historyRoute:[2]},boatStatus:{history:[3]}}})}));
  assert.equal(live.status,200);
  const state=await doObject.fetch(new Request('https://boat-snapshots.internal/state',{headers:{authorization:'Bearer '+token}}));
  const row=(await state.json()).stations[0],telemetry=row.telemetry;
  assert.equal(telemetry.batteryState.soc,75);
  assert.equal('history' in telemetry.batteryState,false);
  assert.equal('route' in telemetry.gpsState,false);
  assert.equal('historyRoute' in telemetry.gpsState,false);
  assert.equal('history' in telemetry.boatStatus,false);
});

test('station publish reports a failed Boat mirror so the Dashboard gap is observable and retried',async()=>{
  const storage=new SqlStorage(),stationId='bs-ABCDEFGHIJKLMNOP',station=new StationState({storage},{});
  await storage.put('token','pc-ABCDEFGHIJKLMNOP');await storage.put('boatId','chez-boat');
  station.env={BOATS:{idFromName:id=>id,get:()=>({fetch:async()=>new Response('mirror unavailable',{status:503})})}};
  const response=await station.fetch(new Request('https://station.internal/api/station/'+stationId+'/state',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:'pc-ABCDEFGHIJKLMNOP',snapshot:{telemetry:{time:Date.now(),batteryState:{soc:72}}}})}));
  assert.equal(response.status,503);
  assert.equal((await response.json()).code,'boat_mirror_rejected');
  assert.equal((await storage.get('state')).snapshot.telemetry.batteryState.soc,72,'the station retains its latest state while the Boat mirror can be retried');
});

test('Dashboard presence queues one fresh publish request and deduplicates its polling heartbeat',async()=>{
  const storage=new SqlStorage(),stationId='bs-ABCDEFGHIJKLMNOP',station=new StationState({storage},{});
  await storage.put('token','pc-ABCDEFGHIJKLMNOP');
  const presenceUrl='https://station.internal/api/station/'+stationId+'/boat-client-presence';
  const presence=()=>station.fetch(new Request(presenceUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({clientId:'dashboard-12345678',clientName:'Boat Station Dashboard'})}));
  const commandsUrl='https://station.internal/api/station/'+stationId+'/commands?consumer=live-interval';
  const commands=async()=>station.fetch(new Request(commandsUrl,{headers:{authorization:'Bearer pc-ABCDEFGHIJKLMNOP'}}));
  assert.equal((await presence()).status,200);
  const first=await (await commands()).json();
  assert.equal(first.commands.length,1);
  assert.equal(first.commands[0].command,'station.live.request');
  assert.equal((await presence()).status,200);
  assert.equal((await (await commands()).json()).commands.length,0,'repeated Dashboard polling does not queue duplicate publishes');
});

test('Boat invites bind one existing station or issue a read-only client session once',async()=>{
  const dashboardToken='b'.repeat(64),stationStorage=new SqlStorage(),station=new StationState({storage:stationStorage},{}),env={STATIONS:{idFromName:id=>id,get:()=>({fetch:req=>station.fetch(req)})}};
  await stationStorage.put('token','pc-ABCDEFGHIJKLMNOP');
  const snapshots=new BoatSnapshots({storage:new SqlStorage()},env);
  const request=(path,body,authorization='')=>snapshots.fetch(new Request('https://boat-snapshots.internal'+path,{method:'POST',headers:{'content-type':'application/json',...(authorization?{authorization}:{})},body:JSON.stringify(body)}));
  assert.equal((await request('/sessions/create',{token:dashboardToken,expiresAt:Date.now()+60000,role:'dashboard',boatName:'Chez'})).status,200);
  const stationInvite=await (await request('/invites/create',{boatId:'chez-boat',role:'station'},'Bearer '+dashboardToken)).json();
  const stationResult=await (await request('/invites/redeem',{code:stationInvite.code,role:'station',stationId:'bs-ABCDEFGHIJKLMNOP',stationToken:'pc-ABCDEFGHIJKLMNOP',stationName:'S24'})).json();
  assert.equal(stationResult.boatId,'chez-boat');assert.equal(stationResult.boatName,'Chez');assert.equal(await stationStorage.get('boatId'),'chez-boat');assert.equal(await stationStorage.get('associatedBoatName'),'Chez');
  const clientInvite=await (await request('/invites/create',{boatId:'chez-boat',role:'client'},'Bearer '+dashboardToken)).json();
  const clientResult=await (await request('/invites/redeem',{code:clientInvite.code,role:'client',clientId:'web-client-12345678',clientName:'Dashboard'})).json();
  assert.equal(clientResult.role,'client');assert.ok(clientResult.clientToken);
  const reused=await request('/invites/redeem',{code:clientInvite.code,role:'client',clientId:'web-client-87654321'});
  assert.equal(reused.status,410,'invite codes are single-use');
  const wrongRoleInvite=await (await request('/invites/create',{boatId:'chez-boat',role:'station'},'Bearer '+dashboardToken)).json();
  const wrongRole=await request('/invites/redeem',{code:wrongRoleInvite.code,role:'client',clientId:'web-client-00000000'});
  assert.equal(wrongRole.status,410,'role-scoped station invitations cannot be redeemed as clients');
});

test('station Boat association and name survive restart and publish its existing state immediately',async()=>{
  const stationStorage=new SqlStorage(),boatStorage=new SqlStorage(),boat=new BoatSnapshots({storage:boatStorage},{}),stationId='bs-ABCDEFGHIJKLMNOP',stationToken='pc-ABCDEFGHIJKLMNOP';
  const env={BOATS:{idFromName:id=>id,get:()=>({fetch:req=>boat.fetch(req)})}},station=new StationState({storage:stationStorage},env);
  await stationStorage.put('token',stationToken);
  await stationStorage.put('state',{updatedAt:Date.now(),boatName:'SM-S928U',snapshot:{telemetry:{time:123,batteryState:{soc:77}}}});
  const linked=await station.fetch(new Request('https://station.internal/api/station/'+stationId+'/boat-association/invite',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({boatId:'chez-boat',boatName:'Chez',stationToken})}));
  assert.equal(linked.status,200);
  const response=await station.fetch(new Request('https://station.internal/api/station/'+stationId+'/boat-association',{headers:{authorization:'Bearer '+stationToken}}));
  assert.deepEqual(await response.json(),{ok:true,stationId,linked:true,boatId:'chez-boat',boatName:'Chez'});
  const mirrored=await boatStorage.get('live:'+stationId);
  assert.equal(mirrored.snapshot.telemetry.batteryState.soc,77,'the last state is visible in the target Boat immediately');
  const restarted=new StationState({storage:stationStorage},env);
  const afterRestart=await restarted.fetch(new Request('https://station.internal/api/station/'+stationId+'/boat-association',{headers:{authorization:'Bearer '+stationToken}}));
  assert.equal((await afterRestart.json()).boatName,'Chez');
});

test('a newly paired Station appears in its Boat before the first telemetry sample',async()=>{
  const stationStorage=new SqlStorage(),boatStorage=new SqlStorage(),boat=new BoatSnapshots({storage:boatStorage},{}),stationId='bs-QRSTUVWXYZ234567',stationToken='pc-QRSTUVWXYZ234567',boatId='chez-boat';
  const env={BOATS:{idFromName:id=>id,get:()=>({fetch:req=>boat.fetch(req)})}},station=new StationState({storage:stationStorage},env);
  await stationStorage.put('token',stationToken);
  const linked=await station.fetch(new Request('https://station.internal/api/station/'+stationId+'/boat-association/invite',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({boatId,boatName:'Chez',stationName:'A50',stationToken})}));
  assert.equal(linked.status,200);
  const live=await boatStorage.get('live:'+stationId);
  assert.equal(live.boatName,'A50');
  assert.equal(live.snapshot.telemetry.stationName,'A50');
  assert.equal(live.snapshot.telemetry.time,undefined,'a link placeholder is not represented as a fresh reading');
  const dashboardToken='d'.repeat(64);
  await boat.fetch(new Request('https://boat-snapshots.internal/sessions/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:dashboardToken,expiresAt:Date.now()+60000,role:'dashboard',boatName:'Chez'})}));
  const state=await boat.fetch(new Request('https://boat-snapshots.internal/state',{headers:{authorization:'Bearer '+dashboardToken}}));
  const rows=(await state.json()).stations;
  assert.equal(rows.length,1);
  assert.equal(rows[0].stationId,stationId);
  assert.equal(rows[0].name,'A50');
});
