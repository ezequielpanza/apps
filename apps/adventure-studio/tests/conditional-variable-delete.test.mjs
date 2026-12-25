import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../runtime-player.js',import.meta.url),'utf8');
const start=source.indexOf("  variableDelete.addEventListener('click',");
const end=source.indexOf('  const hotspotWindow=',start);
assert.ok(start>=0&&end>start);
function fixture(rooms,confirmed=true){
  let callback,alerted=false,confirmations=0;
  const variableDelete={addEventListener:(_,fn)=>callback=fn};
  const variableSelect={value:'flag'};
  const variablesDraft={flag:{id:'flag',name:'Flag'}};
  const context={game:{rooms}},status={};
  const window={alert:()=>alerted=true,confirm:()=>{confirmations++;return confirmed;}};
  new Function('variableDelete','variableSelect','variablesDraft','context','status','window','syncVariables',
    source.slice(start,end))(variableDelete,variableSelect,variablesDraft,context,status,window,()=>{});
  callback();
  return {variablesDraft,alerted,confirmations};
}
for(const property of ['condition','setVariable']){
  test('a variable referenced by '+property+' cannot be deleted',()=>{
    const result=fixture({otherRoom:{actionZones:[{[property]:{variableId:'flag',value:true}}]}});
    assert.ok(result.variablesDraft.flag);
    assert.equal(result.alerted,true);
    assert.equal(result.confirmations,0);
  });
}
test('unused variable deletion requires confirmation',()=>{
  assert.ok(fixture({},false).variablesDraft.flag);
  assert.equal(fixture({},true).variablesDraft.flag,undefined);
});
