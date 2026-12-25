import {isD1Ref,readProjectAsset,uploadD1Blob,dataUrlBlob} from './live-edit-assets.js';
import{STORAGE_KEYS,TYPES,bucketFor,ensureGameResource,ensureResource,findNode,loadResources,loadTree,removeReferencesTo,saveProject}from'./project-model.js?v=variables-1';
import{createProjectTreeController}from'./project-tree.js?v=scene-1';
import{createRoomEditor}from'./room-editor.js?v=scene-5';
import{createRuntimePlayer}from'./runtime-player.js?v=variables-1';
import{createBackgroundEditor}from'./background-editor.js?v=d1-1';
import{createCharacterEditor}from'./character-editor.js?v=d1-1';
import{createGameSettingsEditor}from'./game-settings-editor.js';
import{roomBackgroundStore}from'./asset-store.js?v=d1-1';
import{getCurrentProjectName}from'./bundled-project.js';
import{createIndexedDbDraftStore,createSharedSaveClient,sharedSaveEnabled}from'./shared-save/client.js';

const els={projectSubtitle:document.getElementById('projectSubtitle'),tree:document.getElementById('projectTree'),menu:document.getElementById('treeCreateMenu'),context:document.getElementById('contextPill'),empty:document.getElementById('workspaceEmpty'),workspace:document.getElementById('editorWorkspace'),editorIcon:document.getElementById('editorIcon'),editorKind:document.getElementById('editorKind'),editorTitle:document.getElementById('editorTitle'),editorStatus:document.getElementById('editorStatus'),placeholder:document.getElementById('editorPlaceholder'),placeholderIcon:document.getElementById('placeholderIcon'),placeholderTitle:document.getElementById('placeholderTitle'),placeholderText:document.getElementById('placeholderText'),gameSettingsEditor:document.getElementById('gameSettingsEditor'),gameSettingsWidthInput:document.getElementById('gameSettingsWidthInput'),gameSettingsHeightInput:document.getElementById('gameSettingsHeightInput'),gameSettingsResolutionPreview:document.getElementById('gameSettingsResolutionPreview'),gameSettingsInspectorSection:document.getElementById('gameSettingsInspectorSection'),gameSettingsInspectorWidth:document.getElementById('gameSettingsInspectorWidth'),gameSettingsInspectorHeight:document.getElementById('gameSettingsInspectorHeight'),roomEditor:document.getElementById('roomEditor'),roomCanvasShell:document.getElementById('roomCanvasShell'),roomCanvasEmpty:document.getElementById('roomCanvasEmpty'),roomCanvasStage:document.getElementById('roomCanvasStage'),roomScene:document.getElementById('roomScene'),roomBackgroundBounds:document.getElementById('roomBackgroundBounds'),roomBackgroundBoundsLabel:document.getElementById('roomBackgroundBoundsLabel'),roomBackgroundImage:document.getElementById('roomBackgroundImage'),roomViewportFrame:document.getElementById('roomViewportFrame'),roomViewportLabel:document.getElementById('roomViewportLabel'),roomViewportMask:document.getElementById('roomViewportMask'),roomOriginMarker:document.getElementById('roomOriginMarker'),showViewportToggle:document.getElementById('showViewportToggle'),showImageBoundsToggle:document.getElementById('showImageBoundsToggle'),roomZoomRange:document.getElementById('roomZoomRange'),roomZoomOutput:document.getElementById('roomZoomOutput'),importBackgroundButton:document.getElementById('importBackgroundButton'),emptyImportBackgroundButton:document.getElementById('emptyImportBackgroundButton'),fitRoomButton:document.getElementById('fitRoomButton'),drawWalkAreaButton:document.getElementById('drawWalkAreaButton'),finishWalkAreaButton:document.getElementById('finishWalkAreaButton'),cancelWalkAreaButton:document.getElementById('cancelWalkAreaButton'),walkAreaCount:document.getElementById('walkAreaCount'),roomWalkAreaLayer:document.getElementById('roomWalkAreaLayer'),backgroundFileInput:document.getElementById('backgroundFileInput'),backgroundEditor:document.getElementById('backgroundEditor'),addBackgroundStateButton:document.getElementById('addBackgroundStateButton'),backgroundCount:document.getElementById('backgroundCount'),backgroundList:document.getElementById('backgroundList'),backgroundEditorEmpty:document.getElementById('backgroundEditorEmpty'),backgroundEditorImportButton:document.getElementById('backgroundEditorImportButton'),backgroundPreviewPane:document.getElementById('backgroundPreviewPane'),backgroundPreviewImage:document.getElementById('backgroundPreviewImage'),backgroundStateFileInput:document.getElementById('backgroundStateFileInput'),inspectorEmpty:document.getElementById('inspectorEmpty'),inspectorContent:document.getElementById('inspectorContent'),inspectorTitle:document.getElementById('inspectorTitle'),inspectorResourceIcon:document.getElementById('inspectorResourceIcon'),inspectorResourceType:document.getElementById('inspectorResourceType'),inspectorResourceState:document.getElementById('inspectorResourceState'),resourceSection:document.getElementById('resourceSection'),inspectorResourceId:document.getElementById('inspectorResourceId'),inspectorResourceKind:document.getElementById('inspectorResourceKind'),roomPropertiesSection:document.getElementById('roomPropertiesSection'),roomImageName:document.getElementById('roomImageName'),roomImageWidth:document.getElementById('roomImageWidth'),roomImageHeight:document.getElementById('roomImageHeight'),roomScaleMode:document.getElementById('roomScaleMode'),roomScaleInput:document.getElementById('roomScaleInput'),roomInitialXInput:document.getElementById('roomInitialXInput'),roomInitialYInput:document.getElementById('roomInitialYInput'),roomTransformHelp:document.getElementById('roomTransformHelp'),roomDepthScalingEnabled:document.getElementById('roomDepthScalingEnabled'),roomFarScaleInput:document.getElementById('roomFarScaleInput'),roomNearScaleInput:document.getElementById('roomNearScaleInput'),roomActionZoneSelect:document.getElementById('roomActionZoneSelect'),roomActionZoneActionType:document.getElementById('roomActionZoneActionType'),roomActionZoneName:document.getElementById('roomActionZoneName'),roomActionZoneTrigger:document.getElementById('roomActionZoneTrigger'),roomActionZoneTargetRoom:document.getElementById('roomActionZoneTargetRoom'),roomActionZoneDialogueWrap:document.getElementById('roomActionZoneDialogueWrap'),roomActionZoneDialogue:document.getElementById('roomActionZoneDialogue'),deleteRoomActionZoneButton:document.getElementById('deleteRoomActionZoneButton'),drawActionZoneButton:document.getElementById('drawActionZoneButton'),finishActionZoneButton:document.getElementById('finishActionZoneButton'),cancelActionZoneButton:document.getElementById('cancelActionZoneButton'),actionZoneCount:document.getElementById('actionZoneCount'),replaceBackgroundButton:document.getElementById('replaceBackgroundButton'),removeBackgroundButton:document.getElementById('removeBackgroundButton'),backgroundInspectorSection:document.getElementById('backgroundInspectorSection'),backgroundNameInput:document.getElementById('backgroundNameInput'),backgroundDimensions:document.getElementById('backgroundDimensions'),backgroundDefaultCheck:document.getElementById('backgroundDefaultCheck'),deleteBackgroundStateButton:document.getElementById('deleteBackgroundStateButton'),genericEditorSection:document.getElementById('genericEditorSection')};

const LEGACY_DEMO_KEY='adventureStudioLegacyDemoBackupV1';
const PROJECT_NAME_KEY='adventureStudioProjectNameV1';
if(localStorage.getItem('adventureStudioBundledProjectIdV1')==='monkey-island-2-c'){
  try{const previous=JSON.stringify({tree:localStorage.getItem(STORAGE_KEYS.tree),resources:localStorage.getItem(STORAGE_KEYS.resources),name:getCurrentProjectName()});localStorage.setItem(LEGACY_DEMO_KEY,previous);localStorage.setItem('adventureStudioPreviousProjectV1',previous);}catch{}
  localStorage.removeItem(STORAGE_KEYS.tree);localStorage.removeItem(STORAGE_KEYS.resources);localStorage.removeItem(STORAGE_KEYS.selection);localStorage.removeItem(STORAGE_KEYS.activeEditor);
  localStorage.removeItem('adventureStudioBundledProjectIdV1');localStorage.removeItem('adventureStudioBundledProjectRevisionV1');localStorage.setItem(PROJECT_NAME_KEY,'Untitled Project');
}
if(localStorage.getItem(LEGACY_DEMO_KEY)&&!localStorage.getItem('adventureStudioPreviousProjectV1'))localStorage.setItem('adventureStudioPreviousProjectV1',localStorage.getItem(LEGACY_DEMO_KEY));
let tree=loadTree();
let resources=loadResources();
let liveWalkEditsApplied=false;
let dialogueEditSession=null;
for(const[gameId,game]of Object.entries(resources.games||{}))for(const[roomId,room]of Object.entries(game.rooms||{})){if(gameId==='game-2f777638-936f-4a50-94c3-38369f415d19')continue;const key="adventureStudioLiveWalkAreasV1:"+gameId+":"+roomId;try{const points=JSON.parse(localStorage.getItem(key)||"null");if(Array.isArray(points)&&room){room.walkAreas=points;localStorage.removeItem(key);liveWalkEditsApplied=true;}}catch{}}
if(liveWalkEditsApplied)localStorage.setItem(STORAGE_KEYS.resources,JSON.stringify(resources));
let selectedId=localStorage.getItem(STORAGE_KEYS.selection)||'games';
let activeEditorId=localStorage.getItem(STORAGE_KEYS.activeEditor)||null;

els.projectSubtitle.textContent=getCurrentProjectName();
const save=()=>{
 try{return saveProject({tree,resources,selectedId,activeEditorId});}
 catch(error){const message='No se pudo guardar la copia local. Revisá el espacio disponible y exportá el proyecto.';const status=document.getElementById('runtimeRemoteStatus');if(status)status.textContent=message;const shared=document.getElementById('sharedSaveStatus');if(shared)shared.textContent=message;throw error;}
};
const getActiveNode=()=>findNode(tree,activeEditorId)?.node||null;
function applyPendingLiveWalkAreas(){let changed=false;for(const[gameId,game]of Object.entries(resources.games||{}))for(const[roomId,room]of Object.entries(game.rooms||{})){if(gameId==='game-2f777638-936f-4a50-94c3-38369f415d19')continue;const key="adventureStudioLiveWalkAreasV1:"+gameId+":"+roomId,hotspotKey="adventureStudioLiveActionZonesV1:"+gameId+":"+roomId;try{const edits=JSON.parse(localStorage.getItem(key)||"null");if(Array.isArray(edits)){room.walkAreas=edits;localStorage.removeItem(key);changed=true;}const hotspots=JSON.parse(localStorage.getItem(hotspotKey)||"null");if(Array.isArray(hotspots)){room.actionZones=hotspots;localStorage.removeItem(hotspotKey);changed=true;}}catch{}}if(changed)localStorage.setItem(STORAGE_KEYS.resources,JSON.stringify(resources));}

const getActiveGameResource=()=>{const node=getActiveNode();return node?.gameId?ensureGameResource(resources,node.gameId):null;};

const roomEditor=createRoomEditor({els,getTree:()=>tree,getActiveNode,getActiveGameResource,getResources:()=>resources,save,renderWorkspace:()=>renderWorkspace(),assets:roomBackgroundStore,onCreateDialogue:createDialogueResource});
const backgroundEditor=createBackgroundEditor({els,getTree:()=>tree,getActiveSection:()=>{const node=getActiveNode();return node?.kind==='room-section'?node:null;},getResources:()=>resources,save,assets:roomBackgroundStore,renderWorkspace:()=>renderWorkspace(),renderTree:()=>treeController.render()});
const gameSettingsEditor=createGameSettingsEditor({els,getGameResource:getActiveGameResource,save,renderWorkspace:()=>renderWorkspace()});
const characterEditor=createCharacterEditor({root:document.getElementById('characterEditor'),getActiveNode,getResource:()=>{const node=getActiveNode();return node?.kind==='item'&&node.itemType==='character'?ensureResource(resources,node):null;},save});

function hideAllEditors(){els.placeholder.hidden=true;els.gameSettingsEditor.hidden=true;els.roomEditor.hidden=true;els.backgroundEditor.hidden=true;document.getElementById('characterEditor').hidden=true;document.getElementById('dialogueEditor').hidden=true;}
function showInspector(){els.inspectorEmpty.hidden=true;els.inspectorContent.hidden=false;}
function hideInspectorSections(){els.resourceSection.hidden=true;els.gameSettingsInspectorSection.hidden=true;els.roomPropertiesSection.hidden=true;els.backgroundInspectorSection.hidden=true;els.genericEditorSection.hidden=true;}

function markDialogueDirty(){const status=document.getElementById('editorStatus');if(status)status.textContent='Cambios sin guardar';}
function saveDialogueEdits(){markDialogueDirty();}
function persistDialogue(gameId){save();const dialogues=resources.games?.[gameId]?.dialogues||{};localStorage.setItem('adventureStudioLiveDialoguesV1:'+gameId,JSON.stringify(dialogues));}
function dialogueReturnTarget(){const target=dialogueEditSession?.returnTo;return target&&findNode(tree,target)?target:findNode(tree,activeEditorId)?.parent?.id||null;}
function cancelDialogueEditing(){const session=dialogueEditSession;if(!session)return;const target=session.returnTo&&findNode(tree,session.returnTo)?session.returnTo:null;if(session.created){const found=findNode(tree,session.id);if(found){const gameId=found.node.gameId;deleteResourceTree(found.node);persistDialogue(gameId);}}dialogueEditSession=null;activeEditorId=target;selectedId=target||session.id;treeController.render();renderWorkspace();}
function saveDialogueEditing(){const active=findNode(tree,activeEditorId);if(!active)return;const session=dialogueEditSession;if(session?.id===active.node.id){const resource=ensureResource(resources,active.node);for(const key of Object.keys(resource))delete resource[key];Object.assign(resource,JSON.parse(JSON.stringify(session.draft)));}persistDialogue(active.node.gameId);dialogueEditSession={id:active.node.id,draft:JSON.parse(JSON.stringify(ensureResource(resources,active.node))),returnTo:session?.id===active.node.id?session.returnTo:null,created:false};const status=document.getElementById('editorStatus');if(status)status.textContent=`${active.node.label} · Guardado`;}
function deleteActiveDialogue(){const active=findNode(tree,activeEditorId);if(!active||active.node.itemType!=='dialogue')return;if(!window.confirm('¿Eliminar este diálogo?'))return;const gameId=active.node.gameId,target=dialogueReturnTarget();deleteResourceTree(active.node);dialogueEditSession=null;activeEditorId=target;selectedId=target||null;persistDialogue(gameId);treeController.render();renderWorkspace();}

function renderDialogueEditor(resource){
  document.getElementById('dialogueLineList').hidden=false;
  document.getElementById('dialogueNewButton').hidden=false;document.getElementById('dialogueAddLine').hidden=false;document.getElementById('dialogueSaveButton').hidden=false;document.getElementById('dialogueCancelButton').hidden=false;document.getElementById('dialogueDeleteButton').hidden=false;
  const root=document.getElementById('dialogueEditor'),list=document.getElementById('dialogueLineList'),empty=document.getElementById('dialogueEditorEmpty');
  document.getElementById('dialogueLibrary').hidden=true;
  document.querySelector('.dialogue-editor-head h2').textContent='Diálogo';
  document.querySelector('.dialogue-editor-head p').textContent='Agregá las intervenciones en el orden en que se escucharán.';
  if(!root||!list||!empty)return;
  resource.steps=Array.isArray(resource.steps)?resource.steps:[];
  list.replaceChildren();empty.hidden=resource.steps.length>0;
  resource.steps.forEach((line,index)=>{
    if(!line||typeof line!=='object')resource.steps[index]=line={speaker:'Guybrush',text:String(line||'')};
    line.speaker=String(line.speaker||'Guybrush');line.text=String(line.text||'');
    const card=document.createElement('article');card.className='dialogue-line-card';
    const number=document.createElement('span');number.className='dialogue-line-number';number.textContent=String(index+1).padStart(2,'0');
    const speakerLabel=document.createElement('label');speakerLabel.textContent='Personaje que habla';const speaker=document.createElement('input');speaker.type='text';speaker.value=line.speaker;speaker.placeholder='Guybrush';speakerLabel.append(speaker);
    const textLabel=document.createElement('label');textLabel.textContent='Subtítulo';const text=document.createElement('textarea');text.value=line.text;text.placeholder='Escribí lo que dice el personaje…';textLabel.append(text);
    const controls=document.createElement('div');controls.className='dialogue-line-controls';
    const up=document.createElement('button');up.type='button';up.className='dialogue-line-move';up.textContent='↑';up.title='Mover arriba';up.disabled=index===0;
    const down=document.createElement('button');down.type='button';down.className='dialogue-line-move';down.textContent='↓';down.title='Mover abajo';down.disabled=index===resource.steps.length-1;
    const remove=document.createElement('button');remove.type='button';remove.className='dialogue-line-remove';remove.textContent='Eliminar';
    speaker.addEventListener('input',()=>{line.speaker=speaker.value;saveDialogueEdits();});text.addEventListener('input',()=>{line.text=text.value;saveDialogueEdits();});
    up.addEventListener('click',()=>{[resource.steps[index-1],resource.steps[index]]=[resource.steps[index],resource.steps[index-1]];saveDialogueEdits();renderWorkspace();});
    down.addEventListener('click',()=>{[resource.steps[index+1],resource.steps[index]]=[resource.steps[index],resource.steps[index+1]];saveDialogueEdits();renderWorkspace();});
    remove.addEventListener('click',()=>{resource.steps.splice(index,1);saveDialogueEdits();renderWorkspace();});
    controls.append(up,down,remove);card.append(number,speakerLabel,textLabel,controls);list.append(card);
  });
  const add=document.getElementById('dialogueAddLine');add.onclick=()=>{resource.steps.push({speaker:'Guybrush',text:''});saveDialogueEdits();renderWorkspace();};
  document.getElementById('dialogueSaveButton').onclick=saveDialogueEditing;
  document.getElementById('dialogueCancelButton').onclick=cancelDialogueEditing;
  document.getElementById('dialogueDeleteButton').onclick=deleteActiveDialogue;
  document.getElementById('dialogueNewButton').onclick=()=>{saveDialogueEditing();createDialogueResource(findNode(tree,activeEditorId)?.node.gameId);};
}

function renderDialogueLibrary(gameId){
  const root=document.getElementById('dialogueEditor'),library=document.getElementById('dialogueLibrary'),list=document.getElementById('dialogueLibraryList');
  if(!root||!library||!list)return;
  root.hidden=false;library.hidden=false;document.getElementById('dialogueLineList').hidden=true;document.getElementById('dialogueEditorEmpty').hidden=true;
  document.querySelector('.dialogue-editor-head h2').textContent='Diálogos';
  document.querySelector('.dialogue-editor-head p').textContent='Elegí un diálogo para editar sus intervenciones.';
  document.getElementById('dialogueNewButton').hidden=true;document.getElementById('dialogueAddLine').hidden=true;document.getElementById('dialogueSaveButton').hidden=true;document.getElementById('dialogueCancelButton').hidden=true;document.getElementById('dialogueDeleteButton').hidden=true;
  list.replaceChildren();
  const game=findNode(tree,gameId)?.node,section=game?.children?.find(node=>node.kind==='game-section'&&node.sectionKey==='dialogues');
  const dialogues=(section?.children||[]).filter(node=>node.kind==='item'&&node.itemType==='dialogue');
  for(const item of dialogues){
    const row=document.createElement('div');row.className='dialogue-library-row';
    const name=document.createElement('strong');name.textContent=item.label;
    const count=document.createElement('span');const resource=ensureResource(resources,item);count.textContent=`${Array.isArray(resource.steps)?resource.steps.length:0} intervenciones`;
    const edit=document.createElement('button');edit.type='button';edit.className='dialogue-add-button';edit.textContent='Editar';edit.addEventListener('click',()=>openEditor(item.id));
    row.append(name,count,edit);list.append(row);
  }
  document.getElementById('dialogueLibraryCreate').onclick=()=>createDialogueResource(gameId);
}

async function renderWorkspace(){
  runtimePlayer.updateAvailability();
  const active=findNode(tree,activeEditorId);
  if(!active){activeEditorId=null;els.empty.hidden=false;els.workspace.hidden=true;els.inspectorEmpty.hidden=false;els.inspectorContent.hidden=true;els.context.innerHTML=`<span class="dot"></span> ${escapeHtml(findNode(tree,selectedId)?.node.label||'Project')}`;save();return;}
  els.empty.hidden=true;els.workspace.hidden=false;hideAllEditors();showInspector();hideInspectorSections();

  if(active.node.kind==='game-section'&&active.node.sectionKey==='dialogues'){
    const game=findNode(tree,active.node.gameId)?.node;if(!game){activeEditorId=null;return renderWorkspace();}
    els.editorIcon.textContent='☷';els.editorKind.textContent='Herramienta de Diálogos';els.editorTitle.textContent=game.label;els.editorStatus.textContent='Administrá los diálogos del juego';els.context.innerHTML=`<span class="dot"></span> ${escapeHtml(game.label)} / Diálogos`;
    els.inspectorTitle.textContent='Diálogos';els.inspectorResourceIcon.textContent='☷';els.inspectorResourceType.textContent='Herramienta de Diálogos';els.inspectorResourceState.textContent=game.label;els.genericEditorSection.hidden=true;
    renderDialogueLibrary(active.node.gameId);save();return;
  }
  if(active.node.kind==='game-section'&&active.node.sectionKey==='settings'){
    const game=findNode(tree,active.node.gameId)?.node,gameResource=ensureGameResource(resources,active.node.gameId);if(!game||!gameResource){activeEditorId=null;return renderWorkspace();}
    els.editorIcon.textContent='⚙';els.editorKind.textContent='Game Settings Editor';els.editorTitle.textContent=game.label;els.editorStatus.textContent=`${gameResource.settings.width} × ${gameResource.settings.height}`;els.context.innerHTML=`<span class="dot"></span> ${escapeHtml(game.label)} / Settings`;els.gameSettingsEditor.hidden=false;
    els.inspectorTitle.textContent='Settings';els.inspectorResourceIcon.textContent='⚙';els.inspectorResourceType.textContent='Game Settings';els.inspectorResourceState.textContent=game.label;els.gameSettingsInspectorSection.hidden=false;
    gameSettingsEditor.render();save();return;
  }

  if(active.node.kind==='room-section'&&active.node.sectionKey==='backgrounds'){
    const room=findNode(tree,active.node.roomId)?.node;if(!room){activeEditorId=null;return renderWorkspace();}
    const roomResource=ensureResource(resources,room);
    els.editorIcon.textContent='▣';els.editorKind.textContent='Background Editor';els.editorTitle.textContent=room.label;els.editorStatus.textContent=`${roomResource.backgrounds.length} state${roomResource.backgrounds.length===1?'':'s'}`;els.context.innerHTML=`<span class="dot"></span> Background Editor / ${escapeHtml(room.label)}`;els.backgroundEditor.hidden=false;
    els.inspectorTitle.textContent='Backgrounds';els.inspectorResourceIcon.textContent='▣';els.inspectorResourceType.textContent='Background States';els.inspectorResourceState.textContent=`Room / ${room.label}`;els.backgroundInspectorSection.hidden=false;
    await backgroundEditor.render();save();return;
  }

  if(active.node.kind!=='item'||active.node.itemType==='game'){activeEditorId=null;return renderWorkspace();}
  const type=TYPES[active.node.itemType],resource=ensureResource(resources,active.node);if(!type||!resource){activeEditorId=null;return renderWorkspace();}
  els.editorIcon.textContent=type.icon;els.editorKind.textContent=type.editor;els.editorTitle.textContent=active.node.label;els.context.innerHTML=`<span class="dot"></span> ${escapeHtml(type.editor)} / ${escapeHtml(active.node.label)}`;
  els.inspectorTitle.textContent=active.node.label;els.inspectorResourceIcon.textContent=type.icon;els.inspectorResourceType.textContent=type.label;els.inspectorResourceState.textContent='Active game resource';els.inspectorResourceId.value=active.node.id;els.inspectorResourceKind.value=active.node.itemType;els.resourceSection.hidden=false;
  if(active.node.itemType==='room'){els.roomEditor.hidden=false;els.roomPropertiesSection.hidden=false;els.editorStatus.textContent=`${resource.backgrounds.length} background${resource.backgrounds.length===1?'':'s'}`;await roomEditor.render(resource);}else if(active.node.itemType==='character'){document.getElementById('characterEditor').hidden=false;characterEditor.render(resource);els.editorStatus.textContent='Stand · Walk · Talk';}else if(active.node.itemType==='dialogue'){document.getElementById('dialogueEditor').hidden=false;const draft=dialogueEditSession?.id===active.node.id?dialogueEditSession.draft:resource;renderDialogueEditor(draft);els.editorStatus.textContent=`${Array.isArray(draft.steps)?draft.steps.length:0} intervenciones`;}else{els.placeholder.hidden=false;els.genericEditorSection.hidden=false;els.placeholderIcon.textContent=type.icon;els.placeholderTitle.textContent=type.editor;els.placeholderText.textContent=`${type.editor} is ready for its specialized tools.`;els.editorStatus.textContent='Editor shell';}
  if(active.node.itemType!=='dialogue')save();
}

function openEditor(id){const found=findNode(tree,id);if(!found||found.node.kind!=='item'||found.node.itemType==='game')return;ensureResource(resources,found.node);if(found.node.itemType==='dialogue')dialogueEditSession={id,draft:JSON.parse(JSON.stringify(ensureResource(resources,found.node))),returnTo:findNode(tree,id)?.parent?.id||null,created:false};else dialogueEditSession=null;activeEditorId=id;selectedId=id;save();treeController.render();renderWorkspace();}
function openGameSectionEditor(id){const found=findNode(tree,id);if(!found||found.node.kind!=='game-section')return;activeEditorId=id;selectedId=id;save();treeController.render();renderWorkspace();}
function openRoomSectionEditor(id){const found=findNode(tree,id);if(!found||found.node.kind!=='room-section'||found.node.sectionKey==='backgrounds')return;activeEditorId=id;selectedId=id;save();treeController.render();renderWorkspace();}
function openBackground(sectionId,backgroundId){const found=findNode(tree,sectionId);if(!found||found.node.kind!=='room-section'||found.node.sectionKey!=='backgrounds')return;backgroundEditor.selectBackground(backgroundId);activeEditorId=sectionId;selectedId=`background:${backgroundId}`;save();treeController.render();renderWorkspace();}

function deleteResourceTree(node){
  const ids=new Set();
  const collect=current=>{ids.add(current.id);if(Array.isArray(current.children))current.children.forEach(collect);};
  collect(node);
  if(node.kind==='item'&&node.itemType==='game'){
    const game=resources.games?.[node.id];Object.values(game?.rooms||{}).forEach(room=>(room.backgrounds||[]).forEach(bg=>roomBackgroundStore.remove(bg.assetKey).catch(()=>{})));if(resources.games)delete resources.games[node.id];
  }else{
    const remove=current=>{if(current.kind==='item'){const game=ensureGameResource(resources,current.gameId),bucket=bucketFor(current.itemType),resource=bucket?game?.[bucket]?.[current.id]:null;if(current.itemType==='room'&&resource?.backgrounds)resource.backgrounds.forEach(bg=>roomBackgroundStore.remove(bg.assetKey).catch(()=>{}));if(game&&bucket)delete game[bucket][current.id];removeReferencesTo(tree,current.id);}if(Array.isArray(current.children))current.children.forEach(remove);};remove(node);
  }
  if(activeEditorId&&ids.has(activeEditorId))activeEditorId=null;
}

function getRoomSectionCount(section){if(section.sectionKey!=='backgrounds')return section.children.length;const room=findNode(tree,section.roomId)?.node;if(!room)return 0;return ensureResource(resources,room).backgrounds.length;}
function getRoomBackgrounds(section){if(section.sectionKey!=='backgrounds')return[];const room=findNode(tree,section.roomId)?.node;if(!room)return[];return ensureResource(resources,room).backgrounds;}
function createResource(node){ensureResource(resources,node);}
function createDialogueResource(gameId){const gameNode=findNode(tree,gameId)?.node,section=gameNode?.children?.find(node=>node.kind==='game-section'&&node.sectionKey==='dialogues');if(!section)return null;const names=new Set();const collect=nodes=>{for(const node of nodes||[]){if(node.itemType==='dialogue'&&node.gameId===gameId)names.add(String(node.label||'').toLowerCase());if(Array.isArray(node.children))collect(node.children);}};collect([gameNode]);let number=1;while(names.has(('Diálogo '+number).toLowerCase()))number++;const label='Diálogo '+number,id='dialogue-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),item={id,kind:'item',label,rootId:'games',gameId,sectionKey:'dialogues',itemType:'dialogue'};section.children??=[];section.children.push(item);section.open=true;const resource=ensureResource(resources,item);resource.name=label;resource.steps=Array.isArray(resource.steps)?resource.steps:[];const previous=activeEditorId;save();activeEditorId=id;selectedId=id;dialogueEditSession={id,draft:JSON.parse(JSON.stringify(resource)),returnTo:previous,created:true};treeController.render();renderWorkspace();return item;}

const treeController=createProjectTreeController({treeElement:els.tree,menuElement:els.menu,getTree:()=>tree,getSelectedId:()=>selectedId,setSelectedId:id=>{selectedId=id;},save:()=>{save();renderWorkspace();},openEditor,openGameSectionEditor,openRoomSectionEditor,onCreateResource:createResource,onDeleteResource:deleteResourceTree,getRoomSectionCount,getRoomBackgrounds,onOpenBackground:openBackground});

let authorizeSharedEditing=async()=>false;
let commitRuntimeChanges=()=>Promise.resolve(false);
const liveCommittedActionZones=new Map();for(const[gameId,game]of Object.entries(resources.games||{}))for(const[roomId,room]of Object.entries(game.rooms||{}))liveCommittedActionZones.set(gameId+':'+roomId,JSON.stringify(room.actionZones||[]));
const runtimePlayer=createRuntimePlayer({getTree:()=>tree,getResources:()=>resources,getActiveNode,assets:roomBackgroundStore,playButton:document.getElementById('playButton'),onWalkAreasChange:({gameId,roomId,walkAreas,actionZones})=>{const room=resources.games?.[gameId]?.rooms?.[roomId];if(room&&Array.isArray(walkAreas))room.walkAreas=walkAreas;if(room&&Array.isArray(actionZones))room.actionZones=actionZones;if(Array.isArray(actionZones))liveCommittedActionZones.set(gameId+':'+roomId,JSON.stringify(actionZones));save();localStorage.removeItem("adventureStudioLiveWalkAreasV1:"+gameId+":"+roomId);localStorage.removeItem("adventureStudioLiveActionZonesV1:"+gameId+":"+roomId);},onInventarioChange:({gameId})=>{save();treeController.render();},onVariablesChange:({gameId,game})=>{
  for(const [roomId,room] of Object.entries(game.rooms||{}))liveCommittedActionZones.set(gameId+':'+roomId,JSON.stringify(room.actionZones||[]));
  save();treeController.render();
},onCreateDialogue:createDialogueResource,onDialogueChange:({gameId,includeActionZones=false}={})=>{const game=resources.games?.[gameId],draftZones=[];if(game&&includeActionZones)for(const[roomId,room]of Object.entries(game.rooms||{}))liveCommittedActionZones.set(gameId+':'+roomId,JSON.stringify(room.actionZones||[]));if(game&&!includeActionZones)for(const[roomId,room]of Object.entries(game.rooms||{})){draftZones.push([room,room.actionZones]);const committed=liveCommittedActionZones.get(gameId+':'+roomId);if(committed!==undefined)room.actionZones=JSON.parse(committed);}save();if(!includeActionZones)void commitRuntimeChanges({gameId});for(const[room,zones]of draftZones)room.actionZones=zones;treeController.render();},onSceneChange:()=>{save();treeController.render();return true;},editingEnabled:true,onCommit:options=>commitRuntimeChanges(options),authorizeEdit:options=>authorizeSharedEditing(options),requiresEditPassword:({gameId}={})=>gameId==='game-2f777638-936f-4a50-94c3-38369f415d19'});
document.getElementById('playButton').addEventListener('click',()=>runtimePlayer.open());
const panelLimits={project:{min:170,max:420,key:STORAGE_KEYS.projectWidth,css:'--project-width'},inspector:{min:220,max:480,key:STORAGE_KEYS.inspectorWidth,css:'--inspector-width'}};
function clamp(value,min,max){return Math.min(Math.max(value,min),max);}
function restoreWidths(){Object.values(panelLimits).forEach(panel=>{const value=Number(localStorage.getItem(panel.key));if(Number.isFinite(value)&&value>0)document.documentElement.style.setProperty(panel.css,`${clamp(value,panel.min,panel.max)}px`);});}
function setupResizer(id,side){const handle=document.getElementById(id),panel=panelLimits[side];let startX=0,startWidth=0,active=false;const move=event=>{if(!active)return;const delta=event.clientX-startX;document.documentElement.style.setProperty(panel.css,`${clamp(side==='project'?startWidth+delta:startWidth-delta,panel.min,panel.max)}px`);};const end=()=>{if(!active)return;active=false;handle.classList.remove('dragging');document.body.classList.remove('resizing-panels');const current=parseFloat(getComputedStyle(document.documentElement).getPropertyValue(panel.css));localStorage.setItem(panel.key,String(Math.round(current)));removeEventListener('pointermove',move);removeEventListener('pointerup',end);};handle.addEventListener('pointerdown',event=>{active=true;startX=event.clientX;startWidth=(side==='project'?document.querySelector('.sidebar'):document.querySelector('.inspector')).getBoundingClientRect().width;handle.classList.add('dragging');document.body.classList.add('resizing-panels');addEventListener('pointermove',move);addEventListener('pointerup',end);});handle.addEventListener('dblclick',()=>{const value=side==='project'?232:286;document.documentElement.style.setProperty(panel.css,`${value}px`);localStorage.removeItem(panel.key);});}
function escapeHtml(value){return String(value).replace(/[&<>'"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt',"'":'&#39;','"':'&quot;'}[char]));}


const projectFileInput=document.getElementById('projectFileInput');
const projectName=()=>localStorage.getItem(PROJECT_NAME_KEY)||'Untitled Project';
function setProjectName(name){localStorage.setItem(PROJECT_NAME_KEY,name||'Untitled Project');els.projectSubtitle.textContent=projectName();}
function fromDataUrl(value){const [head,data]=String(value).split(',');const mime=/data:([^;]+)/.exec(head||'')?.[1]||'application/octet-stream';const binary=atob(data||'');const bytes=Uint8Array.from(binary,ch=>ch.charCodeAt(0));return new Blob([bytes],{type:mime});}
function blobToDataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
async function saveProjectFile(){
 const savedResources=JSON.parse(JSON.stringify(resources));const embedded=[],seen=new Set();
 async function collect(value){
  if(Array.isArray(value)){for(const item of value)await collect(item);return;}
  if(!value||typeof value!=='object')return;
  if(typeof value.assetKey==='string'&&!seen.has(value.assetKey)){
   const blob=await roomBackgroundStore.get(value.assetKey);
   if(blob){seen.add(value.assetKey);embedded.push({assetKey:value.assetKey,dataUrl:await blobToDataUrl(blob)});}
  }
  for(const child of Object.values(value))await collect(child);
 }
 await collect(savedResources);
 const payload={format:'adventure-studio-project',version:1,name:projectName(),tree,resources:savedResources,assets:embedded};
 const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=(projectName().replace(/[^a-z0-9-_]+/gi,'-')||'adventure-studio-project')+'.asproject.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function openProjectFile(file){
 const project=JSON.parse(await file.text());if(project.format!=='adventure-studio-project'||!Array.isArray(project.tree)||!project.resources?.games)throw new Error('This file is not an Adventure Studio project.');
 for(const asset of project.assets||[])if(asset.assetKey&&asset.dataUrl)await roomBackgroundStore.put(asset.assetKey,fromDataUrl(asset.dataUrl));
 localStorage.setItem(STORAGE_KEYS.tree,JSON.stringify(project.tree));localStorage.setItem(STORAGE_KEYS.resources,JSON.stringify(project.resources));localStorage.setItem(STORAGE_KEYS.selection,project.tree[0]?.id||'games');localStorage.removeItem(STORAGE_KEYS.activeEditor);localStorage.removeItem('adventureStudioBundledProjectIdV1');localStorage.removeItem('adventureStudioBundledProjectRevisionV1');setProjectName(project.name||file.name.replace(/\.asproject\.json$/i,''));
 tree=loadTree();resources=loadResources();applyPendingLiveWalkAreas();selectedId=localStorage.getItem(STORAGE_KEYS.selection)||'games';activeEditorId=null;treeController.render();renderWorkspace();
}
function newProject(){if(!confirm('Create a new empty project? Your current project remains saved in the browser, but export it first to move it to another device.'))return;tree=loadTree();resources=loadResources();localStorage.setItem('adventureStudioPreviousProjectV1',JSON.stringify({tree:localStorage.getItem(STORAGE_KEYS.tree),resources:localStorage.getItem(STORAGE_KEYS.resources),name:projectName()}));tree=[{id:'games',kind:'root',label:'Games',itemType:'game',open:true,children:[]}];resources={games:{}};selectedId='games';activeEditorId=null;localStorage.removeItem('adventureStudioBundledProjectIdV1');setProjectName('Untitled Project');save();treeController.render();renderWorkspace();document.getElementById('restoreProjectButton').hidden=false;}
document.getElementById('newProjectButton').addEventListener('click',newProject);
async function loadPublishedProject(){const old={tree:localStorage.getItem(STORAGE_KEYS.tree),resources:localStorage.getItem(STORAGE_KEYS.resources),name:projectName()};if(old.tree||old.resources)localStorage.setItem('adventureStudioPreviousProjectV1',JSON.stringify(old));const response=await fetch('/monkeyisland7/monkeyisland7.asproject.json?rev=shared-save-password-1',{cache:'no-store'});if(!response.ok)throw new Error('No se pudo cargar el proyecto publicado: '+response.status);const project=await response.json();const file=new File([JSON.stringify(project)],'monkeyisland7.asproject.json',{type:'application/json'});await openProjectFile(file);document.getElementById('restoreProjectButton').hidden=false;}
document.getElementById('openProjectButton').addEventListener('click',()=>projectFileInput.click());document.getElementById('syncPublishedGameButton').addEventListener('click',()=>loadPublishedProject().catch(error=>alert('Could not load published game: '+error.message)));if(new URLSearchParams(location.search).get('loadPublished')==='1')loadPublishedProject().catch(error=>alert('Could not load published game: '+error.message));else if((location.pathname==='/monkeyisland7/edit'||location.pathname==='/monkeyisland7/edit/')&&!Object.keys(resources.games||{}).length)loadPublishedProject().catch(error=>{els.projectSubtitle.textContent='No se pudo cargar el juego publicado: '+error.message;});
document.getElementById('saveProjectButton').addEventListener('click',()=>saveProjectFile().catch(error=>alert('Could not save project: '+error.message)));
document.getElementById('restoreProjectButton').addEventListener('click',()=>{const old=JSON.parse(localStorage.getItem('adventureStudioPreviousProjectV1')||'null');if(!old)return;tree=JSON.parse(old.tree||'[]');resources=JSON.parse(old.resources||'{"games":{}}');selectedId='games';activeEditorId=null;setProjectName(old.name);save();treeController.render();renderWorkspace();});
document.getElementById('restoreProjectButton').hidden=!localStorage.getItem('adventureStudioPreviousProjectV1');
projectFileInput.addEventListener('change',()=>{const file=projectFileInput.files?.[0];projectFileInput.value='';if(file)openProjectFile(file).catch(error=>alert('Could not open project: '+error.message));});
restoreWidths();gameSettingsEditor.bind();characterEditor.bind();roomEditor.bind();backgroundEditor.bind();treeController.bind();treeController.render();renderWorkspace();setupResizer('leftResizer','project');setupResizer('rightResizer','inspector');

const sharedSavePanel=document.getElementById('sharedSavePreview');
if(sharedSaveEnabled()&&sharedSavePanel){
 sharedSavePanel.hidden=false;
 const sharedStatus=document.getElementById('sharedSaveStatus'),sharedPassword=document.getElementById('sharedSavePassword'),sharedDrafts=createIndexedDbDraftStore();
 let observedCloud=null,observedRevision=null,cloudReady=null;
 const remoteSaveButton=document.createElement('button');
 remoteSaveButton.type='button';remoteSaveButton.id='runtimeCloudSaveButton';remoteSaveButton.className='menu-button runtime-live-control';remoteSaveButton.textContent='Guardar revisión en Cloudflare';
 document.querySelector('#runtimeToolbar .runtime-actions')?.append(remoteSaveButton);
 const setSharedStatus=text=>{sharedStatus.textContent=text;const overlay=document.getElementById('runtimeOverlay'),remoteStatus=document.getElementById('runtimeRemoteStatus');if(overlay&&!overlay.hidden&&remoteStatus)remoteStatus.textContent=text;};
 const activeSharedGame=()=>Object.values(resources.games||{}).find(game=>game.id==='game-2f777638-936f-4a50-94c3-38369f415d19'||(()=>{const found=findNode(tree,game.id);return /monkey island/i.test(found?.node?.label||'')||/monkey island/i.test(projectName());})());
 const sharedClient=()=>createSharedSaveClient({apiBase:location.origin,gameId:'monkeyisland7',draftStore:sharedDrafts});
 const localSharedState=()=>{const game=activeSharedGame();if(!game)throw new Error('Cargá Monkey Island 7 en el editor antes de sincronizar.');const found=findNode(tree,game.id);if(!found)throw new Error('No encuentro el nodo del juego en el proyecto.');return{schemaVersion:1,gameId:'monkeyisland7',projectNode:JSON.parse(JSON.stringify(found.node)),game:JSON.parse(JSON.stringify(game))};};
 const assetUrl=hash=>`${location.origin}/api/v1/games/monkeyisland7/assets/${hash}`;
 let passwordRequest=null;
 function requestRuntimePassword(){
  if(passwordRequest)return passwordRequest;
  passwordRequest=new Promise(resolve=>{
   const dialog=document.createElement('dialog'),form=document.createElement('form'),label=document.createElement('label'),input=document.createElement('input'),submit=document.createElement('button'),cancel=document.createElement('button');
   label.textContent='Contraseña de edición del juego';input.type='password';input.autocomplete='off';input.required=true;label.append(input);
   submit.type='submit';submit.textContent='Validar';cancel.type='button';cancel.textContent='Cancelar';
   form.append(label,submit,cancel);dialog.append(form);document.body.append(dialog);
   let result='';form.addEventListener('submit',event=>{event.preventDefault();result=input.value;input.value='';dialog.close();});
   cancel.addEventListener('click',()=>dialog.close());
   dialog.addEventListener('close',()=>{input.value='';dialog.remove();resolve(result);},{once:true});
   dialog.showModal();input.focus();
  }).finally(()=>{passwordRequest=null;});
  return passwordRequest;
 }
 async function authorizeMi7Edit({gameId,allowEmptyCloud=false}={}){
  if(gameId!=='game-2f777638-936f-4a50-94c3-38369f415d19'){setSharedStatus('La clave compartida solo habilita Monkey Island 7.');return false;}
  if(cloudReady)try{await cloudReady;}catch{}
  if(observedRevision===0&&!observedCloud?.state&&!allowEmptyCloud){setSharedStatus('La nube está vacía. Migrá primero el export vigente de Monkey Island 7.');return false;}
  const status=await sharedClient().editStatus();if(status.authorized)return true;
  let candidate=sharedPassword.value;
  if(!candidate&& !document.getElementById('runtimeOverlay').hidden)candidate=await requestRuntimePassword();
  if(!candidate){sharedPassword.focus();setSharedStatus('Ingresá la contraseña del juego para editar o guardar.');return false;}
  const result=await sharedClient().checkEditPassword(candidate);sharedPassword.value='';
  if(!result.authorized){setSharedStatus(result.reason==='password_not_configured'?'El servidor todavía no tiene una clave de edición configurada.':'Contraseña incorrecta.');return false;}
  setSharedStatus('Clave validada en este navegador.');return true;
 }
 authorizeSharedEditing=authorizeMi7Edit;
 const uploadedAssets=new Map();
 async function storeAsset(blob){
  return uploadD1Blob(blob,async(bytes,type)=>{
   const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
   if(!uploadedAssets.has(digest))uploadedAssets.set(digest,sharedClient().uploadAsset(bytes,type).catch(error=>{uploadedAssets.delete(digest);throw error;}));
   return uploadedAssets.get(digest);
  });
 }
 async function externalizeAssets(snapshot){
  const checked=new Map();
  const exists=ref=>{
   if(!checked.has(ref))checked.set(ref,fetch(assetUrl(ref.slice(7)),{method:'HEAD',credentials:'same-origin',redirect:'error',cache:'no-store'}).then(r=>r.ok));
   return checked.get(ref);
  };
  const read=(url,encoding,type)=>readProjectAsset(url,{origin:location.origin,encoding,mimeType:type});
  async function convert(value,background=false){
   if(!value||typeof value!=='object')return;
   const keys=['url','assetUrl','sourceUrl'];
   const urlKey=keys.find(key=>typeof value[key]==='string'&&value[key]);
   const localKey=typeof value.assetKey==='string'&&!isD1Ref(value.assetKey)?value.assetKey:null;
   const inline=typeof value.dataUrl==='string'&&value.dataUrl.startsWith('data:');
   let ref=isD1Ref(value.assetRef)?value.assetRef:isD1Ref(value.assetKey)?value.assetKey:null;
   if(ref&&!await exists(ref))ref=null;
   if(inline||localKey||urlKey||ref){
    if(!ref){
     let blob=localKey?await roomBackgroundStore.get(localKey):null;
     if(!blob&&inline)blob=dataUrlBlob(value.dataUrl);
     if(!blob&&urlKey)blob=await read(value[urlKey],value.sourceEncoding,value.type);
     if(!blob)throw new Error('Falta un archivo local para guardar en D1.');
     ref=await storeAsset(blob);
    }
    value.assetRef=ref;
    if(background||'assetKey' in value)value.assetKey=ref;
    if(inline){delete value.dataUrl;value.url=assetUrl(ref.slice(7));}
    if(localKey&&!background&&!urlKey)value.url=assetUrl(ref.slice(7));
    if(urlKey)value[urlKey]=assetUrl(ref.slice(7));
    if(background)value.sourceUrl=assetUrl(ref.slice(7));
    delete value.sourceEncoding;
   }
  }
  for(const room of Object.values(snapshot.game.rooms||{}))for(const bg of room.backgrounds||[])await convert(bg,true);
  for(const character of Object.values(snapshot.game.characters||{})){
   for(const [state,animation] of Object.entries(character.animations||{})){
    if(typeof animation==='string'&&animation){character.animations[state]={url:animation};}
    if(character.animations[state])await convert(character.animations[state]);
   }
  }
  async function visit(value){
   if(Array.isArray(value)){for(const item of value)await visit(item);return;}
   if(!value||typeof value!=='object')return;
   await convert(value);
   for(const child of Object.values(value))await visit(child);
  }
  await visit(snapshot.game);
  return snapshot;
 }
 async function localCounts(){const game=localSharedState().game;return{scenes:Object.keys(game.rooms||{}).length,characters:Object.keys(game.characters||{}).length,inventory:Object.keys(game.inventory||{}).length,dialogues:Object.keys(game.dialogues||{}).length};}
 async function applyCloudSnapshot(snapshot){
  if(!snapshot?.projectNode?.id||!snapshot.game)throw new Error('La revisión Cloudflare está incompleta.');
  const incoming=JSON.parse(JSON.stringify(snapshot));
  const rewrite=async value=>{if(Array.isArray(value)){for(const child of value)await rewrite(child);return;}if(!value||typeof value!=='object')return;for(const key of ['url','assetUrl','sourceUrl'])if(typeof value[key]==='string'&&value.assetRef?.startsWith('sha256:'))value[key]=assetUrl(value.assetRef.slice(7));for(const child of Object.values(value))await rewrite(child);};
  await rewrite(incoming.game);
  for(const room of Object.values(incoming.game.rooms||{}))for(const bg of room.backgrounds||[])if(bg.assetRef?.startsWith('sha256:')){bg.sourceUrl=assetUrl(bg.assetRef.slice(7));bg.assetKey=bg.assetRef;}
  const current=activeSharedGame();if(current)await sharedDrafts.put(`monkeyisland7:backup:${Date.now()}`,{state:localSharedState(),status:'cloud-replaced-local-backup',updatedAt:Date.now()});
  const gameId=incoming.projectNode.id;resources.games??={};resources.games[gameId]=incoming.game;
  const found=findNode(tree,gameId);if(found?.parent){const index=found.parent.children.findIndex(node=>node.id===gameId);found.parent.children[index]=incoming.projectNode;}else{let root=tree.find(node=>node.id==='games');if(!root){root={id:'games',kind:'root',label:'Games',itemType:'game',open:true,children:[]};tree.push(root);}root.children??=[];root.children.push(incoming.projectNode);}
  for(const [roomId,room] of Object.entries(incoming.game.rooms||{}))liveCommittedActionZones.set(gameId+':'+roomId,JSON.stringify(room.actionZones||[]));
  save();treeController.render();renderWorkspace();
 }
 async function refreshCloud({apply=false}={}){
  const latest=await sharedClient().read();
  observedCloud=latest;
  if(apply&&latest.state?.game){
   await applyCloudSnapshot(latest.state);
   observedRevision=latest.revision;
   setSharedStatus(`La nube manda · revisión ${observedRevision} cargada. El estado local previo quedó respaldado.`);
  }else{
   if(apply&&latest.revision===0)observedRevision=0;
   setSharedStatus(`Cloudflare r${latest.revision}${latest.state?'':' · sin migrar'}`);
  }
  return latest;
 }
 async function migratePublished(){
  if(!await authorizeMi7Edit({gameId:'game-2f777638-936f-4a50-94c3-38369f415d19',allowEmptyCloud:true}))return;
  if(observedRevision===null)await refreshCloud();
  if(observedRevision!==0||observedCloud?.state){setSharedStatus('No se migró: la nube ya tiene una revisión. Se conserva como fuente de verdad.');return;}
  if(!confirm('La nube está vacía. Cargar el export vigente de Monkey Island 7 (cuatro escenas) y respaldar la copia local antes de migrarlo?'))return;
  await loadPublishedProject();const local=await localCounts();if(local.scenes!==4)throw new Error('El export vigente no contiene exactamente cuatro escenas.');
  setSharedStatus(`Subiendo assets del export (${local.scenes} escenas) y migrando…`);const state=await externalizeAssets(localSharedState());const result=await sharedClient().migrate(state);
  if(!result.migrated){await refreshCloud({apply:true});setSharedStatus('La nube cambió durante la migración. Se cargó su revisión.');return;}
  observedRevision=result.revision;observedCloud={revision:result.revision,state};setSharedStatus(`Migración remota confirmada · revisión ${result.revision}.`);
 }
 let saveQueue=Promise.resolve(false);
 let conflictRevision=null;
 function commitSharedRevision(options={}){
  if(options?.gameId&&options.gameId!=='game-2f777638-936f-4a50-94c3-38369f415d19')return Promise.resolve(false);
  if(observedRevision===null){setSharedStatus('Cargá primero la revisión de la nube.');return Promise.resolve(false);}
  let local;
  try{local=localSharedState();}catch{return Promise.resolve(false);}
  const run=async()=>{
   if(!await authorizeMi7Edit({gameId:'game-2f777638-936f-4a50-94c3-38369f415d19'}))return false;
   if(observedRevision===null){setSharedStatus('No hay revisión base cargada. Volvé a cargar la revisión de la nube antes de guardar.');return false;}
   if(conflictRevision!==null){setSharedStatus(`Conflicto con r${conflictRevision}. Respaldá y compará los cambios antes de cargar la nube.`);return false;}
   const baseRevision=observedRevision;
   try{
    setSharedStatus('Subiendo assets y guardando en Cloudflare…');
    const state=await externalizeAssets(local),result=await sharedClient().save(state,baseRevision);
    if(result.pending){
     await sharedDrafts.put('monkeyisland7',{state:local,baseRevision,status:'pending-assets',updatedAt:Date.now()});
     setSharedStatus('Sin conexión: borrador pendiente. Cloudflare no confirmó el guardado.');return false;
    }
    if(result.conflict){
     conflictRevision=result.currentRevision;
     await sharedDrafts.put('monkeyisland7',{state:local,baseRevision,status:'conflict',updatedAt:Date.now()});
     setSharedStatus(`Conflicto: Cloudflare está en r${conflictRevision}. El borrador sigue respaldado. Cargá la nube para resolverlo.`);
     return false;
    }
    if(!Number.isSafeInteger(result.revision))throw new Error('Respuesta de guardado inválida');
    observedRevision=result.revision;observedCloud={revision:result.revision,state};
    await sharedDrafts.clear('monkeyisland7');
    setSharedStatus(`Guardado confirmado por Cloudflare · revisión ${result.revision}.`);return true;
   }catch(error){
    try{await sharedDrafts.put('monkeyisland7',{state:local,baseRevision,status:'pending',updatedAt:Date.now()});}catch{}
    setSharedStatus(`Guardado remoto sin confirmar: ${error.message}.`);return false;
   }
  };
  const result=saveQueue.then(run,run);
  saveQueue=result.catch(()=>false);
  return result;
 }
 document.getElementById('sharedSaveAuthorize').addEventListener('click',()=>authorizeMi7Edit({gameId:'game-2f777638-936f-4a50-94c3-38369f415d19'}).catch(error=>setSharedStatus(error.message)));
 document.getElementById('sharedSaveInspect').addEventListener('click',()=>refreshCloud().then(()=>setSharedStatus('Revisión consultada. Usá Aplicar para cargarla y respaldar el estado local.')).catch(error=>setSharedStatus(`No se pudo leer Cloudflare: ${error.message}`)));
 document.getElementById('sharedSaveMigrate').addEventListener('click',()=>migratePublished().catch(error=>setSharedStatus(`Migración rechazada: ${error.message}.`)));
 commitRuntimeChanges=commitSharedRevision;
 document.getElementById('sharedSaveCommit').addEventListener('click',()=>void commitSharedRevision());remoteSaveButton.addEventListener('click',()=>void commitSharedRevision());
 document.getElementById('sharedSaveResume').addEventListener('click',()=>{
  const resume=async()=>{
   try{
    if(!await authorizeMi7Edit({gameId:'game-2f777638-936f-4a50-94c3-38369f415d19'}))return;
    const pending=await sharedDrafts.get('monkeyisland7');
    if(!pending){setSharedStatus('No hay borrador pendiente.');return;}
    const latest=await refreshCloud();
    if(conflictRevision!==null||pending.baseRevision!==observedRevision||pending.baseRevision!==latest.revision){
     setSharedStatus('El borrador y la nube tienen revisiones distintas. El borrador sigue respaldado.');return;
    }
    if(!confirm('Reanudar el borrador pendiente y reemplazar la copia local después de confirmar el guardado remoto?'))return;
    setSharedStatus('Reanudando borrador…');
    const state=await externalizeAssets(pending.state),result=await sharedClient().save(state,pending.baseRevision);
    if(result.pending){setSharedStatus('Todavía sin conexión; el borrador sigue pendiente.');return;}
    if(result.conflict){conflictRevision=result.currentRevision;setSharedStatus('Conflicto al reanudar. El borrador sigue pendiente.');return;}
    if(!Number.isSafeInteger(result.revision))throw new Error('Respuesta de guardado inválida');
    observedRevision=result.revision;observedCloud={revision:result.revision,state};
    await applyCloudSnapshot(state);
    await sharedDrafts.clear('monkeyisland7');
    setSharedStatus(`Borrador confirmado por Cloudflare · revisión ${result.revision}.`);
   }catch(error){setSharedStatus(`No se pudo reanudar: ${error.message}.`);}
  };
  saveQueue=saveQueue.then(resume,resume).catch(()=>false);
 });
 document.getElementById('sharedSaveApply').addEventListener('click',()=>{
  const apply=async()=>{
   try{
    const latest=await refreshCloud();
    if(!latest?.state?.game){setSharedStatus('No hay una revisión leída para aplicar.');return;}
    if(!confirm(`Aplicar la revisión Cloudflare r${latest.revision}? Se exportará primero el proyecto local para recuperar el borrador si hace falta.`))return;
    await saveProjectFile();
    await applyCloudSnapshot(latest.state);observedRevision=latest.revision;conflictRevision=null;
    setSharedStatus(`Revisión Cloudflare r${observedRevision} aplicada.`);
   }catch(error){setSharedStatus(`No se aplicó: ${error.message}.`);}
  };
  saveQueue=saveQueue.then(apply,apply).catch(()=>false);
 });
 cloudReady=refreshCloud({apply:true});void cloudReady.catch(error=>setSharedStatus(`No se pudo leer Cloudflare: ${error.message}. El guardado no está confirmado.`));
 addEventListener('online',()=>setSharedStatus('Conexión restaurada; reanudá el borrador pendiente contra la misma revisión base.'));
}
