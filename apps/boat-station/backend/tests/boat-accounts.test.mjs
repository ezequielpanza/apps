import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BoatAccounts} from '../src/index.js';

test('Boat accounts accept any nonempty password for creation and login',async()=>{
  for(const password of ['a',' '.repeat(2),'x'.repeat(256)]){
    const values=new Map(),storage={get:async k=>values.get(k),put:async(k,v)=>values.set(k,v),delete:async k=>values.delete(k)};
    const accounts=new BoatAccounts({storage},{});
    const send=(action,password)=>accounts.fetch(new Request('https://accounts.internal/account',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,name:'Test Boat',password})}));
    assert.equal((await send('create',password)).status,200);
    assert.equal((await send('connect',password)).status,200);
    assert.equal((await send('connect',password+'wrong')).status,401);
    assert.equal((await send('connect','')).status,400);
  }
});
