import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createDashboardModuleState,mapBatteryHistory,mapSeaStateHistory,SHARED_MODULE_IDS,SHARED_MODULE_VIEWS,sharedModuleIds} from '../dashboard-module-adapter.mjs';

const webRoot=new URL('..',import.meta.url);
const read=path=>readFile(new URL(path,webRoot),'utf8');

test('Dashboard embeds the APK shell and shares the nine module views',async()=>{
  const [index,app,dashboard]=await Promise.all([read('index.html'),read('app.js'),read('dashboard.js')]);
  assert.ok(index.includes("params.get('dashboardEmbed')==='1'"));
  assert.ok(index.includes("await import('./app.js')"));
  assert.ok(index.includes("if(dashboardEmbed){")&&index.includes("return;"));
  assert.ok(!index.includes('<script src="./remote_landing.js"></script>'));
  assert.ok(!index.includes('<script src="./native-tools-adapter.js"></script>'));
  assert.ok(index.indexOf("if(dashboardEmbed){")<index.indexOf("await import('./stability-runtime.js')"));
  assert.ok(index.includes("if(!dashboardEmbed){try{await import('./remote_landing.js')"));
  assert.ok(app.includes("if(event.source!==window.parent||event.origin!==location.origin"));
  assert.ok(app.includes("control.disabled=true;control.setAttribute('aria-disabled','true')"));
  assert.ok(app.includes("from './modules/gps.js'")&&app.includes("from './modules/batteries-clean.js'"));
  assert.ok(app.includes("from './modules/solar.js'")&&app.includes("from './modules/phone.js'")&&app.includes("from './modules/seastate.js'"));
  assert.ok(dashboard.includes("new URL('./index.html'"));
  assert.ok(!dashboard.includes('function createSharedModule')&&!dashboard.includes('function addModuleMetrics'));
  assert.deepEqual(Object.keys(SHARED_MODULE_VIEWS),SHARED_MODULE_IDS);
  assert.deepEqual(SHARED_MODULE_IDS,['gps','batteries','solar','batteryHistory','socCalculation','batteryStats','phone','seastate','seastateHistory']);
});

test('remote Station modules and per-module history map into the APK factories',()=>{
  const telemetry={
    layout:{order:['gps','batteries','solar','batteryHistory','socCalculation','batteryStats','phone','seastate','seastateHistory','unshared','gps']},
    gps:{lat:18.01,lon:-66.4,time:1234},gpsState:{route:[{lat:18.01,lon:-66.4,time:1234}]},
    batteryState:{bankName:'Banco Chez',batteries:[{id:'b1',voltage:13.2}],history:[]},
    solar:{time:1234,power:250},phone:{battery:77,charging:true},
    boatStatus:{base:{heading:90},fine:{},sensors:{heading:90,motion:0.4},history:[]}
  };
  const state=createDashboardModuleState(telemetry,{
    batteryHistory:{points:[
      {time:200,sourceKey:'station',fields:{soc:60,current:-3,voltage:13.1}},
      {time:100,sourceKey:'station',fields:{soc:61,current:-2,voltage:13.2}},
      {time:'invalid',fields:{soc:0}},{time:null,fields:{soc:99}}
    ]},
    seastateHistory:{points:[{time:200,intensity:0.5},{time:100,fields:{intensity:0.3}},{time:0,intensity:'bad'},{time:null,intensity:0}]}
  });
  assert.deepEqual(state.moduleIds,SHARED_MODULE_IDS);
  assert.equal(state.gpsFix.lat,18.01);
  assert.equal(state.batteryState.batteries[0].voltage,13.2);
  assert.deepEqual(state.histories.batteryHistory.map(p=>p.time),[100,200]);
  assert.equal(state.histories.batteryHistory[0].soc,61);
  assert.deepEqual(state.histories.seastateHistory,[{time:100,intensity:0.3},{time:200,intensity:0.5}]);
  assert.equal(state.solar.power,250);
  assert.equal(state.phone.charging,true);
  assert.equal(state.boatStatus.sensors.motion,0.4);
  assert.deepEqual(sharedModuleIds({layout:{order:['phone','not-shared','phone']}}),['phone']);
});

test('absent remote telemetry yields empty states instead of simulated readings',()=>{
  const state=createDashboardModuleState({},{}); 
  assert.deepEqual(state.moduleIds,SHARED_MODULE_IDS);
  assert.equal(state.gpsFix,null);
  assert.deepEqual(state.batteryState.batteries,[]);
  assert.deepEqual(state.batteryState.history,[]);
  assert.deepEqual(state.solar,{status:'Sin lectura',time:0,power:null,current:null,voltage:null,yieldWh:null});
  assert.equal(state.phone,null);
  assert.deepEqual(state.boatStatus,{base:{},fine:{},sensors:{},history:[]});
  assert.deepEqual(state.histories,{batteryHistory:[],seastateHistory:[]});
  assert.deepEqual(mapBatteryHistory(null),[]);
  assert.deepEqual(mapSeaStateHistory(null),[]);
});

test('failed Cloud history request falls back only to history already in the snapshot',()=>{
  const snapshot={
    layout:{order:['batteryHistory','seastateHistory']},
    batteryState:{history:[{time:30,soc:40},{time:10,soc:60}]},
    boatStatus:{history:[{time:20,intensity:0.2},{time:5,intensity:0.5}]}
  };
  const state=createDashboardModuleState(snapshot,{
    batteryHistory:{error:'network unavailable',points:[]},
    seastateHistory:{error:'network unavailable',points:[]}
  });
  assert.deepEqual(state.moduleIds,['batteryHistory','seastateHistory']);
  assert.deepEqual(state.histories.batteryHistory.map(point=>point.time),[10,30]);
  assert.deepEqual(state.histories.seastateHistory.map(point=>point.time),[5,20]);
  assert.equal(state.histories.batteryHistory[0].soc,60);
  assert.equal(state.histories.seastateHistory[0].intensity,0.5);
});
