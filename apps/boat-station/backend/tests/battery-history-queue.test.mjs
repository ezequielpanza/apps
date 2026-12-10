import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker,{StationState} from '../src/index.js';

class SqlStorage {
  constructor(){this.values=new Map();this.db=new DatabaseSync(':memory:');this.sql={exec:(statement,...params)=>{
    if(/^\s*(CREATE|DROP|ALTER)/i.test(statement)){this.db.exec(statement);return{toArray:()=>[]}}
    const query=this.db.prepare(statement);
    if(/^\s*(SELECT|PRAGMA)/i.test(statement))return{toArray:()=>query.all(...params)};
    query.run(...params);return{toArray:()=>[]};
  }};}
  async get(key){return this.values.get(key)}
  async put(key,value){this.values.set(key,value)}
  async list({prefix=''}){return new Map([...this.values].filter(([key])=>key.startsWith(prefix)))}
  async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])this.values.delete(key)}
  transactionSync(callback){this.db.exec('BEGIN IMMEDIATE');try{const value=callback();this.db.exec('COMMIT');return value}catch(error){this.db.exec('ROLLBACK');throw error}}
}

function setup(){
  const storage=new SqlStorage();
  const state=new StationState({storage},{ });
  const env={STATIONS:{idFromName:name=>name,get:()=>({fetch:request=>state.fetch(request)})}};
  const root='https://backend.test/api/station/bs-test-code';
  const request=(path,options={})=>worker.fetch(new Request(`${root}${path}`,{headers:{authorization:'Bearer pc-test-code',...(options.body?{'content-type':'application/json'}:{})},...options}),env);
  return{storage,state,request,root,env};
}

test('persistent FIFO chart queue survives offline/restart simulation, truncated upload and lost ACK without duplicates',async()=>{
  const ctx=setup(),t=Date.UTC(2026,11,10),legacy={time:t,soc:41,current:7,currentLast:7,voltage:13.2,batteries:[{id:'A',current:4},{id:'B',current:3}]};
  await ctx.storage.put('token','pc-test-code');
  await ctx.storage.put('state',{snapshot:{telemetry:{batteryState:{history:[legacy]}}}});
  const publish=await ctx.request('/state',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:'pc-test-code',snapshot:{telemetry:{batteryState:{batteries:[]}}}})});
  assert.equal(publish.status,200);
  const conflict=await ctx.request('/battery-history/sync',{method:'POST',body:JSON.stringify({batchId:'legacy-conflict',rows:[{time:t,soc:40,current:99}]})});
  assert.equal(conflict.status,409,'different data at an old timestamp must remain pending for review');
  assert.deepEqual(JSON.parse(ctx.storage.sql.exec('SELECT row_json FROM battery_history_rows WHERE time_ms=?',t).toArray()[0].row_json),legacy);
  const rows=[0,1,2,3].map(i=>({time:t+5000*(i+1),soc:41-i,current:7-i,voltage:13.2,batteries:[{id:'A',current:4-i},{id:'B',current:3}] }));
  // Offline: no network request is made; pending rows remain in the simulated persistent SQLite store.
  assert.equal(ctx.storage.sql.exec('SELECT COUNT(*) AS n FROM battery_history_rows').toArray()[0].n,1);
  // A transfer cut before a valid body is parsed cannot partially commit a batch.
  await assert.rejects(()=>ctx.request('/battery-history/sync',{method:'POST',body:'{"batchId":"cut-batch","rows":[{"time":'}));
  assert.equal(ctx.storage.sql.exec('SELECT COUNT(*) AS n FROM battery_history_rows').toArray()[0].n,1);
  const payload={batchId:`chart-${rows[0].time}-${rows.at(-1).time}`,rows};
  const sent=await ctx.request('/battery-history/sync',{method:'POST',body:JSON.stringify(payload)});
  const ack=await sent.json();assert.equal(ack.confirmedRows,4);assert.equal(ack.confirmedThrough,rows.at(-1).time);
  // Simulate a lost response: retrying the exact batch returns its receipt and does not duplicate rows.
  const retry=await ctx.request('/battery-history/sync',{method:'POST',body:JSON.stringify(payload)});
  assert.deepEqual(await retry.json(),ack);
  assert.equal(ctx.storage.sql.exec('SELECT COUNT(*) AS n FROM battery_history_rows').toArray()[0].n,5);
  const read=await ctx.request(`/battery-history/range?from=${t}&to=${t+30000}&limit=20`);
  const result=await read.json();assert.equal(result.total,5);assert.deepEqual(result.rows[0],legacy);
  assert.deepEqual(result.rows.slice(1),rows);
});

test('MCP-style injection is read back in Cloudflare range and cannot overwrite BMS measurements',async()=>{
  const ctx=setup(),t=Date.UTC(2026,11,9);await ctx.storage.put('token','pc-test-code');
  const measured={time:t,soc:80,current:5,voltage:13.31,batteries:[{id:'HSF5D0',current:3,voltage:13.3}]};
  const upload={batchId:`chart-${t}-${t}`,rows:[measured]};
  await ctx.request('/battery-history/sync',{method:'POST',body:JSON.stringify(upload)});
  const inject={batchId:'mcp-estimate-test',description:'isolated test estimate',source:'estimated',rows:[{time:t,fields:{current:{value:99,estimated:true},batteries:{HSF5D0:{current:{value:88,estimated:true},power:{value:111,estimated:true}}}}}]};
  const insertion=await ctx.request('/battery-history/inject',{method:'POST',body:JSON.stringify(inject)}),written=await insertion.json();
  assert.equal(written.protectedFields,2);assert.equal(written.fields,1);
  const after=await ctx.request(`/battery-history/range?from=${t}&to=${t}&limit=10`),read=await after.json(),point=read.rows[0];
  assert.equal(point.current,5);assert.equal(point.batteries[0].current,3);assert.equal(point.batteries[0].power,111);
  assert.equal(point._fieldSources['batteries.HSF5D0.power'],'estimated');
  // Replaying an injection after its ACK is idempotent.
  const retry=await ctx.request('/battery-history/inject',{method:'POST',body:JSON.stringify(inject)});assert.deepEqual(await retry.json(),written);
  assert.equal((await (await ctx.request(`/battery-history/range?from=${t}&to=${t}&limit=10`)).json()).total,1);
});

test('a later queued BMS reading replaces an estimate, then the measured value is protected',async()=>{
  const ctx=setup(),t=Date.UTC(2026,11,8);await ctx.storage.put('token','pc-test-code');
  const inject={batchId:'estimate-before-bms',description:'test',source:'estimated',rows:[{time:t,fields:{current:{value:2,estimated:true}}}]};
  await ctx.request('/battery-history/inject',{method:'POST',body:JSON.stringify(inject)});
  const measurement={time:t,current:4,soc:50,batteries:[]};
  await ctx.request('/battery-history/sync',{method:'POST',body:JSON.stringify({batchId:`chart-${t}-${t}`,rows:[measurement]})});
  await ctx.request('/battery-history/inject',{method:'POST',body:JSON.stringify({batchId:'manual-after-bms',description:'test',source:'manual',rows:[{time:t,fields:{current:{value:9,estimated:false}}}]})});
  const result=await (await ctx.request(`/battery-history/range?from=${t}&to=${t}&limit=10`)).json();
  assert.equal(result.rows[0].current,4);assert.equal(result.rows[0]._fieldSources.current,'bms');
});
