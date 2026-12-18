import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {autoApprovedClientIds,shouldEnablePullRefresh,stationCloudStatusFor,snapshotAckIsFresh,isDownwardVerticalSwipe,registerPullRefreshListeners,syncStationClientCycle} from '../station-240-behavior.mjs';

const sourceUrl=new URL('../data-sync.js',import.meta.url);
async function createSnapshotHarness(order){
  const state={order};
  const api={updateGPS(){},updatePhone(){},updateCompass(){},updateAttitude(){},updateMotion(){},bluetoothDevices(){},updateBattery(){},getBoatStatusState(){return{heading:81,seaState:'calm',history:[{time:12}]}}};
  const battery={batteries:[{id:'b1',voltage:12.7}],history:[{time:11}],statsSummary:{count:3},soccAnchor:{time:9},soccAnchorResult:{soc:70},bankName:'Casa',bankHistoryColor:'#20d7e5',bankChargeCalculation:{mode:'voltage'},historyWriteResult:{status:'saved'},capabilities:{socCAnchor:true}};
  const window={BoatStation:api,BoatStationRuntime:{isServer:()=>true},BoatStationBatteryState:{exportRemoteState:()=>battery,setScanDevices(){}},BoatStationGpsState:{exportRemoteState:()=>({route:[1,2]})},BoatStationSolar:{exportRemoteState:()=>({watts:25})},dispatchEvent(){}};
  const document={querySelectorAll:()=>state.order.map(id=>({dataset:{id}})),addEventListener(){}};
  const localStorage={getItem:()=>null};
  class Params{get(){return'station'}}
  const CustomEvent=class{constructor(type,init){this.type=type;this.detail=init?.detail}};
  const code=await readFile(sourceUrl,'utf8');
  vm.runInNewContext(code,{window,document,localStorage,location:{search:'?mode=station'},URLSearchParams:Params,Date,JSON,Array,Object,Number,String,Math,CustomEvent});
  return window.BoatStationDataSync.exportSnapshot();
}

test('snapshot exports only fields for the installed module set',async()=>{
  const expected={
    gps:['gps','gpsState'],
    batteries:['batteries','bluetoothDevices','batteryState'],
    solar:['solar'],
    batteryHistory:['batteryState'],
    batteryStats:['batteryState'],
    socCalculation:['batteryState'],
    phone:['phone'],
    seastate:['compass','attitude','motion','boatStatus'],
    seastateHistory:['boatStatus']
  };
  const common=['version','time','syncIntervalSeconds','stationName','layout'];
  for(const [id,fields] of Object.entries(expected)){
    const snapshot=await createSnapshotHarness([id]);
    for(const field of fields)assert.ok(field in snapshot,id+' should include '+field);
    for(const field of Object.keys(snapshot))assert.ok(common.includes(field)||fields.includes(field),id+' must omit '+field);
  }
  const history=(await createSnapshotHarness(['batteryHistory'])).batteryState;
  assert.deepEqual(Object.keys(history).sort(),['bankHistoryColor','bankName','history','historyWriteResult'].sort());
  const stats=(await createSnapshotHarness(['batteryStats'])).batteryState;
  assert.deepEqual(Object.keys(stats),['statsSummary']);
  const soc=(await createSnapshotHarness(['socCalculation'])).batteryState;
  assert.ok(soc.batteries&&soc.soccAnchor&&soc.soccAnchorResult&&soc.bankChargeCalculation);
  assert.ok(!('history'in soc)&&!('statsSummary'in soc));
  const sea=(await createSnapshotHarness(['seastateHistory'])).boatStatus;
  assert.deepEqual(Object.keys(sea),['history']);
});

test('snapshot omits every module missing from the mounted station deck',async()=>{
  const snapshot=await createSnapshotHarness(['gps','solar']);
  assert.ok('gps'in snapshot&&'gpsState'in snapshot&&snapshot.solar);
  for(const field of ['phone','compass','attitude','motion','boatStatus','batteries','batteryState','bluetoothDevices'])assert.ok(!(field in snapshot),'unexpected '+field);
  assert.deepEqual([...snapshot.layout.order],['gps','solar']);
});

test('remote client accepts SOC module in the station layout',async()=>{
  const source=await import('node:fs/promises').then(fs=>fs.readFile(new URL('../data-sync.js',import.meta.url),'utf8'));
  assert.match(source,/allowed=\[[^\]]*'socCalculation'/);
});

test('cloud dot changes green, yellow, and red only at fresh boundaries',()=>{
  const now=100000;
  assert.equal(stationCloudStatusFor(now-1,now-1,true,now),'green');
  assert.equal(stationCloudStatusFor(now-1,0,false,now),'yellow');
  assert.equal(stationCloudStatusFor(now-1,0,true,now),'yellow');
  assert.equal(stationCloudStatusFor(now-50000,now-1,true,now),'red');
  assert.equal(stationCloudStatusFor(now-1,now-50000,true,now),'yellow');
});

test('green requires an acknowledged sample at least as new as the requested sample',()=>{
  const now=200000,request=now-1000;
  assert.equal(snapshotAckIsFresh({updatedAt:now,snapshot:{telemetry:{time:request}}},request,now),true);
  assert.equal(snapshotAckIsFresh({updatedAt:now,snapshot:{telemetry:{time:request-1}}},request,now),false);
  assert.equal(snapshotAckIsFresh({updatedAt:now-45001,snapshot:{telemetry:{time:request}}},request,now),false);
  assert.equal(snapshotAckIsFresh({updatedAt:now,snapshot:{telemetry:{time:request}}},request,now+60001),false);
  assert.equal(snapshotAckIsFresh({updatedAt:now,snapshot:{telemetry:{time:request}}},request,now-60001),false);
  assert.equal(snapshotAckIsFresh({},request,now),false);
});

test('connected clients are auto-approved and published in the same cycle without prompting',async()=>{
  const ids=autoApprovedClientIds([{id:'browser-1'},{id:'browser-2'},{}]);
  assert.deepEqual([...ids],['browser-1','browser-2']);
  const station=await readFile(new URL('../stations.js',import.meta.url),'utf8');
  const pollStart=station.indexOf('async function pollConnectedClients()'),pollEnd=station.indexOf('async function loadClients()',pollStart);
  const cycleStart=station.indexOf('async function syncCycle()'),cycleEnd=station.indexOf('function requestImmediateSync()',cycleStart);
  assert.ok(pollStart>=0&&pollEnd>pollStart);
  assert.match(station,/connectedClientIds=autoApprovedClientIds\(clients\);approvedClientIds=new Set\(connectedClientIds\)/);
  assert.match(station,/await syncStationClientCycle\(/);
  assert.doesNotMatch(station.slice(pollStart,pollEnd),/confirm\(|prompt\(/i);
  assert.doesNotMatch(station.slice(cycleStart,cycleEnd),/confirm\(|prompt\(/i);
  assert.doesNotMatch(station,/confirmClientSync|drainPendingClientSyncs/);
  let clients=new Set(),calls=[],prompts=0;
  await syncStationClientCycle({pollConnectedClients:async()=>{calls.push('poll');clients=autoApprovedClientIds([{id:'new-dashboard-client'}])},hasLiveClient:()=>clients.size>0,publishOnce:async()=>calls.push('publish'),cancelPublish:()=>calls.push('cancel'),consumeCommands:async()=>calls.push('commands'),confirm:()=>prompts++,alert:()=>prompts++});
  assert.deepEqual(calls,['poll','publish','commands']);
  assert.equal(prompts,0);
});

test('pull gesture handlers register only on PWA and leave horizontal swipes alone',()=>{
  const registered=[];const document={addEventListener:(name,handler,options)=>registered.push({name,handler,options})};
  const handlers={start(){},move(){},end(){},cancel(){}};
  assert.equal(registerPullRefreshListeners(true,document,handlers),false);
  assert.equal(registered.length,0);
  assert.equal(registerPullRefreshListeners(false,document,handlers),true);
  assert.deepEqual(registered.map(row=>row.name),['touchstart','touchmove','touchend','touchcancel']);
  assert.equal(shouldEnablePullRefresh(true),false);
  assert.equal(isDownwardVerticalSwipe(40,2),false);
  assert.equal(isDownwardVerticalSwipe(2,40),true);
  assert.equal(isDownwardVerticalSwipe(3,3),null);
});
