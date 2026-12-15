const GAME_ID='game-2f777638-936f-4a50-94c3-38369f415d19';
const ROOM_IDS={jail:'room-fb4859dd-12b7-47ed-88ed-f97fa3aefeb4',passage:'room-bb8fb2a8-c231-4022-87c6-d6b6ac099881',quay:'room-muelle-contrabando',customs:'room-aduana-marea'};
const SCENE_KEYS=Object.values(ROOM_IDS);
import { sharedSaveEnabled } from '../shared-save/client.js';
const BACKGROUND_KEYS={
  [ROOM_IDS.jail]:'monkeyisland7/rooms/calabozo.webp',
  [ROOM_IDS.passage]:'monkeyisland7/rooms/pasadizo.webp',
  [ROOM_IDS.quay]:'monkeyisland7/rooms/muelle-del-contrabando.webp',
  [ROOM_IDS.customs]:'monkeyisland7/rooms/aduana-de-la-marea.webp'
};

export async function loadAuthoritativeProject(url='./monkeyisland7.asproject.json?rev=cloud-authoritative-1'){
  const preview=sharedSaveEnabled();
  let current=null;
  if(preview){
    const remote=await fetch(new URL('/api/v1/games/monkeyisland7/state',location.origin),{cache:'no-store'});
    if(!remote.ok)throw new Error('No se pudo leer la revisión compartida de Monkey Island 7 ('+remote.status+').');
    current=await remote.json();
    if(current?.gameId!=='monkeyisland7')throw new Error('Cloudflare devolvió una revisión de otro juego.');
    if(current.state){
      const remoteRooms=validateRemoteSnapshot(current.state);
      const node=JSON.parse(JSON.stringify(current.state.projectNode));
      const game=JSON.parse(JSON.stringify(current.state.game));
      const project={format:'adventure-studio-project',version:1,name:'Monkey Island 7',tree:[{id:'games',kind:'root',label:'Games',itemType:'game',open:true,children:[node]}],resources:{games:{[GAME_ID]:game}},assets:[]};
      project.sharedRevision=Number.isSafeInteger(current.revision)?current.revision:0;
      applyRemoteSnapshot(project,current.state);
      await validateRemoteBackgrounds(remoteRooms);
      clearLegacyMi7LocalStorage();
      return project;
    }
    if(current.revision!==0)throw new Error('La revisión compartida está incompleta; no se usará una copia local.');
  }

  const projectUrl=new URL(url,location.href);
  const response=await fetch(projectUrl.href,{cache:'no-store'});
  if(!response.ok)throw new Error('Cloudflare no pudo entregar el proyecto publicado ('+response.status+').');
  if(response.headers.get('X-AS-Project-Source')==='service-worker-cache')throw new Error('No se pudo confirmar el proyecto con Cloudflare. Conectate y volvé a intentar.');
  const project=await response.json();
  const {game,rooms}=validateProject(project);
  await validateBackgrounds(project,rooms,projectUrl);
  clearLegacyMi7LocalStorage();
  project.sharedRevision=0;
  project.sharedRevision=0;
  if(!preview){
    const remote=await fetch(new URL('/api/v1/games/monkeyisland7/state',location.origin),{cache:'no-store'});
    if(remote.ok){
      const current=await remote.json();
      project.sharedRevision=Number.isSafeInteger(current.revision)?current.revision:0;
      if(current.state){
        const remoteRooms=validateRemoteSnapshot(current.state);
        applyRemoteSnapshot(project,current.state);
        await validateRemoteBackgrounds(remoteRooms);
      }
    }else if(remote.status!==404){
      throw new Error('No se pudo leer la revisión compartida de Monkey Island 7 ('+remote.status+').');
    }
  }
  return project;
}

function clearLegacyMi7LocalStorage(){
  const storage=globalThis.localStorage;
  if(!storage)return;
  const roomPrefixes=[
    'adventureStudioLiveActionZonesV1:'+GAME_ID+':',
    'adventureStudioLiveWalkAreasV1:'+GAME_ID+':'
  ];
  const exactKeys=[
    'adventureStudioLiveScenesV1:'+GAME_ID,
    'adventureStudioLiveInventarioTreeV1:'+GAME_ID,
    'adventureStudioLiveInventarioV1:'+GAME_ID,
    'adventureStudioLiveDialoguesV1:'+GAME_ID
  ];
  for(let index=storage.length-1;index>=0;index--){
    const key=storage.key(index);
    if(exactKeys.includes(key)||roomPrefixes.some(prefix=>key?.startsWith(prefix)))storage.removeItem(key);
  }
}

function validateProject(project){
  if(project?.format!=='adventure-studio-project'||project.version!==1)throw new Error('El export publicado no tiene un formato compatible.');
  const games=project.resources?.games;
  const game=games?.[GAME_ID];
  if(!game||Object.keys(games).length!==1)throw new Error('El export publicado no corresponde únicamente a Monkey Island 7.');
  const rooms=game.rooms;
  if(!rooms||SCENE_KEYS.some(id=>!rooms[id])||Object.keys(rooms).length!==SCENE_KEYS.length)throw new Error('El export publicado no contiene las cuatro escenas vigentes.');
  const nodes=[];
  const visit=items=>{for(const node of items||[]){nodes.push(node);if(Array.isArray(node.children))visit(node.children);}};
  visit(project.tree);
  const exportedRooms=new Set(nodes.filter(node=>node?.kind==='item'&&node.itemType==='room'&&node.gameId===GAME_ID).map(node=>node.id));
  if(SCENE_KEYS.some(id=>!exportedRooms.has(id))||exportedRooms.size!==SCENE_KEYS.length)throw new Error('El árbol publicado no coincide con las cuatro escenas del juego.');

  for(const[roomId,assetKey]of Object.entries(BACKGROUND_KEYS)){
    const room=rooms[roomId],background=(room.backgrounds||[]).find(item=>item.assetKey===assetKey);
    if(!background)throw new Error('Falta un fondo publicado para la escena '+roomId+'.');
    const embedded=(project.assets||[]).some(asset=>asset.assetKey===assetKey&&typeof asset.dataUrl==='string'&&asset.dataUrl.startsWith('data:'));
    if(!embedded&&!background.sourceUrl)throw new Error('El fondo '+assetKey+' no tiene un recurso publicado.');
  }

  const expected=[
    [ROOM_IDS.jail,'action-exit-jail-gate',ROOM_IDS.passage],
    [ROOM_IDS.passage,'action-return-moon-arch',ROOM_IDS.jail],
    [ROOM_IDS.passage,'action-exit-quay',ROOM_IDS.quay],
    [ROOM_IDS.quay,'action-return-passage',ROOM_IDS.passage],
    [ROOM_IDS.quay,'action-enter-customs',ROOM_IDS.customs],
    [ROOM_IDS.customs,'action-return-quay',ROOM_IDS.quay]
  ];
  for(const[roomId,zoneId,targetId]of expected){
    const zone=(rooms[roomId].actionZones||[]).find(item=>item.id===zoneId);
    if(!zone||zone.actionType!=='change-room'||zone.targetRoomId!==targetId||!Array.isArray(zone.points)||zone.points.length<3)throw new Error('El enlace '+zoneId+' no está completo en el export.');
    if(zone.targetHotspotId&&!((rooms[targetId].actionZones||[]).some(item=>item.id===zone.targetHotspotId)))throw new Error('El retorno '+zoneId+' apunta a una zona inexistente.');
  }
  const passageExit=rooms[ROOM_IDS.passage].actionZones.find(item=>item.id==='action-exit-quay');
  if(passageExit.trigger!=='click-walk'||passageExit.clickBehavior!=='walk-to'||passageExit.targetHotspotId!=='action-return-passage')throw new Error('El acceso caminable al Muelle no está en el export publicado.');
  return{game,rooms};
}

function validateRemoteSnapshot(snapshot){
  if(snapshot?.gameId!=='monkeyisland7'||snapshot.projectNode?.id!==GAME_ID||snapshot.game?.id!==GAME_ID)throw new Error('La revisión remota no pertenece a Monkey Island 7.');
  const rooms=snapshot.game.rooms;
  if(!rooms||SCENE_KEYS.some(id=>!rooms[id])||Object.keys(rooms).length!==SCENE_KEYS.length)throw new Error('La revisión remota no conserva las cuatro escenas.');
  const expected=[
    [ROOM_IDS.jail,'action-exit-jail-gate',ROOM_IDS.passage],
    [ROOM_IDS.passage,'action-return-moon-arch',ROOM_IDS.jail],
    [ROOM_IDS.passage,'action-exit-quay',ROOM_IDS.quay],
    [ROOM_IDS.quay,'action-return-passage',ROOM_IDS.passage],
    [ROOM_IDS.quay,'action-enter-customs',ROOM_IDS.customs],
    [ROOM_IDS.customs,'action-return-quay',ROOM_IDS.quay]
  ];
  for(const[roomId,zoneId,targetId]of expected){const zone=(rooms[roomId].actionZones||[]).find(item=>item.id===zoneId);if(!zone||zone.actionType!=='change-room'||zone.targetRoomId!==targetId||!Array.isArray(zone.points)||zone.points.length<3)throw new Error('La revisión remota perdió el enlace '+zoneId+'.');}
  const exit=rooms[ROOM_IDS.passage].actionZones.find(item=>item.id==='action-exit-quay');
  if(exit.trigger!=='click-walk'||exit.clickBehavior!=='walk-to'||exit.targetHotspotId!=='action-return-passage')throw new Error('La revisión remota perdió la salida caminable del Pasadizo.');
  for(const room of Object.values(rooms))if(!Array.isArray(room.backgrounds)||!room.backgrounds.length)throw new Error('Una escena remota no tiene fondo.');
  return rooms;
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
  for(const room of Object.values(rooms))for(const background of room.backgrounds||[]){const source=background.sourceUrl||background.url;if(!source)throw new Error('Un fondo remoto no tiene referencia al objeto.');const response=await fetch(source,{cache:'no-store'});if(!response.ok)throw new Error('Cloudflare no pudo entregar un fondo de la revisión remota.');const blob=URL.createObjectURL(await response.blob());try{await decodeImage(blob,background.name||background.assetKey);}finally{URL.revokeObjectURL(blob);}}
}

async function validateBackgrounds(project,rooms,projectUrl){
  const embedded=new Map((project.assets||[]).map(asset=>[asset.assetKey,asset.dataUrl]));
  for(const[roomId,assetKey]of Object.entries(BACKGROUND_KEYS)){
    const background=rooms[roomId].backgrounds.find(item=>item.assetKey===assetKey);
    let source=embedded.get(assetKey);
    if(!source&&background.sourceUrl){
      const remoteUrl=new URL(background.sourceUrl,projectUrl);
      remoteUrl.searchParams.set('rev','cloud-authoritative-1');
      const assetResponse=await fetch(remoteUrl.href,{cache:'no-store'});
      if(!assetResponse.ok)throw new Error('Cloudflare no pudo entregar el fondo '+assetKey+'.');
      source=URL.createObjectURL(await assetResponse.blob());
    }
    if(!source)throw new Error('No se pudo validar el fondo '+assetKey+'.');
    try{await decodeImage(source,assetKey);}finally{if(source.startsWith('blob:'))URL.revokeObjectURL(source);}
  }
}

function decodeImage(source,label){
  if(typeof createImageBitmap==='function')return fetch(source).then(response=>{if(!response.ok)throw new Error('No se pudo leer el fondo '+label+'.');return response.blob();}).then(blob=>createImageBitmap(blob)).then(image=>{const valid=image.width>0&&image.height>0;image.close?.();if(!valid)throw new Error('El fondo '+label+' no se pudo decodificar.');});
  return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>image.naturalWidth&&image.naturalHeight?resolve():reject(new Error('El fondo '+label+' no se pudo decodificar.'));image.onerror=()=>reject(new Error('El fondo '+label+' no se pudo decodificar.'));image.src=source;});
}
