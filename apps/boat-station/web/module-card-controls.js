export function bindModuleCollapse(cards,ui,layout){
  if(!cards||cards.dataset.moduleCollapseBound==='1')return;
  cards.dataset.moduleCollapseBound='1';
  cards.addEventListener('click',event=>{
    const button=event.target?.closest?.('[data-collapse-module]');
    if(!button||!cards.contains(button))return;
    const card=button.closest('.card'),id=card?.dataset?.id;
    if(!card||!id)return;
    const collapsed=!card.classList.contains('collapsed');
    ui.collapsed[id]=collapsed;
    card.classList.toggle('collapsed',collapsed);
    button.setAttribute('aria-expanded',String(!collapsed));
    button.setAttribute('aria-label',`${collapsed?'Expandir':'Minimizar'} ${card.querySelector('.title')?.textContent?.trim()||'módulo'}`);
    const icon=button.querySelector('[data-collapse-icon]');
    if(icon)icon.textContent=collapsed?'›':'⌄';
    if(!collapsed)layout?.mountCard?.(card);
  });
}

export function bindSampleFreshness(cards){
  if(!cards||cards.dataset.sampleFreshnessBound==='1')return;
  cards.dataset.sampleFreshnessBound='1';
  window.addEventListener('boatstation-sample-freshness',event=>{
    const id=String(event.detail?.id||''),value=event.detail?.value;
    const card=[...cards.querySelectorAll('.card[data-id]')].find(item=>item.dataset.id===id);
    const badge=card?.querySelector('[data-sample-status]');
    if(!badge||!value)return;
    const status=String(value.status||'unknown'),source=String(value.source||'cache');
    badge.dataset.state=status;
    badge.textContent=status==='fresh'?'EN VIVO':status==='stale'?(source==='callback'?'ATRASADA':'CACHÉ'):'SIN DATO';
    const time=Number(value.sampleTime);
    badge.title=Number.isFinite(time)&&time>0?`Muestra: ${new Date(time).toLocaleTimeString()}`:'No hay una marca de tiempo de muestra';
  });
}
