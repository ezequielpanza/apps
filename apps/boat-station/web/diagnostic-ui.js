// Deliberately isolated shell for the signed 1.2.238 diagnostic APK.
// This entry point imports no Boat Station modules and reads/writes no persisted data.
const names=[
  ['gps','Ubicación'],['batteries','Baterías'],['solar','Energía Solar'],
  ['batteryHistory','Histórico de carga'],['socCalculation','Cálculo de SOC'],
  ['batteryStats','Campos de estadística'],['phone','Estado del teléfono'],
  ['seastate','Boat Status'],['seastateHistory','Histórico de Boat Status']
];
const cards=document.getElementById('cards');
const menu=document.getElementById('menuSheet');
const add=document.getElementById('addBtn');
const version=document.getElementById('brandVersion');
if(version)version.textContent=' 1.2.238 DIAG';
window.__bsDiagnosticMode=true;
window.__bsModuleRuntimeStarted=false;
window.__bsDiagnosticCounts={gps:0,battery:0,solar:0,phone:0,seastate:0};
if(add)add.hidden=true;
menu.innerHTML='<div class="sheet-inner"><div class="handle"></div><h3>Boat Station · 1.2.238 diagnóstico</h3><p id="startupStatus" role="status">Interfaz diagnóstica lista · lógica de módulos detenida</p><p class="subtle">Esta APK no inicia sensores, consultas, sincronización, alarmas ni migraciones. No muestra lecturas.</p></div>';
cards.innerHTML=names.map(([id,name])=>`<section class="card" data-id="${id}"><header class="card-head"><span class="dot"></span><span class="title">${name}</span><span class="summary">Desactivado en esta prueba</span><button class="collapse-toggle" type="button" data-collapse-module aria-expanded="true" aria-label="Minimizar ${name}"><span data-collapse-icon aria-hidden="true">⌄</span></button></header><div class="card-body"><div class="viewport"><div class="track"><div class="page" data-page="0" style="--page-content-height:170px"><div class="page-content"><div class="placeholder">Módulo detenido para diagnóstico.<br>No se consultan sensores ni se muestran lecturas.</div></div></div></div></div></div><button class="resize-handle" type="button" aria-label="Cambiar tamaño del contenido"><i></i><i></i><i></i></button></section>`).join('');
const menuButton=document.getElementById('menuBtn');
menuButton?.addEventListener('click',()=>menu.classList.add('open'));
menu.addEventListener('click',event=>{if(event.target===menu)menu.classList.remove('open')});
document.addEventListener('keydown',event=>{if(event.key==='Escape')menu.classList.remove('open')});
cards.addEventListener('click',event=>{
  const button=event.target.closest('[data-collapse-module]');
  if(!button)return;
  const card=button.closest('.card');
  const collapsed=!card.classList.contains('collapsed');
  card.classList.toggle('collapsed',collapsed);
  button.setAttribute('aria-expanded',String(!collapsed));
  button.setAttribute('aria-label',`${collapsed?'Expandir':'Minimizar'} ${card.querySelector('.title').textContent}`);
  button.querySelector('[data-collapse-icon]').textContent=collapsed?'›':'⌄';
});
let resize=null;
cards.addEventListener('pointerdown',event=>{
  const handle=event.target.closest('.resize-handle');
  if(!handle)return;
  const card=handle.closest('.card'),page=card.querySelector('.page');
  resize={handle,card,page,startY:event.clientY,startHeight:parseFloat(getComputedStyle(page).getPropertyValue('--page-content-height'))||170};
  card.classList.add('resizing');
  try{handle.setPointerCapture(event.pointerId)}catch{}
  event.preventDefault();
});
cards.addEventListener('pointermove',event=>{
  if(!resize)return;
  const height=Math.max(120,Math.min(720,resize.startHeight+event.clientY-resize.startY));
  resize.page.style.setProperty('--page-content-height',`${height}px`);
  event.preventDefault();
});
const endResize=()=>{if(!resize)return;resize.card.classList.remove('resizing');resize=null};
cards.addEventListener('pointerup',endResize);cards.addEventListener('pointercancel',endResize);cards.addEventListener('lostpointercapture',endResize);
document.documentElement.classList.add('bs-diagnostic-ui');
