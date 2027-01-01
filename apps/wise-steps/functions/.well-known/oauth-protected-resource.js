import {resourceMetadata} from '../../server/oauth.js';
export function onRequestGet({env}){return Response.json(resourceMetadata(env.OAUTH_ISSUER||'https://wise-steps.pages.dev'),{headers:{'Cache-Control':'public, max-age=300'}})}
