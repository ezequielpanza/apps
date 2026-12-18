import {createSolarModule} from './modules/solar.js';
import {createGpsModule} from './modules/gps.js';
import {createBatteriesModule} from './modules/batteries-clean.js';
import {createPhoneModule} from './modules/phone.js';
import {createSeaStateModule} from './modules/seastate.js';

export const STATION_MODULE_IDS=Object.freeze(['gps','batteries','solar','batteryHistory','socCalculation','batteryStats','phone','seastate','seastateHistory']);
export const STATION_MODULE_NAMES=Object.freeze({
  gps:'Ubicación',batteries:'Baterías',solar:'Energía Solar',
  batteryHistory:'Histórico de carga',socCalculation:'Cálculo de SOC',
  batteryStats:'Campos de estadística',phone:'Estado del Teléfono',
  seastate:'Boat Status',seastateHistory:'Histórico de Boat Status'
});

export function modulesForLayout(order,modules){
  if(!Array.isArray(order))return [];
  const seen=new Set(),selected=[];
  for(const id of order){const module=modules[id];if(module&&!seen.has(id)){seen.add(id);selected.push(module)}}
  return selected;
}
function pager(count,current){return `<div class="pager">${Array.from({length:count},(_,i)=>`<span class="${i===current?'on':''}">●</span>`).join('')}</div>`}
function dragHandle(){return '<button class="drag-handle" type="button" aria-label="Mover módulo"><i></i><i></i><i></i><i></i><i></i><i></i></button>'}
function resizeHandle(){return '<button class="resize-handle" type="button" aria-label="Cambiar tamaño del contenido"><i></i><i></i><i></i></button>'}
export function renderModulePage(module,index,current=0){
  const page=module.page(index);
  return `<div class="page" data-page="${index}"><div class="page-content">${page}</div>${module.pages>1?pager(module.pages,current):''}</div>`;
}
export function renderModuleCard(module,{collapsed=false,currentPage=0,controls=true}={}){
  if(!module)return '';
  const pages=Array.from({length:module.pages},(_,i)=>renderModulePage(module,i,currentPage)).join('');
  return `<section class="card${collapsed?' collapsed':''}" data-id="${module.id}"><header class="card-head">${controls?dragHandle():''}<span class="dot"></span><span class="title">${module.name}</span><span class="summary">${module.summary()}</span>${controls?'<button class="more" type="button">⋮</button>':''}</header><div class="card-body"><div class="viewport"><div class="track">${pages}</div></div></div>${controls?resizeHandle():''}</section>`;
}

/** Creates the same nine view modules used by the Station, without starting the app bootstrap. */
export function createStationModuleCatalog({requestRender=()=>{},readOnly=false}={}){
  const requestGroup=id=>{
    if(id==='batteries'){for(const child of ['batteries','batteryHistory','socCalculation','batteryStats'])requestRender(child);return}
    if(id==='seastate'){for(const child of ['seastate','seastateHistory'])requestRender(child);return}
    requestRender(id);
  };
  const modules={};
  modules.gps=createGpsModule(requestRender,{readOnly});
  modules.solar=createSolarModule(requestRender,{readOnly});
  const battery=createBatteriesModule(requestGroup,()=>{}, {readOnly});
  modules.batteries={...battery,pages:1,page:()=>battery.page(0)};
  modules.batteryHistory={id:'batteryHistory',name:STATION_MODULE_NAMES.batteryHistory,pages:1,summary:()=>battery.summary(),page:()=>battery.page(1),afterRender:root=>battery.afterRender(root),state:battery.state};
  modules.socCalculation={id:'socCalculation',name:STATION_MODULE_NAMES.socCalculation,pages:1,summary:()=> 'Curva del banco · Ve → SOCe',page:()=>battery.socCalculationPage?.()||'<div class="soc-calculation-empty-state">Configuración de SOC del banco no disponible. Recargá Boat Station.</div>',afterRender:root=>battery.afterRender(root),state:battery.state};
  modules.batteryStats={id:'batteryStats',name:STATION_MODULE_NAMES.batteryStats,pages:1,summary:()=>battery.summary(),page:()=>battery.page(2),afterRender:root=>battery.afterRender(root),state:battery.state};
  modules.phone=createPhoneModule(requestRender);
  const sea=createSeaStateModule(requestGroup,{readOnly});
  modules.seastate={...sea,pages:1,page:()=>sea.page(0)};
  modules.seastateHistory={id:'seastateHistory',name:STATION_MODULE_NAMES.seastateHistory,pages:1,summary:()=>sea.summary(),page:()=>sea.page(1),afterRender:root=>sea.afterRender(root),state:sea.state};
  return {
    modules,
    ids:STATION_MODULE_IDS,
    applySnapshot(snapshot={}){
      if(Object.prototype.hasOwnProperty.call(snapshot,'gpsState'))modules.gps.applyRemoteState?.(snapshot.gpsState);
      if(Object.prototype.hasOwnProperty.call(snapshot,'gps'))modules.gps.applyRemoteFix?.(snapshot.gps);
      if(Object.prototype.hasOwnProperty.call(snapshot,'solar'))modules.solar.applyRemoteState?.(snapshot.solar);
      if(Object.prototype.hasOwnProperty.call(snapshot,'batteryState'))battery.applyRemoteState?.(snapshot.batteryState);
      if(Object.prototype.hasOwnProperty.call(snapshot,'phone'))modules.phone.update?.(snapshot.phone||{});
      if(Object.prototype.hasOwnProperty.call(snapshot,'boatStatus'))sea.applyRemoteState?.(snapshot.boatStatus);
    },
    applyHistory(id,points){
      if(!Array.isArray(points))return;
      if(id==='batteryHistory'){battery.state.history=points;requestGroup('batteries');return}
      if(id==='seastateHistory'){sea.state.history=points;requestGroup('seastate')}
    }
  };
}
