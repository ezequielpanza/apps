import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const loadModule=async path=>import(`data:text/javascript;base64,${Buffer.from(await readFile(new URL(path,import.meta.url))).toString('base64')}`);

test('colapsar un módulo no bloquea una segunda lectura distinta y separa caché de muestra fresca',async()=>{
  const listeners=new Map(),windowEvents=[],local=new Map();
  class CustomEvent{constructor(type,options={}){this.type=type;this.detail=options.detail}}
  const window={BoatStation:{updateBattery:value=>{panelReading={...value}}},BoatStationRuntime:{isServer:()=>false,isClient:()=>true},addEventListener(type,fn){listeners.set(type,fn)},dispatchEvent(event){windowEvents.push(event);listeners.get(event.type)?.(event);return true}};
  const document={hidden:false,addEventListener(){},querySelectorAll(){return[]}};
  const localStorage={getItem:key=>local.get(key)||null,setItem:(key,value)=>local.set(key,String(value))};
  globalThis.window=window;globalThis.document=document;globalThis.localStorage=localStorage;globalThis.location={search:''};globalThis.CustomEvent=CustomEvent;
  let panelReading={};
  const cardsListeners=new Map(),badge={dataset:{},textContent:'',title:''};
  const cardClasses=new Set(),card={dataset:{id:'batteries'},classList:{contains:key=>cardClasses.has(key),toggle(key,on){if(on)cardClasses.add(key);else cardClasses.delete(key)}},querySelector(selector){return selector==='[data-sample-status]'?badge:selector==='.title'?{textContent:'Baterías'}:null}};
  const icon={textContent:''},buttonAttrs={};let button;
  const buttonTarget={closest(selector){return selector==='[data-collapse-module]'?button:null}};
  const cards={dataset:{},addEventListener(type,fn){cardsListeners.set(type,fn)},contains(target){return target===button},querySelectorAll(){return[card]}};
  button={closest(selector){return selector==='.card'?card:null},setAttribute(key,value){buttonAttrs[key]=value},querySelector(){return icon}};
  const {bindModuleCollapse,bindSampleFreshness}=await loadModule('../module-card-controls.js');
  bindModuleCollapse(cards,{collapsed:{}},{mountCard(){}});bindSampleFreshness(cards);
  const source=await readFile(new URL('../data-sync.js',import.meta.url),'utf8');
  await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const now=Date.now();
  window.BoatStationDataSync.applySnapshot({time:now,batteries:[{id:'HSF5D0',time:now-86400000,voltage:13.11,current:-12.0,soc:68}]});
  assert.equal(panelReading.voltage,13.11);
  assert.equal(badge.dataset.state,'stale');
  assert.equal(badge.textContent,'CACHÉ');

  cardsListeners.get('click')({target:buttonTarget});
  assert.equal(cardClasses.has('collapsed'),true);
  assert.equal(buttonAttrs['aria-expanded'],'false');

  const secondTime=Date.now();
  window.BoatStationDataSync.applySnapshot({time:secondTime,batteries:[{id:'HSF5D0',time:secondTime,voltage:13.24,current:-5.5,soc:72}]});
  assert.deepEqual({voltage:panelReading.voltage,current:panelReading.current,soc:panelReading.soc},{voltage:13.24,current:-5.5,soc:72});
  assert.equal(badge.dataset.state,'fresh');
  assert.equal(badge.textContent,'EN VIVO');
  assert.ok(windowEvents.some(event=>event.type==='boatstation-sample-freshness'&&event.detail.id==='batteries'));
});
