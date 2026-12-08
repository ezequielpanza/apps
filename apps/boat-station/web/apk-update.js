(function(){
  if(window.BoatStationApkUpdate)return;
  const params=new URLSearchParams(location.search);
  const isCore=params.get('mode')==='station'||!!window.CoreBridge||!!window.BoatStationCore||!!window.NativeBridge;
  if(!isCore)return;

  const RELEASE_BASE='https://boat-station.pages.dev';
  const VERSION_URL=RELEASE_BASE+'/apk-release.json';
  let installed='';
  let latest='';
  let apkSha='';
  let downloadUrl='';
  function apkUrl(version=latest){
    const target=String(version||'').trim();
    if(!/^\d+\.\d+\.\d+$/.test(target))return '';
    let url;
    try{url=new URL(downloadUrl||('/BoatStation-'+target+'.apk'),RELEASE_BASE)}catch(_){return ''}
    if(url.protocol!=='https:'||url.origin!==RELEASE_BASE||url.pathname!=='/BoatStation-'+target+'.apk')return '';
    if(apkSha)url.searchParams.set('sha256',apkSha);
    return url.href;
  }
  let available=false;
  let checking=false;
  let checkPromise=null;
  let lastCheck=0;
  let downloadState='';
  let installError='';
  let downloadPoll=0;
  let downloadPendingSince=0;

  function parts(v){return String(v||'').trim().split('.').map(x=>parseInt(x,10)||0)}
  function newer(a,b){
    const aa=parts(a),bb=parts(b),n=Math.max(aa.length,bb.length);
    for(let i=0;i<n;i++){const x=aa[i]||0,y=bb[i]||0;if(x!==y)return x>y}
    return false;
  }
  function escapeHtml(value){return String(value||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]))}
  function menuInner(){return document.querySelector('#menuSheet .sheet-inner')}
  function removeRow(){document.querySelectorAll('[data-core-apk-update]').forEach(el=>el.remove())}
  function nativeDownloadState(){
    try{
      if(typeof window.CoreBridge?.getApkDownloadState!=='function')return '';
      return String(window.CoreBridge.getApkDownloadState()||'');
    }catch(_){return ''}
  }
  function nativeDownloadedVersion(){
    try{return String(window.CoreBridge?.getApkDownloadVersion?.()||'').trim()}catch(_){return ''}
  }
  function nativeDownloadedSha(){
    try{return String(window.CoreBridge?.getApkDownloadSha?.()||'').trim().toLowerCase()}catch(_){return ''}
  }
  function nativeStartApkDownload(url,version){
    if(typeof window.CoreBridge?.getApkDownloadSha==='function')return window.CoreBridge.startApkDownload(url,version,apkSha);
    return window.CoreBridge.startApkDownload(url,version);
  }
  function syncNativeDownloadState(){
    const state=nativeDownloadState();
    if(!state)return;
    if(state==='downloading'){downloadPendingSince=0;setDownloadState('downloading');return}
    if(state==='pending'){if(!downloadPendingSince)downloadPendingSince=Date.now();if(Date.now()-downloadPendingSince>=20000){installError='Android no inició la descarga. Revisá la conexión y tocá Reintentar.';setDownloadState('error')}else setDownloadState('waiting');return}
    downloadPendingSince=0;
    if(state==='paused'||state.startsWith('paused-')){installError=state==='paused-wifi'?'Android dejó la descarga en pausa esperando Wi-Fi.':state==='paused-network'?'Android dejó la descarga en pausa porque no hay conexión.':'Android pausó la descarga mientras espera reintentar.';setDownloadState('error');return}
    if(state.startsWith('failed')){installError=state==='failed-space'?'No hay espacio libre suficiente para descargar la APK.':state==='failed-storage'?'Android no puede acceder al almacenamiento del dispositivo.':state==='failed-network'?'Falló la conexión durante la descarga. Revisá la red y tocá Reintentar.':'La descarga falló. Revisá la conexión y tocá Reintentar.';setDownloadState('error');return}
    if(state==='ready'){
      const downloaded=nativeDownloadedVersion();
      if(latest&&downloaded&&(newer(latest,downloaded)||(latest===downloaded&&apkSha&&nativeDownloadedSha()!==apkSha))){setDownloadState('');return}
      setDownloadState('ready');return;
    }
    if(state==='none'&&['starting','waiting','downloading','installing','ready'].includes(downloadState))setDownloadState('');
  }
  function setDownloadState(state){
    if(downloadState===state)return;
    downloadState=state;
    render();
    clearInterval(downloadPoll);
    downloadPoll=0;
    if(state==='starting'||state==='downloading'||state==='waiting')downloadPoll=setInterval(syncNativeDownloadState,1000);
  }
  function stateDetail(){
    if(downloadState==='starting')return'Preparando descarga…';
    if(downloadState==='downloading')return'Descargando…';
    if(downloadState==='waiting')return'Android está preparando la descarga…';
    if(downloadState==='legacy-downloading')return'Descargando en Android…';
    if(downloadState==='ready')return'Descarga completa · tocá Instalar';
    if(downloadState==='legacy-ready')return'Descarga iniciada · tocá Instalar';
    if(downloadState==='legacy-opening'||downloadState==='installing')return'Abriendo el instalador de Android…';
    if(downloadState==='error')return installError||'No se pudo descargar · tocá para reintentar';
    return'Última versión disponible';
  }
  function buttonLabel(defaultLabel){
    if(downloadState==='starting'||downloadState==='downloading'||downloadState==='legacy-downloading')return'Descargando…';
    if(downloadState==='waiting')return'En espera…';
    if(downloadState==='ready'||downloadState==='legacy-ready')return'Instalar';
    if(downloadState==='legacy-opening'||downloadState==='installing')return'Abriendo…';
    if(downloadState==='error')return'Reintentar';
    return defaultLabel;
  }
  function launchLegacyDownload(url,installing){
    setDownloadState(installing?'legacy-opening':'legacy-downloading');
    try{
      if(window.CoreRuntimeBridge&&typeof window.CoreRuntimeBridge.downloadApk==='function'){
        const started=window.CoreRuntimeBridge.downloadApk(url,latest);
        if(started!==false)return true;
      }
    }catch(_){}
    try{
      if(window.CoreBridge&&typeof window.CoreBridge.downloadApk==='function'){
        window.CoreBridge.downloadApk(url);
        return true;
      }
    }catch(_){}
    try{window.open(url,'_system');return true}
    catch(_){setDownloadState('error');return false}
  }
  function download(version,ask){
    ask=!!ask;
    if(ask&&!window.confirm(version?'Descargar Boat Station '+version+'?':'Descargar la última versión de Boat Station?'))return false;
    if(!available){setDownloadState('error');return false}
    const targetVersion=String(version||latest||'').trim();
    const targetUrl=apkUrl(targetVersion);
    if(!targetUrl){setDownloadState('error');return false;}
    if(downloadState==='ready'||downloadState==='legacy-ready'){
      const downloaded=nativeDownloadedVersion();
      if(downloadState==='ready'&&latest&&downloaded&&(newer(latest,downloaded)||(latest===downloaded&&apkSha&&nativeDownloadedSha()!==apkSha))){
        setDownloadState('');
      }else if(typeof window.CoreBridge?.installDownloadedApk==='function'){
        try{
          const started=window.CoreBridge.installDownloadedApk();
          if(started!==false){setDownloadState('installing');return true}
        }catch(_){}
        setDownloadState('ready');return false;
      }else{
        return launchLegacyDownload(targetUrl,true);
      }
    }
    installError='';downloadPendingSince=0;setDownloadState('starting');
    try{
      if(typeof window.CoreBridge?.startApkDownload==='function'){
        const started=nativeStartApkDownload(targetUrl,targetVersion);
        if(started!==false){setDownloadState('downloading');syncNativeDownloadState();return true}
        return launchLegacyDownload(targetUrl,false);
      }
    }catch(_){return launchLegacyDownload(targetUrl,false)}
    return launchLegacyDownload(targetUrl,false);
  }
  function render(){
    const staticRow=document.querySelector('[data-server-apk-download]');
    const status=staticRow?.querySelector('small');
    const staticButton=staticRow?.querySelector('[data-server-apk-button]');
    const blocked=!available||downloadState==='starting'||downloadState==='waiting'||downloadState==='downloading'||downloadState==='legacy-downloading'||downloadState==='installing'||downloadState==='legacy-opening';
    if(status)status.textContent='Instalada: '+(installed||'desconocida')+' · Disponible: '+(latest||'consultando…')+(downloadState?' · '+stateDetail():'');
    if(staticButton){staticButton.textContent=buttonLabel('Descargar Última Versión');if(available&&!blocked){staticButton.href=apkUrl();staticButton.download='BoatStation-'+latest+'.apk';staticButton.removeAttribute('aria-disabled')}else{staticButton.removeAttribute('href');staticButton.setAttribute('aria-disabled','true')}}
    if(!available){removeRow();if(staticRow)staticRow.hidden=false;if(status)status.textContent='Descarga no disponible · verificá la conexión e intentá de nuevo';if(staticButton){staticButton.removeAttribute('href');staticButton.setAttribute('aria-disabled','true')}return}
    if(!installed||!latest){removeRow();if(staticRow)staticRow.hidden=false;return}
    const updateAvailable=newer(latest,installed);
    if(staticRow)staticRow.hidden=updateAvailable;
    if(!updateAvailable){removeRow();if(status)status.textContent='Instalada: '+installed+' · Disponible: '+latest+' · Ya tenés la última versión';if(staticButton){staticButton.textContent='Última versión instalada';staticButton.removeAttribute('href');staticButton.setAttribute('aria-disabled','true')}return;}
    const inner=menuInner();if(!inner)return;
    let row=inner.querySelector('[data-core-apk-update]');
    if(!row){
      row=document.createElement('div');row.className='option remote-apk-row';row.dataset.coreApkUpdate='1';
      row.style.display='flex';row.style.alignItems='center';row.style.justifyContent='space-between';row.style.gap='12px';
      row.innerHTML='<span style="min-width:0;flex:1"><span data-apk-heading></span><br><small class="sub" data-apk-detail></small></span><a class="btn" data-core-apk-download></a>';
      const title=inner.querySelector('h3');if(title&&title.nextSibling)inner.insertBefore(row,title.nextSibling);else inner.appendChild(row);
    }
    const heading=row.querySelector('[data-apk-heading]'),detail=row.querySelector('[data-apk-detail]'),button=row.querySelector('[data-core-apk-download]');
    if(heading)heading.textContent='Nueva versión '+latest;
    if(detail)detail.textContent='Instalada: '+installed+' · Disponible: '+latest+(downloadState?' · '+stateDetail():'');
    if(button){button.textContent=buttonLabel('Descargar');if(available&&!blocked){button.href=apkUrl(latest);button.download='BoatStation-'+latest+'.apk';button.removeAttribute('aria-disabled')}else{button.removeAttribute('href');button.setAttribute('aria-disabled','true')}}

  }
  async function check(force){
    force=!!force;
    const now=Date.now();
    if(checking)return checkPromise||latest;
    if(!force&&now-lastCheck<5*60*1000)return latest;
    checking=true;lastCheck=now;
    const request=(async()=>{
      try{
        const response=await fetch(VERSION_URL+'?v='+now,{cache:'no-store',headers:{'Cache-Control':'no-cache'}});
        if(!response.ok)throw new Error('release unavailable');
        const info=await response.json();
        if(!info||info.available!==true||!/^\d+\.\d+\.\d+$/.test(info.version||'')||!/^[a-f0-9]{64}$/i.test(info.sha256||''))throw new Error('release not ready');
        const candidate=new URL(info.downloadUrl||('/BoatStation-'+info.version+'.apk'),RELEASE_BASE);
        if(candidate.protocol!=='https:'||candidate.origin!==RELEASE_BASE||candidate.pathname!=='/BoatStation-'+info.version+'.apk')throw new Error('release URL invalid');
        latest=info.version;apkSha=info.sha256;downloadUrl=candidate.href;available=true;render();syncNativeDownloadState()
      }catch(_){available=false;render()}
      return latest;
    })();
    checkPromise=request;
    try{return await request}
    finally{checking=false;if(checkPromise===request)checkPromise=null}
  }
  function capture(value){
    // A client's phone telemetry comes from the server, not the installed client APK.
    // The native bridge is authoritative whenever it is available.
    if(window.BoatStationRuntime?.isClient?.()||typeof window.CoreBridge?.getApkVersion==='function')return;
    const version=String(value?.version||value?.apkVersion||'').trim();
    if(!version)return;
    if(version===installed)return;
    installed=version;render();check(true);
  }
  function wrapPhone(){
    const api=window.BoatStation;if(!api||typeof api.updatePhone!=='function')return false;
    if(api.updatePhone.__apkUpdateWrapped)return true;
    const original=api.updatePhone;
    function wrapped(value){capture(value);return original.call(api,value)}
    wrapped.__apkUpdateWrapped=true;api.updatePhone=wrapped;return true;
  }
  try{if(window.CoreBridge&&typeof CoreBridge.getApkVersion==='function')installed=String(CoreBridge.getApkVersion()||'').trim()}catch(_){}
  if(!wrapPhone()){const timer=setInterval(()=>{if(wrapPhone())clearInterval(timer)},50);setTimeout(()=>clearInterval(timer),10000)}
  document.getElementById('menuBtn')?.addEventListener('click',()=>{check(true);syncNativeDownloadState()},true);
  document.addEventListener('click',event=>{
    const button=event.target?.closest?.('[data-core-apk-download], [data-server-apk-button]');
    if(!button)return;
    if(button.getAttribute('aria-disabled')==='true'){event.preventDefault();return}
    event.preventDefault();
    download(latest,false);
  },true);
  window.addEventListener('focus',()=>{
    if(downloadState==='legacy-opening'||downloadState==='legacy-downloading')setDownloadState('legacy-ready');
    check(false);syncNativeDownloadState();
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible'){
      if(downloadState==='legacy-opening'||downloadState==='legacy-downloading')setDownloadState('legacy-ready');
      syncNativeDownloadState();
    }
  });
  window.addEventListener('boatstation-core-ready',()=>{try{if(window.CoreBridge&&typeof CoreBridge.getApkVersion==='function')installed=String(CoreBridge.getApkVersion()||'').trim()}catch(_){}check(true);syncNativeDownloadState()});
  window.addEventListener('boatstation-apk-install-error',event=>{installError=String(event.detail?.message||'No se pudo preparar la instalación. La APK sigue en Descargas.');setDownloadState('error')});
  window.addEventListener('boatstation-apk-install-result',event=>{const message=String(event.detail?.message||'');if(message){installError='Android rechazó la instalación: '+message+' · La APK sigue en Descargas.';setDownloadState('error')}});
  setTimeout(()=>{check(true);syncNativeDownloadState()},1000);
  window.BoatStationApkUpdate={check:()=>check(true),getInstalled:()=>installed,getLatest:()=>latest,getLatestApkUrl:()=>apkUrl(),downloadLatest:(ask=false)=>download(latest,ask)};
})();
