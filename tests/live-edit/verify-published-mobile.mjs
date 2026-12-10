import assert from "node:assert/strict";
import { chromium } from "playwright";

const url = "https://adventure-studio.pages.dev/monkeyisland7/";
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true
  });
  const page = await context.newPage();
  const response = await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  assert(response && response.ok(), `Published URL returned ${response?.status()}`);
  await page.locator("#menu-screen").waitFor({ state: "visible" });
  const layout = await page.evaluate(() => {
    const rect = (selector) => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const cssLink = document.querySelector('link[href*="runtime-player.css"]')?.href || "";
    const runtimeAsset = performance.getEntriesByType("resource")
      .map(entry => entry.name)
      .find(name => new URL(name).pathname.endsWith("/runtime-player.js")) || "";
    return {
      viewport: { width: innerWidth, height: innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
      menu: rect("#menu-screen"),
      play: rect("#play-button"),
      options: rect("#options-button"),
      characterLoaded: document.querySelector(".menu-character").naturalWidth > 0,
      cssLink,
      runtimeAsset
    };
  });
  assert.equal(layout.viewport.width, 390);
  assert(layout.scrollWidth <= layout.viewport.width, `Horizontal overflow: ${layout.scrollWidth}px`);
  assert(layout.menu.x >= 0 && layout.menu.right <= 390, "Menu exceeds mobile viewport");
  assert(layout.play.x >= 0 && layout.play.right <= 390, "Play control exceeds mobile viewport");
  assert(layout.options.x >= 0 && layout.options.right <= 390, "Options control exceeds mobile viewport");
  assert(layout.characterLoaded, "Published menu artwork did not load");
  assert(new URL(layout.cssLink).searchParams.get("v") === "68", "Published page does not load CSS v68");
  assert(new URL(layout.runtimeAsset).searchParams.get("v") === "live-edit-69", "Published page does not load runtime JS v69");

  const [runtime, css, sw, serviceWorker] = await Promise.all([
    page.evaluate(async () => { const r = await fetch("/runtime-player.js?v=live-edit-69", { cache: "no-store" }); return { ok: r.ok, text: await r.text() }; }),
    page.evaluate(async () => { const r = await fetch("/runtime-player.css?v=68", { cache: "no-store" }); return { ok: r.ok, text: await r.text() }; }),
    page.evaluate(async () => { const r = await fetch("/monkeyisland7/sw.js", { cache: "no-store" }); return { ok: r.ok, text: await r.text() }; }),
    page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration("/monkeyisland7/");
      if (!registration) return { registered: false, active: "", controller: "", cacheNames: [] };
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await Promise.race([
          new Promise(resolve => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true })),
          new Promise(resolve => setTimeout(resolve, 5000))
        ]);
      }
      return {
        registered: true,
        active: registration.active?.scriptURL || "",
        controller: navigator.serviceWorker.controller?.scriptURL || "",
        cacheNames: await caches.keys()
      };
    })
  ]);
  assert(runtime.ok && runtime.text.includes("runtimeHotspotCancelButton"), "Live Edit runtime v69 is not served");
  assert(css.ok && css.text.includes("--as-live-window-top") && css.text.includes("runtime-dialogues-window"), "Live Edit CSS v68 is not served");
  assert(sw.ok && sw.text.includes('monkey-island-7-v91') && sw.text.includes('runtime-player.js?v=live-edit-69') && sw.text.includes('runtime-player.css?v=68'), "PWA service worker v91 does not reference current assets");
  assert(serviceWorker.registered && new URL(serviceWorker.active).pathname.endsWith("/monkeyisland7/sw.js"), "PWA service worker is not active");
  assert(new URL(serviceWorker.controller).pathname.endsWith("/monkeyisland7/sw.js"), "Current mobile page is not controlled by the PWA service worker");
  assert(serviceWorker.cacheNames.includes("monkey-island-7-v91"), "PWA cache v91 is not active");
  assert(!serviceWorker.cacheNames.includes("monkey-island-7-v85"), "Stale PWA cache v85 remains active");
  console.log("PUBLISHED_MOBILE_RESULT=" + JSON.stringify({
    url,
    viewport: layout.viewport,
    menuWithinViewport: true,
    runtimeV69: true,
    cssV68: true,
    serviceWorkerV91Active: true,
    pageControlledByServiceWorker: true,
    staleCacheV85: false
  }));
  await context.close();
} finally {
  await browser.close();
}
