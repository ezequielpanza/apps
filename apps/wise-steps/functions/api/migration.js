import {migrate} from '../../server/migration.js';
export async function onRequest(context){return migrate(context.request,context.env)}
