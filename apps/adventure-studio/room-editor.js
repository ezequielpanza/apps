import{ensureResource,uid}from'./project-model.js?v=scene-2';

const SCALE_MODES=new Set(['original','fit-width','fit-height','fit-inside','fill','custom']);

export function createRoomEditor({els,getTree,getActiveNode,getActiveGameResource,getResources,save,renderWorkspace,assets,onCreateDialogue=()=>null}){
  let imageUrl=null;
  let editorZoom=100;
  let centerViewportPending=true;
  let dragState=null;
  let drawingWalkArea=false;
  let draftWalkPoints=[];
  let drawingActionZone=false;
  let draftActionPoints=[];
  let selectedActionZoneId=null;

  const activeRoomContext=()=>{const node=getActiveNode();if(node?.itemType!=='room')return null;return{node,resource:ensureResource(getResources(),node),game:getActiveGameResource()};};
  const defaultBackground=room=>room?.backgrounds.find(bg=>bg.id===room.defaultBackgroundId)||room?.backgrounds[0]||null;
  function roomNodes(gameId){const result=[];const visit=nodes=>{for(const node of nodes||[]){if(node.kind==='item'&&node.itemType==='room'&&node.gameId===gameId)result.push(node);if(Array.isArray(node.children))visit(node.children);}};visit(getTree?.()||[]);return result;}
  function dialogueOptions(gameId){const result=new Map(),visit=nodes=>{for(const node of nodes||[]){if(node.kind==='item'&&node.itemType==='dialogue'&&node.gameId===gameId)result.set(node.id,node.label||node.name||'Diálogo');if(Array.isArray(node.children))visit(node.children);}};visit(getTree?.()||[]);for(const[id,item]of Object.entries(getResources()?.games?.[gameId]?.dialogues||{}))if(!result.has(id))result.set(id,item.name||'Diálogo');return Array.from(result,([id,label])=>({id,label}));}
  function actionZones(room){room.actionZones=Array.isArray(room.actionZones)?room.actionZones:[];return room.actionZones;}
  function activationMode(zone){if(zone?.trigger==='enter')return'enter';if(zone?.trigger==='click-instant')return'click-instant';if(zone?.trigger==='click-walk')return'click-walk';return zone?.clickBehavior==='instant'?'click-instant':'click-walk';}
  function syncActionInspector(room,node){const zones=actionZones(room);if(!zones.some(zone=>zone.id===selectedActionZoneId))selectedActionZoneId=zones[0]?.id||null;const setOptions=(select,items,placeholder,value)=>{select.replaceChildren();const first=document.createElement('option');first.value='';first.textContent=placeholder;select.append(first);for(const item of items){const option=document.createElement('option');option.value=item.id;option.textContent=item.label;select.append(option);}select.value=items.some(item=>item.id===value)?value:'';};setOptions(els.roomActionZoneSelect,zones.map((zone,index)=>({id:zone.id,label:zone.name||'Action zone '+(index+1)})),'Select an action zone',selectedActionZoneId);const selected=zones.find(zone=>zone.id===selectedActionZoneId)||null;setOptions(els.roomActionZoneTargetRoom,roomNodes(node?.gameId).filter(item=>item.id!==node?.id).map(item=>({id:item.id,label:item.label})),'Elegir una Escena',selected?.targetRoomId||'');const dialogueItems=dialogueOptions(node?.gameId);dialogueItems.push({id:'__new_dialogue__',label:'Nuevo Diálogo'});setOptions(els.roomActionZoneDialogue,dialogueItems,'Elegir Diálogo',selected?.dialogueId||'');els.roomActionZoneDialogueWrap.hidden=els.roomActionZoneActionType.value!=='talk';els.roomActionZoneDialogue.disabled=!selected||els.roomActionZoneActionType.value!=='talk';els.roomActionZoneName.value=selected?.name||'';els.roomActionZoneActionType.value=selected?.actionType==='inventory'?'inventory':(selected?.actionType==='scene'||selected?.actionType==='change-room'||selected?.targetRoomId?'scene':'talk');els.roomActionZoneTrigger.value=selected?activationMode(selected):'click-walk';els.roomActionZoneSelect.disabled=!zones.length;els.roomActionZoneName.disabled=!selected;els.roomActionZoneTrigger.disabled=!selected;els.roomActionZoneActionType.disabled=!selected;els.roomActionZoneTargetRoom.disabled=!selected||els.roomActionZoneActionType.value!=='scene';els.deleteRoomActionZoneButton.disabled=!selected;els.actionZoneCount.textContent=zones.length+' action zone'+(zones.length===1?'':'s');}
  function syncDepthScaling(room){const depth=room.depthScaling||(room.depthScaling={enabled:false,farScale:.55,nearScale:1.2});els.roomDepthScalingEnabled.checked=Boolean(depth.enabled);els.roomFarScaleInput.value=trimNumber((Number(depth.farScale)||.55)*100);els.roomNearScaleInput.value=trimNumber((Number(depth.nearScale)||1.2)*100);els.roomFarScaleInput.disabled=!depth.enabled;els.roomNearScaleInput.disabled=!depth.enabled;}

  const release=()=>{if(imageUrl){URL.revokeObjectURL(imageUrl);imageUrl=null;}};

  function viewport(game){return{width:Number(game?.settings?.width)||1920,height:Number(game?.settings?.height)||1080};}
  function normalizeTransform(bg){
    if(!bg)return null;
    if(!SCALE_MODES.has(bg.scaleMode))bg.scaleMode=bg.scaleMode==='fit'?'fit-inside':'custom';
    if(!Number.isFinite(Number(bg.scale))||Number(bg.scale)<=0)bg.scale=Math.max(.01,(Number(bg.zoom)||100)/100);
    if(!Number.isFinite(Number(bg.initialX)))bg.initialX=0;
    if(!Number.isFinite(Number(bg.initialY)))bg.initialY=0;
    delete bg.zoom;
    return bg;
  }
  function automaticScale(bg,game){
    const view=viewport(game),width=Math.max(1,Number(bg.width)||1),height=Math.max(1,Number(bg.height)||1);
    if(bg.scaleMode==='original')return 1;
    if(bg.scaleMode==='fit-width')return Math.max(view.width/width,view.height/height);
    if(bg.scaleMode==='fit-height')return Math.max(view.height/height,view.width/width);
    if(bg.scaleMode==='fit-inside')return Math.min(view.width/width,view.height/height);
    if(bg.scaleMode==='fill')return Math.max(view.width/width,view.height/height);
    return Math.max(.01,Number(bg.scale)||1);
  }
  function resolveScale(bg,game){normalizeTransform(bg);const scale=automaticScale(bg,game);if(bg.scaleMode!=='custom')bg.scale=scale;return scale;}
  function dragAxes(mode){
    if(mode==='fit-height')return{x:true,y:false};
    if(mode==='fit-width')return{x:false,y:true};
    return{x:true,y:true};
  }
  function constrainPosition(bg,game,x,y){
    const view=viewport(game),scale=resolveScale(bg,game);
    const imageWidth=Math.max(0,Number(bg.width)||0)*scale;
    const imageHeight=Math.max(0,Number(bg.height)||0)*scale;
    const minX=Math.min(0,view.width-imageWidth),maxX=0;
    const minY=Math.min(0,view.height-imageHeight),maxY=0;
    const axes=dragAxes(bg.scaleMode);
    let nextX=axes.x?clamp(Number(x)||0,minX,maxX):0;
    let nextY=axes.y?clamp(Number(y)||0,minY,maxY):0;
    if(imageWidth<=view.width)nextX=0;
    if(imageHeight<=view.height)nextY=0;
    return{x:trimNumber(nextX),y:trimNumber(nextY)};
  }
  function enforceTransform(bg,game){const position=constrainPosition(bg,game,bg.initialX,bg.initialY);bg.initialX=position.x;bg.initialY=position.y;return position;}
  function syncInspector(bg,game){
    const scale=resolveScale(bg,game),view=viewport(game),axes=dragAxes(bg.scaleMode);
    enforceTransform(bg,game);
    els.roomScaleMode.value=bg.scaleMode;
    els.roomScaleInput.value=trimNumber(scale*100);
    els.roomScaleInput.disabled=bg.scaleMode!=='custom';
    els.roomInitialXInput.value=trimNumber(bg.initialX);
    els.roomInitialYInput.value=trimNumber(bg.initialY);
    els.roomInitialXInput.disabled=!axes.x;
    els.roomInitialYInput.disabled=!axes.y;
    const lockText=bg.scaleMode==='fit-height'?' Horizontal drag only.':bg.scaleMode==='fit-width'?' Vertical drag only.':'';
    els.roomTransformHelp.textContent=`Game viewport ${view.width} × ${view.height}. Rendered size ${Math.round(bg.width*scale)} × ${Math.round(bg.height*scale)}.${lockText}`;
  }
  function setGuideVisibility(){
    const showViewport=els.showViewportToggle.checked;
    const showImageBounds=els.showImageBoundsToggle.checked;
    els.roomViewportFrame.hidden=!showViewport;
    els.roomViewportMask.hidden=!showViewport;
    els.roomOriginMarker.hidden=!showViewport;
    els.roomBackgroundBounds.classList.toggle('hide-bounds',!showImageBounds);
  }
  function layoutScene(bg,game){
    enforceTransform(bg,game);
    const view=viewport(game),scale=resolveScale(bg,game),factor=editorZoom/100;
    const viewportWidth=view.width*factor,viewportHeight=view.height*factor;
    const imageWidth=bg.width*scale*factor,imageHeight=bg.height*scale*factor;
    const imageX=bg.initialX*factor,imageY=bg.initialY*factor;
    const minX=Math.min(0,imageX),minY=Math.min(0,imageY);
    const maxX=Math.max(viewportWidth,imageX+imageWidth),maxY=Math.max(viewportHeight,imageY+imageHeight);
    const pad=56;
    const sceneWidth=maxX-minX+pad*2,sceneHeight=maxY-minY+pad*2;
    const originX=pad-minX,originY=pad-minY;

    els.roomScene.style.width=`${sceneWidth}px`;
    els.roomScene.style.height=`${sceneHeight}px`;
    els.roomViewportFrame.style.left=`${originX}px`;
    els.roomViewportFrame.style.top=`${originY}px`;
    els.roomViewportFrame.style.width=`${viewportWidth}px`;
    els.roomViewportFrame.style.height=`${viewportHeight}px`;
    els.roomViewportLabel.textContent=`Viewport ${view.width} × ${view.height}`;

    els.roomViewportMask.style.left=`${originX}px`;
    els.roomViewportMask.style.top=`${originY}px`;
    els.roomViewportMask.style.width=`${viewportWidth}px`;
    els.roomViewportMask.style.height=`${viewportHeight}px`;
    els.roomViewportMask.style.boxShadow='0 0 0 99999px rgba(3,5,8,.58)';

    els.roomOriginMarker.style.left=`${originX}px`;
    els.roomOriginMarker.style.top=`${originY}px`;

    els.roomBackgroundBounds.style.left=`${originX+imageX}px`;
    els.roomBackgroundBounds.style.top=`${originY+imageY}px`;
    els.roomBackgroundBounds.style.width=`${imageWidth}px`;
    els.roomBackgroundBounds.style.height=`${imageHeight}px`;
    els.roomBackgroundBoundsLabel.textContent=`Background ${bg.width} × ${bg.height}`;
    els.roomWalkAreaLayer.setAttribute('viewBox',`0 0 ${view.width} ${view.height}`);
    els.roomWalkAreaLayer.style.left=`${originX}px`;els.roomWalkAreaLayer.style.top=`${originY}px`;els.roomWalkAreaLayer.style.width=`${viewportWidth}px`;els.roomWalkAreaLayer.style.height=`${viewportHeight}px`;

    els.roomBackgroundImage.style.width='100%';
    els.roomBackgroundImage.style.height='100%';
    els.roomBackgroundImage.style.transform='none';
    setGuideVisibility();
  }
  function centerViewportInEditor(){
    const shell=els.roomCanvasShell,frame=els.roomViewportFrame;
    if(!shell||!frame||frame.hidden)return;
    const left=frame.offsetLeft+frame.offsetWidth/2-shell.clientWidth/2;
    const top=frame.offsetTop+frame.offsetHeight/2-shell.clientHeight/2;
    shell.scrollTo({left:Math.max(0,left),top:Math.max(0,top),behavior:'auto'});
  }
  function scheduleViewportCenter(){requestAnimationFrame(()=>requestAnimationFrame(centerViewportInEditor));}

  async function render(room){
    const current=activeRoomContext(),bg=defaultBackground(room),game=current?.game;
    syncDepthScaling(current?.resource||room);if(current)syncActionInspector(current.resource,current.node);
    els.roomZoomRange.value=editorZoom;
    els.roomZoomOutput.textContent=`${editorZoom}%`;
    els.roomImageName.value=bg?.name||'None';
    els.roomImageWidth.value=bg?.width||'—';
    els.roomImageHeight.value=bg?.height||'—';
    if(!bg){release();els.roomCanvasEmpty.hidden=false;els.roomCanvasStage.hidden=true;els.roomScaleMode.disabled=true;els.roomScaleInput.disabled=true;els.roomInitialXInput.disabled=true;els.roomInitialYInput.disabled=true;els.roomTransformHelp.textContent='Background transform in game coordinates.';return;}
    els.roomScaleMode.disabled=false;
    normalizeTransform(bg);syncInspector(bg,game);
    const blob=await assets.get(bg.assetKey,bg.sourceUrl,bg.sourceEncoding,bg.type);
    if(!blob){release();els.roomCanvasEmpty.hidden=false;els.roomCanvasStage.hidden=true;return;}
    release();
    imageUrl=URL.createObjectURL(blob);
    els.roomBackgroundImage.src=imageUrl;
    layoutScene(bg,game);
    renderWalkAreas(current.resource);
    els.roomCanvasEmpty.hidden=true;
    els.roomCanvasStage.hidden=false;
    if(centerViewportPending){centerViewportPending=false;scheduleViewportCenter();}
  }

  async function addDefaultBackground(file){
    const current=activeRoomContext();if(!current||!file)return;
    const dims=await readDimensions(file),id=uid('background'),assetKey=`${current.node.gameId}:${current.node.id}:background:${id}`;
    await assets.put(assetKey,file);
    const bg={id,name:stripExtension(file.name)||'Background',assetKey,width:dims.width,height:dims.height,type:file.type,size:file.size,scaleMode:'original',scale:1,initialX:0,initialY:0};
    current.resource.backgrounds.push(bg);
    if(!current.resource.defaultBackgroundId)current.resource.defaultBackgroundId=id;
    enforceTransform(bg,current.game);
    centerViewportPending=true;
    save();await renderWorkspace();
  }

  async function replaceDefault(file){
    const current=activeRoomContext(),bg=defaultBackground(current?.resource);if(!current||!bg||!file)return;
    const dims=await readDimensions(file);
    await assets.put(bg.assetKey,file);
    bg.name=stripExtension(file.name)||bg.name;
    bg.width=dims.width;bg.height=dims.height;bg.type=file.type;bg.size=file.size;
    delete bg.sourceUrl;delete bg.sourceEncoding;
    normalizeTransform(bg);resolveScale(bg,current.game);enforceTransform(bg,current.game);
    centerViewportPending=true;
    save();await renderWorkspace();
  }

  function setEditorZoom(value){editorZoom=Math.max(10,Math.min(300,Number(value)||100));const current=activeRoomContext();if(current)render(current.resource);}
  function fitEditorView(){const current=activeRoomContext(),bg=defaultBackground(current?.resource);if(!current||!bg)return;enforceTransform(bg,current.game);const view=viewport(current.game),scale=resolveScale(bg,current.game),box=els.roomCanvasShell.getBoundingClientRect();const minX=Math.min(0,bg.initialX),minY=Math.min(0,bg.initialY),maxX=Math.max(view.width,bg.initialX+bg.width*scale),maxY=Math.max(view.height,bg.initialY+bg.height*scale);const sceneWidth=maxX-minX,sceneHeight=maxY-minY;const value=Math.min((box.width-112)/Math.max(1,sceneWidth),(box.height-112)/Math.max(1,sceneHeight))*100;editorZoom=Math.max(10,Math.min(300,Math.floor(value/5)*5));centerViewportPending=true;render(current.resource);}
  function setScaleMode(mode){const current=activeRoomContext(),bg=defaultBackground(current?.resource);if(!current||!bg||!SCALE_MODES.has(mode))return;normalizeTransform(bg);bg.scaleMode=mode;resolveScale(bg,current.game);enforceTransform(bg,current.game);save();render(current.resource);}
  function setCustomScale(value){const current=activeRoomContext(),bg=defaultBackground(current?.resource);if(!current||!bg)return;normalizeTransform(bg);bg.scaleMode='custom';bg.scale=Math.max(.01,Math.min(10,(Number(value)||100)/100));enforceTransform(bg,current.game);save();render(current.resource);}
  function setInitialPosition(axis,value){const current=activeRoomContext(),bg=defaultBackground(current?.resource);if(!current||!bg)return;normalizeTransform(bg);const axes=dragAxes(bg.scaleMode);if(axis==='initialX'&&!axes.x||axis==='initialY'&&!axes.y){syncInspector(bg,current.game);return;}const position=constrainPosition(bg,current.game,axis==='initialX'?value:bg.initialX,axis==='initialY'?value:bg.initialY);bg.initialX=position.x;bg.initialY=position.y;save();render(current.resource);}
  async function removeDefault(){const current=activeRoomContext(),bg=defaultBackground(current?.resource);if(!current||!bg)return;await assets.remove(bg.assetKey);current.resource.backgrounds=current.resource.backgrounds.filter(item=>item.id!==bg.id);current.resource.defaultBackgroundId=current.resource.backgrounds[0]?.id||null;centerViewportPending=true;save();renderWorkspace();}

  function beginBackgroundDrag(event){
    if(event.button!==0)return;
    const current=activeRoomContext(),bg=defaultBackground(current?.resource);if(!current||!bg)return;
    event.preventDefault();
    enforceTransform(bg,current.game);
    const factor=editorZoom/100,axes=dragAxes(bg.scaleMode);
    dragState={pointerId:event.pointerId,current,bg,factor,axes,startClientX:event.clientX,startClientY:event.clientY,startInitialX:Number(bg.initialX)||0,startInitialY:Number(bg.initialY)||0};
    els.roomBackgroundBounds.classList.add('dragging');
    els.roomBackgroundBounds.setPointerCapture?.(event.pointerId);
  }
  function moveBackgroundDrag(event){
    if(!dragState||event.pointerId!==dragState.pointerId)return;
    const dx=dragState.axes.x?(event.clientX-dragState.startClientX)/dragState.factor:0;
    const dy=dragState.axes.y?(event.clientY-dragState.startClientY)/dragState.factor:0;
    const position=constrainPosition(dragState.bg,dragState.current.game,dragState.startInitialX+dx,dragState.startInitialY+dy);
    dragState.preview=position;
    const factor=dragState.factor;
    const viewLeft=parseFloat(els.roomViewportFrame.style.left)||0;
    const viewTop=parseFloat(els.roomViewportFrame.style.top)||0;
    els.roomBackgroundBounds.style.left=`${viewLeft+position.x*factor}px`;
    els.roomBackgroundBounds.style.top=`${viewTop+position.y*factor}px`;
    els.roomInitialXInput.value=position.x;
    els.roomInitialYInput.value=position.y;
  }
  function endBackgroundDrag(event){
    if(!dragState||event.pointerId!==dragState.pointerId)return;
    const state=dragState,position=state.preview||constrainPosition(state.bg,state.current.game,state.startInitialX,state.startInitialY);
    dragState=null;
    state.bg.initialX=position.x;
    state.bg.initialY=position.y;
    els.roomBackgroundBounds.classList.remove('dragging');
    try{els.roomBackgroundBounds.releasePointerCapture?.(event.pointerId);}catch{}
    centerViewportPending=true;
    save();render(state.current.resource);
  }


  function renderWalkAreas(room){
    const areas=Array.isArray(room?.walkAreas)?room.walkAreas:[],zones=actionZones(room),esc=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    const shapes=areas.map((area,index)=>{const points=(area.points||[]).map(p=>Number(p.x)+','+Number(p.y)).join(' ');return points?'<polygon points="'+points+'"/><text x="'+(area.points[0].x+14)+'" y="'+(area.points[0].y-12)+'">'+esc(area.name||'Walk area '+(index+1))+'</text>':'';}).join('');
    const zoneShapes=zones.map((zone,index)=>{const points=(zone.points||[]).map(p=>Number(p.x)+','+Number(p.y)).join(' ');return points?'<polygon class="action-zone" points="'+points+'"/><text class="action-zone-label" x="'+(zone.points[0].x+10)+'" y="'+(zone.points[0].y-10)+'">'+esc(zone.name||'Action zone '+(index+1))+'</text>':'';}).join('');
    const draftPoints=drawingActionZone?draftActionPoints:draftWalkPoints,draft=draftPoints.map(p=>p.x+','+p.y).join(' '),draftShape=draftPoints.length?'<polyline class="'+(drawingActionZone?'action-zone-draft':'walk-area-draft')+'" points="'+draft+'"/>'+draftPoints.map(p=>'<circle class="walk-area-point" cx="'+p.x+'" cy="'+p.y+'" r="9"/>').join(''):'';
    els.roomWalkAreaLayer.innerHTML=shapes+zoneShapes+draftShape;els.roomWalkAreaLayer.classList.toggle('drawing',drawingWalkArea||drawingActionZone);els.walkAreaCount.textContent=areas.length+' walk area'+(areas.length===1?'':'s');els.actionZoneCount.textContent=zones.length+' action zone'+(zones.length===1?'':'s');
  }
  function beginWalkArea(){const current=activeRoomContext();if(!current||!defaultBackground(current.resource)){alert('Add a background before drawing a walk area.');return;}drawingWalkArea=true;drawingActionZone=false;draftWalkPoints=[];els.finishWalkAreaButton.hidden=false;els.finishActionZoneButton.hidden=true;els.cancelWalkAreaButton.hidden=false;els.cancelActionZoneButton.hidden=true;els.drawWalkAreaButton.classList.add('active');els.drawActionZoneButton.classList.remove('active');renderWalkAreas(current.resource);}
  function finishWalkArea(){const current=activeRoomContext();if(!current||draftWalkPoints.length<3){alert('Add at least three points to close a walk area.');return;}const name=prompt('Walk area name','Walk area '+((current.resource.walkAreas||[]).length+1));if(name===null)return;current.resource.walkAreas??=[];current.resource.walkAreas.push({id:uid('walk-area'),name:name.trim()||('Walk area '+(current.resource.walkAreas.length+1)),points:draftWalkPoints.map(p=>({...p}))});drawingWalkArea=false;draftWalkPoints=[];els.finishWalkAreaButton.hidden=true;els.cancelWalkAreaButton.hidden=true;els.drawWalkAreaButton.classList.remove('active');save();renderWalkAreas(current.resource);renderWorkspace();}
  function cancelWalkArea(){drawingWalkArea=false;draftWalkPoints=[];els.finishWalkAreaButton.hidden=true;els.cancelWalkAreaButton.hidden=true;els.drawWalkAreaButton.classList.remove('active');const current=activeRoomContext();if(current)renderWalkAreas(current.resource);}
  function beginActionZone(){const current=activeRoomContext();if(!current||!defaultBackground(current.resource)){alert('Add a background before drawing an action zone.');return;}drawingActionZone=true;drawingWalkArea=false;draftActionPoints=[];els.finishActionZoneButton.hidden=false;els.finishWalkAreaButton.hidden=true;els.cancelActionZoneButton.hidden=false;els.cancelWalkAreaButton.hidden=true;els.drawActionZoneButton.classList.add('active');els.drawWalkAreaButton.classList.remove('active');renderWalkAreas(current.resource);}
  function finishActionZone(){const current=activeRoomContext();if(!current||draftActionPoints.length<3){alert('Add at least three points to close an action zone.');return;}const zones=actionZones(current.resource),name=prompt('Object or exit name','Action zone '+(zones.length+1));if(name===null)return;const destination=roomNodes(current.node.gameId).find(item=>item.id!==current.node.id);const zone={id:uid('action-zone'),name:name.trim()||('Action zone '+(zones.length+1)),points:draftActionPoints.map(p=>({...p})),trigger:'click-walk',clickBehavior:'walk-to',actionType:'change-room',targetRoomId:destination?.id||''};zones.push(zone);selectedActionZoneId=zone.id;drawingActionZone=false;draftActionPoints=[];els.finishActionZoneButton.hidden=true;els.cancelActionZoneButton.hidden=true;els.drawActionZoneButton.classList.remove('active');save();renderWalkAreas(current.resource);syncActionInspector(current.resource,current.node);renderWorkspace();}
  function cancelActionZone(){drawingActionZone=false;draftActionPoints=[];els.finishActionZoneButton.hidden=true;els.cancelActionZoneButton.hidden=true;els.drawActionZoneButton.classList.remove('active');const current=activeRoomContext();if(current)renderWalkAreas(current.resource);}
  function addWalkPoint(event){if(!drawingWalkArea&&!drawingActionZone)return;const rect=els.roomWalkAreaLayer.getBoundingClientRect(),game=activeRoomContext()?.game,view=viewport(game);if(!rect.width||!rect.height)return;const point={x:trimNumber(clamp((event.clientX-rect.left)*view.width/rect.width,0,view.width)),y:trimNumber(clamp((event.clientY-rect.top)*view.height/rect.height,0,view.height))};(drawingActionZone?draftActionPoints:draftWalkPoints).push(point);const current=activeRoomContext();if(current)renderWalkAreas(current.resource);}
  function updateDepthScaling(){const current=activeRoomContext();if(!current)return;const depth=current.resource.depthScaling||(current.resource.depthScaling={enabled:false,farScale:.55,nearScale:1.2});depth.enabled=els.roomDepthScalingEnabled.checked;depth.farScale=clamp((Number(els.roomFarScaleInput.value)||55)/100,.1,3);depth.nearScale=clamp((Number(els.roomNearScaleInput.value)||120)/100,.1,3);syncDepthScaling(current.resource);save();}
  function updateActionZone(key,value){const current=activeRoomContext(),zone=current&&actionZones(current.resource).find(item=>item.id===selectedActionZoneId);if(!zone)return;if(key==='name')zone.name=String(value||'').trim()||'Action zone';else if(key==='trigger'){zone.trigger=value;zone.clickBehavior=value==='click-instant'?'instant':'walk-to';}else{zone[key]=value;if(key==='actionType'&&value!=='scene')zone.targetRoomId='';}save();renderWalkAreas(current.resource);syncActionInspector(current.resource,current.node);}
  function deleteActionZone(){const current=activeRoomContext();if(!current)return;current.resource.actionZones=actionZones(current.resource).filter(zone=>zone.id!==selectedActionZoneId);selectedActionZoneId=null;save();renderWalkAreas(current.resource);syncActionInspector(current.resource,current.node);}

  function bind(){
    document.addEventListener('click',event=>{if(event.target.closest('.tree-room[data-node-id]'))centerViewportPending=true;},true);
    els.drawWalkAreaButton.addEventListener('click',beginWalkArea);els.finishWalkAreaButton.addEventListener('click',finishWalkArea);els.cancelWalkAreaButton.addEventListener('click',cancelWalkArea);els.roomWalkAreaLayer.addEventListener('click',addWalkPoint);
    els.drawActionZoneButton.addEventListener('click',beginActionZone);els.finishActionZoneButton.addEventListener('click',finishActionZone);els.cancelActionZoneButton.addEventListener('click',cancelActionZone);
    els.roomDepthScalingEnabled.addEventListener('change',updateDepthScaling);els.roomFarScaleInput.addEventListener('change',updateDepthScaling);els.roomNearScaleInput.addEventListener('change',updateDepthScaling);
    els.roomActionZoneSelect.addEventListener('change',()=>{selectedActionZoneId=els.roomActionZoneSelect.value||null;const current=activeRoomContext();if(current)syncActionInspector(current.resource,current.node);});
    els.roomActionZoneActionType.addEventListener('change',()=>updateActionZone('actionType',els.roomActionZoneActionType.value));els.roomActionZoneName.addEventListener('change',()=>updateActionZone('name',els.roomActionZoneName.value));els.roomActionZoneTrigger.addEventListener('change',()=>updateActionZone('trigger',els.roomActionZoneTrigger.value));els.roomActionZoneTargetRoom.addEventListener('change',()=>updateActionZone('targetRoomId',els.roomActionZoneTargetRoom.value));
    els.roomActionZoneDialogue.addEventListener('change',()=>{const value=els.roomActionZoneDialogue.value,current=activeRoomContext();if(value==='__new_dialogue__'){const item=current&&onCreateDialogue(current.node.gameId);if(item)updateActionZone('dialogueId',item.id);else if(current)syncActionInspector(current.resource,current.node);}else updateActionZone('dialogueId',value);});els.deleteRoomActionZoneButton.addEventListener('click',deleteActionZone);
    els.importBackgroundButton.addEventListener('click',()=>{delete els.backgroundFileInput.dataset.mode;els.backgroundFileInput.click();});
    els.emptyImportBackgroundButton.addEventListener('click',()=>{delete els.backgroundFileInput.dataset.mode;els.backgroundFileInput.click();});
    els.replaceBackgroundButton.addEventListener('click',()=>{els.backgroundFileInput.dataset.mode='replace';els.backgroundFileInput.click();});
    els.backgroundFileInput.addEventListener('change',async()=>{const file=els.backgroundFileInput.files?.[0],mode=els.backgroundFileInput.dataset.mode||'add';els.backgroundFileInput.value='';delete els.backgroundFileInput.dataset.mode;if(!file)return;const current=activeRoomContext(),bg=defaultBackground(current?.resource);if(mode==='replace'&&bg)await replaceDefault(file);else await addDefaultBackground(file);});
    els.roomZoomRange.addEventListener('input',()=>setEditorZoom(els.roomZoomRange.value));
    els.fitRoomButton.addEventListener('click',fitEditorView);
    els.roomScaleMode.addEventListener('change',()=>setScaleMode(els.roomScaleMode.value));
    els.roomScaleInput.addEventListener('change',()=>setCustomScale(els.roomScaleInput.value));
    els.roomInitialXInput.addEventListener('change',()=>setInitialPosition('initialX',els.roomInitialXInput.value));
    els.roomInitialYInput.addEventListener('change',()=>setInitialPosition('initialY',els.roomInitialYInput.value));
    els.showViewportToggle.addEventListener('change',setGuideVisibility);
    els.showImageBoundsToggle.addEventListener('change',setGuideVisibility);
    els.roomBackgroundBounds.addEventListener('pointerdown',beginBackgroundDrag);
    els.roomBackgroundBounds.addEventListener('pointermove',moveBackgroundDrag);
    els.roomBackgroundBounds.addEventListener('pointerup',endBackgroundDrag);
    els.roomBackgroundBounds.addEventListener('pointercancel',endBackgroundDrag);
    els.roomBackgroundImage.addEventListener('dragstart',event=>event.preventDefault());
    els.removeBackgroundButton.addEventListener('click',removeDefault);
    window.addEventListener('beforeunload',release);
  }

  return{bind,render};
}

function clamp(value,min,max){return Math.min(Math.max(value,min),max);}
function trimNumber(value){return Number(Number(value).toFixed(3));}
function stripExtension(name){return name.replace(/\.[^.]+$/,'');}
function readDimensions(file){return new Promise((resolve,reject)=>{const url=URL.createObjectURL(file),img=new Image();img.onload=()=>{resolve({width:img.naturalWidth,height:img.naturalHeight});URL.revokeObjectURL(url);};img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('Invalid image'));};img.src=url;});}