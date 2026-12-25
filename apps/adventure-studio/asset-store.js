import {readProjectAsset} from './live-edit-assets.js';
function openDb(){return new Promise((resolve,reject)=>{const request=indexedDB.open('AdventureStudioAssets',1);request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('roomBackgrounds'))request.result.createObjectStore('roomBackgrounds');};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}

async function readLocal(id){const db=await openDb();const value=await new Promise((resolve,reject)=>{const request=db.transaction('roomBackgrounds','readonly').objectStore('roomBackgrounds').get(id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error);});db.close();return value;}
async function writeLocal(id,blob){const db=await openDb();await new Promise((resolve,reject)=>{const tx=db.transaction('roomBackgrounds','readwrite');tx.objectStore('roomBackgrounds').put(blob,id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();}
async function removeLocal(id){const db=await openDb();await new Promise((resolve,reject)=>{const tx=db.transaction('roomBackgrounds','readwrite');tx.objectStore('roomBackgrounds').delete(id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();}

async function fetchBundledBlob(sourceUrl,sourceEncoding,mimeType='application/octet-stream'){
  return readProjectAsset(sourceUrl,{origin:location.origin,encoding:sourceEncoding,mimeType});
}

export const roomBackgroundStore={
  async put(id,blob){await writeLocal(id,blob);},
  async get(id,sourceUrl=null,sourceEncoding=null,mimeType='application/octet-stream'){
    const local=await readLocal(id);if(local)return local;
    if(!sourceUrl)return null;
    const bundled=await fetchBundledBlob(sourceUrl,sourceEncoding,mimeType);
    await writeLocal(id,bundled);
    return bundled;
  },
  async remove(id){await removeLocal(id);}
};

// Keep binary previews outside localStorage. URLs are cached for this page only.
const previewUrls=new Map(),previewLoads=new Map();
export const cachedAssetUrl=key=>previewUrls.get(key)||'';
export function loadAssetUrl(key){
  if(previewUrls.has(key))return Promise.resolve(previewUrls.get(key));
  if(!previewLoads.has(key))previewLoads.set(key,roomBackgroundStore.get(key).then(blob=>{
    if(!blob)throw new Error('No se encontró el archivo local.');
    const url=URL.createObjectURL(blob);previewUrls.set(key,url);return url;
  }).finally(()=>previewLoads.delete(key)));
  return previewLoads.get(key);
}
