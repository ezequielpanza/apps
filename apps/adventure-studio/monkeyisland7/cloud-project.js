const GAME_ID='game-2f777638-936f-4a50-94c3-38369f415d19';
const ROOM_IDS={jail:'room-fb4859dd-12b7-47ed-88ed-f97fa3aefeb4',passage:'room-bb8fb2a8-c231-4022-87c6-d6b6ac099881',quay:'room-muelle-contrabando',customs:'room-aduana-marea'};
const SCENE_KEYS=Object.values(ROOM_IDS);
const BACKGROUND_KEYS={
  [ROOM_IDS.jail]:'monkeyisland7/rooms/calabozo.webp',
  [ROOM_IDS.passage]:'monkeyisland7/rooms/pasadizo.webp',
  [ROOM_IDS.quay]:'monkeyisland7/rooms/muelle-del-contrabando.webp',
  [ROOM_IDS.customs]:'monkeyisland7/rooms/aduana-de-la-marea.webp'
};

export async function loadAuthoritativeProject(url='./monkeyisland7.asproject.json?rev=cloud-authoritative-1'){
  const projectUrl=new URL(url,location.href);
  const response=await fetch(projectUrl.href,{cache:'no-store'});
  if(!response.ok)throw new Error('Cloudflare no pudo entregar el proyecto publicado ('+response.status+').');
  if(response.headers.get('X-AS-Project-Source')==='service-worker-cache')throw new Error('No se pudo confirmar el proyecto con Cloudflare. Conectate y volvé a intentar.');
  const project=await response.json();
  const {game,rooms}=validateProject(project);
  project.sharedRevision=0;
  const remote=await fetch(new URL('/api/v1/games/monkeyisland7/state',location.origin),{cache:'no-store'});
  if(remote.ok){
    const current=await remote.json();
    if(!Number.isSafeInteger(current.revision)||current.revision<0||(current.revision>0&&!current.state))throw new Error('La revisión compartida es inválida.');
    project.sharedRevision=current.revision;
    if(current.state){
      const remoteRooms=validateRemoteSnapshot(current.state);
      applyRemoteSnapshot(project,current.state);
      await validateRemoteBackgrounds(remoteRooms);
      clearLocalLiveEdits();
    }else {
      await validateBackgrounds(project,rooms,projectUrl);
    }
  }else {
    throw new Error('No se pudo leer la revisión compartida de Monkey Island 7 ('+remote.status+').');
  }
  return project;
}
function clearLocalLiveEdits(){
  const exact=new Set([
    'adventureStudioLiveInventarioTreeV1:'+GAME_ID,
    'adventureStudioLiveScenesV1:'+GAME_ID,
    'adventureStudioLiveInventarioV1:'+GAME_ID,
    'adventureStudioLiveDialoguesV1:'+GAME_ID
  ]);
  const prefixes=[
    'adventureStudioLiveWalkAreasV1:'+GAME_ID+':',
    'adventureStudioLiveActionZonesV1:'+GAME_ID+':'
  ];
  try{
    for(let index=localStorage.length-1;index>=0;index--){
      const key=localStorage.key(index);
      if(exact.has(key)||prefixes.some(prefix=>key.startsWith(prefix)))localStorage.removeItem(key);
    }
  }catch{}
}
function validateProject(project){
  if(project?.format!=='adventure-studio-project'||project.version!==1)throw new Error('El export publicado no tiene un formato compatible.');
  const games=project.resources?.games,game=games?.[GAME_ID];
  if(!game||!Array.isArray(project.tree))throw new Error('El export publicado no contiene Monkey Island 7.');
  const rooms=validateGameRooms(game);
  const nodes=[];
  const visit=items=>{for(const node of items||[]){if(!node||typeof node!=='object')continue;nodes.push(node);if(Array.isArray(node.children))visit(node.children);}};
  visit(project.tree);
  if(!nodes.some(node=>node.id===GAME_ID))throw new Error('Falta el nodo del juego publicado.');
  const exportedRooms=new Set(nodes.filter(node=>node.kind==='item'&&node.itemType==='room'&&node.gameId===GAME_ID).map(node=>node.id));
  if(Object.keys(rooms).some(id=>!exportedRooms.has(id))||[...exportedRooms].some(id=>!rooms[id]))throw new Error('El árbol publicado no coincide con las escenas del juego.');
  return{game,rooms};
}

// Scene counts, hotspot IDs and background names may change during Live Edit.
function validateGameRooms(game){
  const rooms=game?.rooms;
  if(!rooms||typeof rooms!=='object'||Array.isArray(rooms))throw new Error('El juego no tiene una colección válida de escenas.');
  for(const [id,room] of Object.entries(rooms)){
    if(!room||typeof room!=='object')throw new Error('Escena inválida '+id+'.');
    if(room.backgrounds!==undefined&&!Array.isArray(room.backgrounds))throw new Error('Fondos inválidos en '+id+'.');
    if(room.actionZones!==undefined&&!Array.isArray(room.actionZones))throw new Error('Acciones inválidas en '+id+'.');
    for(const zone of room.actionZones||[]){
      if(!zone||typeof zone!=='object')throw new Error('Acción inválida en '+id+'.');
      if(zone.actionType==='change-room'&&zone.targetRoomId&&!rooms[zone.targetRoomId])throw new Error('La acción '+zone.id+' apunta a una escena inexistente.');
    }
  }
  return rooms;
}

function validateRemoteSnapshot(snapshot){
  if(snapshot?.gameId!=='monkeyisland7'||snapshot.projectNode?.id!==GAME_ID||snapshot.game?.id!==GAME_ID)throw new Error('La revisión remota no pertenece a Monkey Island 7.');
  return validateGameRooms(snapshot.game);
}

function applyRemoteSnapshot(project,snapshot){
  const node=JSON.parse(JSON.stringify(snapshot.projectNode)),game=JSON.parse(JSON.stringify(snapshot.game));
  const assetUrl=hash=>new URL('/api/v1/games/monkeyisland7/assets/'+hash,location.origin).href;
  const rewrite=value=>{if(Array.isArray(value)){for(const child of value)rewrite(child);return;}if(!value||typeof value!=='object')return;const ref=value.assetRef;if(typeof ref==='string'&&/^sha256:[a-f0-9]{64}$/.test(ref)){const url=assetUrl(ref.slice(7));if(value.assetKey!==undefined)value.assetKey=ref;for(const key of ['url','assetUrl','sourceUrl'])if(key in value||key==='sourceUrl')value[key]=url;}for(const child of Object.values(value))rewrite(child);};
  rewrite(game);
  project.resources.games[GAME_ID]=game;
  const replace=nodes=>{for(let index=0;index<nodes.length;index++){if(nodes[index]?.id===GAME_ID){nodes[index]=node;return true;}if(replace(nodes[index]?.children||[]))return true;}return false;};
  if(!replace(project.tree))throw new Error('No se pudo enlazar el nodo Monkey Island 7 de la revisión remota.');
}

async function validateRemoteBackgrounds(rooms){
  for(const room of Object.values(rooms))for(const background of room.backgrounds||[]){const source=/^sha256:[a-f0-9]{64}$/.test(background.assetRef||'')?new URL('/api/v1/games/monkeyisland7/assets/'+background.assetRef.slice(7),location.origin).href:background.sourceUrl||background.url;if(!source)throw new Error('Un fondo remoto no tiene referencia al objeto.');const response=await fetch(source,{cache:'no-store'});if(!response.ok)throw new Error('Cloudflare no pudo entregar un fondo de la revisión remota.');const blob=URL.createObjectURL(await response.blob());try{await decodeImage(blob,background.name||background.assetKey);}finally{URL.revokeObjectURL(blob);}}
}

async function validateBackgrounds(project,rooms,projectUrl){
  const embedded=new Map((project.assets||[]).map(asset=>[asset.assetKey,asset.dataUrl]));
  for(const room of Object.values(rooms))for(const background of room.backgrounds||[]){
    let source=embedded.get(background.assetKey)||background.sourceUrl||background.url;
    if(!source)throw new Error('El fondo '+(background.name||background.assetKey||room.id)+' no tiene un recurso publicado.');
    source=new URL(source,projectUrl).href;
    await decodeImage(source,background.name||background.assetKey||'fondo');
  }
}

function decodeImage(source,label){
  if(typeof createImageBitmap==='function')return fetch(source).then(response=>{if(!response.ok)throw new Error('No se pudo leer el fondo '+label+'.');return response.blob();}).then(blob=>createImageBitmap(blob)).then(image=>{const valid=image.width>0&&image.height>0;image.close?.();if(!valid)throw new Error('El fondo '+label+' no se pudo decodificar.');});
  return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>image.naturalWidth&&image.naturalHeight?resolve():reject(new Error('El fondo '+label+' no se pudo decodificar.'));image.onerror=()=>reject(new Error('El fondo '+label+' no se pudo decodificar.'));image.src=source;});
}
