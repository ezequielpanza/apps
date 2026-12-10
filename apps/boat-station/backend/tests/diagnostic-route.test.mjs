import assert from 'node:assert/strict';
import {test} from 'node:test';
import worker,{StationState} from '../src/index.js';

class MemoryStorage {
  constructor(){this.values=new Map()}
  async get(key){return this.values.get(key)}
  async put(key,value){this.values.set(key,value)}
  async list({prefix=''}){return new Map([...this.values].filter(([key])=>key.startsWith(prefix)))}
  async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])this.values.delete(key)}
}

test('Cloudflare router reaches native diagnostic range requests and responses',async()=>{
  const storage=new MemoryStorage();
  await storage.put('token','pc-test-code');
  const state=new StationState({storage},{});
  const env={STATIONS:{idFromName:name=>name,get:()=>({fetch:request=>state.fetch(request)})}};
  const root='https://backend.test/api/station/bs-test-code';
  const requestId='diagnostic-query-test-1234';
  const request=await worker.fetch(new Request(`${root}/diagnostics/${requestId}`,{
    method:'POST',headers:{authorization:'Bearer pc-test-code','content-type':'application/json'},
    body:JSON.stringify({action:'request',from:1000,to:2000,offset:0,limit:10})
  }),env);
  assert.equal(request.status,200,'the outer Worker router must forward /diagnostics');
  assert.equal((await request.json()).status,'pending');

  const commands=await worker.fetch(new Request(`${root}/commands`,{
    headers:{authorization:'Bearer pc-test-code'}
  }),env);
  const queued=await commands.json();
  assert.equal(queued.commands[0].command,'battery.diagnostics.query');
  assert.equal(queued.commands[0].payload.requestId,requestId);

  const sample={total:1,offset:0,limit:10,returned:1,hasMore:false,samples:[{batteryId:'test',time:1500,currentA:3.2}]};
  const posted=await worker.fetch(new Request(`${root}/diagnostics/${requestId}/result`,{
    method:'POST',headers:{authorization:'Bearer pc-test-code','content-type':'application/json'},
    body:JSON.stringify({ok:true,result:sample})
  }),env);
  assert.equal(posted.status,200);
  const response=await worker.fetch(new Request(`${root}/diagnostics/${requestId}`,{
    headers:{authorization:'Bearer pc-test-code'}
  }),env);
  const result=await response.json();
  assert.equal(result.status,'ready');
  assert.deepEqual(result.result,sample);
});
