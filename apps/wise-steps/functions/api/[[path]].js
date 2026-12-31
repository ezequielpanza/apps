import {handle} from '../../server/core.js';
export async function onRequest(context){return handle(context.request,context.env)}
