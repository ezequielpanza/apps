const STAGES=['Por Hacer','Esperando','En Progreso','Hecho'];
const PRIORITIES=['Wish','Baja','Media','Alta','ASAP'];
const state={rows:[],demo:true};
const API_URL=()=>localStorage.getItem('wiseStepsAppsScriptUrl')||'';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function stageOf(t){if(STAGES.includes(t.Etapa))return t.Etapa;const s=String(t.Estado||'').toLowerCase();if(/listo|completad/.test(s))return'Hecho';if(/curso/.test(s))return'En Progreso';if(/pendiente/.test(s))return'Por Hacer';return'Esperando'}
function legacyState(stage){return({'Por Hacer':'Pendiente','Esperando':'En espera','En Progreso':'En curso','Hecho':'Listo'})[stage]||'Pendiente'}
function stageClass(s){return s.toLowerCase().replaceAll(' ','-')}
function priorityClass(s){return s==='ASAP'?'asap':String(s||'').toLowerCase()}
function render(){
  const q=$('#search').value.trim().toLowerCase(), filter=$('#filter').value;
  const rows=state.rows.map(t=>({...t,_stage:stageOf(t)}));
  const filtered=rows.filter(t=>(filter==='all'||t._stage===filter)&&`${t.Proyecto||''} ${t['Tarea o pendiente']||''} ${t['Próximo paso']||''} ${t.Prioridad||''}`.toLowerCase().includes(q));
  $('#pendingCount').textContent=rows.filter(t=>t._stage!=='Hecho').length;
  $('#doingCount').textContent=rows.filter(t=>t._stage==='En Progreso').length;
  $('#doneCount').textContent=rows.filter(t=>t._stage==='Hecho').length;
  if(!filtered.length){$('#tasks').innerHTML=`<div class="empty">${q?'No hay coincidencias':'No hay tareas para mostrar'}</div>`;return}
  const projects=[];const groups=new Map();
  filtered.forEach(t=>{const name=t.Proyecto||'Sin proyecto';if(!groups.has(name)){groups.set(name,[]);projects.push(name)}groups.get(name).push(t)});
  $('#tasks').innerHTML=projects.map(project=>{
    const list=groups.get(project);
    return `<section class="project-column"><header class="project-head"><h2>${esc(project)}</h2><span>${list.length}</span></header><div class="project-tasks">${list.map(t=>{
      const done=t._stage==='Hecho';const priority=PRIORITIES.includes(t.Prioridad)?t.Prioridad:'';
      const next=t['Próximo paso']?`<div class="task-next">${esc(t['Próximo paso'])}</div>`:'';
      const date=t['Próximo control / fecha']?`<span class="due">${esc(t['Próximo control / fecha'])}</span>`:'';
      return `<article class="task ${done?'done':''} ${t.Padre?'child':''}" data-id="${esc(t.ID)}"><button class="check ${done?'checked':''}" aria-label="${done?'Marcar por hacer':'Marcar hecho'}">${done?'✓':''}</button><button class="task-main edit" aria-label="Editar ${esc(t['Tarea o pendiente'])}"><span class="task-title">${t.Padre?'<span class="parent-mark">↳</span>':''}${esc(t['Tarea o pendiente']||'Sin título')}</span>${next}</button><div class="task-bottom"><span class="chip stage ${stageClass(t._stage)}">${esc(t._stage)}</span>${priority?`<span class="chip priority ${priorityClass(priority)}">${esc(priority)}</span>`:''}${date}</div></article>`
    }).join('')}</div></section>`
  }).join('');
  document.querySelectorAll('.check').forEach(el=>el.onclick=()=>complete(el.closest('.task').dataset.id));
  document.querySelectorAll('.task-main').forEach(el=>el.onclick=()=>edit(el.closest('.task').dataset.id));
}
function toast(msg){const x=$('#toast');x.textContent=msg;x.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>x.classList.remove('show'),2800)}
async function load(){if(!API_URL()){state.rows=[];state.demo=true;$('#connection').textContent='Planilla sin conectar';render();return}try{const r=await fetch(API_URL()+'?action=list',{redirect:'follow'});const d=await r.json();if(!d.ok)throw Error(d.error);state.rows=d.rows||[];state.demo=false;$('#connection').textContent='Drive conectado';render()}catch(e){state.rows=[];$('#connection').textContent='Sin conexión';render();toast('No se pudo leer la planilla. Revisá el enlace de Apps Script.')}}
async function write(task){if(state.demo){toast('Conectá la planilla para guardar cambios');return false}try{const r=await fetch(API_URL(),{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'upsert',task})});const d=await r.json();if(!d.ok)throw Error(d.error);await load();return true}catch(e){toast('No se pudo guardar: '+e.message);return false}}
function openForm(task){const form=$('#taskForm');form.reset();const f=form.elements;f.ID.value=task?.ID||'';for(const key of ['Proyecto','Tarea o pendiente','Próximo paso','Próximo control / fecha','Padre','Prioridad'])f[key].value=task?.[key]||'';f.Etapa.value=task?stageOf(task):'Por Hacer';$('#formTitle').textContent=task?'Editar tarea':'Nueva tarea';$('#shade').classList.add('open')}
function edit(id){const t=state.rows.find(x=>String(x.ID)===String(id));if(t)openForm(t)}
async function complete(id){const t=state.rows.find(x=>String(x.ID)===String(id));if(!t)return;const updated={...t,Etapa:stageOf(t)==='Hecho'?'Por Hacer':'Hecho'};updated.Estado=legacyState(updated.Etapa);updated.Actualizado=new Intl.DateTimeFormat('es-PR').format(new Date());await write(updated)}
$('#addTask').onclick=()=>openForm(null);
$('#cancel').onclick=()=>$('#shade').classList.remove('open');
$('#shade').onclick=e=>{if(e.target.id==='shade')$('#shade').classList.remove('open')};
$('#search').oninput=render;$('#filter').onchange=render;
$('#settings').onclick=()=>{$('#settingsForm').elements.apiUrl.value=API_URL();$('#settingsShade').classList.add('open')};
$('#settingsCancel').onclick=()=>$('#settingsShade').classList.remove('open');
$('#settingsShade').onclick=e=>{if(e.target.id==='settingsShade')$('#settingsShade').classList.remove('open')};
$('#settingsForm').onsubmit=async e=>{e.preventDefault();localStorage.setItem('wiseStepsAppsScriptUrl',e.currentTarget.elements.apiUrl.value.trim());$('#settingsShade').classList.remove('open');await load()};
$('#taskForm').onsubmit=async e=>{e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget).entries());const old=state.rows.find(t=>String(t.ID)===String(values.ID));const task={...(old||{}),...values};task.Estado=legacyState(task.Etapa);task.Actualizado=new Intl.DateTimeFormat('es-PR').format(new Date());if(await write(task))$('#shade').classList.remove('open')};
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
load();
