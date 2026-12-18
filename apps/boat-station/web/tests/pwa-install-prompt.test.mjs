import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const source=await readFile(new URL('../dashboard.js',import.meta.url),'utf8');
const start=source.indexOf("const pwaInstallButtons");
const end=source.indexOf("document.querySelectorAll('[data-password-toggle]')",start);
assert.ok(start>=0&&end>start,'PWA install handlers are present');
const pwaCode=source.slice(start,end);

function createInstallHarness(){
  const windowHandlers=new Map(),buttonHandlers=new Map(),mediaHandlers=new Map();
  const button={hidden:true,addEventListener(type,handler){buttonHandlers.set(type,handler)}};
  const notice={hidden:true,textContent:''};
  const media={matches:false,addEventListener(type,handler){mediaHandlers.set(type,handler)}};
  const window={navigator:{standalone:false},matchMedia:()=>media,addEventListener(type,handler){windowHandlers.set(type,handler)}};
  const document={querySelectorAll:()=>[button]};
  const app=new Function('window','document','navigator','$','setTimeout','clearTimeout','console',pwaCode+'\nreturn {pwaInstallButtons};')(
    window,document,{userAgent:'Chrome',platform:'Linux',maxTouchPoints:0},()=>notice,()=>1,()=>{}, {warn(){}}
  );
  return {windowHandlers,buttonHandlers,mediaHandlers,button,notice,window,media,app};
}

function providePrompt(harness,outcome,{reject=false,wait=false}={}){
  let resolvePrompt,resolveChoice;
  const promptResult=wait?new Promise(resolve=>{resolvePrompt=resolve}):Promise.resolve();
  const choice=wait?new Promise(resolve=>{resolveChoice=resolve}):Promise.resolve({outcome});
  let calls=0;
  const event={preventDefault(){this.prevented=true},prompt(){calls++;return reject?Promise.reject(new Error('prompt failed')):promptResult},userChoice:choice};
  harness.windowHandlers.get('beforeinstallprompt')(event);
  return {event,get calls(){return calls},resolvePrompt,resolveChoice};
}

test('accepted prompt stays available until appinstalled then hides',async()=>{
  const h=createInstallHarness();
  const prompt=providePrompt(h,'accepted',{wait:true});
  const click=h.buttonHandlers.get('click')();
  await Promise.resolve();
  assert.equal(prompt.calls,1,'native prompt is invoked directly');
  assert.equal(h.button.hidden,false,'button does not disappear while prompt is pending');
  prompt.resolvePrompt();
  prompt.resolveChoice({outcome:'accepted'});
  await click;
  assert.equal(h.button.hidden,false,'accepted outcome alone does not mark app installed');
  h.windowHandlers.get('appinstalled')();
  assert.equal(h.button.hidden,true,'appinstalled hides the install action');
  h.mediaHandlers.get('change')();
  assert.equal(h.button.hidden,true,'installed action stays hidden after display mode change');
});

test('dismissed prompt keeps install action visible',async()=>{
  const h=createInstallHarness();
  const prompt=providePrompt(h,'dismissed');
  await h.buttonHandlers.get('click')();
  assert.equal(prompt.calls,1);
  assert.equal(h.button.hidden,false);
});

test('prompt error restores or preserves the install action',async()=>{
  const h=createInstallHarness();
  const prompt=providePrompt(h,'dismissed',{reject:true});
  await h.buttonHandlers.get('click')();
  assert.equal(prompt.calls,1);
  assert.equal(h.button.hidden,false);
});
