import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const dashboardUrl=new URL('../dashboard.js',import.meta.url);
const source=await readFile(dashboardUrl,'utf8');

function loadNumberHelpers(){
  const hasNumber=source.match(/^const hasNumber=.*;$/m)?.[0];
  const formatter=source.match(/^function metricValue\([\s\S]*?^function addModuleMetrics/m)?.[0]?.replace(/\nfunction addModuleMetrics$/,'');
  assert.ok(hasNumber,'Dashboard numeric predicate is present');
  assert.ok(formatter,'Dashboard metric formatter is present');
  return new Function(hasNumber+'\n'+formatter+'\nreturn {hasNumber,metricValue}')();
}

test('all nine shared modules format numeric values without aborting dashboard rendering',()=>{
  const {hasNumber,metricValue}=loadNumberHelpers();
  const moduleBlock=source.match(/const sharedModuleNames=\{([\s\S]*?)\n\};/)?.[1];
  assert.ok(moduleBlock,'shared module registry is present');
  const moduleIds=[...moduleBlock.matchAll(/^\s{2}([A-Za-z]+):/gm)].map(match=>match[1]);
  assert.deepEqual(moduleIds,['gps','batteries','solar','batteryHistory','socCalculation','batteryStats','phone','seastate','seastateHistory']);

  const readings={gps:0,batteries:13.42,solar:0,batteryHistory:99,socCalculation:72,batteryStats:5,phone:100,seastate:0.344,seastateHistory:8};
  for(const id of moduleIds){
    assert.equal(hasNumber(readings[id]),true,id+' numeric reading is accepted');
    assert.doesNotThrow(()=>metricValue(readings[id],'',2),id+' metric rendering does not throw');
  }
});

test('numeric validation accepts zero and finite numeric strings, rejects absent and non-finite values',()=>{
  const {hasNumber}=loadNumberHelpers();
  for(const value of [0,-0,1,13.42,'0',' 13.42 '])assert.equal(hasNumber(value),true,String(value));
  for(const value of [null,undefined,'','   ',false,NaN,Infinity,-Infinity,'not-a-number'])assert.equal(hasNumber(value),false,String(value));
});

test('dashboard state refresh cadence remains five seconds',()=>{
  assert.match(source,/timer=setTimeout\(cycle,pending\?0:5000\)/);
});
