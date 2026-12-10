Warning: truncated output (original token count: 24716)
Total output lines: 377

import{ensureGameResource,ensureResource,findNode,walk}from'./project-model.js?v=inventory-1';

function setHidden(element,value){if(element)element.hidden=Boolean(value);}

export function createRuntimePlayer({getTree,getResources,getActiveNode,assets,playButton,onWalkAreasChange=()=>{},onInventarioChange=()=>{},onCreateDialogue=null,onDialogueChange=()=>{},onSceneChange=()=>true}){
  const overlay=document.getElementById('runtimeOverlay');
  const stage=document.getElementById('runtimeStage');
  const worldLayer=document.getElementById('runtimeWorldLayer')||stage;
  const stageWrap=overlay.querySelector('.runtime-stage-wrap');
  const bgImage=document.getElementById('runtimeBackground');
  const walkLayer=document.getElementById('runtimeWalkLayer');
  const actionLayer=document.getElementById('runtimeActionLayer');
  const actionZonesToggle=document.getElementById('runtimeActionZonesToggle');
  const actor=document.getElementById('runtimeActor');
  const dialogueBox=document.getElementById('runtimeDialogueBox');
  const dialogueSpeaker=document.getElementById('runtimeDialogueSpeaker');
  const dialogueText=document.getElementById('runtimeDialogueText');
  
  const status=document.getElementById('runtimeStatus');
  const closeButton=document.getElementById('runtimeCloseButton');
  const menuButton=document.getElementById('runtimeMenuButton');
  const menuPanel=document.getElementById('runtimeMenuPanel');
  const liveToggle=document.getElementById('runtimeLiveModeToggle');
  const liveState=document.getElementById('runtimeLiveModeState');
  const resumeButton=document.getElementById('runtimeMenuResumeButton');
  const toolbar=document.getElementById('runtimeToolbar');
  const liveEditCloseButton=document.getElementById('runtimeToolbarCloseButton');
  const toolbarCloseButton=liveEditCloseButton;
  const editModeLabel=document.getElementById('runtimeEditModeLabel');
  const hint=document.getElementById('runtimeHint');
  const areasToggle=document.getElementById('runtimeAreasToggle');
  const walkEditActions=document.getElementById('runtimeWalkEditActions');
  const walkSaveButton=document.getElementById('runtimeWalkSaveButton');
  const hotspotEditActions=document.getElementById('runtimeHotspotEditActions');
  const hotspotAddButton=document.getElementById('runtimeHotspotAddButton');
  const hotspotSaveButton=document.getElementById('runtimeHotspotSaveButton');
  const hotspotSelectedActions=document.getElementById('runtimeHotspotSelectedActions');
  const hotspotDeleteButton=document.getElementById('runtimeHotspotDeleteButton');
  const hotspotActionsButton=document.getElementById('runtimeHotspotActionsButton');
  const hotspotActionsPanel=document.getElementById('runtimeHotspotActionsPanel');
  const hotspotActionTypeSelect=document.getElementById('runtimeHotspotActionType');
  const hotspotNameInput=document.getElementById('runtimeHotspotName');
  const hotspotSceneTargetWrap=document.getElementById('runtimeHotspotSceneTargetWrap');
  const hotspotTriggerSelect=document.getElementById('runtimeHotspotTrigger');

  const hotspotTargetRoomSelect=document.getElementById('runtimeHotspotTargetRoom');
  const hotspotTargetHotspotWrap=document.getElementById('runtimeHotspotTargetHotspotWrap');
  const hotspotTargetHotspotSelect=document.getElementById('runtimeHotspotTargetHotspot');
  const hotspotDialogueWrap=document.getElementById('runtimeHotspotDialogueWrap');
  const hotspotDialogueSelect=document.getElementById('runtimeHotspotDialogue');
  const characterEditButton=document.getElementById('runtimePersonajeButton');
  const characterPanel=document.getElementById('runtimePersonajePanel');
  const characterCloseButton=document.createElement('button');characterCloseButton.type='button';characterCloseButton.id='runtimeCharacterCloseButton';characterCloseButton.className='as-icon-button';characterCloseButton.textContent='×';characterCloseButton.title='Cerrar';characterCloseButton.setAttribute('aria-label','Cerrar Personaje');
  const characterAcceptButton=document.createElement('button');characterAcceptButton.type='button';characterAcceptButton.id='runtimeCharacterAcceptButton';characterAcceptButton.className='as-icon-button as-icon-button--confirm';characterAcceptButton.textContent='✓';characterAcceptButton.title='Aceptar';characterAcceptButton.setAttribute('aria-label','Aceptar Personaje');
  const characterPanelHeader=document.createElement('header');characterPanelHeader.className='as-window-header';const characterTitle=document.createElement('h2');characterTitle.className='as-window-title';characterTitle.id='runtimeCharacterTitle';characterTitle.textContent='Personaje';const characterPanelActions=document.createElement('div');characterPanelActions.className='as-window-header-actions';characterPanelActions.append(characterCloseButton,characterAcceptButton);characterPanelHeader.append(characterTitle,characterPanelActions);characterPanel.classList.add('as-window','as-window-modal');characterPanel.setAttribute('role','dialog');characterPanel.setAttribute('aria-modal','true');characterPanel.setAttribute('aria-labelledby',characterTitle.id);characterPanel.prepend(characterPanelHeader);
  const characterPanelName=document.getElementById('runtimePersonajePanelName');
  const talkButton=document.getElementById('runtimeTalkButton');
  const inventoryButton=document.getElementById('runtimeInventarioButton');
  const inventoryPanel=document.getElementById('runtimeInventarioPanel');
  const inventoryItemsSelect=document.getElementById('runtimeInventarioItems');
  const inventoryAddButton=document.getElementById('runtimeInventarioAddButton');
  const inventoryDeleteButton=document.getElementById('runtimeInventarioDeleteButton');
  const inventoryRenameButton=document.getElementById('runtimeInventarioRenameButton');
  const inventoryVisibleInput=document.getElementById('runtimeInventarioVisible');
  const inventoryLogicalInput=document.getElementById('runtimeInventarioLogical');
  const dialoguesButton=document.getElementById('runtimeDialoguesButton');
  const sceneButton=document.getElementById('runtimeScenesButton');
  const scenePanel=document.getElementById('runtimeScenesPanel');
  const sceneSelect=document.getElementById('runtimeSceneSelect');
  const sceneAddButton=document.getElementById('runtimeSceneAddButton');
  const sceneNewForm=document.getElementById('runtimeSceneNewForm');
  const sceneNewName=document.getElementById('runtimeSceneNewName');
  const sceneCreateButton=document.getElementById('runtimeSceneCreateButton');
  const sceneNewCancelButton=document.getElementById('runtimeSceneNewCancelButton');
  const sceneRenameForm=document.getElementById('runtimeSceneRenameForm');
  const sceneRenameName=document.getElementById('runtimeSceneRenameName');
  const sceneRenameSaveButton=document.getElementById('runtimeSceneRenameSaveButton');
  const sceneRenameCancelButton=document.getElementById('runtimeSceneRenameCancelButton');
  const sceneRenameButton=document.getElementById('runtimeSceneRenameButton');
  const sceneDeleteButton=document.getElementById('runtimeSceneDeleteButton');
  const sceneBackgroundButton=document.getElementById('runtimeSceneBackgroundButton');
  const sceneScaleSelect=document.getElementById('runtimeSceneScaleMode');sceneScaleSelect?.closest('label')?.remove();
  const sceneSaveButton=document.getElementById('runtimeSceneSaveButton');
  const sceneCloseButton=document.getElementById('runtimeSceneCloseButton');
  const sceneFileInput=document.getElementById('runtimeSceneFileInput');
  const sceneStatus=document.getElementById('runtimeSceneStatus');
  let pendingSceneName=null,stageContentWidth=1920,stageContentHeight=1080,sceneEditSnapshot=null;
  const dialoguesWindow=document.getElementById('runtimeDialoguesWindow');
  const dialogueLibrary=document.getElementById('runtimeDialogueLibrary');
  const dialogueSelect=document.getElementById('runtimeDialogueSelect');
  const dialogueRenameButton=document.getElementById('runtimeDialogueRename');
  const dialogueDeleteButton=document.getElementById('runtimeDialogueDelete');
  const dialogueEditor=document.getElementById('runtimeDialogueEditor');
  const dialogueSaveButton=document.getElementById('runtimeDialogueSave');
  const dialogueEditorTitle=document.getElementById('runtimeDialogueEditorTitle');
  const dialogueLines=document.getElementById('runtimeDialogueLines');
  const dialogueNameForm=document.getElementById('runtimeDialogueNameForm');
  const dialogueNameInput=document.getElementById('runtimeDialogueNameInput');
  const dialogueNameError=document.getElementById('runtimeDialogueNameError');
  const dialogueNameContinue=document.getElementById('runtimeDialogueNameContinue');
  const dialogueNameCancel=document.getElementById('runtimeDialogueNameCancel');
  const dialogueSelectRow=document.getElementById('runtimeDialogueSelectRow');
  const dialogueWindowSubtitle=document.getElementById('runtimeDialogueWindowSubtitle');
  let dialogueEditDraft=null,dialogueEditingId=null,dialogueCreatedDraft=false,dialogueNewNodeDraft=null,dialogueHotspotReturnId=null;
  const dialogueHeader=dialoguesWindow?.querySelector(':scope > header');
  const dialogueCloseButton=document.getElementById('runtimeDialogueWindowClose');
  const dialogueHeaderControls=document.createElement('div');dialogueHeaderControls.className='as-window-header-actions';dialoguesWindow?.classList.add('as-window','as-window-modal');dialoguesWindow?.setAttribute('role','dialog');dialoguesWindow?.setAttribute('aria-modal','true');dialoguesWindow?.setAttribute('aria-labelledby','runtimeDialogueWindowTitle');dialogueHeader?.classList.add('as-window-header');dialogueHeader?.append(dialogueHeaderControls);
  if(dialogueCloseButton){dialogueCloseButton.className='as-icon-button';dialogueHeaderControls.append(dialogueCloseButton);}
  if(dialogueSaveButton){dialogueSaveButton.textContent='✓';dialogueSaveButton.className='as-icon-button as-icon-button--confirm';dialogueSaveButton.setAttribute('aria-label','Guardar y cerrar Diálogos');dialogueSaveButton.title='Guardar y cerrar';dialogueSaveButton.disabled=true;dialogueHeaderControls.append(dialogueSaveButton);}

  let liveModeEnabled=false,pendingHotspotPlacement=false,pendingHotspotName=null,deletedSceneIds=new Set(),selectedHotspotId=null,context=null,blobUrl=null,editMode=null,hotspotActionsOpen=false,roomLoadToken=0,position={x:0,y:0},target=null,route=[],lastFrame=0,frame=0,raf=0,dialoguePlayback=null,dialogueTimer=0,talkAnimationTimer=0,showAreas=false,showActionZones=false,facing=1,talkUntil=0,pendingActionZoneId=null,stageScale=1,panGesture=null,lastDragClick=null,manualPanActive=false,panOffsetX=0,panOffsetY=0,walkEditSnapshot=null,nodeGesture=null,hotspotEditSnapshot=null,panEdgeFrame=0,panEdgeTime=0;


  function makeLiveToolWindow(id,title){
    const win=document.createElement('section');win.className='as-window as-window-modal runtime-tool-window';win.id=id;win.setAttribute('role','dialog');win.setAttribute('aria-modal','true');setHidden(win,true);
    const header=document.createElement('header');header.className='as-window-header';const heading=document.createElement('h2');heading.className='as-window-title';heading.id=id+'Title';heading.textContent=title;win.setAttribute('aria-labelledby',heading.id);
    const controls=document.createElement('div');controls.className='as-window-header-actions';header.append(heading,controls);
    const body=document.createElement('div');body.className='runtime-tool-window-body';win.append(header,body);overlay.append(win);
    const makeButton=(label,aria,cls='')=>{const button=document.createElement('button');button.type='button';button.textContent=label;button.setAttribute('aria-label',aria);button.className='as-icon-button '+cls;return button;};
    return{win,header,heading,controls,body,makeButton};
  }
  if(liveEditCloseButton){liveEditCloseButton.textContent='×';liveEditCloseButton.setAttribute('aria-label','Cerrar Live Edit y volver al juego');liveEditCloseButton.title='Cerrar Live Edit';liveEditCloseButton.className='as-icon-button';}

  const sceneWindow=makeLiveToolWindow('runtimeSceneToolWindow','Escena');
  sceneCloseButton.textContent='×';sceneCloseButton.setAttribute('aria-label','Cancelar y cerrar Escena');sceneCloseButton.className='as-icon-button';
  sceneSaveButton.textContent='✓';sceneSaveButton.setAttribute('aria-label','Guardar y cerrar Escena');sceneSaveButton.title='Guardar y cerrar';sceneSaveButton.className='as-icon-button as-icon-button--confirm';
  sceneWindow.controls.append(sceneCloseButton,sceneSaveButton);
  scenePanel.className='runtime-scene-tool-content';sceneWindow.body.append(scenePanel);

  const walkWindow=makeLiveToolWindow('runtimeWalkAreaWindow','Área Caminable');
  const walkCancelButton=walkWindow.makeButton('×','Cancelar y cerrar Área Caminable','');
  walkSaveButton.textContent='✓';walkSaveButton.setAttribute('aria-label','Guardar y cerrar Área Caminable');walkSaveButton.className='as-icon-button as-icon-button--confirm';walkSaveButton.title='Guardar y cerrar';
  walkWindow.controls.append(walkCancelButton,walkSaveButton);
  const walkHelp=document.createElement('p');walkHelp.textContent='Arrastrá los nodos para delimitar por dónde puede caminar el personaje.';walkWindow.body.append(walkHelp);
  walkEditActions?.remove();

  const inventoryWindow=makeLiveToolWindow('runtimeInventoryWindow','Inventario');
  const inventoryCancelButton=inventoryWindow.makeButton('×','Cancelar y cerrar Inventario','');
  const inventorySaveButton=inventoryWindow.makeButton('✓','Guardar y cerrar Inventario','as-icon-button--confirm');
  inventorySaveButton.title='Guardar y cerrar';
  inventoryWindow.controls.append(inventoryCancelButton,inventorySaveButton);
  inventoryPanel.classList.add('runtime-inventory-tool-panel');
  inventoryWindow.body.append(inventoryPanel);
  setHidden(inventoryPanel,false);

  const hotspotWindow=makeLiveToolWindow('runtimeHotspotWindow','Hot Spots');
  const hotspotCancelButton=hotspotWindow.makeButton('×','Cancelar y cerrar Hot Spots','');hotspotCancelButton.id='runtimeHotspotCancelButton';
  hotspotSaveButton.textContent='✓';hotspotSaveButton.setAttribute('aria-label','Guardar y cerrar Hot Spots');hotspotSaveButton.className='as-icon-button as-icon-button--confirm';hotspotSaveButton.title='Guardar y cerrar';
  hotspotWindow.controls.append(hotspotCancelButton,hotspotSaveButton);
  const hotspotSelectRow=document.createElement('div');hotspotSelectRow.className='runtime-tool-list-row runtime-hotspot-select-row';
  const hotspotSelectLabel=document.createElement('label');hotspotSelectLabel.textContent='Hot Spot';
  const hotspotSelect=document.createElement('select');hotspotSelect.id='runtimeHotspotSelect';hotspotSelect.setAttribute('aria-label','Seleccionar Hot Spot');hotspotSelect.append(new Option('Seleccionar Hot Spot',''));hotspotSelectLabel.append(hotspotSelect);
  hotspotAddButton.textContent='+';hotspotAddButton.setAttribute('aria-label','Nuevo Hot Spot');hotspotAddButton.title='Nuevo Hot Spot';hotspotAddButton.className='runtime-tool-icon-button runtime-tool-add';
  hotspotDeleteButton.textContent='−';hotspotDeleteButton.setAttribute('aria-label','Eliminar Hot Spot');hotspotDeleteButton.title='Eliminar Hot Spot';hotspotDeleteButton.className='runtime-tool-icon-button runtime-tool-remove';const hotspotRenameButton=document.createElement('button');hotspotRenameButton.type='button';hotspotRenameButton.id='runtimeHotspotRenameButton';hotspotRenameButton.textContent='✎';hotspotRenameButton.setAttribute('aria-label','Renombrar Hot Spot');hotspotRenameButton.title='Renombrar Hot Spot';hotspotRenameButton.className='runtime-tool-icon-button runtime-tool-rename';hotspotRenameButton.disabled=true;hotspotSelectRow.append(hotspotSelectLabel,hotspotAddButton,hotspotDeleteButton,hotspotRenameButton);
  hotspotActionsButton.textContent='Acciones';hotspotActionsButton.type='button';hotspotActionsButton.className='runtime-tool-action-button';hotspotActionsButton.disabled=true;
  hotspotActionsButton.setAttribute('aria-label','Acciones');
  hotspotWindow.body.append(hotspotActionsButton);
  hotspotNameInput?.closest('label')?.remove();
  const hotspotEmpty=document.createElement('p');hotspotEmpty.className='runtime-tool-empty';hotspotEmpty.textContent='';setHidden(hotspotEmpty,true);
  hotspotWindow.body.insertBefore(hotspotSelectRow,hotspotActionsButton);hotspotWindow.body.append(hotspotActionsPanel);
  hotspotEditActions?.remove();
  hotspotSelectedActions?.remove();
  hotspotActionsPanel.classList.add('runtime-hotspot-properties');
  setHidden(hotspotActionsPanel,true);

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
  function updateAvailability(){const ok=Boolean(activeContext());playButton.disabled=!ok;playButton.title=ok?'Play this scene':'Add a background and at least one walk area to enable Play';}
  function sizeStage(width,height){const viewportWidth=Math.max(1,stageWrap.clientWidth||window.innerWidth),viewportHeight=Math.max(1,stageWrap.clientHeight||window.innerHeight),bg=context?.bg,mode=bg?automaticSceneFitMode(bg,width,height):'fit-height',scale=bg?backgroundScale(bg,width,height):1;stageContentWidth=bg?Math.max(width,(Number(bg.width)||width)*scale):width;stageContentHeight=bg?Math.max(height,(Number(bg.height)||height)*scale):height;stageScale=mode==='fit-width'?viewportWidth/width:viewportHeight/height;stage.style.aspectRatio=`${stageContentWidth} / ${stageContentHeight}`;stage.style.width=`${Math.ceil(stageContentWidth*stageScale)}px`;stage.style.height=`${Math.ceil(stageContentHeight*stageScale)}px`;stage.style.setProperty('--game-width',stageContentWidth);stage.style.setProperty('--game-height',stageContentHeight);worldLayer.style.width=stage.style.width;worldLayer.style.height=stage.style.height;}
  function centerStageOnActor(){if(manualPanActive||!context||!stageWrap.clientWidth||!stageWrap.clientHeight)return;const maxLeft=Math.max(0,stageWrap.scrollWidth-stageWrap.clientWidth),maxTop=Math.max(0,stageWrap.scrollHeight-stageWrap.clientHeight),actorCenterY=position.y*stageScale*(stageContentHeight/(Number(context.game.settings.height)||1080))-(Number(context.game.settings.height)||1080)*stageScale*.08*depthScaleAt(position.y);stageWrap.scrollLeft=Math.max(0,Math.min(maxLeft,position.x*stageScale*(stageContentWidth/(Number(context.game.settings.width)||1920))-stageWrap.clientWidth/2));stageWrap.scrollTop=Math.max(0,Math.min(maxTop,actorCenterY-stageWrap.clientHeight/2));}
  function resizeRuntime(){if(!context||overlay.hidden)return;const {width,height}=context.game.settings;sizeStage(Number(width)||1920,Number(height)||1080);renderAreas();renderActionZones();renderActor();}
  function automaticSceneFitMode(bg,w,h){const iw=Math.max(1,Number(bg?.width)||w),ih=Math.max(1,Number(bg?.height)||h);return iw/ih>=w/h?'fit-height':'fit-width';}
  function backgroundScale(bg,w,h){const iw=Math.max(1,Number(bg?.width)||1),ih=Math.max(1,Number(bg?.height)||1);return Math.max(w/iw,h/ih);}
  function pointInPolygon(p,poly){let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if(((a.y>p.y)!==(b.y>p.y))&&(p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x))inside=!inside;}return inside;}
  function activationMode(zone){if(zone?.trigger==='enter')return'enter';if(zone?.trigger==='click-instant')return'click-instant';if(zone?.trigger==='click-walk')return'click-walk';return zone?.clickBehavior==='instant'?'click-instant':'click-walk';}
  function traversable(p){return context.walkAreas.some(a=>pointInPolygon(p,a.points));}
  function pathIsWalkable(a,b){const distance=Math.hypot(b.x-a.x,b.y-a.y),steps=Math.max(2,Math.ceil(distance/18));for(let i=0;i<=steps;i++){const t=i/steps;if(!traversable({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t}))return false;}return true;}
  function nearestReachableRoute(destination){
    const points=context.walkAreas.flatMap(area=>area.points);
    const minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x)),minY=Math.min(...points.map(p=>p.y)),maxY=Math.max(...points.map(p=>p.y));
    const spacing=16,cols=Math.max(1,Math.ceil((maxX-minX)/spacing)),rows=Math.max(1,Math.ceil((maxY-minY)/spacing)),count=(cols+1)*(rows+1),coords=new Array(count),valid=new Uint8Array(count),parent=new Int32Array(count);parent.fill(-2);
    const index=(x,y)=>y*(cols+1)+x;
    for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){const id=index(x,y),p={x:Math.min(maxX,minX+x*spacing),y:Math.min(maxY,minY+y*spacing)};coords[id]=p;if(traversable(p))valid[id]=1;}
    const queue=new Int32Array(count);let head=0,tail=0;
    for(let i=0;i<count;i++)if(valid[i]&&Math.hypot(coords[i].x-position.x,coords[i].y-position.y)<=spacing*1.5&&pathIsWalkable(position,coords[i])){parent[i]=-1;queue[tail++]=i;}
    if(!tail){let nearest=-1,dist=Infinity;for(let i=0;i<count;i++)if(valid[i]){const d=Math.hypot(coords[i].x-position.x,coords[i].y-position.y);if(d<dist&&pathIsWalkable(position,coords[i])){nearest=i;dist=d;}}if(nearest<0)return null;parent[nearest]=-1;queue[tail++]=nearest;}
    let best=-1,bestDistance=Infinity;
    while(head<tail){const id=queue[head++],p=coords[id],d=(p.x-destination.x)**2+(p.y-destination.y)**2;if(d<bestDistance){best=id;bestDistance=d;}
      const x=id%(cols+1),y=Math.floor(id/(cols+1));
      for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++){if(!ox&&!oy)continue;const nx=x+ox,ny=y+oy;if(nx<0||ny<0||nx>cols||ny>rows)continue;const next=index(nx,ny);if(!valid[next]||parent[next]!==-2||!pathIsWalkable(p,coords[next]))continue;parent[next]=id;queue[tail++]=next;}
    }
    if(best<0)return null;const result=[];for(let id=best;id>=0;id=parent[id]){result.push(coords[id]);if(parent[id]===-1)break;}result.reverse();if(result.length&&Math.hypot(result[0].x-position.x,result[0].y-position.y)<1)result.shift();return result;
  }
  function pointSegmentDistance(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,length=dx*dx+dy*dy;if(!length)return Math.hypot(p.x-a.x,p.y-a.y);const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/length));return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy));}
  function findWalkPointBesideHotspot(zone){const points=context.walkAreas.flatMap(area=>area.points);if(!points.length)return null;const minX=Math.min(...points.map(point=>point.x)),maxX=Math.max(...points.map(point=>point.x)),minY=Math.min(...points.map(point=>point.y)),maxY=Math.max(...points.map(point=>point.y));let bestOutside=null,bestOutsideScore=Infinity,bestInside=null,bestInsideScore=Infinity;const spacing=12;for(let y=minY;y<=maxY;y+=spacing)for(let x=minX;x<=maxX;x+=spacing){const candidate={x,y};if(!traversable(candidate))continue;let edgeDistance=Infinity;for(let i=0;i<zone.points.length;i++)edgeDistance=Math.min(edgeDistance,pointSegmentDistance(candidate,zone.points[i],zone.points[(i+1)%zone.points.length]));if(pointInPolygon(candidate,zone.points)){if(edgeDistance<bestInsideScore){bestInsideScore=edgeDistance;bestInside=candidate;}}else if(edgeDistance<bestOutsideScore){bestOutsideScore=edgeDistance;bestOutside=candidate;}}return bestOutside||bestInside;}
  function findSpawn(w,h,areas){const preferred=context?.room.playerStart;if(preferred&&areas.some(a=>pointInPolygon(preferred,a.points)))return{x:preferred.x,y:preferred.y};const placed=context?.placement;if(placed&&areas.some(a=>pointInPolygon({x:placed.x,y:placed.y},a.points)))return{x:placed.x,y:placed.y};let best=null;for(const a of areas){const xs=a.points.map(p=>p.x),ys=a.points.map(p=>p.y),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);const cx=(minX+maxX)/2,cy=(minY+maxY)/2;for(let radius=0;radius<Math.max(w,h);radius+=24){for(let oy=-radius;oy<=radius;oy+=24)for(let ox=-radius;ox<=radius;ox+=24){const p={x:Math.max(minX,Math.min(maxX,cx+ox)),y:Math.max(minY,Math.min(maxY,cy+oy))};if(pointInPolygon(p,a.points)){best=p;break;}}if(best)break;}if(best)return best;}return{x:w/2,y:h*.8};}
  function depthFactorAt(y){const cfg=context?.room?.depthScaling;if(!cfg?.enabled)return 1;const ys=context.walkAreas.flatMap(area=>area.points.map(point=>Number(point.y))).filter(Number.isFinite);if(!ys.length)return 1;const top=Math.min(...ys),bottom=Math.max(...ys),t=bottom>top?Math.max(0,Math.min(1,(y-top)/(bottom-top))):.5,far=Number(cfg.farScale)||.55,near=Number(cfg.nearScale)||1.2;return far+(near-far)*t;}
  function depthScaleAt(y){return(Number(context?.placement?.scale)||1)*depthFactorAt(y);}
  function setActorAnimation(name){const value=context?.character?.animations?.[name],src=typeof value==='string'?value:value?.dataUrl||value?.url||'';if(src){if(actor.dataset.animation!==name){const image=document.createElement('img');image.alt='';image.draggable=false;image.src=src;actor.replaceChildren(image);actor.dataset.animation=name;}}else if(actor.dataset.animation!=='fallback'){actor.innerHTML=characterSvg;actor.dataset.animation='fallback';}actor.classList.toggle('walking',name==='walk');actor.classList.toggle('step',frame%2===1);const flip=(context?.character?.mirrorHorizontal?-1:1)*facing;actor.style.transform='translate(-50%,-100%) scale('+depthScaleAt(position.y)+') scaleX('+flip+')';}
  function renderActor(){const {width,height}=context.game.settings;actor.style.left=(position.x/width*100)+'%';actor.style.top=(position.y/height*100)+'%';actor.style.width=(6.2*width/stageContentWidth)+'%';actor.style.height=(16*height/stageContentHeight)+'%';setActorAnimation(target?'walk':performance.now()<talkUntil?'talk':'stand');centerStageOnActor();}

  function cloneWalkAreas(areas){return(areas||[]).map(area=>({...area,points:(area.points||[]).map(point=>({...point}))}));}
  function cloneActionZones(zones){return(zones||[]).map(zone=>({...zone,points:(zone.points||[]).map(point=>({...point}))}));}
  function updateWalkEditControls(active){areasToggle.setAttribute('aria-pressed',String(active));areasToggle.textContent=active?'Editando Área Caminable':'Área Caminable';areasToggle.disabled=active;setHidden(walkEditActions,!active);}
  function beginWalkAreaEdit(){if(!context||walkEditSnapshot||hotspotEditSnapshot)return;walkEditSnapshot=cloneWalkAreas(context.room.walkAreas||[]);target=null;pendingActionZoneId=null;if(raf){cancelAnimationFrame(raf);raf=0;}renderActor();showAreas=true;stage.classList.add('floor-editing');setEditMode('floor');renderAreas();updateWalkEditControls(true);status.textContent='Modo Live: arrastrá nodos, tocá un nodo para borrarlo o un borde para agregarlo.';}
  function saveWalkAreaEdit(){if(!context||!walkEditSnapshot)return;const walkAreas=cloneWalkAreas(context.room.walkAreas||[]);onWalkAreasChange({gameId:context.gameId,roomId:context.roomNode.id,walkAreas});walkEditSnapshot=null;showAreas=false;stage.classList.remove('floor-editing');setEditMode(null);renderAreas();updateWalkEditControls(false);status.textContent='Cambios guardados en el juego.';}
  function cancelWalkAreaEdit(showStatus=true){if(!context||!walkEditSnapshot)return;context.room.walkAreas=cloneWalkAreas(walkEditSnapshot);context.walkAreas=context.room.walkAreas.filter(area=>Array.isArray(area.points)&&area.points.length>=3);walkEditSnapshot=null;showAreas=false;stage.classList.remove('floor-editing');setEditMode(null);renderAreas();updateWalkEditControls(false);if(showStatus)status.textContent='Cambios descartados.';}
  function renderAreas(){const {width,height}=context.game.settings,sx=…9716 tokens truncated…rue);editModeLabel.textContent='Hot Spots · '+(zone.name||'Hot Spot');if(hotspotNameInput)hotspotNameInput.value=zone.name||'';hotspotActionTypeSelect.value=zone.actionType==='inventory'?'inventory':(zone.actionType==='scene'||zone.actionType==='change-room'||zone.targetRoomId?'scene':'talk');hotspotTriggerSelect.value=activationMode(zone);const gameNode=findNode(getTree(),context.gameId)?.node,rooms=[];if(gameNode)walk([gameNode],node=>{if(node.kind==='item'&&node.itemType==='room')rooms.push(node);});hotspotTargetRoomSelect.replaceChildren(new Option('Seleccionar Escena',''));for(const room of rooms){if(room.id===context.roomNode.id)continue;hotspotTargetRoomSelect.append(new Option(room.label||room.name||'Escena',room.id));}hotspotTargetRoomSelect.value=zone.targetRoomId||'';populateDestinationHotspots(zone.targetRoomId||'',zone.targetHotspotId||'');const dialogues=dialogueOpciones();hotspotDialogueSelect.replaceChildren(new Option('Seleccionar diálogo',''));for(const dialogue of dialogues)hotspotDialogueSelect.append(new Option(dialogue.label,dialogue.id));hotspotDialogueSelect.append(new Option('Nuevo Diálogo','__new_dialogue__'));hotspotDialogueSelect.value=zone.dialogueId||'';syncHotspotActionFields();}
  function closeHotspotActions(){hotspotActionsOpen=false;setHidden(hotspotActionsPanel,true);hotspotActionsButton.textContent='Acciones';hotspotActionsButton.setAttribute('aria-label','Acciones');setHidden(hotspotEmpty,true);editModeLabel.textContent='Hot Spots';}
  function syncHotspotActionFields(){const isScene=hotspotActionTypeSelect.value==='scene',isTalk=hotspotActionTypeSelect.value==='talk';setHidden(hotspotSceneTargetWrap,!isScene);hotspotTargetRoomSelect.disabled=!isScene;setHidden(hotspotTargetHotspotWrap,!isScene||!hotspotTargetRoomSelect.value);hotspotTargetHotspotSelect.disabled=!isScene||!hotspotTargetRoomSelect.value||hotspotTargetHotspotSelect.options.length<=1;setHidden(hotspotDialogueWrap,!isTalk);hotspotDialogueSelect.disabled=!isTalk;}
  function updateSelectedHotspot(property,value){const zone=context?.actionZones.find(item=>item.id===selectedHotspotId);if(!zone)return;if(property==='trigger'){zone.trigger=value;zone.clickBehavior=value==='click-instant'?'instant':'walk-to';}else zone[property]=value;if(property==='actionType'&&value!=='scene'){zone.targetRoomId='';zone.targetHotspotId='';}if(property==='targetRoomId'){zone.targetHotspotId='';populateDestinationHotspots(value,'');}if(property==='actionType')syncHotspotActionFields();if(property==='trigger')syncHotspotActionFields();context.room.actionZones=context.actionZones;if(property==='name')updateHotspotSelectionControls();}
  function deleteSelectedHotspot(){if(!context||!selectedHotspotId)return;const zone=context.actionZones.find(item=>item.id===selectedHotspotId);context.actionZones=context.actionZones.filter(item=>item.id!==selectedHotspotId);context.room.actionZones=context.actionZones;selectedHotspotId=null;hotspotActionsOpen=false;updateHotspotSelectionControls();editModeLabel.textContent='Hot Spots';renderActionZones();status.textContent=(zone?.name||'Hot Spot')+' eliminado. Pulsá Guardar para conservarlo.';}
  function makeHotspotNamesUnique(zones){const used=new Set();let next=1;for(const zone of zones){let name=String(zone.name||'').trim();if(!name||used.has(name.toLowerCase())){do{name='Hot Spot '+next++;}while(used.has(name.toLowerCase()));zone.name=name;}used.add(name.toLowerCase());}}
  function nextHotspotName(zones){const used=new Set(zones.map(zone=>String(zone.name||'').trim().toLowerCase()));let next=1;while(used.has(('Hot Spot '+next).toLowerCase()))next++;return 'Hot Spot '+next;}
  function beginHotspotEdit(){if(!context||hotspotEditSnapshot||walkEditSnapshot)return;hotspotEditSnapshot=cloneActionZones(context.room.actionZones||[]);context.actionZones=cloneActionZones(hotspotEditSnapshot).filter(zone=>Array.isArray(zone.points)&&zone.points.length>=3);makeHotspotNamesUnique(context.actionZones);context.room.actionZones=context.actionZones;selectedHotspotId=null;showAreas=false;showActionZones=true;target=null;pendingActionZoneId=null;if(raf){cancelAnimationFrame(raf);raf=0;}stage.classList.add('hotspot-editing');setEditMode('hotspots');renderAreas();renderActionZones();updateHotspotControls(true);status.textContent='Modo Live: arrastrá nodos, tocá un nodo para borrarlo o un borde para agregarlo.';}
  function placeHotspotAt(center){const {width,height}=context.game.settings,hw=Math.min(70,width/18),hh=Math.min(60,height/18),cx=Math.max(hw,Math.min(width-hw,center.x)),cy=Math.max(hh,Math.min(height-hh,center.y)),left=cx-hw,top=cy-hh,zone={id:'hotspot-'+Math.random().toString(36).slice(2,10),name:pendingHotspotName||nextHotspotName(context.actionZones),points:[{x:left,y:top},{x:left+2*hw,y:top},{x:left+2*hw,y:top+2*hh},{x:left,y:top+2*hh}],trigger:'click-walk',clickBehavior:'walk-to',actionType:'talk',targetRoomId:''};context.actionZones.push(zone);context.room.actionZones=context.actionZones;pendingHotspotName=null;selectHotspot(zone);renderActionZones();status.textContent=zone.name+' agregado en el punto elegido. Arrastrá sus nodos para ajustar la zona.';}
  function addHotspot(){if(!context)return;const name=window.prompt('Nombre del Hot Spot',nextHotspotName(context.actionZones||[]));if(name===null)return;const cleanName=name.trim();if(!cleanName){status.textContent='Ingresá un nombre para el Hot Spot.';return;}if((context.actionZones||[]).some(zone=>String(zone.name||'').trim().toLocaleLowerCase()===cleanName.toLocaleLowerCase())){status.textContent='Ya existe un Hot Spot con ese nombre.';return;}if(!hotspotEditSnapshot)beginHotspotEdit();if(!hotspotEditSnapshot)return;pendingHotspotName=cleanName;selectedHotspotId=null;updateHotspotSelectionControls();editModeLabel.textContent='Hot Spots';renderActionZones();pendingHotspotPlacement=true;status.textContent='Tocá la escena para ubicar '+cleanName+'.';}
  function saveHotspotEdit(){if(!context||!hotspotEditSnapshot)return;context.room.actionZones=cloneActionZones(context.actionZones);context.actionZones=context.room.actionZones.filter(zone=>Array.isArray(zone.points)&&zone.points.length>=3);onWalkAreasChange({gameId:context.gameId,roomId:context.roomNode.id,walkAreas:cloneWalkAreas(context.room.walkAreas||[]),actionZones:cloneActionZones(context.room.actionZones)});hotspotEditSnapshot=null;stage.classList.remove('hotspot-editing');setEditMode(null);showActionZones=false;renderActionZones();updateHotspotControls(false);status.textContent='Hot Spots guardados en la Escena.';}
  function cancelHotspotEdit(showStatus=true){if(!context||!hotspotEditSnapshot)return;context.room.actionZones=cloneActionZones(hotspotEditSnapshot);context.actionZones=context.room.actionZones.filter(zone=>Array.isArray(zone.points)&&zone.points.length>=3);hotspotEditSnapshot=null;stage.classList.remove('hotspot-editing');setEditMode(null);showActionZones=false;renderActionZones();updateHotspotControls(false);if(showStatus)status.textContent='Cambios de Hot Spots descartados.';}
  function editHotspotZones(event){if(pendingHotspotPlacement){const {width,height}=context.game.settings,rect=worldLayer.getBoundingClientRect();pendingHotspotPlacement=false;placeHotspotAt({x:Math.max(0,Math.min(width,(event.clientX-rect.left)/rect.width*width)),y:Math.max(0,Math.min(height,(event.clientY-rect.top)/rect.height*height))});return;}const {width,height}=context.game.settings,rect=worldLayer.getBoundingClientRect(),sx=rect.width/width,sy=rect.height/height,px=event.clientX,py=event.clientY;let nodeHit=null,edgeHit=null;for(const zone of context.actionZones){const points=zone.points||[];for(let i=0;i<points.length;i++){const p=points[i],vx=rect.left+p.x*sx,vy=rect.top+p.y*sy,d=Math.hypot(px-vx,py-vy);if(!nodeHit||d<nodeHit.distance)nodeHit={zone,index:i,distance:d};const q=points[(i+1)%points.length],ax=rect.left+p.x*sx,ay=rect.top+p.y*sy,bx=rect.left+q.x*sx,by=rect.top+q.y*sy,dx=bx-ax,dy=by-ay,len2=dx*dx+dy*dy,t=len2?Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/len2)):0,cx=ax+t*dx,cy=ay+t*dy,distance=Math.hypot(px-cx,py-cy);if(!edgeHit||distance<edgeHit.distance)edgeHit={zone,index:i,distance,point:{x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)}};}}if(nodeHit&&nodeHit.distance<=24){selectHotspot(nodeHit.zone);renderActionZones();if(nodeHit.zone.points.length<=3){status.textContent='El Hot Spot necesita al menos 3 nodos.';return;}nodeHit.zone.points.splice(nodeHit.index,1);context.room.actionZones=context.actionZones;renderActionZones();status.textContent='Nodo eliminado. Pulsá Guardar para conservarlo.';return;}if(edgeHit&&edgeHit.distance<=24){edgeHit.zone.points.splice(edgeHit.index+1,0,edgeHit.point);context.room.actionZones=context.actionZones;renderActionZones();status.textContent='Nodo agregado al borde. Pulsá Guardar para conservarlo.';return;}const point={x:Math.max(0,Math.min(width,(px-rect.left)/sx)),y:Math.max(0,Math.min(height,(py-rect.top)/sy))},selectedZone=context.actionZones.find(zone=>pointInPolygon(point,zone.points||[]));if(selectedZone){const label=selectHotspot(selectedZone);renderActionZones();status.textContent=label+'.';return;}if(selectedHotspotId){selectedHotspotId=null;hotspotActionsOpen=false;updateHotspotSelectionControls();editModeLabel.textContent='Hot Spots';renderActionZones();status.textContent='Hot Spot deseleccionado.';return;}status.textContent='Tocá un Hot Spot para seleccionarlo, un nodo para borrarlo o un borde para agregarlo.';}
  function editWalkArea(event){const {width,height}=context.game.settings,rect=worldLayer.getBoundingClientRect(),sx=rect.width/width,sy=rect.height/height,px=event.clientX,py=event.clientY,world={x:(px-rect.left)/sx,y:(py-rect.top)/sy};let nodeHit=null,edgeHit=null;for(const area of context.walkAreas){const points=area.points||[];for(let i=0;i<points.length;i++){const p=points[i],vx=rect.left+p.x*sx,vy=rect.top+p.y*sy,d=Math.hypot(px-vx,py-vy);if(!nodeHit||d<nodeHit.distance)nodeHit={area,index:i,distance:d};const q=points[(i+1)%points.length],ax=rect.left+p.x*sx,ay=rect.top+p.y*sy,bx=rect.left+q.x*sx,by=rect.top+q.y*sy,dx=bx-ax,dy=by-ay,len2=dx*dx+dy*dy,t=len2?Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/len2)):0,cx=ax+t*dx,cy=ay+t*dy,edgeDistance=Math.hypot(px-cx,py-cy);if(!edgeHit||edgeDistance<edgeHit.distance)edgeHit={area,index:i,distance:edgeDistance,point:{x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)}};}}if(nodeHit&&nodeHit.distance<=24){if(nodeHit.area.points.length<=3){status.textContent='La zona necesita al menos 3 nodos.';return;}nodeHit.area.points.splice(nodeHit.index,1);renderAreas();status.textContent='Nodo eliminado. Pulsá Guardar para conservarlo.';return;}if(edgeHit&&edgeHit.distance<=24){edgeHit.area.points.splice(edgeHit.index+1,0,edgeHit.point);renderAreas();status.textContent='Nodo agregado al borde. Pulsá Guardar para conservarlo.';return;}status.textContent='Tocá un nodo para borrarlo o un borde para agregar uno.';}
  function moveToEvent(event){if(event.target.closest('button'))return;if(hotspotEditSnapshot){event.preventDefault();event.stopPropagation();editHotspotZones(event);return;}if(showAreas){event.preventDefault();event.stopPropagation();editWalkArea(event);return;}const hit=event.target.closest('[data-action-zone-id]');if(hit){const zone=context.actionZones.find(item=>item.id===hit.dataset.actionZoneId);if(zone){event.preventDefault();event.stopPropagation();clickAction(zone,event);}return;}const rect=worldLayer.getBoundingClientRect(),w=Number(context.game.settings.width)||1920,h=Number(context.game.settings.height)||1080;moveToPoint({x:(event.clientX-rect.left)/rect.width*w,y:(event.clientY-rect.top)/rect.height*h});}


  function startPan(event){if(panGesture||nodeGesture||(event.pointerType==='mouse'&&event.button!==0)||event.target.closest('button'))return;const floorNode=showAreas?event.target.closest('.runtime-walk-node'):null;if(floorNode){nodeGesture={kind:'walk',pointerId:event.pointerId,x:event.clientX,y:event.clientY,dragging:false,areaId:floorNode.dataset.walkAreaId,index:Number(floorNode.dataset.nodeIndex)};return;}if(hotspotEditSnapshot){const rect=worldLayer.getBoundingClientRect(),w=Number(context.game.settings.width)||1920,h=Number(context.game.settings.height)||1080,sx=rect.width/w,sy=rect.height/h;let nearest=null;for(const zone of context.actionZones){for(let index=0;index<zone.points.length;index++){const point=zone.points[index],distance=Math.hypot(event.clientX-(rect.left+point.x*sx),event.clientY-(rect.top+point.y*sy));if(!nearest||distance<nearest.distance)nearest={zone,index,distance};}}if(nearest&&nearest.distance<=30){selectHotspot(nearest.zone);try{stageWrap.setPointerCapture(event.pointerId);}catch{}nodeGesture={kind:'hotspot',pointerId:event.pointerId,x:event.clientX,y:event.clientY,dragging:false,zoneId:nearest.zone.id,index:nearest.index};return;}}panGesture={pointerId:event.pointerId,x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,clientX:event.clientX,clientY:event.clientY,directionX:0,directionY:0,dragging:false};}
  function movePan(event){const nodeDrag=nodeGesture;if(nodeDrag&&nodeDrag.pointerId===event.pointerId){const dx=event.clientX-nodeDrag.x,dy=event.clientY-nodeDrag.y;if(!nodeDrag.dragging&&Math.hypot(dx,dy)<5)return;if(!nodeDrag.dragging){nodeDrag.dragging=true;try{stageWrap.setPointerCapture(event.pointerId);}catch{}}if(event.cancelable)event.preventDefault();const rect=worldLayer.getBoundingClientRect(),{width,height}=context.game.settings,point={x:Math.max(0,Math.min(width,(event.clientX-rect.left)/rect.width*width)),y:Math.max(0,Math.min(height,(event.clientY-rect.top)/rect.height*height))};if(nodeDrag.kind==='hotspot'){const zone=context.actionZones.find(item=>item.id===nodeDrag.zoneId);if(zone?.points[nodeDrag.index]){zone.points[nodeDrag.index]=point;context.room.actionZones=context.actionZones;renderActionZones();}}else{const area=context.walkAreas.find(item=>item.id===nodeDrag.areaId);if(area?.points[nodeDrag.index]){area.points[nodeDrag.index]=point;renderAreas();}}return;}const gesture=panGesture;if(!gesture||gesture.pointerId!==event.pointerId)return;const totalX=event.clientX-gesture.x,totalY=event.clientY-gesture.y;if(!gesture.dragging&&Math.hypot(totalX,totalY)<8)return;if(!gesture.dragging){gesture.dragging=true;manualPanActive=true;stageWrap.classList.add('is-panning');try{stageWrap.setPointerCapture(event.pointerId);}catch{}}if(event.cancelable)event.preventDefault();const dx=event.clientX-gesture.lastX,dy=event.clientY-gesture.lastY,maxLeft=Math.max(0,stageWrap.scrollWidth-stageWrap.clientWidth),maxTop=Math.max(0,stageWrap.scrollHeight-stageWrap.clientHeight),panLimitX=stageWrap.clientWidth*.2,panLimitY=stageWrap.clientHeight*.2;if(maxLeft>1)stageWrap.scrollLeft=Math.max(0,Math.min(maxLeft,stageWrap.scrollLeft-dx));else panOffsetX=Math.max(-panLimitX,Math.min(panLimitX,panOffsetX-dx));if(maxTop>1)stageWrap.scrollTop=Math.max(0,Math.min(maxTop,stageWrap.scrollTop-dy));else panOffsetY=Math.max(-panLimitY,Math.min(panLimitY,panOffsetY-dy));const panScale=Math.max(1,(stageWrap.clientWidth+2*Math.abs(panOffsetX))/Math.max(1,stage.offsetWidth),(stageWrap.clientHeight+2*Math.abs(panOffsetY))/Math.max(1,stage.offsetHeight));stage.style.transformOrigin='center center';stage.style.transform=`translate(${panOffsetX}px, ${panOffsetY}px) scale(${panScale})`;if(dx)gesture.directionX=Math.sign(dx);if(dy)gesture.directionY=Math.sign(dy);gesture.lastX=event.clientX;gesture.lastY=event.clientY;gesture.clientX=event.clientX;gesture.clientY=event.clientY;if(!panEdgeFrame)panEdgeFrame=requestAnimationFrame(panAtEdge);}
  function panAtEdge(now){const gesture=panGesture;if(!gesture||!gesture.dragging){panEdgeFrame=0;panEdgeTime=0;return;}const rect=stageWrap.getBoundingClientRect(),edge=36,dt=panEdgeTime?Math.min(.05,(now-panEdgeTime)/1000):0;panEdgeTime=now;const maxLeft=Math.max(0,stageWrap.scrollWidth-stageWrap.clientWidth),maxTop=Math.max(0,stageWrap.scrollHeight-stageWrap.clientHeight),dirX=gesture.clientX<=rect.left+edge&&gesture.directionX<0?1:gesture.clientX>=rect.right-edge&&gesture.directionX>0?-1:0,dirY=gesture.clientY<=rect.top+edge&&gesture.directionY<0?1:gesture.clientY>=rect.bottom-edge&&gesture.directionY>0?-1:0,oldLeft=stageWrap.scrollLeft,oldTop=stageWrap.scrollTop;stageWrap.scrollLeft=Math.max(0,Math.min(maxLeft,oldLeft+dirX*260*dt));stageWrap.scrollTop=Math.max(0,Math.min(maxTop,oldTop+dirY*260*dt));if((stageWrap.scrollLeft!==oldLeft||stageWrap.scrollTop!==oldTop)&&(dirX||dirY))panEdgeFrame=requestAnimationFrame(panAtEdge);else{panEdgeFrame=0;panEdgeTime=0;}}
  function endPan(event){const nodeDrag=nodeGesture;if(nodeDrag&&nodeDrag.pointerId===event.pointerId){if(nodeDrag.dragging){lastDragClick={x:event.clientX,y:event.clientY,time:performance.now()};try{if(stageWrap.hasPointerCapture(event.pointerId))stageWrap.releasePointerCapture(event.pointerId);}catch{}}nodeGesture=null;return;}const gesture=panGesture;if(!gesture||gesture.pointerId!==event.pointerId)return;if(panEdgeFrame)cancelAnimationFrame(panEdgeFrame);panEdgeFrame=0;panEdgeTime=0;if(gesture.dragging){lastDragClick={x:event.clientX,y:event.clientY,time:performance.now()};stageWrap.classList.remove('is-panning');try{if(stageWrap.hasPointerCapture(event.pointerId))stageWrap.releasePointerCapture(event.pointerId);}catch{}}panGesture=null;}
  stageWrap?.addEventListener('pointerdown',startPan);stageWrap?.addEventListener('pointermove',movePan);stageWrap?.addEventListener('pointerup',endPan);stageWrap?.addEventListener('pointercancel',endPan);
  stageWrap?.addEventListener('click',event=>{if(dialoguePlayback)return;if(lastDragClick){const recent=performance.now()-lastDragClick.time<100,samePoint=Math.hypot(event.clientX-lastDragClick.x,event.clientY-lastDragClick.y)<8;lastDragClick=null;if(recent&&samePoint)return;}moveToEvent(event);});
  window?.addEventListener('resize',resizeRuntime,{passive:true});if(window.visualViewport)window.visualViewport?.addEventListener('resize',resizeRuntime,{passive:true});
  menuButton?.addEventListener('click',()=>{if(overlay.classList.contains('live-dialogues-open')){closeDialogueManager();status.textContent='Menú Live Edit.';return;}if(editMode==='scene'){setEditMode(null);status.textContent='Menú Live Edit.';return;}if(editMode==='character'||editMode==='inventory'){setEditMode(null);status.textContent='Menú Live Edit.';return;}if(editMode==='floor'){cancelWalkAreaEdit(true);return;}if(editMode==='hotspots'){if(hotspotActionsOpen){closeHotspotActions();return;}cancelHotspotEdit(true);return;}toggleMenu();});
  resumeButton?.addEventListener('click',()=>setMenuOpen(false));
  walkCancelButton?.addEventListener('click',()=>cancelWalkAreaEdit(true));
  hotspotCancelButton?.addEventListener('click',()=>cancelHotspotEdit(true));
  liveEditCloseButton?.addEventListener('click',()=>{if(editMode==='scene'&&sceneEditSnapshot){void cancelSceneEdit();}else if(editMode==='floor'&&walkEditSnapshot){cancelWalkAreaEdit(false);}else if(editMode==='hotspots'&&hotspotEditSnapshot){cancelHotspotEdit(false);}else{setEditMode(null);}closeDialogueManager();setLiveMode(false);setMenuOpen(false);status.textContent='Modo Live cerrado.';});
  liveToggle?.addEventListener('change',()=>{setLiveMode(liveToggle.checked);if(liveToggle.checked)setMenuOpen(false);});
  closeButton?.addEventListener('click',close);
  areasToggle?.addEventListener('click',beginWalkAreaEdit);
  walkSaveButton?.addEventListener('click',saveWalkAreaEdit);
  actionZonesToggle?.addEventListener('click',beginHotspotEdit);
  hotspotAddButton?.addEventListener('click',addHotspot);
  hotspotSaveButton?.addEventListener('click',saveHotspotEdit);
  inventoryCancelButton.addEventListener('click',()=>{setEditMode(null);setHidden(inventoryPanel,true);});
  inventorySaveButton.addEventListener('click',()=>{setEditMode(null);setHidden(inventoryPanel,true);status.textContent='Inventario guardado.';});
  hotspotDeleteButton?.addEventListener('click',deleteSelectedHotspot);
  hotspotActionsButton?.addEventListener('click',()=>{if(hotspotActionsOpen)closeHotspotActions();else openHotspotActions();});
  hotspotSelect?.addEventListener('change',()=>{const zone=context?.actionZones.find(item=>item.id===hotspotSelect.value);if(zone){selectHotspot(zone);renderActionZones();}else{selectedHotspotId=null;hotspotActionsOpen=false;updateHotspotSelectionControls();editModeLabel.textContent='Hot Spots';renderActionZones();}});
  hotspotRenameButton?.addEventListener('click',()=>{const zone=context?.actionZones.find(item=>item.id===selectedHotspotId);if(!zone)return;const name=window.prompt('Nuevo nombre del Hot Spot',zone.name||'');if(name===null)return;const clean=name.trim();if(!clean){status.textContent='Ingresá un nombre para el Hot Spot.';return;}if(context.actionZones.some(item=>item.id!==zone.id&&String(item.name||'').trim().toLocaleLowerCase()===clean.toLocaleLowerCase())){status.textContent='Ya existe un Hot Spot con ese nombre.';return;}updateSelectedHotspot('name',clean);if(hotspotNameInput)hotspotNameInput.value=clean;editModeLabel.textContent='Hot Spots';});
  hotspotNameInput?.addEventListener('change',()=>{const zone=context?.actionZones.find(item=>item.id===selectedHotspotId);if(!zone)return;const name=hotspotNameInput.value.trim();if(!name){if(hotspotNameInput)hotspotNameInput.value=zone.name||'';return;}const duplicate=context.actionZones.some(item=>item.id!==zone.id&&String(item.name||'').trim().toLocaleLowerCase()===name.toLocaleLowerCase());if(duplicate){status.textContent='Ya existe otro Hot Spot con ese nombre.';if(hotspotNameInput)hotspotNameInput.value=zone.name||'';return;}updateSelectedHotspot('name',name);editModeLabel.textContent='Hot Spots';});
  hotspotActionTypeSelect?.addEventListener('change',()=>updateSelectedHotspot('actionType',hotspotActionTypeSelect.value));
  hotspotTriggerSelect?.addEventListener('change',()=>updateSelectedHotspot('trigger',hotspotTriggerSelect.value));
  hotspotTargetRoomSelect?.addEventListener('change',()=>{updateSelectedHotspot('targetRoomId',hotspotTargetRoomSelect.value);syncHotspotActionFields();});
  hotspotTargetHotspotSelect?.addEventListener('change',()=>updateSelectedHotspot('targetHotspotId',hotspotTargetHotspotSelect.value));
  hotspotDialogueSelect?.addEventListener('change',()=>{const value=hotspotDialogueSelect.value;if(value==='__new_dialogue__'){createDialogueItem();return;}updateSelectedHotspot('dialogueId',value);});
  characterCloseButton.addEventListener('click',()=>{setEditMode(null);status.textContent='Personaje cerrado.';});
  characterAcceptButton.addEventListener('click',()=>{setEditMode(null);status.textContent='Personaje aceptado.';});
  characterEditButton?.addEventListener('click',beginPersonajeEdit);
  inventoryButton?.addEventListener('click',beginInventarioEdit);
  sceneButton?.addEventListener('click',beginSceneEdit);
  sceneSelect?.addEventListener('change',()=>{sceneRenameButton.disabled=!sceneSelect.value;sceneDeleteButton.disabled=sceneNodes().length<=1||!sceneSelect.value;selectScene(sceneSelect.value);});
  sceneAddButton?.addEventListener('click',()=>{setHidden(sceneRenameForm,true);setHidden(sceneNewForm,!sceneNewForm.hidden);if(!sceneNewForm.hidden){sceneNewName.value='';sceneNewName.focus();sceneStatus.textContent='Escribí un nombre y elegí una imagen JPG o PNG.';}});
  sceneCreateButton?.addEventListener('click',()=>{const name=sceneNewName.value.trim();if(!name){sceneStatus.textContent='Ingresá un nombre para la escena.';sceneNewName.focus();return;}pendingSceneName=name;sceneStatus.textContent='Elegí una imagen JPG o PNG para crear la escena.';sceneFileInput.click();});
  sceneNewCancelButton?.addEventListener('click',()=>{pendingSceneName=null;setHidden(sceneNewForm,true);sceneStatus.textContent='';});
  sceneRenameButton?.addEventListener('click',()=>{setHidden(sceneNewForm,true);setHidden(sceneRenameForm,!sceneRenameForm.hidden);if(!sceneRenameForm.hidden){sceneRenameName.value=context?.roomNode?.label||'';sceneRenameName.focus();}});
  sceneRenameSaveButton?.addEventListener('click',()=>{renameCurrentScene(sceneRenameName.value);setHidden(sceneRenameForm,true);});
  sceneRenameCancelButton?.addEventListener('click',()=>{setHidden(sceneRenameForm,true);sceneStatus.textContent='';});
  sceneDeleteButton?.addEventListener('click',deleteCurrentScene);
  sceneBackgroundButton?.addEventListener('click',()=>{pendingSceneName=null;setHidden(sceneNewForm,true);setHidden(sceneRenameForm,true);sceneFileInput.click();});
  sceneFileInput?.addEventListener('change',()=>handleSceneJpeg(sceneFileInput.files?.[0],Boolean(pendingSceneName)));
  sceneScaleSelect?.addEventListener('change',()=>{if(!context?.bg)return;context.bg.scaleMode='auto';context.bg.initialX=0;context.bg.initialY=0;sizeStage(Number(context.game.settings.width)||1920,Number(context.game.settings.height)||1080);const scale=backgroundScale(context.bg,Number(context.game.settings.width)||1920,Number(context.game.settings.height)||1080);bgImage.style.left=((Number(context.bg.initialX)||0)/stageContentWidth*100)+'%';bgImage.style.top=((Number(context.bg.initialY)||0)/stageContentHeight*100)+'%';bgImage.style.width=(Number(context.bg.width)*scale/stageContentWidth*100)+'%';bgImage.style.height=(Number(context.bg.height)*scale/stageContentHeight*100)+'%';renderAreas();renderActionZones();renderActor();});
  sceneSaveButton?.addEventListener('click',()=>{if(!context)return;if(context.bg){context.bg.scaleMode='auto';context.bg.initialX=0;context.bg.initialY=0;}if(!persistScenes()){sceneStatus.textContent='No se pudo guardar la Escena en este dispositivo.';return;}sceneEditSnapshot=null;setEditMode(null);status.textContent='Escena guardada.';});
  sceneCloseButton?.addEventListener('click',cancelSceneEdit);
  dialoguesButton?.addEventListener('click',openDialogueManager);
  sceneButton?.addEventListener('focus',syncSceneControls);
  inventoryAddButton?.addEventListener('click',addInventarioItem);
  inventoryRenameButton?.addEventListener('click',renameInventarioItem);
  inventoryDeleteButton?.addEventListener('click',deleteInventarioItem);
  inventoryRenameButton?.addEventListener('click',renameInventarioItem);
  inventoryItemsSelect?.addEventListener('change',()=>{const id=inventoryItemsSelect.value;inventoryDeleteButton.disabled=!id;inventoryRenameButton.disabled=!id;inventoryVisibleInput.disabled=!id;inventoryVisibleInput.checked=context?.game?.inventory?.[id]?.visibleInPouch!==false;inventoryLogicalInput.disabled=!id;inventoryLogicalInput.checked=Boolean(context?.game?.inventory?.[id]?.logical);});
  inventoryVisibleInput?.addEventListener('change',()=>{if(!context)return;const item=context.game.inventory?.[inventoryItemsSelect.value];if(!item)return;item.visibleInPouch=inventoryVisibleInput.checked;onInventarioChange({gameId:context.gameId,inventory:context.game.inventory,tree:getTree()});status.textContent=item.visibleInPouch?item.name+' estará en el Inventario al iniciar la partida.':item.name+' no estará en el Inventario al iniciar la partida.';});
  inventoryLogicalInput?.addEventListener('change',()=>{if(!context)return;const item=context.game.inventory?.[inventoryItemsSelect.value];if(!item)return;item.logical=inventoryLogicalInput.checked;onInventarioChange({gameId:context.gameId,inventory:context.game.inventory,tree:getTree()});status.textContent=item.logical?item.name+' es un item lógico.':item.name+' es un objeto del Bolso.';});
  const talk=()=>{if(!context)return;target=null;pendingActionZoneId=null;talkUntil=performance.now()+1400;renderActor();status.textContent='Guybrush está hablando.';};
  talkButton?.addEventListener('click',talk);
  window?.addEventListener('keydown',event=>{if(event.key==='Escape'&&!overlay.hidden){if(!dialoguesWindow.hidden){event.preventDefault();if(!dialogueNameForm.hidden)cancelDialogueNaming();else if(dialogueEditingId)cancelDialogueEdit();else closeDialogueManager();return;}if(!menuPanel.hidden)setMenuOpen(false);else if(editMode==='hotspots')cancelHotspotEdit(true);else if(editMode==='floor')cancelWalkAreaEdit(true);else if(editMode==='scene')void cancelSceneEdit();else if(editMode==='character'||editMode==='inventory')setEditMode(null);else close();}if(event.key.toLowerCase()==='t'&&!overlay.hidden&&liveModeEnabled)talk();});
  document.getElementById('runtimeDialogueWindowClose')?.addEventListener('click',closeDialogueManager);
  dialogueSelect?.addEventListener('change',()=>{const id=dialogueSelect.value;dialogueRenameButton.disabled=!id;dialogueDeleteButton.disabled=!id;if(dialogueEditingId)cancelDialogueEdit();if(id==='__new_dialogue__')createDialogueItem();else if(id)showDialogueEditor(id);});
  dialogueNameContinue?.addEventListener('click',continueDialogueNaming);
  dialogueNameCancel?.addEventListener('click',cancelDialogueNaming);
  dialogueNameForm?.addEventListener('submit',event=>{event.preventDefault();continueDialogueNaming();});
  dialogueNameInput?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();continueDialogueNaming();}});
  document.getElementById('runtimeDialogueAddLine')?.addEventListener('click',()=>{if(!dialogueEditDraft)return;dialogueEditDraft.steps=Array.isArray(dialogueEditDraft.steps)?dialogueEditDraft.steps:[];dialogueEditDraft.steps.push({speaker:'',text:''});renderDialogueLines();});
  dialogueSaveButton?.addEventListener('click',()=>{if(!dialogueEditingId)return;saveDialogueEdit();closeDialogueManager();});
  document.getElementById('runtimeDialogueDelete')?.addEventListener('click',()=>{const id=dialogueSelect.value;if(id&&window.confirm('¿Eliminar este diálogo?'))deleteDialogueById(id);});
  dialogueRenameButton?.addEventListener('click',()=>renameDialogueItem());
  document.getElementById('runtimeDialogueCreate')?.addEventListener('click',()=>{if(dialogueEditingId)cancelDialogueEdit();createDialogueItem();});
  dialogueRenameButton?.addEventListener('click',renameDialogueItem);
  return{open,close,updateAvailability};
}
