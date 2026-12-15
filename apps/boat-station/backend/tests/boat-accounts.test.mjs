import assert from 'node:assert/strict';
import {pbkdf2Sync} from 'node:crypto';
import {test} from 'node:test';
import {BoatAccounts} from '../src/index.js';

test('accounts work with the Workers PBKDF2 ceiling and retain legacy hashes',async()=>{
  const values=new Map(),storage={get:async k=>values.get(k),put:async(k,v)=>values.set(k,v),delete:async k=>values.delete(k)};
  const accounts=new BoatAccounts({storage},{});
  const send=(action,password)=>accounts.fetch(new Request('https://accounts.internal/account',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,name:'Test Boat',password})}));
  const original=crypto.subtle.deriveBits.bind(crypto.subtle);
  crypto.subtle.deriveBits=(algorithm,...args)=>{
    if(algorithm.name==='PBKDF2'&&algorithm.iterations>100000)throw new DOMException('Iteration limit','NotSupportedError');
    return original(algorithm,...args);
  };
  try{
    assert.equal((await send('connect','x')).status,401);
    assert.equal((await send('create','x')).status,200);
    assert.equal(values.get('account').iterations,100000);
    assert.equal((await send('connect','x')).status,200);
    assert.equal((await send('connect','wrong')).status,401);
    const salt='00112233445566778899aabbccddeeff';
    values.set('account',{boatId:'legacy-boat',boatName:'Test Boat',salt,iterations:310000,passwordHash:pbkdf2Sync('legacy',Buffer.from(salt,'hex'),310000,32,'sha256').toString('hex')});
    assert.equal((await send('connect','legacy')).status,200);
    assert.equal((await send('connect','wrong')).status,401);
  }finally{crypto.subtle.deriveBits=original}
});
