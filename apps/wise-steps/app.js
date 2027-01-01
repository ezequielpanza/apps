const STAGES=['Por Hacer','Esperando','En Progreso','Hecho'];
const PRIORITIES=['Wish','Baja','Media','Alta','ASAP'];
const REQUIRED_HEADERS=['Nombre','Estado','Notas','Próximo control / fecha','Actualizado','Referencia','ID','Padre','Etapa','Prioridad'];
const LEGACY_TITLE_HEADER='Tarea o pendiente';
const TASK_LOG_MARKER='WISE_STEPS_LOG_V1:';
const GOOGLE_CLIENT_ID='200469392420-a3882fdi4jg1u9iommp5o9e5vv0ts5u2.apps.googleusercontent.com';
function getStoredFilters(){
  try{
    const saved=JSON.parse(localStorage.getItem('wiseStepsFilters')||'{}');
    return{stage:new Set(Array.isArray(saved.stage)?saved.stage:[]),priority:new Set(Array.isArray(saved.priority)?saved.priority:[])};
  }catch{return{stage:new Set(),priority:new Set()}}
}
const state={status:'loading',online:false,rows:[],headers:[],user:null,token:null,fileId:'',fileName:'',tabName:'',filterOff:getStoredFilters(),viewMode:localStorage.getItem('wiseStepsViewMode')||'comfortable',sortMode:localStorage.getItem('wiseStepsSortMode')||'manual'};
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function storedStageOf(t){if(STAGES.includes(t.Etapa))return t.Etapa;const s=String(t.Estado||'').toLowerCase();if(/listo|completad/.test(s))return'Hecho';if(/curso/.test(s))return'En Progreso';if(/pendiente/.test(s))return'Por Hacer';return'Esperando'}
function taskChildren(t){const id=String(t.ID||'');return id?state.rows.filter(row=>!isProject(row)&&String(row.Padre||'')===id):[]}
function hasTaskChildren(t){return !isProject(t)&&taskChildren(t).length>0}
function stageOf(t){if(isProject(t))return storedStageOf(t);const derive=(task,path)=>{const id=String(task.ID||'');if(id&&path.has(id))return storedStageOf(task);const next=new Set(path);if(id)next.add(id);const children=taskChildren(task);if(!children.length)return storedStageOf(task);const stages=children.map(child=>derive(child,next));if(stages.every(stage=>stage==='Por Hacer'))return'Por Hacer';if(stages.every(stage=>stage==='Esperando'))return'Esperando';if(stages.every(stage=>stage==='Hecho'))return'Hecho';return'En Progreso'};return derive(t,new Set())}
function projectStageOf(project){return STAGES.includes(project.Etapa)?project.Etapa:(String(project.Estado||'').trim()?stageOf(project):'Por Hacer')}
function legacyState(stage){return({'Por Hacer':'Pendiente','Esperando':'En espera','En Progreso':'En curso','Hecho':'Listo'})[stage]||'Pendiente'}
function stageClass(s){return s.toLowerCase().replaceAll(' ','-')}
function priorityClass(s){return s==='ASAP'?'asap':String(s||'').toLowerCase()}
function taskName(t){return String(t.Nombre||t[LEGACY_TITLE_HEADER]||'').trim()}
function readTaskLog(raw){
 const value=String(raw??'');
 if(value.startsWith(TASK_LOG_MARKER)){try{const data=JSON.parse(value.slice(TASK_LOG_MARKER.length));if(data?.version===1&&Array.isArray(data.entries))return data.entries.filter(entry=>entry&&typeof entry.text==='string').map(entry=>({at:typeof entry.at==='string'?entry.at:'',text:entry.text}))}catch{}}
 return value?[{at:'',text:value}]:[];
}
function encodeTaskLog(entries){return TASK_LOG_MARKER+JSON.stringify({version:1,entries})}
function taskLogText(raw){return readTaskLog(raw).map(entry=>entry.text).join('\n')}
function taskLogPreview(raw){const entries=readTaskLog(raw).sort((a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0));return entries[0]?.text||''}
function renderTaskLog(raw){const entries=readTaskLog(raw).sort((a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0));$('#taskLogEntries').innerHTML=entries.length?entries.map(entry=>{const date=entry.at?new Intl.DateTimeFormat('es-PR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(entry.at)):'Nota anterior · fecha desconocida';return '<article class="log-entry"><time>'+esc(date)+'</time><div>'+esc(entry.text).replace(/\n/g,'<br>')+'</div></article>'}).join(''):'<div class="log-empty">Todavía no hay notas en esta bitácora.</div>'}

function isProject(t){
  const id=String(t.ID||''),hasNoParent=!String(t.Padre||'').trim();
  return hasNoParent&&!!id&&!!taskName(t);
}
function projectRecords(){return state.rows.filter(isProject).map(t=>({...t,_projectName:taskName(t)||String(t.Proyecto||'').trim()})).filter(t=>t._projectName)}
function activeProjectRecords(){return projectRecords().filter(project=>projectStageOf(project)!=='Hecho').sort((a,b)=>a._projectName.localeCompare(b._projectName,'es',{sensitivity:'base'})||String(a.ID).localeCompare(String(b.ID)))}
function projectFor(task,projects){
  const byId=new Map(projects.map(p=>[String(p.ID),p]));let parent=String(task.Padre||''),seen=new Set();
  while(parent&&!seen.has(parent)){
    if(byId.has(parent))return byId.get(parent);
    seen.add(parent);const ancestor=state.rows.find(row=>String(row.ID)===parent);
    if(!ancestor)break;parent=String(ancestor.Padre||'');
  }
  return projects.find(p=>p._projectName===String(task.Proyecto||''))||null;
}
let activeInlineMenu=null;
function closeInlineMenu(){
  if(!activeInlineMenu)return;
  document.removeEventListener('pointerdown',activeInlineMenu.outside,true);
  document.removeEventListener('keydown',activeInlineMenu.keys,true);
  window.removeEventListener('resize',closeInlineMenu);
  window.removeEventListener('scroll',closeInlineMenu,true);
  activeInlineMenu.anchor.setAttribute('aria-expanded','false');
  activeInlineMenu.menu.remove();activeInlineMenu=null;
}
function openInlineMenu(anchor){
  closeInlineMenu();
  const task=state.rows.find(row=>String(row.ID)===String(anchor.dataset.id));
  const field=anchor.dataset.field;
  if(!task||!['Etapa','Prioridad'].includes(field))return;
  const options=field==='Etapa'?STAGES:PRIORITIES;
  const current=field==='Etapa'?(isProject(task)?projectStageOf(task):stageOf(task)):(PRIORITIES.includes(task.Prioridad)?task.Prioridad:'Media');
  const menu=document.createElement('div');menu.className='chip-menu';menu.setAttribute('role','menu');
  menu.innerHTML=options.map(value=>{
    const style=field==='Etapa'?'stage '+stageClass(value):'priority '+priorityClass(value);
    const checked=value===current;
    return '<button type="button" class="chip chip-menu-option '+style+'" role="menuitemradio" aria-checked="'+checked+'" data-value="'+esc(value)+'">'+esc(value)+(checked?'<span aria-hidden="true">✓</span>':'')+'</button>';
  }).join('');
  document.body.appendChild(menu);
  const rect=anchor.getBoundingClientRect(),width=field==='Etapa'?168:146;
  menu.style.width=width+'px';
  menu.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-width-8))+'px';
  const height=menu.offsetHeight;let top=rect.bottom+5;
  if(top+height>window.innerHeight-8)top=rect.top-height-5;
  menu.style.top=Math.max(8,Math.min(top,window.innerHeight-height-8))+'px';
  const outside=event=>{if(!menu.contains(event.target)&&!anchor.contains(event.target))closeInlineMenu()};
  const keys=event=>{
    if(event.key==='Escape'){event.preventDefault();closeInlineMenu();anchor.focus();return}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
    const items=[...menu.querySelectorAll('[role="menuitemradio"]')],active=items.indexOf(document.activeElement);
    const next=event.key==='Home'?0:event.key==='End'?items.length-1:(active+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
    event.preventDefault();items[next]?.focus();
  };
  menu.addEventListener('click',async event=>{
    const option=event.target.closest('[data-value]');if(!option)return;
    event.preventDefault();event.stopPropagation();const value=option.dataset.value;closeInlineMenu();
    if(value===current)return;
    const updated={...task,[field]:value,Actualizado:new Intl.DateTimeFormat('es-PR').format(new Date())};
    if(field==='Etapa')updated.Estado=legacyState(value);
    await write(updated);
  });
  menu.addEventListener('keydown',keys);
  document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',keys,true);
  window.addEventListener('resize',closeInlineMenu);window.addEventListener('scroll',closeInlineMenu,true);
  activeInlineMenu={menu,anchor,outside,keys};anchor.setAttribute('aria-expanded','true');
  menu.querySelector('[aria-checked="true"]')?.focus();
}
function sortProjectTasks(tasks){
  if(state.sortMode==='manual')return tasks;
  const [field,direction]=state.sortMode.split('-'),order=field==='stage'?STAGES:PRIORITIES;
  const rank=task=>order.indexOf(field==='stage'?stageOf(task):(PRIORITIES.includes(task.Prioridad)?task.Prioridad:'Media'));
  return [...tasks].sort((a,b)=>(rank(a)-rank(b))*(direction==='desc'?-1:1));
}
function taskDepth(task){
  let depth=0,parentId=String(task.Padre||''),seen=new Set();
  while(parentId&&!seen.has(parentId)){
    seen.add(parentId);
    const parent=state.rows.find(row=>String(row.ID)===parentId);
    if(!parent)break;
    depth++;
    if(isProject(parent))break;
    parentId=String(parent.Padre||'');
  }
  return Math.min(depth,6);
}
function render(){
  const q=$('#search').value.trim().toLowerCase();
  $('#tasks').classList.toggle('view-compact',state.viewMode==='compact');$('#tasks').classList.toggle('view-extended',state.viewMode==='extended');
  const projects=projectRecords();
  const rows=state.rows.filter(t=>!isProject(t)&&taskName(t)).map(t=>({...t,_stage:stageOf(t),_name:taskName(t),_project:projectFor(t,projects)}));
  const filtered=rows.filter(t=>!state.filterOff.stage.has(t._stage)&&!state.filterOff.priority.has(t.Prioridad||'Media')&&`${t._project?._projectName||t.Proyecto||''} ${t._name} ${taskLogText(t.Notas||t['Próximo paso']||'')} ${t.Prioridad||'Media'}`.toLowerCase().includes(q));
  const groups=new Map();
  projects.forEach(project=>groups.set(String(project.ID),{name:project._projectName,project,tasks:[]}));
  filtered.forEach(task=>{
    const project=task._project,key=project?String(project.ID):`unassigned:${task.Proyecto||''}`;
    if(!groups.has(key))groups.set(key,{name:task.Proyecto||'Sin proyecto',project:null,tasks:[]});
    groups.get(key).tasks.push(task);
  });
  const hasFilters=!!q||state.filterOff.stage.size>0||state.filterOff.priority.size>0;
  if(hasFilters)for(const [key,group] of groups)if(group.project&&!group.tasks.length)groups.delete(key);
  if(!groups.size){
    const message=q?'No hay coincidencias':hasFilters?'No hay proyectos con tareas visibles':'No hay proyectos para mostrar';
    $('#tasks').innerHTML='<div class="empty">'+message+'</div>';return;
  }
  $('#tasks').innerHTML=Array.from(groups.entries()).map(([key,group])=>{
    const list=sortProjectTasks(group.tasks);
    const heading=group.project
      ?'<button type="button" class="project-name" draggable="true" data-project-id="'+esc(group.project.ID)+'" aria-label="Editar proyecto '+esc(group.name)+'">'+esc(group.name)+'</button>'
      :'<h2>'+esc(group.name)+'</h2>';
    const projectMeta=group.project?'<div class="project-meta"><button type="button" class="chip stage inline-select '+stageClass(projectStageOf(group.project))+'" data-id="'+esc(group.project.ID)+'" data-field="Etapa" aria-label="Cambiar etapa del proyecto '+esc(group.name)+'" aria-haspopup="menu" aria-expanded="false">'+esc(projectStageOf(group.project))+'</button><button type="button" class="chip priority inline-select '+priorityClass(PRIORITIES.includes(group.project.Prioridad)?group.project.Prioridad:'Media')+'" data-id="'+esc(group.project.ID)+'" data-field="Prioridad" aria-label="Cambiar prioridad del proyecto '+esc(group.name)+'" aria-haspopup="menu" aria-expanded="false">'+esc(PRIORITIES.includes(group.project.Prioridad)?group.project.Prioridad:'Media')+'</button></div>':'';
    const cards=list.map(t=>{
      const done=t._stage==='Hecho',priority=PRIORITIES.includes(t.Prioridad)?t.Prioridad:'Media';
      const notes=taskLogPreview(t.Notas||t['Próximo paso']||'');const next=notes?'<div class="task-next">'+esc(notes).replace(/\n/g,'<br>')+'</div>':'';
      const date=t['Próximo control / fecha']?'<span class="due">'+esc(t['Próximo control / fecha'])+'</span>':'';
      return '<article class="task '+(done?'done ':'')+(t.Padre?'child ':'')+'depth-'+taskDepth(t)+'" data-id="'+esc(t.ID)+'"><button class="check '+(done?'checked':'')+'" aria-label="'+(done?'Marcar por hacer':'Marcar hecho')+'">'+(done?'✓':'')+'</button><button class="task-main edit" draggable="true" aria-label="Editar o mover '+esc(t._name)+'"><span class="task-title">'+(t.Padre?'<span class="parent-mark">↳</span>':'')+esc(t._name)+'</span>'+next+'</button><div class="task-bottom"><button type="button" class="chip stage inline-select '+stageClass(t._stage)+'" data-id="'+esc(t.ID)+'" data-field="Etapa" aria-label="Cambiar etapa de '+esc(t._name)+'" aria-haspopup="menu" aria-expanded="false">'+esc(t._stage)+'</button><button type="button" class="chip priority inline-select '+priorityClass(priority)+'" data-id="'+esc(t.ID)+'" data-field="Prioridad" aria-label="Cambiar prioridad de '+esc(t._name)+'" aria-haspopup="menu" aria-expanded="false">'+esc(priority)+'</button>'+date+'</div></article>';
    }).join('');
    return '<section class="project-column"'+(group.project?' data-project-id="'+esc(group.project.ID)+'"':'')+'><header class="project-head">'+heading+'<div class="project-tools"><span>'+list.length+'</span>'+(group.project?'<button type="button" class="project-add" data-project-id="'+esc(group.project.ID)+'" aria-label="Agregar tarea a '+esc(group.name)+'">＋</button>':'')+'</div></header>'+projectMeta+'<div class="project-tasks">'+cards+'</div></section>';
  }).join('');
  document.querySelectorAll('.task').forEach(el=>{const task=state.rows.find(row=>String(row.ID)===String(el.dataset.id));if(hasTaskChildren(task)){const check=el.querySelector('.check'),stage=el.querySelector('[data-field="Etapa"]');if(check)check.disabled=true;if(stage){stage.disabled=true;stage.classList.remove('inline-select');stage.classList.add('stage-auto');stage.title='Etapa automática según las subtareas'}}});
  document.querySelectorAll('.check').forEach(el=>el.onclick=()=>complete(el.closest('.task').dataset.id));
  document.querySelectorAll('.task-main').forEach(el=>{
    el.onclick=()=>{if(Date.now()<(state.ignoreTaskClickUntil||0))return;edit(el.closest('.task').dataset.id)};
    el.addEventListener('dragstart',event=>{
      const id=el.closest('.task').dataset.id;
      state.draggedTaskId=id;state.draggedProjectId=null;state.ignoreTaskClickUntil=Date.now()+700;
      event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',id);event.dataTransfer.setData('application/x-wise-steps-kind','task');
      el.classList.add('dragging-task');
    });
    el.addEventListener('dragend',()=>{
      state.draggedTaskId=null;state.ignoreTaskClickUntil=Date.now()+400;el.classList.remove('dragging-task');
      document.querySelectorAll('.drop-target,.drop-before,.drop-after,.drop-as-subtask').forEach(node=>node.classList.remove('drop-target','drop-before','drop-after','drop-as-subtask'));
    });
  });
  document.querySelectorAll('.project-name').forEach(el=>{
    el.onclick=()=>{if(Date.now()<(state.ignoreTaskClickUntil||0))return;editProject(el.dataset.projectId)};
    el.addEventListener('dragstart',event=>{
      const id=el.dataset.projectId;
      state.draggedProjectId=id;state.draggedTaskId=null;state.ignoreTaskClickUntil=Date.now()+700;
      event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',id);event.dataTransfer.setData('application/x-wise-steps-kind','project');
      el.classList.add('dragging-project');
    });
    el.addEventListener('dragend',()=>{
      state.draggedProjectId=null;state.ignoreTaskClickUntil=Date.now()+400;el.classList.remove('dragging-project');
      document.querySelectorAll('.drop-target,.drop-before,.drop-after,.drop-as-subtask').forEach(node=>node.classList.remove('drop-target','drop-before','drop-after','drop-as-subtask'));
    });
  });
  document.querySelectorAll('.project-add').forEach(el=>el.onclick=event=>{event.stopPropagation();openForm(null,el.dataset.projectId)});
  document.querySelectorAll('.project-column[data-project-id]').forEach(column=>{
    column.addEventListener('dragover',event=>{
      if(!state.draggedTaskId&&!state.draggedProjectId&&!event.dataTransfer.types.includes('text/plain'))return;
      event.preventDefault();event.dataTransfer.dropEffect='move';column.classList.add('drop-target');
      document.querySelectorAll('.drop-before,.drop-after,.drop-as-subtask').forEach(node=>node.classList.remove('drop-before','drop-after','drop-as-subtask'));
      const target=event.target.closest('.task');
      if(target&&state.draggedProjectId)target.classList.add('drop-as-subtask');
      else if(target&&target.dataset.id!==state.draggedTaskId&&state.sortMode==='manual'){
        const rect=target.getBoundingClientRect();
        target.classList.add(event.clientY>rect.top+rect.height/2?'drop-after':'drop-before');
      }
    });
    column.addEventListener('dragleave',event=>{
      if(!column.contains(event.relatedTarget)){
        column.classList.remove('drop-target');
        column.querySelectorAll('.drop-before,.drop-after,.drop-as-subtask').forEach(node=>node.classList.remove('drop-before','drop-after','drop-as-subtask'));
      }
    });
    column.addEventListener('drop',async event=>{
      event.preventDefault();event.stopPropagation();column.classList.remove('drop-target');
      const id=event.dataTransfer.getData('text/plain'),kind=event.dataTransfer.getData('application/x-wise-steps-kind')||'task';
      const target=event.target.closest('.task'),targetId=target?.dataset.id||'';
      const project=projectRecords().find(row=>String(row.ID)===String(column.dataset.projectId));
      const after=!!(target&&event.clientY>target.getBoundingClientRect().top+target.getBoundingClientRect().height/2);
      document.querySelectorAll('.drop-before,.drop-after,.drop-as-subtask').forEach(node=>node.classList.remove('drop-before','drop-after','drop-as-subtask'));
      if(!project)return;
      if(kind==='project'){
        const source=projectRecords().find(row=>String(row.ID)===String(id));
        const parentTask=target&&state.rows.find(row=>String(row.ID)===String(targetId));
        if(!source||!parentTask)return;
        const projects=projectRecords(),targetProject=projectFor(parentTask,projects);
        if(!targetProject){toast('La tarea destino no pertenece a un proyecto');return}
        if(String(targetProject.ID)===String(source.ID)){toast('No se puede convertir en subtarea dentro de su propio proyecto');return}
        if(await persistProjectAsSubtask(source,parentTask,targetProject))toast('Proyecto convertido en subtarea de '+taskName(parentTask));
        return;
      }
      const task=state.rows.find(row=>String(row.ID)===String(id));
      if(!task||targetId===String(id))return;
      const current=projectFor(task,projectRecords());
      if(state.sortMode==='manual'){
        const ok=await persistManualMove(task,project,targetId,after);
        if(ok)toast(current&&String(current.ID)!==String(project.ID)?'Tarea movida a '+project._projectName:'Tarea reordenada en '+project._projectName);
        return;
      }
      if(current&&String(current.ID)===String(project.ID))return;
      const moved={...task,Padre:project.ID,Proyecto:project._projectName,Actualizado:new Intl.DateTimeFormat('es-PR').format(new Date())};
      if(await write(moved))toast('Tarea movida a '+project._projectName);
    });
  });
  document.querySelectorAll('.inline-select').forEach(el=>el.onclick=event=>{event.stopPropagation();openInlineMenu(el)});
}
function toast(msg){const x=$('#toast');x.textContent=msg;x.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>x.classList.remove('show'),3400)}
async function api(path,options={}){
  let response;
  try{response=await fetch('/api/'+path,{credentials:'same-origin',cache:'no-store',...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(options.headers||{})}})}
  catch{throw Object.assign(Error('Sin conexión con D1'),{network:true})}
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(Error(data.error||'Error del servidor'),{status:response.status});
  return data;
}
function post(path,data){return api(path,{method:'POST',body:JSON.stringify(data)})}
function updateSettings(){
  $('#selectedSheet').textContent=state.user?'Sesión de Wise Steps activa':'Iniciá sesión para acceder a tus proyectos.';
  $('#googleDisconnect').hidden=!state.user;
  $('#loginMethods').hidden=!!state.user;
  $('#passkeyControls').hidden=!state.user;
  $('#tokenControls').hidden=!state.user;
  $('#exportData').hidden=state.user?.role!=='owner';
}
async function showLogin(){
  if(state.user)return;
  if(!window.google?.accounts?.id){
    await new Promise((resolve,reject)=>{
      let script=document.querySelector('script[data-wise-google]');
      if(!script){script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.dataset.wiseGoogle='1';document.head.append(script)}
      let n=0;const poll=()=>window.google?.accounts?.id?resolve():++n>150?reject(Error('Google no está disponible')):setTimeout(poll,100);poll();
    });
  }
  const challenge=await api('auth/challenge');
  const start=()=>new Promise((resolve,reject)=>{let n=0;const poll=()=>window.google?.accounts?.id?resolve():++n>150?reject(Error('Google no está disponible')):setTimeout(poll,100);poll()});
  await start();
  google.accounts.id.initialize({client_id:GOOGLE_CLIENT_ID,nonce:challenge.nonce,callback:async result=>{
    try{state.user=await post('auth/login',{credential:result.credential});updateSettings();$('#settingsShade').classList.remove('open');await load()}
    catch(e){toast(e.message)}
  }});
  $('#googleConnect').innerHTML='';google.accounts.id.renderButton($('#googleConnect'),{theme:'outline',size:'large',text:'signin_with'});
}
function startup(status){
  state.status=status;
  const panel=$('#startup'),login=$('#startupLogin'),retry=$('#startupRetry');
  const messages={
    loading:['Cargando Wise Steps','Consultando la base de datos.'],
    signedout:['Iniciá sesión','Tus proyectos están protegidos. Entrá con una passkey o con Google.'],
    offline:['Sin conexión','No se pudieron recuperar los datos de D1. Reconectá para volver a intentar.'],
    error:['No se pudo conectar con D1','Tus datos siguen guardados. Podés reintentar.']
  };
  $('.board-wrap').hidden=status!=='ready';
  $('#addTask').disabled=status!=='ready'||state.user?.role==='reader';
  panel.hidden=status==='ready';login.hidden=status!=='signedout';retry.hidden=!['offline','error'].includes(status);
  if(messages[status]){[$('#startupTitle').textContent,$('#startupMessage').textContent]=messages[status]}
  $('#connection').textContent=({loading:'Conectando',signedout:'Sesión cerrada',offline:'Sin conexión',error:'Error de conexión',ready:'D1 conectado'})[status];
}
function clearSession(){state.user=null;state.rows=[];state.headers=[];state.online=false;updateSettings();render()}
async function load(){
  if(state.user){
    const target=new URL(location.href).searchParams.get('oauthReturn');
    if(target){const u=new URL(target,location.origin);if(u.origin===location.origin&&['/api/oauth/authorize','/api/oauth/site-authorize'].includes(u.pathname)){location.replace(u.href);return}}
  }
  if(!state.user){startup('signedout');render();updateSettings();return}
  try{
    const result=await api('tasks');state.headers=result.headers;state.rows=result.rows;state.user.role=result.role;
    state.online=true;startup('ready');render();updateSettings();
  }catch(e){
    state.online=false;
    if(e.status===401){clearSession();startup('signedout')}
    else startup(e.network||!navigator.onLine?'offline':'error');
  }
}
async function writeMany(tasks){
  if(!state.user||!state.online){toast('Conectate para guardar');return false}
  try{
    let next=Math.max(1,...state.rows.map(t=>Number(t._rowNumber)||1));
    const items=tasks.map(t=>({...t,ID:t.ID||crypto.randomUUID(),Prioridad:t.Prioridad||'Media',_rowNumber:t._rowNumber??++next,_version:t._version||0}));
    await post('tasks/batch',{tasks:items});await load();return true;
  }catch(e){toast('No se pudo guardar: '+e.message);await load();return false}
}
async function write(task){return writeMany([task])}
async function persistManualMove(task,project,targetId='',after=false,newParentId=''){
  const current=projectFor(task,projectRecords()),same=current&&String(current.ID)===String(project.ID);
  const parent=newParentId||(same?task.Padre:project.ID);
  const siblings=state.rows.filter(t=>t.ID!==task.ID&&String(t.Padre||'')===String(parent)).sort((a,b)=>a._rowNumber-b._rowNumber);
  let index=targetId?siblings.findIndex(t=>String(t.ID)===String(targetId)):-1;
  index=index<0?siblings.length:index+(after?1:0);
  const previous=siblings[index-1]?._rowNumber??0,next=siblings[index]?._rowNumber??(previous+2);
  const position=(Number(previous)+Number(next))/2;
  return write({...task,Padre:parent,Proyecto:project._projectName,_rowNumber:position,Actualizado:new Intl.DateTimeFormat('es-PR').format(new Date())});
}
async function persistProjectAsSubtask(project,parent,targetProject){
  return write({...project,Padre:parent.ID,Proyecto:targetProject._projectName,Actualizado:new Intl.DateTimeFormat('es-PR').format(new Date())});
}
function fillProjectOptions(selectedId=''){
  const select=$('#projectSelect'),allProjects=projectRecords(),projects=activeProjectRecords();
  const current=allProjects.find(project=>String(project.ID)===String(selectedId));
  const keepCurrent=current&&projectStageOf(current)==='Hecho';
  select.innerHTML='<option value="__convert__">(Convertir en Proyecto)</option>'+
    (keepCurrent?'<option value="__keep_current__">Proyecto actual finalizado (se conserva)</option>':'')+
    (projects.length?projects.map(project=>'<option value="'+esc(project.ID)+'">'+esc(project._projectName)+'</option>').join(''):'<option value="">No hay proyectos activos</option>');
  select.disabled=false;
  if(keepCurrent)select.value='__keep_current__';
  else if(selectedId&&projects.some(project=>String(project.ID)===String(selectedId)))select.value=selectedId;
  else if(projects.length)select.value=String(projects[0].ID);
}
function showTaskFields(show){
  document.querySelectorAll('[data-task-field]').forEach(el=>el.hidden=!show);
  $('#projectSelect').closest('.field').hidden=!show;
  $('#projectSelect').required=show;
  $('#projectNotesField').hidden=show;
}
function updateConversionMode(){
  const converting=state.formMode==='task'&&$('#projectSelect').value==='__convert__';
  document.querySelectorAll('[data-task-field]').forEach(el=>el.hidden=state.formMode!=='task'||converting);
  document.querySelectorAll('[data-project-status-field]').forEach(el=>el.hidden=converting);
  $('#projectNotesField').hidden=state.formMode!=='project';
  $('#projectSelect').closest('.field').hidden=state.formMode==='project';
  $('#projectSelect').required=state.formMode==='task'&&!converting;
  $('#taskForm').elements.Padre.value=state.formMode==='task'?(converting?'':($('#projectSelect').value||'')):'';
  if(state.formMode==='task')$('#formTitle').textContent=converting?'Convertir en proyecto':($('#taskForm').elements.ID.value?'Editar tarea':'Nueva tarea');
}
function openForm(task,projectId=''){
  $('#deleteTask').hidden=!task||state.user?.role==='reader';
  const form=$('#taskForm');form.reset();state.formMode='task';const f=form.elements,projects=projectRecords();
  f.ID.value=task?.ID||'';f.Nombre.value=task?taskName(task):'';
  const selected=task?projectFor(task,projects):(projects.find(p=>String(p.ID)===String(projectId))||null);fillProjectOptions(selected?.ID||'');
  f.Notas.value=task?.Notas||task?.['Próximo paso']||'';$('#taskLogDraft').value='';renderTaskLog(f.Notas.value);$('#addLogEntry').disabled=!task?.ID;$('#projectNotes').value='';f['Próximo control / fecha'].value=task?.['Próximo control / fecha']||'';
  f.Padre.value=selected?.ID||'';
  f.Etapa.disabled=false;f.Etapa.value=task?stageOf(task):'Por Hacer';const automatic=!!task&&hasTaskChildren(task);f.Etapa.disabled=automatic;$('#autoStageNote').hidden=!automatic;f.Prioridad.value=task?.Prioridad||'Media';
  showTaskFields(true);$('#formTitle').textContent=task?'Editar tarea':'Nueva tarea';updateConversionMode();$('#shade').classList.add('open');
}
function openProjectForm(project=null){
  $('#deleteTask').hidden=!project||state.user?.role==='reader';
  const form=$('#taskForm');form.reset();state.formMode='project';const f=form.elements;
  f.Etapa.disabled=false;$('#autoStageNote').hidden=true;f.ID.value=project?.ID||'';f.Nombre.value=project?project._projectName:'';f.Notas.value=project?.Notas||project?.['Próximo paso']||'';f.Padre.value='';
  f.Etapa.value=project?projectStageOf(project):'Por Hacer';f.Prioridad.value=PRIORITIES.includes(project?.Prioridad)?project.Prioridad:'Media';$('#projectNotes').value=f.Notas.value;renderTaskLog('');
  showTaskFields(false);$('#formTitle').textContent=project?'Editar proyecto':'Nuevo proyecto';updateConversionMode();$('#shade').classList.add('open');
}
function editProject(id){const project=projectRecords().find(p=>String(p.ID)===String(id));if(project)openProjectForm(project)}
function edit(id){const t=state.rows.find(x=>String(x.ID)===String(id));if(t)openForm(t)}
async function complete(id){const t=state.rows.find(x=>String(x.ID)===String(id));if(!t)return;if(hasTaskChildren(t)){toast('La etapa se calcula automáticamente a partir de sus subtareas');return}const updated={...t,Etapa:stageOf(t)==='Hecho'?'Por Hacer':'Hecho'};updated.Estado=legacyState(updated.Etapa);updated.Actualizado=new Intl.DateTimeFormat('es-PR').format(new Date());await write(updated)}
$('#addTask').onclick=()=>openProjectForm();
$('#projectSelect').addEventListener('change',updateConversionMode);
$('#addLogEntry').onclick=async()=>{
  const text=$('#taskLogDraft').value;
  if(!text.trim()){toast('Escribí una nota antes de agregarla');return}
  const id=$('#taskForm').elements.ID.value,task=state.rows.find(row=>String(row.ID)===String(id));
  if(!task){toast('Guardá la tarea antes de agregar notas');return}
  const entries=readTaskLog(task.Notas||task['Próximo paso']||'');entries.push({at:new Date().toISOString(),text});
  $('#addLogEntry').disabled=true;
  try{if(await write({...task,Notas:encodeTaskLog(entries)})){
    const saved=state.rows.find(row=>String(row.ID)===String(id))?.Notas||'';
    $('#taskForm').elements.Notas.value=saved;renderTaskLog(saved);$('#taskLogDraft').value='';toast('Nota agregada a la bitácora');
  }}finally{$('#addLogEntry').disabled=false}
};
$('#cancel').onclick=()=>$('#shade').classList.remove('open');
$('#deleteTask').onclick=async()=>{
  const task=state.rows.find(t=>String(t.ID)===$('#taskForm').elements.ID.value);
  if(!task)return;
  if(state.rows.some(t=>String(t.Padre||'')===String(task.ID))){toast('Mové o eliminá primero las subtareas');return}
  if(!confirm('¿Eliminar este elemento?'))return;
  try{await post('tasks/delete',{id:task.ID,version:task._version});$('#shade').classList.remove('open');await load()}
  catch(e){toast(e.message);await load()}
};
$('#shade').onclick=e=>{if(e.target.id==='shade')$('#shade').classList.remove('open')};
$('#search').oninput=render;
$('#viewMode').value=state.viewMode;$('#viewMode').onchange=e=>{state.viewMode=e.target.value;localStorage.setItem('wiseStepsViewMode',state.viewMode);render()};
$('#sortMode').value=state.sortMode;$('#sortMode').onchange=e=>{state.sortMode=e.target.value;localStorage.setItem('wiseStepsSortMode',state.sortMode);render()};
function updateFilterToggle(){const count=state.filterOff.stage.size+state.filterOff.priority.size;const badge=$('#filterCount'),button=$('#filterToggle');badge.textContent=count?String(count):'';badge.hidden=!count;button.classList.toggle('has-filter',count>0);button.setAttribute('aria-label',count?'Filtros, '+count+' opciones desactivadas':'Filtros')}
function restoreFilterButtons(){document.querySelectorAll('.filter-chip').forEach(button=>{const off=state.filterOff[button.dataset.filterGroup].has(button.dataset.filterValue);button.setAttribute('aria-pressed',String(!off));button.classList.toggle('off',off)});updateFilterToggle()}
function closeFilterPanel(){const panel=$('#filterPanel'),button=$('#filterToggle');panel.hidden=true;button.setAttribute('aria-expanded','false')}
$('#filterToggle').onclick=()=>{const panel=$('#filterPanel'),button=$('#filterToggle'),open=panel.hidden;panel.hidden=!open;button.setAttribute('aria-expanded',String(open))};
document.addEventListener('pointerdown',event=>{const control=document.querySelector('.filter-control');if(control&&!control.contains(event.target))closeFilterPanel()},true);
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('#filterPanel').hidden){closeFilterPanel();$('#filterToggle').focus()}});
document.querySelectorAll('.filter-chip').forEach(button=>button.onclick=()=>{const group=button.dataset.filterGroup,value=button.dataset.filterValue,off=state.filterOff[group],turnOff=button.getAttribute('aria-pressed')==='true';if(turnOff){off.add(value);button.setAttribute('aria-pressed','false');button.classList.add('off')}else{off.delete(value);button.setAttribute('aria-pressed','true');button.classList.remove('off')}localStorage.setItem('wiseStepsFilters',JSON.stringify({stage:[...state.filterOff.stage],priority:[...state.filterOff.priority]}));updateFilterToggle();render()});
$('#settings').onclick=()=>{$('#settingsShade').classList.add('open');updateSettings();if(state.user){loadTokens();loadPasskeys()}};
function closeSettings(){$('#newToken').textContent='';$('#newToken').hidden=true;$('#settingsShade').classList.remove('open')}
$('#settingsCancel').onclick=closeSettings;
$('#settingsShade').onclick=e=>{if(e.target.id==='settingsShade')closeSettings()};
$('#googleDisconnect').onclick=async()=>{try{await post('auth/logout',{});clearSession();closeSettings();await load()}catch(e){toast(e.message)}};
async function loadTokens(){
  try{const data=await api('tokens');$('#tokenList').replaceChildren();
    for(const t of data.tokens){const line=document.createElement('p'),button=document.createElement('button');line.textContent=t.label+' ';button.textContent='Revocar';button.onclick=async()=>{await post('tokens/revoke',{hash:t.hash});await loadTokens()};line.append(button);$('#tokenList').append(line)}
  }catch(e){toast(e.message)}
}
$('#createToken').onclick=async()=>{try{const data=await post('tokens',{label:'Chezy'});$('#newToken').textContent=data.token;$('#newToken').hidden=false;await loadTokens()}catch(e){toast(e.message)}};
$('#taskForm').onsubmit=async e=>{
  e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget).entries());
  const old=state.rows.find(t=>String(t.ID)===String(values.ID));
  const updatedAt=new Intl.DateTimeFormat('es-PR').format(new Date());
  if(state.formMode==='project'){
    const name=values.Nombre.trim();
    const project={...old,Nombre:name,Notas:$('#projectNotes').value,Etapa:values.Etapa||'Por Hacer',Prioridad:values.Prioridad||'Media',Estado:legacyState(values.Etapa||'Por Hacer'),[LEGACY_TITLE_HEADER]:name,Proyecto:name,Padre:'',Actualizado:updatedAt};
    if(await write(project))$('#shade').classList.remove('open');
    return;
  }
  const name=values.Nombre.trim();
  if(values.Proyecto==='__convert__'){
    const project={...(old||{}),...values,Nombre:name,Notas:values.Notas||'', [LEGACY_TITLE_HEADER]:name,Proyecto:name,Padre:'',Etapa:values.Etapa||'Por Hacer',Prioridad:values.Prioridad||'Media',Estado:legacyState(values.Etapa||'Por Hacer'),Actualizado:updatedAt};
    if(await write(project))$('#shade').classList.remove('open');
    return;
  }
  const keepCurrent=values.Proyecto==='__keep_current__';
  const selected=keepCurrent?projectFor(old,projectRecords()):activeProjectRecords().find(p=>String(p.ID)===String(values.Proyecto));
  if(!selected){toast('Elegí un proyecto activo para la tarea');return}
  const task={...(old||{}),...values,Nombre:name,Notas:values.Notas||'', [LEGACY_TITLE_HEADER]:name,Proyecto:selected._projectName,Padre:keepCurrent?old.Padre:selected.ID};
  task.Estado=legacyState(task.Etapa);task.Actualizado=updatedAt;
  if(await write(task))$('#shade').classList.remove('open');
};
function enableBoardDrag(){
  const viewport=$('.board-wrap');
  let drag=null,suppressClickAt=0;
  viewport.addEventListener('pointerdown',event=>{
    if(event.pointerType!=='mouse'||event.button!==0)return;
    drag={pointerId:event.pointerId,startX:event.clientX,startLeft:viewport.scrollLeft,moved:false};
  });
  viewport.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.pointerId)return;
    const dx=event.clientX-drag.startX;
    if(!drag.moved&&Math.abs(dx)>5){
      drag.moved=true;viewport.classList.add('dragging');
      if(viewport.setPointerCapture)viewport.setPointerCapture(event.pointerId);
    }
    if(drag.moved){viewport.scrollLeft=drag.startLeft-dx;event.preventDefault()}
  });
  const endDrag=event=>{
    if(!drag||(event.pointerId!==undefined&&event.pointerId!==drag.pointerId))return;
    if(drag.moved)suppressClickAt=Date.now();
    drag=null;viewport.classList.remove('dragging');
  };
  viewport.addEventListener('pointerup',endDrag);
  viewport.addEventListener('pointercancel',endDrag);
  viewport.addEventListener('lostpointercapture',endDrag);
  viewport.addEventListener('click',event=>{
    if(suppressClickAt&&Date.now()-suppressClickAt<500){
      event.preventDefault();event.stopPropagation();suppressClickAt=0;
    }
  },true);
}
enableBoardDrag();
// D1 is restored using the Wise Steps session. Google is loaded only on request.
let hadController=!!navigator.serviceWorker?.controller,refreshingWorker=false;
if('serviceWorker'in navigator){
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(hadController&&!refreshingWorker){
      refreshingWorker=true;
      // Do not discard an open task draft when an update arrives.
      if(!$('#shade').classList.contains('open'))location.reload();
      else {refreshingWorker=false;toast('Actualización lista. Recargá al terminar de editar.')}
    }
    hadController=true;
  });
  window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>{
    reg.update().catch(()=>{});
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')reg.update().catch(()=>{})});
  }).catch(()=>{}));
}
let restoring=null;
async function restoreSession(){
  if(restoring)return restoring;
  restoring=(async()=>{
    if(!navigator.onLine){state.online=false;startup('offline');return}
    startup('loading');
    try{state.user=await api('session');await load()}
    catch(e){
      state.online=false;
      if(e.status===401){clearSession();startup('signedout')}
      else startup(e.network||!navigator.onLine?'offline':'error');
    }
    updateSettings();
  })().finally(()=>{restoring=null});
  return restoring;
}
function b64decode(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))}
function b64encode(buf){return btoa(Array.from(new Uint8Array(buf),b=>String.fromCharCode(b)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
async function usePasskey(purpose){
  if(!window.PublicKeyCredential||!navigator.credentials)throw Error('Este navegador no admite passkeys.');
  const options=await post('auth/passkey/options',{purpose});
  const publicKey={...options,challenge:b64decode(options.challenge)};
  let credential;
  if(purpose==='register'){
    publicKey.user={...options.user,id:b64decode(options.user.id)};
    publicKey.excludeCredentials=(options.excludeCredentials||[]).map(c=>({...c,id:b64decode(c.id)}));
    credential=await navigator.credentials.create({publicKey});
  }else{
    if(options.allowCredentials)publicKey.allowCredentials=options.allowCredentials.map(c=>({...c,id:b64decode(c.id)}));
    credential=await navigator.credentials.get({publicKey});
  }
  if(!credential)throw Error('Operación cancelada');
  const r=credential.response,response={clientDataJSON:b64encode(r.clientDataJSON)};
  if(purpose==='register'){
    response.attestationObject=b64encode(r.attestationObject);
    response.transports=r.getTransports?.()||[];
  }else{
    response.authenticatorData=b64encode(r.authenticatorData);response.signature=b64encode(r.signature);
    if(r.userHandle)response.userHandle=b64encode(r.userHandle);
  }
  const result=await post('auth/passkey/'+(purpose==='register'?'register':'login'),{
    id:credential.id,rawId:b64encode(credential.rawId),type:credential.type,response,
    clientExtensionResults:credential.getClientExtensionResults(),authenticatorAttachment:credential.authenticatorAttachment
  });
  if(purpose==='login'){state.user=result;closeSettings();await load()}
  else {toast('Passkey registrada');await loadPasskeys()}
  updateSettings();
}
async function loadPasskeys(){
  if(!state.user)return;
  try{
    const data=await api('auth/passkey/list');const list=$('#passkeyList');list.replaceChildren();
    for(const p of data.passkeys){
      const line=document.createElement('p'),button=document.createElement('button');
      line.textContent='Passkey · '+new Date(p.created*1000).toLocaleDateString('es-PR')+' ';
      button.textContent='Quitar';button.onclick=async()=>{if(!confirm('¿Quitar esta passkey?'))return;try{await post('auth/passkey/remove',{id:p.id});await loadPasskeys()}catch(e){toast(e.message)}};
      line.append(button);list.append(line);
    }
  }catch(e){toast(e.message)}
}
$('#passkeyLogin').onclick=()=>usePasskey('login').catch(e=>toast(e.name==='NotAllowedError'?'Operación cancelada':e.message));
$('#addPasskey').onclick=()=>usePasskey('register').catch(e=>toast(e.name==='NotAllowedError'?'Operación cancelada':e.message));
$('#googleLogin').onclick=()=>showLogin().catch(e=>toast(e.message));
$('#startupLogin').onclick=()=>$('#settings').click();
$('#startupRetry').onclick=restoreSession;
window.addEventListener('online',restoreSession);
setInterval(()=>{if(navigator.onLine&&document.visibilityState==='visible'&&['offline','error'].includes(state.status))restoreSession()},15000);
window.addEventListener('offline',()=>{state.online=false;startup('offline')});
window.addEventListener('pageshow',e=>{if(e.persisted)restoreSession()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&navigator.onLine)restoreSession()});
updateSettings();restoreFilterButtons();startup('loading');restoreSession();


