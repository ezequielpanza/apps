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
    return {
      viewport: { width: innerWidth, height: innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
      title: document.title,
      menu: rect("#menu-screen"),
      play: rect("#play-button"),
      options: rect("#options-button"),
      installHidden: document.querySelector("#install-button").hidden,
      characterLoaded: document.querySelector(".menu-character").naturalWidth > 0
    };
  });
  assert.equal(layout.viewport.width, 390);
  assert(layout.scrollWidth <= layout.viewport.width, `Horizontal overflow: ${layout.scrollWidth}px`);
  assert(layout.menu.x >= 0 && layout.menu.right <= 390, "Menu exceeds mobile viewport");
  assert(layout.play.x >= 0 && layout.play.right <= 390, "Play control exceeds mobile viewport");
  assert(layout.options.x >= 0 && layout.options.right <= 390, "Options control exceeds mobile viewport");
  assert(layout.installHidden, "Unexpected install prompt on published game");
  assert(layout.characterLoaded, "Published menu artwork did not load");
  const [runtime, css, sw] = await Promise.all([
    page.evaluate(async () => fetch("/runtime-player.js?v=live-edit-68").then(r => ({ ok: r.ok, text: r.text() }))),
    page.evaluate(async () => fetch("/runtime-player.css?v=57").then(r => ({ ok: r.ok, text: r.text() }))),
    page.evaluate(async () => fetch("/monkeyisland7/sw.js").then(r => ({ ok: r.ok, text: r.text() })))
  ]);
  assert(runtime.ok && runtime.text.includes("runtimeHotspotCancelButton"), "Live Edit runtime v68 is not served");
  assert(css.ok && css.text.includes("box-sizing: border-box"), "Live Edit CSS v57 is not served");
  assert(sw.ok && sw.text.includes("monkey-island-7-v80") && sw.text.includes("live-edit-68") && sw.text.includes("runtime-player.css?v=57"), "PWA cache v80 does not reference the new assets");
  console.log("PUBLISHED_MOBILE_RESULT=" + JSON.stringify({ url, ...layout, runtimeV68: true, cssV57: true, cacheV80: true }));
  await context.close();
} finally {
  await browser.close();
}
