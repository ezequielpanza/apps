import {oauthMetadata} from '../../server/oauth.js';
export function onRequestGet({env}){return Response.json(oauthMetadata(env.OAUTH_ISSUER||'https://wise-steps.pages.dev'),{headers:{'Cache-Control':'public, max-age=300'}})}
