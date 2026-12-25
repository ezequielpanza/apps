import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_D1_ASSET_BYTES,validateD1Blob,dataUrlBlob,readProjectAsset,uploadD1Blob} from '../live-edit-assets.js';
import worker from '../_worker.js';

test('D1 size and MIME limits are enforced before upload',async()=>{
  const valid=new Blob([new Uint8Array(MAX_D1_ASSET_BYTES)],{type:'image/png'});
  validateD1Blob(valid);
  assert.throws(()=>validateD1Blob(new Blob([valid,'x'],{type:'image/png'})),/1.900.000/);
  assert.throws(()=>validateD1Blob(new Blob(['x'],{type:'image/avif'})),/formato/);
  let called=0;
  const ref='sha256:'+'a'.repeat(64);
  assert.equal(await uploadD1Blob(valid,async(bytes,type)=>{called++;assert.equal(bytes.length,MAX_D1_ASSET_BYTES);assert.equal(type,'image/png');return ref;}),ref);
  assert.equal(called,1);
  await assert.rejects(uploadD1Blob(valid,async()=> 'invalid'),/referencia/);
});

test('inline images become binary and external references never fetch',async()=>{
  assert.equal(dataUrlBlob('data:image/gif;base64,R0lG').size,3);
  let calls=0;
  const options={origin:'https://studio.example',fetchImpl:async()=>{calls++;return new Response('x',{headers:{'content-type':'image/gif'}});}};
  await assert.rejects(readProjectAsset('https://storage.example/image.gif',options),/externa/);
  await assert.rejects(readProjectAsset('/r2/image.gif',options),/externa/);
  assert.equal(calls,0);
  assert.equal((await readProjectAsset('/assets/image.gif',options)).type,'image/gif');
  assert.equal(calls,1);
});

test('asset existence is checked exclusively in D1',async()=>{
  const hash='a'.repeat(64),queries=[];
  const DB={prepare(sql){queries.push(sql);return {bind(game,id){return {async first(){return id===hash?{mime_type:'image/gif',byte_length:42}:null;}};}};}};
  const url='https://studio.example/api/v1/games/monkeyisland7/assets/';
  const found=await worker.fetch(new Request(url+hash,{method:'HEAD'}),{DB});
  assert.equal(found.status,200);
  assert.equal(found.headers.get('content-length'),'42');
  const missing=await worker.fetch(new Request(url+'b'.repeat(64),{method:'HEAD'}),{DB});
  assert.equal(missing.status,404);
  assert.ok(queries.every(sql=>sql.includes('game_assets')));
});
