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

test('Boat invites bind one existing station or issue a read-only client session once',async()=>{
  const dashboardToken='b'.repeat(64),stationStorage=new SqlStorage(),station=new StationState({storage:stationStorage},{}),env={STATIONS:{idFromName:id=>id,get:()=>({fetch:req=>station.fetch(req)})}};
  await stationStorage.put('token','pc-ABCDEFGHIJKLMNOP');
  const snapshots=new BoatSnapshots({storage:new SqlStorage()},env);
  const request=(path,body,authorization='')=>snapshots.fetch(new Request('https://boat-snapshots.internal'+path,{method:'POST',headers:{'content-type':'application/json',...(authorization?{authorization}:{})},body:JSON.stringify(body)}));
  assert.equal((await request('/sessions/create',{token:dashboardToken,expiresAt:Date.now()+60000,role:'dashboard',boatName:'Chez'})).status,200);
  const stationInvite=await (await request('/invites/create',{boatId:'chez-boat',role:'station'},'Bearer '+dashboardToken)).json();
  const stationResult=await (await request('/invites/redeem',{code:stationInvite.code,role:'station',stationId:'bs-ABCDEFGHIJKLMNOP',stationToken:'pc-ABCDEFGHIJKLMNOP',stationName:'S24'})).json();
  assert.equal(stationInvite.boatName,'Chez');assert.equal(stationResult.boatId,'chez-boat');assert.equal(stationResult.boatName,'Chez');assert.equal(await stationStorage.get('boatId'),'chez-boat');
  const clientInvite=await (await request('/invites/create',{boatId:'chez-boat',role:'client'},'Bearer '+dashboardToken)).json();
  const clientResult=await (await request('/invites/redeem',{code:clientInvite.code,role:'client',clientId:'web-client-12345678',clientName:'Dashboard'})).json();
  assert.equal(clientInvite.boatName,'Chez');assert.equal(clientResult.role,'client');assert.equal(clientResult.boatId,'chez-boat');assert.equal(clientResult.boatName,'Chez');assert.ok(clientResult.clientToken);
  const reused=await request('/invites/redeem',{code:clientInvite.code,role:'client',clientId:'web-client-87654321'});
  assert.equal(reused.status,410,'invite codes are single-use');
  const wrongRoleInvite=await (await request('/invites/create',{boatId:'chez-boat',role:'station'},'Bearer '+dashboardToken)).json();
  const wrongRole=await request('/invites/redeem',{code:wrongRoleInvite.code,role:'client',clientId:'web-client-00000000'});
  assert.equal(wrongRole.status,410,'role-scoped station invitations cannot be redeemed as clients');
});
