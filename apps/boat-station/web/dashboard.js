import {fresh} from './dashboard-model.mjs';
import {createPageLayoutEngine} from './page-layout.js';
import {STATION_MODULE_IDS,createStationModuleCatalog,renderModuleCard,modulesForLayout} from './shared-module-renderer.mjs';
const liveIntervalPending=new Map();
const $=id=>document.getElementById(id),backend='https://boat-station-backend.ezequielpanza.workers.dev';
const pwaInstallButtons=[...document.querySelectorAll('.pwa-install')];
const pwaInstallNotice=$('pwaInstallNotice');
let pendingInstallPrompt=null,pwaNoticeTimer=0,appInstalled=false;
const standaloneQuery=window.matchMedia('(display-mode: standalone)');
const isStandalone=()=>standaloneQuery.matches||window.navigator.standalone===true;
const isInstalled=()=>appInstalled||isStandalone();
function setPwaInstallVisibility(visible){const show=!!visible&&!isInstalled();for(const button of pwaInstallButtons)button.hidden=!show}
function showPwaInstallInstructions(){if(!pwaInstallNotice)return;const isApple=/iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);pwaInstallNotice.textContent=isApple?'Para instalar, abrí Compartir en Safari y elegí “Añadir a pantalla de inicio”.':'Abrí el menú ⋮ del navegador y elegí “Instalar aplicación” o “Agregar a pantalla de inicio”.';pwaInstallNotice.hidden=false;clearTimeout(pwaNoticeTimer);pwaNoticeTimer=setTimeout(()=>{pwaInstallNotice.hidden=true},9000)}
setPwaInstallVisibility(!isInstalled());
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();if(isInstalled())return;pendingInstallPrompt=event;setPwaInstallVisibility(true)});
window.addEventListener('appinstalled',()=>{appInstalled=true;pendingInstallPrompt=null;setPwaInstallVisibility(false);if(pwaInstallNotice)pwaInstallNotice.hidden=true});
standaloneQuery.addEventListener?.('change',()=>{if(isInstalled()){pendingInstallPrompt=null;setPwaInstallVisibility(false)}else setPwaInstallVisibility(true)});
pwaInstallButtons.forEach(button=>button.addEventListener('click',async()=>{
  if(isInstalled()){setPwaInstallVisibility(false);return}
  if(!pendingInstallPrompt){showPwaInstallInstructions();return}
  const prompt=pendingInstallPrompt;pendingInstallPrompt=null;
  try{await prompt.prompt();const choice=await prompt.userChoice;if(choice?.outcome==='dismissed')setPwaInstallVisibility(true)}
  catch(error){setPwaInstallVisibility(true);console.warn('No se pudo abrir el prompt de instalación PWA',error)}
}));
document.querySelectorAll('[data-password-toggle]').forEach(button=>{const input=$(button.dataset.passwordToggle);if(!input)return;button.addEventListener('click',()=>{const visible=input.type==='password';input.type=visible?'text':'password';button.setAttribute('aria-pressed',String(visible));const label=visible?'Ocultar contraseña':'Mostrar contraseña';button.setAttribute('aria-label',label);button.title=label})});
const apkDownloads=[$('downloadBoatStation'),$('downloadBoatStationLanding')].filter(Boolean);for(const link of apkDownloads){link.href='https://boat-station.pages.dev/BoatStation.apk';link.removeAttribute('download')}if(apkDownloads.length)fetch('https://boat-station.pages.dev/apk-release.json?dashboard='+Date.now(),{cache:'no-store'}).then(response=>response.ok?response.json():null).then(release=>{const version=String(release?.version||'').trim(),url=String(release?.downloadUrl||'').trim();if(!release?.available||!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version))return;try{const target=new URL(url,'https://boat-station.pages.dev');if(target.origin!=='https://boat-station.pages.dev'||target.pathname!=='/BoatStation-'+version+'.apk')return;for(const link of apkDownloads){link.href=target.href;link.download='BoatStation-'+version+'.apk'}}catch{}}).catch(()=>{});
const dashboardVersion=$('dashboardVersion');if(dashboardVersion)fetch('./PWA_VERSION?dashboard='+Date.now(),{cache:'no-store'}).then(r=>r.ok?r.text():'').then(v=>{if(v.trim())dashboardVersion.textContent='v'+v.trim()}).catch(()=>{});
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}};
let boatSession=readSession();let boatStations=[],stationRosterInitialized=false,stationNoticeTimer=0;function readSession(){try{const session=JSON.parse(sessionStorage.getItem('bs.boat.session')||'null');return session&&typeof session.boatId==='string'&&typeof session.token==='string'?session:null}catch{return null}}
const stations=()=>boatStations;
function announceLinkedStation(row){const stationName=String(row?.telemetry?.stationName||row?.name||'Station'),message='Nueva estación vinculada a '+(boatSession?.boatName||'Boat')+': '+stationName+'.',notice=$('stationLinkedNotice');if(notice){clearTimeout(stationNoticeTimer);notice.textContent=message;notice.hidden=false;stationNoticeTimer=setTimeout(()=>{notice.hidden=true},15000)}if(boatInviteDialog?.open){const status=$('boatInviteStatus');if(status)status.textContent=message}}
const save=(key,value)=>localStorage.setItem(key,JSON.stringify(value));

const records=new Map();let selected=sessionStorage.getItem('bs.boat.activeStation')||'',timer=0,running=false,pending=false,nextDashboardUpdateAt=0;const dashboardRefreshMs=5000;
const boatTelemetry=$('boatTelemetry'),selectedStationName=$('selectedStationName');
const sensorStatus=$('sensorStatus'),dashboardMain=document.querySelector('main');let statusObserver=null,bootstrapObserver=null;
const toggleFleet=$('toggleFleet');let sidebarClosed=localStorage.getItem('bs.dashboard.sidebarClosed')==='true';function setSidebarClosed(value){sidebarClosed=!!value;dashboardMain.classList.toggle('sidebar-closed',sidebarClosed);toggleFleet.setAttribute('aria-expanded',String(!sidebarClosed));toggleFleet.setAttribute('aria-label',sidebarClosed?'Abrir barra de Mi flota':'Cerrar barra de Mi flota');localStorage.setItem('bs.dashboard.sidebarClosed',String(sidebarClosed))}toggleFleet.addEventListener('click',()=>setSidebarClosed(!sidebarClosed));setSidebarClosed(sidebarClosed);
function choose(id){selected=id;sessionStorage.setItem('bs.boat.activeStation',id);render();remoteModuleCards?.querySelector('.dashboard-module-item[data-station-id="'+CSS.escape(id)+'"]')?.scrollIntoView({behavior:'smooth',block:'start'})}
function updateStationClocks(){
  if(document.hidden)return;
  const nodes=new Map([...$('boatList').querySelectorAll('.boat-update-meta')].map(node=>[node.dataset.stationId,node]));
  const now=Date.now(),remaining=nextDashboardUpdateAt?Math.max(0,Math.ceil((nextDashboardUpdateAt-now)/1000)):null;
  for(const [stationId,node] of nodes){
    const record=records.get(stationId),stamp=Number(record?.updatedAt),last=node.querySelector('.last-update'),next=node.querySelector('.next-update');
    if(last)last.textContent=Number.isFinite(stamp)&&stamp>0?'Última: '+new Date(stamp).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})+' · hace '+Math.max(0,Math.floor((now-stamp)/1000))+' s':'Última: sin datos';
    if(next)next.textContent=remaining!==null?'Próxima actualización: en '+remaining+' s':running?'Próxima actualización: consultando…':'Próxima actualización: —'
  }
  updateDashboardModuleDots(now)
}
setInterval(updateStationClocks,1000);
async function disconnectStation(row){
  if(!boatSession||!row?.stationId)return;
  const name=String(row.telemetry?.stationName||row.name||'esta estación');
  if(!window.confirm('¿Desconectar '+name+' de '+(boatSession.boatName||'este Boat')+'? La estación dejará de aparecer aquí y podrás vincularla nuevamente después.'))return;
  const button=$('boatList').querySelector('[data-disconnect-station="'+CSS.escape(row.stationId)+'"]');if(button)button.disabled=true;
  try{
    const response=await fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/stations/'+encodeURIComponent(row.stationId)+'/disconnect',{method:'POST',headers:{Authorization:'Bearer '+boatSession.token,'content-type':'application/json'},body:JSON.stringify({}),cache:'no-store'}),data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'No se pudo desconectar la estación.');
    boatStations=boatStations.filter(item=>item.stationId!==row.stationId);records.delete(row.stationId);
    if(selected===row.stationId){selected=boatStations[0]?.stationId||'';if(selected)sessionStorage.setItem('bs.boat.activeStation',selected);else sessionStorage.removeItem('bs.boat.activeStation')}
    render();
    const notice=$('stationLinkedNotice');if(notice){clearTimeout(stationNoticeTimer);notice.textContent=name+' se desconectó de '+(boatSession.boatName||'este Boat')+'.';notice.hidden=false;stationNoticeTimer=setTimeout(()=>{notice.hidden=true},15000)}
  }catch(error){if(button)button.disabled=false;sensorStatus.textContent=error.message||'No se pudo desconectar la estación.'}
}
function formatTrafficBytes(value){
  const bytes=Math.max(0,Number(value)||0),units=['B','KB','MB','GB','TB','PB','EB','ZB','YB'];
  if(bytes<1024)return Math.round(bytes).toLocaleString('es-ES')+' B';
  const exponent=Math.min(units.length-1,Math.floor(Math.log(bytes)/Math.log(1024))),amount=bytes/(1024**exponent),digits=amount<10?2:amount<100?1:0;
  return amount.toLocaleString('es-ES',{minimumFractionDigits:digits,maximumFractionDigits:digits})+' '+units[exponent]
}
async function resetStationTrafficCounter(row,button){
  if(!boatSession||!row?.stationId)return;
  const name=String(row.telemetry?.stationName||row.name||'esta estación');
  if(!window.confirm('¿Restablecer el contador de datos de '+name+'? Solo reinicia los bytes y snapshots contados para esta estación. No borra históricos ni datos guardados.'))return;
  if(button)button.disabled=true;
  try{
    const response=await fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/stations/'+encodeURIComponent(row.stationId)+'/counter-reset',{method:'POST',headers:{Authorization:'Bearer '+boatSession.token,'content-type':'application/json'},body:JSON.stringify({}),cache:'no-store'}),data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'No se pudo restablecer el contador.');
    await cycle();
    const notice=$('stationLinkedNotice');if(notice){clearTimeout(stationNoticeTimer);notice.textContent='Contador de '+name+' restablecido. Los datos históricos siguen intactos.';notice.hidden=false;stationNoticeTimer=setTimeout(()=>{notice.hidden=true},10000)}
  }catch(error){sensorStatus.textContent=error.message||'No se pudo restablecer el contador.'}
  finally{const current=$('boatList').querySelector('[data-reset-counter="'+CSS.escape(row.stationId)+'"]');if(current)current.disabled=false}
}
async function setStationLiveInterval(row,seconds,button){
  if(!boatSession||!row?.stationId)return;
  const allowed=[5,10,30,60];if(!allowed.includes(Number(seconds)))return;
  const stationId=row.stationId,actual=Number(row.telemetry?.livePublishIntervalSeconds)||5;
  if(Number(seconds)===actual){liveIntervalPending.delete(stationId);render();return}
  if(button)button.disabled=true;
  liveIntervalPending.set(stationId,{seconds:Number(seconds),requestedAt:Date.now()});
  render();
  try{
    const response=await fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/stations/'+encodeURIComponent(stationId)+'/live-interval',{method:'POST',headers:{Authorization:'Bearer '+boatSession.token,'content-type':'application/json'},body:JSON.stringify({intervalSeconds:Number(seconds)}),cache:'no-store'}),data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'No se pudo enviar la frecuencia a la estación.');
    const notice=$('stationLinkedNotice');if(notice){clearTimeout(stationNoticeTimer);notice.textContent='Frecuencia de '+(row.telemetry?.stationName||row.name||'la estación')+': solicitud enviada ('+seconds+' s). Queda pendiente hasta que la estación vuelva a conectarse y confirme.';notice.hidden=false;stationNoticeTimer=setTimeout(()=>{notice.hidden=true},10000)}
    await cycle();
  }catch(error){liveIntervalPending.delete(stationId);sensorStatus.textContent=error.message||'No se pudo cambiar la frecuencia.';render()}
  finally{const current=$('boatList').querySelector('[data-live-interval="'+CSS.escape(stationId)+'"]');if(current)current.disabled=false}
}
async function ensureSnapshotRetentionControl(){
  const list=$('boatList');if(!boatSession||!list)return;const existing=$('snapshotRetentionControl');if(existing?.dataset.boatId===boatSession.boatId)return;if(existing)existing.remove();
  const card=document.createElement('section');card.className='boat-retention-card';card.id='snapshotRetentionControl';card.dataset.boatId=boatSession.boatId;
  const label=document.createElement('label');label.textContent='Retención cloud de snapshots';
  const select=document.createElement('select');select.setAttribute('aria-label','Retención cloud de snapshots');
  for(const [days,title] of [[7,'7 días'],[30,'30 días'],[90,'90 días'],[365,'365 días'],[0,'Sin límite (más almacenamiento)']]){const option=document.createElement('option');option.value=String(days);option.textContent=title;select.append(option)}
  const status=document.createElement('span');status.className='boat-retention-status';status.textContent='Leyendo configuración…';
  const save=document.createElement('button');save.type='button';save.textContent='Aplicar retención';
  const currentText=document.createElement('span');currentText.className='boat-retention-current';
  card.append(label,select,save,currentText,status);list.before(card);
  let currentDays=7;
  try{const response=await fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/snapshot-retention',{headers:{Authorization:'Bearer '+boatSession.token},cache:'no-store'}),data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'No se pudo leer la retención.');currentDays=Number(data.days);select.value=String(currentDays);currentText.textContent='Actual: '+(currentDays===0?'sin límite':currentDays+' días');status.textContent=currentDays===0?'Sin purga automática; sujeto al límite de almacenamiento de Cloudflare por Boat.':'El teléfono conserva como máximo 7 días, independientemente del plazo cloud.'}
  catch(error){status.textContent=error.message||'No se pudo leer la retención.';save.disabled=true;return}
  save.addEventListener('click',async()=>{
    const next=Number(select.value),reduces=next>0&&(currentDays===0||next<currentDays);
    if(reduces&&!window.confirm('Reducir la retención cloud a '+next+' días borrará permanentemente snapshots cloud más antiguos que ese plazo para todo este Boat. No afecta la base local de 7 días. ¿Purgar los datos antiguos?')){select.value=String(currentDays);return}
    save.disabled=true;status.textContent='Guardando retención…';
    try{
      const response=await fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/snapshot-retention',{method:'POST',headers:{Authorization:'Bearer '+boatSession.token,'content-type':'application/json'},body:JSON.stringify({days:next,confirmPurge:reduces}),cache:'no-store'}),data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||'No se pudo guardar la retención.');
      currentDays=Number(data.days);select.value=String(currentDays);currentText.textContent='Actual: '+(currentDays===0?'sin límite':currentDays+' días');status.textContent=data.purged>0?'Retención aplicada; se purgaron '+Number(data.purged).toLocaleString()+' filas antiguas.':'Retención aplicada; '+(currentDays===0?'sin purga automática; sujeta al límite de Cloudflare por Boat.':'el teléfono mantiene como máximo 7 días localmente.');
    }catch(error){status.textContent=error.message||'No se pudo guardar la retención.';select.value=String(currentDays)}
    finally{save.disabled=false}
  });
}
function render(){
  ensureSnapshotRetentionControl();
  const previous=selected,rows=stations();
  if(!rows.some(row=>row.stationId===selected))selected=rows[0]?.stationId||'';
  if(previous!==selected&&selected)sessionStorage.setItem('bs.boat.activeStation',selected);
  $('currentBoatName').textContent=boatSession?.boatName||'Boat';$('currentBoatStatus').textContent=boatSession?'CONECTADO AL BOAT':'MI BOAT';
  $('fleetCount').textContent=rows.length;$('boatList').replaceChildren();let live=0;
  for(const row of rows){const record=records.get(row.stationId),online=fresh(record);if(online)live++;const entry=document.createElement('div');entry.className='boat-entry';const button=document.createElement('button');button.className='boat'+(row.stationId===selected?' active':'');button.setAttribute('aria-pressed',String(row.stationId===selected));const title=document.createElement('strong'),status=document.createElement('span'),update=document.createElement('span'),lastUpdate=document.createElement('small'),nextUpdate=document.createElement('small');title.textContent=record?.telemetry?.stationName||row.name||'Barco';status.textContent=online?'● Datos recientes':record?.error||'Esperando datos';const received=document.createElement('small'),receivedCount=Number(row.receivedCount)||0,receivedBytes=Number(row.receivedBytes)||0,receivedSince=Number(row.receivedSince)||0,sinceLabel=receivedSince?new Date(receivedSince).toLocaleString([],{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'ahora';received.className='boat-snapshot-count';received.textContent='Recibidos desde '+sinceLabel+': '+formatTrafficBytes(receivedBytes)+' · '+receivedCount.toLocaleString()+' snapshots';received.title='Bytes UTF-8 del cuerpo JSON recibido en snapshots live desde '+(receivedSince?new Date(receivedSince).toLocaleString():'ahora')+'; no incluye cabeceras HTTP';update.className='boat-update-meta';update.dataset.stationId=row.stationId;lastUpdate.className='last-update';nextUpdate.className='next-update';update.append(lastUpdate,nextUpdate);button.append(title,status,update,received);button.onclick=()=>choose(row.stationId);const stationHead=document.createElement('div');stationHead.className='boat-card-main';stationHead.append(button);const actions=document.createElement('div');actions.className='boat-actions';const menuToggle=document.createElement('button');menuToggle.type='button';menuToggle.className='boat-actions-toggle';menuToggle.textContent='⋮';menuToggle.setAttribute('aria-label','Configuración de '+title.textContent);menuToggle.title='Configuración de '+title.textContent;const menu=document.createElement('div');menu.className='boat-actions-menu';menu.hidden=true;const intervalLabel=document.createElement('div');intervalLabel.className='boat-live-interval-label';const effectiveInterval=Number(row.telemetry?.livePublishIntervalSeconds)||5,savedPreference=row.liveIntervalPreference?.status==='pending'?{seconds:Number(row.liveIntervalPreference.intervalSeconds)}:null,pendingInterval=liveIntervalPending.get(row.stationId)||savedPreference;if(pendingInterval&&effectiveInterval===pendingInterval.seconds)liveIntervalPending.delete(row.stationId);const currentPending=liveIntervalPending.get(row.stationId);intervalLabel.textContent=currentPending?'Frecuencia efectiva: '+effectiveInterval+' s · pendiente: '+currentPending.seconds+' s':'Frecuencia live efectiva: '+effectiveInterval+' s';const intervalSelect=document.createElement('select');intervalSelect.className='boat-live-interval-select';intervalSelect.setAttribute('aria-label','Frecuencia de transmisión live');intervalSelect.dataset.liveInterval=row.stationId;for(const seconds of [5,10,30,60]){const option=document.createElement('option');option.value=String(seconds);option.textContent=seconds+' s';intervalSelect.append(option)}intervalSelect.value=String(currentPending?.seconds||effectiveInterval);intervalSelect.addEventListener('change',event=>{event.stopPropagation();setStationLiveInterval(row,Number(intervalSelect.value),intervalSelect)});menu.append(intervalLabel,intervalSelect);const resetCounter=document.createElement('button');resetCounter.type='button';resetCounter.dataset.resetCounter=row.stationId;resetCounter.textContent='Restablecer contador';const disconnect=document.createElement('button');disconnect.type='button';disconnect.dataset.disconnectStation=row.stationId;disconnect.textContent='Desconectar de este Boat';menuToggle.addEventListener('click',event=>{event.stopPropagation();const willOpen=menu.hidden;for(const other of $('boatList').querySelectorAll('.boat-actions-menu'))other.hidden=true;menu.hidden=!willOpen;menuToggle.setAttribute('aria-expanded',String(willOpen))});disconnect.addEventListener('click',event=>{event.stopPropagation();menu.hidden=true;menuToggle.setAttribute('aria-expanded','false');disconnectStation(row)});resetCounter.addEventListener('click',event=>{event.stopPropagation();menu.hidden=true;menuToggle.setAttribute('aria-expanded','false');resetStationTrafficCounter(row,resetCounter)});menu.append(resetCounter,disconnect);actions.append(menuToggle,menu);stationHead.append(actions);entry.append(stationHead);const syncRow=document.createElement('div');syncRow.className='boat-sync-row';for(const hours of [24,168]){const sync=document.createElement('button');sync.type='button';sync.className='boat-sync';sync.textContent=hours===24?'24 h':'7 días';sync.setAttribute('aria-label',hours===24?'Sincronizar datos de las últimas 24 horas':'Sincronizar datos de los últimos 7 días');sync.title=sync.getAttribute('aria-label');sync.disabled=moduleHistoryLoading.has(moduleHistoryKey(row.stationId,'batteryHistory'))||moduleHistoryLoading.has(moduleHistoryKey(row.stationId,'seastateHistory'));sync.addEventListener('click',event=>{event.stopPropagation();loadModuleHistory(row.stationId,'batteryHistory',{force:true,hours});loadModuleHistory(row.stationId,'seastateHistory',{force:true,hours})});syncRow.append(sync)}entry.append(syncRow);$('boatList').append(entry)}
  if(!rows.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='Esperando datos actuales de las estaciones asociadas a este Boat.';$('boatList').append(empty)}
  $('connection').textContent=live+' / '+rows.length+' con datos recientes';
  sensorStatus.textContent=live?'Datos actuales recibidos':'Esperando datos actuales…';sensorStatus.classList.toggle('connected',live>0);renderTelemetry(rows);updateStationClocks();
}
const hasNumber=value=>(typeof value==='number'&&Number.isFinite(value))||(typeof value==='string'&&value.trim()!==''&&Number.isFinite(Number(value)));
function stationDataStatus(record,now=Date.now()){
  if(!record||record.error)return'red';
  const telemetry=record.telemetry||{},sampleAt=Number(telemetry.time),receivedAt=Number(record.updatedAt);
  if(!Number.isFinite(sampleAt)||sampleAt<=0||!Number.isFinite(receivedAt)||receivedAt<=0)return'red';
  const interval=Math.max(5,Math.min(600,Number(telemetry.syncIntervalSeconds)||5))*1000;
  const age=Math.max(now-sampleAt,now-receivedAt);
  return age<=interval*1.5?'green':age<=interval*3?'yellow':'red';
}
const sharedModuleNames={
  gps:'Ubicación',
  batteries:'Baterías',
  solar:'Energía Solar',
  batteryHistory:'Histórico de Carga',
  socCalculation:'Cálculo SOC',
  batteryStats:'Campos de estadística',
  phone:'Estado del Teléfono',
  seastate:'Boat Status',
  seastateHistory:'Histórico de Boat Status'
};
function metricValue(value,unit='',digits=1){
  if(value===null||value===undefined||value==='')return'—';
  if(typeof value==='boolean')return value?'Sí':'No';
  if(typeof value==='number'||(typeof value==='string'&&value.trim()!==''&&hasNumber(value))){
    const n=Number(value),rendered=Number.isInteger(n)?String(n):n.toFixed(digits);
    return rendered+(unit?' '+unit:'')
  }
  return String(value)
}
function addModuleMetrics(content,items){
  const available=items.filter(([,value])=>value!==null&&value!==undefined&&value!=='');
  if(!available.length){const note=document.createElement('p');note.className='boat-module-empty';note.textContent='Sin datos actuales compartidos.';content.append(note);return}
  const grid=document.createElement('div');grid.className='boat-module-grid';
  for(const [label,value] of available){const item=document.createElement('div'),name=document.createElement('span'),reading=document.createElement('strong');item.className='boat-module-metric';name.textContent=label;reading.textContent=String(value);item.append(name,reading);grid.append(item)}
  content.append(grid)
}
const moduleHistoryCache=new Map(),moduleHistoryLoading=new Set(),moduleOpenState=new Map();
const snapshotBackfillRequests=new Map();
const historyModuleIds=new Set(['batteryHistory','seastateHistory']);
function moduleHistoryKey(stationId,id){return stationId+':'+id}
function createSharedModule(id,stationId,title,render){
  const key=moduleHistoryKey(stationId,id),details=document.createElement('details');details.className='boat-module';details.open=moduleOpenState.has(key)?moduleOpenState.get(key):!historyModuleIds.has(id);
  const heading=document.createElement('summary');heading.textContent=title;
  const content=document.createElement('div');content.className='boat-module-content';
  details.append(heading,content);details.addEventListener('toggle',()=>moduleOpenState.set(key,details.open));
  render(content);boatTelemetry.append(details)
}
function historyNote(content,message){const note=document.createElement('p');note.className='boat-module-empty';note.textContent=message;content.append(note)}
async function requestStationSnapshotBackfill(stationId,hours){
  if(!boatSession||!stationId)return;
  const key=stationId+':'+hours,active=snapshotBackfillRequests.get(key);if(active)return active;
  const promise=(async()=>{
    const base=backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/stations/'+encodeURIComponent(stationId)+'/snapshot-backfill';
    const response=await fetch(base,{method:'POST',headers:{Authorization:'Bearer '+boatSession.token,'content-type':'application/json'},body:JSON.stringify({hours}),cache:'no-store'}),data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'No se pudo solicitar el backfill de snapshots.');
    const requestId=String(data.requestId||'');if(!requestId)throw new Error('El servidor no devolvió el identificador de sincronización.');
    const notice=$('stationLinkedNotice');if(notice){notice.textContent='Solicitando snapshots locales de '+(hours===24?'24 h':'hasta 7 días')+' a la estación; el teléfono solo conserva un máximo de 7 días.';notice.hidden=false}
    const statusUrl=base+'/'+encodeURIComponent(requestId),started=Date.now();
    while(Date.now()-started<10*60*1000){
      const statusResponse=await fetch(statusUrl,{headers:{Authorization:'Bearer '+boatSession.token},cache:'no-store'}),state=await statusResponse.json().catch(()=>({}));
      if(!statusResponse.ok)throw new Error(state.error||'No se pudo consultar el estado del backfill.');
      if(state.status==='complete'){
        if(notice)notice.textContent=state.uploadedCount>0?'Se recibieron '+Number(state.uploadedCount).toLocaleString()+' snapshots de la estación. Cargando el historial…':'No hay snapshots locales adicionales en ese rango. Cargando el historial cloud…';
        return true;
      }
      if(state.status==='failed')throw new Error(state.error||'La estación no pudo completar el backfill.');
      if(notice)notice.textContent='Backfill '+(hours===24?'24 h':'7 días')+' pendiente: '+Number(state.uploadedCount||0).toLocaleString()+' snapshots cargados.';
      await new Promise(resolve=>setTimeout(resolve,2500));
    }
    throw new Error('El backfill sigue pendiente; la estación puede estar desconectada o transfiriendo el histórico.');
  })().finally(()=>snapshotBackfillRequests.delete(key));
  snapshotBackfillRequests.set(key,promise);return promise;
}
function loadModuleHistory(stationId,id,{force=false,hours=24}={}){
  const key=moduleHistoryKey(stationId,id),cached=moduleHistoryCache.get(key);if(moduleHistoryLoading.has(key)||(!force&&cached&&!cached.error)||!boatSession)return;moduleHistoryCache.delete(key);
  moduleHistoryLoading.add(key);
  const retention=Math.max(24,Math.min(168,Number(hours)||24)),since=Date.now()-retention*60*60*1000,until=Date.now(),params=new URLSearchParams({module:id,stationId,since:String(since),until:String(until),limit:'500'});
  const backfill=force?requestStationSnapshotBackfill(stationId,retention):Promise.resolve();
  backfill.then(()=>fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/module-history?'+params,{headers:{Authorization:'Bearer '+boatSession.token},cache:'no-store'}))
    .then(async response=>{const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'No se pudo cargar el historial.');return data})
    .then(data=>{const entry={points:Array.isArray(data.points)?data.points:[],count:Number(data.count)||0,since,until,hours:retention};moduleHistoryCache.set(key,entry);const catalog=remoteModuleCatalogs.get(stationId);if(catalog){remoteAppliedHistory.add(key);catalog.applyHistory(id,entry.points)}})
    .catch(error=>moduleHistoryCache.set(key,{error:error.message||'No se pudo cargar el historial.',points:[]}))
    .finally(()=>{moduleHistoryLoading.delete(key);render();renderSharedStationModules(boatStations)})
}
function renderModuleHistory(content,stationId,id){
  const key=moduleHistoryKey(stationId,id),cached=moduleHistoryCache.get(key);
  if(moduleHistoryLoading.has(key)){historyNote(content,'Cargando las últimas 24 horas…');return}
  if(!cached){historyNote(content,'Abrí este módulo para cargar automáticamente hasta 500 muestras de las últimas 24 horas.');return}
  if(cached.error){historyNote(content,cached.error+' Cerrá y volvé a abrir el módulo para reintentar.');return}
  const points=cached.points||[];
  if(!points.length){historyNote(content,'No hay muestras históricas sincronizadas para esta Station en las últimas 24 horas.');return}
  if(id==='seastateHistory'){
    const valid=points.filter(point=>Number.isFinite(Number(point.intensity))).slice(0,200).reverse();
    const heading=document.createElement('p');heading.className='boat-module-subtitle';heading.textContent=points.length+' muestras en las últimas 24 h · máximo 500';content.append(heading);
    if(valid.length){const values=valid.map(point=>Number(point.intensity)),min=Math.min(...values),max=Math.max(...values),range=max-min||1,w=480,h=130,pad=8,coords=values.map((value,index)=>((pad+index*(w-2*pad)/Math.max(1,values.length-1)).toFixed(1)+','+(h-pad-(value-min)*(h-2*pad)/range).toFixed(1))).join(' '),svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 '+w+' '+h);svg.setAttribute('role','img');svg.setAttribute('aria-label','Histórico de intensidad de Boat Status');svg.classList.add('boat-history-chart');const line=document.createElementNS('http://www.w3.org/2000/svg','polyline');line.setAttribute('points',coords);line.setAttribute('fill','none');line.setAttribute('stroke','#35d6ba');line.setAttribute('stroke-width','3');line.setAttribute('vector-effect','non-scaling-stroke');svg.append(line);content.append(svg);addModuleMetrics(content,[['Mínimo',metricValue(min,'m',2)],['Promedio',metricValue(values.reduce((sum,value)=>sum+value,0)/values.length,'m',2)],['Máximo',metricValue(max,'m',2)],['Última muestra',new Date(Number(points[0].time)).toLocaleString()]])}
    return
  }
  const heading=document.createElement('p');heading.className='boat-module-subtitle';heading.textContent=points.length+' muestras en las últimas 24 h · máximo 500';content.append(heading);
  const table=document.createElement('table');table.className='boat-history-table';const thead=document.createElement('thead'),headRow=document.createElement('tr');
  for(const label of ['Hora','Fuente','SOC','Corriente','Voltaje']){const th=document.createElement('th');th.textContent=label;headRow.append(th)}thead.append(headRow);table.append(thead);
  const tbody=document.createElement('tbody');
  for(const point of points.slice(0,30)){const fields=point.fields||{},row=document.createElement('tr'),time=document.createElement('td'),source=document.createElement('td');time.textContent=Number(point.time)?new Date(Number(point.time)).toLocaleString():'—';source.textContent=point.sourceKey||'Banco';row.append(time,source);for(const [keys,unit,digits] of [[['soc','SOC','stateOfCharge'],'%',0],[['current','currentA','amperes'],'A',1],[['voltage','voltageV'],'V',2]]){const cell=document.createElement('td'),key=keys.find(name=>fields[name]!==null&&fields[name]!==undefined);cell.textContent=key?metricValue(Number(fields[key]),unit,digits):'—';row.append(cell)}tbody.append(row)}
  table.append(tbody);content.append(table)
}

let remoteModuleShadow=null,remoteModuleCards=null,remoteRenderQueued=false,sharedHistoryObserver=null,remoteModuleCatalogs=new Map(),remoteStationGroups=new Map(),remoteModuleItems=new Map(),remoteAppliedHistory=new Set(),dashboardPointerAction=null;
let remotePageLayout=null;
function updateDashboardModuleDots(now=Date.now()){
  if(!remoteModuleCards)return;
  for(const item of remoteModuleCards.querySelectorAll('.dashboard-module-item[data-station-id]')){
    const stationId=item.dataset.stationId,record=records.get(stationId),telemetry=record?.telemetry||{},stamp=Number(record?.updatedAt)||Number(telemetry.time)||0;
    const intervalSeconds=Math.max(5,Math.min(600,Number(telemetry.syncIntervalSeconds)||5)),age=stamp>0?Math.max(0,now-stamp):Infinity;
    const lostSnapshotAfter=intervalSeconds*1500,disconnectedAfter=Math.max(30000,(intervalSeconds+dashboardRefreshMs/1000)*2000+5000);
    const state=age>=disconnectedAfter?'lost':age>lostSnapshotAfter?'delayed':'online',dot=item.querySelector('.card-head .dot');
    if(!dot)continue;
    dot.classList.toggle('connection-delayed',state==='delayed');dot.classList.toggle('connection-lost',state==='lost');
    const label=state==='lost'?'Sin conexión con la estación':state==='delayed'?'Se demoró un snapshot':'Conexión activa';
    dot.title=label;dot.setAttribute('aria-label',label)
  }
}
function dashboardLayoutKey(){return'bs.dashboard.moduleLayout.'+(boatSession?.boatId||'default')}
function readDashboardLayout(){try{const value=JSON.parse(localStorage.getItem(dashboardLayoutKey())||'{}');return{order:Array.isArray(value.order)?value.order:[],sizes:value.sizes&&typeof value.sizes==='object'?value.sizes:{},collapsed:value.collapsed&&typeof value.collapsed==='object'?value.collapsed:{}}}catch{return{order:[],sizes:{}}}}
function saveDashboardLayout(){const layout=readDashboardLayout();layout.order=[...remoteModuleCards.querySelectorAll(':scope > .dashboard-module-item')].map(item=>item.dataset.moduleKey);try{localStorage.setItem(dashboardLayoutKey(),JSON.stringify(layout))}catch{}}
function dashboardModuleKey(stationId,moduleId){return stationId+'::'+moduleId}
function applyDashboardModuleSize(item){
  const layout=readDashboardLayout(),size=layout.sizes[item.dataset.moduleKey]||{},span=Number(size.span)||item.dataset.defaultSpan||12;
  item.style.setProperty('--dashboard-card-span',String(span));
  const height=Number(size.height);if(height>0){for(const page of item.querySelectorAll('.page')){const content=page.querySelector(':scope > .page-content'),minimum=content?remotePageLayout?.minimumContentHeight(content):0,applied=Math.max(height,Number(minimum)||0);page.style.setProperty('--page-content-height',applied+'px');const viewport=item.querySelector('.viewport');if(viewport)viewport.style.height=Math.round(applied)+'px'}}
}
function dashboardDefaultSpan(){const width=remoteModuleCards?.clientWidth||window.innerWidth;return width<720?12:width<1080?6:4}
function applyDashboardModuleOrder(){
  if(!remoteModuleCards)return;
  const order=readDashboardLayout().order,index=new Map(order.map((key,i)=>[key,i]));
  const items=[...remoteModuleCards.querySelectorAll(':scope > .dashboard-module-item')].sort((a,b)=>(index.get(a.dataset.moduleKey)??1e9)-(index.get(b.dataset.moduleKey)??1e9));
  for(const item of items)remoteModuleCards.append(item)
}
let dashboardPackQueued=false,dashboardCardResizeObserver=null;
function repackDashboardModules(){
  if(!remoteModuleCards)return;
  const items=[...remoteModuleCards.querySelectorAll(':scope > .dashboard-module-item')],depth=Array(12).fill(0),rowUnit=4;
  for(const item of items){
    const card=item.querySelector('.card');if(!card)continue;
    let span=Math.max(1,Math.min(12,Number(item.style.getPropertyValue('--dashboard-card-span'))||Number(item.dataset.defaultSpan)||12));
    if(window.innerWidth<=650)span=12;else if(window.innerWidth<=1000)span=Math.max(6,span);
    let start=0,top=Infinity;
    for(let column=0;column<=12-span;column++){const candidate=Math.max(...depth.slice(column,column+span));if(candidate<top){top=candidate;start=column}}
    const height=Math.max(1,card.getBoundingClientRect().height||card.scrollHeight||360),rows=Math.max(1,Math.ceil((height+12)/rowUnit));
    item.style.gridColumn=`${start+1} / span ${span}`;item.style.gridRow=`${top+1} / span ${rows}`;
    for(let column=start;column<start+span;column++)depth[column]=top+rows;
    if(!dashboardCardResizeObserver){dashboardCardResizeObserver=new ResizeObserver(()=>{if(dashboardPointerAction?.kind!=='drag')queueDashboardPacking()})}
    dashboardCardResizeObserver.observe(card)
  }
  const bottom=Math.max(0,...depth),statuses=[...remoteModuleCards.querySelectorAll(':scope > .module-history-status')];
  for(const status of statuses){const height=Math.max(1,status.getBoundingClientRect().height||status.scrollHeight||40);status.style.gridColumn='1 / -1';status.style.gridRow=`${bottom+1} / span ${Math.max(1,Math.ceil((height+12)/rowUnit))}`}
}
function queueDashboardPacking(){if(dashboardPackQueued)return;dashboardPackQueued=true;requestAnimationFrame(()=>{dashboardPackQueued=false;repackDashboardModules()})}
function finishDashboardPointer(event){
  if(!dashboardPointerAction||event.pointerId!==dashboardPointerAction.pointerId)return;
  const action=dashboardPointerAction;dashboardPointerAction=null;action.card?.classList.remove(action.kind==='drag'?'dashboard-dragging':'resizing');if(action.kind==='resize'){const viewport=action.item.querySelector('.viewport');if(viewport)viewport.style.removeProperty('transition')}
  if(action.kind==='resize'){
    const layout=readDashboardLayout();layout.sizes[action.item.dataset.moduleKey]={span:action.span,height:action.height};
    try{localStorage.setItem(dashboardLayoutKey(),JSON.stringify(layout))}catch{}
  }
  saveDashboardLayout();queueDashboardPacking();
}
function remoteDashboardMount(){
  if(remoteModuleShadow)return remoteModuleShadow;
  remoteModuleShadow=boatTelemetry.shadowRoot||boatTelemetry.attachShadow({mode:'open'});
  remoteModuleShadow.replaceChildren();
  const moduleStyles=[];for(const href of ['./leaflet.css','./styles.css','./battery-overview.css','./stations.css','./remote-client-ui.css','./page-interactions.css','./adaptive-pages.css']){const link=document.createElement('link');link.rel='stylesheet';link.href=new URL(href,import.meta.url).href;moduleStyles.push(link);remoteModuleShadow.append(link)}Promise.all(moduleStyles.map(link=>link.sheet?Promise.resolve():new Promise(resolve=>{link.addEventListener('load',resolve,{once:true});link.addEventListener('error',resolve,{once:true})}))).then(()=>{for(const item of remoteModuleCards?.querySelectorAll(':scope > .dashboard-module-item')||[]){const card=item.querySelector('.card');if(card)remotePageLayout.validateCard(card,true);applyDashboardModuleSize(item)}queueDashboardPacking()})
  const hostStyle=document.createElement('style');hostStyle.textContent=':host{display:block;--bg:#061522;--card:#0b2335;--card2:#0e2b40;--text:#f4f8fb;--muted:#94a7b6;--line:#17394f;--accent:#1ed7e5;--ok:#8bd332;--bad:#ff6e6e;--safe-top:env(safe-area-inset-top,0px);--safe-bottom:env(safe-area-inset-bottom,0px)}.shared-dashboard-module-view{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));grid-auto-rows:4px;grid-auto-flow:row;align-items:start;column-gap:12px;row-gap:0;min-height:100%;padding:12px}.dashboard-module-item{grid-column:span var(--dashboard-card-span,12);min-width:0}.dashboard-module-item .page{height:var(--page-content-height,auto);box-sizing:border-box;overflow:hidden}.dashboard-module-item .viewport{transition:height .12s ease}.dashboard-module-item .card.resizing .viewport{transition:height .06s linear}.dashboard-module-item .title{cursor:pointer}.dashboard-module-item .title:focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:3px}.shared-dashboard-module-view .card.dashboard-dragging{opacity:.72;outline:2px dashed var(--accent);z-index:6}.shared-dashboard-module-view .card.resizing{outline:1px solid var(--accent)}.shared-dashboard-module-view>.muted{grid-column:1/-1}.shared-dashboard-module-view .card{pointer-events:auto;min-width:0;margin:0}.shared-dashboard-module-view .drag-handle,.shared-dashboard-module-view .resize-handle{display:grid!important;pointer-events:auto;touch-action:none;cursor:grab}.shared-dashboard-module-view .resize-handle{cursor:nwse-resize}.shared-dashboard-module-view .card-head{position:relative}.shared-dashboard-module-view .more{display:block!important;flex:0 0 auto;cursor:pointer}.dashboard-module-config-menu{position:absolute;z-index:40;top:calc(100% - 2px);right:8px;min-width:190px;padding:6px;border:1px solid var(--line);border-radius:10px;background:var(--card2);box-shadow:0 10px 28px #0008}.dashboard-module-config-menu button{display:block;width:100%;margin:0;padding:9px 11px;border:0;border-radius:6px;background:transparent;color:var(--text);font:inherit;font-size:13px;text-align:left;cursor:pointer}.dashboard-module-config-menu button:hover{background:var(--card)}.shared-dashboard-module-view .drag-handle,.shared-dashboard-module-view .resize-handle{pointer-events:auto}.shared-dashboard-module-view .module-history-status{display:flex;grid-column:1/-1;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--muted)}.shared-dashboard-module-view .module-history-status button{border:1px solid var(--line);border-radius:8px;padding:7px 10px;background:var(--card2);color:var(--text);cursor:pointer}@media(max-width:650px){.dashboard-module-item{grid-column:span 12!important}}@media(min-width:651px) and (max-width:1000px){.dashboard-module-item{grid-column:span max(6,var(--dashboard-card-span,12))}}';
  remoteModuleShadow.append(hostStyle);
  const main=document.createElement('main');main.className='shared-dashboard-module-view';main.id='cards';remoteModuleShadow.append(main);remoteModuleCards=main;remotePageLayout=createPageLayoutEngine(remoteModuleCards);
  function openDashboardModuleMenu(button){
    const card=button.closest('.card'),item=card?.closest('.dashboard-module-item');if(!card||!item)return;
    const open=main.querySelector('.dashboard-module-config-menu');if(open){const same=open.dataset.moduleKey===item.dataset.moduleKey;open.previousElementSibling?.setAttribute('aria-expanded','false');open.remove();if(same)return}
    const menu=document.createElement('div');menu.className='dashboard-module-config-menu';menu.dataset.moduleKey=item.dataset.moduleKey;menu.setAttribute('role','menu');
    const collapsed=card.classList.contains('collapsed'),collapse=document.createElement('button'),reset=document.createElement('button');
    collapse.type='button';collapse.setAttribute('role','menuitem');collapse.dataset.dashboardModuleAction='collapse';collapse.textContent=collapsed?'Expandir módulo':'Minimizar módulo';
    reset.type='button';reset.setAttribute('role','menuitem');reset.dataset.dashboardModuleAction='reset-size';reset.textContent='Restablecer tamaño';
    menu.append(collapse,reset);button.setAttribute('aria-expanded','true');button.insertAdjacentElement('afterend',menu)
  }
  main.addEventListener('click',event=>{
    const more=event.target.closest('.more');if(more&&main.contains(more)){event.preventDefault();event.stopPropagation();openDashboardModuleMenu(more);return}
    const action=event.target.closest('[data-dashboard-module-action]');
    if(action&&main.contains(action)){
      const menu=action.closest('.dashboard-module-config-menu'),item=menu?.closest('.dashboard-module-item')||main.querySelector('.dashboard-module-item[data-module-key="'+CSS.escape(menu?.dataset.moduleKey||'')+'"]'),card=item?.querySelector('.card');
      if(action.dataset.dashboardModuleAction==='collapse'){card?.querySelector('[data-collapse-module]')?.click();menu?.previousElementSibling?.setAttribute('aria-expanded','false');menu?.remove();return}
      if(action.dataset.dashboardModuleAction==='reset-size'&&item){
        const layout=readDashboardLayout();delete layout.sizes[item.dataset.moduleKey];try{localStorage.setItem(dashboardLayoutKey(),JSON.stringify(layout))}catch{}
        item.dataset.defaultSpan=String(dashboardDefaultSpan());item.style.removeProperty('--dashboard-card-span');
        for(const page of item.querySelectorAll('.page'))page.style.removeProperty('--page-content-height');
        const viewport=item.querySelector('.viewport');if(viewport)viewport.style.removeProperty('height');
        applyDashboardModuleSize(item);menu.previousElementSibling?.setAttribute('aria-expanded','false');menu.remove();queueDashboardPacking();return
      }
    }
    const existing=main.querySelector('.dashboard-module-config-menu');if(existing&&!existing.contains(event.target)){existing.previousElementSibling?.setAttribute('aria-expanded','false');existing.remove()}
    const toggle=event.target.closest('[data-collapse-module]');if(!toggle||!main.contains(toggle))return;
    const card=toggle.closest('.card'),item=card?.closest('.dashboard-module-item');if(!card||!item)return;
    const collapsed=!card.classList.contains('collapsed');card.classList.toggle('collapsed',collapsed);toggle.setAttribute('aria-expanded',String(!collapsed));toggle.setAttribute('aria-label',(collapsed?'Expandir ':'Minimizar ')+(toggle.textContent||'módulo').trim());
    const key=item.dataset.moduleKey,layout=readDashboardLayout();layout.collapsed[key]=collapsed;try{localStorage.setItem(dashboardLayoutKey(),JSON.stringify(layout))}catch{}if(!collapsed)applyDashboardModuleSize(item)
  });
  main.addEventListener('keydown',event=>{const toggle=event.target.closest('[data-collapse-module]');if(toggle&&['Enter',' '].includes(event.key)){event.preventDefault();toggle.click()}});
  main.addEventListener('pointerdown',event=>{
    const handle=event.target.closest('.drag-handle,.resize-handle');if(!handle||event.isPrimary===false||(event.pointerType==='mouse'&&event.button!==0))return;
    const item=handle.closest('.dashboard-module-item');if(!item)return;
    event.preventDefault();event.stopPropagation();const kind=handle.classList.contains('drag-handle')?'drag':'resize';
    const pages=[...item.querySelectorAll('.page')],page=pages[0],layout=readDashboardLayout(),saved=layout.sizes[item.dataset.moduleKey]||{};
    const computed=page?getComputedStyle(page).getPropertyValue('--page-content-height'):'';const startHeight=Number.parseFloat(computed)||page?.getBoundingClientRect().height||360;
    dashboardPointerAction={kind,pointerId:event.pointerId,item,handle,startX:event.clientX,startY:event.clientY,startSpan:Number(saved.span)||Number(item.dataset.defaultSpan)||12,span:Number(saved.span)||Number(item.dataset.defaultSpan)||12,startHeight,height:Number(saved.height)||Math.round(startHeight)};
    const activeCard=item.querySelector('.card');dashboardPointerAction.card=activeCard;activeCard?.classList.add(kind==='drag'?'dashboard-dragging':'resizing');if(kind==='resize'){const viewport=item.querySelector('.viewport');if(viewport)viewport.style.transition='height .06s linear'}try{handle.setPointerCapture(event.pointerId)}catch{}
  });
  window.addEventListener('pointermove',event=>{
    const action=dashboardPointerAction;if(!action||event.pointerId!==action.pointerId)return;event.preventDefault();
    if(action.kind==='drag'){
      const target=(remoteModuleShadow.elementFromPoint?.(event.clientX,event.clientY)||document.elementFromPoint(event.clientX,event.clientY))?.closest('.dashboard-module-item');if(!target||target===action.item||target.parentElement!==remoteModuleCards)return;
      const rect=target.getBoundingClientRect(),before=event.clientY<rect.top+rect.height/2||(Math.abs(event.clientY-(rect.top+rect.height/2))<18&&event.clientX<rect.left+rect.width/2);
      remoteModuleCards.insertBefore(action.item,before?target:target.nextSibling)
    }else{
      const unit=Math.max(36,remoteModuleCards.clientWidth/12);action.span=Math.max(4,Math.min(12,action.startSpan+Math.round((event.clientX-action.startX)/unit)));action.item.style.setProperty('--dashboard-card-span',String(action.span));
      action.height=Math.max(180,Math.min(1600,Math.round(action.startHeight+event.clientY-action.startY)));
      for(const page of action.item.querySelectorAll('.page'))page.style.setProperty('--page-content-height',action.height+'px');
      const page=action.item.querySelector('.page'),viewport=action.item.querySelector('.viewport');if(page&&viewport)viewport.style.height=Math.ceil(page.getBoundingClientRect().height)+'px';queueDashboardPacking()
    }
  });
  window.addEventListener('pointerup',finishDashboardPointer);window.addEventListener('pointercancel',finishDashboardPointer);
  window.addEventListener('resize',()=>{for(const item of remoteModuleCards.querySelectorAll(':scope > .dashboard-module-item'))if(!readDashboardLayout().sizes[item.dataset.moduleKey]){const span=dashboardDefaultSpan();item.dataset.defaultSpan=String(span);item.style.setProperty('--dashboard-card-span',String(span))}queueDashboardPacking()});
  return remoteModuleShadow
}
function queueSharedModuleRender(id){if(remoteRenderQueued)return;remoteRenderQueued=true;requestAnimationFrame(()=>{remoteRenderQueued=false;renderSharedStationModules(boatStations)})}
function renderSharedHistoryStatus(card,id,key,cached,stationId){
  const prior=card.nextElementSibling?.classList.contains('module-history-status')?card.nextElementSibling:null;
  const loading=moduleHistoryLoading.has(key),status=document.createElement('div');status.className='module-history-status';status.setAttribute('role','status');
  const message=document.createElement('span');
  if(loading)message.textContent='Descargando el histórico solicitado…';
  else if(cached?.error)message.textContent='No se pudo cargar el histórico: '+cached.error;
  else if(cached)message.textContent=cached.points.length?'Histórico descargado: '+cached.points.length+' muestras de las últimas '+(cached.hours===168?'7 días':'24 h')+'.':'No hay muestras históricas sincronizadas en las últimas '+(cached.hours===168?'7 días':'24 h')+'.';
  else message.textContent='El Dashboard muestra datos instantáneos. El histórico solo se descarga cuando lo solicitás.';
  status.append(message);
  if(prior)prior.replaceWith(status);else card.after(status)
}
function renderSharedStationModules(rows=boatStations){
  if(!remoteModuleCards)return;
  const stationIds=new Set(rows.map(row=>row.stationId));
  for(const [stationId] of remoteStationGroups)if(!stationIds.has(stationId)){
    remoteStationGroups.delete(stationId);remoteModuleCatalogs.delete(stationId);
    for(const [key,item] of remoteModuleItems)if(item.dataset.stationId===stationId){item.remove();remoteModuleItems.delete(key)}
    for(const key of remoteAppliedHistory)if(key.startsWith(stationId+':'))remoteAppliedHistory.delete(key)
  }
  if(!rows.length){
    sharedHistoryObserver?.disconnect();sharedHistoryObserver=null;remoteModuleCatalogs.clear();remoteStationGroups.clear();remoteModuleItems.clear();remoteAppliedHistory.clear();
    const note=document.createElement('p');note.className='muted';note.textContent='No hay estaciones asociadas al Boat todavía.';remoteModuleCards.replaceChildren(note);return
  }
  const note=remoteModuleCards.querySelector(':scope > .muted');if(note)note.remove();
  let layoutChanged=false;
  for(const row of rows){
    const stationId=row.stationId,telemetry=records.get(stationId)?.telemetry||row.telemetry||{};
    let catalog=remoteModuleCatalogs.get(stationId);
    if(!catalog){catalog=createStationModuleCatalog({readOnly:true,requestRender:queueSharedModuleRender});remoteModuleCatalogs.set(stationId,catalog)}
    let group=remoteStationGroups.get(stationId);if(!group){group={signature:'',snapshotStamp:null};remoteStationGroups.set(stationId,group);layoutChanged=true}
    const snapshotStamp=Number(records.get(stationId)?.updatedAt)||Number(row.updatedAt)||0;if(group.snapshotStamp!==snapshotStamp){group.snapshotStamp=snapshotStamp;catalog.applySnapshot(telemetry)}
    const order=Array.isArray(telemetry.layout?.order)?telemetry.layout.order:catalog.ids,allowed=modulesForLayout(order,catalog.modules),signature=JSON.stringify(allowed.map(module=>module.id));
    if(group.signature!==signature){
      for(const [key,item] of remoteModuleItems)if(item.dataset.stationId===stationId){item.remove();remoteModuleItems.delete(key)}
      for(const module of allowed){
        const key=dashboardModuleKey(stationId,module.id),item=document.createElement('div');item.className='dashboard-module-item';item.dataset.moduleKey=key;item.dataset.stationId=stationId;item.dataset.moduleId=module.id;item.dataset.defaultSpan=String(dashboardDefaultSpan());
        const card=document.createElement('div');const layoutState=readDashboardLayout();card.innerHTML=renderModuleCard(module,{controls:true,collapsed:!!layoutState.collapsed[dashboardModuleKey(stationId,module.id)]});const moduleCard=card.firstElementChild;const moreControl=moduleCard.querySelector('.more');if(moreControl){moreControl.setAttribute('aria-label','Configuración de '+module.name);moreControl.title='Configuración de '+module.name;moreControl.setAttribute('aria-haspopup','menu');moreControl.setAttribute('aria-expanded','false')}const titleControl=moduleCard.querySelector('.title');if(titleControl){titleControl.setAttribute('role','button');titleControl.setAttribute('tabindex','0');titleControl.setAttribute('data-collapse-module','');titleControl.setAttribute('aria-expanded',String(!layoutState.collapsed[dashboardModuleKey(stationId,module.id)]));titleControl.setAttribute('aria-label',(layoutState.collapsed[dashboardModuleKey(stationId,module.id)]?'Expandir ':'Minimizar ')+module.name)}item.append(moduleCard);remoteModuleCards.append(item);remoteModuleItems.set(key,item);applyDashboardModuleSize(item)
      }
      group.signature=signature;layoutChanged=true
    }
  }
  if(layoutChanged){sharedHistoryObserver?.disconnect();sharedHistoryObserver=null}
  for(const row of rows){
    const stationId=row.stationId,record=records.get(stationId),telemetry=record?.telemetry||row.telemetry||{},status=stationDataStatus(record),catalog=remoteModuleCatalogs.get(stationId);if(!catalog)continue;
    for(const item of remoteModuleCards.querySelectorAll('.dashboard-module-item[data-station-id="'+CSS.escape(stationId)+'"]')){
      const id=item.dataset.moduleId,module=catalog.modules[id],key=moduleHistoryKey(stationId,id),deviceName=telemetry.stationName||row.name||'Estación',card=item.querySelector('.card');if(!module||!card)continue;
      card.dataset.stationId=stationId;card.dataset.stationName=deviceName;card.dataset.dashboardKey=dashboardModuleKey(stationId,id);card.removeAttribute('inert');for(const control of card.querySelectorAll('[inert]'))control.removeAttribute('inert');
      const dot=card.querySelector('.dot');if(dot){dot.classList.remove('status-green','status-yellow','status-red');dot.classList.add('status-'+status);dot.style.background=status==='green'?'#43d17c':status==='yellow'?'#ffd34d':'#ef5350';dot.setAttribute('aria-label','Estado de datos: '+status)}
      const title=card.querySelector('.title');if(title){title.textContent=deviceName+' : '+module.name;title.setAttribute('aria-label',(card.classList.contains('collapsed')?'Expandir ':'Minimizar ')+title.textContent)}
      const summary=card.querySelector('.summary');if(summary)summary.textContent=module.summary();
      const content=card.querySelector('.page-content'),html=id!=='gps'?module.page(0):null,contentChanged=!!content&&id!=='gps'&&card.dataset.renderedModulePage!==html;if(contentChanged){content.innerHTML=html;card.dataset.renderedModulePage=html}
      if(id!=='gps'&&(contentChanged||card.dataset.moduleMounted!=='1')||id==='gps'&&card.dataset.moduleMounted!=='1'){module.afterRender?.(card);remotePageLayout.mountCard(card);card.dataset.moduleMounted='1'}applyDashboardModuleSize(item);
      if(historyModuleIds.has(id)){
        const cached=moduleHistoryCache.get(key);if(cached&&!cached.error&&!remoteAppliedHistory.has(key)){remoteAppliedHistory.add(key);catalog.applyHistory(id,cached.points)}
        renderSharedHistoryStatus(card,id,key,cached,stationId)
      }else item.querySelector('.module-history-status')?.remove()
    }
  }
  applyDashboardModuleOrder();queueDashboardPacking()
  if(layoutChanged){const order=readDashboardLayout().order,available=new Set([...remoteModuleItems.keys()]);const next=order.filter(key=>available.has(key));for(const key of remoteModuleCards.querySelectorAll(':scope > .dashboard-module-item')){if(!next.includes(key.dataset.moduleKey))next.push(key.dataset.moduleKey)}const layout=readDashboardLayout();layout.order=next;try{localStorage.setItem(dashboardLayoutKey(),JSON.stringify(layout))}catch{}}
}
function renderTelemetry(rows){
  remoteDashboardMount();
  if(!rows.length){selectedStationName.textContent='';renderSharedStationModules(rows);return}
  const selectedRow=rows.find(row=>row.stationId===selected)||rows[0];
  selected=selectedRow.stationId;sessionStorage.setItem('bs.boat.activeStation',selected);
  selectedStationName.textContent=rows.length===1?(records.get(selected)?.telemetry?.stationName||selectedRow.name||'Estación'):(rows.length+' estaciones · vista conjunta');
  renderSharedStationModules(rows)
}
async function fetchBoatState(){
  if(!boatSession)return;
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/state',{headers:{Authorization:'Bearer '+boatSession.token},cache:'no-store',signal:controller.signal});
    if(response.status===401){disconnectBoat('La sesión venció. Volvé a conectarte.');return}
    if(!response.ok)throw new Error('Error del servidor ('+response.status+')');
    const data=await response.json(),nextStations=Array.isArray(data.stations)?data.stations.filter(row=>row&&typeof row.stationId==='string'):[],previousIds=new Set(boatStations.map(row=>row.stationId));if(stationRosterInitialized)for(const row of nextStations)if(!previousIds.has(row.stationId))announceLinkedStation(row);boatStations=nextStations;stationRosterInitialized=true;records.clear();
    for(const row of boatStations)records.set(row.stationId,{updatedAt:row.updatedAt,telemetry:row.telemetry||{},error:null});
  }finally{clearTimeout(timeout)}
}
async function cycle(){if(document.hidden||!boatSession)return;if(running){pending=true;return}clearTimeout(timer);nextDashboardUpdateAt=0;running=true;updateStationClocks();try{await fetchBoatState();render()}catch(error){sensorStatus.textContent=error.name==='AbortError'?'Sin respuesta':'No se pudo actualizar el Boat: '+error.message;sensorStatus.classList.remove('connected')}finally{running=false;if(!document.hidden&&boatSession){const delay=pending?0:dashboardRefreshMs;nextDashboardUpdateAt=Date.now()+delay;timer=setTimeout(cycle,delay)}else nextDashboardUpdateAt=0;pending=false;updateStationClocks()}}
async function submitBoatForm(event,action){
  event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type=submit]'),status=$('boatAuthStatus'),name=String(form.elements.name.value||'').trim(),password=String(form.elements.password.value||'');
  button.disabled=true;status.textContent=action==='create'?'Creando el Boat…':'Conectando…';
  try{
    const response=await fetch(backend+'/api/boat/accounts',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,name,password}),cache:'no-store'}),data=await response.json().catch(()=>({}));
    form.elements.password.value='';
    if(!response.ok)throw new Error(data.error||'No se pudo conectar.');
    boatSession={boatId:data.boatId,boatName:data.boatName,token:data.sessionToken,expiresAt:data.expiresAt};sessionStorage.setItem('bs.boat.session',JSON.stringify(boatSession));document.body.classList.add('boat-authenticated');status.textContent='';form.reset();await cycle();
  }catch(error){status.textContent=error.message||'No se pudo conectar.'}
  finally{button.disabled=false}
}
function disconnectBoat(message=''){clearTimeout(timer);clearTimeout(stationNoticeTimer);const notice=$('stationLinkedNotice');if(notice)notice.hidden=true;stationRosterInitialized=false;boatSession=null;boatStations=[];records.clear();sessionStorage.removeItem('bs.boat.session');sessionStorage.removeItem('bs.boat.activeStation');document.body.classList.remove('boat-authenticated');$('boatAuthStatus').textContent=message;render()}
$('createBoatForm').addEventListener('submit',event=>submitBoatForm(event,'create'));
$('connectBoatForm').addEventListener('submit',event=>submitBoatForm(event,'connect'));
$('boatLogout').addEventListener('click',async()=>{const session=boatSession;if(session){try{await fetch(backend+'/api/boat/'+encodeURIComponent(session.boatId)+'/logout',{method:'POST',headers:{Authorization:'Bearer '+session.token},cache:'no-store'})}catch{}}disconnectBoat()});
const boatInviteDialog=$('boatInviteDialog'),boatInviteCode=$('boatInviteCode');
const boatInviteTitle=$('boatInviteTitle');$('boatInviteOpen').addEventListener('click',()=>{if(boatInviteTitle)boatInviteTitle.textContent='Vincular dispositivo a '+(boatSession?.boatName||'Boat');boatInviteCode.value='';$('boatInviteStatus').textContent='';boatInviteDialog.showModal()});
$('boatInviteClose').addEventListener('click',()=>boatInviteDialog.close());
$('boatInviteForm').addEventListener('submit',async event=>{event.preventDefault();if(!boatSession)return;const button=$('boatInviteCreate'),status=$('boatInviteStatus'),role=$('boatInviteRole').value,qrHost=$('boatInviteQr');button.disabled=true;status.textContent='Generando invitación…';boatInviteCode.value='';qrHost.replaceChildren();qrHost.hidden=true;try{const response=await fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/invites',{method:'POST',headers:{Authorization:'Bearer '+boatSession.token,'content-type':'application/json'},body:JSON.stringify({role}),cache:'no-store'}),data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'No se pudo generar el código.');boatInviteCode.value=data.code;if(typeof qrcode!=='function')throw new Error('No está disponible el generador QR local. El código se puede copiar.');const qr=qrcode(0,'M');qr.addData(JSON.stringify({type:'boat-invite',code:data.code,role}),'Byte');qr.make();const image=document.createElement('img');image.alt='QR de invitación para '+(role==='station'?'Station':'Client');image.src=qr.createDataURL(6,8);qrHost.append(image);qrHost.hidden=false;status.textContent='Código de '+(role==='station'?'Station':'Client')+' válido hasta '+new Date(data.expiresAt).toLocaleTimeString()+'. Se usa una sola vez.'}catch(error){status.textContent=(error.message||'No se pudo generar el código.')+(boatInviteCode.value?' El código manual sigue disponible.':'')}finally{button.disabled=false}});
$('boatInviteCopy').addEventListener('click',async()=>{if(!boatInviteCode.value)return;try{await navigator.clipboard.writeText(boatInviteCode.value);$('boatInviteStatus').textContent='Código copiado. Compartilo solo con el dispositivo correcto.'}catch{$('boatInviteStatus').textContent='No se pudo copiar; seleccioná y copiá el código.';boatInviteCode.select()}});
document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(document.hidden){nextDashboardUpdateAt=0;updateStationClocks()}else cycle()});window.addEventListener('online',cycle);render();if(boatSession){document.body.classList.add('boat-authenticated');cycle()}else{document.body.classList.remove('boat-authenticated')}
if('serviceWorker'in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(()=>{});


