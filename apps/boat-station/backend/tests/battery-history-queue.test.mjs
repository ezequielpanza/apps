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
}

function request(path,body,authorization=''){
  return new Request('https://backend.test'+path,{method:'POST',headers:{'content-type':'application/json',...(authorization?{authorization}:{})},body:JSON.stringify(body)});
}

test('Station snapshot forwarding groups two stations under one Boat and retries without duplicates',async()=>{
  const boat=new BoatSnapshots({storage:new SqlStorage()},{}),stationObjects=new Map(),env={BOATS:{idFromName:id=>id,get:()=>({fetch:req=>boat.fetch(req)})},STATIONS:{idFromName:id=>id,get:id=>({fetch:req=>stationObjects.get(id).fetch(req)})}};
  const stations=[['bs-station-a','token-a'],['bs-station-b','token-b']];
  for(const [stationId,token] of stations){const state=new StationState({storage:new SqlStorage()},env);await state.state.storage.put('token',token);await state.state.storage.put('boatId','chez-boat');stationObjects.set(stationId,state)}
  const time=Date.now()-1000;
  for(const [stationId,token,soc] of [['bs-station-a','token-a',72],['bs-station-b','token-b',68],['bs-station-a','token-a',72]]){
    const response=await worker.fetch(request(`/api/station/${stationId}/snapshots`,{boatId:'chez-boat',stationId,snapshots:[{time,telemetry:{batteryState:{soc}}}]},`Bearer ${token}`),env);
    assert.equal(response.status,200,await response.text());
  }
  const conflict=await worker.fetch(request('/api/station/bs-station-a/snapshots',{boatId:'other-boat',stationId:'bs-station-a',snapshots:[{time,telemetry:{batteryState:{soc:1}}}]},'Bearer token-a'),env);
  assert.equal(conflict.status,400,'a station cannot upload into an unassigned Boat');
  const rows=(await (await boat.fetch(new Request(`https://boat-snapshots.internal/snapshots?since=${time-1}&until=${time+1}`))).json()).snapshots;
  assert.equal(rows.length,2,'retrying one station sample must not duplicate it');
  assert.deepEqual(new Set(rows.map(row=>row.stationId)),new Set(stations.map(([id])=>id)));
  assert.equal(rows.find(row=>row.stationId==='bs-station-a').payload.telemetry.batteryState.soc,72);
  assert.equal(rows.find(row=>row.stationId==='bs-station-b').payload.telemetry.batteryState.soc,68);
});

test('partial battery history stays separate from full snapshots and measured fields beat estimates',async()=>{
  const boat=new BoatSnapshots({storage:new SqlStorage()},{}),stationState=new StationState({storage:new SqlStorage()},{});
  await stationState.state.storage.put('token','station-token');await stationState.state.storage.put('boatId','chez-boat');
  const env={SNAPSHOT_IMPORT_TOKEN:'server-import-token',STATIONS:{idFromName:id=>id,get:()=>({fetch:req=>stationState.fetch(req)})},BOATS:{idFromName:id=>id,get:()=>({fetch:req=>boat.fetch(req)})}};stationState.env=env;
  const stationId='bs-station-a',time=Date.now()-1000,base=`/api/station/${stationId}/snapshot-imports/battery-history`,auth='Bearer server-import-token';
  const full=await worker.fetch(request(`/api/station/${stationId}/snapshots`,{boatId:'chez-boat',stationId,snapshots:[{time,telemetry:{batteryState:{soc:80,current:5}}}]},'Bearer station-token'),env);
  assert.equal(full.status,200);
  const send=records=>worker.fetch(request(base,{boatId:'chez-boat',stationId,records},auth),env);
  await send([{time,sourceKey:'bank-main',fields:{current:{value:2,estimated:true},voltage:{value:13.0,estimated:true}},provenance:{source:'estimated',estimated:true}}]);
  await send([{time,sourceKey:'bank-main',fields:{current:{value:5,estimated:false},voltage:{value:13.31,estimated:false}},provenance:{source:'bms'}}]);
  await send([{time,sourceKey:'bank-main',fields:{power:{value:111,estimated:true}},provenance:{source:'estimated',estimated:true}}]);
  const laterEstimate=await send([{time,sourceKey:'bank-main',fields:{current:{value:99,estimated:true},voltage:{value:12.0,estimated:true}},provenance:{source:'estimated',estimated:true}}]);
  assert.equal(laterEstimate.status,200);
  assert.equal((await laterEstimate.json()).protectedFields,2);
  const rows=(await (await boat.fetch(new Request(`https://boat-snapshots.internal/snapshots?since=${time-1}&until=${time+1}`))).json()).snapshots;
  assert.equal(rows.length,2,'the complete BMS snapshot and supplemental partial history remain distinct rows');
  const partial=rows.find(row=>row.recordType==='battery_history');
  assert.equal(partial.payload.fields.current.value,5);
  assert.equal(partial.payload.fields.voltage.value,13.31);
  assert.equal(partial.payload.fields.power.value,111,'an estimate may fill a field that has no measured value');
  assert.equal(partial.provenance.fieldSources.current,'bms');
  assert.equal(partial.provenance.fieldSources.power,'estimated');
  await send([{time,sourceKey:'bank-main',fields:{current:{value:99,estimated:true}},provenance:{source:'estimated',estimated:true}}]);
  const retryRows=(await (await boat.fetch(new Request(`https://boat-snapshots.internal/snapshots?since=${time-1}&until=${time+1}`))).json()).snapshots;
  assert.equal(retryRows.length,2,'repeated partial imports upsert by time, station and source key');
  assert.equal(retryRows.find(row=>row.recordType==='battery_history').payload.fields.current.value,5);
});
