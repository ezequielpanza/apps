// DeviceLink transport only. The existing Site owns identities, commands and results.
const PAIR="https://devicelink-pair.ezequielpanza.chatgpt.site";
const fail=(status=401)=>new Response("Unavailable",{status,headers:{"Cache-Control":"no-store"}});
async function bridge(env,path,body,headers={}) {
  const req=new Request(PAIR+"/api/device/channel/"+path,{method:"POST",redirect:"manual",
    headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  return env.PAIR ? env.PAIR.fetch(req) : fetch(req);
}
async function operation(env,cap,body) {
  return bridge(env,"op",body,{"X-DeviceLink-Capability":cap});
}
export default {async fetch(request,env) {
  const u=new URL(request.url);
  try {
    // Fixed allowlist. The original Site remains the authority for all device data.
    const httpRoutes={"/api/device/commands":"GET","/api/device/result":"POST","/api/device/live":"POST","/api/events/trigger":"POST"};
    if(Object.hasOwn(httpRoutes,u.pathname)) {
      if(request.method!==httpRoutes[u.pathname] || u.search) return fail(405);
      const auth=request.headers.get("Authorization");
      if(!auth || !/^Bearer dl_[a-f0-9_-]{60,100}$/.test(auth)) return fail();
      let body;
      if(request.method==="POST") {
        if(Number(request.headers.get("Content-Length")||0)>65536) return fail(413);
        body=await request.text(); if(body.length>65536) return fail(413);
        try {JSON.parse(body)} catch {return fail(400)}
      }
      const upstream=new Request(PAIR+u.pathname,{method:request.method,redirect:"manual",
        headers:{Authorization:auth,Accept:"application/json","Content-Type":"application/json","User-Agent":"DeviceLink"},
        ...(body===undefined?{}:{body}),signal:AbortSignal.timeout(25000)});
      const r=await (env.PAIR ? env.PAIR.fetch(upstream) : fetch(upstream));
      if(r.status>=300 && r.status<400) return fail(503);
      return new Response(r.body,{status:r.status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
    }
    if(u.pathname==="/socket" && request.method==="GET") {
      if(request.headers.get("Upgrade")?.toLowerCase()!=="websocket") return fail(426);
      const auth=request.headers.get("Authorization");
      if(!auth || !/^Bearer dl_[a-f0-9_-]{60,100}$/.test(auth)) return fail();
      const r=await bridge(env,"session",{},{"Authorization":auth});
      if(!r.ok) return fail(r.status===401?401:503);
      const session=await r.json();
      if(!session.capability || !session.deviceId || session.exp<=Date.now()) return fail(503);
      return env.DEVICELINK_SOCKETS.get(env.DEVICELINK_SOCKETS.idFromName(session.deviceId))
        .fetch(new Request("https://device/connect",{headers:{Upgrade:"websocket","X-Channel-Session":JSON.stringify(session)}}));
    }
    if(u.pathname==="/notify" && request.method==="POST") {
      if(Number(request.headers.get("Content-Length")||0)>1800) return fail(413);
      const text=await request.text(); if(text.length>1800) return fail(413);
      let proof; try {proof=JSON.parse(text).proof} catch {return fail(400)}
      if(typeof proof!=="string" || proof.length>1400) return fail();
      const r=await bridge(env,"verify",{proof});
      if(!r.ok) return fail(r.status===401?401:503);
      const {deviceId}=await r.json();
      if(!/^device_[a-f0-9-]{36}$/.test(deviceId)) return fail();
      return env.DEVICELINK_SOCKETS.get(env.DEVICELINK_SOCKETS.idFromName(deviceId))
        .fetch(new Request("https://device/notify",{method:"POST"}));
    }
    return fail(404);
  } catch {return fail(503)}
}};

export class DeviceSocket {
  constructor(ctx,env) {
    this.ctx=ctx; this.env=env;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping","pong"));
  }
  async fetch(request) {
    const path=new URL(request.url).pathname;
    if(path==="/notify" && request.method==="POST") {await this.push();return new Response("ok")}
    if(path!=="/connect" || request.headers.get("Upgrade")?.toLowerCase()!=="websocket") return fail(426);
    let session; try {session=JSON.parse(request.headers.get("X-Channel-Session"))} catch {return fail()}
    if(!session?.capability || session.exp<=Date.now()) return fail();
    for(const old of this.ctx.getWebSockets()) {try {old.close(1000,"Replaced")} catch {}}
    const [client,server]=Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({cap:session.capability,exp:session.exp,sent:[]});
    await this.push();
    return new Response(null,{status:101,webSocket:client});
  }
  async push() {
    for(const ws of this.ctx.getWebSockets()) {
      const s=ws.deserializeAttachment();
      if(!s || s.exp<=Date.now()) {try{ws.close(4001,"Session expired")}catch{} continue}
      const r=await operation(this.env,s.cap,{kind:"pull"});
      if(r.status===401) {ws.close(1008,"Revoked");continue}
      if(!r.ok) {await this.ctx.storage.setAlarm(Date.now()+30000);continue}
      const {commands}=await r.json(), sent=new Set(s.sent);
      for(const command of commands||[]) if(!sent.has(command.id) && Date.parse(command.expiresAt)>Date.now()) {
        ws.send(JSON.stringify({kind:"command",command}));sent.add(command.id);
      }
      ws.serializeAttachment({...s,sent:[...sent].slice(-100)});
      const next=sent.size ? Math.min(s.exp,Date.now()+30000) : s.exp;
      await this.ctx.storage.setAlarm(next);
    }
  }
  async alarm() {
    for(const ws of this.ctx.getWebSockets()) {
      const s=ws.deserializeAttachment();
      if(!s || s.exp<=Date.now()) {try{ws.close(4001,"Session expired")}catch{}}
      else ws.serializeAttachment({...s,sent:[]});
    }
    await this.push();
  }
  async webSocketMessage(ws,raw) {
    const s=ws.deserializeAttachment();
    if(!s || s.exp<=Date.now()) {ws.close(4001,"Session expired");return}
    if(typeof raw!=="string" || raw.length>65536) {ws.close(1008,"Invalid message");return}
    let msg;try{msg=JSON.parse(raw)}catch{ws.close(1008,"Invalid JSON");return}
    if(msg.kind==="ack" && typeof msg.commandId==="string" && msg.commandId.length<=200) {
      const r=await operation(this.env,s.cap,{kind:"ack",commandId:msg.commandId});
      if(r.status===401) {ws.close(1008,"Revoked");return}
      if(!r.ok) {ws.close(1011,"Retry");return}
      const current=ws.deserializeAttachment();
      ws.serializeAttachment({...current,sent:current.sent.filter(id=>id!==msg.commandId)});
      await this.push();return;
    }
    if(!["result","event","live"].includes(msg.kind) || typeof msg.id!=="string" || msg.id.length>100 || !msg.body || typeof msg.body!=="object") {
      ws.close(1008,"Invalid operation");return;
    }
    try {
      const r=await operation(this.env,s.cap,{kind:msg.kind,body:msg.body});
      if(r.status===401) {ws.close(1008,"Revoked");return}
      ws.send(JSON.stringify({kind:"reply",id:msg.id,ok:r.ok,data:await r.json()}));
    } catch {try{ws.send(JSON.stringify({kind:"reply",id:msg.id,ok:false,data:{error:"Unavailable"}}))}catch{}}
  }
  webSocketClose() {}
  webSocketError(ws) {try{ws.close(1011,"Socket error")}catch{}}
}
