const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Cache-Control",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if ((url.pathname === "/dashboard" || url.pathname === "/dashboard/") && (request.method === "GET" || request.method === "HEAD")) {
      // Let Pages resolve the clean URL to dashboard.html. Fetching the .html
      // path here causes Pages' clean-URL redirect to point back to /dashboard,
      // re-enter this handler and loop forever.
      const dashboardUrl = new URL("/dashboard", url.origin);
      dashboardUrl.search = url.search;
      return env.ASSETS.fetch(new Request(dashboardUrl, request));
    }
    if ((url.pathname === "/BoatStation.apk" || url.pathname === "/BoatStation-LastVersion.apk") && (request.method === "GET" || request.method === "HEAD")) {
      const releaseResponse = await env.ASSETS.fetch(new Request(new URL("/apk-release.json", url.origin), {headers: {"Cache-Control": "no-cache"}}));
      if (!releaseResponse.ok) return new Response("APK release metadata unavailable", {status: 503, headers: corsHeaders});
      const release = await releaseResponse.json().catch(() => null);
      const version = String(release?.version || "");
      if (release?.available !== true || !/^\d+\.\d+\.\d+$/.test(version)) return new Response("APK download unavailable", {status: 404, headers: corsHeaders});
      return Response.redirect(new URL(`/BoatStation-${version}.apk`, url.origin), 302);
    }
    if (url.pathname === "/APK_VERSION" || url.pathname === "/apk-release.json") {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders });
      }
      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      for (const [name, value] of Object.entries(corsHeaders)) headers.set(name, value);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    return env.ASSETS.fetch(request);
  },
};
