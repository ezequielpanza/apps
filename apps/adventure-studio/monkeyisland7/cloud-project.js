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
  await validateBackgrounds(project,rooms,projectUrl);
  clearLocalLiveEdits(game.id);
  return project;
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
    const embedded=(project.assets||[]).some(asset=>asset.assetKey===assetKey&&typeof asset.dataUrl==='string'&&asset.dataUrl.startsWith('data:image/'));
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

function clearLocalLiveEdits(gameId){
  const exact=new Set([
    'adventureStudioLiveInventarioTreeV1:'+gameId,
    'adventureStudioLiveScenesV1:'+gameId,
    'adventureStudioLiveInventarioV1:'+gameId,
    'adventureStudioLiveDialoguesV1:'+gameId
  ]);
  const scopedPrefixes=[
    'adventureStudioLiveWalkAreasV1:'+gameId+':',
    'adventureStudioLiveActionZonesV1:'+gameId+':'
  ];
  try{
    for(let index=localStorage.length-1;index>=0;index--){
      const key=localStorage.key(index);
      if(exact.has(key)||scopedPrefixes.some(prefix=>key.startsWith(prefix)))localStorage.removeItem(key);
    }
  }catch{}
}
