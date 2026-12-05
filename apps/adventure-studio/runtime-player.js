import{ensureGameResource,ensureResource,findNode,walk}from'./project-model.js';

export function createRuntimePlayer({getTree,getResources,getActiveNode,assets,playButton}){
  const overlay=document.getElementById('runtimeOverlay');
  const stage=document.getElementById('runtimeStage');
  const bgImage=document.getElementById('runtimeBackground');
  const walkLayer=document.getElementById('runtimeWalkLayer');
  const actionLayer=document.getElementById('runtimeActionLayer');
  const actionZonesToggle=document.getElementById('runtimeActionZonesToggle');
  const actor=document.getElementById('runtimeActor');
  const status=document.getElementById('runtimeStatus');
  const closeButton=document.getElementById('runtimeCloseButton');
  const areasToggle=document.getElementById('runtimeAreasToggle');
  const talkButton=document.getElementById('runtimeTalkButton');
  let context=null,blobUrl=null,position={x:0,y:0},target=null,lastFrame=0,frame=0,raf=0,showAreas=false,showActionZones=false,facing=1,talkUntil=0,pendingActionZoneId=null;

  const characterSvg=`<svg viewBox="0 0 100 180" role="img" aria-label="Guybrush"><ellipse cx="51" cy="174" rx="31" ry="5" fill="#000" opacity=".28"/><path d="M24 112 19 161 34 164 45 125 59 164 76 161 69 110Z" fill="#70462f" stroke="#34251e" stroke-width="4"/><path d="m29 152-11 12 5 8 22 1 2-8-8-8Zm36 0-2 13 4 8 24-1 3-8-14-12Z" fill="#3f2d27"/><path d="M25 71Q50 59 75 72L80 120Q52 136 20 120Z" fill="#286486" stroke="#15384d" stroke-width="4"/><path d="m29 84 43 2-2 10-39 1Z" fill="#b58b45"/><path d="M40 65Q39 45 53 40 70 41 72 63L67 83 39 79Z" fill="#f0c39a" stroke="#724a39" stroke-width="3"/><path d="m65 57 20 5-18 7Z" fill="#e9b38b"/><path d="M40 51Q38 34 54 30 70 32 71 48L65 43 60 49 51 43 44 52Z" fill="#d3a34e"/><path d="M30 37Q43 14 73 24L93 34 75 38 65 33 54 39Z" fill="#292b32" stroke="#14161b" stroke-width="4"/><path d="M47 107 57 107 61 117 52 122 44 116Z" fill="#9c3428"/><path d="M45 70h4m12 0h4" stroke="#34251e" stroke-width="3" stroke-linecap="round"/></svg>`;
  actor.innerHTML=characterSvg;

  function activeContext(requestedRoomId=null){
    const tree=getTree(),active=findNode(tree,getActiveNode()?.id)?.node;
    let gameId=active?.gameId||(active?.itemType==='game'?active.id:null);
    let gameNode=gameId?findNode(tree,gameId)?.node:null;
    if(!gameNode){gameNode=tree.find(n=>n.kind==='root'&&n.id==='games')?.children?.find(n=>n.itemType==='game')||null;gameId=gameNode?.id;}
    if(!gameNode)return null;
    const rooms=[];walk([gameNode],node=>{if(node.kind==='item'&&node.itemType==='room')rooms.push(node);});
    const activeRoom=active?.itemType==='room'?rooms.find(r=>r.id===active.id):null;
    const roomNode=requestedRoomId?rooms.find(r=>r.id===requestedRoomId):activeRoom||rooms.find(r=>{const res=getResources().games?.[gameId]?.rooms?.[r.id];return res?.backgrounds?.length;});
    if(!roomNode)return null;
    const game=ensureGameResource(getResources(),gameId),room=ensureResource(getResources(),roomNode);
    const bg=room.backgrounds.find(b=>b.id===room.defaultBackgroundId)||room.backgrounds[0];
    const walkAreas=(room.walkAreas||[]).filter(a=>Array.isArray(a.points)&&a.points.length>=3);
    const placement=(room.characterPlacements||[]).find(item=>item.visible!==false&&game.characters?.[item.characterId]);
    const character=placement?game.characters[placement.characterId]:Object.values(game.characters||{})[0]||null;
    const actionZones=(room.actionZones||[]).filter(zone=>Array.isArray(zone.points)&&zone.points.length>=3);
    return game&&bg&&walkAreas.length?{game,room,roomNode,gameId,bg,walkAreas,character,placement,actionZones}:null;
  }
  function updateAvailability(){const ok=Boolean(activeContext());playButton.disabled=!ok;playButton.title=ok?'Play this room':'Add a background and at least one walk area to enable Play';}
  function sizeStage(width,height){stage.style.aspectRatio=`${width} / ${height}`;stage.style.setProperty('--game-width',width);stage.style.setProperty('--game-height',height);}
  function backgroundScale(bg,w,h){const iw=Math.max(1,Number(bg.width)||1),ih=Math.max(1,Number(bg.height)||1),mode=bg.scaleMode; if(mode==='fit-width'||mode==='fit-height'||mode==='fill')return Math.max(w/iw,h/ih);if(mode==='fit-inside')return Math.min(w/iw,h/ih);if(mode==='custom')return Math.max(.01,Number(bg.scale)||1);return 1;}
  function pointInPolygon(p,poly){let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if(((a.y>p.y)!==(b.y>p.y))&&(p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x))inside=!inside;}return inside;}
  function traversable(p){return context.walkAreas.some(a=>pointInPolygon(p,a.points));}
  function pathIsWalkable(a,b){const distance=Math.hypot(b.x-a.x,b.y-a.y),steps=Math.max(2,Math.ceil(distance/18));for(let i=0;i<=steps;i++){const t=i/steps;if(!traversable({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t}))return false;}return true;}
  function findSpawn(w,h,areas){const preferred=context?.room.playerStart;if(preferred&&areas.some(a=>pointInPolygon(preferred,a.points)))return{x:preferred.x,y:preferred.y};const placed=context?.placement;if(placed&&areas.some(a=>pointInPolygon({x:placed.x,y:placed.y},a.points)))return{x:placed.x,y:placed.y};let best=null;for(const a of areas){const xs=a.points.map(p=>p.x),ys=a.points.map(p=>p.y),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);const cx=(minX+maxX)/2,cy=(minY+maxY)/2;for(let radius=0;radius<Math.max(w,h);radius+=24){for(let oy=-radius;oy<=radius;oy+=24)for(let ox=-radius;ox<=radius;ox+=24){const p={x:Math.max(minX,Math.min(maxX,cx+ox)),y:Math.max(minY,Math.min(maxY,cy+oy))};if(pointInPolygon(p,a.points)){best=p;break;}}if(best)break;}if(best)return best;}return{x:w/2,y:h*.8};}
  function depthScaleAt(y){const cfg=context?.room?.depthScaling;if(!cfg?.enabled)return Number(context?.placement?.scale)||1;const ys=context.walkAreas.flatMap(area=>area.points.map(point=>Number(point.y))).filter(Number.isFinite);if(!ys.length)return Number(context?.placement?.scale)||1;const top=Math.min(...ys),bottom=Math.max(...ys),t=bottom>top?Math.max(0,Math.min(1,(y-top)/(bottom-top))):.5,far=Number(cfg.farScale)||.55,near=Number(cfg.nearScale)||1.2;return(Number(context?.placement?.scale)||1)*(far+(near-far)*t);}
  function setActorAnimation(name){const value=context?.character?.animations?.[name],src=typeof value==='string'?value:value?.dataUrl||value?.url||'';if(src){if(actor.dataset.animation!==name){const image=document.createElement('img');image.alt='';image.draggable=false;image.src=src;actor.replaceChildren(image);actor.dataset.animation=name;}}else if(actor.dataset.animation!=='fallback'){actor.innerHTML=characterSvg;actor.dataset.animation='fallback';}actor.classList.toggle('walking',name==='walk');actor.classList.toggle('step',frame%2===1);const flip=(context?.character?.mirrorHorizontal?-1:1)*facing;actor.style.transform='translate(-50%,-100%) scale('+depthScaleAt(position.y)+') scaleX('+flip+')';}
  function renderActor(){const {width,height}=context.game.settings;actor.style.left=(position.x/width*100)+'%';actor.style.top=(position.y/height*100)+'%';setActorAnimation(target?'walk':performance.now()<talkUntil?'talk':'stand');}

  function renderAreas(){const {width,height}=context.game.settings;walkLayer.setAttribute('viewBox',`0 0 ${width} ${height}`);walkLayer.innerHTML=context.walkAreas.map(a=>`<polygon points="${a.points.map(p=>`${p.x},${p.y}`).join(' ')}"></polygon>`).join('');walkLayer.classList.toggle('show',showAreas);}
  function renderActionZones(){const {width,height}=context.game.settings;actionLayer.setAttribute('viewBox','0 0 '+width+' '+height);actionLayer.innerHTML=context.actionZones.map(zone=>'<polygon data-action-zone-id="'+zone.id+'" points="'+zone.points.map(point=>point.x+','+point.y).join(' ')+'"></polygon>').join('');actionLayer.classList.toggle('show',showActionZones);}
  function animate(now){if(!target){raf=0;return;}const dt=Math.min(.05,(now-lastFrame)/1000||0);lastFrame=now;const dx=target.x-position.x,dy=target.y-position.y,d=Math.hypot(dx,dy),step=260*dt;if(d<=step){position={...target};target=null;frame++;renderActor();const zone=pendingActionZoneId&&context.actionZones.find(item=>item.id===pendingActionZoneId);pendingActionZoneId=null;status.textContent=zone?'Llegaste a '+zone.name+'.':'Guybrush llegó.';raf=0;if(zone)activateAction(zone);return;}position.x+=dx/d*step;position.y+=dy/d*step;frame++;renderActor();const entered=context.actionZones.find(zone=>zone.trigger==='enter'&&pointInPolygon(position,zone.points));if(entered){target=null;pendingActionZoneId=null;renderActor();raf=0;activateAction(entered);return;}raf=requestAnimationFrame(animate);}
  async function loadRoom(next,message){if(!next){status.textContent='El Room de destino no tiene fondo y área caminable.';return false;}const w=Number(next.game.settings.width)||1920,h=Number(next.game.settings.height)||1080,blob=await assets.get(next.bg.assetKey,next.bg.sourceUrl,next.bg.sourceEncoding,next.bg.type);if(!blob){status.textContent='No pude cargar el fondo de esta habitación.';return false;}context=next;sizeStage(w,h);if(blobUrl)URL.revokeObjectURL(blobUrl);blobUrl=URL.createObjectURL(blob);bgImage.src=blobUrl;const scale=backgroundScale(context.bg,w,h);bgImage.style.left=((Number(context.bg.initialX)||0)/w*100)+'%';bgImage.style.top=((Number(context.bg.initialY)||0)/h*100)+'%';bgImage.style.width=(Number(context.bg.width)*scale/w*100)+'%';bgImage.style.height=(Number(context.bg.height)*scale/h*100)+'%';position=findSpawn(w,h,context.walkAreas);target=null;pendingActionZoneId=null;facing=1;talkUntil=0;renderAreas();renderActionZones();renderActor();status.textContent=message||'Hacé clic en el piso para caminar o en una zona para interactuar.';return true;}
  async function open(){const selected=activeContext();if(!selected){status.textContent='Elegí una habitación con fondo y área caminable.';return;}showAreas=false;showActionZones=false;const ready=await loadRoom(selected);if(!ready)return;overlay.hidden=false;document.body.classList.add('runtime-open');closeButton.focus();}
  async function activateAction(zone){if(!zone)return;if(!zone.targetRoomId){status.textContent='Esta zona todavía no tiene un Room de destino.';return;}const next=activeContext(zone.targetRoomId);if(!next){status.textContent='El Room de destino todavía no tiene fondo y área caminable.';return;}await loadRoom(next,'Guybrush pasó a '+next.roomNode.label+'.');}
  function moveToPoint(point,interaction){if(!traversable(point)){status.textContent='Ese punto está fuera del área caminable.';return;}if(!pathIsWalkable(position,point)){status.textContent='No hay un camino hasta ese punto.';return;}pendingActionZoneId=interaction?.id||null;target={x:point.x,y:point.y};facing=point.x<position.x?-1:1;talkUntil=0;lastFrame=performance.now();renderActor();if(!raf)raf=requestAnimationFrame(animate);status.textContent=interaction?'Caminando hacia '+interaction.name+'…':'Caminando…';}
  function clickAction(zone,event){if(zone.trigger!=='click'){const rect=stage.getBoundingClientRect(),w=Number(context.game.settings.width)||1920,h=Number(context.game.settings.height)||1080;moveToPoint({x:(event.clientX-rect.left)/rect.width*w,y:(event.clientY-rect.top)/rect.height*h});return;}if(zone.clickBehavior==='instant'){target=null;pendingActionZoneId=null;activateAction(zone);return;}const points=zone.points||[],point=zone.walkTo||{x:points.reduce((sum,p)=>sum+p.x,0)/Math.max(1,points.length),y:points.reduce((sum,p)=>sum+p.y,0)/Math.max(1,points.length)};moveToPoint(point,zone);}
  function close(){overlay.hidden=true;target=null;pendingActionZoneId=null;if(raf)cancelAnimationFrame(raf);raf=0;document.body.classList.remove('runtime-open');if(blobUrl){URL.revokeObjectURL(blobUrl);blobUrl=null;}}
  function moveToEvent(event){if(event.target.closest('button'))return;const hit=event.target.closest('[data-action-zone-id]');if(hit){const zone=context.actionZones.find(item=>item.id===hit.dataset.actionZoneId);if(zone){event.stopPropagation();clickAction(zone,event);}return;}const rect=stage.getBoundingClientRect(),w=Number(context.game.settings.width)||1920,h=Number(context.game.settings.height)||1080;moveToPoint({x:(event.clientX-rect.left)/rect.width*w,y:(event.clientY-rect.top)/rect.height*h});}


  stage.addEventListener('click',moveToEvent);
  closeButton.addEventListener('click',close);
  areasToggle.addEventListener('click',()=>{showAreas=!showAreas;renderAreas();areasToggle.setAttribute('aria-pressed',String(showAreas));});
  actionZonesToggle.addEventListener('click',()=>{showActionZones=!showActionZones;if(context)renderActionZones();actionZonesToggle.setAttribute('aria-pressed',String(showActionZones));});
  const talk=()=>{if(!context)return;target=null;pendingActionZoneId=null;talkUntil=performance.now()+1400;renderActor();status.textContent='Guybrush está hablando.';};
  talkButton.addEventListener('click',talk);
  window.addEventListener('keydown',event=>{if(event.key==='Escape'&&!overlay.hidden)close();if(event.key.toLowerCase()==='t'&&!overlay.hidden)talk();});
  return{open,close,updateAvailability};
}
