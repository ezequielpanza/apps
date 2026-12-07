const STAGES=['Por Hacer','Esperando','En Progreso','Hecho'];
const PRIORITIES=['Wish','Baja','Media','Alta','ASAP'];
const REQUIRED_HEADERS=['Proyecto','Tarea o pendiente','Estado','Próximo paso','Próximo control / fecha','Actualizado','Referencia','ID','Padre','Etapa','Prioridad'];
const GOOGLE_CLIENT_ID='200469392420-a3882fdi4jg1u9iommp5o9e5vv0ts5u2.apps.googleusercontent.com';
const PICKER_KEY='AIzaSyBscT_6Xrjjn0SOUvc1NLmXOKFbPL09YSs';
const GOOGLE_PROJECT_NUMBER='200469392420';
const GOOGLE_SCOPE='https://www.googleapis.com/auth/drive.file';
const state={rows:[],headers:[],token:null,fileId:localStorage.getItem('wiseStepsSheetId')||'',fileName:localStorage.getItem('wiseStepsSheetName')||'',tabName:'',pickerReady:false,filterOff:{stage:new Set(),priority:new Set()},viewMode:localStorage.getItem('wiseStepsViewMode')||'comfortable'};
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function stageOf(t){if(STAGES.includes(t.Etapa))return t.Etapa;const s=String(t.Estado||'').toLowerCase();if(/listo|completad/.test(s))return'Hecho';if(/curso/.test(s))return'En Progreso';if(/pendiente/.test(s))return'Por Hacer';return'Esperando'}
function legacyState(stage){return({'Por Hacer':'Pendiente','Esperando':'En espera','En Progreso':'En curso','Hecho':'Listo'})[stage]||'Pendiente'}
function stageClass(s){return s.toLowerCase().replaceAll(' ','-')}
function priorityClass(s){return s==='ASAP'?'asap':String(s||'').toLowerCase()}
function render(){
  const q=$('#search').value.trim().toLowerCase();
  $('#tasks').classList.toggle('view-compact',state.viewMode==='compact');$('#tasks').classList.toggle('view-extended',state.viewMode==='extended');
  const rows=state.rows.map(t=>({...t,_stage:stageOf(t)}));
  const filtered=rows.filter(t=>!state.filterOff.stage.has(t._stage)&&!state.filterOff.priority.has(t.Prioridad||'Media')&&`${t.Proyecto||''} ${t['Tarea o pendiente']||''} ${t['Próximo paso']||''} ${t.Prioridad||'Media'}`.toLowerCase().includes(q));
  if(!filtered.length){$('#tasks').innerHTML='<div class="empty">'+(q?'No hay coincidencias':'No hay tareas para mostrar')+'</div>';return}
  const projects=[],groups=new Map();
  filtered.forEach(t=>{const name=t.Proyecto||'Sin proyecto';if(!groups.has(name)){groups.set(name,[]);projects.push(name)}groups.get(name).push(t)});
  $('#tasks').innerHTML=projects.map(project=>{
    const list=groups.get(project);
    return '<section class="project-column"><header class="project-head"><h2>'+esc(project)+'</h2><span>'+list.length+'</span></header><div class="project-tasks">'+list.map(t=>{
      const done=t._stage==='Hecho',priority=PRIORITIES.includes(t.Prioridad)?t.Prioridad:'';
      const next=t['Próximo paso']?'<div class="task-next">'+esc(t['Próximo paso'])+'</div>':'';
      const date=t['Próximo control / fecha']?'<span class="due">'+esc(t['Próximo control / fecha'])+'</span>':'';
      return '<article class="task '+(done?'done ':'')+(t.Padre?'child':'')+'" data-id="'+esc(t.ID)+'"><button class="check '+(done?'checked':'')+'" aria-label="'+(done?'Marcar por hacer':'Marcar hecho')+'">'+(done?'✓':'')+'</button><button class="task-main edit" aria-label="Editar '+esc(t['Tarea o pendiente'])+'"><span class="task-title">'+(t.Padre?'<span class="parent-mark">↳</span>':'')+esc(t['Tarea o pendiente']||'Sin título')+'</span>'+next+'</button><div class="task-bottom"><span class="chip stage '+stageClass(t._stage)+'">'+esc(t._stage)+'</span>'+(priority?'<span class="chip priority '+priorityClass(priority)+'">'+esc(priority)+'</span>':'')+date+'</div></article>';
    }).join('')+'</div></section>';
  }).join('');
  document.querySelectorAll('.check').forEach(el=>el.onclick=()=>complete(el.closest('.task').dataset.id));
  document.querySelectorAll('.task-main').forEach(el=>el.onclick=()=>edit(el.closest('.task').dataset.id));
}
function toast(msg){const x=$('#toast');x.textContent=msg;x.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>x.classList.remove('show'),3400)}
function updateSettings(){
  const picked=state.fileId?('Planilla: '+(state.fileName||'seleccionada')):'No hay planilla seleccionada';
  $('#selectedSheet').textContent=picked;
  $('#googleConnect').textContent=state.token?'Google conectado':'Conectar Google';
  $('#chooseSheet').disabled=!state.token;
  $('#googleDisconnect').hidden=!state.fileId&&!state.token;
}
function waitFor(test,label){return new Promise((resolve,reject)=>{const start=Date.now();const poll=()=>{if(test())return resolve();if(Date.now()-start>15000)return reject(Error('No se pudo cargar '+label+'. Revisá la conexión e intentá otra vez.'));setTimeout(poll,100)};poll()})}
async function ensureGoogle(){
  await Promise.all([waitFor(()=>window.google&&google.accounts&&google.accounts.oauth2,'el acceso de Google'),waitFor(()=>window.gapi,'Google API')]);
  if(!state.pickerReady){await new Promise((resolve,reject)=>gapi.load('picker',{callback:resolve,onerror:()=>reject(Error('No se pudo cargar Google Picker')),timeout:15000,ontimeout:()=>reject(Error('Se agotó el tiempo para cargar Google Picker'))}));state.pickerReady=true}
}
async function authorize(promptValue){
  await ensureGoogle();
  return new Promise((resolve,reject)=>{
    const client=google.accounts.oauth2.initTokenClient({client_id:GOOGLE_CLIENT_ID,scope:GOOGLE_SCOPE,include_granted_scopes:true,callback:response=>{
      if(response.error){reject(Error(response.error_description||response.error));return}
      state.token=response.access_token;resolve(state.token)
    }});
    client.requestAccessToken({prompt:promptValue===undefined?(state.token?'':'select_account'):promptValue});
  });
}
async function googleFetch(url,options={},retryAuth=true){
  if(!state.token)throw Error('Conectá tu cuenta de Google primero.');
  const response=await fetch(url,{...options,headers:{...(options.headers||{}),Authorization:'Bearer '+state.token,...(options.body?{'Content-Type':'application/json'}:{})}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok&&response.status===401&&retryAuth){
    try{state.token=null;await authorize('none');return await googleFetch(url,options,false)}
    catch{state.token=null;updateSettings();throw Error('La sesión de Google expiró. Tocá Conectar Google para renovar el acceso.')}
  }
  if(!response.ok)throw Error(data.error?.message||('Error de Google ('+response.status+')'));
  return data;
}
function quoteTab(name){return "'"+String(name).replace(/'/g,"''")+"'"}
function colName(n){let s='';while(n){const r=(n-1)%26;s=String.fromCharCode(65+r)+s;n=Math.floor((n-1)/26)}return s}
function valuesUrl(fileId,range){return 'https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(fileId)+'/values/'+encodeURIComponent(range)}
async function getSheetData(){
  const meta=await googleFetch('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(state.fileId)+'?fields=properties.title,sheets.properties.title');
  const sheets=meta.sheets||[];
  if(!sheets.length)throw Error('La planilla no tiene pestañas.');
  state.tabName=(sheets.find(s=>s.properties?.title==='Pendientes')||sheets[0]).properties.title;
  const range=quoteTab(state.tabName)+'!A:ZZ';
  let result=await googleFetch(valuesUrl(state.fileId,range));
  let values=result.values||[];
  let headers=(values[0]||[]).map(v=>String(v||'').trim());
  if(!headers.length||!headers.some(Boolean)){
    headers=[...REQUIRED_HEADERS];
    await googleFetch(valuesUrl(state.fileId,quoteTab(state.tabName)+'!A1:'+colName(headers.length)+'1')+'?valueInputOption=RAW',{method:'PUT',body:JSON.stringify({majorDimension:'ROWS',values:[headers]})});
    result=await googleFetch(valuesUrl(state.fileId,range));values=result.values||[];headers=(values[0]||[]).map(v=>String(v||'').trim());
  }else{
    if(!headers.includes('Tarea o pendiente'))throw Error('No encuentro la columna "Tarea o pendiente" en la primera fila de la pestaña '+state.tabName+'.');
    const additions=REQUIRED_HEADERS.filter(h=>!headers.includes(h));
    if(additions.length){
      headers=headers.concat(additions);
      await googleFetch(valuesUrl(state.fileId,quoteTab(state.tabName)+'!A1:'+colName(headers.length)+'1')+'?valueInputOption=RAW',{method:'PUT',body:JSON.stringify({majorDimension:'ROWS',values:[headers]})});
      result=await googleFetch(valuesUrl(state.fileId,range));values=result.values||[];headers=(values[0]||[]).map(v=>String(v||'').trim());
      toast('Se agregaron las columnas que faltaban a la planilla.');
    }
  }
  const idCol=headers.indexOf('ID')+1,priorityCol=headers.indexOf('Prioridad')+1,updates=[];let assignedIds=0,assignedPriorities=0;
  for(let i=1;i<values.length;i++){
    const row=values[i]||[];
    if(row.some(v=>String(v??'')!=='')){
      if(!row[idCol-1]){updates.push({range:quoteTab(state.tabName)+'!'+colName(idCol)+(i+1),values:[[crypto.randomUUID()]]});assignedIds++}
      if(!row[priorityCol-1]){updates.push({range:quoteTab(state.tabName)+'!'+colName(priorityCol)+(i+1),values:[['Media']]});assignedPriorities++}
    }
  }
  if(updates.length){
    await googleFetch('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(state.fileId)+'/values:batchUpdate',{method:'POST',body:JSON.stringify({valueInputOption:'RAW',data:updates})});
    result=await googleFetch(valuesUrl(state.fileId,range));values=result.values||[];headers=(values[0]||[]).map(v=>String(v||'').trim());
    const messages=[];if(assignedIds)messages.push('Se asignaron ID a tareas que no tenían uno.');if(assignedPriorities)messages.push('Las tareas sin prioridad quedaron en Media.');toast(messages.join(' '));
  }
  state.headers=headers;
  state.rows=values.slice(1).map((row,index)=>{
    if(!row||!row.some(v=>String(v??'')!==''))return null;
    const item={};headers.forEach((h,i)=>{if(h)item[h]=row[i]??''});item._rowNumber=index+2;return item;
  }).filter(Boolean);
  state.fileName=meta.properties?.title||state.fileName;
  localStorage.setItem('wiseStepsSheetName',state.fileName);
  updateSettings();
}
async function load(){
  if(!state.token){state.rows=[];$('#connection').textContent=state.fileId?'Google requiere conexión':'Planilla sin conectar';render();updateSettings();return}
  if(!state.fileId){state.rows=[];$('#connection').textContent='Elegí una planilla';render();return}
  try{await getSheetData();$('#connection').textContent='Drive conectado';render()}
  catch(e){state.rows=[];$('#connection').textContent='Error de conexión';render();toast(e.message)}
}
async function openPicker(){
  await ensureGoogle();
  const view=new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setSelectFolderEnabled(false);
  const picker=new google.picker.PickerBuilder().addView(view).setOAuthToken(state.token).setDeveloperKey(PICKER_KEY).setAppId(GOOGLE_PROJECT_NUMBER).setTitle('Elegí la planilla de Wise Steps').setCallback(async data=>{
    if(data.action!==google.picker.Action.PICKED)return;
    const file=data.docs&&data.docs[0];if(!file)return;
    state.fileId=file.id;state.fileName=file.name||'Planilla seleccionada';
    localStorage.setItem('wiseStepsSheetId',state.fileId);localStorage.setItem('wiseStepsSheetName',state.fileName);
    updateSettings();$('#settingsShade').classList.remove('open');await load();
  }).build();
  picker.setVisible(true);
}
async function connectGoogle(){
  try{await authorize();updateSettings();if(state.fileId)await load();else await openPicker()}
  catch(e){toast('No se pudo conectar Google: '+e.message)}
}
async function write(task){
  if(!state.token||!state.fileId){toast('Conectá Google y elegí una planilla para guardar cambios');return false}
  try{
    task.ID=task.ID||crypto.randomUUID();task.Prioridad=task.Prioridad||'Media';
    const old=state.rows.find(x=>String(x.ID)===String(task.ID));
    const row=state.headers.map(h=>task[h]??'');
    const end=colName(state.headers.length);
    if(old&&old._rowNumber){
      const range=quoteTab(state.tabName)+'!A'+old._rowNumber+':'+end+old._rowNumber;
      await googleFetch(valuesUrl(state.fileId,range)+'?valueInputOption=USER_ENTERED',{method:'PUT',body:JSON.stringify({majorDimension:'ROWS',values:[row]})});
    }else{
      const range=quoteTab(state.tabName)+'!A:'+end;
      await googleFetch(valuesUrl(state.fileId,range)+':append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS',{method:'POST',body:JSON.stringify({majorDimension:'ROWS',values:[row]})});
    }
    await load();return true;
  }catch(e){toast('No se pudo guardar: '+e.message);return false}
}
function openForm(task){
  const form=$('#taskForm');form.reset();const f=form.elements;
  f.ID.value=task?.ID||'';
  for(const key of ['Proyecto','Tarea o pendiente','Próximo paso','Próximo control / fecha','Padre'])f[key].value=task?.[key]||'';
  f.Prioridad.value=task?.Prioridad||'Media';
  f.Etapa.value=task?stageOf(task):'Por Hacer';
  $('#formTitle').textContent=task?'Editar tarea':'Nueva tarea';$('#shade').classList.add('open');
}
function edit(id){const t=state.rows.find(x=>String(x.ID)===String(id));if(t)openForm(t)}
async function complete(id){const t=state.rows.find(x=>String(x.ID)===String(id));if(!t)return;const updated={...t,Etapa:stageOf(t)==='Hecho'?'Por Hacer':'Hecho'};updated.Estado=legacyState(updated.Etapa);updated.Actualizado=new Intl.DateTimeFormat('es-PR').format(new Date());await write(updated)}
$('#addTask').onclick=()=>openForm(null);
$('#cancel').onclick=()=>$('#shade').classList.remove('open');
$('#shade').onclick=e=>{if(e.target.id==='shade')$('#shade').classList.remove('open')};
$('#search').oninput=render;
$('#viewMode').value=state.viewMode;$('#viewMode').onchange=e=>{state.viewMode=e.target.value;localStorage.setItem('wiseStepsViewMode',state.viewMode);render()};
document.querySelectorAll('.filter-chip').forEach(button=>button.onclick=()=>{const group=button.dataset.filterGroup,value=button.dataset.filterValue,off=state.filterOff[group],turnOff=button.getAttribute('aria-pressed')==='true';if(turnOff){off.add(value);button.setAttribute('aria-pressed','false');button.classList.add('off')}else{off.delete(value);button.setAttribute('aria-pressed','true');button.classList.remove('off')}render()});
$('#settings').onclick=()=>{$('#settingsShade').classList.add('open');updateSettings()};
$('#settingsCancel').onclick=()=>$('#settingsShade').classList.remove('open');
$('#settingsShade').onclick=e=>{if(e.target.id==='settingsShade')$('#settingsShade').classList.remove('open')};
$('#googleConnect').onclick=connectGoogle;
$('#chooseSheet').onclick=async()=>{try{if(!state.token)await authorize();await openPicker()}catch(e){toast('No se pudo abrir Google Drive: '+e.message)}};
$('#googleDisconnect').onclick=()=>{state.token=null;state.fileId='';state.fileName='';state.rows=[];localStorage.removeItem('wiseStepsSheetId');localStorage.removeItem('wiseStepsSheetName');$('#settingsShade').classList.remove('open');$('#connection').textContent='Planilla sin conectar';render();updateSettings()};
$('#taskForm').onsubmit=async e=>{e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget).entries());const old=state.rows.find(t=>String(t.ID)===String(values.ID));const task={...(old||{}),...values};task.Estado=legacyState(task.Etapa);task.Actualizado=new Intl.DateTimeFormat('es-PR').format(new Date());if(await write(task))$('#shade').classList.remove('open')};
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
async function restoreGoogleSession(){
  updateSettings();
  if(!state.fileId){await load();return}
  $('#connection').textContent='Conectando Google…';
  try{await authorize('none');await load()}
  catch{state.token=null;await load()}
}
updateSettings();restoreGoogleSession();
