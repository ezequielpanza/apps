import {roomBackgroundStore,cachedAssetUrl,loadAssetUrl} from './asset-store.js?v=d1-1';
import {validateD1Blob,projectAssetUrl} from './live-edit-assets.js';
const STATES=['stand','walk','talk'];
const LABELS={stand:'Stand',walk:'Walk',talk:'Talk'};

export function createCharacterEditor({root,getResource,getActiveNode,save}){
  const mirror=root.querySelector('#characterMirrorHorizontal');
  const inputs=Object.fromEntries(STATES.map(state=>[state,root.querySelector(`#character${state[0].toUpperCase()+state.slice(1)}Input`)]));
  const previews=Object.fromEntries(STATES.map(state=>[state,root.querySelector(`#character${state[0].toUpperCase()+state.slice(1)}Preview`)]));
  const filenames=Object.fromEntries(STATES.map(state=>[state,root.querySelector(`#character${state[0].toUpperCase()+state.slice(1)}Name`)]));
  const empty=Object.fromEntries(STATES.map(state=>[state,root.querySelector(`#character${state[0].toUpperCase()+state.slice(1)}Empty`)]));
  function normalize(character){
    character.animations=character.animations&&typeof character.animations==='object'?character.animations:{};
    for(const state of STATES)if(!character.animations[state])character.animations[state]=null;
    character.mirrorHorizontal=Boolean(character.mirrorHorizontal);
    return character;
  }
  function render(character){
    if(!character)return;
    normalize(character);
    if(getActiveNode()?.label==='Guybrush Threepwood')for(const state of STATES)if(!character.animations[state])character.animations[state]={name:`${LABELS[state]}.gif`,url:`/monkeyisland7/assets/animations/${state}.gif`};
    mirror.checked=character.mirrorHorizontal;
    root.classList.toggle('is-mirrored',character.mirrorHorizontal);
    for(const state of STATES){
      const animation=character.animations[state];
      const src=projectAssetUrl(typeof animation==='string'?animation:animation?.dataUrl||animation?.url||cachedAssetUrl(animation?.assetKey)||'',location.origin);
      const key=animation?.assetKey;
      previews[state].dataset.assetKey=key||'';
      if(!src&&key&&!key.startsWith('sha256:'))loadAssetUrl(key).then(url=>{if(previews[state].dataset.assetKey===key){previews[state].src=url;previews[state].hidden=false;empty[state].hidden=true;}}).catch(()=>{});
      previews[state].src=src;
      previews[state].hidden=!src;
      empty[state].hidden=Boolean(src);
      filenames[state].textContent=animation?.name|| (src?'Animación cargada':'Sin archivo');
      inputs[state].value='';
    }
  }
  function bind(){
    mirror.addEventListener('change',()=>{
      const character=getResource();if(!character)return;
      normalize(character);character.mirrorHorizontal=mirror.checked;
      root.classList.toggle('is-mirrored',mirror.checked);save();
    });
    for(const state of STATES)inputs[state].addEventListener('change',async()=>{
      const file=inputs[state].files?.[0],character=getResource();if(!file||!character)return;
      try{
        validateD1Blob(file);
        const assetKey='character-animation/'+crypto.randomUUID();
        await roomBackgroundStore.put(assetKey,file);
        normalize(character);
        character.animations[state]={name:file.name,type:file.type,assetKey};
      }catch(error){alert(error.message);inputs[state].value='';return;}
      save();render(character);
    });
  }
  return{bind,render};
}