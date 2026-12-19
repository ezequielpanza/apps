import {autoApprovedClientIds,stationCloudStatusFor,snapshotAckIsFresh,syncStationClientCycle} from './station-240-behavior.mjs';
const $=(s,r=document)=>r.querySelector(s);const $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const params=new URLSearchParams(location.search);
const isLocal=window.BoatStationRuntime?.isServer()??(params.get('mode')==='station'||!!window.CoreBridge||!!window.BoatStationCore||!!window.NativeBridge);
const backend='https://boat-station-backend.ezequielpanza.workers.dev';
let receivedWebBytes=0;
window.BoatStationReceivedBytes={get:()=>{try{if(typeof window.CoreRuntimeBridge?.getRemoteReceivedBytes==='function')return Number(window.CoreRuntimeBridge.getRemoteReceivedBytes())||0}catch(_){}return receivedWebBytes},add:raw=>{receivedWebBytes+=new TextEncoder().encode(raw).length}};
const norm=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,16);
const pretty=v=>(norm(v).match(/.{1,4}/g)||[]).join('-');
const esc=s=>String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot',"'":'&#039;'}[m]));
function defaultName(){let n=localStorage.getItem('bs.stationName');if(n)return n;try{const m=(navigator.userAgent||'').match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build\/|;|\))/i);if(m)n=m[1].trim()}catch{}if(!n)try{n=navigator.userAgentData?.platform||navigator.platform||''}catch{}if(!n||/^(Linux|Android|Win32|MacIntel|iPhone|iPad)$/i.test(n))n='Estación';localStorage.setItem('bs.stationName',n);return n}
function name(){return localStorage.getItem('bs.stationName')||defaultName()}
function snapshotIdentity(){const savedStationId=localStorage.getItem('bs.stationId');const savedCode=norm(localStorage.getItem('bs.stationCode'));const stationId=savedStationId||(savedCode.length===16?'bs-'+savedCode:null);const configuredBoatId=String(localStorage.getItem('bs.boatId')||'').trim();const boatId=/^[A-Za-z0-9_-]{1,120}$/.test(configuredBoatId)?configuredBoatId:stationId;return{boatId,stationId}}
function withSnapshotIdentity(snapshot){return{...snapshot,...snapshotIdentity()}}
let lastNativeConfig='';
function identity(){let code=norm(localStorage.getItem('bs.stationCode'));if(code.length!==16){const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';code='';for(let i=0;i<16;i++)code+=chars[Math.floor(Math.random()*chars.length)];localStorage.setItem('bs.stationCode',code)}const stationId='bs-'+code,token='pc-'+code;localStorage.setItem('bs.stationId',stationId);localStorage.setItem('bs.pairingToken',token);if(isLocal){const cfg=[stationId,token,backend,name()].join('\n');if(cfg!==lastNativeConfig)try{window.CoreRuntimeBridge?.configureRemoteStation?.(stationId,token,backend,name());lastNativeConfig=cfg}catch(e){console.warn('Boat Station native core config',e)}}return{stationId,token,code}}
function stations(){try{const a=JSON.parse(localStorage.getItem('bs.remote.stations')||'[]');return Array.isArray(a)?a:[]}catch{return[]}}
function saveStations(a){localStorage.setItem('bs.remote.stations',JSON.stringify(a))}
function active(){const a=stations(),id=localStorage.getItem('bs.remote.activeStation');return a.find(x=>x.stationId===id)||a[0]||null}
function parseBoatInvite(value){if(typeof value!=='string')value=JSON.stringify(value||{});try{const parsed=JSON.parse(value);if(parsed?.type==='boat-invite'&&typeof parsed.code==='string')return{code:parsed.code,role:parsed.role}}catch{}const code=String(value||'').trim();return code.startsWith('BSI1.')?{code}:null}
async function redeemBoatInvite(value){const invite=parseBoatInvite(value);if(!invite)throw new Error('El código no es una invitación de Boat Station válida.');const role=isLocal?'station':'client';if(invite.role&&invite.role!==role)throw new Error('Esta invitación es para '+invite.role+', pero este dispositivo está en modo '+role+'.');const body={code:invite.code,role};if(role==='station'){const current=identity();body.stationId=current.stationId;body.stationToken=current.token;body.stationName=name()}else{let clientId=localStorage.getItem('bs.remote.clientId');if(!clientId){clientId='web-'+Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem('bs.remote.clientId',clientId)}body.clientId=clientId;body.clientName=name()}const response=await fetchTimed(`${backend}/api/boat/invites/redeem`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'},12000);const result=await response.json().catch(()=>({}));if(!response.ok||!result.ok)throw new Error(result.error||`No se pudo canjear la invitación (HTTP ${response.status}).`);if(result.role!==role||!/^[-A-Za-z0-9_]{1,120}$/.test(String(result.boatId||'')))throw new Error('Respuesta de asociación inválida.');if(role==='station'){const current=identity();if(result.stationId!==current.stationId)throw new Error('La invitación devolvió otra estación; no se cambió la identidad.');localStorage.setItem('bs.boatId',result.boatId);if(result.boatName)localStorage.setItem('bs.boatName',result.boatName);window.dispatchEvent(new CustomEvent('boatstation-boat-association-updated',{detail:{boatId:result.boatId,boatName:result.boatName||''}}));return 'Estación asociada al Boat '+(result.boatName||result.boatId)+'. El stationId existente se conservó.'}if(!result.clientToken||!result.clientId)throw new Error('El servidor no devolvió credenciales de cliente.');localStorage.setItem('bs.boatId',result.boatId);localStorage.setItem('bs.boat.clientId',result.clientId);localStorage.setItem('bs.boat.clientToken',result.clientToken);localStorage.setItem('bs.boat.clientExpiresAt',String(Number(result.expiresAt)||0));return 'Cliente vinculado al Boat '+result.boatId+'.'}
async function restoreBoatAssociation(){if(!isLocal)return;try{const id=identity(),response=await fetchTimed(`${backend}/api/station/${encodeURIComponent(id.stationId)}/boat-association`,{headers:{Authorization:'Bearer '+id.token},cache:'no-store'},7000);if(response.status===401||response.status===404)return;if(!response.ok)throw new Error(`HTTP ${response.status}`);const association=await response.json();if(association.linked&&/^[-A-Za-z0-9_]{1,120}$/.test(String(association.boatId||''))){localStorage.setItem('bs.boatId',association.boatId);if(association.boatName)localStorage.setItem('bs.boatName',association.boatName)}else{localStorage.removeItem('bs.boatId');localStorage.removeItem('bs.boatName')}window.dispatchEvent(new CustomEvent('boatstation-boat-association-updated',{detail:{boatId:association.boatId||'',boatName:association.boatName||''}}));if(panel.classList.contains('open'))renderStationManager()}catch(error){if(error?.name!=='AbortError')console.warn('Boat Station boat association restore',error)}}
function addPair(data){if(typeof data==='string'){const t=data.trim();try{data=t.startsWith('{')?JSON.parse(t):{manualCode:norm(t)}}catch{data={manualCode:norm(t)}}}data=data||{};const code=norm(data.manualCode||String(data.stationId||'').replace(/^bs-/i,''));if(code.length!==16)throw new Error('Código inválido');if(!data.stationId){data.stationId='bs-'+code;data.token='pc-'+code}if(data.stationId!=='bs-'+code||data.token!==`pc-${code}`)throw new Error('El QR no pertenece a una estación Boat Station válida');const a=stations().filter(x=>x.stationId!==data.stationId);const row={stationId:data.stationId,token:data.token,name:data.stationName||data.boatName||'Estación'};a.push(row);saveStations(a);localStorage.setItem('bs.remote.activeStation',row.stationId);return row}
async function fetchTimed(url,options={},timeoutMs=7000){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);try{return await fetch(url,{...options,signal:controller.signal})}finally{clearTimeout(timer)}}
const panel=document.createElement('div');panel.id='stationManager';panel.className='station-manager';panel.innerHTML='<div class="sm-head"><button class="sm-back" id="smBack">‹</button><h2>Gestión de Estaciones</h2></div><div id="smBody"></div>';document.body.appendChild(panel);
let stream=null;async function stopCamera(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}const v=$('#smVideo');if(v){v.srcObject=null;v.classList.remove('open')}}$('#smBack').onclick=()=>{panel.classList.remove('open');stopCamera()};
function ensureMenu(){const inner=$('#menuSheet .sheet-inner');if(!inner||$('#stationManagerRow',inner))return;const row=document.createElement('div');row.className='option';row.id='stationManagerRow';row.innerHTML='<span>Gestión de Estaciones<br><small class="sub">'+(isLocal?'Esta estación: '+esc(name()):(active()?'Activa: '+esc(active().name):'Sin vincular'))+'</small></span><button type="button" class="btn station-open-btn">Abrir</button>';inner.appendChild(row);const open=()=>{const mainMenu=$('#menuSheet');if(mainMenu?.classList.contains('open'))mainMenu.click();panel.classList.add('open');render()};row.onclick=open;$('.station-open-btn',row).onclick=e=>{e.stopPropagation();open()}}
async function scan(){const st=$('#smStatus'),v=$('#smVideo');if(window.NativeToolsBridge&&typeof window.NativeToolsBridge.scanQr==='function'){st.textContent='Apuntá al QR de invitación del Boat.';try{window.NativeToolsBridge.scanQr()}catch{st.textContent='No se pudo iniciar el escáner'}return}if(!navigator.mediaDevices?.getUserMedia){st.textContent='Cámara no disponible';return}if(!('BarcodeDetector'in window)){st.textContent='Este navegador no admite QR directo. Usá el código.';return}try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}});v.srcObject=stream;v.classList.add('open');await v.play();const detector=new BarcodeDetector({formats:['qr_code']});(async function loop(){if(!stream)return;try{const codes=await detector.detect(v);if(codes?.length){await connectScannedOrEntered(codes[0].rawValue);await stopCamera();return}}catch{}requestAnimationFrame(loop)})()}catch{st.textContent='No se pudo abrir la cámara'}}
async function connectScannedOrEntered(value){const status=$('#smStatus');if(status)status.textContent='Vinculando…';try{const invite=parseBoatInvite(value);if(invite){const message=await redeemBoatInvite(value);if(status)status.textContent=message;if(isLocal)renderStationManager();requestImmediateSync();return}if(isLocal)throw new Error('La estación solo acepta invitaciones BSI1 del Dashboard.');if(!confirm('Este es un vínculo legacy a una estación, no una asociación al Boat. ¿Continuar?'))return;addPair(value);if(status)status.textContent='Vínculo legacy a estación conectado. No asocia Boat.';requestImmediateSync()}catch(error){if(status)status.textContent=error.message||'No se pudo vincular'}}
function renderStationManager(){const b=$('#smBody');if(isLocal){const id=identity();b.innerHTML=(window.BoatStationRuntime?.isNative()?'<div class="sm-card"><div class="sm-label">Modo de uso</div><div class="sm-sub">Esta APK publica los datos de este barco como servidor.</div><button id="smUseClient" class="sm-btn" style="width:100%;margin-top:8px">Cambiar a cliente</button></div>':'')+'<div class="sm-card"><div class="sm-label">Nombre de la estación</div><input id="smName" class="sm-input" value="'+esc(name())+'"></div><div class="sm-card"><div class="sm-label">Identidad de esta estación</div><div class="sm-sub">stationId: '+esc(id.stationId)+' · asociada al Boat: '+esc(localStorage.getItem('bs.boatName')||(localStorage.getItem('bs.boatId')&&localStorage.getItem('bs.boatId')!==id.stationId?'Boat asociado (nombre no disponible)':'Sin vincular'))+'</div></div><div class="sm-card"><div class="sm-label">Clientes conectados</div><div id="smClients" class="sm-sub">Consultando…</div></div>';const useClient=$('#smUseClient');if(useClient)useClient.onclick=()=>window.BoatStationRuntime?.setRole('client');$('#smName').onchange=e=>{localStorage.setItem('bs.stationName',e.target.value.trim()||'Estación');lastNativeConfig='';render()};loadClients();const invite=document.createElement('div');invite.className='sm-card';const linkedBoatId=String(localStorage.getItem('bs.boatId')||'');invite.innerHTML='<div class="sm-label">'+(linkedBoatId&&linkedBoatId!==id.stationId?'Estación vinculada a '+esc(localStorage.getItem('bs.boatName')||'Boat asociado'):'Vincular esta estación a un Boat')+'</div><div class="sm-sub">'+(linkedBoatId&&linkedBoatId!==id.stationId?'Esta estación está asociada a este Boat. Para vincularla a otro, escaneá una nueva invitación.':'Escaneá un QR de invitación generado desde el Dashboard o ingresá el código BSI1. Esta APK solo lee invitaciones; no genera QRs. El stationId actual se conserva.')+'</div><div class="sm-actions"><button id="smBoatScan" class="sm-btn">'+(linkedBoatId&&linkedBoatId!==id.stationId?'Cambiar Boat':'Escanear invitación')+'</button><button id="smBoatManualToggle" class="sm-btn">Ingresar código</button></div><div id="smBoatManual" style="display:none;margin-top:10px"><input id="smBoatCode" class="sm-input" maxlength="300" placeholder="BSI1.…"><button id="smBoatRedeem" class="sm-btn" style="width:100%;margin-top:8px">Vincular Boat</button></div><div id="smStatus" class="sm-status"></div>';b.appendChild(invite);$('#smBoatScan').onclick=scan;$('#smBoatManualToggle').onclick=()=>$('#smBoatManual').style.display=$('#smBoatManual').style.display==='none'?'block':'none';$('#smBoatRedeem').onclick=()=>connectScannedOrEntered($('#smBoatCode').value);return}const a=stations(),act=active();const rows=a.map(x=>'<div class="sm-row"><div class="sm-main"><div class="sm-name">'+esc(x.name)+'</div><div class="sm-sub">'+esc(x.stationId)+(act?.stationId===x.stationId?' · <span class="sm-active">ACTIVA</span>':'')+'</div></div><button class="sm-btn" data-active="'+esc(x.stationId)+'">'+(act?.stationId===x.stationId?'Activa':'Elegir')+'</button><button class="sm-btn" data-remove="'+esc(x.stationId)+'">×</button></div>').join('');b.innerHTML=(window.BoatStationRuntime?.isNative()?'<div class="sm-card"><div class="sm-label">Modo de uso</div><div class="sm-sub">Esta APK recibe datos de una estación vinculada como cliente.</div><button id="smUseServer" class="sm-btn" style="width:100%;margin-top:8px">Usar como servidor</button></div>':'')+'<div class="sm-card"><div class="sm-label">Nombre de este cliente</div><input id="smName" class="sm-input" value="'+esc(name())+'"></div><div class="sm-card"><div class="sm-label">Vincular al Boat</div><div class="sm-sub">Camino principal: escaneá el QR o ingresá el código BSI1 generado desde Dashboard. Esta APK solo lee invitaciones; no genera QRs.</div><div class="sm-actions"><button id="smScan" class="sm-btn">Escanear QR</button><button id="smManualToggle" class="sm-btn">Ingresar código BSI1</button></div><div id="smManual" style="display:none;margin-top:10px"><input id="smCode" class="sm-input" maxlength="300" placeholder="BSI1.…"><button id="smConnect" class="sm-btn" style="width:100%;margin-top:8px">Vincular</button></div><video id="smVideo" class="sm-video" playsinline></video><div id="smStatus" class="sm-status"></div></div><div class="sm-card"><div class="sm-label">Estaciones vinculadas</div>'+(rows||'<div class="sm-sub">No hay estaciones vinculadas</div>')+'</div>';const useServer=$('#smUseServer');if(useServer)useServer.onclick=()=>window.BoatStationRuntime?.setRole('server');$('#smName').onchange=e=>{localStorage.setItem('bs.stationName',e.target.value.trim()||'Estación');render()};$('#smScan').onclick=scan;$('#smManualToggle').onclick=()=>$('#smManual').style.display=$('#smManual').style.display==='none'?'block':'none';$('#smConnect').onclick=()=>connectScannedOrEntered($('#smCode').value);$$('[data-active]',b).forEach(x=>x.onclick=()=>{localStorage.setItem('bs.remote.activeStation',x.dataset.active);render();requestImmediateSync()});$$('[data-remove]',b).forEach(x=>x.onclick=()=>{const out=stations().filter(s=>s.stationId!==x.dataset.remove);saveStations(out);if(localStorage.getItem('bs.remote.activeStation')===x.dataset.remove)localStorage.setItem('bs.remote.activeStation',out[0]?.stationId||'');render();requestImmediateSync()})}
const SYNC_INTERVAL_KEY='bs.sync.intervalSeconds';
function syncIntervalSeconds(){return Math.max(5,Math.min(600,Number(localStorage.getItem(SYNC_INTERVAL_KEY))||5))}
const WIFI_ONLY_KEY='bs.sync.wifiOnly';
function wifiOnly(){return localStorage.getItem(WIFI_ONLY_KEY)==='true'}
function syncNativeWifiOnly(){try{window.CoreRuntimeBridge?.setWifiOnly?.(wifiOnly())}catch(_){}}
let lastNativeSyncInterval=0;
function syncNativeInterval(){const seconds=syncIntervalSeconds();try{if(lastNativeSyncInterval!==seconds&&window.CoreRuntimeBridge?.setLivePublishIntervalSeconds?.(seconds)===true)lastNativeSyncInterval=seconds}catch(_){}}
function render(){
  renderStationManager();const body=$('#smBody');if(!body)return;
  const card=document.createElement('div');card.className='sm-card';
  card.innerHTML='<div class="sm-label">Frecuencia de actualización</div><div class="sm-sub">Intervalos mayores usan menos datos y retrasan las actualizaciones remotas.</div><select id="smSyncInterval" class="sm-input" aria-label="Frecuencia de actualización"><option value="5">Cada 5 segundos</option><option value="10">Cada 10 segundos</option><option value="15">Cada 15 segundos</option><option value="30">Cada 30 segundos</option><option value="60">Cada 60 segundos</option><option value="120">Cada 2 minutos</option><option value="300">Cada 5 minutos</option><option value="600">Cada 10 minutos</option></select>';
  body.prepend(card);const select=card.querySelector('#smSyncInterval');select.value=String(syncIntervalSeconds());select.onchange=()=>{const value=Math.max(5,Math.min(600,Number(select.value)||5));localStorage.setItem(SYNC_INTERVAL_KEY,String(value));syncNativeInterval();requestImmediateSync()};syncNativeInterval();
  const wifiCard=document.createElement('div');wifiCard.className='sm-card';wifiCard.innerHTML='<label class="sm-label" style="display:flex;align-items:center;justify-content:space-between;gap:12px">Solo con Wi-Fi <input id="smWifiOnly" type="checkbox" aria-label="Sincronizar solo con Wi-Fi"></label><div class="sm-sub">Con datos móviles, la estación sigue registrando localmente y sincroniza al volver a conectarse por Wi-Fi.</div>';body.prepend(wifiCard);const wifiToggle=wifiCard.querySelector('#smWifiOnly');wifiToggle.checked=wifiOnly();wifiToggle.onchange=()=>{localStorage.setItem(WIFI_ONLY_KEY,String(wifiToggle.checked));syncNativeWifiOnly();requestImmediateSync()};syncNativeWifiOnly();
}
window.addEventListener('boatstation-core-ready',()=>{syncNativeInterval();syncNativeWifiOnly()});
window.addEventListener('boatstation-qr-scanned',event=>{const status=$('#smStatus');if(!status||!panel.classList.contains('open'))return;connectScannedOrEntered(event.detail?.value||'')});
let connectedClientIds=new Set(),approvedClientIds=new Set(),checkingClients=false,historySyncInProgress=false;
let lastCloudContactAt=0,lastFreshSnapshotAt=0;
function renderStationCloudStatus(){
  if(!isLocal)return;
  const status=stationCloudStatusFor(lastCloudContactAt,lastFreshSnapshotAt,connectedClientIds.size>0),dot=$('#stationCloudStatus');
  if(dot){dot.className='station-cloud-status '+status;const label=status==='green'?'Nube conectada; cliente conectado y snapshot reciente':status==='yellow'?'Nube conectada; cliente conectado, sin snapshot reciente':status==='blue'?'Nube conectada; sin cliente conectado':'Nube sin conexión reciente';dot.title=label;dot.setAttribute('aria-label',label)}
}
function markCloudContact(){lastCloudContactAt=Date.now();renderStationCloudStatus()}
function renderStationBoatName(){
  if(!isLocal)return;const label=$('#stationBoatName');if(!label)return;
  const boatId=String(localStorage.getItem('bs.boatId')||''),boatName=String(localStorage.getItem('bs.boatName')||'').trim();
  const linked=boatId&&boatId!==localStorage.getItem('bs.stationId');
  label.hidden=!linked;label.textContent=linked?'Boat: '+(boatName||boatId):'';
}
renderStationBoatName();renderStationCloudStatus();setInterval(renderStationCloudStatus,5000);
window.addEventListener('boatstation-boat-association-updated',renderStationBoatName);
window.addEventListener('storage',event=>{if(event.key==='bs.boatId'||event.key==='bs.boatName')renderStationBoatName()});

async function pollConnectedClients(){
  if(checkingClients)return;checkingClients=true;const id=identity();
  try{
    const response=await fetchTimed(`${backend}/api/station/${encodeURIComponent(id.stationId)}/clients`,{headers:{Authorization:'Bearer '+id.token},cache:'no-store'});
    if(!response.ok)throw new Error('HTTP '+response.status);
    const data=await response.json(),clients=Array.isArray(data.clients)?data.clients:[];
    markCloudContact();connectedClientIds=autoApprovedClientIds(clients);approvedClientIds=new Set(connectedClientIds);renderStationCloudStatus();
    const panel=$('#smClients');if(panel)panel.innerHTML=clients.length?clients.map((client,index)=>'<div class="sm-row"><div class="sm-main"><div class="sm-name">'+esc(client.name||('Cliente '+(index+1)))+'</div><div class="sm-sub">Conectado ahora</div></div></div>').join(''):'Ningún cliente conectado ahora';
  }catch(error){
    lastCloudContactAt=0;connectedClientIds.clear();approvedClientIds.clear();window.CoreRuntimeBridge?.cancelStationPublish?.();renderStationCloudStatus();
    const panel=$('#smClients');if(panel)panel.textContent='Sin conexión con el servidor';
    if(error?.name!=='AbortError')console.warn('Boat Station connected clients',error);
  }finally{checkingClients=false}
}
async function loadClients(){return pollConnectedClients()}
async function postSnapshot(snapshot){const id=identity();snapshot=withSnapshotIdentity(snapshot);if(typeof window.CoreRuntimeBridge?.publishStationSnapshot==='function'){window.CoreRuntimeBridge.publishStationSnapshot(JSON.stringify(snapshot));return true}const response=await fetchTimed(`${backend}/api/station/${encodeURIComponent(id.stationId)}/state`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:id.token,boatName:name(),snapshot:{telemetry:snapshot,boatName:name()}})},15000);if(!response.ok)throw new Error('HTTP '+response.status);return true}
async function reportSnapshotBackfillResult(requestId,ok,uploadedCount,error){
  try{const id=identity(),url=backend+'/api/station/'+encodeURIComponent(id.stationId)+'/snapshot-backfill/'+encodeURIComponent(requestId)+'/result';await fetchTimed(url,{method:'POST',headers:{Authorization:'Bearer '+id.token,'content-type':'application/json'},body:JSON.stringify({requestId,ok,uploadedCount,error}),cache:'no-store'},15000)}catch(e){console.warn('Boat Station snapshot backfill result',e)}
}
async function uploadSnapshotHistory(hours,{skipConfirm=false,requestId=''}={}){
  const bridge=window.CoreRuntimeBridge;
  if(typeof bridge?.getLocalSnapshotSummary!=='function'||typeof bridge?.getLocalSnapshotPage!=='function')throw new Error('El historial local de snapshots no está disponible en este dispositivo.');
  const all=hours>=168,summary=JSON.parse(bridge.getLocalSnapshotSummary(hours)||'{}'),count=Math.max(0,Number(summary.count)||0),bytes=Math.max(0,Number(summary.bytes)||0),label=all?'toda la base activa (hasta 7 días)':'las últimas 24 horas';
  if(!count){if(!skipConfirm)alert('Todavía no hay snapshots locales para sincronizar. Se acumulan desde que se instala la 1.2.238.');if(requestId)await reportSnapshotBackfillResult(requestId,true,0,'No hay snapshots locales en este rango.');return false}
  if(!skipConfirm&&!confirm('Se enviarán '+count.toLocaleString()+' snapshots completos de '+label+' ('+Math.ceil(bytes/1024).toLocaleString()+' KB aproximados) a Cloudflare, en tandas. El cliente seguirá viendo solo el estado actual. ¿Continuar?'))return false;
  const id=identity(),ids=snapshotIdentity(),cutoff=Date.now()-hours*60*60*1000;let cursor=Math.max(cutoff,Number(summary.oldest)||cutoff)-1,uploaded=0;const status=$('#smCloudSyncStatus');
  try{
    while(true){
      const page=JSON.parse(bridge.getLocalSnapshotPage(cursor,500)||'{}'),rows=(Array.isArray(page.snapshots)?page.snapshots:[]).filter(row=>Number(row.time)>=cutoff).map(row=>({...row,boatId:row.boatId||ids.boatId||id.stationId,stationId:row.stationId||ids.stationId||id.stationId}));
      if(!rows.length)break;
      for(let offset=0;offset<rows.length;){
        let batch=rows.slice(offset,Math.min(rows.length,offset+500)),body=JSON.stringify({boatId:ids.boatId||id.stationId,stationId:id.stationId,snapshots:batch});
        while(new TextEncoder().encode(body).byteLength>900*1024&&batch.length>1){batch=batch.slice(0,Math.ceil(batch.length/2));body=JSON.stringify({boatId:ids.boatId||id.stationId,stationId:id.stationId,snapshots:batch})}
        if(new TextEncoder().encode(body).byteLength>1024*1024)throw new Error('Una muestra supera el límite de transferencia del servidor.');
        const response=await fetchTimed(`${backend}/api/station/${encodeURIComponent(id.stationId)}/snapshots`,{method:'POST',headers:{'content-type':'application/json',Authorization:'Bearer '+id.token},body},30000);
        if(!response.ok)throw new Error('HTTP '+response.status);
        uploaded+=batch.length;offset+=batch.length;cursor=Number(batch[batch.length-1].time)||cursor;
        if(status)status.textContent='Sincronizando '+label+': '+uploaded.toLocaleString()+' / '+count.toLocaleString();
      }
      cursor=Math.max(cursor,Number(page.next)||cursor);
      if(page.done)break;
    }
    if(status)status.textContent=label+' sincronizados ('+uploaded.toLocaleString()+' snapshots).';if(requestId)await reportSnapshotBackfillResult(requestId,true,uploaded,'');return true;
  }catch(error){
    if(status)status.textContent='Sincronización parcial ('+uploaded.toLocaleString()+' de '+count.toLocaleString()+'). Tocá el mismo botón para reintentar; Cloudflare identifica cada muestra por su hora y no duplica filas.';
    console.warn('Boat Station snapshot history upload',error);if(requestId)await reportSnapshotBackfillResult(requestId,false,uploaded,error?.message||'fallo de sincronización');return false;
  }
}
async function manualHistorySync(hours){if(historySyncInProgress)return;historySyncInProgress=true;try{await uploadSnapshotHistory(hours)}catch(error){const status=$('#smCloudSyncStatus');if(status)status.textContent='No se pudo sincronizar: '+(error?.message||error);console.warn('Boat Station manual history sync',error)}finally{historySyncInProgress=false}}
function ensureCloudSyncCard(){const body=$('#smBody');if(!isLocal||!body||$('#smCloudSyncCard'))return;const card=document.createElement('div');card.className='sm-card';card.id='smCloudSyncCard';card.innerHTML='<div class="sm-label">Sincronización con Cloudflare</div><div class="sm-sub">Snapshots completos cada 5 segundos, guardados localmente por 7 días. Al conectarse un cliente se transmiten automáticamente solo los módulos instalados. El cliente ve solo datos actuales.</div><div class="sm-actions" style="margin-top:8px"><button id="smCloudSync24h" class="sm-btn">Sincronizar 24 h</button><button id="smCloudSyncAll" class="sm-btn">Sincronizar todo (7 días)</button></div><div id="smCloudSyncStatus" class="sm-sub" style="margin-top:8px">Sin envío histórico automático.</div>';body.appendChild(card);$('#smCloudSync24h').onclick=()=>manualHistorySync(24);$('#smCloudSyncAll').onclick=()=>manualHistorySync(168)}
const cloudSyncPanelObserver=new MutationObserver(ensureCloudSyncCard);cloudSyncPanelObserver.observe($('#smBody'),{childList:true});
async function sendRemoteCommand(command,payload=null){if(isLocal)return false;const a=active();if(!a)return false;try{const r=await fetchTimed(`${backend}/api/station/${encodeURIComponent(a.stationId)}/commands`,{method:'POST',headers:{Authorization:'Bearer '+a.token,'content-type':'application/json'},body:JSON.stringify({command,payload}),cache:'no-store'},7000);if(r.ok){requestImmediateSync();return true}}catch(e){console.warn('Boat Station command',e)}return false}window.BoatStationRemoteCommand={send:sendRemoteCommand};
// Remote speech runs on the server Core so it keeps Boat Station's configured alarm voice.
let pendingTtsText=null;window.addEventListener('boatstation-tts-voices',()=>{if(pendingTtsText===null)return;const text=pendingTtsText;pendingTtsText=null;window.CoreBridge?.speak?.(text)});function dispatchCoreCommand(command,payload){if(command==='station.live.interval'){const seconds=Number(payload?.intervalSeconds);if(![5,10,30,60].includes(seconds))return false;try{return window.CoreRuntimeBridge?.setSyncIntervalSeconds?.(seconds)===true}catch(_){return false}}if(command==='audio.tts.speak'){const text=String(payload?.text||'').trim(),bridge=window.CoreBridge;if(!text||text.length>500||typeof bridge?.speak!=='function')return false;if(typeof bridge.isTtsReady==='function'&&!bridge.isTtsReady())pendingTtsText=text;else bridge.speak(text);return true}if(window.BoatStation?.executeBoatStatusCommand?.(command,payload))return true;if(window.BoatStationDiagnostics?.executeRemoteCommand?.(command,payload))return true;if(window.BoatStationSystem?.executeRemoteCommand?.(command,payload))return true;window.BoatStationGpsState?.executeRemoteCommand?.(command,payload);return window.BoatStationBatteryState?.executeRemoteCommand?.(command,payload)===true}
async function reportBatteryCsvExportError(requestId,message){
  try{
    const id=identity(),url=`${backend}/api/station/${encodeURIComponent(id.stationId)}/exports/${encodeURIComponent(requestId)}/error`;
    await fetchTimed(url,{method:'POST',headers:{Authorization:'Bearer '+id.token,'content-type':'application/json'},body:JSON.stringify({message}),cache:'no-store'},10000)
  }catch(error){console.warn('Boat Station battery export error report',error)}
}
async function uploadBatteryDiagnosticsCsv(detail){
  const requestId=String(detail?.requestId||'');
  if(!/^[A-Za-z0-9-]{16,64}$/.test(requestId))return;
  const id=identity(),root=`${backend}/api/station/${encodeURIComponent(id.stationId)}/exports/${encodeURIComponent(requestId)}`;
  try{
    if(!detail.ok)throw new Error('El teléfono no pudo generar el CSV.');
    const size=Math.max(0,Number(detail.size)||0),chunkSize=48*1024;
    let offset=0,index=0;
    while(offset<size){
      const encoded=window.StorageBridge?.readRemoteBatteryDiagnosticsCsvChunk?.(requestId,offset,chunkSize);
      if(!encoded)throw new Error('No se pudo leer un bloque del archivo en el teléfono.');
      const binary=atob(encoded),bytes=new Uint8Array(binary.length);
      for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
      const response=await fetchTimed(root+`/chunks/${index}`,{method:'POST',headers:{Authorization:'Bearer '+id.token,'content-type':'application/octet-stream'},body:bytes,cache:'no-store'},30000);
      if(!response.ok)throw new Error('El servidor rechazó el bloque '+(index+1)+'.');
      offset+=bytes.length;index++;
      window.dispatchEvent(new CustomEvent('boatstation-diagnostics-csv-progress',{detail:{requestId,uploaded:offset,total:size}}));
    }
    const response=await fetchTimed(root+'/complete',{method:'POST',headers:{Authorization:'Bearer '+id.token,'content-type':'application/json'},body:JSON.stringify({chunkCount:index,size}),cache:'no-store'},15000);
    if(!response.ok)throw new Error('No se pudo confirmar el archivo en el Dashboard.');
  }catch(error){
    console.warn('Boat Station battery CSV upload',error);
    await reportBatteryCsvExportError(requestId,error?.message||'Falló la transferencia del CSV.');
  }finally{
    window.StorageBridge?.finishRemoteBatteryDiagnosticsExport?.(requestId);
  }
}
window.addEventListener('boatstation-diagnostics-csv-ready',event=>{uploadBatteryDiagnosticsCsv(event.detail)});
async function uploadBatteryDiagnosticsQuery(detail){
  const requestId=String(detail?.requestId||'');
  if(!/^[A-Za-z0-9-]{16,64}$/.test(requestId))return;
  const id=identity(),url=`${backend}/api/station/${encodeURIComponent(id.stationId)}/diagnostics/${encodeURIComponent(requestId)}/result`;
  try{
    const response=await fetchTimed(url,{method:'POST',headers:{Authorization:'Bearer '+id.token,'content-type':'application/json'},body:JSON.stringify({ok:!!detail.ok,result:detail.result||{}}),cache:'no-store'},15000);
    if(!response.ok)throw new Error('El servidor no aceptó el resultado de lectura nativa (HTTP '+response.status+').');
  }catch(error){console.warn('Boat Station native diagnostics query',error)}
}
window.addEventListener('boatstation-diagnostics-query-ready',event=>{uploadBatteryDiagnosticsQuery(event.detail)});
async function consumeCommands(){
  const id=identity();
  try{
    const r=await fetchTimed(`${backend}/api/station/${encodeURIComponent(id.stationId)}/commands`,{headers:{Authorization:'Bearer '+id.token},cache:'no-store'},7000);
    if(!r.ok)return;
    markCloudContact();const d=await r.json(),items=d.commands||[];
    for(const item of items){
      if(item.command==='station.snapshots.backfill'){
        const payload=item.payload||{},hours=Number(payload.hours),requestId=String(payload.requestId||item.id||'');
        await uploadSnapshotHistory(hours,{skipConfirm:true,requestId});
        continue;
      }
      const handled=dispatchCoreCommand(item.command,item.payload);
      if(item.command==='battery.diagnostics.exportCsv'&&!handled)await reportBatteryCsvExportError(item.payload?.requestId,'La estación no tiene disponible el registro diagnóstico de batería.');
    }
    return items.length;
  }catch(e){if(e?.name!=='AbortError')console.warn('Boat Station command poll',e);return 0}
}
let syncTimer=0,syncRunning=false,syncRequested=false,paused=false,syncFailures=0;
function wifiNetworkAllowed(){if(!wifiOnly())return true;if(isLocal&&typeof window.CoreRuntimeBridge?.publishStationSnapshot==='function')return true;return String(navigator.connection?.type||'').toLowerCase()==='wifi'}
async function publishOnce(){
  const outgoing=window.BoatStationDataSync?.exportLiveSnapshot?.()||window.BoatStationDataSync?.exportSnapshot?.()||{},requestedSampleTime=Number(outgoing.time)||Date.now();
  await postSnapshot(outgoing);
  try{
    const id=identity(),response=await fetchTimed(`${backend}/api/station/${encodeURIComponent(id.stationId)}/state`,{headers:{Authorization:'Bearer '+id.token},cache:'no-store'},7000);
    if(!response.ok)throw new Error('HTTP '+response.status);
    const record=await response.json();
    markCloudContact();
    if(snapshotAckIsFresh(record,requestedSampleTime))lastFreshSnapshotAt=Date.now();
  }catch(error){if(error?.name!=='AbortError')console.warn('Boat Station snapshot status',error)}finally{renderStationCloudStatus()}
}
async function pollOnce(){const boatId=localStorage.getItem('bs.boatId'),boatToken=localStorage.getItem('bs.boat.clientToken');if(!isLocal&&boatId&&boatToken){const response=await fetchTimed(`${backend}/api/boat/${encodeURIComponent(boatId)}/state`,{headers:{Authorization:'Bearer '+boatToken},cache:'no-store'},7000);if(!response.ok)throw new Error(`HTTP ${response.status}`);const raw=await response.text();window.BoatStationReceivedBytes.add(raw);const data=JSON.parse(raw),source=(Array.isArray(data.stations)?data.stations:[]).find(item=>item?.telemetry);if(source?.telemetry){window.BoatStationDataSync?.applySnapshot?.(source.telemetry);window.BoatStationRemoteUI?.markUpdated?.(source.telemetry.time);document.documentElement.classList.remove('bs-remote');$('#remoteLanding')?.remove()}return}const a=active();if(!a){window.CoreRuntimeBridge?.clearRemoteClient?.();return}let clientId=localStorage.getItem('bs.remote.clientId');if(!clientId){clientId='web-'+Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem('bs.remote.clientId',clientId)}if(typeof window.CoreRuntimeBridge?.configureRemoteClient==='function'&&typeof window.CoreRuntimeBridge?.getLatestRemoteState==='function'){window.CoreRuntimeBridge.configureRemoteClient(a.stationId,a.token,backend,name(),clientId);const raw=window.CoreRuntimeBridge.getLatestRemoteState();if(raw){const d=JSON.parse(raw);if(d.snapshot?.telemetry){window.BoatStationDataSync?.applySnapshot?.(d.snapshot.telemetry);window.BoatStationRemoteUI?.markUpdated?.(d.snapshot.telemetry.time);document.documentElement.classList.remove('bs-remote');$('#remoteLanding')?.remove()}}return}const r=await fetchTimed(`${backend}/api/station/${encodeURIComponent(a.stationId)}/state?clientId=${encodeURIComponent(clientId)}&clientName=${encodeURIComponent(name())}`,{headers:{Authorization:'Bearer '+a.token},cache:'no-store'},7000);if(!r.ok)throw new Error(`HTTP ${r.status}`);const raw=await r.text();window.BoatStationReceivedBytes.add(raw);const d=JSON.parse(raw);if(d.snapshot?.telemetry){window.BoatStationDataSync?.applySnapshot?.(d.snapshot.telemetry);window.BoatStationRemoteUI?.markUpdated?.(d.snapshot.telemetry.time);document.documentElement.classList.remove('bs-remote');$('#remoteLanding')?.remove()}}
function liveClientConnected(){return [...approvedClientIds].some(id=>connectedClientIds.has(id))}
function syncDelay(){if(!navigator.onLine)return 10000;if(syncFailures>0)return Math.min(30000,2000*Math.pow(2,Math.min(syncFailures-1,4)));if(syncRequested)return 100;if(isLocal)return liveClientConnected()?5000:10000;syncNativeInterval();return syncIntervalSeconds()*1000}
async function syncCycle(){if(paused||syncRunning)return;const nativeTransport=isLocal?typeof window.CoreRuntimeBridge?.publishStationSnapshot==='function':typeof window.CoreRuntimeBridge?.configureRemoteClient==='function';if(!wifiNetworkAllowed()){if(isLocal){connectedClientIds.clear();approvedClientIds.clear();window.CoreRuntimeBridge?.cancelStationPublish?.()}syncRequested=false;syncTimer=setTimeout(syncCycle,10000);return}syncRunning=true;try{if(!navigator.onLine&&!nativeTransport)syncFailures=Math.min(syncFailures+1,5);else{if(isLocal){await syncStationClientCycle({pollConnectedClients,hasLiveClient:liveClientConnected,publishOnce,cancelPublish:()=>window.CoreRuntimeBridge?.cancelStationPublish?.(),consumeCommands})}else await pollOnce();syncFailures=0}}catch(e){syncFailures=Math.min(syncFailures+1,5);if(e?.name!=='AbortError')console.warn('Boat Station sync; reintentando',e)}finally{syncRunning=false;const delay=syncDelay();syncRequested=false;if(!paused)syncTimer=setTimeout(syncCycle,delay)}}
function requestImmediateSync(){syncRequested=true;if(paused)paused=false;if(!syncRunning){clearTimeout(syncTimer);syncTimer=setTimeout(syncCycle,0)}}
function pauseSync(){paused=true;clearTimeout(syncTimer);syncTimer=0}
function resumeSync(){if(!paused&&!syncTimer&&!syncRunning){syncTimer=setTimeout(syncCycle,0);return}paused=false;requestImmediateSync()}
ensureMenu();new MutationObserver(ensureMenu).observe(document.documentElement,{childList:true,subtree:true});
if(isLocal)restoreBoatAssociation();

window.addEventListener('pagehide',pauseSync);
window.addEventListener('pageshow',resumeSync);
window.addEventListener('online',()=>{syncFailures=0;resumeSync()});
navigator.connection?.addEventListener?.('change',requestImmediateSync);
syncCycle();
function captureLocalSnapshot(){if(!isLocal)return;try{const snapshot=window.BoatStationDataSync?.exportLiveSnapshot?.();if(snapshot&&typeof window.CoreRuntimeBridge?.recordLocalSnapshot==='function')window.CoreRuntimeBridge.recordLocalSnapshot(JSON.stringify(withSnapshotIdentity(snapshot)))}catch(error){console.warn('Boat Station local snapshot',error)}setTimeout(captureLocalSnapshot,5000)}
captureLocalSnapshot();
