const DEFAULT_MIN_CONTENT_HEIGHT=72;
const GPS_MIN_CONTENT_HEIGHT=128;
const PAGER_HEIGHT=28;
const FIT_EPSILON=1;
const LAYOUT_SCHEMA=2;
const DEFAULT_HEIGHT_FACTOR=1.2;
const PAGE_TRANSITION_MS=220;
const MIN_SCAN_STEP=8;

function readJson(key,fallback){try{const value=JSON.parse(localStorage.getItem(key)||'null');return value??fallback}catch{return fallback}}
function writeJson(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch{}}
function isLocalRuntime(){const params=new URLSearchParams(location.search);return window.BoatStationRuntime?.isServer()??(params.get('mode')==='station'||!!window.CoreBridge||!!window.BoatStationCore||!!window.NativeBridge)}
function storageBase(){if(isLocalRuntime())return'bs.pageLayout.local';const station=localStorage.getItem('bs.remote.activeStation')||'default';return`bs.pageLayout.remote.${station}`}
function storageKey(){return`${storageBase()}.v${LAYOUT_SCHEMA}`}
function legacyStorageKey(){return`${storageBase()}.v1`}
function initialState(){const current=readJson(storageKey(),null);if(current&&typeof current==='object')return{pages:current.pages||{},contentHeights:current.contentHeights||{}};const legacy=readJson(legacyStorageKey(),null);return{pages:legacy?.pages&&typeof legacy.pages==='object'?legacy.pages:{},contentHeights:{}}}

export function createPageLayoutEngine(cards){
  let key=storageKey(),state=initialState(),resize=null,validationQueued=false;
  const validationCards=new Set(),minimumCache=new WeakMap();
  function ensureScope(){const next=storageKey();if(next===key)return;key=next;state=initialState()}
  function persist(){ensureScope();writeJson(key,state)}
  function pageCount(card){return card?.querySelectorAll('.page').length||0}
  function getPage(id,count){ensureScope();const raw=Number(state.pages?.[id])||0;return Math.max(0,Math.min(Math.max(0,count-1),raw))}
  function currentPage(card){const id=card?.dataset?.id;return id?getPage(id,pageCount(card)):0}
  function pageElement(card,page=currentPage(card)){return card?.querySelector(`.page[data-page="${page}"]`)||null}
  function contentElement(card,page=currentPage(card)){return pageElement(card,page)?.querySelector(':scope > .page-content')||null}
  function savedContentHeight(id,page){ensureScope();const value=state.contentHeights?.[id]?.[page];return Number.isFinite(Number(value))?Number(value):null}
  function saveContentHeight(id,page,height){if(!id||!Number.isFinite(height))return;ensureScope();state.contentHeights[id]||(state.contentHeights[id]={});state.contentHeights[id][page]=Math.round(height);persist()}
  function isLeafTextElement(el){return el instanceof HTMLElement&&!el.children.length&&!!String(el.textContent||'').trim()}
  function isOutOfFlow(style){return style.position==='absolute'||style.position==='fixed'}
  function hasVerticalClip(el){if(!(el instanceof HTMLElement)||el===document.body)return false;const style=getComputedStyle(el);if(style.display==='none'||style.visibility==='hidden'||isOutOfFlow(style))return false;if(el.tagName==='CANVAS'||el.tagName==='SVG'||isLeafTextElement(el))return false;if(!['hidden','clip','auto','scroll'].includes(style.overflowY))return false;return el.scrollHeight>el.clientHeight+FIT_EPSILON}
  function contentFits(content){const root=content.getBoundingClientRect(),top=root.top-FIT_EPSILON,bottom=root.bottom+FIT_EPSILON;if(content.scrollHeight>content.clientHeight+FIT_EPSILON)return false;for(const el of content.querySelectorAll('*')){const style=getComputedStyle(el);if(style.display==='none'||style.visibility==='hidden'||isOutOfFlow(style))continue;const rect=el.getBoundingClientRect();if(rect.width<=0&&rect.height<=0)continue;if(rect.top<top||rect.bottom>bottom||hasVerticalClip(el))return false}return true}
  function minimumContentHeight(content,force=false){
    if(!content)return DEFAULT_MIN_CONTENT_HEIGHT;const pageEl=content.closest('.page');if(!pageEl)return DEFAULT_MIN_CONTENT_HEIGHT;const width=Math.round(content.getBoundingClientRect().width),cached=minimumCache.get(content);if(content.closest('.card')?.dataset?.id==='gps'){minimumCache.set(content,{width,height:GPS_MIN_CONTENT_HEIGHT});return GPS_MIN_CONTENT_HEIGHT}if(content.closest('.card')?.dataset?.id==='socCalculation'){
      const editor=content.querySelector('.soc-calculation-module'),panel=editor?.querySelector('.battery-history-soc-curve');
      const measured=Math.max(content.scrollHeight||0,editor?.scrollHeight||0,panel?.scrollHeight||0,editor?.getBoundingClientRect().height||0,panel?.getBoundingClientRect().height||0);
      const minimum=Math.max(DEFAULT_MIN_CONTENT_HEIGHT,Math.ceil(measured+4));minimumCache.set(content,{width,height:minimum});return minimum
    }if(content.closest('.card')?.dataset?.id==='batteryHistory'){
      const history=content.querySelector('.battery-history-page'),chart=history?.querySelector('.battery-history-chart');
      if(history&&chart){
        const children=[...history.children].filter(el=>getComputedStyle(el).display!=='none'),style=getComputedStyle(history),gap=parseFloat(style.rowGap)||0;
        let height=(parseFloat(style.paddingTop)||0)+(parseFloat(style.paddingBottom)||0)+Math.max(0,children.length-1)*gap;
        for(const el of children){const itemStyle=getComputedStyle(el);let itemHeight;if(el===chart)itemHeight=Math.max(56,parseFloat(itemStyle.minHeight)||0);else if(el.matches('details')){const summary=el.querySelector('summary');itemHeight=(summary?.getBoundingClientRect().height||32)+(parseFloat(itemStyle.borderTopWidth)||0)+(parseFloat(itemStyle.borderBottomWidth)||0);if(el.open){const body=el.querySelector('.battery-history-soc-curve-content');itemHeight+=Math.min(80,body?.getBoundingClientRect().height||0)}}else itemHeight=el.getBoundingClientRect().height;height+=itemHeight+(parseFloat(itemStyle.marginTop)||0)+(parseFloat(itemStyle.marginBottom)||0)}
        const minimum=Math.max(DEFAULT_MIN_CONTENT_HEIGHT,Math.ceil(height+2));minimumCache.set(content,{width,height:minimum});return minimum
      }
    }if(!force&&cached&&Math.abs(cached.width-width)<=1)return cached.height;
    const previous=pageEl.style.getPropertyValue('--page-content-height'),previousOverflow=content.style.overflow;content.style.overflow='hidden';const ceiling=Math.max(900,window.innerHeight*1.4);let minimum=ceiling,lastFail=DEFAULT_MIN_CONTENT_HEIGHT-1;
    const test=h=>{pageEl.style.setProperty('--page-content-height',`${h}px`);pageEl.getBoundingClientRect();return contentFits(content)};
    for(let h=DEFAULT_MIN_CONTENT_HEIGHT;h<=ceiling;h+=MIN_SCAN_STEP){if(test(h)){minimum=h;break}lastFail=h}
    for(let h=Math.max(DEFAULT_MIN_CONTENT_HEIGHT,lastFail+1);h<minimum;h++){if(test(h)){minimum=h;break}}
    if(previous)pageEl.style.setProperty('--page-content-height',previous);else pageEl.style.removeProperty('--page-content-height');content.style.overflow=previousOverflow;pageEl.getBoundingClientRect();minimum=Math.max(DEFAULT_MIN_CONTENT_HEIGHT,Math.ceil(minimum));minimumCache.set(content,{width,height:minimum});return minimum;
  }
  function defaultContentHeight(content,force=false){return Math.ceil(minimumContentHeight(content,force)*DEFAULT_HEIGHT_FACTOR)}
  function pageHeightValue(card,page){const pageEl=pageElement(card,page);if(!pageEl)return null;const value=parseFloat(pageEl.style.getPropertyValue('--page-content-height'));return Number.isFinite(value)?value:null}
  function syncViewportHeight(card,page=currentPage(card),animate=false){const pageEl=pageElement(card,page),viewport=card?.querySelector('.viewport');if(!pageEl||!viewport)return;const height=Math.ceil(pageEl.getBoundingClientRect().height);if(!height)return;viewport.style.transition=animate?`height ${PAGE_TRANSITION_MS}ms ease`:'none';viewport.style.height=`${height}px`;if(animate)setTimeout(()=>{if(viewport.isConnected)viewport.style.transition='none'},PAGE_TRANSITION_MS+30)}
  function applyContentHeight(card,page=currentPage(card),height=null,{syncViewport=false,animateViewport=false,measure=false}={}){
    const pageEl=pageElement(card,page),content=contentElement(card,page);
    if(!pageEl||!content)return null;
    const id=card.dataset.id;
    let target=height;
    if(!Number.isFinite(target)){
      const saved=savedContentHeight(id,page);
      if(id==='batteries'&&page===0){
        const compactKey=`${storageBase()}.batteryOverviewCompact.v5`;
        let migrated=false;try{migrated=localStorage.getItem(compactKey)==='1'}catch{}
        if(!migrated){target=minimumContentHeight(content,true);try{localStorage.setItem(compactKey,'1')}catch{}}
        else target=saved;
      }else if(id==='socCalculation'){
        const needed=defaultContentHeight(content,true);target=Number.isFinite(saved)?Math.max(saved,needed):needed;
      }else if(id==='batteryHistory'){
        const compactKey=`${storageBase()}.batteryHistoryCompact.v1`;let migrated=false;
        try{migrated=localStorage.getItem(compactKey)==='1'}catch{}
        if(!migrated){const compactHeight=defaultContentHeight(content,true);target=Number.isFinite(saved)?Math.min(saved,compactHeight):compactHeight;try{localStorage.setItem(compactKey,'1')}catch{}}
        else target=saved;
      }else target=saved;
      if(!Number.isFinite(target))target=defaultContentHeight(content,true);
    }
    if(measure)target=Math.max(minimumContentHeight(content,true),Math.round(target));
    else target=Math.max(id==='socCalculation'?minimumContentHeight(content):DEFAULT_MIN_CONTENT_HEIGHT,Math.round(target));
    pageEl.style.setProperty('--page-content-height',`${target}px`);
    const persistedTarget=Math.max(DEFAULT_MIN_CONTENT_HEIGHT,target-(Number(card.dataset.layoutTransientExpansion)||0));
    if(savedContentHeight(id,page)!==persistedTarget)saveContentHeight(id,page,persistedTarget);
    if(syncViewport)syncViewportHeight(card,page,animateViewport);
    return target;
  }
  function initializePageHeights(card){if(!card)return;for(const pageEl of card.querySelectorAll('.page[data-page]')){const page=Number(pageEl.dataset.page);if(Number.isFinite(page))applyContentHeight(card,page)}}
  function resetModule(card){if(!card?.dataset?.id)return false;const id=card.dataset.id,pages=[...card.querySelectorAll('.page[data-page]')];ensureScope();state.contentHeights[id]={};for(const pageEl of pages){const page=Number(pageEl.dataset.page),content=pageEl.querySelector(':scope > .page-content');if(!Number.isFinite(page)||!content)continue;pageEl.style.removeProperty('--page-content-height');minimumCache.delete(content);const height=defaultContentHeight(content,true);state.contentHeights[id][page]=height;pageEl.style.setProperty('--page-content-height',`${height}px`)}persist();syncViewportHeight(card,currentPage(card),false);window.dispatchEvent(new CustomEvent('boatstation-module-size-reset',{detail:{id,card}}));return true}
  function updatePager(card,page=currentPage(card)){card?.querySelectorAll('.pager').forEach(pager=>pager.querySelectorAll('span').forEach((dot,i)=>dot.classList.toggle('on',i===page)))}
  function validateCard(card,measure=false){if(!card||!card.isConnected||card.classList.contains('collapsed')||(resize&&resize.card===card))return;const page=currentPage(card),wanted=pageHeightValue(card,page)??savedContentHeight(card.dataset.id,page);applyContentHeight(card,page,wanted,{syncViewport:true,measure})}
  function queueValidation(card=null,measure=false){if(card)validationCards.add(card);else cards?.querySelectorAll('.card').forEach(c=>validationCards.add(c));if(measure)for(const c of validationCards)c.dataset.layoutRemeasure='1';if(validationQueued)return;validationQueued=true;requestAnimationFrame(()=>{validationQueued=false;const list=[...validationCards];validationCards.clear();list.forEach(c=>{const force=c.dataset.layoutRemeasure==='1';delete c.dataset.layoutRemeasure;validateCard(c,force)})})}
  function mountCard(card){if(!card)return;initializePageHeights(card);const page=currentPage(card),track=card.querySelector('.track');if(track){track.style.transition='none';track.style.transform=`translate3d(-${page*100}%,0,0)`;track.getBoundingClientRect();track.style.transition=''}updatePager(card,page);syncViewportHeight(card,page,false)}
  function mountAll(){cards?.querySelectorAll('.card').forEach(mountCard)}
  function setPage(card,page,{animate=true}={}){if(!card)return 0;const id=card.dataset.id,count=pageCount(card);if(!id||!count)return 0;page=Math.max(0,Math.min(count-1,Number(page)||0));ensureScope();state.pages[id]=page;persist();applyContentHeight(card,page,savedContentHeight(id,page));const track=card.querySelector('.track');if(track){track.style.transition=animate?'':'none';track.style.transform=`translate3d(-${page*100}%,0,0)`;if(!animate){track.getBoundingClientRect();track.style.transition=''}}updatePager(card,page);syncViewportHeight(card,page,animate);window.dispatchEvent(new CustomEvent('boatstation-page-change',{detail:{id,page,card}}));return page}
  function refreshPage(card,page=currentPage(card)){if(!card)return;updatePager(card,page);const live=pageHeightValue(card,page)??savedContentHeight(card.dataset.id,page);applyContentHeight(card,page,live,{syncViewport:page===currentPage(card),measure:false})}
  function maxContentHeight(){return Math.max(1200,window.innerHeight*1.75)}
  function finishResize(event){if(!resize||event.pointerId!==resize.pointerId)return false;const current=resize,content=contentElement(current.card,current.page),pageEl=pageElement(current.card,current.page);resize=null;let height=pageHeightValue(current.card,current.page)||current.startH;if(content&&pageEl){minimumCache.delete(content);height=Math.max(height,minimumContentHeight(content,true));pageEl.style.setProperty('--page-content-height',`${Math.round(height)}px`);syncViewportHeight(current.card,current.page,false)}current.card.classList.remove('resizing');saveContentHeight(current.id,current.page,Math.max(DEFAULT_MIN_CONTENT_HEIGHT,height-(Number(current.card.dataset.layoutTransientExpansion)||0)));window.dispatchEvent(new CustomEvent('boatstation-page-resize-end',{detail:{id:current.id,page:current.page,height,card:current.card}}));return true}
  cards?.addEventListener('pointerdown',event=>{const handle=event.target.closest('.resize-handle');if(!handle||event.isPrimary===false||(event.pointerType==='mouse'&&event.button!==0))return;const card=handle.closest('.card');if(!card||card.classList.contains('collapsed'))return;const page=currentPage(card),content=contentElement(card,page);if(!content)return;event.preventDefault();event.stopImmediatePropagation();card.classList.add('resizing');const startH=pageHeightValue(card,page)??savedContentHeight(card.dataset.id,page)??defaultContentHeight(content);resize={pointerId:event.pointerId,card,id:card.dataset.id,page,startY:event.clientY,startH};window.dispatchEvent(new CustomEvent('boatstation-page-resize-start',{detail:{id:resize.id,page,card}}));try{handle.setPointerCapture(event.pointerId)}catch{}},{capture:true});
  window.addEventListener('pointermove',event=>{if(!resize||event.pointerId!==resize.pointerId)return;event.preventDefault();event.stopImmediatePropagation();const next=Math.max(DEFAULT_MIN_CONTENT_HEIGHT,Math.min(maxContentHeight(),resize.startH+(event.clientY-resize.startY))),pageEl=pageElement(resize.card,resize.page);if(pageEl){pageEl.style.setProperty('--page-content-height',`${Math.round(next)}px`);syncViewportHeight(resize.card,resize.page,false)}},{capture:true,passive:false});
  window.addEventListener('pointerup',event=>{if(finishResize(event)){event.preventDefault();event.stopImmediatePropagation()}},{capture:true});window.addEventListener('pointercancel',event=>{if(finishResize(event))event.stopImmediatePropagation()},{capture:true});
  window.addEventListener('resize',()=>{minimumCache.clear?.();queueValidation(null,true)});document.fonts?.ready?.then(()=>queueValidation(null,true)).catch?.(()=>{});
  function adjustPageHeight(card,delta){if(!card||!Number.isFinite(delta))return null;const page=currentPage(card),height=pageHeightValue(card,page)??savedContentHeight(card.dataset.id,page)??DEFAULT_MIN_CONTENT_HEIGHT;card.dataset.layoutTransientExpansion=String(Math.max(0,(Number(card.dataset.layoutTransientExpansion)||0)+delta));const result=applyContentHeight(card,page,height+delta,{syncViewport:true,measure:false});window.dispatchEvent(new CustomEvent('boatstation-page-resize-end',{detail:{id:card.dataset.id,page,height:result,card}}));return result}
  const api={adjustPageHeight,mountCard,mountAll,currentPage,getPage,setPage,refreshPage,contentElement,savedContentHeight,saveContentHeight,defaultContentHeight,minimumContentHeight,resetModule,validateCard,validateAll:()=>queueValidation(),isResizing:()=>!!resize,pagerHeight:PAGER_HEIGHT};window.BoatStationPageLayout=api;return api;
}
