// Test the runtime's actual save/open/reset and room restoration code with a
// controlled image loader, storage and minimal DOM substitutes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createVariableState, applyVariableAssignment} from '../conditional-variables.js';

const source=readFileSync(new URL('../runtime-player.js',import.meta.url),'utf8');
function section(start,end){
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert.ok(a>=0&&b>a,'runtime section must exist: '+start);
  return source.slice(a,b);
}
function fixture(initial=[]){
  const storage=new Map(initial), handlers={};
  const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const game={settings:{width:400,height:300},variables:{flag:{id:'flag',initialValue:false}},
    inventory:{coin:{id:'coin',visibleInPouch:true},key:{id:'key',visibleInPouch:false}}};
  const makeRoom=id=>({game,gameId:'g',roomNode:{id,label:id},bg:{assetKey:id},actionZones:[]});
  const rooms={start:makeRoom('start'),end:makeRoom('end')};
  const resetVariablesButton={addEventListener:(_,fn)=>handlers.reset=fn};
  const window={confirm:()=>true};
  const document={body:{classList:{add(){},remove(){}}}};
  const imageClass=class {async decode(){}};
  const url={createObjectURL:()=> 'blob:test',revokeObjectURL(){}};
  const make=new Function('createVariableState','applyVariableAssignment','localStorage','game','rooms',
    'resetVariablesButton','window','document','Image','URL',
    `let context=null,position={x:50,y:150},runtimeVariablesByGame=new Map(),runtimeInventoryByGame=new Map(),
      liveModeEnabled=false,editMode=null,walkEditSnapshot=null,showAreas=false,showActionZones=false,
      roomLoadToken=0,blobUrl=null,manualPanActive=false,target=null,route=[],pendingActionZoneId=null,facing=1,talkUntil=0;
    const overlay={hidden:true},status={},remoteStatus={dataset:{}},stage={style:{}},bgImage={},menuButton={focus(){}},closeButton={focus(){}};
    const assets={get:async()=>({})},activeContext=id=>id?rooms[id]||null:rooms.start,
      traversable=p=>p.x>0&&p.x<400&&p.y>0&&p.y<300,findSpawn=()=>({x:50,y:150}),findWalkPointBesideHotspot=()=>null,
      stopDialogue=()=>{},sizeStage=()=>{},applyBackgroundLayout=()=>{},renderAreas=()=>{},renderActionZones=()=>{},renderActor=()=>{},
      updateWalkEditControls=()=>{},setLiveMode=()=>{},setMenuOpen=()=>{},setHidden=(el,v)=>el.hidden=v,
      requestAnimationFrame=fn=>fn(),cancelWalkAreaEdit=()=>{};
    ` + section('  const playStorageKey=', '  const inventoryPanel=') +
    section('  async function loadRoom(', '  function setMenuOpen(') +
    section('  async function open()', '  function readingDuration(') +
    section('  function runtimeInventoryForCurrentGame()', '  function hotspotAllowed(') +
    section("  resetVariablesButton.addEventListener(", '  const toolbar=') +
    `return {open,savePlayState,variableState,runtimeInventoryForCurrentGame,
      getContext:()=>context,getPosition:()=>position,setPosition:p=>position=p,getFacing:()=>facing,setFacing:v=>facing=v,
      go:async id=>{await loadRoom(rooms[id]);savePlayState();}};`
  );
  return {...make(createVariableState,applyVariableAssignment,localStorage,game,rooms,resetVariablesButton,window,document,imageClass,url),storage,handlers};
}

test('save restores scene, position, inventory and variables on reopening',async()=>{
  const first=fixture();
  await first.open();
  await first.go('end');
  first.setPosition({x:120,y:180});first.setFacing(-1);
  first.variableState().flag=true;
  const items=first.runtimeInventoryForCurrentGame();
  items.delete('coin');items.add('key');
  first.savePlayState();
  const saved=JSON.parse(first.storage.get('adventureStudioPlayStateV1:g'));
  assert.deepEqual(saved,{version:1,gameId:'g',roomId:'end',position:{x:120,y:180},facing:-1,variables:{flag:true},inventory:['key']});
  const restored=fixture(first.storage);
  await restored.open();
  assert.equal(restored.getContext().roomNode.id,'end');
  assert.deepEqual(restored.getPosition(),{x:120,y:180});
  assert.equal(restored.getFacing(),-1);
  assert.equal(restored.variableState().flag,true);
  assert.deepEqual([...restored.runtimeInventoryForCurrentGame()],['key']);
});

test('new game resets room, position, inventory and variables',async()=>{
  const f=fixture([['adventureStudioPlayStateV1:g',JSON.stringify({
    version:1,gameId:'g',roomId:'end',position:{x:120,y:180},facing:-1,variables:{flag:true},inventory:['key']
  })]]);
  await f.open();
  await f.handlers.reset();
  assert.equal(f.getContext().roomNode.id,'start');
  assert.deepEqual(f.getPosition(),{x:50,y:150});
  assert.equal(f.getFacing(),1);
  assert.equal(f.variableState().flag,false);
  assert.deepEqual([...f.runtimeInventoryForCurrentGame()],['coin']);
  assert.equal(JSON.parse(f.storage.get('adventureStudioPlayStateV1:g')).roomId,'start');
});

test('invalid saved scene, position and inventory are handled safely',async()=>{
  const f=fixture([['adventureStudioPlayStateV1:g',JSON.stringify({
    version:1,gameId:'g',roomId:'deleted',position:{x:999,y:999},variables:{flag:false},inventory:['removed','key']
  })]]);
  await f.open();
  assert.equal(f.getContext().roomNode.id,'start');
  assert.deepEqual(f.getPosition(),{x:50,y:150});
  assert.deepEqual([...f.runtimeInventoryForCurrentGame()],['key']);
});
