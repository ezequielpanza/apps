import {vesselPosition,boatFootprint} from '../dashboard-model.mjs';
import {detectAnchoredPoint} from '../anchor-detection.mjs';
import {LOCATION_RETENTION_HOURS,LOCATION_FREQUENCY_SECONDS,normalizeLocationFrequency,normalizeVesselConfig,normalizeAnchorSettings,evaluateAnchorBoundary,anchorRadiusToMeters,anchorRadiusValue} from '../gps-location-model.mjs';
export function createGpsModule(requestRender){
  const isRemoteClient=window.BoatStationRuntime?.isClient?.()===true;
  const savedUnits=(()=>{try{return localStorage.getItem('bs.gps.units')||'nautical'}catch{return'nautical'}})();
  const savedCoordFormat=(()=>{try{return localStorage.getItem('bs.gps.coordFormat')||'dd'}catch{return'dd'}})();
  const readSetting=(key,fallback)=>{try{const value=localStorage.getItem(key);return value===null?fallback:value}catch{return fallback}};
  const savedBowEnabled=readSetting('bs.gps.bowLineEnabled','true')==='true';
  const savedBowDistance=Number(readSetting('bs.gps.bowLineNm','10'));
  const savedAlwaysRecord=readSetting('bs.gps.alwaysRecord','false')==='true';
  const retentionSetting=readSetting('bs.gps.retention',null);
  const legacyHistoryHours=[1,3,6,12,24].includes(Number(readSetting('bs.gps.historyHours','6')))?Number(readSetting('bs.gps.historyHours','6')):6;
  const savedHistoryHours=retentionSetting!==null?(LOCATION_RETENTION_HOURS.includes(Number(retentionSetting))?Number(retentionSetting):0):(savedAlwaysRecord?legacyHistoryHours:0);
  const savedVessel=(()=>{try{return normalizeVesselConfig(JSON.parse(localStorage.getItem('bs.gps.vessel')||'{}'))}catch{return normalizeVesselConfig()}})();
  const savedAnchor=(()=>{try{return normalizeAnchorSettings(JSON.parse(localStorage.getItem('bs.gps.anchor')||'{}'))}catch{return normalizeAnchorSettings()}})();
  const savedMapType=(()=>{try{const value=localStorage.getItem('bs.gps.mapType');return ['street','satellite','nautical'].includes(value)?value:'satellite'}catch{return'satellite'}})();
  const savedCenterMode=(()=>{const value=readSetting('bs.gps.centerMode','boat');return ['boat','anchor','off'].includes(value)?value:'boat'})();
  const savedFrequency=normalizeLocationFrequency(readSetting('bs.gps.frequencySeconds','60'));
  const savedHistoryColor=/^#[0-9a-f]{6}$/i.test(readSetting('bs.gps.historyColor','#ff3b30'))?readSetting('bs.gps.historyColor','#ff3b30'):'#ff3b30';
  const savedBoatColor=/^#[0-9a-f]{6}$/i.test(readSetting('bs.gps.boatColor','#ff3b30'))?readSetting('bs.gps.boatColor','#ff3b30'):'#ff3b30';
  const GPS_MAX_ZOOM=22,MAX_ROUTE_POINTS=12000,REMOTE_ROUTE_POINTS=MAX_ROUTE_POINTS,REMOTE_HISTORY_POINTS=3000,REMOTE_HISTORY_SYNC_MS=30000;
  const state={fix:null,recording:false,route:[],routeId:'',routeStartedAt:0,routeStoppedAt:0,importName:'',root:null,remoteAuthoritative:isRemoteClient,centerMode:savedCenterMode,units:['nautical','metric','imperial'].includes(savedUnits)?savedUnits:'nautical',coordFormat:['dd','dm','dms'].includes(savedCoordFormat)?savedCoordFormat:'dd',alwaysRecord:!isRemoteClient&&savedHistoryHours>0,historyHours:isRemoteClient?0:savedHistoryHours,frequencySeconds:isRemoteClient?60:savedFrequency,historyRoute:[],remoteRoutePointCount:null,remoteHistoryPointCount:null,historyColor:isRemoteClient?'#ff3b30':savedHistoryColor,boatColor:isRemoteClient?'#ff3b30':savedBoatColor,anchor:isRemoteClient?normalizeAnchorSettings({}):savedAnchor,anchorSelection:false,anchorTripped:false,anchorAlarmReady:true,anchorCommandResult:null,anchorControlPending:false,anchorControlMessage:'',anchorDetection:{enabled:false,status:'idle',message:'',samples:[],result:null},vessel:isRemoteClient?normalizeVesselConfig():savedVessel,mapType:savedMapType,bowLineEnabled:savedBowEnabled,bowLineNm:Number.isFinite(savedBowDistance)&&savedBowDistance>0&&savedBowDistance<=1000?savedBowDistance:10};
  const esc=s=>String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
  const frequencyDefs=[[30,'30 segundos'],[60,'1 minuto'],[150,'2 minutos 30 segundos'],[300,'5 minutos'],[600,'10 minutos']];
  const unitDefs={nautical:{label:'Náuticas',speed:'kn',accuracy:'m'},metric:{label:'Métricas',speed:'km/h',accuracy:'m'},imperial:{label:'Imperiales',speed:'mph',accuracy:'ft'}};
  const coordDefs={dd:{label:'Grados decimales'},dm:{label:'Grados y minutos'},dms:{label:'Grados, minutos y segundos'}};
  let gpsMapViewCenter=(()=>{try{const value=JSON.parse(localStorage.getItem('bs.gps.mapCenter')||'null');return value&&Number.isFinite(Number(value.lat))&&Number.isFinite(Number(value.lon))?{lat:Number(value.lat),lon:Number(value.lon)}:null}catch{return null}})();
  let lastRemoteHistoryExportAt=0,gpsMap=null,gpsMapElement=null,gpsRouteLayer=null,gpsHistoryLayer=null,gpsPositionLayer=null,gpsBowLine=null,gpsBoatLayers=[],gpsAnchorCircle=null,gpsAnchorMarker=null,gpsAnchorLine=null,gpsAnchorLabel=null,gpsAnchorRadiusMarker=null,gpsAnchorRadiusLabel=null,gpsAnchorDragging=false,gpsAnchorRadiusDragging=false,gpsOsmLayer=null,gpsSatelliteLayer=null,gpsSeamarkLayer=null,gpsMapResizeObserver=null,gpsMapZoom=(()=>{try{const value=Number(localStorage.getItem('bs.gps.mapZoom'));return Number.isFinite(value)&&value>=1&&value<=GPS_MAX_ZOOM?value:null}catch{return null}})();
  function unitDef(){return unitDefs[state.units]||unitDefs.nautical}
  function anchorRadiusBounds(){return state.anchor.radiusUnit==='ft'?{min:17,max:16404,step:1}:{min:5,max:5000,step:5}}
  function adjustAnchorRadius(direction){const bounds=anchorRadiusBounds(),current=anchorRadiusValue(state.anchor.radius,state.anchor.radiusUnit);if(!Number.isFinite(current))return false;const next=Math.max(bounds.min,Math.min(bounds.max,current+direction*bounds.step));if(next===current)return true;const ready=setAnchorRadius(next);if(!ready&&!state.anchorControlMessage){state.anchorControlMessage='No se pudo actualizar el radio del ancla.';requestRender('gps')}return ready}
  function speedValue(f){const kts=Number(f?.speedKts);if(!Number.isFinite(kts))return'—';if(state.units==='metric')return(kts*1.852).toFixed(1);if(state.units==='imperial')return(kts*1.150779).toFixed(1);return kts.toFixed(1)}
  function coordValue(value,isLat){const n=Number(value);if(!Number.isFinite(n))return'—';const hemi=isLat?(n<0?'S':'N'):(n<0?'W':'E'),a=Math.abs(n);if(state.coordFormat==='dm'){const d=Math.floor(a),m=(a-d)*60;return`${d}° ${m.toFixed(3)}′ ${hemi}`}if(state.coordFormat==='dms'){const d=Math.floor(a),mins=(a-d)*60,m=Math.floor(mins),s=(mins-m)*60;return`${d}° ${m}′ ${s.toFixed(1)}″ ${hemi}`}return`${a.toFixed(6)}° ${hemi}`}
  function summary(){if(!state.fix)return'Sin señal';return`${coordValue(state.fix.lat,true)}, ${coordValue(state.fix.lon,false)}`}
  function primaryAction(){if(state.recording)return{action:'stop',icon:'■',label:'Detener ruta'};if(state.route.length)return{action:'resume',icon:'▶',label:'Reanudar ruta'};return{action:'new',icon:'●',label:'Iniciar nueva ruta'}}
  function displayedRoutePointCount(){return state.remoteAuthoritative&&Number.isFinite(state.remoteRoutePointCount)?state.remoteRoutePointCount:state.route.length}
  function displayedHistoryPointCount(){return state.remoteAuthoritative&&Number.isFinite(state.remoteHistoryPointCount)?state.remoteHistoryPointCount:state.historyRoute.length}
  function getFrequencyOptions(){return frequencyDefs.map(([seconds,label])=>({seconds,label}))}
  function statusText(){const parts=[],routeCount=displayedRoutePointCount(),historyCount=displayedHistoryPointCount();if(state.remoteAuthoritative&&state.recording)parts.push(`Ruta compartida activa · ${routeCount} puntos${state.importName?` · ${esc(state.importName)}`:''}`);else if(routeCount)parts.push(`Ruta importada · ${routeCount} puntos${state.importName?` · ${esc(state.importName)}`:''}`);if(state.alwaysRecord)parts.push(`Grabación continua · últimas ${state.historyHours} h · ${historyCount} puntos`);else parts.push('Grabación desactivada');if(state.anchor.enabled)parts.push(`${state.anchorAlarmReady?'Alarma de fondeo activa':'Alarma de fondeo pendiente de permisos'} · radio ${anchorRadiusValue(state.anchor.radius,state.anchor.radiusUnit)} ${state.anchor.radiusUnit==='ft'?'ft':'m'}`);if(state.anchorDetection.enabled)parts.push('Detección automática de fondeo activa');else if(state.anchorDetection.status==='detected')parts.push('Fondeo detectado automáticamente');return parts.join(' · ')}
  function autoAnchorButtonLabel(){return state.anchorDetection.enabled?'Detener detección automática':state.anchorDetection.status==='detected'?'Fondeo detectado; tocar para buscar de nuevo':'Detectar fondeo automáticamente'}
  function page(index){const f=state.fix||{},u=unitDef(),anchorBounds=anchorRadiusBounds(),anchorRadius=anchorRadiusValue(state.anchor.radius,state.anchor.radiusUnit);return `<div class='gps-map-shell'><div class='gps-map' data-gps-map></div><div class='gps-anchor-select-banner' ${state.anchorSelection?'':'hidden'}>Toca el mapa o arrastra el marcador para mover el centro</div><div class='gps-map-data' aria-label='Datos de ubicación'><div class='gps-map-coordinates'><div class='gps-map-coordinate' aria-label='Latitud'><strong data-gps-lat>${coordValue(f.lat,true)}</strong></div><span class='gps-coordinate-divider' aria-hidden='true'>·</span><div class='gps-map-coordinate' aria-label='Longitud'><strong data-gps-lon>${coordValue(f.lon,false)}</strong></div></div><div class='gps-map-metrics'><div class='gps-map-metric' aria-label='Velocidad'><svg class='gps-map-icon gps-map-speed-icon' viewBox='0 0 24 24' aria-hidden='true'><path d='M4 18a8 8 0 1 1 16 0' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round'/><path d='m12 13 4-4' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round'/><circle cx='12' cy='13' r='1.5' fill='currentColor'/></svg><span class='gps-map-sr-only'>Velocidad</span><strong data-gps-speed>${speedValue(f)} ${u.speed}</strong></div><div class='gps-map-metric' aria-label='Rumbo'><svg class='gps-map-icon gps-map-heading-icon' data-gps-heading-icon viewBox='0 0 24 24' aria-hidden='true'><path d='M12 2 7 21l5-4 5 4L12 2Z' fill='currentColor' stroke='currentColor' stroke-linejoin='round'/></svg><span class='gps-map-sr-only'>Rumbo</span><strong data-gps-bearing>${Number.isFinite(Number(f.bearing))?Math.round(Number(f.bearing)):'—'}°</strong></div></div></div><div class='gps-map-zoom'><button class='gps-map-button gps-map-center ${state.centerMode!=='off'?'active':''}' data-gps-action='center' aria-label='${centerModeLabel()}' title='${centerModeLabel()}' aria-pressed='${state.centerMode!=='off'?'true':'false'}'>◎</button></div><div class='gps-anchor-controls' role='group' aria-label='Controles de fondeo'><button class='gps-map-button gps-anchor-auto ${state.anchorDetection.enabled?'active':''} ${state.anchorDetection.status==='detected'?'detected':''}' data-gps-action='anchor-auto' aria-label='${autoAnchorButtonLabel()}' title='${autoAnchorButtonLabel()}' aria-pressed='${state.anchorDetection.enabled?'true':'false'}'><svg viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='12' r='7.5'/><path d='M12 2v3M22 12h-3M12 22v-3M2 12h3M12 12l4-4'/><circle cx='12' cy='12' r='1.5' fill='currentColor' stroke='none'/></svg></button><button class='gps-map-button gps-anchor-north' data-gps-action='anchor-north' aria-label='Mover punto de fondeo un pie al norte' title='Mover un pie al norte' ${!state.anchor.hasPoint||state.anchorControlPending?'disabled':''}>↑</button><button class='gps-map-button gps-anchor-radius-up' data-gps-action='anchor-radius-up' aria-label='Aumentar radio del ancla' title='Aumentar radio del ancla' ${state.anchorControlPending||anchorRadius>=anchorBounds.max?'disabled':''}>↑</button><button class='gps-map-button gps-anchor-west' data-gps-action='anchor-west' aria-label='Mover punto de fondeo un pie al oeste' title='Mover un pie al oeste' ${!state.anchor.hasPoint||state.anchorControlPending?'disabled':''}>←</button><button class='gps-map-button gps-anchor-toggle ${state.anchor.hasPoint?'active':''}' data-gps-action='anchor-toggle' aria-label='${state.anchor.hasPoint?'Quitar punto de fondeo':'Fijar punto de fondeo en mi posición'}' title='${state.anchor.hasPoint?'Quitar punto de fondeo':'Fijar punto de fondeo en mi posición'}' aria-pressed='${state.anchor.hasPoint?'true':'false'}' ${state.anchorControlPending?'disabled':''}><svg viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='4.5' r='2.5'/><path d='M12 7v14M8 10h8M4 15c.6 4 3.8 6 8 6s7.4-2 8-6M2.5 16 4 14l2 1M21.5 16 20 14l-2 1'/></svg></button><button class='gps-map-button gps-anchor-east' data-gps-action='anchor-east' aria-label='Mover punto de fondeo un pie al este' title='Mover un pie al este' ${!state.anchor.hasPoint||state.anchorControlPending?'disabled':''}>→</button><button class='gps-map-button gps-anchor-alarm ${state.anchor.alarmEnabled?'active':''}' data-gps-action='anchor-alarm' aria-label='${state.anchor.alarmEnabled?'Desactivar alarma de fondeo':'Activar alarma de fondeo'}' title='${state.anchor.alarmEnabled?'Desactivar alarma de fondeo':'Activar alarma de fondeo'}' aria-pressed='${state.anchor.alarmEnabled?'true':'false'}' ${state.anchorControlPending?'disabled':''}><svg viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'><path d='M18 9a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9'/><path d='M10 21h4'/></svg></button><button class='gps-map-button gps-anchor-south' data-gps-action='anchor-south' aria-label='Mover punto de fondeo un pie al sur' title='Mover un pie al sur' ${!state.anchor.hasPoint||state.anchorControlPending?'disabled':''}>↓</button><button class='gps-map-button gps-anchor-radius-down' data-gps-action='anchor-radius-down' aria-label='Reducir radio del ancla' title='Reducir radio del ancla' ${state.anchorControlPending||anchorRadius<=anchorBounds.min?'disabled':''}>↓</button></div><div class='gps-map-attribution'>${mapAttributionText()}</div></div><div class='gps-anchor-control-feedback' role='status' ${state.anchorControlMessage?'':'hidden'}>${esc(state.anchorControlMessage)}</div><div class='gps-status ${state.alwaysRecord?'gps-rec':''}' data-gps-status>${statusText()}</div>`;}
  function setText(selector,value){const el=state.root?.querySelector(selector);if(el&&el.textContent!==value)el.textContent=value}
  function mapVisible(){const root=state.root;if(!root)return false;const layout=window.BoatStationPageLayout;return layout?.currentPage?layout.currentPage(root)===0:!!root.querySelector('.page[data-page="0"] [data-gps-map]')}
  function refreshLive(){const root=state.root;if(!root)return;const f=state.fix||{},u=unitDef(),summaryEl=root.querySelector('.summary');if(summaryEl)summaryEl.textContent=summary();setText('[data-gps-lat]',coordValue(f.lat,true));setText('[data-gps-lon]',coordValue(f.lon,false));setText('[data-gps-speed]',`${speedValue(f)} ${u.speed}`);const hasBearing=f.bearing!==null&&f.bearing!==undefined&&f.bearing!==''&&Number.isFinite(Number(f.bearing));setText('[data-gps-bearing]',`${hasBearing?Math.round(Number(f.bearing)):'—'}°`);const headingIcon=root.querySelector('[data-gps-heading-icon]');if(headingIcon){headingIcon.style.transform=`rotate(${hasBearing?Number(f.bearing):0}deg)`;headingIcon.style.opacity=hasBearing?'1':'.45'}const status=root.querySelector('[data-gps-status]');if(status){status.textContent=statusText();status.classList.toggle('gps-rec',state.recording||state.alwaysRecord)}const clearButton=root.querySelector('[data-gps-action="clear"]');if(clearButton)clearButton.disabled=displayedRoutePointCount()===0&&displayedHistoryPointCount()===0;if(mapVisible())draw(root);syncAutoAnchorButton(root)}
  function setUnits(units){if(!unitDefs[units])return;state.units=units;try{localStorage.setItem('bs.gps.units',units)}catch{}requestRender('gps')}
  function getUnits(){return state.units}function getUnitOptions(){return Object.entries(unitDefs).map(([id,v])=>({id,label:v.label}))}
  function setCoordFormat(format){if(!coordDefs[format])return;state.coordFormat=format;try{localStorage.setItem('bs.gps.coordFormat',format)}catch{}requestRender('gps')}
  function getCoordFormat(){return state.coordFormat}function getCoordFormatOptions(){return Object.entries(coordDefs).map(([id,v])=>({id,label:v.label}))}
  function persist(key,value){try{localStorage.setItem(key,String(value))}catch{}}
  function setBowLineEnabled(enabled){state.bowLineEnabled=!!enabled;persist('bs.gps.bowLineEnabled',state.bowLineEnabled);if(state.root)draw(state.root)}
  function setBowLineNm(value){const n=Number(value);if(!Number.isFinite(n)||n<0.1||n>1000)return false;state.bowLineNm=n;persist('bs.gps.bowLineNm',n);if(state.root)draw(state.root);return true}
  function getHistorySettings(){return{enabled:state.alwaysRecord,retentionHours:state.historyHours,frequencySeconds:state.frequencySeconds,historyColor:state.historyColor,boatColor:state.boatColor}}
  function configureNativeHistory(){if(!window.NativeBridge?.setGpsHistorySettings)return true;try{return window.NativeBridge.setGpsHistorySettings(state.alwaysRecord,state.historyHours,state.frequencySeconds)!==false}catch{return false}}
  function persistAnchor(){try{localStorage.setItem('bs.gps.anchor',JSON.stringify(state.anchor))}catch{}}
  function configureNativeAnchor(){if(!window.NativeBridge?.setGpsAnchorSettings){const ready=!state.anchor.enabled||(typeof Notification!=='undefined'&&Notification.permission==='granted');state.anchorAlarmReady=ready;return ready}try{const ready=window.NativeBridge.setGpsAnchorSettings(state.anchor.enabled,state.anchor.hasPoint?state.anchor.lat:Number.NaN,state.anchor.hasPoint?state.anchor.lon:Number.NaN,state.anchor.radius)!==false;state.anchorAlarmReady=!state.anchor.enabled||ready;return ready}catch{state.anchorAlarmReady=!state.anchor.enabled;return!state.anchor.enabled}}
  function getAnchorSettings(){return{...state.anchor,radiusValue:anchorRadiusValue(state.anchor.radius,state.anchor.radiusUnit),selecting:state.anchorSelection}}
  function sendRemoteAnchorSettings(){window.BoatStationRemoteCommand?.send?.('gps.anchor.settings',{...state.anchor})}
  function applyAnchorSettings(value,{preserveOnAlarmFailure=false}={}) {
    const previous=state.anchor,next=normalizeAnchorSettings(value);
    if(next.enabled&&!next.hasPoint)return false;
    state.anchor=next;persistAnchor();
    try{window.NativeBridge?.setGpsAnchorRadiusUnit?.(next.radiusUnit)}catch{}
    if(next.enabled&&!window.NativeBridge?.setGpsAnchorSettings&&typeof Notification!=='undefined'&&Notification.permission==='default'){
      Notification.requestPermission().then(permission=>{
        if(permission==='granted'&&state.anchor.enabled){state.anchorAlarmReady=configureNativeAnchor();if(state.anchorAlarmReady)state.anchorControlMessage='';requestRender('gps')}
      }).catch(()=>{});
    }
    const ready=configureNativeAnchor();
    if(!ready){
      if(preserveOnAlarmFailure&&next.enabled&&next.hasPoint){
        state.anchorSelection=false;state.anchorTripped=false;
        state.anchorControlMessage='Punto guardado; revisá los permisos de ubicación y notificaciones para recibir avisos.';
        requestRender('gps');return false;
      }
      state.anchor=previous;persistAnchor();
      try{window.NativeBridge?.setGpsAnchorRadiusUnit?.(previous.radiusUnit)}catch{}
      configureNativeAnchor();requestRender('gps');return false;
    }
    state.anchorControlMessage='';state.anchorSelection=false;state.anchorTripped=false;
    requestRender('gps');return true;
  }
  function setAnchorEnabled(enabled){
    const next=normalizeAnchorSettings({...state.anchor,alarmEnabled:!!enabled});
    if(state.remoteAuthoritative){
      state.anchor=next;if(!next.enabled)state.anchorAlarmReady=true;
      sendRemoteAnchorSettings();requestRender('gps');return true;
    }
    return applyAnchorSettings(next,{preserveOnAlarmFailure:true});
  }
  function setAnchorRadius(radius){const value=anchorRadiusToMeters(radius,state.anchor.radiusUnit);if(!Number.isFinite(value)||value<5||value>5000)return false;const next=normalizeAnchorSettings({...state.anchor,radius:value});if(state.remoteAuthoritative){state.anchor=next;sendRemoteAnchorSettings();draw(state.root);return true}const ready=applyAnchorSettings(next,{preserveOnAlarmFailure:true});draw(state.root);return ready}
  function setAnchorRadiusUnit(unit){if(!['m','ft'].includes(unit))return false;const next={...state.anchor,radiusUnit:unit};if(state.remoteAuthoritative){state.anchor=next;sendRemoteAnchorSettings();refreshLive();return true}const previous=state.anchor;state.anchor=next;persistAnchor();try{window.NativeBridge?.setGpsAnchorRadiusUnit?.(unit)}catch{}const ready=configureNativeAnchor();if(!ready){state.anchor=previous;persistAnchor();try{window.NativeBridge?.setGpsAnchorRadiusUnit?.(previous.radiusUnit)}catch{}}refreshLive();return ready}
  function setAnchorPoint(lat,lon){
    const clearing=lat===null&&lon===null;
    const next=normalizeAnchorSettings({...state.anchor,lat:clearing?null:Number(lat),lon:clearing?null:Number(lon)});
    if(!next.hasPoint&&!clearing)return false;
    if(state.remoteAuthoritative){
      state.anchor=next;if(!next.enabled)state.anchorAlarmReady=true;
      state.anchorSelection=false;state.anchorTripped=false;sendRemoteAnchorSettings();requestRender('gps');return true;
    }
    const ready=applyAnchorSettings(next,{preserveOnAlarmFailure:true});
    return ready||(!clearing&&state.anchor.hasPoint&&state.anchor.lat===next.lat&&state.anchor.lon===next.lon);
  }
  let anchorEditVersion=0,anchorSentVersion=0,anchorEditPoint=null,anchorSendTimer=0,anchorConfirmTimer=0,anchorSending=false,anchorFlushRequested=false;
  function anchorFeedback(message){state.anchorControlMessage=message;const el=state.root?.querySelector('.gps-anchor-control-feedback');if(el){el.textContent=message;el.hidden=!message}}
  function scheduleAnchorSend(){clearTimeout(anchorSendTimer);anchorSendTimer=setTimeout(()=>{anchorSendTimer=0;flushAnchorPoint()},2000)}
  async function flushAnchorPoint(){
    if(!anchorEditPoint)return;if(anchorSending){anchorFlushRequested=true;return}
    const version=anchorEditVersion,point={...anchorEditPoint},payload={...state.anchor,...point};anchorSending=true;anchorFeedback('Actualizando punto de fondeo…');
    let ok=false;try{ok=!!(await window.BoatStationRemoteCommand?.send?.('gps.anchor.settings',payload))}catch{}
    anchorSending=false;if(version===anchorEditVersion){if(ok){anchorSentVersion=version;anchorFeedback('Esperando confirmación del servidor…');clearTimeout(anchorConfirmTimer);anchorConfirmTimer=setTimeout(()=>{if(anchorEditPoint&&anchorEditVersion===version)anchorFeedback('No se pudo confirmar el punto. Verificá la conexión y volvé a intentarlo.')},25000)}else anchorFeedback('No se pudo enviar el punto. Verificá la conexión y volvé a intentarlo.')}
    if(anchorFlushRequested){anchorFlushRequested=false;if(!anchorSendTimer)flushAnchorPoint()}
  }
  function performAnchorControl(action,direction,preview=false){
    if(action==='toggle'){
      if(state.anchor.hasPoint)return setAnchorPoint(null,null)?{ok:true}:{ok:false,error:'No se pudo quitar el punto de fondeo.'};
      const fix=normalizeAnchorSettings({lat:state.fix?.lat,lon:state.fix?.lon});
      if(!fix.hasPoint)return{ok:false,error:'No hay posición GPS disponible para fijar el punto de fondeo.'};
      return setAnchorPoint(fix.lat,fix.lon)?{ok:true}:{ok:false,error:'No se pudo fijar el punto de fondeo.'};
    }
    const bearings={north:0,east:90,south:180,west:270};if(action!=='move'||!Object.prototype.hasOwnProperty.call(bearings,direction)||!state.anchor.hasPoint)return{ok:false,error:'Primero definí un punto de fondeo.'};
    const radians=Math.PI/180,angular=.3048/6371000,bearing=bearings[direction]*radians,lat=state.anchor.lat*radians,lon=state.anchor.lon*radians;
    const nextLat=Math.asin(Math.sin(lat)*Math.cos(angular)+Math.cos(lat)*Math.sin(angular)*Math.cos(bearing));
    const nextLon=lon+Math.atan2(Math.sin(bearing)*Math.sin(angular)*Math.cos(lat),Math.cos(angular)-Math.sin(lat)*Math.sin(nextLat));
    const latDeg=nextLat/radians,lonDeg=((nextLon/radians+540)%360)-180;
    if(preview){state.anchor=normalizeAnchorSettings({...state.anchor,lat:latDeg,lon:lonDeg});state.anchorSelection=false;state.anchorTripped=false;anchorEditPoint={lat:state.anchor.lat,lon:state.anchor.lon};anchorEditVersion++;clearTimeout(anchorConfirmTimer);anchorFeedback('Cambio pendiente de envío…');refreshLive();scheduleAnchorSend();return{ok:true}}
    return setAnchorPoint(latDeg,lonDeg)?{ok:true}:{ok:false,error:'No se pudo mover el punto de fondeo.'}
  }
  async function runAnchorControl(action,direction){
    if(action==='move'&&state.remoteAuthoritative){const result=performAnchorControl(action,direction,true);if(!result.ok)anchorFeedback(result.error);return}
    if(action==='toggle'&&state.remoteAuthoritative){const result=performAnchorControl(action,direction);state.anchorControlMessage=result.error||'';requestRender('gps');return}
    if(state.anchorControlPending)return;state.anchorControlPending=true;state.anchorControlMessage='';requestRender('gps');
    if(!state.remoteAuthoritative){const result=performAnchorControl(action,direction);state.anchorControlPending=false;state.anchorControlMessage=result.error||state.anchorControlMessage||'';requestRender('gps');return}
    const send=window.BoatStationRemoteCommand?.send,id='anchor-'+Date.now()+'-'+Math.random().toString(36).slice(2);let result=null;
    try{if(typeof send==='function'&&await send('gps.anchor.command',{id,action,direction})){result=await new Promise(resolve=>{const start=Date.now(),check=()=>{if(state.anchorCommandResult?.id===id){resolve(state.anchorCommandResult);return}if(Date.now()-start>=25000){resolve(null);return}setTimeout(check,250)};check()})}}catch{}
    state.anchorControlPending=false;state.anchorControlMessage=result?.ok?'':result?.error||'No se pudo confirmar el cambio en el Core. Verificá la conexión y que esté actualizado.';requestRender('gps')
  }
  function beginAnchorSelection(){state.anchorSelection=true;requestRender('gps')}
  function normalizeAutoSample(point){return{lat:Number(point.lat),lon:Number(point.lon),time:Number(point.time)||Date.now(),speedKts:Number.isFinite(Number(point.speedKts))?Number(point.speedKts):null,bearing:Number.isFinite(Number(point.bearing))?Number(point.bearing):null,accuracy:Number.isFinite(Number(point.accuracy))?Number(point.accuracy):null}}
  function autoSampleList(){return state.anchorDetection.samples}
  function setAnchorAutoDetection(enabled){
    const next=!!enabled;
    if(state.remoteAuthoritative){
      state.anchorDetection={...state.anchorDetection,enabled:next,status:next?'pending':'idle',message:next?'Esperando respuesta del servidor.':'',result:next?null:state.anchorDetection.result};
      requestRender('gps');try{window.BoatStationRemoteCommand?.send?.('gps.anchor.auto',{enabled:next})}catch{state.anchorDetection={...state.anchorDetection,status:'idle',message:'No se pudo enviar el comando al servidor.'};requestRender('gps')}return true;
    }
    if(!next){state.anchorDetection={enabled:false,status:'idle',message:'',samples:[],result:null};persist('bs.gps.anchorAutoEnabled',false);requestRender('gps');return true}
    const cutoff=Date.now()-24*60*60*1000,history=Array.isArray(state.historyRoute)?state.historyRoute:[];
    const seeded=history.filter(point=>Number(point.time)>=cutoff).map(point=>normalizeAutoSample({...point,speedKts:null,bearing:null,accuracy:10}));
    state.anchorDetection={enabled:true,status:'searching',message:'Buscando la maniobra de fondeo.',samples:seeded,result:null};persist('bs.gps.anchorAutoEnabled',true);
    if(state.fix)appendAutoAnchorSample(state.fix);requestRender('gps');return true;
  }
  function toggleAutoAnchorDetection(){return setAnchorAutoDetection(!state.anchorDetection.enabled)}
  function appendAutoAnchorSample(fix){
    const detection=state.anchorDetection;if(!detection.enabled)return false;
    const sample=normalizeAutoSample(fix),samples=autoSampleList(),last=samples[samples.length-1];
    if(last&&sample.time-last.time<10000)return false;
    samples.push(sample);const cutoff=sample.time-24*60*60*1000;
    while(samples.length>24000||samples[0]?.time<cutoff)samples.shift();
    const candidate=detectAnchoredPoint(samples);if(!candidate)return false;
    const radius=Math.min(5000,Math.max(5,candidate.radiusMeters));
    const next=normalizeAnchorSettings({...state.anchor,lat:candidate.anchor.lat,lon:candidate.anchor.lon,radius,radiusUnit:'ft',alarmEnabled:true});
    applyAnchorSettings(next,{preserveOnAlarmFailure:true});
    detection.enabled=false;detection.status='detected';detection.result={anchor:{...candidate.anchor},reversal:{...candidate.reversal},approachBearing:candidate.approachBearing,distanceMeters:candidate.distanceMeters,radiusMeters:radius,settledMinutes:candidate.settledMinutes};
    detection.message=state.anchorAlarmReady?'Fondeo detectado. Punto y alarma actualizados.':'Fondeo detectado. El punto quedó guardado; verificá los permisos de alarma.';
    persist('bs.gps.anchorAutoEnabled',false);state.anchorControlMessage=detection.message;requestRender('gps');return true;
  }
  function setVesselSettings(value){state.vessel=normalizeVesselConfig({...state.vessel,...value});if(state.remoteAuthoritative){window.BoatStationRemoteCommand?.send?.('gps.vessel.settings',{...state.vessel});draw(state.root);return}try{localStorage.setItem('bs.gps.vessel',JSON.stringify(state.vessel))}catch{}draw(state.root)}
  function getVesselSettings(){return{...state.vessel}}
  function mapAttributionText(){return state.mapType==='satellite'?'Tiles © Esri':state.mapType==='nautical'?'© OpenStreetMap · © OpenSeaMap':'© OpenStreetMap contributors'}
  function mapTypeLabel(){return state.mapType==='street'?'Callejero':state.mapType==='nautical'?'Náutico':'Satélite'}
  function applyMapType(){if(!gpsMap)return;for(const layer of [gpsOsmLayer,gpsSatelliteLayer,gpsSeamarkLayer])if(layer&&gpsMap.hasLayer(layer))gpsMap.removeLayer(layer);if(state.mapType==='satellite'){gpsSatelliteLayer?.addTo(gpsMap)}else if(state.mapType==='nautical'){gpsOsmLayer?.addTo(gpsMap);gpsSeamarkLayer?.addTo(gpsMap)}else gpsOsmLayer?.addTo(gpsMap);const attribution=state.root?.querySelector('.gps-map-attribution');if(attribution)attribution.textContent=mapAttributionText();const button=state.root?.querySelector('[data-gps-action="map-type"]');if(button){button.title='Tipo de mapa: '+mapTypeLabel();button.setAttribute('aria-label','Tipo de mapa: '+mapTypeLabel())}}
  function setMapType(type){if(!['satellite','street','nautical'].includes(type))return false;state.mapType=type;persist('bs.gps.mapType',type);applyMapType();return true}
  function cycleMapType(){state.mapType=state.mapType==='satellite'?'street':state.mapType==='street'?'nautical':'satellite';persist('bs.gps.mapType',state.mapType);applyMapType();const button=state.root?.querySelector('[data-gps-action="map-type"]');if(button){button.title='Tipo de mapa: '+mapTypeLabel();button.setAttribute('aria-label','Tipo de mapa: '+mapTypeLabel())}}
  function sendRemoteHistorySettings(){window.BoatStationRemoteCommand?.send?.('gps.history.settings',{retentionHours:state.historyHours,frequencySeconds:state.frequencySeconds,historyColor:state.historyColor,boatColor:state.boatColor})}
  function setAlwaysRecord(enabled){return setHistoryHours(enabled?(state.historyHours||6):0)}
  function setHistoryHours(hours){const value=Number(hours);if(!LOCATION_RETENTION_HOURS.includes(value))return false;state.historyHours=value;state.alwaysRecord=value>0;lastRemoteHistoryExportAt=0;if(state.remoteAuthoritative){if(value===0){state.historyRoute=[];state.remoteHistoryPointCount=0}else pruneHistory();sendRemoteHistorySettings();requestRender('gps');return true}persist('bs.gps.retention',value);persist('bs.gps.alwaysRecord',state.alwaysRecord);persist('bs.gps.historyHours',value||1);if(value===0){state.historyRoute=[];clearHistoryStorage()}else{pruneHistory();if(window.NativeBridge?.getGpsHistory)syncNativeHistory(true);else loadBrowserHistory()}const ready=configureNativeHistory();requestRender('gps');return ready}
  function setFrequencySeconds(seconds){const value=Number(seconds);if(!LOCATION_FREQUENCY_SECONDS.includes(value))return false;state.frequencySeconds=value;if(state.remoteAuthoritative){sendRemoteHistorySettings();requestRender('gps');return true}persist('bs.gps.frequencySeconds',value);configureNativeHistory();return true}
  function setHistoryColor(color){if(!/^#[0-9a-f]{6}$/i.test(String(color)))return false;state.historyColor=color;if(state.remoteAuthoritative){sendRemoteHistorySettings();draw(state.root);return true}persist('bs.gps.historyColor',color);draw(state.root);return true}
  function setBoatColor(color){if(!/^#[0-9a-f]{6}$/i.test(String(color)))return false;state.boatColor=color;if(state.remoteAuthoritative){sendRemoteHistorySettings();draw(state.root);return true}persist('bs.gps.boatColor',color);draw(state.root);return true}
  function pruneHistory(){if(!state.historyHours){state.historyRoute=[];return}const cutoff=Date.now()-state.historyHours*3600000;state.historyRoute=state.historyRoute.filter(p=>Number(p.time)>=cutoff)}
  function mergeHistory(points){if(!state.historyHours||!Array.isArray(points)||!points.length)return false;const byTime=new Map(state.historyRoute.map(p=>[Number(p.time),p]));for(const p of points){const lat=Number(p.lat),lon=Number(p.lon),time=Number(p.time)||Date.now();if(Number.isFinite(lat)&&Number.isFinite(lon)&&time>=Date.now()-state.historyHours*3600000)byTime.set(time,{lat,lon,time})}state.historyRoute=[...byTime.values()].sort((a,b)=>a.time-b.time);pruneHistory();return true}
  function historyDatabase(){if(!window.indexedDB)return Promise.reject(new Error('IndexedDB unavailable'));return new Promise((resolve,reject)=>{const request=indexedDB.open('BoatStationGpsHistory',1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('points'))db.createObjectStore('points',{keyPath:'time'})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}
  function loadBrowserHistory(){if(!state.historyHours)return;historyDatabase().then(db=>new Promise((resolve,reject)=>{const tx=db.transaction('points','readonly'),req=tx.objectStore('points').getAll(IDBKeyRange.lowerBound(Date.now()-state.historyHours*3600000));req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error)})).then(points=>{if(mergeHistory(points))refreshLive()}).catch(()=>{})}
  function saveBrowserHistoryPoint(point){historyDatabase().then(db=>{const tx=db.transaction('points','readwrite'),store=tx.objectStore('points');store.put(point);store.delete(IDBKeyRange.upperBound(Date.now()-state.historyHours*3600000,true))}).catch(()=>{})}
  function clearHistoryStorage(){if(window.NativeBridge?.clearGpsHistory){try{window.NativeBridge.clearGpsHistory()}catch{}}historyDatabase().then(db=>db.transaction('points','readwrite').objectStore('points').clear()).catch(()=>{})}
  function syncNativeHistory(force=false){if(!window.NativeBridge?.getGpsHistorySince)return;try{const last=force?0:Number(state.historyRoute[state.historyRoute.length-1]?.time)||0;const raw=window.NativeBridge.getGpsHistorySince(last,state.historyHours);const points=JSON.parse(raw||'[]');if(mergeHistory(points))refreshLive()}catch{}}
  function initializeHistory(){if(state.remoteAuthoritative){state.historyRoute=[];try{window.NativeBridge?.setGpsHistorySettings?.(false,0,state.frequencySeconds)}catch{}try{window.NativeBridge?.setGpsAnchorSettings?.(false,Number.NaN,Number.NaN,state.anchor.radius||100)}catch{}return}if(!state.historyHours){if(window.NativeBridge?.setGpsHistorySettings)configureNativeHistory()}else if(window.NativeBridge?.getGpsHistory){try{mergeHistory(JSON.parse(window.NativeBridge.getGpsHistory(state.historyHours)||'[]'))}catch{}if(state.alwaysRecord)configureNativeHistory()}else loadBrowserHistory();configureNativeAnchor()}
  function compactRoute(){if(state.route.length<=MAX_ROUTE_POINTS)return;const keepTail=3000,head=state.route.slice(0,-keepTail),tail=state.route.slice(-keepTail),step=Math.ceil(head.length/(MAX_ROUTE_POINTS-keepTail));state.route=head.filter((_,i)=>i%step===0).concat(tail)}
  function update(fix){if(state.remoteAuthoritative)return;if(!fix||!Number.isFinite(Number(fix.lat))||!Number.isFinite(Number(fix.lon)))return;state.fix={...fix,lat:Number(fix.lat),lon:Number(fix.lon)};if(state.anchorDetection.enabled)appendAutoAnchorSample(state.fix);if(!window.NativeBridge?.setGpsAnchorSettings&&state.anchor.enabled){const boundary=evaluateAnchorBoundary(state.anchor,state.fix,state.anchorTripped);state.anchorTripped=boundary.tripped;if(boundary.alarm){window.dispatchEvent(new CustomEvent('boatstation-anchor-alarm'));if(typeof Notification!=='undefined'&&Notification.permission==='granted')new Notification('Alarma de fondeo',{body:'Atención, Chez se está alejando del ancla.'})}}if(!state.remoteAuthoritative){pruneHistory();const time=Number(state.fix.time)||Date.now();if(state.recording){const last=state.route[state.route.length-1],next={lat:state.fix.lat,lon:state.fix.lon,time};if(!last||last.lat!==next.lat||last.lon!==next.lon){state.route.push(next);compactRoute()}}if(state.alwaysRecord){const last=state.historyRoute[state.historyRoute.length-1],next={lat:state.fix.lat,lon:state.fix.lon,time},age=Date.now()-time;if(age<state.historyHours*3600000&&(!last||time-last.time>=state.frequencySeconds*1000)&&(!last||last.lat!==next.lat||last.lon!==next.lon)){state.historyRoute.push(next);pruneHistory();if(!window.NativeBridge?.setGpsHistorySettings)saveBrowserHistoryPoint(next)}}}if(window.NativeBridge?.getGpsHistorySince&&state.alwaysRecord)syncNativeHistory();refreshLive()}
  function applyRemoteFix(fix){if(!fix||!Number.isFinite(Number(fix.lat))||!Number.isFinite(Number(fix.lon)))return false;state.fix={...fix,lat:Number(fix.lat),lon:Number(fix.lon)};refreshLive();return true}
  function exportGpx(){if(!state.route.length)return;const pts=state.route.map(p=>`<trkpt lat="${p.lat}" lon="${p.lon}"><time>${new Date(p.time||Date.now()).toISOString()}</time></trkpt>`).join(''),name=state.importName||`Boat Station route ${new Date(state.routeStartedAt||Date.now()).toISOString()}`,xml=`<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Boat Station"><trk><name>${esc(name)}</name><trkseg>${pts}</trkseg></trk></gpx>`;if(window.BoatStationTools?.exportGpx){window.BoatStationTools.exportGpx(xml);return}const url=URL.createObjectURL(new Blob([xml],{type:'application/gpx+xml'})),a=document.createElement('a');a.href=url;a.download=`boat-station-route-${new Date().toISOString().replace(/[:.]/g,'-')}.gpx`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  function parseGpx(text,name='Ruta importada'){const doc=new DOMParser().parseFromString(String(text),'application/xml'),pts=[...doc.querySelectorAll('trkpt')].map(n=>({lat:Number(n.getAttribute('lat')),lon:Number(n.getAttribute('lon')),time:Date.parse(n.querySelector('time')?.textContent||'')||Date.now()})).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon));return pts.length?{route:pts,importName:name}:null}
  function applyImportedRoute(data){if(!data||!Array.isArray(data.route)||!data.route.length)return;state.recording=false;state.routeId='route-'+Date.now().toString(36);state.routeStartedAt=Number(data.route[0]?.time)||Date.now();state.routeStoppedAt=Date.now();state.route=data.route.map(p=>({lat:Number(p.lat),lon:Number(p.lon),time:Number(p.time)||Date.now()})).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon));compactRoute();state.importName=String(data.importName||'Ruta importada');requestRender('gps')}
  function importGpx(file){if(!file)return;const reader=new FileReader();reader.onload=()=>{try{const data=parseGpx(reader.result,file.name||'Ruta importada');if(!data)return;if(state.remoteAuthoritative){window.BoatStationRemoteCommand?.send?.('gps.import',data);return}applyImportedRoute(data)}catch{}};reader.readAsText(file)}
  function startNewRoute(){const now=Date.now();state.routeId='route-'+now.toString(36);state.routeStartedAt=now;state.routeStoppedAt=0;state.route=[];state.importName='';state.recording=true;requestRender('gps')}
  function resumeRoute(){if(!state.route.length){startNewRoute();return}state.recording=true;state.routeStoppedAt=0;requestRender('gps')}
  function stopRoute(){state.recording=false;state.routeStoppedAt=Date.now();requestRender('gps')}
  function clearRoute(){state.recording=false;state.route=[];state.historyRoute=[];state.routeId='';state.routeStartedAt=0;state.routeStoppedAt=0;state.importName='';clearHistoryStorage();requestRender('gps')}
  function localAction(action,root){if(action==='new')startNewRoute();else if(action==='resume')resumeRoute();else if(action==='stop')stopRoute();else if(action==='export')exportGpx();else if(action==='import')root.querySelector('[data-gps-file]')?.click();else if(action==='clear')clearRoute()}
  function centerTarget(position=currentMapPosition()){
    if(state.centerMode==='boat')return position;
    if(state.centerMode==='anchor'&&state.anchor.hasPoint)return{lat:state.anchor.lat,lon:state.anchor.lon};
    return null;
  }
  function centerModeLabel(){
    const current=state.centerMode==='boat'?'Centrado en el barco':state.centerMode==='anchor'?(state.anchor.hasPoint?'Centrado en el ancla':'Ancla sin definir'):'Centrado desactivado';
    const next=state.centerMode==='boat'?'centrar en el ancla':state.centerMode==='anchor'?'desactivar el centrado':'centrar en el barco';
    return current+'. Tocar para '+next+'.';
  }
  function setCenterMode(mode){
    if(!['boat','anchor','off'].includes(mode))return;
    state.centerMode=mode;persist('bs.gps.centerMode',mode);syncCenterButton();
  }
  function syncCenterButton(root=state.root){
    const button=root?.querySelector('[data-gps-action="center"]');if(!button)return;
    button.classList.toggle('active',state.centerMode!=='off');
    const label=centerModeLabel();button.setAttribute('aria-label',label);button.title=label;button.setAttribute('aria-pressed',state.centerMode!=='off'?'true':'false');
  }
  function cycleCenterMode(root){
    const next={boat:'anchor',anchor:'off',off:'boat'}[state.centerMode]||'boat';setCenterMode(next);
    const target=centerTarget(),map=gpsMap||ensureMap(root);if(target&&map)map.panTo([target.lat,target.lon??target.lng],{animate:false});
  }
  function disableCentering(){if(state.centerMode!=='off')setCenterMode('off')}
  function handleAction(action,root){
    if(action==='anchor-toggle'){runAnchorControl('toggle');return}
    if(action==='anchor-auto'){toggleAutoAnchorDetection();return}
    if(action==='anchor-alarm'){state.anchorControlMessage='';setAnchorEnabled(!state.anchor.alarmEnabled);return}
    if(action==='anchor-radius-up'||action==='anchor-radius-down'){state.anchorControlMessage='';adjustAnchorRadius(action==='anchor-radius-up'?1:-1);return}
    if(action.startsWith('anchor-')){runAnchorControl('move',action.slice(7));return}
    if(action==='center'){cycleCenterMode(root);return}
    if(action==='map-type'){cycleMapType();return}
    if(action==='zoom-in'||action==='zoom-out'){if(gpsMap){action==='zoom-in'?gpsMap.zoomIn():gpsMap.zoomOut()}else draw(root);return}
    if(state.remoteAuthoritative&&['new','resume','stop','clear'].includes(action)){window.BoatStationRemoteCommand?.send?.(`gps.${action}`);return}
    localAction(action,root)
  }
  function ensureMap(root){
    const element=root?.querySelector('[data-gps-map]');if(!element||!element.isConnected)return null;
    if(gpsMap&&gpsMapElement===element)return gpsMap;
    if(gpsMapResizeObserver){try{gpsMapResizeObserver.disconnect()}catch{}gpsMapResizeObserver=null}if(gpsMap){try{const previousCenter=gpsMap.getCenter();gpsMapViewCenter={lat:previousCenter.lat,lon:previousCenter.lng};localStorage.setItem('bs.gps.mapCenter',JSON.stringify(gpsMapViewCenter))}catch{}try{gpsMap.remove()}catch{}gpsMap=null;gpsMapElement=null;gpsRouteLayer=null;gpsHistoryLayer=null;gpsPositionLayer=null;gpsBowLine=null;gpsBoatLayers=[];gpsAnchorCircle=null;gpsAnchorMarker=null;gpsAnchorLine=null;gpsAnchorLabel=null;gpsAnchorRadiusMarker=null;gpsAnchorRadiusLabel=null;gpsAnchorDragging=false;gpsAnchorRadiusDragging=false;gpsOsmLayer=null;gpsSatelliteLayer=null;gpsSeamarkLayer=null}
    const L=window.L;
    if(!L){element.textContent='No se pudo cargar el mapa';return null}
    const center=centerTarget()||(state.centerMode==='off'?gpsMapViewCenter:null)||currentMapPosition()||state.route[state.route.length-1]||state.historyRoute[state.historyRoute.length-1]||{lat:20,lon:-69};
    const initialZoom=Number.isFinite(gpsMapZoom)?gpsMapZoom:(state.route.length>1||state.historyRoute.length>1?12:15);gpsMapZoom=initialZoom;const map=L.map(element,{zoomControl:false,attributionControl:false,zoomSnap:.25,zoomDelta:1,preferCanvas:true,maxZoom:GPS_MAX_ZOOM}).setView([center.lat,center.lon],initialZoom);
    gpsOsmLayer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxNativeZoom:19,maxZoom:GPS_MAX_ZOOM,attribution:'© OpenStreetMap contributors'});
    gpsSatelliteLayer=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:18,maxZoom:GPS_MAX_ZOOM,attribution:'Tiles © Esri'});
    gpsSeamarkLayer=L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png',{maxNativeZoom:18,maxZoom:GPS_MAX_ZOOM,attribution:'© OpenSeaMap / OpenStreetMap contributors'});
    gpsHistoryLayer=L.polyline([],{color:state.historyColor,weight:3,opacity:.78,lineCap:'round',lineJoin:'round'}).addTo(map);
    gpsRouteLayer=L.polyline([],{color:'#1ed7e5',weight:3,opacity:.95,lineCap:'round',lineJoin:'round'}).addTo(map);
    gpsPositionLayer=L.circleMarker([center.lat,center.lon],{radius:3,color:'#ffffff',weight:1,fillColor:state.boatColor,fillOpacity:1}).addTo(map);
    gpsMap=map;gpsMapElement=element;applyMapType();
    map.on('zoomend',()=>{if(gpsMap!==map)return;gpsMapZoom=map.getZoom();try{localStorage.setItem('bs.gps.mapZoom',String(gpsMapZoom))}catch{}});
    map.on('moveend',()=>{if(gpsMap!==map)return;const c=map.getCenter();gpsMapViewCenter={lat:c.lat,lon:c.lng};try{localStorage.setItem('bs.gps.mapCenter',JSON.stringify(gpsMapViewCenter))}catch{}});
    if(typeof ResizeObserver!=='undefined'){gpsMapResizeObserver=new ResizeObserver(()=>{if(gpsMap!==map||gpsMapElement!==element)return;map.invalidateSize({pan:false,debounceMoveend:true});if(state.centerMode!=='off')requestAnimationFrame(()=>{if(gpsMap===map){const target=centerTarget();if(target)map.panTo([target.lat,target.lon??target.lng],{animate:false})}})});gpsMapResizeObserver.observe(element)}
    map.on('click',event=>{if(state.anchorSelection)setAnchorPoint(event.latlng.lat,event.latlng.lng)});
    map.on('load',()=>map.invalidateSize({pan:false}));
    requestAnimationFrame(()=>map.invalidateSize({pan:false}));
    return map;
  }
  function sampledHistory(){const points=state.historyRoute;if(points.length<=MAX_ROUTE_POINTS)return points;const step=(points.length-1)/(MAX_ROUTE_POINTS-1),out=[];for(let i=0;i<MAX_ROUTE_POINTS;i++)out.push(points[Math.min(points.length-1,Math.round(i*step))]);return out}
  function currentMapPosition(){const magnetic=Number(window.BoatStation?.getBoatHeading?.());const vessel=state.fix?vesselPosition(state.fix,Number.isFinite(magnetic)?magnetic:null,state.vessel):null;return vessel||state.fix||state.route[state.route.length-1]||state.historyRoute[state.historyRoute.length-1]||null}
  function bearingDegrees(from,to){
    const r=Math.PI/180,lat1=Number(from.lat)*r,lat2=Number(to.lat)*r,delta=((((Number(to.lon??to.lng)-Number(from.lon??from.lng))+540)%360)-180)*r;
    const y=Math.sin(delta)*Math.cos(lat2),x=Math.cos(lat1)*Math.sin(lat2)-Math.sin(lat1)*Math.cos(lat2)*Math.cos(delta);
    return((Math.atan2(y,x)/r+360)%360);
  }
  function destinationPoint(origin,bearing,distance){
    const r=Math.PI/180,lat1=Number(origin.lat)*r,lon1=Number(origin.lon??origin.lng)*r,br=bearing*r,angular=distance/6371000;
    const lat2=Math.asin(Math.sin(lat1)*Math.cos(angular)+Math.cos(lat1)*Math.sin(angular)*Math.cos(br));
    const lon2=lon1+Math.atan2(Math.sin(br)*Math.sin(angular)*Math.cos(lat1),Math.cos(angular)-Math.sin(lat1)*Math.sin(lat2));
    return{lat:lat2/r,lon:((lon2/r+540)%360)-180};
  }
  function removeAnchorLink(map){
    if(gpsAnchorLine){map?.removeLayer(gpsAnchorLine);gpsAnchorLine=null}
    if(gpsAnchorLabel){map?.removeLayer(gpsAnchorLabel);gpsAnchorLabel=null}
  }
  function drawAnchorLink(map,position,anchor){
    if(!map||!position||!anchor||![position.lat,position.lon??position.lng,anchor.lat,anchor.lon??anchor.lng].every(v=>v!==null&&v!==undefined&&Number.isFinite(Number(v)))){removeAnchorLink(map);return}
    const start=[Number(position.lat),Number(position.lon??position.lng)],end=[Number(anchor.lat),Number(anchor.lon??anchor.lng)],metres=map.distance(start,end);
    const bearing=metres<.1?'—':`${Math.round(bearingDegrees(position,anchor))}°`,distance=state.anchor.radiusUnit==='ft'?`${Math.round(metres/0.3048)} ft`:`${Math.round(metres)} m`;
    if(!gpsAnchorLine)gpsAnchorLine=window.L.polyline([start,end],{color:'#fff',weight:2,opacity:.9,dashArray:'7 6',interactive:false}).addTo(map);else gpsAnchorLine.setLatLngs([start,end]);
    const a=map.latLngToLayerPoint(start),b=map.latLngToLayerPoint(end),mid=map.layerPointToLatLng([(a.x+b.x)/2,(a.y+b.y)/2]);
    const html=`<div class="gps-anchor-link-content"><span>Distancia: ${distance}</span><span>Rumbo: ${bearing}</span></div>`,icon=window.L.divIcon({className:'gps-anchor-link-label',html,iconSize:[0,0],iconAnchor:[0,0]});
    if(!gpsAnchorLabel)gpsAnchorLabel=window.L.marker(mid,{icon,interactive:false,keyboard:false}).addTo(map);else{gpsAnchorLabel.setLatLng(mid);gpsAnchorLabel.setIcon(icon)}
  }
  function drawAnchorRadiusLabel(map,position,anchor,radiusMeters=state.anchor.radius){
    const lon=Number(anchor?.lon??anchor?.lng),lat=Number(anchor?.lat),boatLon=Number(position?.lon??position?.lng),boatLat=Number(position?.lat);
    if(!map||![lat,lon,boatLat,boatLon,radiusMeters].every(Number.isFinite)){if(gpsAnchorRadiusLabel){map?.removeLayer(gpsAnchorRadiusLabel);gpsAnchorRadiusLabel=null}return}
    let bearing=bearingDegrees({lat,lon},{lat:boatLat,lon:boatLon});
    const centerPoint=map.latLngToLayerPoint([lat,lon]),boatPoint=map.latLngToLayerPoint([boatLat,boatLon]);let vx=boatPoint.x-centerPoint.x,vy=boatPoint.y-centerPoint.y,length=Math.hypot(vx,vy);
    if(length<.5){bearing=90;const eastPoint=destinationPoint({lat,lon},bearing,100),east=map.latLngToLayerPoint([eastPoint.lat,eastPoint.lon]);vx=east.x-centerPoint.x;vy=east.y-centerPoint.y;length=Math.hypot(vx,vy)}
    const edge=destinationPoint({lat,lon},bearing,radiusMeters),edgePoint=map.latLngToLayerPoint([edge.lat,edge.lon]),padding=44,point=map.layerPointToLatLng([edgePoint.x+vx/length*padding,edgePoint.y+vy/length*padding]);
    const amount=anchorRadiusValue(radiusMeters,state.anchor.radiusUnit),unit=state.anchor.radiusUnit==='ft'?'ft':'m',icon=window.L.divIcon({className:'gps-anchor-radius-label',html:`<span>Radio: ${amount} ${unit}</span>`,iconSize:[0,0],iconAnchor:[0,0]});
    if(!gpsAnchorRadiusLabel)gpsAnchorRadiusLabel=window.L.marker(point,{icon,interactive:false,keyboard:false}).addTo(map);else{gpsAnchorRadiusLabel.setLatLng(point);gpsAnchorRadiusLabel.setIcon(icon)}
  }
  function ensureAnchorRadiusMarker(map,anchor,radiusMeters=state.anchor.radius){
    const target=destinationPoint(anchor,90,radiusMeters);
    if(!gpsAnchorRadiusMarker){
      const icon=window.L.divIcon({className:'gps-anchor-radius-handle-icon',html:'<span aria-hidden="true"></span>',iconSize:[22,22],iconAnchor:[11,11]});
      gpsAnchorRadiusMarker=window.L.marker([target.lat,target.lon],{draggable:true,keyboard:true,riseOnHover:true,zIndexOffset:1100,bubblingMouseEvents:false,title:'Arrastrar para ajustar el radio de fondeo',alt:'Manejador del radio de fondeo',icon}).addTo(map);
      gpsAnchorRadiusMarker.on('dragstart',()=>{gpsAnchorRadiusDragging=true;disableCentering()});
      gpsAnchorRadiusMarker.on('drag',event=>{
        const center=gpsAnchorCircle?.getLatLng(),point=event.target.getLatLng();if(!center)return;
        const value=Math.max(5,Math.min(5000,map.distance(center,point)));gpsAnchorCircle.setRadius(value);drawAnchorRadiusLabel(map,currentMapPosition(),center,value);
      });
      gpsAnchorRadiusMarker.on('dragend',event=>{
        gpsAnchorRadiusDragging=false;const center=gpsAnchorCircle?.getLatLng(),point=event.target.getLatLng();if(!center)return;
        const metres=Math.max(5,Math.min(5000,map.distance(center,point))),value=anchorRadiusValue(metres,state.anchor.radiusUnit);setAnchorRadius(value);
      });
    }
    if(!gpsAnchorRadiusDragging)gpsAnchorRadiusMarker.setLatLng([target.lat,target.lon]);
  }
  function draw(root){
    if(!root?.isConnected)return;
    const map=ensureMap(root);if(!map)return;
    const route=state.route.filter(p=>Number.isFinite(Number(p.lat))&&Number.isFinite(Number(p.lon)));
    if(gpsRouteLayer)gpsRouteLayer.setLatLngs(route.map(p=>[p.lat,p.lon]));
    if(gpsHistoryLayer){gpsHistoryLayer.setStyle({color:state.historyColor});gpsHistoryLayer.setLatLngs(sampledHistory().map(p=>[p.lat,p.lon]))}
    if(gpsPositionLayer)gpsPositionLayer.setStyle({fillColor:state.boatColor});
    const position=currentMapPosition();
    if(position&&gpsPositionLayer)gpsPositionLayer.setLatLng([position.lat,position.lon]);
    const target=centerTarget(position);if(target)map.panTo([target.lat,target.lon??target.lng],{animate:false});
    for(const layer of gpsBoatLayers)map.removeLayer(layer);gpsBoatLayers=[];
    const rawHeading=window.BoatStation?.getBoatHeading?.(),magnetic=rawHeading===null||rawHeading===undefined?null:Number(rawHeading),vessel=state.fix?vesselPosition(state.fix,Number.isFinite(magnetic)?magnetic:null,state.vessel):null;
    if(state.bowLineEnabled&&position&&vessel?.heading!==null&&vessel?.heading!==undefined&&Number.isFinite(Number(vessel.heading))){const end=destinationPoint(position,Number(vessel.heading),state.bowLineNm*1852),points=[[position.lat,position.lon],[end.lat,end.lon]];if(!gpsBowLine)gpsBowLine=window.L.polyline(points,{color:'#4ee3f2',weight:2.5,opacity:.9,interactive:false}).addTo(map);else gpsBowLine.setLatLngs(points)}else if(gpsBowLine){map.removeLayer(gpsBowLine);gpsBowLine=null}
    if(position&&state.fix){for(const hull of boatFootprint(position,vessel?.heading,state.vessel)){const shape=window.L.polygon(hull,{color:state.boatColor,weight:1.5,opacity:.95,fillColor:state.boatColor,fillOpacity:.3,lineJoin:'round'}).addTo(map);gpsBoatLayers.push(shape)}}
    if(state.anchor.hasPoint){
      if(!gpsAnchorCircle)gpsAnchorCircle=window.L.circle([state.anchor.lat,state.anchor.lon],{radius:state.anchor.radius,color:state.anchor.enabled?'#ffb15c':'#8298a8',weight:2,fillColor:'#ffb15c',fillOpacity:.08,dashArray:state.anchor.enabled?'':'5 6'}).addTo(map);
      const anchorPoint=gpsAnchorDragging&&gpsAnchorMarker?gpsAnchorMarker.getLatLng():{lat:state.anchor.lat,lng:state.anchor.lon};
      gpsAnchorCircle.setLatLng(anchorPoint);if(!gpsAnchorRadiusDragging)gpsAnchorCircle.setRadius(state.anchor.radius);
      gpsAnchorCircle.setStyle({color:state.anchor.enabled?'#ffb15c':'#8298a8',fillColor:'#ffb15c',fillOpacity:.08,dashArray:state.anchor.enabled?'':'5 6'});
      if(!gpsAnchorMarker){
        const icon=window.L.divIcon({className:'gps-anchor-marker-icon',html:"<svg aria-hidden='true' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='4.5' r='2.5'/><path d='M12 7v14M8 10h8M4 15c.6 4 3.8 6 8 6s7.4-2 8-6M2.5 16 4 14l2 1M21.5 16 20 14l-2 1'/></svg>",iconSize:[32,32],iconAnchor:[16,16]});
        gpsAnchorMarker=window.L.marker([state.anchor.lat,state.anchor.lon],{draggable:true,keyboard:true,riseOnHover:true,zIndexOffset:1000,autoPan:true,autoPanPadding:[48,48],autoPanSpeed:10,bubblingMouseEvents:false,title:'Arrastrar para mover el punto de fondeo',alt:'Punto de fondeo',icon}).addTo(map);
        gpsAnchorMarker.on('dragstart',()=>{gpsAnchorDragging=true;disableCentering()});
        gpsAnchorMarker.on('drag',event=>{
          const point=event.target.getLatLng();gpsAnchorCircle?.setLatLng(point);
          if(!gpsAnchorRadiusDragging)ensureAnchorRadiusMarker(map,point,state.anchor.radius);
          drawAnchorLink(map,position,point);drawAnchorRadiusLabel(map,position,point,state.anchor.radius);
        });
        gpsAnchorMarker.on('dragend',event=>{gpsAnchorDragging=false;const point=event.target.getLatLng();setAnchorPoint(point.lat,point.lng)});
      }
      if(!gpsAnchorDragging)gpsAnchorMarker.setLatLng([state.anchor.lat,state.anchor.lon]);
      const visibleAnchor=gpsAnchorDragging&&gpsAnchorMarker?gpsAnchorMarker.getLatLng():{lat:state.anchor.lat,lng:state.anchor.lon};
      ensureAnchorRadiusMarker(map,visibleAnchor,gpsAnchorRadiusDragging?(gpsAnchorCircle?.getRadius()||state.anchor.radius):state.anchor.radius);
      drawAnchorRadiusLabel(map,position,visibleAnchor,gpsAnchorRadiusDragging?(gpsAnchorCircle?.getRadius()||state.anchor.radius):state.anchor.radius);
    }else{
      for(const layer of [gpsAnchorCircle,gpsAnchorMarker,gpsAnchorRadiusMarker,gpsAnchorRadiusLabel])if(layer)map.removeLayer(layer);
      gpsAnchorCircle=null;gpsAnchorMarker=null;gpsAnchorRadiusMarker=null;gpsAnchorRadiusLabel=null;gpsAnchorDragging=false;gpsAnchorRadiusDragging=false;
    }
    const linkAnchor=state.anchor.hasPoint?(gpsAnchorDragging&&gpsAnchorMarker?gpsAnchorMarker.getLatLng():state.anchor):null;
    if(gpsAnchorDragging&&gpsAnchorCircle&&linkAnchor)gpsAnchorCircle.setLatLng(linkAnchor);
    drawAnchorLink(map,position,linkAnchor);
    requestAnimationFrame(()=>{if(gpsMap===map&&gpsMapElement?.isConnected)map.invalidateSize({pan:false})});
  }
  function syncAutoAnchorButton(root=state.root){const button=root?.querySelector('[data-gps-action="anchor-auto"]');if(!button)return;const active=!!state.anchorDetection.enabled,detected=state.anchorDetection.status==='detected',label=autoAnchorButtonLabel();button.classList.toggle('active',active);button.classList.toggle('detected',detected);button.setAttribute('aria-label',label);button.title=label;button.setAttribute('aria-pressed',active?'true':'false')}
  function afterRender(root){state.root=root;if(mapVisible())draw(root);syncAutoAnchorButton(root);requestAnimationFrame(()=>{if(state.root===root&&root.isConnected)draw(root)});root.querySelectorAll('[data-gps-action]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();handleAction(btn.dataset.gpsAction,root)}));const mapEl=root.querySelector('[data-gps-map]');mapEl?.addEventListener('pointerdown',()=>{if(state.centerMode!=='off'&&!state.anchorSelection)disableCentering()},{passive:true});syncCenterButton(root);}
  window.addEventListener('boatstation-page-change',event=>{if(event.detail?.id!=='gps')return;const root=state.root;requestAnimationFrame(()=>{if(root?.isConnected)draw(root)})});
  function sampledRoute(){const route=state.route;if(route.length<=REMOTE_ROUTE_POINTS)return route.map(p=>({...p}));const step=(route.length-1)/(REMOTE_ROUTE_POINTS-1),out=[];for(let i=0;i<REMOTE_ROUTE_POINTS;i++)out.push({...route[Math.min(route.length-1,Math.round(i*step))]});return out}
  function sampledHistoryRoute(){const points=state.historyRoute;if(points.length<=REMOTE_HISTORY_POINTS)return points.map(p=>({...p}));const step=(points.length-1)/(REMOTE_HISTORY_POINTS-1),out=[];for(let i=0;i<REMOTE_HISTORY_POINTS;i++)out.push({...points[Math.min(points.length-1,Math.round(i*step))]});return out}
  function exportRemoteState(){const now=Date.now(),includeHistory=!state.alwaysRecord||now-lastRemoteHistoryExportAt>=REMOTE_HISTORY_SYNC_MS,remote={recording:!!state.recording,routeId:String(state.routeId||''),routeStartedAt:Number(state.routeStartedAt)||0,routeStoppedAt:Number(state.routeStoppedAt)||0,route:sampledRoute(),routePointCount:state.route.length,importName:String(state.importName||''),alwaysRecord:!!state.alwaysRecord,historyHours:state.historyHours,frequencySeconds:state.frequencySeconds,historyPointCount:state.historyRoute.length,historyColor:state.historyColor,boatColor:state.boatColor,anchor:{...state.anchor,alarmReady:state.anchorAlarmReady},anchorCommandResult:state.anchorCommandResult,anchorDetection:{enabled:!!state.anchorDetection.enabled,status:state.anchorDetection.status,message:state.anchorDetection.message,result:state.anchorDetection.result},vessel:{...state.vessel}};if(includeHistory){remote.historyRoute=state.alwaysRecord?sampledHistoryRoute():[];lastRemoteHistoryExportAt=now}return remote}
  function applyRemoteState(remote){if(!remote||typeof remote!=='object')return;const before=JSON.stringify([state.recording,state.routeId,state.routeStartedAt,state.routeStoppedAt,state.route.length,state.importName,state.remoteRoutePointCount,state.remoteHistoryPointCount,state.alwaysRecord,state.historyHours,state.frequencySeconds,state.historyColor,state.boatColor,state.anchor,state.anchorAlarmReady,state.anchorDetection,state.vessel,state.historyRoute]);state.remoteAuthoritative=true;if(remote.anchorCommandResult&&typeof remote.anchorCommandResult==='object')state.anchorCommandResult=remote.anchorCommandResult;state.recording=!!remote.recording;state.routeId=String(remote.routeId||'');state.routeStartedAt=Number(remote.routeStartedAt)||0;state.routeStoppedAt=Number(remote.routeStoppedAt)||0;state.importName=String(remote.importName||'');state.route=Array.isArray(remote.route)?remote.route.map(p=>({lat:Number(p.lat),lon:Number(p.lon),time:Number(p.time)||Date.now()})).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon)):[];state.remoteRoutePointCount=Number.isFinite(Number(remote.routePointCount))?Math.max(0,Math.floor(Number(remote.routePointCount))):state.route.length;if(remote.alwaysRecord!==undefined)state.alwaysRecord=!!remote.alwaysRecord;if(remote.historyHours!==undefined)state.historyHours=LOCATION_RETENTION_HOURS.includes(Number(remote.historyHours))?Number(remote.historyHours):0;if(remote.frequencySeconds!==undefined)state.frequencySeconds=normalizeLocationFrequency(remote.frequencySeconds,state.frequencySeconds);if(/^#[0-9a-f]{6}$/i.test(String(remote.historyColor||'')))state.historyColor=remote.historyColor;if(/^#[0-9a-f]{6}$/i.test(String(remote.boatColor||'')))state.boatColor=remote.boatColor;if(remote.anchor&&typeof remote.anchor==='object'){const incoming=normalizeAnchorSettings(remote.anchor);if(anchorEditPoint){const confirmed=anchorSentVersion===anchorEditVersion&&incoming.hasPoint&&Math.abs(incoming.lat-anchorEditPoint.lat)<1e-8&&Math.abs(incoming.lon-anchorEditPoint.lon)<1e-8;if(confirmed){anchorEditPoint=null;clearTimeout(anchorConfirmTimer);anchorFeedback('Punto de fondeo actualizado.')}else{incoming.lat=anchorEditPoint.lat;incoming.lon=anchorEditPoint.lon;incoming.hasPoint=true;incoming.enabled=incoming.alarmEnabled}}state.anchor=incoming;state.anchorAlarmReady=remote.anchor.alarmReady!==false;}if(remote.anchorDetection&&typeof remote.anchorDetection==='object'){const incoming=remote.anchorDetection;state.anchorDetection={...state.anchorDetection,enabled:!!incoming.enabled,status:['idle','searching','pending','detected'].includes(incoming.status)?incoming.status:'idle',message:String(incoming.message||''),result:incoming.result&&typeof incoming.result==='object'?incoming.result:null};}if(remote.vessel&&typeof remote.vessel==='object')state.vessel=normalizeVesselConfig(remote.vessel);if(Array.isArray(remote.historyRoute))state.historyRoute=remote.historyRoute.map(p=>({lat:Number(p.lat),lon:Number(p.lon),time:Number(p.time)||Date.now()})).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon));if(remote.historyPointCount!==undefined)state.remoteHistoryPointCount=Number.isFinite(Number(remote.historyPointCount))?Math.max(0,Math.floor(Number(remote.historyPointCount))):state.historyRoute.length;else if(Array.isArray(remote.historyRoute))state.remoteHistoryPointCount=state.historyRoute.length;if(!state.alwaysRecord)state.historyRoute=[];compactRoute();const after=JSON.stringify([state.recording,state.routeId,state.routeStartedAt,state.routeStoppedAt,state.route.length,state.importName,state.remoteRoutePointCount,state.remoteHistoryPointCount,state.alwaysRecord,state.historyHours,state.frequencySeconds,state.historyColor,state.boatColor,state.anchor,state.anchorAlarmReady,state.anchorDetection,state.vessel,state.historyRoute]);if(before!==after)requestRender('gps');else refreshLive()}
  function executeRemoteCommand(command,payload){if(command==='gps.anchor.command'){const result=performAnchorControl(payload?.action,payload?.direction);state.anchorCommandResult={id:String(payload?.id||''),...result};requestRender('gps')}else if(command==='gps.new')startNewRoute();else if(command==='gps.resume')resumeRoute();else if(command==='gps.stop')stopRoute();else if(command==='gps.clear')clearRoute();else if(command==='gps.import')applyImportedRoute(payload);else if(command==='gps.history.settings'){const s=payload||{};if(s.retentionHours!==undefined)setHistoryHours(s.retentionHours);if(s.frequencySeconds!==undefined)setFrequencySeconds(s.frequencySeconds);if(s.historyColor)setHistoryColor(s.historyColor);if(s.boatColor)setBoatColor(s.boatColor)}else if(command==='gps.anchor.settings')applyAnchorSettings(payload||{},{preserveOnAlarmFailure:true});else if(command==='gps.anchor.auto')setAnchorAutoDetection(payload?.enabled!==false);else if(command==='gps.vessel.settings')setVesselSettings(payload||{})}
  window.BoatStationGpsState={exportRemoteState,applyRemoteState,applyRemoteFix,executeRemoteCommand};
  window.addEventListener('boatstation-gpx-imported',e=>{const raw=e.detail?.gpx;if(raw){const data=parseGpx(raw,'Ruta importada');if(data)applyImportedRoute(data)}});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden||state.remoteAuthoritative||!state.anchor.enabled)return;
    const ready=configureNativeAnchor();
    if(ready){state.anchorControlMessage='';refreshLive()}
  });
  initializeHistory();
  return{id:'gps',name:'Ubicación',pages:1,summary,page,afterRender,update,state,setUnits,getUnits,getUnitOptions,setCoordFormat,getCoordFormat,getCoordFormatOptions,getFrequencyOptions,getHistorySettings,setAlwaysRecord,setHistoryHours,setFrequencySeconds,setHistoryColor,setBoatColor,getAnchorSettings,setAnchorEnabled,setAnchorRadius,setAnchorRadiusUnit,setAnchorPoint,beginAnchorSelection,getVesselSettings,setVesselSettings,mapTypeLabel,setMapType,setBowLineEnabled,setBowLineNm};
}




