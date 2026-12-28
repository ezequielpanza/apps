function html(body) {
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vincular DeviceLink</title><style>body{font:16px system-ui;background:#0f172a;color:#e2e8f0;margin:0}main{max-width:480px;margin:12vh auto;padding:28px}.card{padding:28px;border-radius:16px;background:#172554}a{display:block;text-align:center;margin-top:22px;padding:14px;border-radius:10px;background:#2563eb;color:white;text-decoration:none;font-weight:650}</style><main><div class="card">${body}</div></main></html>`;
}

function identity(request) { return request.headers.get("oai-authenticated-user-email"); }
function deviceToken(request) { const value = request.headers.get("Authorization") || ""; return value.startsWith("Bearer ") ? value.slice(7) : ""; }

async function registerDevice(request, env) {
  const principal = identity(request);
  if (!principal) return null;
  const response = await (env.BACKEND ? env.BACKEND.fetch.bind(env.BACKEND) : fetch)(`${env.PRIVATE_SITE_URL}/internal/devices`, {
    method: "POST",
    headers: {
      "OAI-Sites-Authorization": `Bearer ${env.PRIVATE_SITE_BEARER}`,
      "X-DeviceLink-Pairing": env.PAIRING_SECRET,
      "X-DeviceLink-Principal": principal,
    },
  });
  if (!response.ok) throw new Error("Device registration failed");
  return response.json();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/pair")) {
        if (!identity(request)) return new Response(html(`<h1>Vincular DeviceLink</h1><p>Iniciá sesión con tu cuenta de ChatGPT para vincular este teléfono de forma segura.</p><a href="/signin-with-chatgpt?return_to=/pair" target="_top">Continuar con ChatGPT</a>`), { headers: { "Content-Type": "text/html; charset=utf-8" } });
        const { token } = await registerDevice(request, env);
        const link = `devicelink://pair?token=${encodeURIComponent(token)}`;
        return new Response(html(`<h1>Listo para vincular</h1><p>Tocá el botón para abrir DeviceLink. Este vínculo es único para este teléfono.</p><a href="${link}">Abrir DeviceLink</a>`), { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      const channelPaths={"/api/device/channel/session":"/internal/channel/session","/api/device/channel/verify":"/internal/channel/verify","/api/device/channel/op":"/internal/channel/op"};
      if(request.method==="POST" && Object.hasOwn(channelPaths,url.pathname)) {
        const token=deviceToken(request), cap=request.headers.get("X-DeviceLink-Capability");
        if(url.pathname.endsWith("/session") && !token) return new Response("Unauthorized",{status:401});
        if(url.pathname.endsWith("/op") && !cap) return new Response("Unauthorized",{status:401});
        const body=await request.text(); if(body.length>65536) return new Response("Too large",{status:413});
        const response=await (env.BACKEND ? env.BACKEND.fetch.bind(env.BACKEND) : fetch)(env.CHANNEL_SITE_URL+channelPaths[url.pathname],{method:"POST",redirect:"manual",
          headers:{"Content-Type":"application/json","X-DeviceLink-Token":token,"X-DeviceLink-Capability":cap||"",
            "OAI-Sites-Authorization":"Bearer "+env.CHANNEL_SITE_BEARER,"X-DeviceLink-Channel":env.CHANNEL_BRIDGE_SECRET},body});
        return new Response(response.body,{status:response.status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
      }
      if (request.method === "POST" && ["/api/events/trigger", "/api/device/result", "/api/device/live"].includes(url.pathname)) {
        const response = await (env.BACKEND ? env.BACKEND.fetch.bind(env.BACKEND) : fetch)(`${env.PRIVATE_SITE_URL}${url.pathname === "/api/device/result" ? "/internal/device/result" : url.pathname === "/api/device/live" ? "/internal/device/live" : "/internal/events/trigger"}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-DeviceLink-Token": deviceToken(request),
            "OAI-Sites-Authorization": `Bearer ${env.PRIVATE_SITE_BEARER}`,
            "X-DeviceLink-Pairing": env.PAIRING_SECRET,
          },
          body: await request.text(),
        });
        return new Response(response.body, { status: response.status, headers: { "Content-Type": "application/json" } });
      }
      if (request.method === "GET" && url.pathname === "/api/device/commands") {
        const response = await (env.BACKEND ? env.BACKEND.fetch.bind(env.BACKEND) : fetch)(`${env.PRIVATE_SITE_URL}/internal/device/commands`, {
          method: "GET",
          headers: { "X-DeviceLink-Token": deviceToken(request), "OAI-Sites-Authorization": `Bearer ${env.PRIVATE_SITE_BEARER}`, "X-DeviceLink-Pairing": env.PAIRING_SECRET },
        });
        return new Response(response.body, { status: response.status, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Not found", { status: 404 });
    } catch { return new Response("Unavailable", { status: 503 }); }
  },
};
