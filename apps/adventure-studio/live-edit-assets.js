export const MAX_D1_ASSET_BYTES = 1_900_000;
export const isD1Ref = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

export function validateD1Blob(blob) {
  if (!blob?.size) throw new Error('El archivo está vacío.');
  if (blob.size > MAX_D1_ASSET_BYTES) throw new Error('El archivo supera el límite D1 de 1.900.000 bytes. Reducilo antes de guardar.');
  if (!/^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|ogg|wav|webm|mp4))$/.test(blob.type)) {
    throw new Error('El formato del archivo no es compatible con D1.');
  }
}

export function dataUrlBlob(url) {
  const match = /^data:([^;,]+);base64,([\s\S]*)$/.exec(url || '');
  if (!match) throw new Error('La imagen integrada tiene un formato inválido.');
  const binary = atob(match[2]);
  return new Blob([Uint8Array.from(binary, c => c.charCodeAt(0))], {type: match[1]});
}

export async function readProjectAsset(url, {origin, fetchImpl = fetch, encoding, mimeType} = {}) {
  if (typeof url !== 'string' || !url) throw new Error('Falta el archivo local.');
  if (url.startsWith('data:')) return dataUrlBlob(url);
  const resolved = new URL(url, origin);
  if (resolved.origin !== origin || /(?:^|\/)(?:r2|r2-storage)(?:\/|$)/i.test(resolved.pathname)) {
    throw new Error('La referencia es externa. Recuperá el archivo local para guardarlo en D1.');
  }
  const response = await fetchImpl(resolved.href, {cache:'no-store', redirect:'error', credentials:'same-origin'});
  if (!response.ok) throw new Error('No se pudo leer el archivo del proyecto (' + response.status + ').');
  if (encoding === 'base64') {
    const binary = atob((await response.text()).replace(/\s+/g, ''));
    return new Blob([Uint8Array.from(binary, c => c.charCodeAt(0))], {type:mimeType});
  }
  return response.blob();
}

export async function uploadD1Blob(blob, upload) {
  validateD1Blob(blob);
  const ref = await upload(new Uint8Array(await blob.arrayBuffer()), blob.type);
  if (!isD1Ref(ref)) throw new Error('D1 devolvió una referencia inválida.');
  return ref;
}
