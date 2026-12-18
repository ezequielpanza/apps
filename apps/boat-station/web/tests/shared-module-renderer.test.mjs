import test from 'node:test';
import assert from 'node:assert/strict';

const calls={storage:0,bridge:0,timers:0,listeners:0};
globalThis.localStorage={
  getItem(){calls.storage++;return null},
  setItem(){calls.storage++},
  removeItem(){calls.storage++}
};
globalThis.requestAnimationFrame=callback=>0;
globalThis.document={
  addEventListener(){calls.listeners++},
  querySelector(){return null},
  hidden:false
};
globalThis.window={
  BoatStationRuntime:{isClient:()=>false,isServer:()=>false,isNative:()=>false},
  StorageBridge:new Proxy({}, {get(){return()=>{calls.bridge++;return null}}}),
  addEventListener(){calls.listeners++},
  SolarBridge:new Proxy({}, {get(){return()=>{calls.bridge++;return null}}})
};
const originalSetInterval=globalThis.setInterval;
const originalSetTimeout=globalThis.setTimeout;
globalThis.setInterval=(...args)=>{calls.timers++;return originalSetInterval(...args)};
globalThis.setTimeout=(...args)=>{calls.timers++;return originalSetTimeout(...args)};

const {STATION_MODULE_IDS,createStationModuleCatalog,renderModuleCard,modulesForLayout}=await import('../shared-module-renderer.mjs');

test('shared catalogue contains all nine Station module views',()=>{
  assert.deepEqual(STATION_MODULE_IDS,['gps','batteries','solar','batteryHistory','socCalculation','batteryStats','phone','seastate','seastateHistory']);
  const catalog=createStationModuleCatalog({readOnly:true});
  assert.deepEqual([...Object.keys(catalog.modules)].sort(),[...STATION_MODULE_IDS].sort());
  for(const id of STATION_MODULE_IDS)assert.match(renderModuleCard(catalog.modules[id],{controls:false}),new RegExp('data-id="'+id+'"'));
});

test('read-only Dashboard creation does not read/write storage, bridges or start timers',()=>{
  const catalog=createStationModuleCatalog({readOnly:true});
  const root={isConnected:false,closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[]};
  for(const id of STATION_MODULE_IDS)catalog.modules[id].afterRender?.(root);
  assert.equal(calls.storage,0,'localStorage must not be touched');
  assert.equal(calls.bridge,0,'native storage/device bridges must not be called');
  assert.equal(calls.timers,0,'module acquisition/refresh timers must not start');
  assert.equal(calls.listeners,0,'module factories must not attach runtime listeners during creation');
});

test('partial snapshots do not clear modules whose fields are absent',()=>{
  const catalog=createStationModuleCatalog({readOnly:true});
  catalog.modules.phone.update({battery:71});
  const before=catalog.modules.phone.state.data;
  catalog.applySnapshot({solar:{time:1,power:44}});
  assert.equal(catalog.modules.phone.state.data,before);
});

test('remote historical points enter the two shared history module states',()=>{
  const catalog=createStationModuleCatalog({readOnly:true});
  const batteryRows=[{time:1000,currents:[]}],boatRows=[{time:1000,intensity:0.2}];
  catalog.applyHistory('batteryHistory',batteryRows);
  catalog.applyHistory('seastateHistory',boatRows);
  assert.deepEqual(catalog.modules.batteryHistory.state.history,batteryRows);
  assert.deepEqual(catalog.modules.seastateHistory.state.history,boatRows);
});

test('Dashboard shows only supported modules reported in layout.order',()=>{
  const catalog=createStationModuleCatalog({readOnly:true});
  assert.deepEqual(modulesForLayout(['phone','gps','phone','unknown'],catalog.modules).map(module=>module.id),['phone','gps']);
  assert.deepEqual(modulesForLayout(undefined,catalog.modules),[]);
});
