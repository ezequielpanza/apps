import assert from 'node:assert/strict';
import {test} from 'node:test';
import pagesWorker from '../_worker.js';

test('dashboard clean URLs are delegated to Pages without creating a self-redirect',async()=>{
  const forwarded=[];
  const env={ASSETS:{fetch:async request=>{
    const url=new URL(request.url);forwarded.push(url.pathname+url.search);
    if(url.pathname==='/dashboard.html')return Response.redirect(new URL('/dashboard'+url.search,url.origin),308);
    if(url.pathname==='/dashboard')return new Response('<h1>Tus barcos, en un solo lugar</h1>',{status:200});
    return new Response('not found',{status:404});
  }}};
  for(const path of ['/dashboard','/dashboard/']){
    const response=await pagesWorker.fetch(new Request('https://boat-station.pages.dev'+path+'?source=test'),env);
    assert.equal(response.status,200);
    assert.match(await response.text(),/Tus barcos, en un solo lugar/);
  }
  assert.deepEqual(forwarded,['/dashboard?source=test','/dashboard?source=test']);
});
