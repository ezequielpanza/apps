// Exercise the runtime action functions with a controlled clock and room loader.
// The browser test covers the DOM event wiring separately.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createVariableState, meetsCondition, applyVariableAssignment} from '../conditional-variables.js';

const source = readFileSync(new URL('../runtime-player.js', import.meta.url), 'utf8');
function section(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, 'runtime test section must exist');
  return source.slice(from, to);
}

function runtime(initialStorage = []) {
  const timers = new Map(), saved = new Map(initialStorage);
  let nextTimer = 0;
  const game = {
    variables:{unlocked:{id:'unlocked',initialValue:false}},
    inventory:{key:{id:'key',name:'Llave',visibleInPouch:false}},
    dialogues:{hello:{steps:[{text:'Hola'}]}},
  };
  const localStorage = {getItem:key=>saved.get(key) ?? null,setItem:(key,value)=>saved.set(key,value)};
  const make = new Function('createVariableState','meetsCondition','applyVariableAssignment','localStorage','game','setTimeout','clearTimeout',
    `let context={game,gameId:'g',roomNode:{id:'r'},actionZones:[]},position={x:50,y:150},facing=1,liveModeEnabled=false,editMode=null,runtimeVariablesByGame=new Map(),runtimeInventoryByGame=new Map(),
      dialoguePlayback=null,dialogueTimer=0,talkAnimationTimer=0,variableActionTimer=0,talkUntil=0,
      target=null,route=[],pendingActionZoneId=null;
    const status={},remoteStatus={dataset:{}},dialogueBox={},overlay={hidden:false},performance={now:()=>0};
    const setHidden=(el,value)=>el.hidden=value,renderActor=()=>{},showDialogueLine=()=>{},
      actionKind=zone=>zone.actionType||'none',
      activeContext=id=>id==='missing'?null:{game,gameId:'g',roomNode:{id,label:id},actionZones:[]},
      loadRoom=async (next,message)=>{if(next.roomNode.id==='unavailable')return false;context=next;status.textContent=message;return true;};
    ` + section('  const playStorageKey=', '  const inventoryPanel=') +
    section('  function startDialogue(', '  function moveToPoint(') +
    `return {activateAction,advanceDialogue,stopDialogue,hotspotAllowed,variableState,status};`
  );
  const api = make(createVariableState,meetsCondition,applyVariableAssignment,localStorage,game,
    fn=>{const id=++nextTimer;timers.set(id,fn);return id;},id=>timers.delete(id));
  return {...api,saved,timers};
}
const assignment = {variableId:'unlocked',value:true};
const door = {actionType:'scene',targetRoomId:'next',condition:assignment};

test('locked door, key acquisition, transition, and persisted state', async () => {
  const r=runtime();
  assert.equal(r.hotspotAllowed(door),false);
  await r.activateAction(door);
  assert.match(r.status.textContent,/condición/);
  await r.activateAction({actionType:'inventory',inventoryItemId:'key',setVariable:assignment});
  assert.equal(r.hotspotAllowed(door),true);
  await r.activateAction(door);
  assert.match(r.status.textContent,/pasó a next/);
  assert.equal(r.hotspotAllowed(door),true);
  assert.deepEqual(JSON.parse(r.saved.get('adventureStudioPlayStateV1:g')),{
    version:1,gameId:'g',roomId:'next',position:{x:50,y:150},facing:1,variables:{unlocked:true},inventory:['key']
  });
});

test('cancelled dialogue does not assign, completed dialogue does', async () => {
  const r=runtime(), talk={actionType:'talk',dialogueId:'hello',setVariable:assignment};
  await r.activateAction(talk);
  assert.equal(r.variableState().unlocked,false);
  r.stopDialogue();
  r.advanceDialogue();
  assert.equal(r.variableState().unlocked,false);
  await r.activateAction(talk);
  r.advanceDialogue();
  assert.equal(r.variableState().unlocked,true);
});

test('interrupted timed talk and failed actions leave variables unchanged', async () => {
  const r=runtime();
  await r.activateAction({actionType:'talk',setVariable:assignment});
  assert.equal(r.timers.size,1);
  r.stopDialogue();
  assert.equal(r.timers.size,0);
  await r.activateAction({actionType:'scene',targetRoomId:'missing',setVariable:assignment});
  await r.activateAction({actionType:'inventory',inventoryItemId:'missing',setVariable:assignment});
  await r.activateAction({actionType:'talk',dialogueId:'missing',setVariable:assignment});
  assert.equal(r.variableState().unlocked,false);
  assert.equal(r.saved.size,0);
});

test('timed talk completes only when its timer fires', async () => {
  const r=runtime();
  await r.activateAction({actionType:'talk',setVariable:assignment});
  assert.equal(r.variableState().unlocked,false);
  [...r.timers.values()][0]();
  assert.equal(r.variableState().unlocked,true);
});

test('runtime restores a prior session and failed transitions do not assign', async () => {
  const first=runtime();
  await first.activateAction({actionType:'none',setVariable:assignment});
  const restored=runtime(first.saved);
  assert.equal(restored.hotspotAllowed(door),true);
  const fresh=runtime();
  await fresh.activateAction({actionType:'scene',targetRoomId:'unavailable',setVariable:assignment});
  assert.equal(fresh.variableState().unlocked,false);
  assert.equal(fresh.saved.size,0);
});
