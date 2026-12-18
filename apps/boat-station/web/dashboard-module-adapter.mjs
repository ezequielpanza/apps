export const SHARED_MODULE_IDS=Object.freeze(['gps','batteries','solar','batteryHistory','socCalculation','batteryStats','phone','seastate','seastateHistory']);
export const SHARED_MODULE_VIEWS=Object.freeze({
  gps:{factory:'gps',page:0},
  batteries:{factory:'batteries',page:0},
  solar:{factory:'solar',page:0},
  batteryHistory:{factory:'batteries',page:1},
  socCalculation:{factory:'batteries',page:'socCalculation'},
  batteryStats:{factory:'batteries',page:2},
  phone:{factory:'phone',page:0},
  seastate:{factory:'seastate',page:0},
  seastateHistory:{factory:'seastate',page:1}
});
const finite=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value));
function historyFields(point){return point?.fields&&typeof point.fields==='object'?point.fields:point||{}}
export function sharedModuleIds(telemetry){
  const order=Array.isArray(telemetry?.layout?.order)?telemetry.layout.order:SHARED_MODULE_IDS;
  return [...new Set(order.filter(id=>SHARED_MODULE_IDS.includes(id)))];
}
export function mapBatteryHistory(points){
  if(!Array.isArray(points))return [];
  return points.flatMap(point=>{
    if(!finite(point?.time))return [];
    const time=Number(point.time),fields=historyFields(point);
    const out={time,sourceKey:String(point.sourceKey||point.source||'Cloud')};
    for(const key of ['soc','current','currentLast','voltage','chargeAh','dischargeAh','storedAh']){
      const value=fields[key];if(finite(value))out[key]=Number(value)
    }
    if(Array.isArray(fields.batteries))out.batteries=fields.batteries;
    return [out]
  }).sort((a,b)=>a.time-b.time)
}
export function mapSeaStateHistory(points){
  if(!Array.isArray(points))return [];
  return points.flatMap(point=>{
    const fields=historyFields(point),rawIntensity=point?.intensity??fields.intensity;
    if(!finite(point?.time)||!finite(rawIntensity))return [];
    return [{time:Number(point.time),intensity:Number(rawIntensity)}]
  }).sort((a,b)=>a.time-b.time)
}
export function createDashboardModuleState(telemetry={},histories={}){
  const current=telemetry&&typeof telemetry==='object'?telemetry:{};
  const modules=sharedModuleIds(current);
  const battery=current.batteryState&&typeof current.batteryState==='object'?current.batteryState:{};
  const batteryHistoryPoints=Array.isArray(histories.batteryHistory?.points)&&!histories.batteryHistory.error?mapBatteryHistory(histories.batteryHistory.points):Array.isArray(battery.history)?mapBatteryHistory(battery.history):[];
  const sea=current.boatStatus&&typeof current.boatStatus==='object'?current.boatStatus:{base:{},fine:{},sensors:{}};
  const seaHistoryPoints=Array.isArray(histories.seastateHistory?.points)&&!histories.seastateHistory.error?mapSeaStateHistory(histories.seastateHistory.points):Array.isArray(sea.history)?mapSeaStateHistory(sea.history):[];
  return {
    moduleIds:modules,
    gpsFix:current.gps&&typeof current.gps==='object'?current.gps:null,
    gpsState:current.gpsState&&typeof current.gpsState==='object'?current.gpsState:{},
    batteryState:{...battery,batteries:Array.isArray(battery.batteries)?battery.batteries:[],history:batteryHistoryPoints},
    solar:current.solar&&typeof current.solar==='object'?current.solar:{status:'Sin lectura',time:0,power:null,current:null,voltage:null,yieldWh:null},
    phone:current.phone&&typeof current.phone==='object'?current.phone:null,
    boatStatus:{...sea,history:seaHistoryPoints},
    histories:{batteryHistory:batteryHistoryPoints,seastateHistory:seaHistoryPoints}
  }
}
