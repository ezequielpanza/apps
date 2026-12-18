import {number,position,fresh,vesselPosition,boatFootprint} from './dashboard-model.mjs';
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
const records=new Map();let selected=sessionStorage.getItem('bs.boat.activeStation')||'',timer=0,running=false,pending=false,map=null,layer=null,baseLayer=null,baseMode=localStorage.getItem('bs.dashboard.basemap')||'street',fitPending=true;
const boatTelemetry=$('boatTelemetry'),selectedStationName=$('selectedStationName');
const sensorResize=$('sensorResize');
const wakeButton=$('keepScreenOn'),wakeStatus=$('screenWakeStatus'),wakeKey='bs.dashboard.keepScreenOn';
let wakeEnabled=localStorage.getItem(wakeKey)==='true',wakeLock=null,wakeRequest=null,wakeGeneration=0;
function renderWakeStatus(message){wakeButton.setAttribute('aria-pressed',String(wakeEnabled));wakeStatus.textContent=message;wakeStatus.classList.toggle('connected',!!wakeLock)}
async function acquireWakeLock(){
  if(!wakeEnabled||document.hidden||wakeLock||wakeRequest)return;
  if(!navigator.wakeLock?.request){renderWakeStatus('No disponible en este dispositivo o navegador.');return}
  const generation=wakeGeneration;
  renderWakeStatus('Activando…');
  wakeRequest=navigator.wakeLock.request('screen');
  try{
    const lock=await wakeRequest;
    if(!wakeEnabled||document.hidden||generation!==wakeGeneration){await lock.release();return}
    wakeLock=lock;
    lock.addEventListener('release',()=>{if(wakeLock!==lock)return;wakeLock=null;if(wakeEnabled)renderWakeStatus(document.hidden?'En pausa hasta volver al Dashboard.':'El sistema liberó la pantalla. Desactivá y activá para reintentar.');else renderWakeStatus('Desactivado.');});
    renderWakeStatus('Pantalla encendida activa.');
  }catch(error){if(wakeEnabled&&generation===wakeGeneration)renderWakeStatus('No se pudo mantener la pantalla encendida. Desactivá y activá para reintentar.');}
  finally{wakeRequest=null;if(wakeEnabled&&!document.hidden&&generation!==wakeGeneration)acquireWakeLock()}
}
wakeButton.addEventListener('click',()=>{
  wakeEnabled=!wakeEnabled;wakeGeneration++;localStorage.setItem(wakeKey,String(wakeEnabled));
  if(wakeEnabled)acquireWakeLock();else{const lock=wakeLock;wakeLock=null;if(lock)lock.release().catch(()=>{});renderWakeStatus('Desactivado.')}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&wakeEnabled){wakeGeneration++;const lock=wakeLock;wakeLock=null;if(lock)lock.release().catch(()=>{});renderWakeStatus('En pausa hasta volver al Dashboard.')}else if(wakeEnabled)acquireWakeLock()});
renderWakeStatus(wakeEnabled?'Activando…':'Desactivado.');if(wakeEnabled)acquireWakeLock();
const maximizeSensorsOne=$('maximizeSensorsOne'),maximizeSensors=$('maximizeSensors'),maximizeSensorsThree=$('maximizeSensorsThree'),showMap=$('showMap'),sensorStatus=$('sensorStatus'),dashboardMain=document.querySelector('main');let sensorColumns=2,statusObserver=null,bootstrapObserver=null;
const toggleFleet=$('toggleFleet');let sidebarClosed=localStorage.getItem('bs.dashboard.sidebarClosed')==='true';function setSidebarClosed(value){sidebarClosed=!!value;dashboardMain.classList.toggle('sidebar-closed',sidebarClosed);toggleFleet.setAttribute('aria-expanded',String(!sidebarClosed));toggleFleet.setAttribute('aria-label',sidebarClosed?'Abrir barra de Mi flota':'Cerrar barra de Mi flota');localStorage.setItem('bs.dashboard.sidebarClosed',String(sidebarClosed));requestAnimationFrame(()=>map?.invalidateSize({pan:false}))}toggleFleet.addEventListener('click',()=>setSidebarClosed(!sidebarClosed));setSidebarClosed(sidebarClosed);
function applySensorLayout(){boatTelemetry.classList.toggle('boat-telemetry-maximized',sensorColumns>0);boatTelemetry.classList.toggle('boat-telemetry-one',sensorColumns===1);boatTelemetry.classList.toggle('boat-telemetry-three',sensorColumns===3)}
function setSensorColumns(columns){sensorColumns=columns;dashboardMain.classList.toggle('sensors-maximized',columns>0);maximizeSensorsOne.setAttribute('aria-pressed',String(columns===1));maximizeSensors.setAttribute('aria-pressed',String(columns===2));maximizeSensorsThree.setAttribute('aria-pressed',String(columns===3));showMap.hidden=columns===0;applySensorLayout();requestAnimationFrame(()=>map?.invalidateSize({pan:false}))}
maximizeSensorsOne.addEventListener('click',()=>setSensorColumns(1));maximizeSensors.addEventListener('click',()=>setSensorColumns(2));maximizeSensorsThree.addEventListener('click',()=>setSensorColumns(3));setSensorColumns(2);showMap.addEventListener('click',()=>setSensorColumns(0));
function applySensorWidth(value){const tabletLandscape=window.matchMedia('(min-width: 768px) and (max-width: 1100px) and (orientation: landscape)').matches,available=Math.max(220,window.innerWidth-(tabletLandscape?190:250)-(tabletLandscape?220:260)-8),width=Math.max(220,Math.min(560,available,Number(value)||300));document.documentElement.style.setProperty('--sensor-width',width+'px');localStorage.setItem('bs.dashboard.sensorWidth',String(width));sensorResize.setAttribute('aria-valuenow',String(width));requestAnimationFrame(()=>map?.invalidateSize({pan:false}))}
applySensorWidth(localStorage.getItem('bs.dashboard.sensorWidth')||300);
let resizePointer=null;
sensorResize.addEventListener('pointerdown',event=>{if(getComputedStyle(sensorResize).display==='none')return;resizePointer=event.pointerId;sensorResize.setPointerCapture(event.pointerId);sensorResize.classList.add('dragging');event.preventDefault()});
sensorResize.addEventListener('pointermove',event=>{if(resizePointer===event.pointerId)applySensorWidth(window.innerWidth-event.clientX)});
function stopResize(event){if(resizePointer===event.pointerId){resizePointer=null;sensorResize.classList.remove('dragging')}}
sensorResize.addEventListener('pointerup',stopResize);sensorResize.addEventListener('pointercancel',stopResize);
sensorResize.addEventListener('keydown',event=>{if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();const current=Number(localStorage.getItem('bs.dashboard.sensorWidth'))||300;applySensorWidth(current+(event.key==='ArrowLeft'?20:-20))}});
window.addEventListener('resize',()=>{if(getComputedStyle(sensorResize).display!=='none')applySensorWidth(localStorage.getItem('bs.dashboard.sensorWidth')||300)});
if(window.L){map=L.map('map').setView([20,-69],5);const baseLayers={street:L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}),satellite:L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution:'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community'})};function setBasemap(mode){baseMode=mode==='satellite'?'satellite':'street';if(baseLayer)map.removeLayer(baseLayer);baseLayer=baseLayers[baseMode].addTo(map);$('basemapStreet').setAttribute('aria-pressed',String(baseMode==='street'));$('basemapSatellite').setAttribute('aria-pressed',String(baseMode==='satellite'));localStorage.setItem('bs.dashboard.basemap',baseMode)}setBasemap(baseMode);$('basemapStreet').onclick=()=>setBasemap('street');$('basemapSatellite').onclick=()=>setBasemap('satellite');layer=L.layerGroup().addTo(map);const resizeMap=()=>requestAnimationFrame(()=>map?.invalidateSize({pan:false}));if(window.ResizeObserver){const mapResizeObserver=new ResizeObserver(resizeMap);mapResizeObserver.observe(document.querySelector('.map-panel'))}window.addEventListener('resize',resizeMap);window.addEventListener('orientationchange',resizeMap);resizeMap()}else{$('map').textContent='No se pudo cargar el mapa. Los sensores siguen disponibles.'}
function choose(id){selected=id;sessionStorage.setItem('bs.boat.activeStation',id);render()}
function render(){
  const previous=selected,rows=stations();
  if(!rows.some(row=>row.stationId===selected))selected=rows[0]?.stationId||'';
  if(previous!==selected&&selected)sessionStorage.setItem('bs.boat.activeStation',selected);
  $('currentBoatName').textContent=boatSession?.boatName||'Boat';$('boatProfileName').textContent=boatSession?.boatName||'Boat';$('currentBoatStatus').textContent=boatSession?'CONECTADO AL BOAT':'MI BOAT';
  $('fleetCount').textContent=rows.length;$('boatList').replaceChildren();let live=0;
  for(const row of rows){const record=records.get(row.stationId),online=fresh(record);if(online)live++;const button=document.createElement('button');button.className='boat'+(row.stationId===selected?' active':'');button.setAttribute('aria-pressed',String(row.stationId===selected));const title=document.createElement('strong'),status=document.createElement('span');title.textContent=record?.telemetry?.stationName||row.name||'Barco';status.textContent=online?'● Datos recientes':record?.error||'Esperando datos';button.append(title,status);button.onclick=()=>choose(row.stationId);$('boatList').append(button)}
  if(!rows.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='Esperando datos actuales de las estaciones asociadas a este Boat.';$('boatList').append(empty)}
  $('connection').textContent=live+' / '+rows.length+' con datos recientes';
  sensorStatus.textContent=live?'Datos actuales recibidos':'Esperando datos actuales…';sensorStatus.classList.toggle('connected',live>0);renderTelemetry(rows.find(row=>row.stationId===selected));
  renderMap(rows);
}
const hasNumber=value=>(typeof value==='number'&&Number.isFinite(value))||(typeof value==='string'&&value.trim()!==''&&Number.isFinite(Number(value)));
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
const historyModuleIds=new Set(['batteryHistory','seastateHistory']);
function moduleHistoryKey(stationId,id){return stationId+':'+id}
function createSharedModule(id,stationId,title,render){
  const key=moduleHistoryKey(stationId,id),details=document.createElement('details');details.className='boat-module';details.open=moduleOpenState.has(key)?moduleOpenState.get(key):!historyModuleIds.has(id);
  const heading=document.createElement('summary');heading.textContent=title;
  const content=document.createElement('div');content.className='boat-module-content';
  details.append(heading,content);details.addEventListener('toggle',()=>{moduleOpenState.set(key,details.open);if(details.open&&historyModuleIds.has(id))loadModuleHistory(stationId,id)});
  render(content);boatTelemetry.append(details)
}
function historyNote(content,message){const note=document.createElement('p');note.className='boat-module-empty';note.textContent=message;content.append(note)}
function loadModuleHistory(stationId,id){
  const key=moduleHistoryKey(stationId,id),cached=moduleHistoryCache.get(key);if(moduleHistoryLoading.has(key)||(cached&&!cached.error)||!boatSession)return;moduleHistoryCache.delete(key);
  moduleHistoryLoading.add(key);
  const since=Date.now()-24*60*60*1000,until=Date.now(),params=new URLSearchParams({module:id,stationId,since:String(since),until:String(until),limit:'500'});
  fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/module-history?'+params,{headers:{Authorization:'Bearer '+boatSession.token},cache:'no-store'})
    .then(async response=>{const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'No se pudo cargar el historial.');return data})
    .then(data=>moduleHistoryCache.set(key,{points:Array.isArray(data.points)?data.points:[],count:Number(data.count)||0,since,until}))
    .catch(error=>moduleHistoryCache.set(key,{error:error.message||'No se pudo cargar el historial.',points:[]}))
    .finally(()=>{moduleHistoryLoading.delete(key);render()})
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

function renderTelemetry(row){
  boatTelemetry.replaceChildren();
  if(!row){selectedStationName.textContent='';const note=document.createElement('p');note.className='muted';note.textContent='No hay estaciones asociadas al Boat todavía.';boatTelemetry.append(note);return}
  const record=records.get(row.stationId),t=record?.telemetry||{},point=position(t.gps),gps=t.gps||{},batteries=Array.isArray(t.batteryState?.batteries)?t.batteryState.batteries:[],solar=t.solar||{},phone=t.phone||{},boat=t.boatStatus||{},sensors=boat.sensors||{},batteryState=t.batteryState||{};
  selectedStationName.textContent=t.stationName||row.name||'Estación';
  const ids=Array.isArray(t.layout?.order)?t.layout.order:Object.keys(sharedModuleNames);
  for(const id of ids){
    const title=sharedModuleNames[id];if(!title)continue;
    createSharedModule(id,row.stationId,title,content=>{
      if(id==='gps'){
        const anchor=t.gpsState?.anchor||{},gpsTime=Number(gps.time||gps.timestamp||0);
        addModuleMetrics(content,[
          ['Estado',fresh(record)?'En vivo':'Sin muestra reciente'],
          ['Última posición',point?point.lat.toFixed(6)+', '+point.lon.toFixed(6):null],
          ['Velocidad',hasNumber(gps.speedKts)?metricValue(Number(gps.speedKts),'kn',1):null],
          ['Precisión',hasNumber(gps.accuracy)?metricValue(Number(gps.accuracy),'m',0):null],
          ['Altitud',hasNumber(gps.altitude)?metricValue(Number(gps.altitude),'m',0):null],
          ['Hora GPS',gpsTime?new Date(gpsTime).toLocaleString():null],
          ['Fondeo',anchor.enabled?'Alarma activa':'Desactivada'],
          ['Radio de fondeo',anchor.enabled?metricValue(Number(anchor.radius),anchor.radiusUnit||'m',0):null]
        ])
      }else if(id==='batteries'){
        const summary=document.createElement('p');summary.className='boat-module-subtitle';summary.textContent=(batteryState.bankName||'Banco de baterías')+' · '+batteries.length+' batería(s)';content.append(summary);
        if(!batteries.length){const note=document.createElement('p');note.className='boat-module-empty';note.textContent='Sin lecturas actuales de baterías.';content.append(note)}
        for(const battery of batteries){
          const panel=document.createElement('section');panel.className='boat-battery-panel';const heading=document.createElement('h3');heading.textContent=battery.name||'Batería';panel.append(heading);
          addModuleMetrics(panel,[
            ['Voltaje',hasNumber(battery.voltage)?metricValue(Number(battery.voltage),'V',2):null],
            ['Corriente',hasNumber(battery.current)?metricValue(Number(battery.current),'A',1):null],
            ['Carga',hasNumber(battery.soc)?metricValue(Number(battery.soc),'%',0):null],
            ['Capacidad restante',hasNumber(battery.remainingAh)?metricValue(Number(battery.remainingAh),'Ah',1):null],
            ['Capacidad',hasNumber(battery.capacityAh||battery.totalAh)?metricValue(Number(battery.capacityAh||battery.totalAh),'Ah',0):null],
            ['Salud',hasNumber(battery.soh)?metricValue(Number(battery.soh),'%',0):null],
            ['Temperatura',hasNumber(battery.temperature)?metricValue(Number(battery.temperature),'°C',1):null],
            ['Potencia',hasNumber(battery.power)?metricValue(Number(battery.power),'W',0):null],
            ['Ciclos',hasNumber(battery.cycles)?metricValue(Number(battery.cycles),'',0):null],
            ['Conexión',battery.connected===false?'Desconectada':'Conectada']
          ]);content.append(panel)
        }
      }else if(id==='solar'){
        const chargeStates={0:'Apagado',2:'Falla',3:'Carga inicial',4:'Absorción',5:'Flotación',6:'Almacenamiento',7:'Ecualización',11:'Otro',245:'Iniciando'};
        addModuleMetrics(content,[
          ['Estado',solar.time?chargeStates[solar.chargeState]||solar.status||'Disponible':solar.status||'Sin lectura'],
          ['Potencia',hasNumber(solar.power)?metricValue(Number(solar.power),'W',0):null],
          ['Corriente',hasNumber(solar.current)?metricValue(Number(solar.current),'A',1):null],
          ['Voltaje de salida',hasNumber(solar.voltage)?metricValue(Number(solar.voltage),'V',2):null],
          ['Producción de hoy',hasNumber(solar.yieldWh)?metricValue(Number(solar.yieldWh)/1000,'kWh',2):null],
          ['Última lectura',solar.time?new Date(Number(solar.time)).toLocaleString():null]
        ])
      }else if(id==='batteryHistory'||id==='seastateHistory'){
        renderModuleHistory(content,row.stationId,id)
      }else if(id==='socCalculation'){
        const config=batteryState.bankChargeCalculation||{};
        addModuleMetrics(content,[
          ['Método',config.mode||null],
          ['Celdas',hasNumber(config.cells)?String(config.cells):null],
          ['Factor VE',hasNumber(config.veFactor)?metricValue(Number(config.veFactor),'',3):null],
          ['Baterías con SOC',String(batteries.filter(b=>hasNumber(b.soc)).length)],
          ['Ancla SOC',batteryState.soccAnchor?'Configurada':'Sin configurar']
        ])
      }else if(id==='batteryStats'){
        const stats=batteryState.statsSummary||{};
        const aggregate=(key,kind='sum')=>{const values=batteries.map(b=>b[key]).filter(hasNumber).map(Number);if(!values.length)return null;return kind==='avg'?values.reduce((a,b)=>a+b,0)/values.length:values.reduce((a,b)=>a+b,0)};
        addModuleMetrics(content,[
          ['Voltaje promedio',hasNumber(stats.voltage)?metricValue(Number(stats.voltage),'V',2):Number.isFinite(aggregate('voltage','avg'))?metricValue(aggregate('voltage','avg'),'V',2):null],
          ['Corriente total',hasNumber(stats.current)?metricValue(Number(stats.current),'A',1):aggregate('current')!==null?metricValue(aggregate('current'),'A',1):null],
          ['SOC del banco',hasNumber(stats.soc)?metricValue(Number(stats.soc),'%',0):batteries.length&&batteries.every(b=>hasNumber(b.soc))?metricValue(batteries.reduce((sum,b)=>sum+Number(b.soc),0)/batteries.length,'%',0):null],
          ['Capacidad restante',aggregate('remainingAh')!==null?metricValue(aggregate('remainingAh'),'Ah',1):null],
          ['Potencia total',aggregate('power')!==null?metricValue(aggregate('power'),'W',0):null],
          ['Baterías incluidas',String(batteries.length)]
        ])
      }else if(id==='phone'){
        addModuleMetrics(content,[
          ['Batería',hasNumber(phone.battery??phone.level)?metricValue(Number(phone.battery??phone.level),'%',0):null],
          ['Cargando',typeof phone.charging==='boolean'?metricValue(phone.charging):null],
          ['Temperatura',hasNumber(phone.batteryTemp??phone.temperatureC)?metricValue(Number(phone.batteryTemp??phone.temperatureC),'°C',1):null],
          ['Red',phone.network||null],
          ['Voltaje',hasNumber(phone.voltageV)?metricValue(Number(phone.voltageV),'V',2):null],
          ['Dispositivo',[phone.manufacturer,phone.deviceModel||phone.model].filter(Boolean).join(' ')||null],
          ['Android',phone.android||null]
        ])
      }else if(id==='seastate'){
        const attitude=t.attitude||{};
        addModuleMetrics(content,[
          ['Estado',fresh(record)?'En vivo':'Sin muestra reciente'],
          ['Rumbo',hasNumber(t.compass)?metricValue(Number(t.compass),'°',0):hasNumber(sensors.heading)?metricValue(Number(sensors.heading),'°',0):null],
          ['Escora',hasNumber(attitude.roll??sensors.roll)?metricValue(Number(attitude.roll??sensors.roll),'°',1):null],
          ['Cabeceo',hasNumber(attitude.pitch??sensors.pitch)?metricValue(Number(attitude.pitch??sensors.pitch),'°',1):null],
          ['Movimiento',hasNumber(t.motion??sensors.motion)?metricValue(Number(t.motion??sensors.motion),'',2):null],
          ['Promedio móvil',hasNumber(sensors.average)?metricValue(Number(sensors.average),'m',2):null],
          ['Pico',hasNumber(sensors.peak)?metricValue(Number(sensors.peak),'m',2):null],
          ['Altura de ola',hasNumber(sensors.wave)?metricValue(Number(sensors.wave),'m',2):null]
        ])
      }
    })
  }
}
function getVesselConfig(id){const row=stations().find(s=>s.stationId===id),telemetry=records.get(id)?.telemetry,remote=telemetry?.gpsState?.vessel,name=telemetry?.stationName||row?.name||'';if(remote&&typeof remote==='object')return{type:remote.type==='cat'?'cat':'mono',length:number(remote.length),beam:number(remote.beam),phoneForward:number(remote.phoneForward)||0,phoneStarboard:number(remote.phoneStarboard)||0,magneticCorrection:number(remote.magneticCorrection)||0};return /\bchez\b/i.test(name)?{type:'mono',length:12.5,beam:4.2,phoneForward:0,phoneStarboard:0,magneticCorrection:0}:{type:'mono'} }
function hullSvg(config,color){const cat=config.type==='cat',ratio=number(config.length)>0&&number(config.beam)>0?number(config.beam)/number(config.length):.36,beam=Math.max(14,Math.min(30,ratio*52)),left=(52-beam)/2,right=52-left;const shape=cat?'<path d="'+(26-beam*.42)+' 10 L'+(26-beam*.42)+' 44 L'+(26-beam*.42-5)+' 40 Z"/><path d="'+(26+beam*.42)+' 10 L'+(26+beam*.42)+' 44 L'+(26+beam*.42+5)+' 40 Z"/><path d="M'+(26-beam*.42-3)+' 17 H'+(26+beam*.42+3)+' M'+(26-beam*.42-3)+' 30 H'+(26+beam*.42+3)+'" fill="none" stroke="white" stroke-width="2"/>':'<path d="M26 3 Q'+right+' 10 '+right+' 18 L'+right+' 35 Q26 51 '+left+' 35 L'+left+' 18 Q'+left+' 10 26 3 Z"/>';return '<svg viewBox="0 0 52 54" aria-hidden="true"><g fill="'+color+'" stroke="white" stroke-width="1.8" stroke-linejoin="round">'+shape+'</g><path d="M26 9v15m-3-3 3 3 3-3" fill="none" stroke="#052335" stroke-width="1.5"/></svg>'}
function boatMagneticHeading(telemetry){const raw=number(telemetry?.boatStatus?.sensors?.heading);if(raw===null)return number(telemetry?.compass);const offset=number(telemetry?.boatStatus?.base?.headingOffset)||0,fine=number(telemetry?.boatStatus?.fine?.heading)||0;return ((raw+offset+fine)%360+360)%360}
function renderMap(rows){
  if(!map)return;
  layer.clearLayers();
  const points=[];
  let boatCount=0;
  for(const row of rows){
    const record=records.get(row.stationId),t=record?.telemetry,config=getVesselConfig(row.stationId),gpsPosition=position(t?.gps),online=fresh(record);
    if(gpsPosition){
      boatCount++;
      const vessel=vesselPosition(t.gps,boatMagneticHeading(t),config),center=vessel||gpsPosition,color=row.stationId===selected?'#35d6ba':'#62a4c5',outline=boatFootprint(center,vessel?.heading,config);
      for(const hull of outline){
        const shape=L.polygon(hull,{color,weight:1.5,opacity:online?.95:.55,fillColor:color,fillOpacity:online?.26:.12,lineJoin:'round'});
        shape.on('click',()=>choose(row.stationId)).addTo(layer)
      }
      if(!outline.length)L.circleMarker([center.lat,center.lon],{radius:4,color,fillOpacity:.8}).on('click',()=>choose(row.stationId)).addTo(layer);
      else L.circleMarker([center.lat,center.lon],{radius:3,color:'#f2fffc',weight:1,fillColor:color,fillOpacity:1}).on('click',()=>choose(row.stationId)).addTo(layer);
      points.push([center.lat,center.lon]);
      if($('routes').checked){
        const route=Array.isArray(t?.gpsState?.route)?t.gpsState.route.map(position).filter(Boolean).map(p=>[p.lat,p.lon]):[];
        if(route.length>1)L.polyline(route,{color:row.stationId===selected?'#339f9c':'#657e99',weight:3,opacity:.8}).addTo(layer)
      }
    }
  }
  $('mapNotice').hidden=points.length>0;
  $('mapNotice').textContent=rows.length?'Sin posiciones GPS recibidas.':'Todavía no hay Stations asociadas a este Boat.';
  if(fitPending&&points.length){map.fitBounds(L.latLngBounds(points),{padding:[70,80],maxZoom:boatCount===1&&points.length===1?19:16});fitPending=false}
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
async function cycle(){if(document.hidden||!boatSession)return;if(running){pending=true;return}clearTimeout(timer);running=true;$('refresh').disabled=true;try{await fetchBoatState();render();if(map)requestAnimationFrame(()=>map.invalidateSize({pan:false}))}catch(error){sensorStatus.textContent=error.name==='AbortError'?'Sin respuesta':'No se pudo actualizar el Boat: '+error.message;sensorStatus.classList.remove('connected')}finally{running=false;$('refresh').disabled=false;if(!document.hidden&&boatSession)timer=setTimeout(cycle,pending?0:5000);pending=false}}
$('fit').onclick=()=>{fitPending=true;render()};$('routes').onchange=render;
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
document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)cycle()});window.addEventListener('online',cycle);render();if(boatSession){document.body.classList.add('boat-authenticated');requestAnimationFrame(()=>map?.invalidateSize({pan:false}));cycle()}else{document.body.classList.remove('boat-authenticated')}
if('serviceWorker'in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(()=>{});


