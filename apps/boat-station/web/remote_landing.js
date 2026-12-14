(function(){
  const params=new URLSearchParams(location.search);
  if(params.get('view')==='sensors')return;
  const isLocal=window.BoatStationRuntime?.isServer()??(params.get('mode')==='station'||!!window.CoreBridge||!!window.BoatStationCore||!!window.NativeBridge);
  if(isLocal)return;
  const isNative=window.BoatStationRuntime?.isNative?.()===true;

  document.documentElement.classList.add('bs-remote');
  const backend='https://boat-station-backend.ezequielpanza.workers.dev';
  const norm=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,16);
  const pretty=v=>(norm(v).match(/.{1,4}/g)||[]).join('-');
  const stations=()=>{try{const a=JSON.parse(localStorage.getItem('bs.remote.stations')||'[]');return Array.isArray(a)?a:[]}catch{return[]}};
  const active=()=>{const a=stations(),id=localStorage.getItem('bs.remote.activeStation');return a.find(x=>x.stationId===id)||a[0]||null};
  const apkVersion=async()=>{try{const r=await fetch('/APK_VERSION?v='+Date.now(),{cache:'no-store',headers:{'Cache-Control':'no-cache'}});if(!r.ok)return'';return (await r.text()).trim()}catch{return''}};

  let installPrompt=null;
  const standalone=()=>window.matchMedia?.('(display-mode: standalone)')?.matches||window.navigator.standalone===true;
  const installBar=document.createElement('div');
  installBar.id='remoteInstallBar';
  installBar.className='remote-install-bar';
  installBar.innerHTML='<span>Instalá Boat Station Remote</span><div class="remote-install-actions"><button type="button" id="remoteInstallBtn">Instalar</button><button type="button" id="remoteInstallDismiss">Omitir</button></div>';
  const installBtn=installBar.querySelector('#remoteInstallBtn');
  const dismissBtn=installBar.querySelector('#remoteInstallDismiss');
  const hideInstall=()=>installBar.classList.remove('show');
  const showInstall=()=>{if(!standalone()&&installPrompt)installBar.classList.add('show')};
  document.body.appendChild(installBar);
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;showInstall()});
  window.addEventListener('appinstalled',()=>{installPrompt=null;hideInstall()});
  dismissBtn.onclick=()=>hideInstall();
  installBtn.onclick=async()=>{
    if(!installPrompt)return;
    hideInstall();
    try{await installPrompt.prompt();await installPrompt.userChoice}catch(_){}
    installPrompt=null;
  };
  if(standalone())hideInstall();

  if(active()){document.documentElement.classList.remove('bs-remote');return;}

  const gate=document.createElement('div');gate.id='remoteLanding';
  gate.innerHTML='<div class="rl-card"><img class="rl-logo" src="./icon.png" alt="Boat Station"><h1>Boat Station Remote</h1><p class="rl-intro">'+(isNative?'Este teléfono está en modo cliente. Vinculalo a un Boat con una invitación del Dashboard.':'Accedé a Boat Station desde la web o instalá la app Android para convertir un teléfono en la estación del barco.')+'</p>'+(isNative?'<button class="rl-mode" id="rlUseServer" type="button">Usar este teléfono como servidor</button>':'<button class="rl-apk" id="rlApk" type="button">Descargar Boat Station APK</button>')+'<div class="rl-separator"><span>Vincular al Boat</span></div><p class="rl-pair-copy">Escaneá o ingresá el código BSI1 de invitación generado desde Dashboard.</p><input id="rlCode" maxlength="300" placeholder="BSI1.…" autocomplete="one-time-code"><button id="rlConnect" type="button">Vincular al Boat</button><button id="rlScan" type="button">Escanear invitación</button><div class="rl-status" id="rlStatus"></div><details class="rl-legacy"><summary>Compatibilidad legacy: vincular una estación</summary><p>Este vínculo no asocia un Boat. Usalo solo para estaciones antiguas.</p><input id="rlLegacyCode" maxlength="19" placeholder="XXXX-XXXX-XXXX-XXXX"><button id="rlLegacyConnect" type="button">Vincular estación legacy</button></details></div>';
  document.body.appendChild(gate);
  const input=gate.querySelector('#rlCode'),status=gate.querySelector('#rlStatus'),apkBtn=gate.querySelector('#rlApk'),scanBtn=gate.querySelector('#rlScan');
  gate.querySelector('#rlUseServer')?.addEventListener('click',()=>window.BoatStationRuntime?.setRole?.('server'));
  if(!window.BoatStationRuntime?.isNative())scanBtn.hidden=true;
  scanBtn.onclick=()=>{status.textContent='Apuntá al QR de invitación del Boat generado por Dashboard.';try{window.NativeToolsBridge?.scanQr?.()}catch{status.textContent='No se pudo iniciar el escáner'}};
  const parseInvite=value=>{try{const payload=JSON.parse(value);if(payload?.type==='boat-invite'&&typeof payload.code==='string')return{code:payload.code,role:payload.role}}catch{}const code=String(value||'').trim();return code.startsWith('BSI1.')?{code}:null};
  const redeem=async value=>{const invite=parseInvite(value);if(!invite)throw new Error('Ingresá un código BSI1 válido.');if(invite.role&&invite.role!=='client')throw new Error('Esta invitación no es para vincular un cliente.');status.textContent='Canjeando invitación…';const clientId=localStorage.getItem('bs.remote.clientId')||('web-'+Math.random().toString(36).slice(2)+Date.now().toString(36));localStorage.setItem('bs.remote.clientId',clientId);const response=await fetch(`${backend}/api/boat/invites/redeem`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:invite.code,role:'client',clientId,clientName:localStorage.getItem('bs.stationName')||'Boat Station Client'}),cache:'no-store'});const result=await response.json().catch(()=>({}));if(!response.ok||!result.ok)throw new Error(result.error||`No se pudo vincular (HTTP ${response.status}).`);if(result.role!=='client'||!result.clientToken||!result.clientId||!/^[A-Za-z0-9_-]{1,120}$/.test(String(result.boatId||'')))throw new Error('Respuesta de asociación inválida.');localStorage.setItem('bs.boatId',result.boatId);localStorage.setItem('bs.boat.clientId',result.clientId);localStorage.setItem('bs.boat.clientToken',result.clientToken);localStorage.setItem('bs.boat.clientExpiresAt',String(Number(result.expiresAt)||0));location.reload()};
  window.addEventListener('boatstation-qr-scanned',event=>{if(!document.getElementById('remoteLanding'))return;event.stopImmediatePropagation();input.value=String(event.detail?.value||'');gate.querySelector('#rlConnect').click()});
  if(apkBtn){let apkHref='/BoatStation.apk';apkVersion().then(v=>{if(v){apkBtn.textContent=`Descargar Boat Station APK ${v}`;apkHref=`/BoatStation-${v}.apk`}});apkBtn.onclick=()=>{window.location.href=apkHref};}
  gate.querySelector('#rlConnect').onclick=()=>redeem(input.value).catch(error=>status.textContent=error.message||'No se pudo vincular');
  gate.querySelector('#rlLegacyConnect').onclick=()=>{if(!confirm('Esto vincula una estación legacy, no un Boat. ¿Continuar?'))return;const code=norm(gate.querySelector('#rlLegacyCode').value);if(code.length!==16){status.textContent='Ingresá los 16 caracteres';return}const row={stationId:'bs-'+code,token:'pc-'+code,name:'Estación legacy'};localStorage.setItem('bs.remote.stations',JSON.stringify([row]));localStorage.setItem('bs.remote.activeStation',row.stationId);location.reload()};
})();
