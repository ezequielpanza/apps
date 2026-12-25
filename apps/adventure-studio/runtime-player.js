import{ensureGameResource,ensureResource,findNode,walk}from'./project-model.js?v=inventory-1';
import{createVariableState,meetsCondition,applyVariableAssignment}from'./conditional-variables.js?v=1';
import {cachedAssetUrl,loadAssetUrl} from './asset-store.js?v=d1-1';
import {MAX_D1_ASSET_BYTES,dataUrlBlob,projectAssetUrl} from './live-edit-assets.js';
import {actionKind,setActionKind,validPolygon,newWalkArea} from './live-edit-state.js';

function setHidden(element,value){if(element)element.hidden=Boolean(value);}

export function createRuntimePlayer({getTree,getResources,getActiveNode,assets,playButton,onWalkAreasChange=()=>{},onInventarioChange=()=>{},onVariablesChange=()=>{},onCreateDialogue=null,onDialogueChange=()=>{},onSceneChange=()=>true,editingEnabled=true,authorizeEdit=null,requiresEditPassword=()=>false,onCommit=()=>{}}){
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
  const remoteStatus=document.createElement('div');
  remoteStatus.id='runtimeRemoteStatus';remoteStatus.setAttribute('role','status');remoteStatus.setAttribute('aria-live','polite');
  const statusRegion=document.createElement('div');statusRegion.className='runtime-persistent-status';
  status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  statusRegion.append(status,remoteStatus);overlay.append(statusRegion);
  const localAnimationLoads=new Set();
  const closeButton=document.getElementById('runtimeCloseButton');
  const menuButton=document.getElementById('runtimeMenuButton');
  const menuPanel=document.getElementById('runtimeMenuPanel');
  const liveToggle=document.getElementById('runtimeLiveModeToggle');
  const liveState=document.getElementById('runtimeLiveModeState');
  if(!editingEnabled&&liveToggle&&!authorizeEdit){
    liveToggle.checked=false;
    liveToggle.disabled=true;
    const notice=document.createElement('p');
    notice.className='runtime-live-unavailable';
    notice.setAttribute('role','status');
    notice.textContent='Live Edit está desactivado hasta que el guardado remoto esté disponible.';
    liveToggle.closest('.runtime-live-switch')?.after(notice);
  }else if(!editingEnabled&&authorizeEdit&&liveToggle){
    const notice=document.createElement('p');
    notice.className='runtime-live-unavailable';
    notice.setAttribute('role','status');
    notice.textContent='La edición de Monkey Island 7 requiere validar la clave del juego.';
    liveToggle.closest('.runtime-live-switch')?.after(notice);
  }
  const resumeButton=document.getElementById('runtimeMenuResumeButton');
  const resetVariablesButton=document.createElement('button');
  resetVariablesButton.type='button';resetVariablesButton.className='menu-button runtime-menu-action';
  resetVariablesButton.textContent='Nueva partida';
  resumeButton?.after(resetVariablesButton);
  resetVariablesButton.addEventListener('click',async()=>{
    if(!context||!window.confirm('¿Iniciar una partida nueva? Se reemplazará el progreso guardado de este juego.'))return;
    const gameId=context.gameId,next=activeContext();if(!next||next.gameId!==gameId)return;
    if(!await loadRoom(next))return;
    runtimeVariablesByGame.delete(gameId);runtimeInventoryByGame.delete(gameId);
    try{localStorage.removeItem(playStorageKey(gameId));}catch{}
    savePlayState();setMenuOpen(false);status.textContent='Partida nueva iniciada.';
  });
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
  const hotspotInventoryWrap=document.getElementById('runtimeHotspotInventoryWrap');
  const hotspotInventoryOperationWrap=document.getElementById('runtimeHotspotInventoryOperationWrap');
  const hotspotInventoryItemSelect=document.getElementById('runtimeHotspotInventoryItem');
  const hotspotInventoryOperationSelect=document.getElementById('runtimeHotspotInventoryOperation');
  const characterEditButton=document.getElementById('runtimePersonajeButton');
  const characterPanel=document.getElementById('runtimePersonajePanel');
  const characterCloseButton=document.createElement('button');characterCloseButton.type='button';characterCloseButton.id='runtimeCharacterCloseButton';characterCloseButton.className='as-icon-button';characterCloseButton.textContent='×';characterCloseButton.title='Cerrar';characterCloseButton.setAttribute('aria-label','Cerrar Personaje');
  const characterAcceptButton=document.createElement('button');characterAcceptButton.type='button';characterAcceptButton.id='runtimeCharacterAcceptButton';characterAcceptButton.className='as-icon-button as-icon-button--confirm';characterAcceptButton.textContent='✓';characterAcceptButton.title='Guardar y cerrar';characterAcceptButton.setAttribute('aria-label','Guardar y cerrar Personaje');
  characterPanel.classList.add('runtime-character-tool-content');
  const characterSelect=document.getElementById('runtimeCharacterSelect');
  const characterAddButton=document.getElementById('runtimeCharacterAddButton');
  const characterDeleteButton=document.getElementById('runtimeCharacterDeleteButton');
  const characterRenameButton=document.getElementById('runtimeCharacterRenameButton');
  const characterStatus=document.getElementById('runtimeCharacterStatus');
  const characterNameForm=document.getElementById('runtimeCharacterNameForm');
  const characterNameLabel=document.getElementById('runtimeCharacterNameLabel');
  const characterNameInput=document.getElementById('runtimeCharacterNameInput');
  const characterNameSaveButton=document.getElementById('runtimeCharacterNameSaveButton');
  const characterNameCancelButton=document.getElementById('runtimeCharacterNameCancelButton');
  const characterAnimationButtons={stand:document.getElementById('runtimeCharacterStandButton'),walk:document.getElementById('runtimeCharacterWalkButton'),talk:document.getElementById('runtimeCharacterTalkButton')};
  const characterAnimationStatus={stand:document.getElementById('runtimeCharacterStandStatus'),walk:document.getElementById('runtimeCharacterWalkStatus'),talk:document.getElementById('runtimeCharacterTalkStatus')};
  const characterAnimationInputs={stand:document.getElementById('runtimeCharacterStandInput'),walk:document.getElementById('runtimeCharacterWalkInput'),talk:document.getElementById('runtimeCharacterTalkInput')};
  const characterScaleBox=document.createElement('div');characterScaleBox.className='runtime-character-scale-box';characterScaleBox.hidden=true;characterScaleBox.setAttribute('aria-label','Ajustar tamaño del personaje');
const scaleCorners={};for(const corner of ['nw','ne','sw','se']){const handle=document.createElement('button');handle.type='button';handle.className='runtime-character-scale-corner runtime-character-scale-corner--'+corner;handle.setAttribute('aria-label','Arrastrar esquina para cambiar tamaño');characterScaleBox.append(handle);scaleCorners[corner]=handle;}
  overlay.append(characterScaleBox);
  let characterResizeGesture=null;
  function updateCharacterScaleBox(){const visible=editMode==='character'&&!overlay.hidden;characterScaleBox.hidden=!visible;if(!visible)return;const r=actor.getBoundingClientRect();characterScaleBox.style.left=r.left+'px';characterScaleBox.style.top=r.top+'px';characterScaleBox.style.width=r.width+'px';characterScaleBox.style.height=r.height+'px';}
  const perspectiveGuides=document.createElementNS('http://www.w3.org/2000/svg','svg');perspectiveGuides.classList.add('runtime-perspective-guides');perspectiveGuides.setAttribute('aria-hidden','true');perspectiveGuides.hidden=true;
  if(actor.parentElement)actor.parentElement.insertBefore(perspectiveGuides,actor);
  const inventoryButton=document.getElementById('runtimeInventarioButton');
  const variablesButton=document.createElement('button');
  variablesButton.type='button';variablesButton.id='runtimeVariablesButton';variablesButton.className='menu-button runtime-live-control';variablesButton.textContent='Variables';
  inventoryButton?.parentElement?.after(variablesButton);
  const runtimeVariablesByGame=new Map();
  let variablesDraft=null,variableActionTimer=0;
  const playStorageKey=id=>'adventureStudioPlayStateV1:'+id;
  function readPlayState(gameId){
    try{
      const saved=JSON.parse(localStorage.getItem(playStorageKey(gameId))||'null');
      return saved?.version===1&&saved.gameId===gameId?saved:null;
    }catch{return null;}
  }
  function variableState(game=context?.game,gameId=context?.gameId){
    if(!game||!gameId)return Object.create(null);
    if(!runtimeVariablesByGame.has(gameId)){
      const saved=readPlayState(gameId);
      runtimeVariablesByGame.set(gameId,createVariableState(game,saved?.variables));
    }
    return runtimeVariablesByGame.get(gameId);
  }
  function savePlayState(){
    if(!context||overlay.hidden||liveModeEnabled||editMode)return;
    const gameId=context.gameId;
    const saved={version:1,gameId,roomId:context.roomNode.id,position:{...position},facing,
      variables:{...variableState()},inventory:[...runtimeInventoryForCurrentGame()]};
    try{
      localStorage.setItem(playStorageKey(gameId),JSON.stringify(saved));
      if(remoteStatus.dataset.playSaveError){remoteStatus.textContent='';delete remoteStatus.dataset.playSaveError;}
    }catch{
      remoteStatus.dataset.playSaveError='true';
      remoteStatus.textContent='No se pudo guardar el progreso en este navegador. Revisá el espacio y los permisos de almacenamiento.';
    }
  }
  function completeVariableAction(zone,state,gameId){
    applyVariableAssignment(zone,state);
    if(context?.gameId===gameId)savePlayState();
  }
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

  let liveModeEnabled=false,pendingHotspotPlacement=false,pendingHotspotName=null,deletedSceneIds=new Set(),selectedHotspotId=null,context=null,blobUrl=null,editMode=null,hotspotActionsOpen=false,roomLoadToken=0,position={x:0,y:0},target=null,route=[],lastFrame=0,frame=0,raf=0,dialoguePlayback=null,dialogueTimer=0,talkAnimationTimer=0,showAreas=false,showActionZones=false,facing=1,talkUntil=0,pendingActionZoneId=null,stageScale=1,panGesture=null,lastDragClick=null,manualPanActive=false,walkEditSnapshot=null,nodeGesture=null,hotspotEditSnapshot=null,characterEditSnapshot=null,pendingCharacterNameMode=null,perspectiveChanged=false,previewScaleFactor=1,panEdgeFrame=0,panEdgeTime=0,runtimeInventoryByGame=new Map(),actorAnimationRequest=0,actorAnimationPending='';


  function makeLiveToolWindow(id,title){
    const win=document.createElement('section');win.className='as-window as-window-modal runtime-tool-window';win.id=id;win.setAttribute('role','dialog');win.setAttribute('aria-modal','true');setHidden(win,true);
    const header=document.createElement('header');header.className='as-window-header';const heading=document.createElement('h2');heading.className='as-window-title';heading.id=id+'Title';heading.textContent=title;win.setAttribute('aria-labelledby',heading.id);
    const controls=document.createElement('div');controls.className='as-window-header-actions';header.append(heading,controls);
    const body=document.createElement('div');body.className='runtime-tool-window-body';win.append(header,body);overlay.append(win);
    const makeButton=(label,aria,cls='')=>{const button=document.createElement('button');button.type='button';button.textContent=label;button.setAttribute('aria-label',aria);button.className='as-icon-button '+cls;return button;};
    return{win,header,heading,controls,body,makeButton};
  }
  if(liveEditCloseButton){liveEditCloseButton.textContent='×';liveEditCloseButton.setAttribute('aria-label','Cerrar Live Edit y volver al juego');liveEditCloseButton.title='Cerrar Live Edit';liveEditCloseButton.className='as-icon-button';}

  const characterWindow=makeLiveToolWindow('runtimeCharacterWindow','Personaje');
  characterWindow.controls.append(characterCloseButton,characterAcceptButton);
  characterWindow.body.append(characterPanel);

  const characterAnimationList=characterPanel.querySelector('.runtime-character-animation-list');
  const characterSubmenuButtons=document.createElement('div');characterSubmenuButtons.className='runtime-character-submenu-list';
  const characterAnimationsOpenButton=document.createElement('button');characterAnimationsOpenButton.type='button';characterAnimationsOpenButton.id='runtimeCharacterAnimationsOpen';characterAnimationsOpenButton.className='menu-button runtime-live-control runtime-character-submenu-button';characterAnimationsOpenButton.textContent='Animaciones';
  const characterPerspectiveOpenButton=document.createElement('button');characterPerspectiveOpenButton.type='button';characterPerspectiveOpenButton.id='runtimeCharacterPerspectiveOpen';characterPerspectiveOpenButton.className='menu-button runtime-live-control runtime-character-submenu-button';characterPerspectiveOpenButton.textContent='Perspectiva';
  characterSubmenuButtons.append(characterAnimationsOpenButton,characterPerspectiveOpenButton);
  if(characterAnimationList)characterPanel.insertBefore(characterSubmenuButtons,characterAnimationList);
  const characterAnimationsWindow=makeLiveToolWindow('runtimeCharacterAnimationsWindow','Animaciones');characterAnimationsWindow.win.classList.add('runtime-character-animations-window');
  const characterAnimationsCloseButton=characterAnimationsWindow.makeButton('×','Cancelar Animaciones');
  const characterAnimationsSaveButton=characterAnimationsWindow.makeButton('✓','Guardar Animaciones','as-icon-button--confirm');
  characterAnimationsWindow.controls.append(characterAnimationsCloseButton,characterAnimationsSaveButton);
  const characterAnimationsHelp=document.createElement('p');characterAnimationsHelp.textContent='Cargá los GIF de reposo, caminata y diálogo para este personaje.';
  characterAnimationsWindow.body.append(characterAnimationsHelp);
  if(characterAnimationList)characterAnimationsWindow.body.append(characterAnimationList);
  const characterPerspectiveWindow=makeLiveToolWindow('runtimeCharacterPerspectiveWindow','Perspectiva');characterPerspectiveWindow.win.classList.add('runtime-character-perspective-window');
  const characterPerspectiveCloseButton=characterPerspectiveWindow.makeButton('×','Cancelar Perspectiva');
  const characterPerspectiveSaveButton=characterPerspectiveWindow.makeButton('✓','Guardar Perspectiva','as-icon-button--confirm');
  const characterPerspectiveResetButton=document.createElement('button');characterPerspectiveResetButton.type='button';characterPerspectiveResetButton.id='runtimePerspectiveResetButton';characterPerspectiveResetButton.className='as-icon-button runtime-character-perspective-reset';characterPerspectiveResetButton.textContent='↺';characterPerspectiveResetButton.title='Restablecer perspectiva';characterPerspectiveResetButton.setAttribute('aria-label','Restablecer perspectiva');
  characterPerspectiveWindow.controls.append(characterPerspectiveResetButton,characterPerspectiveCloseButton,characterPerspectiveSaveButton);
  const characterPerspectiveControls=document.createElement('div');characterPerspectiveControls.className='runtime-character-perspective-controls';
  const characterPerspectiveHelp=document.createElement('p');characterPerspectiveHelp.className='runtime-character-perspective-help';characterPerspectiveHelp.textContent='Redimensioná al personaje en dos posiciones. Se conservan los dos puntos más recientes.';
  const characterPerspectivePointsStatus=document.createElement('small');characterPerspectivePointsStatus.id='runtimePerspectivePointsStatus';characterPerspectivePointsStatus.className='runtime-character-perspective-points';
  characterPerspectiveControls.append(characterPerspectiveHelp);
  characterPerspectiveWindow.body.append(characterPerspectiveControls,characterPerspectivePointsStatus);
  let activeCharacterSubmenu=null,characterAnimationSubmenuSnapshot=null,characterPerspectiveSubmenuSnapshot=null,characterSubmenuReturnFocus=null;
  function openCharacterSubmenu(kind,opener){
    if(!characterEditSnapshot||!context?.character)return;
    activeCharacterSubmenu=kind;characterSubmenuReturnFocus=opener;
    if(kind==='animations')characterAnimationSubmenuSnapshot={characterId:context.character.id,animations:JSON.parse(JSON.stringify(context.character.animations||{}))};
    if(kind==='perspective'){const config=context.room.depthScaling;characterPerspectiveSubmenuSnapshot={hasDepthScaling:config!==undefined,depthScaling:config===undefined?null:JSON.parse(JSON.stringify(config)),previewScaleFactor,perspectiveChanged};}
    setHidden(characterWindow.win,true);setHidden(characterAnimationsWindow.win,kind!=='animations');setHidden(characterPerspectiveWindow.win,kind!=='perspective');
    updatePerspectiveControls();
    requestAnimationFrame(()=> (kind==='animations'?characterAnimationsCloseButton:characterPerspectiveCloseButton).focus());
  }
  function returnFromCharacterSubmenu(discard=false){
    if(!activeCharacterSubmenu)return;
    if(activeCharacterSubmenu==='animations'&&discard&&characterAnimationSubmenuSnapshot){
      const character=context?.game?.characters?.[characterAnimationSubmenuSnapshot.characterId];
      if(character){character.animations=JSON.parse(JSON.stringify(characterAnimationSubmenuSnapshot.animations));if(context.character?.id===character.id){delete actor.dataset.animation;syncCharacterControls();renderActor();}}
    }
    if(activeCharacterSubmenu==='perspective'&&discard&&characterPerspectiveSubmenuSnapshot&&context){if(characterPerspectiveSubmenuSnapshot.hasDepthScaling)context.room.depthScaling=JSON.parse(JSON.stringify(characterPerspectiveSubmenuSnapshot.depthScaling));else delete context.room.depthScaling;previewScaleFactor=characterPerspectiveSubmenuSnapshot.previewScaleFactor;perspectiveChanged=characterPerspectiveSubmenuSnapshot.perspectiveChanged;renderActor();}
    setHidden(characterAnimationsWindow.win,true);setHidden(characterPerspectiveWindow.win,true);activeCharacterSubmenu=null;characterAnimationSubmenuSnapshot=null;characterPerspectiveSubmenuSnapshot=null;
    setHidden(characterWindow.win,false);updatePerspectiveControls();
    requestAnimationFrame(()=>characterSubmenuReturnFocus?.focus());
  }
  characterAnimationsCloseButton.addEventListener('click',()=>returnFromCharacterSubmenu(true));
  characterAnimationsSaveButton.addEventListener('click',()=>returnFromCharacterSubmenu(false));
  characterPerspectiveCloseButton.addEventListener('click',()=>returnFromCharacterSubmenu(true));
  characterPerspectiveSaveButton.addEventListener('click',()=>returnFromCharacterSubmenu(false));
  characterPerspectiveResetButton.addEventListener('click',resetPerspectiveCalibration);
  characterAnimationsOpenButton.addEventListener('click',()=>openCharacterSubmenu('animations',characterAnimationsOpenButton));
  characterPerspectiveOpenButton.addEventListener('click',()=>openCharacterSubmenu('perspective',characterPerspectiveOpenButton));

  const sceneWindow=makeLiveToolWindow('runtimeSceneToolWindow','Escena');
  sceneCloseButton.textContent='×';sceneCloseButton.setAttribute('aria-label','Cancelar y cerrar Escena');sceneCloseButton.className='as-icon-button';
  sceneSaveButton.textContent='✓';sceneSaveButton.setAttribute('aria-label','Guardar y cerrar Escena');sceneSaveButton.title='Guardar y cerrar';sceneSaveButton.className='as-icon-button as-icon-button--confirm';
  sceneWindow.controls.append(sceneCloseButton,sceneSaveButton);
  scenePanel.className='runtime-scene-tool-content';sceneWindow.body.append(scenePanel);

  const walkWindow=makeLiveToolWindow('runtimeWalkAreaWindow','Área Caminable');
  const walkCancelButton=walkWindow.makeButton('×','Cancelar y cerrar Área Caminable','');
  walkSaveButton.textContent='✓';walkSaveButton.setAttribute('aria-label','Guardar y cerrar Área Caminable');walkSaveButton.className='as-icon-button as-icon-button--confirm';walkSaveButton.title='Guardar y cerrar';
  walkWindow.controls.append(walkCancelButton,walkSaveButton);
  const walkSelect=document.createElement('select');
  walkSelect.setAttribute('aria-label','Área caminable seleccionada');
  const walkAdd=walkWindow.makeButton('+','Agregar área caminable','');
  const walkDelete=walkWindow.makeButton('−','Eliminar área caminable','');
  const walkActions=document.createElement('div');
  walkActions.append(walkSelect,walkAdd,walkDelete);
  walkWindow.body.append(walkActions);
  let selectedWalkAreaId=null;
  function syncWalkAreas(){
    const areas=context?.room.walkAreas||[];
    if(!areas.some(a=>a.id===selectedWalkAreaId))selectedWalkAreaId=areas[0]?.id||null;
    walkSelect.replaceChildren(...areas.map((a,i)=>new Option(a.name||'Área '+(i+1),a.id)));
    walkSelect.value=selectedWalkAreaId||'';
    walkDelete.disabled=!selectedWalkAreaId;
  }
  walkSelect.addEventListener('change',()=>{selectedWalkAreaId=walkSelect.value;syncWalkAreas();});
  walkAdd.addEventListener('click',()=>{
    if(!context||!walkEditSnapshot)return;
    const {width,height}=context.game.settings;
    const areas=context.room.walkAreas??=[];
    const area=newWalkArea(Number(width)||1920,Number(height)||1080,areas.length+1);
    areas.push(area);selectedWalkAreaId=area.id;
    context.walkAreas=areas;syncWalkAreas();renderAreas();
  });
  walkDelete.addEventListener('click',()=>{
    if(!context||!walkEditSnapshot||!selectedWalkAreaId)return;
    context.room.walkAreas=(context.room.walkAreas||[]).filter(a=>a.id!==selectedWalkAreaId);
    context.walkAreas=context.room.walkAreas;syncWalkAreas();renderAreas();
  });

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


  const variablesWindow=makeLiveToolWindow('runtimeVariablesWindow','Variables');
  const variablesCancel=variablesWindow.makeButton('×','Cancelar y cerrar Variables');
  const variablesSave=variablesWindow.makeButton('✓','Guardar y cerrar Variables','as-icon-button--confirm');
  variablesWindow.controls.append(variablesCancel,variablesSave);
  const variableLabel=document.createElement('label');variableLabel.textContent='Variable';
  const variableSelect=document.createElement('select');variableSelect.id='runtimeVariablesSelect';variableLabel.append(variableSelect);
  const variableRow=document.createElement('div');variableRow.className='runtime-list-select-row';variableRow.append(variableLabel);
  const variableButtons=document.createElement('div');variableButtons.className='runtime-list-actions';variableRow.append(variableButtons);
  const variableButton=(text,label)=>{const b=document.createElement('button');b.type='button';b.className='runtime-list-icon-button';b.textContent=text;b.title=label;b.setAttribute('aria-label',label);variableButtons.append(b);return b;};
  const variableAdd=variableButton('+','Nueva variable'),variableRename=variableButton('✎','Renombrar variable'),variableDelete=variableButton('−','Eliminar variable');
  const variableInitialLabel=document.createElement('label');variableInitialLabel.className='runtime-inventory-visibility';
  const variableInitial=document.createElement('input');variableInitial.type='checkbox';variableInitialLabel.append(variableInitial,document.createTextNode(' Valor inicial verdadero'));
  variablesWindow.body.append(variableRow,variableInitialLabel);
  function syncVariables(selected=''){
    variableSelect.replaceChildren(new Option('Seleccionar variable',''));
    for(const v of Object.values(variablesDraft||{}))variableSelect.append(new Option(v.name,v.id));
    variableSelect.value=variablesDraft?.[selected]?selected:'';
    const v=variablesDraft?.[variableSelect.value];
    variableRename.disabled=variableDelete.disabled=variableInitial.disabled=!v;
    variableInitial.checked=v?.initialValue===true;
  }
  function beginVariables(){
    if(!context)return;
    variablesDraft=JSON.parse(JSON.stringify(context.game.variables||{}));
    setEditMode('variables');syncVariables();
  }
  function cancelVariables(){
    variablesDraft=null;setEditMode(null);status.textContent='Cambios de Variables descartados.';
  }
  function saveVariables(){
    if(!context||!variablesDraft)return;
    const game=context.game;game.variables=variablesDraft;variablesDraft=null;
    const old=runtimeVariablesByGame.get(context.gameId);
    if(old)runtimeVariablesByGame.set(context.gameId,createVariableState(game,old));
    onVariablesChange({gameId:context.gameId,game});onCommit({gameId:context.gameId});
    setEditMode(null);status.textContent='Variables guardadas.';
  }
  function nameVariable(rename=false){
    if(!variablesDraft)return;
    const id=variableSelect.value,v=variablesDraft[id];if(rename&&!v)return;
    const name=window.prompt(rename?'Nuevo nombre de la variable':'Nombre de la variable',rename?v.name:'');
    if(name===null)return;const clean=name.trim();
    if(!clean||Object.values(variablesDraft).some(other=>(!rename||other.id!==id)&&other.name.toLocaleLowerCase()===clean.toLocaleLowerCase())){
      status.textContent='Ingresá un nombre único para la variable.';return;
    }
    if(rename){v.name=clean;syncVariables(id);return;}
    const newId='variable-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,9);
    variablesDraft[newId]={id:newId,name:clean,initialValue:false};syncVariables(newId);
  }
  variablesButton.addEventListener('click',beginVariables);
  variablesCancel.addEventListener('click',cancelVariables);
  variablesSave.addEventListener('click',saveVariables);
  variableSelect.addEventListener('change',()=>syncVariables(variableSelect.value));
  variableAdd.addEventListener('click',()=>nameVariable());
  variableRename.addEventListener('click',()=>nameVariable(true));
  variableInitial.addEventListener('change',()=>{const v=variablesDraft?.[variableSelect.value];if(v)v.initialValue=variableInitial.checked;});
  variableDelete.addEventListener('click',()=>{
    const id=variableSelect.value,v=variablesDraft?.[id];if(!v)return;
    const used=Object.values(context?.game?.rooms||{}).some(room=>(room.actionZones||[]).some(zone=>
      zone.condition?.variableId===id||zone.setVariable?.variableId===id));
    if(used){status.textContent='Esta variable se usa en Hot Spots. Desvinculala antes de eliminarla.';window.alert(status.textContent);return;}
    if(!window.confirm('¿Eliminar «'+v.name+'»?'))return;
    delete variablesDraft[id];syncVariables();
  });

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
  const variableFields={};
  for(const [property,title,empty] of [['condition','Condición','Sin condición'],['setVariable','Al completar','Sin cambio']]){
    const row=document.createElement('div');row.className='runtime-variable-action-row';
    const label=document.createElement('label');label.textContent=title;
    const select=document.createElement('select');select.id='runtimeHotspot'+(property==='condition'?'Condition':'SetVariable');label.append(select);
    const valueLabel=document.createElement('label');valueLabel.textContent=property==='condition'?'Valor requerido':'Valor a asignar';
    const value=document.createElement('select');value.append(new Option('Falso','false'),new Option('Verdadero','true'));valueLabel.append(value);
    row.append(label,valueLabel);hotspotActionsPanel.append(row);variableFields[property]={select,value,valueLabel,empty};
    const update=()=>{const id=select.value;updateSelectedHotspot(property,id?{variableId:id,value:value.value==='true'}:undefined);setHidden(valueLabel,!id);};
    select.addEventListener('change',update);value.addEventListener('change',update);
  }
  function syncVariableFields(zone){
    for(const [property,field] of Object.entries(variableFields)){
      field.select.replaceChildren(new Option(field.empty,''));
      for(const v of Object.values(context?.game?.variables||{}))field.select.append(new Option(v.name,v.id));
      const config=zone?.[property];field.select.value=context?.game?.variables?.[config?.variableId]?config.variableId:'';
      field.value.value=String(config?.value===true);setHidden(field.valueLabel,!field.select.value);
    }
  }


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
    return game&&bg?{game,room,roomNode,gameId,bg,walkAreas,character,placement,actionZones}:null;
  }
  function updateAvailability(){const ok=Boolean(activeContext());playButton.disabled=!ok;playButton.title=ok?'Play this scene':'Add a background and at least one walk area to enable Play';}
  function sizeStage(width,height){const viewportWidth=Math.max(1,stageWrap.clientWidth||window.visualViewport?.width||window.innerWidth),viewportHeight=Math.max(1,stageWrap.clientHeight||window.visualViewport?.height||window.innerHeight);stageContentWidth=width;stageContentHeight=height;stageScale=Math.max(viewportWidth/width,viewportHeight/height);stage.style.aspectRatio=`${width} / ${height}`;stage.style.width=`${Math.ceil(width*stageScale)}px`;stage.style.height=`${Math.ceil(height*stageScale)}px`;stage.style.setProperty('--game-width',width);stage.style.setProperty('--game-height',height);worldLayer.style.width=stage.style.width;worldLayer.style.height=stage.style.height;}
  function centerStageOnActor(){if(manualPanActive||!context||!stageWrap.clientWidth||!stageWrap.clientHeight)return;const maxLeft=Math.max(0,stageWrap.scrollWidth-stageWrap.clientWidth),maxTop=Math.max(0,stageWrap.scrollHeight-stageWrap.clientHeight),actorCenterY=position.y*stageScale*(stageContentHeight/(Number(context.game.settings.height)||1080))-(Number(context.game.settings.height)||1080)*stageScale*.08*depthScaleAt(position.y);stageWrap.scrollLeft=Math.max(0,Math.min(maxLeft,position.x*stageScale*(stageContentWidth/(Number(context.game.settings.width)||1920))-stageWrap.clientWidth/2));stageWrap.scrollTop=Math.max(0,Math.min(maxTop,actorCenterY-stageWrap.clientHeight/2));}
  function resizeRuntime(){if(!context||overlay.hidden)return;const {width,height}=context.game.settings;sizeStage(Number(width)||1920,Number(height)||1080);renderAreas();renderActionZones();renderActor();}
  function backgroundScale(bg,w,h){const iw=Math.max(1,Number(bg?.width)||w),ih=Math.max(1,Number(bg?.height)||h);return Math.max(w/iw,h/ih);}
  function backgroundLayout(bg,w,h){const iw=Math.max(1,Number(bg?.width)||w),ih=Math.max(1,Number(bg?.height)||h),scale=backgroundScale(bg,w,h),imageWidth=iw*scale,imageHeight=ih*scale;return{left:(w-imageWidth)/2,top:(h-imageHeight)/2,width:imageWidth,height:imageHeight};}
  function applyBackgroundLayout(bg,w,h){const layout=backgroundLayout(bg,w,h);bgImage.style.left=(layout.left/w*100)+'%';bgImage.style.top=(layout.top/h*100)+'%';bgImage.style.width=(layout.width/w*100)+'%';bgImage.style.height=(layout.height/h*100)+'%';}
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
  function perspectiveBounds(){
    const height=Number(context?.game?.settings?.height)||1080,ys=(context?.walkAreas||[]).flatMap(area=>(area.points||[]).map(point=>Number(point.y))).filter(Number.isFinite);
    if(!ys.length)return{top:0,bottom:height};const top=Math.max(0,Math.min(height,Math.min(...ys))),bottom=Math.max(0,Math.min(height,Math.max(...ys)));
    return bottom>top?{top,bottom}:{top:0,bottom:height};
  }
  function perspectiveState(){
    const cfg=context?.room?.depthScaling||{},bounds=perspectiveBounds(),height=Number(context?.game?.settings?.height)||1080;
    const rawFar=Number(cfg.farScale),rawNear=Number(cfg.nearScale),farScale=Math.max(.1,Math.min(3,Number.isFinite(rawFar)&&rawFar>0?rawFar:.55)),nearScale=Math.max(.1,Math.min(3,Number.isFinite(rawNear)&&rawNear>0?rawNear:1.2));
    const configuredFar=cfg.farY!==undefined&&cfg.farY!==null&&Number.isFinite(Number(cfg.farY)),configuredNear=cfg.nearY!==undefined&&cfg.nearY!==null&&Number.isFinite(Number(cfg.nearY));
    const farY=configuredFar?Math.max(0,Math.min(height,Number(cfg.farY))):bounds.top,nearY=configuredNear?Math.max(0,Math.min(height,Number(cfg.nearY))):bounds.bottom;
    const capturedPoints=Array.isArray(cfg.points)?cfg.points.filter(point=>point&&Number.isFinite(Number(point.y))&&Number.isFinite(Number(point.scale))&&Number(point.scale)>0).slice(-2).map(point=>({y:Math.max(0,Math.min(height,Number(point.y))),scale:Math.max(.1,Math.min(3,Number(point.scale)))})):[];
    const points=capturedPoints.length?capturedPoints:[{y:farY,scale:farScale},{y:nearY,scale:nearScale}];
    const ordered=[...points].sort((a,b)=>a.y-b.y),validY=ordered.length<2||Math.abs(ordered[ordered.length-1].y-ordered[0].y)>=1;
    return{cfg,bounds,height,farY,nearY,farScale,nearScale,points,capturedPoints,enabled:cfg.enabled!==false,configuredFar,configuredNear,validY,validScale:true};
  }
  function perspectiveValueAt(y){
    const state=perspectiveState();if(!state.enabled)return{value:1,raw:1,clamped:false};
    if(!Number.isFinite(Number(y)))return{value:1,raw:1,clamped:false};
    const points=[...state.points].sort((a,b)=>a.y-b.y);
    if(points.length===1)return{value:points[0].scale,raw:points[0].scale,clamped:false};
    if(points.length<2)return{value:1,raw:1,clamped:false};
    const first=points[0],last=points[points.length-1];if(Math.abs(last.y-first.y)<1)return{value:last.scale,raw:last.scale,clamped:false};
    const t=(Number(y)-first.y)/(last.y-first.y),raw=first.scale+(last.scale-first.scale)*t;
    if(!Number.isFinite(raw))return{value:first.scale,raw:first.scale,clamped:false};
    const value=Math.max(.1,Math.min(3,raw));return{value,raw,clamped:value!==raw};
  }
  function depthFactorAt(y){return perspectiveValueAt(y).value;}
  function depthScaleAt(y){const base=Number(context?.placement?.scale);return(Number.isFinite(base)&&base>0?base:1)*depthFactorAt(y)*(editMode==='character'?previewScaleFactor:1);}
  function updatePerspectiveControls(){
    if(!context)return;const state=perspectiveState(),height=Number(context.game.settings.height)||1080,width=Number(context.game.settings.width)||1920;
    characterPerspectivePointsStatus.textContent='Puntos: '+state.capturedPoints.length+'/2';
    perspectiveGuides.setAttribute('viewBox','0 0 '+width+' '+height);
    perspectiveGuides.hidden=editMode!=='character'||activeCharacterSubmenu!=='perspective';
    if(perspectiveGuides.hidden){perspectiveGuides.innerHTML='';return;}
    const labelX=Math.max(8,Math.min(width-160,position.x+16));
    perspectiveGuides.innerHTML=state.capturedPoints.map((point,index)=>'<line class="runtime-perspective-guide-line runtime-perspective-guide-line--sample" x1="0" x2="'+width+'" y1="'+point.y+'" y2="'+point.y+'"></line><text class="runtime-perspective-guide-label" x="'+labelX+'" y="'+Math.max(12,Math.min(height-8,point.y-8))+'">Punto '+(index+1)+' · '+Math.round(point.scale*100)+'%</text>').join('');
  }
  function ensurePerspectiveConfig(){if(!context)return null;context.room.depthScaling??={enabled:true,farScale:.55,nearScale:1.2};const cfg=context.room.depthScaling;const far=Number(cfg.farScale),near=Number(cfg.nearScale);cfg.farScale=Math.max(.1,Math.min(3,Number.isFinite(far)&&far>0?far:.55));cfg.nearScale=Math.max(.1,Math.min(3,Number.isFinite(near)&&near>0?near:1.2));return cfg;}
  function capturePerspectiveSample(){
    if(!context)return;const cfg=ensurePerspectiveConfig(),height=Number(context.game.settings.height)||1080,y=Math.max(0,Math.min(height,position.y)),scale=Math.max(.1,Math.min(3,perspectiveValueAt(y).value*previewScaleFactor)),points=(Array.isArray(cfg.points)?cfg.points:[]).filter(point=>point&&Number.isFinite(Number(point.y))&&Number.isFinite(Number(point.scale))).slice(-2).map(point=>({y:Number(point.y),scale:Number(point.scale)}));
    const sameY=points.findIndex(point=>Math.abs(point.y-y)<1);if(sameY>=0)points[sameY]={y,scale};else{if(points.length>=2)points.shift();points.push({y,scale});}
    cfg.points=points;cfg.enabled=true;previewScaleFactor=1;perspectiveChanged=true;updatePerspectiveControls();renderActor();status.textContent='Punto de perspectiva '+points.length+' de 2 guardado en Y '+Math.round(y)+'.';
  }
  function resetPerspectiveCalibration(){
    if(!context)return;const cfg=ensurePerspectiveConfig(),bounds=perspectiveBounds();cfg.points=[];cfg.enabled=true;cfg.farY=bounds.top;cfg.nearY=bounds.bottom;cfg.farScale=.55;cfg.nearScale=1.2;previewScaleFactor=1;perspectiveChanged=true;updatePerspectiveControls();renderActor();status.textContent='Perspectiva restablecida al tamaño estándar.';
  }
  function cancelPersonajeEdit(){
    if(!characterEditSnapshot){setEditMode(null);return;}closeCharacterNaming();const snapshot=characterEditSnapshot,game=getResources().games?.[context?.gameId];if(game){game.characters=snapshot.characters;const gameNode=findNode(getTree(),context.gameId)?.node,section=gameNode?.children?.find(node=>node.kind==='game-section'&&node.sectionKey==='characters');if(section)section.children=snapshot.characterNodes;for(const[id,placements]of Object.entries(snapshot.roomPlacements)){if(game.rooms?.[id])game.rooms[id].characterPlacements=placements;}}
    if(context&&context.roomNode.id===snapshot.roomId){if(snapshot.depthScaling===null)delete context.room.depthScaling;else context.room.depthScaling=JSON.parse(JSON.stringify(snapshot.depthScaling));}
    const restored=activeContext(snapshot.roomId);if(restored)context=restored;characterEditSnapshot=null;perspectiveChanged=false;previewScaleFactor=1;position={...snapshot.position};target=null;route=[];pendingActionZoneId=null;manualPanActive=snapshot.manualPanActive;
    if(raf){cancelAnimationFrame(raf);raf=0;}stage.classList.remove('character-dragging');renderActor();setEditMode(null);status.textContent='Cambios de Personaje descartados.';
  }
  function savePersonajeEdit(){
    if(selectedRuntimeCharacterId&&!context?.character){characterStatus.textContent='Inicializá el recurso o elegí otro personaje antes de guardar.';return;}
    if(!context||!characterEditSnapshot)return;if(pendingCharacterNameMode){saveRuntimeCharacterName();if(pendingCharacterNameMode)return;}const state=perspectiveState();
    if(perspectiveChanged&&!state.validY){characterStatus.textContent='Los dos puntos de perspectiva deben estar en alturas distintas.';return;}
    const snapshot=characterEditSnapshot;
    if(context.character){context.room.characterPlacements??=[];let placement=context.room.characterPlacements.find(item=>item.id===context.placement?.id);if(!placement){placement={id:'placement-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),x:position.x,y:position.y,scale:1,layer:1,visible:true};context.room.characterPlacements.push(placement);}placement.characterId=context.character.id;placement.x=position.x;placement.y=position.y;context.placement=placement;}
    if(!persistScenes()){characterStatus.textContent='No se pudieron guardar los cambios del Personaje.';return;}
    characterEditSnapshot=null;perspectiveChanged=false;position={...snapshot.position};target=null;route=[];pendingActionZoneId=null;manualPanActive=snapshot.manualPanActive;
    stage.classList.remove('character-dragging');if(raf){cancelAnimationFrame(raf);raf=0;}renderActor();setEditMode(null);status.textContent='Cambios de Personaje guardados.';
  }
  
  function setActorAnimation(name){const value=context?.character?.animations?.[name],src=projectAssetUrl(typeof value==='string'?value:value?.dataUrl||value?.url||cachedAssetUrl(value?.assetKey)||'',location.origin);if(!src&&value?.assetKey&&!value.assetKey.startsWith('sha256:')&&!localAnimationLoads.has(value.assetKey)){const key=value.assetKey;localAnimationLoads.add(key);loadAssetUrl(key).then(()=>{if(context)renderActor();}).catch(()=>{status.textContent='No se encontró la animación local.';}).finally(()=>localAnimationLoads.delete(key));}if(src){if(actor.dataset.animation===name&&actor.dataset.animationSrc===src){actorAnimationRequest++;actorAnimationPending='';}else if(actorAnimationPending!==name||actor.dataset.animationPendingSrc!==src){const request=++actorAnimationRequest;actorAnimationPending=name;actor.dataset.animationPendingSrc=src;const image=document.createElement('img');image.alt='';image.draggable=false;image.style.width='100%';image.style.height='100%';image.style.objectFit='contain';image.onload=()=>{if(request!==actorAnimationRequest||actorAnimationPending!==name||actor.dataset.animationPendingSrc!==src)return;actor.replaceChildren(image);actor.dataset.animation=name;actor.dataset.animationSrc=src;delete actor.dataset.animationPendingSrc;actorAnimationPending='';};image.onerror=()=>{if(request!==actorAnimationRequest||actorAnimationPending!==name||actor.dataset.animationPendingSrc!==src)return;delete actor.dataset.animationPendingSrc;actorAnimationPending='';};image.src=src;if(image.complete&&image.naturalWidth>0)image.onload();}}else{actorAnimationRequest++;actorAnimationPending='';delete actor.dataset.animationPendingSrc;if(actor.dataset.animation!=='fallback'){actor.innerHTML=characterSvg;actor.dataset.animation='fallback';delete actor.dataset.animationSrc;}}actor.classList.toggle('walking',name==='walk');actor.classList.toggle('step',frame%2===1);const flip=(context?.character?.mirrorHorizontal?-1:1)*facing;actor.style.transform='translate(-50%,-100%) scale('+depthScaleAt(position.y)+') scaleX('+flip+')';}
  function renderActor(){const {width,height}=context.game.settings;actor.style.left=(position.x/width*100)+'%';actor.style.top=(position.y/height*100)+'%';actor.style.width=(6.2*width/stageContentWidth)+'%';actor.style.height=(16*height/stageContentHeight)+'%';setActorAnimation(target?'walk':performance.now()<talkUntil?'talk':'stand');updateCharacterScaleBox();centerStageOnActor();updatePerspectiveControls();}

  function cloneWalkAreas(areas){return(areas||[]).map(area=>({...area,points:(area.points||[]).map(point=>({...point}))}));}
  function cloneActionZones(zones){return(zones||[]).map(zone=>({...zone,condition:zone.condition?{...zone.condition}:undefined,setVariable:zone.setVariable?{...zone.setVariable}:undefined,points:(zone.points||[]).map(point=>({...point}))}));}
  function updateWalkEditControls(active){areasToggle.setAttribute('aria-pressed',String(active));areasToggle.textContent=active?'Editando Área Caminable':'Área Caminable';areasToggle.disabled=active;setHidden(walkEditActions,!active);}
  function beginWalkAreaEdit(){if(!context||walkEditSnapshot||hotspotEditSnapshot)return;walkEditSnapshot=cloneWalkAreas(context.room.walkAreas||[]);walkWindow.heading.textContent='Área Caminable · '+(context.roomNode.label||context.room.name||context.roomNode.id);target=null;pendingActionZoneId=null;if(raf){cancelAnimationFrame(raf);raf=0;}renderActor();showAreas=true;stage.classList.add('floor-editing');setEditMode('floor');syncWalkAreas();renderAreas();updateWalkEditControls(true);status.textContent='Modo Live: arrastrá nodos, tocá un nodo para borrarlo o un borde para agregarlo.';}
  function saveWalkAreaEdit(){if(!context||!walkEditSnapshot)return;if(!context.room.walkAreas?.length||context.room.walkAreas.some(area=>!validPolygon(area.points))){status.textContent='Cada área necesita un polígono válido.';return;}const walkAreas=cloneWalkAreas(context.room.walkAreas||[]);onWalkAreasChange({gameId:context.gameId,roomId:context.roomNode.id,walkAreas});onCommit({gameId:context?.gameId});walkEditSnapshot=null;showAreas=false;stage.classList.remove('floor-editing');setEditMode(null);renderAreas();updateWalkEditControls(false);status.textContent='Área aplicada localmente. Consultá el estado del guardado remoto.';}
  function cancelWalkAreaEdit(showStatus=true){if(!context||!walkEditSnapshot)return;context.room.walkAreas=cloneWalkAreas(walkEditSnapshot);context.walkAreas=context.room.walkAreas.filter(area=>Array.isArray(area.points)&&area.points.length>=3);walkEditSnapshot=null;showAreas=false;stage.classList.remove('floor-editing');setEditMode(null);renderAreas();updateWalkEditControls(false);if(showStatus)status.textContent='Cambios descartados.';}
  function renderAreas(){const {width,height}=context.game.settings,sx=(worldLayer.clientWidth||stageScale*stageContentWidth)/width,sy=(worldLayer.clientHeight||stageScale*stageContentHeight)/height,rx=14/Math.max(.1,sx),ry=14/Math.max(.1,sy);walkLayer.setAttribute('viewBox',`0 0 ${width} ${height}`);walkLayer.setAttribute('preserveAspectRatio','none');walkLayer.innerHTML=context.walkAreas.map(area=>`<polygon data-walk-area-id="${area.id}" points="${area.points.map(point=>`${point.x},${point.y}`).join(' ')}"></polygon>`+area.points.map((point,index)=>`<ellipse class="runtime-walk-node" data-walk-area-id="${area.id}" data-node-index="${index}" cx="${point.x}" cy="${point.y}" rx="${rx}" ry="${ry}"></ellipse>`).join('')).join('');walkLayer.classList.toggle('show',showAreas);}
  function renderActionZones(){const {width,height}=context.game.settings,sx=(worldLayer.clientWidth||stageScale*stageContentWidth)/width,sy=(worldLayer.clientHeight||stageScale*stageContentHeight)/height,rx=14/Math.max(.1,sx),ry=14/Math.max(.1,sy);actionLayer.setAttribute('viewBox','0 0 '+width+' '+height);actionLayer.setAttribute('preserveAspectRatio','none');actionLayer.innerHTML=context.actionZones.map(zone=>'<polygon'+(hotspotEditSnapshot&&zone.id===selectedHotspotId?' class="selected"':'')+' data-action-zone-id="'+zone.id+'" points="'+zone.points.map(point=>point.x+','+point.y).join(' ')+'"></polygon>'+(hotspotEditSnapshot?zone.points.map((point,index)=>'<ellipse class="runtime-hotspot-node" data-action-zone-id="'+zone.id+'" data-node-index="'+index+'" cx="'+point.x+'" cy="'+point.y+'" rx="'+rx+'" ry="'+ry+'"></ellipse>').join(''):'')).join('');actionLayer.classList.toggle('show',showActionZones);updateHotspotSelectionControls();}
  function animate(now){if(!target){raf=0;return;}const dt=Math.min(.05,(now-lastFrame)/1000||0);lastFrame=now;const previous={...position};const dx=target.x-position.x,dy=target.y-position.y,d=Math.hypot(dx,dy),step=260*depthFactorAt(position.y)*dt;if(d<=step){position={...target};const entered=enteredHotspot(previous,position);if(entered){target=null;route=[];pendingActionZoneId=null;frame++;renderActor();raf=0;activateAction(entered);return;}if(route.length){target=route.shift();facing=target.x<position.x?-1:1;frame++;renderActor();raf=requestAnimationFrame(animate);return;}target=null;frame++;renderActor();const zone=pendingActionZoneId&&context.actionZones.find(item=>item.id===pendingActionZoneId);pendingActionZoneId=null;status.textContent=zone?'Llegaste a '+zone.name+'.':'Guybrush llegó.';raf=0;savePlayState();if(zone)activateAction(zone);return;}position.x+=dx/d*step;position.y+=dy/d*step;frame++;renderActor();const entered=enteredHotspot(previous,position);if(entered){target=null;route=[];pendingActionZoneId=null;renderActor();raf=0;activateAction(entered);return;}raf=requestAnimationFrame(animate);}
  async function loadRoom(next,message,arrivalHotspotId=null,restoredPosition=null,restoredFacing=null){stopDialogue();if(!next){status.textContent='La Escena de destino no tiene fondo.';return false;}const requestId=++roomLoadToken,w=Number(next.game.settings.width)||1920,h=Number(next.game.settings.height)||1080,blob=await assets.get(next.bg.assetKey,next.bg.sourceUrl,next.bg.sourceEncoding,next.bg.type);if(requestId!==roomLoadToken)return false;if(!blob){status.textContent='No pude cargar el fondo de esta habitación.';return false;}const nextUrl=URL.createObjectURL(blob),preload=new Image();preload.src=nextUrl;try{await preload.decode();}catch{URL.revokeObjectURL(nextUrl);if(requestId===roomLoadToken)status.textContent='No pude decodificar el fondo de esta habitación.';return false;}if(requestId!==roomLoadToken){URL.revokeObjectURL(nextUrl);return false;}const previousUrl=blobUrl;context=next;manualPanActive=false;stage.style.transform='none';stage.style.transformOrigin='center center';sizeStage(w,h);applyBackgroundLayout(context.bg,w,h);bgImage.src=nextUrl;blobUrl=nextUrl;position=(Number.isFinite(restoredPosition?.x)&&Number.isFinite(restoredPosition?.y)&&traversable(restoredPosition)?{x:restoredPosition.x,y:restoredPosition.y}:null)||(arrivalHotspotId&&context.actionZones.find(zone=>zone.id===arrivalHotspotId)?findWalkPointBesideHotspot(context.actionZones.find(zone=>zone.id===arrivalHotspotId)):null)||findSpawn(w,h,context.walkAreas);target=null;route=[];pendingActionZoneId=null;facing=restoredFacing===-1?-1:1;talkUntil=0;renderAreas();renderActionZones();renderActor();if(previousUrl)URL.revokeObjectURL(previousUrl);status.textContent=message||'Hacé clic en el piso para caminar o en una zona para interactuar.';return true;}
  function setMenuOpen(open){setHidden(menuPanel,!open);menuButton.setAttribute('aria-expanded',String(open));}
  function setEditMode(mode){if(mode&&!editingEnabled)return;if(mode!=='character')activeCharacterSubmenu=null;const previousMode=editMode;editMode=mode;hotspotActionsOpen=false;setHidden(hotspotActionsPanel,true);overlay.classList.remove('live-hotspot-actions');if(mode!=='hotspots'){pendingHotspotPlacement=false;pendingHotspotName=null;selectedHotspotId=null;}overlay.classList.toggle('live-floor-editing',mode==='floor');overlay.classList.toggle('live-hotspot-editing',mode==='hotspots');overlay.classList.toggle('live-character-editing',mode==='character');overlay.classList.toggle('live-inventory-editing',mode==='inventory');overlay.classList.toggle('live-scene-editing',mode==='scene');setHidden(characterPanel,mode!=='character');setHidden(characterWindow.win,mode!=='character'||Boolean(activeCharacterSubmenu));setHidden(characterAnimationsWindow.win,mode!=='character'||activeCharacterSubmenu!=='animations');setHidden(characterPerspectiveWindow.win,mode!=='character'||activeCharacterSubmenu!=='perspective');setHidden(inventoryPanel,mode!=='inventory');setHidden(inventoryWindow.win,mode!=='inventory');setHidden(variablesWindow.win,mode!=='variables');setHidden(scenePanel,mode!=='scene');setHidden(sceneWindow.win,mode!=='scene');setHidden(walkWindow.win,mode!=='floor');setHidden(hotspotWindow.win,mode!=='hotspots');setHidden(toolbar,!liveModeEnabled||Boolean(mode)||overlay.classList.contains('live-dialogues-open'));editModeLabel.textContent=mode==='floor'?'Área Caminable':mode==='hotspots'?'Edición de Hot Spots':mode==='character'?'Edición de Personaje':mode==='variables'?'Edición de Variables':mode==='inventory'?'Edición de Inventario':mode==='scene'?'Edición de Escenas':'';setHidden(editModeLabel,!mode);if(mode)setMenuOpen(false);updateHotspotSelectionControls();if(previousMode!==mode)requestAnimationFrame(()=>{if(context&&!overlay.hidden){resizeRuntime();centerStageOnActor();}});}
  function characterTreeSection(){const gameNode=findNode(getTree(),context?.gameId)?.node;return gameNode?.children?.find(node=>node.kind==='game-section'&&node.sectionKey==='characters')||null;}
  function characterNodes(){const section=characterTreeSection(),nodes=[];if(section)walk([section],node=>{if(node.kind==='item'&&node.itemType==='character'&&node.gameId===context?.gameId)nodes.push(node);});return nodes;}
  let selectedRuntimeCharacterId='';
  const initializeCharacterButton=characterWindow.makeButton('+','Inicializar recurso del personaje seleccionado','');
  initializeCharacterButton.textContent='Inicializar recurso';
  characterWindow.body.append(initializeCharacterButton);
  initializeCharacterButton.addEventListener('click',()=>{
    if(!context||!characterEditSnapshot||!selectedRuntimeCharacterId)return;
    const node=characterNodes().find(item=>item.id===selectedRuntimeCharacterId);
    if(!node||context.game.characters?.[node.id])return;
    if(!confirm('Crear un recurso vacío para «'+node.label+'»?'))return;
    const resource=ensureResource(getResources(),node);
    resource.name=node.label;context.character=resource;
    syncCharacterControls();renderActor();characterStatus.textContent='Recurso inicializado en el borrador.';
  });
  function syncCharacterControls(){if(!context)return;const currentId=selectedRuntimeCharacterId||String(context.character?.id||''),hasResource=Boolean(context.game.characters?.[currentId]);characterSelect.replaceChildren(new Option('Seleccionar Personaje',''));for(const node of characterNodes())characterSelect.append(new Option(node.label,node.id));characterSelect.value=currentId;characterDeleteButton.disabled=!currentId;characterRenameButton.disabled=!currentId;characterAnimationsOpenButton.disabled=!hasResource;characterPerspectiveOpenButton.disabled=!hasResource;setHidden(initializeCharacterButton,!currentId||hasResource);for(const state of ['stand','walk','talk']){const animation=context.character?.animations?.[state],name=animation&&typeof animation==='object'?animation.name:'';characterAnimationButtons[state].disabled=!hasResource;characterAnimationStatus[state].textContent=name|| (animation?'Animación cargada':'Sin GIF');}characterStatus.textContent=currentId?(hasResource?'Personaje seleccionado.':'Este nodo no tiene recurso. Podés inicializarlo explícitamente.'):'No hay personajes en este juego.';}
  function makeCharacterNode(id,name){return{id,kind:'item',label:name,rootId:'games',gameId:context.gameId,sectionKey:'characters',itemType:'character'};}
  function selectRuntimeCharacter(id){if(!context)return;selectedRuntimeCharacterId=id||'';context.character=context.game.characters?.[id]||null;delete actor.dataset.animation;syncCharacterControls();renderActor();}
  function beginPersonajeEdit(){if(!context)return;selectedRuntimeCharacterId=context.character?.id||'';const game=context.game,section=characterTreeSection();characterEditSnapshot={roomId:context.roomNode.id,depthScaling:JSON.parse(JSON.stringify(context.room.depthScaling??null)),position:{...position},manualPanActive,characters:JSON.parse(JSON.stringify(game.characters||{})),characterNodes:JSON.parse(JSON.stringify(section?.children||[])),roomPlacements:Object.fromEntries(Object.entries(game.rooms||{}).map(([id,room])=>[id,JSON.parse(JSON.stringify(room.characterPlacements||[]))])),selectedCharacterId:context.character?.id||''};perspectiveChanged=false;previewScaleFactor=1;setEditMode('character');syncCharacterControls();updatePerspectiveControls();status.textContent='Seleccioná un personaje o agregá uno nuevo. Ajustá la perspectiva con el recuadro sobre el personaje.';requestAnimationFrame(()=>characterCloseButton.focus());}
  function beginCharacterNaming(mode){pendingCharacterNameMode=mode;characterNameLabel.textContent=mode==='new'?'Nombre del nuevo personaje':'Nuevo nombre';const node=characterNodes().find(item=>item.id===characterSelect.value);characterNameInput.value=mode==='rename'?(node?.label||''):'';characterNameInput.placeholder=mode==='new'?'Nuevo personaje':'Nombre del personaje';setHidden(characterNameForm,false);characterNameInput.focus();}
  function closeCharacterNaming(){pendingCharacterNameMode=null;setHidden(characterNameForm,true);}
  function saveRuntimeCharacterName(){if(!context||!pendingCharacterNameMode)return;const mode=pendingCharacterNameMode,clean=characterNameInput.value.trim();if(!clean){characterStatus.textContent='Ingresá un nombre para el personaje.';characterNameInput.focus();return;}const selectedId=characterSelect.value;if(characterNodes().some(node=>(mode==='new'||node.id!==selectedId)&&node.label.toLocaleLowerCase()===clean.toLocaleLowerCase())){characterStatus.textContent='Ya existe un personaje con ese nombre.';characterNameInput.focus();return;}if(mode==='new'){const section=characterTreeSection();if(!section){characterStatus.textContent='No se encontró la lista de personajes del juego.';return;}const id='character-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),node=makeCharacterNode(id,clean);section.children??=[];section.children.push(node);section.open=true;context.game.characters[id]={id,type:'character',name:clean,animations:{stand:null,walk:null,talk:null},mirrorHorizontal:false};closeCharacterNaming();selectRuntimeCharacter(id);characterStatus.textContent=clean+' agregado. Elegí sus animaciones y confirmá con ✓.';return;}const node=characterNodes().find(item=>item.id===selectedId);if(!node)return;node.label=clean;if(context.game.characters[selectedId])context.game.characters[selectedId].name=clean;closeCharacterNaming();syncCharacterControls();characterStatus.textContent='Nombre actualizado. Confirmá con ✓ para guardar.';}
  function deleteRuntimeCharacter(){if(!context)return;const id=characterSelect.value,node=characterNodes().find(item=>item.id===id);if(!node)return;if(!window.confirm('¿Eliminar el personaje «'+node.label+'» y sus ubicaciones en las escenas?'))return;const section=characterTreeSection();if(section){const removeCharacter=nodes=>{for(let i=nodes.length-1;i>=0;i--){if(nodes[i].id===id&&nodes[i].itemType==='character')nodes.splice(i,1);else if(Array.isArray(nodes[i].children))removeCharacter(nodes[i].children);}};removeCharacter(section.children||[]);}delete context.game.characters[id];for(const room of Object.values(context.game.rooms||{}))room.characterPlacements=(room.characterPlacements||[]).filter(placement=>placement.characterId!==id);walk(getTree(),parent=>{if(Array.isArray(parent.children))parent.children=parent.children.filter(child=>!(child.kind==='reference'&&child.resourceId===id));});const next=characterNodes()[0];selectRuntimeCharacter(next?.id||'');characterStatus.textContent='Personaje eliminado del borrador. Confirmá con ✓ para guardar.';}
  async function loadCharacterAnimation(state,file){
    if(!context||!file)return;
    if(!(file.type==='image/gif'||/\.gif$/i.test(file.name))){characterStatus.textContent='Elegí un archivo GIF para esta animación.';return;}
    if(file.size>MAX_D1_ASSET_BYTES){characterStatus.textContent='El GIF supera 1.900.000 bytes. Reducilo antes de guardar.';return;}
    const character=context.character,characterId=character?.id,gameId=context.gameId;if(!character)return;
    const key='character-animation/'+crypto.randomUUID();
    try{
      await assets.put(key,new Blob([file],{type:'image/gif'}));
      if(!characterEditSnapshot||context?.gameId!==gameId||context.game.characters?.[characterId]!==character)return;
      character.animations??={};character.animations[state]={name:file.name,type:'image/gif',assetKey:key};
      syncCharacterControls();if(context.character===character){delete actor.dataset.animation;renderActor();}
      characterStatus.textContent='GIF actualizado. Confirmá con ✓ para guardar.';
    }catch(error){characterStatus.textContent='No se pudo guardar el GIF localmente: '+error.message;}
  }

  function sceneTreeSection(){const gameNode=findNode(getTree(),context?.gameId)?.node;return gameNode?.children?.find(node=>node.kind==='game-section'&&node.sectionKey==='rooms')||null;}
  function sceneNodes(){return(sceneTreeSection()?.children||[]).filter(node=>node.kind==='item'&&node.itemType==='room');}
  function persistScenes(){if(!context)return false;try{const accepted=onSceneChange({gameId:context.gameId,tree:getTree(),rooms:context.game.rooms||{},deletedRoomIds:[...deletedSceneIds]})!==false;if(accepted)onCommit({gameId:context?.gameId});return accepted;}catch{return false;}}
  function syncSceneControls(usePlaceholder=false){if(!context)return;const nodes=sceneNodes(),currentId=context.roomNode.id;sceneSelect.replaceChildren(new Option('Seleccionar Escena',''));for(const node of nodes){const room=context.game.rooms?.[node.id],hasBackground=Boolean(room?.backgrounds?.length);sceneSelect.append(new Option(node.label+(hasBackground?'':' · Sin fondo'),node.id));}sceneSelect.value=usePlaceholder?'':currentId;sceneDeleteButton.disabled=nodes.length<=1||!sceneSelect.value;sceneRenameButton.disabled=!sceneSelect.value;sceneStatus.textContent=context.bg?.name?'Fondo: '+context.bg.name:'Sin fondo';}
  function beginSceneEdit(){if(!context)return;if(!sceneEditSnapshot)sceneEditSnapshot={gameId:context.gameId,roomId:context.roomNode.id,rooms:JSON.parse(JSON.stringify(context.game.rooms||{})),roomNodes:JSON.parse(JSON.stringify(sceneTreeSection()?.children||[])),deletedSceneIds:[...deletedSceneIds]};setEditMode('scene');syncSceneControls(true);status.textContent='Elegí una escena o agregá otra desde Live Edit.';}
  async function cancelSceneEdit(reload=true){if(!sceneEditSnapshot){setEditMode(null);return;}const snapshot=sceneEditSnapshot,activeRoomId=context?.roomNode.id||snapshot.roomId;sceneEditSnapshot=null;const game=getResources().games?.[snapshot.gameId];if(game)game.rooms=snapshot.rooms;const section=sceneTreeSection();if(section)section.children=snapshot.roomNodes;deletedSceneIds=new Set(snapshot.deletedSceneIds);pendingSceneName=null;setHidden(sceneNewForm,true);setHidden(sceneRenameForm,true);setEditMode(null);const restored=activeContext(activeRoomId)||activeContext(snapshot.roomId);if(reload&&restored)await loadRoom(restored,'Cambios de Escena descartados.');else if(restored)context=restored;status.textContent='Cambios de Escena descartados.';syncSceneControls();}
  async function selectScene(id){setHidden(sceneNewForm,true);setHidden(sceneRenameForm,true);if(!id)return;if(id===context?.roomNode.id){syncSceneControls(false);return;}const next=activeContext(id);if(!next){sceneStatus.textContent='Esta escena no tiene fondo.';return;}sceneStatus.textContent='Cargando escena…';const ready=await loadRoom(next,'Escena '+(findNode(getTree(),id)?.node?.label||'')+' seleccionada.');syncSceneControls();if(!ready)sceneStatus.textContent='No se pudo cargar la escena.';}
  function makeRoomNode(id,name){return{id,kind:'item',label:name,rootId:'games',gameId:context.gameId,sectionKey:'rooms',itemType:'room',open:false,children:[]};}
  function readSceneImage(file){return new Promise((resolve,reject)=>{const filename=file?.name||'fondo',isPng=file?.type==='image/png'||/\.png$/i.test(filename),isJpeg=file?.type==='image/jpeg'||/\.jpe?g$/i.test(filename);if(!file||(!isPng&&!isJpeg)){reject(new Error('Elegí un archivo JPG o PNG.'));return;}const image=new Image(),url=URL.createObjectURL(file);image.onload=()=>{try{let width=Math.max(1,Math.round(image.naturalWidth)),height=Math.max(1,Math.round(image.naturalHeight)),scale=Math.min(1,1920/width);width=Math.max(1,Math.round(width*scale));height=Math.max(1,Math.round(height*scale));const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');let dataUrl='';for(let attempt=0;attempt<7;attempt++){canvas.width=width;canvas.height=height;ctx.clearRect(0,0,width,height);ctx.drawImage(image,0,0,width,height);dataUrl=canvas.toDataURL(isPng?'image/png':'image/jpeg',isPng?undefined:(attempt===0 ? 0.8 : 0.62));if(dataUrlBlob(dataUrl).size<=MAX_D1_ASSET_BYTES||attempt===6)break;const shrink=isPng ? 0.8 : 0.9;width=Math.max(1,Math.floor(width*shrink));height=Math.max(1,Math.floor(height*shrink));}URL.revokeObjectURL(url);if(dataUrlBlob(dataUrl).size>MAX_D1_ASSET_BYTES){reject(new Error('La imagen supera 1.900.000 bytes. Probá con un archivo más liviano.'));return;}resolve({dataUrl,width,height,name:filename,type:isPng?'image/png':'image/jpeg'});}catch(error){URL.revokeObjectURL(url);reject(error);}};image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('No se pudo leer la imagen.'));};image.src=url;});}
  function createRoomResource(id,name,bg){const placementId='placement-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),characterId=context.placement?.characterId||Object.keys(context.game.characters||{})[0];return{id,type:'room',name,backgrounds:[bg],defaultBackgroundId:bg.id,characterPlacements:characterId?[{id:placementId,characterId,x:(Number(context.game.settings.width)||1920)*.5,y:(Number(context.game.settings.height)||1080)*.83,scale:1,layer:1,visible:true}]:[],walkAreas:[{id:'walk-area-'+id,name:'Área Caminable',points:newWalkArea(Number(context.game.settings.width)||1920,Number(context.game.settings.height)||1080,1).points}],actionZones:[]};}
  async function handleSceneJpeg(file,isNew){if(!file||!sceneEditSnapshot)return;const draft=sceneEditSnapshot;sceneSaveButton.disabled=true;sceneStatus.textContent='Procesando imagen…';try{const image=await readSceneImage(file),id=isNew?'room-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7):context.roomNode.id,name=isNew?(pendingSceneName||'Nueva escena'):context.roomNode.label,bgId='background-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),bg={id:bgId,name:image.name,assetKey:'live-edit/'+id+'/'+bgId+(image.type==='image/png'?'.png':'.jpg'),width:image.width,height:image.height,type:image.type,scaleMode:'auto',scale:1,initialX:0,initialY:0};await assets.put(bg.assetKey,dataUrlBlob(image.dataUrl));if(sceneEditSnapshot!==draft)return;if(isNew){const section=sceneTreeSection();if(!section)throw new Error('No se encontró la lista de escenas.');const node=makeRoomNode(id,name);section.children??=[];section.children.push(node);context.game.rooms[id]=createRoomResource(id,name,bg);pendingSceneName=null;setHidden(sceneNewForm,true);sceneStatus.textContent='Escena agregada. Confirmá con ✓ para guardar.';await loadRoom(activeContext(id),name+' agregada.');syncSceneControls();return;}const oldId=context.room.defaultBackgroundId||context.bg?.id;const backgrounds=context.room.backgrounds||[];const index=backgrounds.findIndex(item=>item.id===oldId);if(index>=0)backgrounds[index]=bg;else backgrounds.push(bg);context.room.backgrounds=backgrounds;context.room.defaultBackgroundId=bgId;context.room.name=name;sceneStatus.textContent='Fondo actualizado. Confirmá con ✓ para guardar.';await loadRoom(activeContext(id),'Fondo actualizado.');syncSceneControls();}catch(error){sceneStatus.textContent=error?.message||'No se pudo guardar la imagen.';}finally{sceneSaveButton.disabled=false;sceneFileInput.value='';if(isNew)pendingSceneName=null;}}
  function renameCurrentScene(value){if(!context)return;const node=findNode(getTree(),context.roomNode.id)?.node;if(!node)return;const name=String(value||'').trim();if(!name){sceneStatus.textContent='Ingresá un nombre para la escena.';return;}node.label=name;context.room.name=name;sceneStatus.textContent='Nombre actualizado. Confirmá con ✓ para guardar.';syncSceneControls();}
  async function deleteCurrentScene(){if(!context)return;const nodes=sceneNodes();if(nodes.length<=1){sceneStatus.textContent='No se puede borrar la última escena.';return;}const id=context.roomNode.id,incoming=[];for(const[roomId,room]of Object.entries(context.game.rooms||{}))for(const zone of room.actionZones||[])if(zone.targetRoomId===id)incoming.push({roomId,zone});const warning=incoming.length?'\n\n'+incoming.length+' Hot Spot(s) llevan a esta escena. Al borrarla, esos destinos se limpiarán.':'';if(!confirm('¿Eliminar la escena “'+context.roomNode.label+'”? El cambio se guardará al confirmar la ventana de Escena.'+warning))return;for(const item of incoming){item.zone.targetRoomId='';item.zone.targetHotspotId='';}const section=sceneTreeSection();if(section)section.children=nodes.filter(node=>node.id!==id);delete context.game.rooms[id];deletedSceneIds.add(id);const nextNode=nodes.find(node=>node.id!==id),next=nextNode&&activeContext(nextNode.id);if(next)await loadRoom(next,'Escena eliminada.');syncSceneControls();sceneStatus.textContent='Escena eliminada del borrador. Confirmá con ✓ para guardar.';}

  function syncInventarioItems(){const inventory=context?.game?.inventory||{},items=Object.values(inventory).filter(item=>item&&typeof item==='object'),current=inventoryItemsSelect.value;inventoryItemsSelect.replaceChildren(new Option('Seleccionar Item',''));for(const item of items){const id=String(item.id||''),label=String(item.name||findNode(getTree(),id)?.node?.label||'Item');inventoryItemsSelect.append(new Option(label,id));}inventoryItemsSelect.value=items.some(item=>String(item.id||'')===current)?current:'';const selected=inventory[inventoryItemsSelect.value];inventoryDeleteButton.disabled=!selected;inventoryRenameButton.disabled=!selected;inventoryVisibleInput.disabled=!selected;inventoryVisibleInput.checked=selected?.visibleInPouch!==false;inventoryLogicalInput.disabled=!selected;inventoryLogicalInput.checked=Boolean(selected?.logical);}
  function beginInventarioEdit(){if(!context)return;setEditMode('inventory');inventoryItemsSelect.value='';syncInventarioItems();status.textContent='Inventario listo: podés agregar o eliminar items.';}
  function addInventarioItem(){if(!context)return;const inventory=context.game.inventory||(context.game.inventory={}),number=Object.keys(inventory).length+1,name=prompt('Nombre del item','Item '+number);if(name===null)return;const cleanName=name.trim();if(!cleanName){status.textContent='Ingresá un nombre para el item.';return;}const id='inventory-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7);inventory[id]={id,type:'inventory',name:cleanName,logical:false,visibleInPouch:true};const gameNode=findNode(getTree(),context.gameId)?.node,section=gameNode?.children?.find(node=>node.kind==='game-section'&&node.sectionKey==='inventory');if(section){section.children??=[];section.children.push({id,kind:'item',label:cleanName,rootId:'games',gameId:context.gameId,sectionKey:'inventory',itemType:'inventory'});section.open=true;}syncInventarioItems();inventoryItemsSelect.value=id;inventoryDeleteButton.disabled=false;inventoryRenameButton.disabled=false;inventoryVisibleInput.disabled=false;inventoryVisibleInput.checked=true;inventoryLogicalInput.disabled=false;inventoryLogicalInput.checked=false;onInventarioChange({gameId:context.gameId,inventory,tree:getTree()});onCommit({gameId:context?.gameId});status.textContent=cleanName+' agregado al Inventario.';}
  function deleteInventarioItem(){if(!context)return;const id=inventoryItemsSelect.value;if(!id)return;const inventory=context.game.inventory||{},item=inventory[id];if(!item)return;delete inventory[id];const found=findNode(getTree(),id);if(found?.parent?.children){found.parent.children=found.parent.children.filter(node=>node.id!==id);}onInventarioChange({gameId:context.gameId,inventory,tree:getTree()});onCommit({gameId:context?.gameId});inventoryItemsSelect.value='';syncInventarioItems();status.textContent=(item.name||'Item')+' eliminado del Inventario.';}
  function renameInventarioItem(){if(!context)return;const id=inventoryItemsSelect.value,item=context.game.inventory?.[id];if(!item)return;const name=window.prompt('Nuevo nombre del Item',item.name||'');if(name===null)return;const clean=name.trim();if(!clean){status.textContent='Ingresá un nombre para el Item.';return;}if(Object.values(context.game.inventory||{}).some(other=>other&&other.id!==id&&String(other.name||'').trim().toLocaleLowerCase()===clean.toLocaleLowerCase())){status.textContent='Ya existe un Item con ese nombre.';return;}item.name=clean;const found=findNode(getTree(),id);if(found?.node)found.node.label=clean;onInventarioChange({gameId:context.gameId,inventory:context.game.inventory,tree:getTree()});onCommit({gameId:context?.gameId});syncInventarioItems();inventoryItemsSelect.value=id;syncInventarioItems();status.textContent=clean+' renombrado.';}
  function setLiveMode(active){liveModeEnabled=editingEnabled&&Boolean(active);liveToggle.checked=liveModeEnabled;liveState.textContent=liveModeEnabled?'Activado':'Desactivado';setHidden(menuButton,liveModeEnabled);menuButton.setAttribute('aria-expanded','false');overlay.classList.toggle('live-active',liveModeEnabled);setHidden(toolbar,!liveModeEnabled);setHidden(hint,!liveModeEnabled);if(liveModeEnabled){status.textContent='Live Edit activo · Elegí una herramienta.';requestAnimationFrame(()=>toolbarCloseButton?.focus());}if(!liveModeEnabled){if(variablesDraft)cancelVariables();if(characterEditSnapshot)cancelPersonajeEdit();if(sceneEditSnapshot)void cancelSceneEdit();closeDialogueManager();overlay.classList.remove('live-inventory-editing');setHidden(inventoryPanel,true);if(walkEditSnapshot)cancelWalkAreaEdit(false);if(hotspotEditSnapshot)cancelHotspotEdit(false);showAreas=false;showActionZones=false;stage.classList.remove('floor-editing','hotspot-editing');updateWalkEditControls(false);updateHotspotControls(false);if(context){renderAreas();renderActionZones();}}}
  function toggleMenu(){setMenuOpen(menuPanel.hidden===true);}
  async function open(){let selected=activeContext();if(!selected){status.textContent='Elegí una habitación con fondo y área caminable.';return;}if(walkEditSnapshot)cancelWalkAreaEdit(false);showAreas=false;showActionZones=false;updateWalkEditControls(false);setLiveMode(false);setMenuOpen(false);setHidden(overlay,false);document.body.classList.add('runtime-open');status.textContent='Preparando habitación…';await new Promise(resolve=>requestAnimationFrame(resolve));runtimeVariablesByGame.delete(selected.gameId);runtimeInventoryByGame.delete(selected.gameId);
    const saved=readPlayState(selected.gameId);
    const savedRoom=saved?.roomId?activeContext(saved.roomId):null;
    if(savedRoom?.gameId===selected.gameId)selected=savedRoom;
    const ready=await loadRoom(selected,undefined,null,savedRoom?.gameId===selected.gameId?saved.position:null,savedRoom?.gameId===selected.gameId?saved.facing:null);
    if(!ready){closeButton.focus();return;}savePlayState();menuButton.focus();}
  function readingDuration(text){const value=String(text||'').trim(),words=value?value.split(/\s+/).length:0,pauses=(value.match(/[,;:—–]/g)||[]).length*180+(value.match(/[.!?…]/g)||[]).length*320;return Math.max(1400,Math.min(12000,words/3*1000+pauses));}
  function showDialogueLine(){if(!dialoguePlayback)return;const line=dialoguePlayback.lines[dialoguePlayback.index],duration=readingDuration(line.text);dialogueSpeaker.textContent=String(line.speaker||context.character?.name||'Guybrush');dialogueText.textContent=String(line.text||'');talkUntil=performance.now()+duration;renderActor();clearTimeout(talkAnimationTimer);clearTimeout(dialogueTimer);dialogueTimer=setTimeout(advanceDialogue,duration);}
  function startDialogue(id,onComplete=null){
    const dialogue=context?.game?.dialogues?.[id];
    const lines=Array.isArray(dialogue?.steps)?dialogue.steps.filter(line=>line&&String(line.text||'').trim()):[];
    if(!dialogue){status.textContent='No se encontró el diálogo asociado a este Hot Spot.';return false;}
    if(!lines.length){status.textContent='Este diálogo todavía no tiene intervenciones.';return false;}
    dialoguePlayback={id,lines,index:0,onComplete};setHidden(dialogueBox,false);showDialogueLine();return true;
  }
  function advanceDialogue(){
    if(!dialoguePlayback)return;clearTimeout(dialogueTimer);
    if(dialoguePlayback.index<dialoguePlayback.lines.length-1){dialoguePlayback.index++;showDialogueLine();return;}
    const complete=dialoguePlayback.onComplete;dialoguePlayback=null;setHidden(dialogueBox,true);
    clearTimeout(talkAnimationTimer);talkUntil=0;renderActor();status.textContent='Diálogo finalizado.';complete?.();
  }
  function stopDialogue(){
    dialoguePlayback=null;if(dialogueBox)setHidden(dialogueBox,true);
    clearTimeout(dialogueTimer);clearTimeout(talkAnimationTimer);clearTimeout(variableActionTimer);variableActionTimer=0;talkUntil=0;
  }
  function runtimeInventoryForCurrentGame(){
    if(!context)return new Set();
    const key=String(context.gameId);
    if(!runtimeInventoryByGame.has(key)){
      const items=context.game.inventory||{},saved=readPlayState(key);
      const initial=Array.isArray(saved?.inventory)
        ?saved.inventory.filter(id=>typeof id==='string'&&Object.hasOwn(items,id))
        :Object.values(items).filter(item=>item&&item.id&&item.visibleInPouch!==false).map(item=>String(item.id));
      runtimeInventoryByGame.set(key,new Set(initial));
    }
    return runtimeInventoryByGame.get(key);
  }
  function hotspotAllowed(zone){return meetsCondition(zone,variableState());}
  async function activateAction(zone){
    if(!zone||!context)return;
    const state=variableState(),gameId=context.gameId;
    if(!meetsCondition(zone,state)){status.textContent='La condición de este Hot Spot no se cumple.';return;}
    stopDialogue();
    const complete=()=>completeVariableAction(zone,state,gameId);
    const action=actionKind(zone);
    target=null;route=[];pendingActionZoneId=null;
    if(action==='none'){complete();return;}
    if(action==='talk'){
      if(zone.dialogueId){startDialogue(zone.dialogueId,complete);return;}
      talkUntil=performance.now()+1400;renderActor();status.textContent='Guybrush habla con '+(zone.name||'el objeto')+'.';
      variableActionTimer=setTimeout(()=>{variableActionTimer=0;complete();},1400);return;
    }
    if(action==='inventory'){
      const itemId=String(zone.inventoryItemId||''),item=context.game.inventory?.[itemId];
      if(!item){status.textContent='Elegí un ítem del Inventario para este Hot Spot.';return;}
      const inventory=runtimeInventoryForCurrentGame(),operation=zone.inventoryOperation==='remove'?'remove':'add',name=String(item.name||'Ítem');
      if(operation==='remove'){
        if(!inventory.delete(itemId)){status.textContent=name+' no estaba en el Inventario.';return;}
        status.textContent='Sacaste '+name+' del Inventario.';
      }else{
        if(inventory.has(itemId)){status.textContent=name+' ya está en el Inventario.';return;}
        inventory.add(itemId);status.textContent='Agregaste '+name+' al Inventario.';
      }
      complete();return;
    }
    if(!zone.targetRoomId){status.textContent='Elegí una Escena de destino para este Hot Spot.';return;}
    const next=activeContext(zone.targetRoomId);
    if(!next){status.textContent='La Escena de destino todavía no tiene fondo y área caminable.';return;}
    if(await loadRoom(next,'Guybrush pasó a '+next.roomNode.label+'.',zone.targetHotspotId||null))complete();
  }
  function enteredHotspot(previous,next){
    return context.actionZones.find(zone=>activationMode(zone)==='enter'&&
      !pointInPolygon(previous,zone.points)&&pointInPolygon(next,zone.points)&&hotspotAllowed(zone));
  }
  function moveToPoint(point,interaction){if(variableActionTimer)stopDialogue();manualPanActive=false;const direct=traversable(point)&&pathIsWalkable(position,point);const nextRoute=direct?[]:nearestReachableRoute(point);if(!direct&&!nextRoute?.length){status.textContent='No encontré un punto alcanzable en el piso.';return;}route=nextRoute||[];pendingActionZoneId=interaction?.id||null;target=route.length?route.shift():{x:point.x,y:point.y};facing=target.x<position.x?-1:1;talkUntil=0;lastFrame=performance.now();renderActor();if(!raf)raf=requestAnimationFrame(animate);status.textContent=interaction?'Caminando hacia '+interaction.name+'…':'Caminando…';}
  function clickAction(zone,event){
    if(!hotspotAllowed(zone)){status.textContent='La condición de este Hot Spot no se cumple.';return;}
    const mode=activationMode(zone),rect=worldLayer.getBoundingClientRect(),w=Number(context.game.settings.width)||1920,h=Number(context.game.settings.height)||1080,point={x:(event.clientX-rect.left)/rect.width*w,y:(event.clientY-rect.top)/rect.height*h};if(mode==='click-instant'){target=null;route=[];pendingActionZoneId=null;activateAction(zone);return;}if(mode==='enter'){moveToPoint(point);return;}moveToPoint(point,zone);}
  function close(){savePlayState();++roomLoadToken;if(sceneEditSnapshot)void cancelSceneEdit(false);stopDialogue();closeDialogueManager();setMenuOpen(false);setLiveMode(false);if(walkEditSnapshot)cancelWalkAreaEdit(false);if(hotspotEditSnapshot)cancelHotspotEdit(false);setHidden(overlay,true);target=null;pendingActionZoneId=null;if(raf)cancelAnimationFrame(raf);raf=0;document.body.classList.remove('runtime-open');if(blobUrl){URL.revokeObjectURL(blobUrl);blobUrl=null;}}
  function updateHotspotControls(active){actionZonesToggle.setAttribute('aria-pressed',String(active));actionZonesToggle.textContent='Hot Spots';actionZonesToggle.disabled=active;setHidden(hotspotEditActions,true);updateHotspotSelectionControls();}
  function updateHotspotSelectionControls(){const zones=context?.actionZones||[],selected=Boolean(selectedHotspotId&&zones.some(zone=>zone.id===selectedHotspotId));hotspotSelect.replaceChildren(new Option('Seleccionar Hot Spot',''));for(const zone of zones)hotspotSelect.append(new Option(zone.name||'Hot Spot',zone.id));hotspotSelect.value=selected?selectedHotspotId:'';hotspotDeleteButton.disabled=!selected;hotspotRenameButton.disabled=!selected;hotspotActionsButton.disabled=!selected;hotspotActionsButton.textContent=hotspotActionsOpen?'Ocultar acciones':'Acciones';hotspotActionsButton.setAttribute('aria-label',hotspotActionsOpen?'Ocultar acciones':'Acciones');setHidden(hotspotActionsButton,!selected);setHidden(hotspotActionsPanel,!selected||!hotspotActionsOpen);setHidden(hotspotEmpty,true);}
  function selectHotspot(zone){if(!zone)return;selectedHotspotId=zone.id;const selectedName=String(zone.name||'Hot Spot').trim(),label=/^hot\s*spot\b/i.test(selectedName)?selectedName+' seleccionado':'Hot Spot '+selectedName+' seleccionado';editModeLabel.textContent='Hot Spots';hotspotActionsOpen=false;updateHotspotSelectionControls();return label;}
  function dialogueOpciones(){const items=new Map(),gameNode=findNode(getTree(),context?.gameId)?.node,sharedGame=getResources().games?.[context?.gameId],games=[sharedGame,context?.game].filter((game,index,all)=>game&&all.indexOf(game)===index);if(gameNode)walk([gameNode],node=>{if(node.kind==='item'&&node.itemType==='dialogue')items.set(node.id,node.label||'Diálogo');});for(const game of games)for(const[id,item]of Object.entries(game.dialogues||{}))if(!items.has(id))items.set(id,item.name||'Diálogo');return Array.from(items,([id,label])=>({id,label}));}
  function sceneSpeakers(){const placements=(context?.room?.characterPlacements||[]).filter(item=>item&&item.visible!==false&&context.game.characters?.[item.characterId]);const unique=new Map(placements.map(item=>{const character=context.game.characters[item.characterId],treeName=findNode(getTree(),item.characterId)?.node?.label;return[item.characterId,String(treeName||character.name||character.label||'Personaje')]}));if(!unique.size&&context?.character){const id=context.placement?.characterId,treeName=id?findNode(getTree(),id)?.node?.label:null;unique.set(id||'active',String(treeName||context.character.name||context.character.label||'Guybrush'));}return Array.from(unique,([id,name])=>({id,name}));}
  function dialogueNodes(){const gameNode=findNode(getTree(),context?.gameId)?.node,nodes=[];if(gameNode)walk([gameNode],node=>{if(node.kind==='item'&&node.itemType==='dialogue')nodes.push(node);});return nodes;}
  function notifyDialogueChange(includeActionZones=true){onDialogueChange({gameId:context.gameId,dialogues:context.game.dialogues,tree:getTree(),includeActionZones});if(includeActionZones)onCommit({gameId:context?.gameId});}
  function openDialogueManager(){if(!context)return;setMenuOpen(false);setHidden(toolbar,true);setHidden(dialoguesWindow,false);dialoguesWindow.setAttribute('role','dialog');dialoguesWindow.setAttribute('aria-modal','true');dialoguesWindow.setAttribute('aria-labelledby','runtimeDialogueWindowTitle');dialoguesWindow.style.zIndex='120';overlay.classList.add('live-dialogues-open');menuButton.textContent='Volver';showDialogueLibrary();}
  function closeDialogueManager(){if(dialogueEditingId)cancelDialogueEdit();setHidden(dialoguesWindow,true);overlay.classList.remove('live-dialogues-open');setHidden(toolbar,!liveModeEnabled||Boolean(editMode));if(dialogueHotspotReturnId){const zone=context?.actionZones.find(item=>item.id===dialogueHotspotReturnId);if(zone){const options=dialogueOpciones();hotspotDialogueSelect.replaceChildren(new Option('Seleccionar diálogo',''));for(const item of options)hotspotDialogueSelect.append(new Option(item.label,item.id));hotspotDialogueSelect.append(new Option('Nuevo Diálogo','__new_dialogue__'));hotspotDialogueSelect.value=zone.dialogueId||'';}requestAnimationFrame(()=>hotspotSelect?.focus());dialogueHotspotReturnId=null;}}
  function showDialogueLibrary(){dialogueWindowSubtitle.textContent='Elegí un diálogo o creá uno nuevo.';setHidden(dialogueNameForm,true);setHidden(dialogueSelectRow,false);if(dialogueNameError)dialogueNameError.textContent='';setHidden(document.getElementById('runtimeDialogueAddLine'),true);setHidden(dialogueSaveButton,true);dialogueEditDraft=null;dialogueEditingId=null;dialogueCreatedDraft=false;dialogueNewNodeDraft=null;setHidden(dialogueLibrary,false);setHidden(dialogueEditor,true);dialogueSelect.replaceChildren(new Option('Seleccionar diálogo',''));for(const item of dialogueOpciones())dialogueSelect.append(new Option(item.label,item.id));dialogueSelect.append(new Option('(Nuevo diálogo)','__new_dialogue__'));dialogueSelect.value='';dialogueRenameButton.disabled=true;dialogueDeleteButton.disabled=true;dialogueSaveButton.disabled=true;}
  function showDialogueEditor(id,isNew=false,draftNode=null){dialogueWindowSubtitle.textContent='Editar intervenciones';setHidden(dialogueSaveButton,false);dialogueSaveButton.disabled=false;setHidden(document.getElementById('runtimeDialogueAddLine'),false);const item=draftNode||dialogueNodes().find(node=>node.id===id),source=isNew?{name:item?.label||'Diálogo',steps:[]}:context.game.dialogues?.[id]||(item?ensureResource(getResources(),item):{name:'Diálogo',steps:[]});dialogueEditingId=id;dialogueCreatedDraft=isNew;dialogueEditDraft=JSON.parse(JSON.stringify(source));dialogueEditorTitle.textContent=item?.label||source.name||'Diálogo';setHidden(dialogueLibrary,false);setHidden(dialogueEditor,false);if(![...dialogueSelect.options].some(option=>option.value===id))dialogueSelect.append(new Option(item?.label||source.name||'Diálogo',id));dialogueSelect.value=id;dialogueRenameButton.disabled=isNew;dialogueDeleteButton.disabled=isNew;renderDialogueLines();}
  function renderDialogueLines(){dialogueLines.replaceChildren();const steps=Array.isArray(dialogueEditDraft?.steps)?dialogueEditDraft.steps:[];if(!steps.length){const empty=document.createElement('p');empty.className='runtime-dialogue-empty';empty.textContent='Este diálogo todavía no tiene intervenciones.';dialogueLines.append(empty);}steps.forEach((line,index)=>{if(!line||typeof line!=='object')steps[index]=line={speaker:'Guybrush',text:String(line||'')};const row=document.createElement('article');row.className='runtime-dialogue-line';const title=document.createElement('strong');title.textContent='Intervención '+(index+1);const speakerLabel=document.createElement('label');speakerLabel.textContent='Personaje que habla';const speaker=document.createElement('select');const speakers=sceneSpeakers();speaker.append(new Option('Seleccionar personaje',''));for(const person of speakers)speaker.append(new Option(person.name,person.name));const currentSpeaker=String(line.speaker||''),normalizedSpeaker=currentSpeaker.trim().toLocaleLowerCase('es');const matchedSpeaker=speakers.find(person=>{const name=person.name.trim().toLocaleLowerCase('es');return name===normalizedSpeaker||name.startsWith(normalizedSpeaker+' ')||normalizedSpeaker.startsWith(name+' ');}),selectedSpeaker=matchedSpeaker?.name||currentSpeaker;if(selectedSpeaker&&!speakers.some(person=>person.name===selectedSpeaker))speaker.append(new Option(selectedSpeaker+' (no está en la escena)',selectedSpeaker));speaker.value=selectedSpeaker;speakerLabel.append(speaker);const textLabel=document.createElement('label');textLabel.textContent='Subtítulo';const text=document.createElement('textarea');text.value=String(line.text||'');text.placeholder='Texto del diálogo';textLabel.append(text);const controls=document.createElement('div');controls.className='runtime-dialogue-line-controls';const up=document.createElement('button');up.type='button';up.className='menu-button runtime-live-control runtime-dialogue-move';up.textContent='↑';up.disabled=index===0;up?.addEventListener('click',()=>{[steps[index-1],steps[index]]=[steps[index],steps[index-1]];renderDialogueLines();});const down=document.createElement('button');down.type='button';down.className='menu-button runtime-live-control runtime-dialogue-move';down.textContent='↓';down.disabled=index===steps.length-1;down?.addEventListener('click',()=>{[steps[index+1],steps[index]]=[steps[index],steps[index+1]];renderDialogueLines();});const remove=document.createElement('button');remove.type='button';remove.className='menu-button runtime-live-control';remove.textContent='Eliminar';remove?.addEventListener('click',()=>{steps.splice(index,1);renderDialogueLines();});speaker?.addEventListener('change',()=>{line.speaker=speaker.value;});text?.addEventListener('input',()=>{line.text=text.value;});controls.append(up,down,remove);row.append(title,speakerLabel,textLabel,controls);dialogueLines.append(row);});}
  function createDialogueItem(){if(!context)return;dialogueHotspotReturnId=editMode==='hotspots'?selectedHotspotId:null;if(dialogueHotspotReturnId){const zone=context.actionZones.find(item=>item.id===dialogueHotspotReturnId);if(zone)zone.dialogueId='';hotspotDialogueSelect.value='';}openDialogueManager();dialogueWindowSubtitle.textContent='Nombrá el diálogo nuevo.';setHidden(dialogueNameForm,false);setHidden(dialogueSelectRow,true);dialogueNameInput.value='';if(dialogueNameError)dialogueNameError.textContent='';requestAnimationFrame(()=>dialogueNameInput.focus());}
  function continueDialogueNaming(){const label=dialogueNameInput.value.trim();if(!label){dialogueNameError.textContent='Ingresá un nombre para el diálogo.';dialogueNameInput.focus();return;}if(dialogueOpciones().some(item=>item.label.trim().toLocaleLowerCase()===label.toLocaleLowerCase())){dialogueNameError.textContent='Ya existe un diálogo con ese nombre.';dialogueNameInput.focus();return;}dialogueNewNodeDraft={id:'dialogue-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),kind:'item',label,rootId:'games',gameId:context.gameId,sectionKey:'dialogues',itemType:'dialogue'};setHidden(dialogueNameForm,true);setHidden(dialogueSelectRow,false);showDialogueEditor(dialogueNewNodeDraft.id,true,dialogueNewNodeDraft);}
  function cancelDialogueNaming(){if(dialogueHotspotReturnId){const zone=context?.actionZones.find(item=>item.id===dialogueHotspotReturnId);if(zone)zone.dialogueId='';hotspotDialogueSelect.value='';}dialogueNewNodeDraft=null;closeDialogueManager();status.textContent='Creación de diálogo cancelada.';}
  function saveDialogueEdit(){if(!dialogueEditingId||!dialogueEditDraft)return;const id=dialogueEditingId,isNew=dialogueCreatedDraft;let item=dialogueNodes().find(node=>node.id===id),resource;if(isNew){item=dialogueNewNodeDraft;const gameNode=findNode(getTree(),context.gameId)?.node,section=gameNode?.children?.find(node=>node.kind==='game-section'&&node.sectionKey==='dialogues');if(!section||!item)return false;section.children??=[];section.children.push(item);section.open=true;resource=ensureResource(getResources(),item);resource.name=item.label;resource.steps=[];}else if(item)resource=ensureResource(getResources(),item);else resource=context.game.dialogues[id]||{};for(const key of Object.keys(resource))delete resource[key];Object.assign(resource,JSON.parse(JSON.stringify(dialogueEditDraft)));resource.name=resource.name||item?.label||dialogueEditorTitle.textContent;context.game.dialogues[id]=resource;if(isNew&&dialogueHotspotReturnId){const zone=context.actionZones.find(item=>item.id===dialogueHotspotReturnId);if(zone)zone.dialogueId=id;}notifyDialogueChange(!(isNew&&dialogueHotspotReturnId));status.textContent=resource.name+' guardado.';dialogueEditingId=null;dialogueCreatedDraft=false;dialogueNewNodeDraft=null;showDialogueLibrary();return true;}
  function cancelDialogueEdit(){const id=dialogueEditingId,wasNew=dialogueCreatedDraft;if(wasNew&&dialogueHotspotReturnId){const zone=context?.actionZones.find(item=>item.id===dialogueHotspotReturnId);if(zone)zone.dialogueId='';hotspotDialogueSelect.value='';}dialogueEditingId=null;dialogueCreatedDraft=false;dialogueNewNodeDraft=null;showDialogueLibrary();if(wasNew)status.textContent='Creación de diálogo cancelada.';}
  function renameDialogueItem(){const id=dialogueSelect.value;if(!id)return;const node=dialogueNodes().find(item=>item.id===id),resource=context.game.dialogues?.[id]||(node?ensureResource(getResources(),node):null);if(!node||!resource)return;const name=window.prompt('Nuevo nombre del diálogo',node.label||resource.name||'');if(name===null)return;const clean=name.trim();if(!clean){status.textContent='Ingresá un nombre para el diálogo.';return;}if(dialogueOpciones().some(item=>item.id!==id&&item.label.trim().toLocaleLowerCase()===clean.toLocaleLowerCase())){status.textContent='Ya existe un diálogo con ese nombre.';return;}node.label=clean;resource.name=clean;if(dialogueEditingId===id&&dialogueEditDraft)dialogueEditDraft.name=clean;const option=[...dialogueSelect.options].find(item=>item.value===id);if(option)option.textContent=clean;if(dialogueEditingId===id)dialogueEditorTitle.textContent=clean;notifyDialogueChange();status.textContent=clean+' renombrado.';}
  function deleteDialogueById(id){if(!id||id==='__new_dialogue__')return;if(dialogueEditingId)cancelDialogueEdit();const item=dialogueNodes().find(node=>node.id===id),gameNode=findNode(getTree(),context.gameId)?.node,section=gameNode?.children?.find(node=>node.kind==='game-section'&&node.sectionKey==='dialogues');if(section)section.children=(section.children||[]).filter(node=>node.id!==id);delete context.game.dialogues[id];for(const room of Object.values(context.game.rooms||{}))for(const zone of room.actionZones||[])if(zone.dialogueId===id)zone.dialogueId='';notifyDialogueChange();status.textContent=(item?.label||'Diálogo')+' eliminado.';showDialogueLibrary();}
  function populateDestinationRooms(selectedId=''){const gameNode=findNode(getTree(),context?.gameId)?.node,rooms=[];if(gameNode)walk([gameNode],node=>{if(node.kind==='item'&&node.itemType==='room'&&node.id!==context?.roomNode.id)rooms.push(node);});hotspotTargetRoomSelect.replaceChildren(new Option('Seleccionar Escena',''));for(const room of rooms){const resource=getResources().games?.[context?.gameId]?.rooms?.[room.id]||context?.game?.rooms?.[room.id];const hasBackground=Boolean(resource?.backgrounds?.length);hotspotTargetRoomSelect.append(new Option((room.label||room.name||'Escena')+(hasBackground?'':' · Sin fondo'),room.id));}if(selectedId&&!rooms.some(room=>room.id===selectedId))hotspotTargetRoomSelect.append(new Option('Escena no disponible',selectedId));hotspotTargetRoomSelect.value=selectedId||'';}
  function populateHotspotDialogues(selectedId=''){const options=dialogueOpciones();hotspotDialogueSelect.replaceChildren(new Option('Seleccionar diálogo',''));for(const item of options)hotspotDialogueSelect.append(new Option(item.label,item.id));if(selectedId&&!options.some(item=>item.id===selectedId))hotspotDialogueSelect.append(new Option('Diálogo no disponible',selectedId));hotspotDialogueSelect.append(new Option('Nuevo Diálogo','__new_dialogue__'));hotspotDialogueSelect.value=selectedId||'';}
  function populateDestinationHotspots(roomId,selectedId=''){hotspotTargetHotspotSelect.replaceChildren(new Option('Seleccionar Hot Spot',''));const resource=getResources().games?.[context?.gameId]?.rooms?.[roomId]||context?.game?.rooms?.[roomId];const zones=(resource?.actionZones||[]).filter(zone=>Array.isArray(zone.points)&&zone.points.length>=3);for(const zone of zones)hotspotTargetHotspotSelect.append(new Option(zone.name||'Hot Spot',zone.id));if(selectedId&&!zones.some(zone=>zone.id===selectedId))hotspotTargetHotspotSelect.append(new Option('Hot Spot no disponible',selectedId));hotspotTargetHotspotSelect.value=selectedId||'';hotspotTargetHotspotSelect.disabled=!roomId||!zones.length&&!selectedId;}
  function openHotspotActions(){const zone=context?.actionZones.find(item=>item.id===selectedHotspotId);if(!zone)return;hotspotActionsOpen=true;hotspotActionsButton.textContent='Ocultar acciones';hotspotActionsButton.setAttribute('aria-label','Ocultar acciones');setHidden(hotspotActionsPanel,false);setHidden(hotspotEmpty,true);editModeLabel.textContent='Hot Spots · '+(zone.name||'Hot Spot');if(hotspotNameInput)hotspotNameInput.value=zone.name||'';hotspotActionTypeSelect.value=actionKind(zone);hotspotTriggerSelect.value=activationMode(zone);const gameNode=findNode(getTree(),context.gameId)?.node,rooms=[];if(gameNode)walk([gameNode],node=>{if(node.kind==='item'&&node.itemType==='room')rooms.push(node);});hotspotTargetRoomSelect.replaceChildren(new Option('Seleccionar Escena',''));for(const room of rooms){if(room.id===context.roomNode.id)continue;hotspotTargetRoomSelect.append(new Option(room.label||room.name||'Escena',room.id));}hotspotTargetRoomSelect.value=zone.targetRoomId||'';populateDestinationHotspots(zone.targetRoomId||'',zone.targetHotspotId||'');const dialogues=dialogueOpciones();hotspotDialogueSelect.replaceChildren(new Option('Seleccionar diálogo',''));for(const dialogue of dialogues)hotspotDialogueSelect.append(new Option(dialogue.label,dialogue.id));hotspotDialogueSelect.append(new Option('Nuevo Diálogo','__new_dialogue__'));hotspotDialogueSelect.value=zone.dialogueId||'';hotspotInventoryItemSelect.replaceChildren(new Option('Seleccionar ítem',''));for(const item of Object.values(context.game.inventory||{})){if(item&&typeof item==='object'&&item.id)hotspotInventoryItemSelect.append(new Option(String(item.name||'Ítem'),String(item.id)));}hotspotInventoryItemSelect.value=zone.inventoryItemId||'';hotspotInventoryOperationSelect.value=zone.inventoryOperation==='remove'?'remove':'add';syncVariableFields(zone);syncHotspotActionFields();}
  function closeHotspotActions(){hotspotActionsOpen=false;setHidden(hotspotActionsPanel,true);hotspotActionsButton.textContent='Acciones';hotspotActionsButton.setAttribute('aria-label','Acciones');setHidden(hotspotEmpty,true);editModeLabel.textContent='Hot Spots';}
  function syncHotspotActionFields(){const zone=context?.actionZones.find(item=>item.id===selectedHotspotId),isScene=hotspotActionTypeSelect.value==='scene',isTalk=hotspotActionTypeSelect.value==='talk',isInventory=hotspotActionTypeSelect.value==='inventory';if(isScene){populateDestinationRooms(zone?.targetRoomId||hotspotTargetRoomSelect.value||'');populateDestinationHotspots(hotspotTargetRoomSelect.value,zone?.targetHotspotId||hotspotTargetHotspotSelect.value||'');}if(isTalk)populateHotspotDialogues(zone?.dialogueId||hotspotDialogueSelect.value||'');setHidden(hotspotSceneTargetWrap,!isScene);hotspotTargetRoomSelect.disabled=!isScene;setHidden(hotspotTargetHotspotWrap,!isScene||!hotspotTargetRoomSelect.value);hotspotTargetHotspotSelect.disabled=!isScene||!hotspotTargetRoomSelect.value||hotspotTargetHotspotSelect.options.length<=1;setHidden(hotspotDialogueWrap,!isTalk);hotspotDialogueSelect.disabled=!isTalk;setHidden(hotspotInventoryWrap,!isInventory);setHidden(hotspotInventoryOperationWrap,!isInventory);hotspotInventoryItemSelect.disabled=!isInventory||hotspotInventoryItemSelect.options.length<=1;hotspotInventoryOperationSelect.disabled=!isInventory||hotspotInventoryItemSelect.options.length<=1;}
  function updateSelectedHotspot(property,value){const zone=context?.actionZones.find(item=>item.id===selectedHotspotId);if(!zone)return;if(property==='trigger'){zone.trigger=value;zone.clickBehavior=value==='click-instant'?'instant':'walk-to';}else if(property==='actionType'){setActionKind(zone,value);hotspotTargetRoomSelect.value=zone.targetRoomId||'';hotspotTargetHotspotSelect.value=zone.targetHotspotId||'';hotspotDialogueSelect.value=zone.dialogueId||'';hotspotInventoryItemSelect.value=zone.inventoryItemId||'';}else zone[property]=value;if(property==='targetRoomId'){zone.targetHotspotId='';populateDestinationHotspots(value,'');}if(property==='actionType')syncHotspotActionFields();if(property==='trigger')syncHotspotActionFields();context.room.actionZones=context.actionZones;if(property==='name')updateHotspotSelectionControls();}
  function deleteSelectedHotspot(){if(!context||!selectedHotspotId)return;const zone=context.actionZones.find(item=>item.id===selectedHotspotId);context.actionZones=context.actionZones.filter(item=>item.id!==selectedHotspotId);context.room.actionZones=context.actionZones;selectedHotspotId=null;hotspotActionsOpen=false;updateHotspotSelectionControls();editModeLabel.textContent='Hot Spots';renderActionZones();status.textContent=(zone?.name||'Hot Spot')+' eliminado. Pulsá Guardar para conservarlo.';}
  function makeHotspotNamesUnique(zones){const used=new Set();let next=1;for(const zone of zones){let name=String(zone.name||'').trim();if(!name||used.has(name.toLowerCase())){do{name='Hot Spot '+next++;}while(used.has(name.toLowerCase()));zone.name=name;}used.add(name.toLowerCase());}}
  function nextHotspotName(zones){const used=new Set(zones.map(zone=>String(zone.name||'').trim().toLowerCase()));let next=1;while(used.has(('Hot Spot '+next).toLowerCase()))next++;return 'Hot Spot '+next;}
  function beginHotspotEdit(){if(!context||hotspotEditSnapshot||walkEditSnapshot)return;hotspotEditSnapshot=cloneActionZones(context.room.actionZones||[]);context.actionZones=cloneActionZones(hotspotEditSnapshot).filter(zone=>Array.isArray(zone.points)&&zone.points.length>=3);makeHotspotNamesUnique(context.actionZones);context.room.actionZones=context.actionZones;selectedHotspotId=null;showAreas=false;showActionZones=true;target=null;pendingActionZoneId=null;if(raf){cancelAnimationFrame(raf);raf=0;}stage.classList.add('hotspot-editing');setEditMode('hotspots');renderAreas();renderActionZones();updateHotspotControls(true);status.textContent='Modo Live: arrastrá nodos, tocá un nodo para borrarlo o un borde para agregarlo.';}
  function placeHotspotAt(center){const {width,height}=context.game.settings,hw=Math.min(70,width/18),hh=Math.min(60,height/18),cx=Math.max(hw,Math.min(width-hw,center.x)),cy=Math.max(hh,Math.min(height-hh,center.y)),left=cx-hw,top=cy-hh,zone={id:'hotspot-'+Math.random().toString(36).slice(2,10),name:pendingHotspotName||nextHotspotName(context.actionZones),points:[{x:left,y:top},{x:left+2*hw,y:top},{x:left+2*hw,y:top+2*hh},{x:left,y:top+2*hh}],trigger:'click-walk',clickBehavior:'walk-to',actionType:'none',targetRoomId:''};context.actionZones.push(zone);context.room.actionZones=context.actionZones;pendingHotspotName=null;selectHotspot(zone);renderActionZones();status.textContent=zone.name+' agregado en el punto elegido. Arrastrá sus nodos para ajustar la zona.';}
  function addHotspot(){if(!context)return;const name=window.prompt('Nombre del Hot Spot',nextHotspotName(context.actionZones||[]));if(name===null)return;const cleanName=name.trim();if(!cleanName){status.textContent='Ingresá un nombre para el Hot Spot.';return;}if((context.actionZones||[]).some(zone=>String(zone.name||'').trim().toLocaleLowerCase()===cleanName.toLocaleLowerCase())){status.textContent='Ya existe un Hot Spot con ese nombre.';return;}if(!hotspotEditSnapshot)beginHotspotEdit();if(!hotspotEditSnapshot)return;pendingHotspotName=cleanName;selectedHotspotId=null;updateHotspotSelectionControls();editModeLabel.textContent='Hot Spots';renderActionZones();pendingHotspotPlacement=true;status.textContent='Tocá la escena para ubicar '+cleanName+'.';}
  function saveHotspotEdit(){if(!context||!hotspotEditSnapshot)return;context.room.actionZones=cloneActionZones(context.actionZones);context.actionZones=context.room.actionZones.filter(zone=>Array.isArray(zone.points)&&zone.points.length>=3);onWalkAreasChange({gameId:context.gameId,roomId:context.roomNode.id,walkAreas:cloneWalkAreas(context.room.walkAreas||[]),actionZones:cloneActionZones(context.room.actionZones)});onCommit({gameId:context?.gameId});hotspotEditSnapshot=null;stage.classList.remove('hotspot-editing');setEditMode(null);showActionZones=false;renderActionZones();updateHotspotControls(false);status.textContent='Hot Spots aplicados localmente. Consultá el estado del guardado remoto.';}
  function cancelHotspotEdit(showStatus=true){if(!context||!hotspotEditSnapshot)return;context.room.actionZones=cloneActionZones(hotspotEditSnapshot);context.actionZones=context.room.actionZones.filter(zone=>Array.isArray(zone.points)&&zone.points.length>=3);hotspotEditSnapshot=null;stage.classList.remove('hotspot-editing');setEditMode(null);showActionZones=false;renderActionZones();updateHotspotControls(false);if(showStatus)status.textContent='Cambios de Hot Spots descartados.';}
  function editHotspotZones(event){if(pendingHotspotPlacement){const {width,height}=context.game.settings,rect=worldLayer.getBoundingClientRect();pendingHotspotPlacement=false;placeHotspotAt({x:Math.max(0,Math.min(width,(event.clientX-rect.left)/rect.width*width)),y:Math.max(0,Math.min(height,(event.clientY-rect.top)/rect.height*height))});return;}const {width,height}=context.game.settings,rect=worldLayer.getBoundingClientRect(),sx=rect.width/width,sy=rect.height/height,px=event.clientX,py=event.clientY;let nodeHit=null,edgeHit=null;for(const zone of context.actionZones){const points=zone.points||[];for(let i=0;i<points.length;i++){const p=points[i],vx=rect.left+p.x*sx,vy=rect.top+p.y*sy,d=Math.hypot(px-vx,py-vy);if(!nodeHit||d<nodeHit.distance)nodeHit={zone,index:i,distance:d};const q=points[(i+1)%points.length],ax=rect.left+p.x*sx,ay=rect.top+p.y*sy,bx=rect.left+q.x*sx,by=rect.top+q.y*sy,dx=bx-ax,dy=by-ay,len2=dx*dx+dy*dy,t=len2?Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/len2)):0,cx=ax+t*dx,cy=ay+t*dy,distance=Math.hypot(px-cx,py-cy);if(!edgeHit||distance<edgeHit.distance)edgeHit={zone,index:i,distance,point:{x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)}};}}if(nodeHit&&nodeHit.distance<=24){selectHotspot(nodeHit.zone);renderActionZones();if(nodeHit.zone.points.length<=3){status.textContent='El Hot Spot necesita al menos 3 nodos.';return;}nodeHit.zone.points.splice(nodeHit.index,1);context.room.actionZones=context.actionZones;renderActionZones();status.textContent='Nodo eliminado. Pulsá Guardar para conservarlo.';return;}if(edgeHit&&edgeHit.distance<=24){edgeHit.zone.points.splice(edgeHit.index+1,0,edgeHit.point);context.room.actionZones=context.actionZones;renderActionZones();status.textContent='Nodo agregado al borde. Pulsá Guardar para conservarlo.';return;}const point={x:Math.max(0,Math.min(width,(px-rect.left)/sx)),y:Math.max(0,Math.min(height,(py-rect.top)/sy))},selectedZone=context.actionZones.find(zone=>pointInPolygon(point,zone.points||[]));if(selectedZone){const label=selectHotspot(selectedZone);renderActionZones();status.textContent=label+'.';return;}if(selectedHotspotId){selectedHotspotId=null;hotspotActionsOpen=false;updateHotspotSelectionControls();editModeLabel.textContent='Hot Spots';renderActionZones();status.textContent='Hot Spot deseleccionado.';return;}status.textContent='Tocá un Hot Spot para seleccionarlo, un nodo para borrarlo o un borde para agregarlo.';}
  function editWalkArea(event){const {width,height}=context.game.settings,rect=worldLayer.getBoundingClientRect(),sx=rect.width/width,sy=rect.height/height,px=event.clientX,py=event.clientY,world={x:(px-rect.left)/sx,y:(py-rect.top)/sy};let nodeHit=null,edgeHit=null;for(const area of context.walkAreas){const points=area.points||[];for(let i=0;i<points.length;i++){const p=points[i],vx=rect.left+p.x*sx,vy=rect.top+p.y*sy,d=Math.hypot(px-vx,py-vy);if(!nodeHit||d<nodeHit.distance)nodeHit={area,index:i,distance:d};const q=points[(i+1)%points.length],ax=rect.left+p.x*sx,ay=rect.top+p.y*sy,bx=rect.left+q.x*sx,by=rect.top+q.y*sy,dx=bx-ax,dy=by-ay,len2=dx*dx+dy*dy,t=len2?Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/len2)):0,cx=ax+t*dx,cy=ay+t*dy,edgeDistance=Math.hypot(px-cx,py-cy);if(!edgeHit||edgeDistance<edgeHit.distance)edgeHit={area,index:i,distance:edgeDistance,point:{x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)}};}}if(nodeHit&&nodeHit.distance<=24){if(nodeHit.area.points.length<=3){status.textContent='La zona necesita al menos 3 nodos.';return;}nodeHit.area.points.splice(nodeHit.index,1);renderAreas();status.textContent='Nodo eliminado. Pulsá Guardar para conservarlo.';return;}if(edgeHit&&edgeHit.distance<=24){edgeHit.area.points.splice(edgeHit.index+1,0,edgeHit.point);renderAreas();status.textContent='Nodo agregado al borde. Pulsá Guardar para conservarlo.';return;}status.textContent='Tocá un nodo para borrarlo o un borde para agregar uno.';}
  function moveToEvent(event){if(event.target.closest('button'))return;if(hotspotEditSnapshot){event.preventDefault();event.stopPropagation();editHotspotZones(event);return;}if(showAreas){event.preventDefault();event.stopPropagation();editWalkArea(event);return;}const hit=event.target.closest('[data-action-zone-id]');if(hit){const zone=context.actionZones.find(item=>item.id===hit.dataset.actionZoneId);if(zone){event.preventDefault();event.stopPropagation();clickAction(zone,event);}return;}const svgPoint=actionLayer.createSVGPoint();svgPoint.x=event.clientX;svgPoint.y=event.clientY;const matrix=actionLayer.getScreenCTM(),point=matrix?svgPoint.matrixTransform(matrix.inverse()):(()=>{const rect=actionLayer.getBoundingClientRect(),w=Number(context.game.settings.width)||1920,h=Number(context.game.settings.height)||1080;return{x:(event.clientX-rect.left)/rect.width*w,y:(event.clientY-rect.top)/rect.height*h};})();for(let index=context.actionZones.length-1;index>=0;index--){const zone=context.actionZones[index];if(pointInPolygon(point,zone.points||[])){event.preventDefault();event.stopPropagation();clickAction(zone,event);return;}}moveToPoint(point);}


  function startPan(event){if(panGesture||nodeGesture||(event.pointerType==='mouse'&&event.button!==0)||event.target.closest('button'))return;const floorNode=showAreas?event.target.closest('.runtime-walk-node'):null;if(floorNode){nodeGesture={kind:'walk',pointerId:event.pointerId,x:event.clientX,y:event.clientY,dragging:false,areaId:floorNode.dataset.walkAreaId,index:Number(floorNode.dataset.nodeIndex)};return;}if(hotspotEditSnapshot){const rect=worldLayer.getBoundingClientRect(),w=Number(context.game.settings.width)||1920,h=Number(context.game.settings.height)||1080,sx=rect.width/w,sy=rect.height/h;let nearest=null;for(const zone of context.actionZones){for(let index=0;index<zone.points.length;index++){const point=zone.points[index],distance=Math.hypot(event.clientX-(rect.left+point.x*sx),event.clientY-(rect.top+point.y*sy));if(!nearest||distance<nearest.distance)nearest={zone,index,distance};}}if(nearest&&nearest.distance<=30){selectHotspot(nearest.zone);try{stageWrap.setPointerCapture(event.pointerId);}catch{}nodeGesture={kind:'hotspot',pointerId:event.pointerId,x:event.clientX,y:event.clientY,dragging:false,zoneId:nearest.zone.id,index:nearest.index};return;}}panGesture={pointerId:event.pointerId,x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,clientX:event.clientX,clientY:event.clientY,directionX:0,directionY:0,dragging:false};}
  function movePan(event){const nodeDrag=nodeGesture;if(nodeDrag&&nodeDrag.pointerId===event.pointerId){const dx=event.clientX-nodeDrag.x,dy=event.clientY-nodeDrag.y;if(!nodeDrag.dragging&&Math.hypot(dx,dy)<5)return;if(!nodeDrag.dragging){nodeDrag.dragging=true;try{stageWrap.setPointerCapture(event.pointerId);}catch{}}if(event.cancelable)event.preventDefault();const rect=worldLayer.getBoundingClientRect(),{width,height}=context.game.settings,point={x:Math.max(0,Math.min(width,(event.clientX-rect.left)/rect.width*width)),y:Math.max(0,Math.min(height,(event.clientY-rect.top)/rect.height*height))};if(nodeDrag.kind==='actor'){position={x:point.x,y:point.y};target=null;route=[];renderActor();return;}if(nodeDrag.kind==='hotspot'){const zone=context.actionZones.find(item=>item.id===nodeDrag.zoneId);if(zone?.points[nodeDrag.index]){zone.points[nodeDrag.index]=point;context.room.actionZones=context.actionZones;renderActionZones();}}else{const area=context.walkAreas.find(item=>item.id===nodeDrag.areaId);if(area?.points[nodeDrag.index]){area.points[nodeDrag.index]=point;renderAreas();}}return;}const gesture=panGesture;if(!gesture||gesture.pointerId!==event.pointerId)return;const totalX=event.clientX-gesture.x,totalY=event.clientY-gesture.y;if(!gesture.dragging&&Math.hypot(totalX,totalY)<8)return;if(!gesture.dragging){gesture.dragging=true;stageWrap.classList.add('is-panning');try{stageWrap.setPointerCapture(event.pointerId);}catch{}}if(event.cancelable)event.preventDefault();const dx=event.clientX-gesture.lastX,dy=event.clientY-gesture.lastY,maxLeft=Math.max(0,stageWrap.scrollWidth-stageWrap.clientWidth),maxTop=Math.max(0,stageWrap.scrollHeight-stageWrap.clientHeight),previousLeft=stageWrap.scrollLeft,previousTop=stageWrap.scrollTop;if(maxLeft>1)stageWrap.scrollLeft=Math.max(0,Math.min(maxLeft,stageWrap.scrollLeft-dx));if(maxTop>1)stageWrap.scrollTop=Math.max(0,Math.min(maxTop,stageWrap.scrollTop-dy));if(stageWrap.scrollLeft!==previousLeft||stageWrap.scrollTop!==previousTop)manualPanActive=true;if(dx)gesture.directionX=Math.sign(dx);if(dy)gesture.directionY=Math.sign(dy);gesture.lastX=event.clientX;gesture.lastY=event.clientY;gesture.clientX=event.clientX;gesture.clientY=event.clientY;if(!panEdgeFrame)panEdgeFrame=requestAnimationFrame(panAtEdge);}
  function panAtEdge(now){const gesture=panGesture;if(!gesture||!gesture.dragging){panEdgeFrame=0;panEdgeTime=0;return;}const rect=stageWrap.getBoundingClientRect(),edge=36,dt=panEdgeTime?Math.min(.05,(now-panEdgeTime)/1000):0;panEdgeTime=now;const maxLeft=Math.max(0,stageWrap.scrollWidth-stageWrap.clientWidth),maxTop=Math.max(0,stageWrap.scrollHeight-stageWrap.clientHeight),dirX=gesture.clientX<=rect.left+edge&&gesture.directionX<0?1:gesture.clientX>=rect.right-edge&&gesture.directionX>0?-1:0,dirY=gesture.clientY<=rect.top+edge&&gesture.directionY<0?1:gesture.clientY>=rect.bottom-edge&&gesture.directionY>0?-1:0,oldLeft=stageWrap.scrollLeft,oldTop=stageWrap.scrollTop;stageWrap.scrollLeft=Math.max(0,Math.min(maxLeft,oldLeft+dirX*260*dt));stageWrap.scrollTop=Math.max(0,Math.min(maxTop,oldTop+dirY*260*dt));if((stageWrap.scrollLeft!==oldLeft||stageWrap.scrollTop!==oldTop)&&(dirX||dirY))panEdgeFrame=requestAnimationFrame(panAtEdge);else{panEdgeFrame=0;panEdgeTime=0;}}
  function endPan(event){const nodeDrag=nodeGesture;if(nodeDrag&&nodeDrag.pointerId===event.pointerId){if(nodeDrag.dragging){lastDragClick={x:event.clientX,y:event.clientY,time:performance.now()};try{if(stageWrap.hasPointerCapture(event.pointerId))stageWrap.releasePointerCapture(event.pointerId);}catch{}}nodeGesture=null;return;}const gesture=panGesture;if(!gesture||gesture.pointerId!==event.pointerId)return;if(panEdgeFrame)cancelAnimationFrame(panEdgeFrame);panEdgeFrame=0;panEdgeTime=0;if(gesture.dragging){lastDragClick={x:event.clientX,y:event.clientY,time:performance.now()};stageWrap.classList.remove('is-panning');try{if(stageWrap.hasPointerCapture(event.pointerId))stageWrap.releasePointerCapture(event.pointerId);}catch{}}panGesture=null;}
  stageWrap?.addEventListener('pointerdown',startPan);stageWrap?.addEventListener('pointermove',movePan);stageWrap?.addEventListener('pointerup',endPan);stageWrap?.addEventListener('pointercancel',endPan);
  stageWrap?.addEventListener('click',event=>{if(dialoguePlayback)return;if(lastDragClick){const recent=performance.now()-lastDragClick.time<100,samePoint=Math.hypot(event.clientX-lastDragClick.x,event.clientY-lastDragClick.y)<8;lastDragClick=null;if(recent&&samePoint)return;}moveToEvent(event);});
  if(stageWrap){let pendingTouchTap=null;stageWrap.addEventListener('click',event=>{const candidate=pendingTouchTap;if(!candidate||performance.now()-candidate.time>=750||Math.hypot(event.clientX-candidate.x,event.clientY-candidate.y)>=8)return;pendingTouchTap=null;if(candidate.handled){event.stopImmediatePropagation();}},true);stageWrap.addEventListener('pointerup',event=>{if(context?.gameId!=='game-2f777638-936f-4a50-94c3-38369f415d19'||event.pointerType!=='touch'||event.target.closest('button,input,select,textarea,a,[contenteditable="true"]'))return;const candidate={x:event.clientX,y:event.clientY,time:performance.now(),handled:false},target=event.target,clientX=event.clientX,clientY=event.clientY;pendingTouchTap=candidate;setTimeout(()=>{if(pendingTouchTap!==candidate||overlay.hidden)return;if(lastDragClick&&performance.now()-lastDragClick.time<100&&Math.hypot(clientX-lastDragClick.x,clientY-lastDragClick.y)<8){pendingTouchTap=null;return;}candidate.handled=true;moveToEvent({target,clientX,clientY,preventDefault(){},stopPropagation(){}});},0);});}
  window?.addEventListener('resize',resizeRuntime,{passive:true});if(window.visualViewport)window.visualViewport?.addEventListener('resize',resizeRuntime,{passive:true});if(typeof ResizeObserver==='function'&&stageWrap){const stageResizeObserver=new ResizeObserver(()=>{if(!overlay.hidden)resizeRuntime();});stageResizeObserver.observe(stageWrap);}
  menuButton?.addEventListener('click',()=>{if(overlay.classList.contains('live-dialogues-open')){closeDialogueManager();status.textContent='Menú Live Edit.';return;}if(editMode==='scene'){void cancelSceneEdit();return;}if(editMode==='character'){cancelPersonajeEdit();status.textContent='Cambios de Personaje descartados.';return;}if(editMode==='variables'){cancelVariables();return;}if(editMode==='inventory'){setEditMode(null);status.textContent='Menú Live Edit.';return;}if(editMode==='floor'){cancelWalkAreaEdit(true);return;}if(editMode==='hotspots'){if(hotspotActionsOpen){closeHotspotActions();return;}cancelHotspotEdit(true);return;}toggleMenu();});
  resumeButton?.addEventListener('click',()=>setMenuOpen(false));
  walkCancelButton?.addEventListener('click',()=>cancelWalkAreaEdit(true));
  hotspotCancelButton?.addEventListener('click',()=>cancelHotspotEdit(true));
  liveEditCloseButton?.addEventListener('click',()=>{if(editMode==='variables'){cancelVariables();}else if(editMode==='scene'&&sceneEditSnapshot){void cancelSceneEdit();}else if(editMode==='floor'&&walkEditSnapshot){cancelWalkAreaEdit(false);}else if(editMode==='hotspots'&&hotspotEditSnapshot){cancelHotspotEdit(false);}else{setEditMode(null);}closeDialogueManager();setLiveMode(false);setMenuOpen(false);status.textContent='Modo Live cerrado.';});
  liveToggle?.addEventListener('change',async()=>{const requested=liveToggle.checked;if(requested&&(!editingEnabled||requiresEditPassword({gameId:context?.gameId}))){liveToggle.checked=false;liveToggle.disabled=true;try{const authorized=await authorizeEdit?.({gameId:context?.gameId});if(!authorized){liveState.textContent='Desactivado';status.textContent='No se habilitó Live Edit.';return;}editingEnabled=true;}catch(error){liveState.textContent='Desactivado';status.textContent=error?.message||'No se pudo validar la contraseña.';return;}finally{liveToggle.disabled=false;}}setLiveMode(requested);if(requested)setMenuOpen(false);});
  window.addEventListener('pagehide',savePlayState);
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
  hotspotInventoryItemSelect?.addEventListener('change',()=>updateSelectedHotspot('inventoryItemId',hotspotInventoryItemSelect.value));
  hotspotInventoryOperationSelect?.addEventListener('change',()=>updateSelectedHotspot('inventoryOperation',hotspotInventoryOperationSelect.value));
  hotspotTriggerSelect?.addEventListener('change',()=>updateSelectedHotspot('trigger',hotspotTriggerSelect.value));
  hotspotTargetRoomSelect?.addEventListener('change',()=>{updateSelectedHotspot('targetRoomId',hotspotTargetRoomSelect.value);syncHotspotActionFields();});
  hotspotTargetHotspotSelect?.addEventListener('change',()=>updateSelectedHotspot('targetHotspotId',hotspotTargetHotspotSelect.value));
  hotspotDialogueSelect?.addEventListener('change',()=>{const value=hotspotDialogueSelect.value;if(value==='__new_dialogue__'){createDialogueItem();return;}updateSelectedHotspot('dialogueId',value);});
  characterCloseButton.addEventListener('click',cancelPersonajeEdit);
  characterAcceptButton.addEventListener('click',savePersonajeEdit);
  for(const [corner,handle] of Object.entries(scaleCorners)){handle.addEventListener('pointerdown',event=>{event.preventDefault();event.stopPropagation();const r=actor.getBoundingClientRect(),origin={x:r.left+r.width/2,y:r.bottom};characterResizeGesture={pointerId:event.pointerId,origin,startDistance:Math.max(1,Math.hypot(event.clientX-origin.x,event.clientY-origin.y)),startFactor:previewScaleFactor,changed:false};handle.setPointerCapture(event.pointerId);});handle.addEventListener('pointermove',event=>{if(!characterResizeGesture||characterResizeGesture.pointerId!==event.pointerId)return;const g=characterResizeGesture,d=Math.hypot(event.clientX-g.origin.x,event.clientY-g.origin.y),next=Math.max(.1,Math.min(3,g.startFactor*d/g.startDistance));if(Math.abs(next-previewScaleFactor)>.002){previewScaleFactor=next;g.changed=true;perspectiveChanged=true;renderActor();}});for(const type of ['pointerup','pointercancel'])handle.addEventListener(type,event=>{if(characterResizeGesture?.pointerId===event.pointerId){const gesture=characterResizeGesture;if(type==='pointerup'&&gesture.changed&&activeCharacterSubmenu==='perspective')capturePerspectiveSample();characterResizeGesture=null;}});}
  characterEditButton?.addEventListener('click',beginPersonajeEdit);
  characterAddButton?.addEventListener('click',()=>beginCharacterNaming('new'));
  characterDeleteButton?.addEventListener('click',deleteRuntimeCharacter);
  characterRenameButton?.addEventListener('click',()=>beginCharacterNaming('rename'));
  characterNameSaveButton?.addEventListener('click',saveRuntimeCharacterName);
  characterNameCancelButton?.addEventListener('click',closeCharacterNaming);
  characterNameForm?.addEventListener('submit',event=>{event.preventDefault();saveRuntimeCharacterName();});
  characterNameInput?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();saveRuntimeCharacterName();}});
  characterSelect?.addEventListener('change',()=>{if(!characterSelect.value&&characterNodes().length){characterSelect.value=selectedRuntimeCharacterId||context?.character?.id||'';return;}selectRuntimeCharacter(characterSelect.value);});
  for(const state of ['stand','walk','talk']){characterAnimationButtons[state]?.addEventListener('click',()=>characterAnimationInputs[state]?.click());characterAnimationInputs[state]?.addEventListener('change',()=>{loadCharacterAnimation(state,characterAnimationInputs[state].files?.[0]);characterAnimationInputs[state].value='';});}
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
  sceneScaleSelect?.addEventListener('change',()=>{if(!context?.bg)return;context.bg.scaleMode='auto';context.bg.initialX=0;context.bg.initialY=0;const width=Number(context.game.settings.width)||1920,height=Number(context.game.settings.height)||1080;sizeStage(width,height);applyBackgroundLayout(context.bg,width,height);renderAreas();renderActionZones();renderActor();});
  sceneSaveButton?.addEventListener('click',()=>{if(!context)return;if(context.bg){context.bg.scaleMode='auto';context.bg.initialX=0;context.bg.initialY=0;}if(!persistScenes()){sceneStatus.textContent='No se pudo guardar la Escena en este dispositivo.';return;}sceneEditSnapshot=null;setEditMode(null);status.textContent='Escena aplicada localmente. Consultá el estado remoto.';});
  sceneCloseButton?.addEventListener('click',cancelSceneEdit);
  dialoguesButton?.addEventListener('click',openDialogueManager);
  sceneButton?.addEventListener('focus',syncSceneControls);
  inventoryAddButton?.addEventListener('click',addInventarioItem);
  inventoryDeleteButton?.addEventListener('click',deleteInventarioItem);
  inventoryRenameButton?.addEventListener('click',renameInventarioItem);
  inventoryItemsSelect?.addEventListener('change',()=>{const id=inventoryItemsSelect.value;inventoryDeleteButton.disabled=!id;inventoryRenameButton.disabled=!id;inventoryVisibleInput.disabled=!id;inventoryVisibleInput.checked=context?.game?.inventory?.[id]?.visibleInPouch!==false;inventoryLogicalInput.disabled=!id;inventoryLogicalInput.checked=Boolean(context?.game?.inventory?.[id]?.logical);});
  inventoryVisibleInput?.addEventListener('change',()=>{if(!context)return;const item=context.game.inventory?.[inventoryItemsSelect.value];if(!item)return;item.visibleInPouch=inventoryVisibleInput.checked;onInventarioChange({gameId:context.gameId,inventory:context.game.inventory,tree:getTree()});onCommit({gameId:context?.gameId});status.textContent=item.visibleInPouch?item.name+' estará en el Inventario al iniciar la partida.':item.name+' no estará en el Inventario al iniciar la partida.';});
  inventoryLogicalInput?.addEventListener('change',()=>{if(!context)return;const item=context.game.inventory?.[inventoryItemsSelect.value];if(!item)return;item.logical=inventoryLogicalInput.checked;onInventarioChange({gameId:context.gameId,inventory:context.game.inventory,tree:getTree()});onCommit({gameId:context?.gameId});status.textContent=item.logical?item.name+' es un item lógico.':item.name+' es un objeto del Bolso.';});
  const talk=()=>{if(!context)return;target=null;pendingActionZoneId=null;talkUntil=performance.now()+1400;renderActor();status.textContent='Guybrush está hablando.';};
  window?.addEventListener('keydown',event=>{if(event.key==='Escape'&&!overlay.hidden){if(editMode==='variables'){cancelVariables();return;}if(!dialoguesWindow.hidden){event.preventDefault();if(!dialogueNameForm.hidden)cancelDialogueNaming();else if(dialogueEditingId)cancelDialogueEdit();else closeDialogueManager();return;}if(!menuPanel.hidden)setMenuOpen(false);else if(editMode==='hotspots')cancelHotspotEdit(true);else if(editMode==='floor')cancelWalkAreaEdit(true);else if(editMode==='scene')void cancelSceneEdit();else if(editMode==='character')cancelPersonajeEdit();else if(editMode==='inventory')setEditMode(null);else close();}if(event.key.toLowerCase()==='t'&&!overlay.hidden&&liveModeEnabled)talk();});
  document.getElementById('runtimeDialogueWindowClose')?.addEventListener('click',closeDialogueManager);
  dialogueSelect?.addEventListener('change',()=>{const id=dialogueSelect.value;dialogueRenameButton.disabled=!id;dialogueDeleteButton.disabled=!id;if(dialogueEditingId)cancelDialogueEdit();if(id==='__new_dialogue__')createDialogueItem();else if(id)showDialogueEditor(id);});
  dialogueNameContinue?.addEventListener('click',continueDialogueNaming);
  dialogueNameCancel?.addEventListener('click',cancelDialogueNaming);
  dialogueNameForm?.addEventListener('submit',event=>{event.preventDefault();continueDialogueNaming();});
  dialogueNameInput?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();continueDialogueNaming();}});
  document.getElementById('runtimeDialogueAddLine')?.addEventListener('click',()=>{if(!dialogueEditDraft)return;dialogueEditDraft.steps=Array.isArray(dialogueEditDraft.steps)?dialogueEditDraft.steps:[];dialogueEditDraft.steps.push({speaker:'',text:''});renderDialogueLines();});
  dialogueSaveButton?.addEventListener('click',()=>{if(!dialogueEditingId)return;saveDialogueEdit();closeDialogueManager();});
  document.getElementById('runtimeDialogueDelete')?.addEventListener('click',()=>{const id=dialogueSelect.value;if(id&&window.confirm('¿Eliminar este diálogo?'))deleteDialogueById(id);});
  document.getElementById('runtimeDialogueCreate')?.addEventListener('click',()=>{if(dialogueEditingId)cancelDialogueEdit();createDialogueItem();});
  dialogueRenameButton?.addEventListener('click',renameDialogueItem);
  return{open,close,updateAvailability};
}
