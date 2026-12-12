import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(path.resolve('tests/live-edit/package.json'));
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps/adventure-studio');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.gif': 'image/gif', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pathname = decodeURIComponent(url.pathname);
  const file = path.resolve(root, `.${pathname}${pathname.endsWith('/') ? 'index.html' : ''}`);
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function assertStatus(page, text) {
  try {
    await page.waitForFunction(value => document.querySelector('#runtimeStatus')?.textContent.includes(value), text, { timeout: 15000 });
  } catch (error) {
    const state = await page.evaluate(() => ({ status: document.querySelector('#runtimeStatus')?.textContent, actor: { left: document.querySelector('#runtimeActor')?.style.left, top: document.querySelector('#runtimeActor')?.style.top, className: document.querySelector('#runtimeActor')?.className }, world: document.querySelector('#runtimeWorldLayer')?.getBoundingClientRect().toJSON(), lastClick: window.__mi7LastClick }));
    throw new Error(`No apareció «${text}»; estado actual: ${JSON.stringify(state)}; ${error.message}`);
  }
}
async function clickWorld(page, x, y) {
  const rect = await page.locator('#runtimeWorldLayer').boundingBox();
  assert.ok(rect, 'runtime world is visible');
  const point = { x: rect.x + x / 1920 * rect.width, y: rect.y + y / 1080 * rect.height, worldX: x, worldY: y };
  await page.evaluate(p => { const el = document.elementFromPoint(p.x, p.y); window.__mi7LastClick = { ...p, viewport: { width: innerWidth, height: innerHeight }, hit: el ? { tag: el.tagName, id: el.id, className: el.getAttribute('class'), zone: el.getAttribute('data-action-zone-id') } : null }; }, point);
  await page.mouse.click(point.x, point.y);
}
async function ensureWorldPointVisible(page, x, y) {
  const viewport = page.viewportSize();
  for (let attempt = 0; attempt < 8; attempt++) {
    const rect = await page.locator('#runtimeWorldLayer').boundingBox();
    assert.ok(rect, 'runtime world is visible');
    const px = rect.x + x / 1920 * rect.width, py = rect.y + y / 1080 * rect.height;
    if (px >= 4 && px < viewport.width - 4 && py >= 4 && py < viewport.height - 4) return;
    const wrap = await page.locator('.runtime-stage-wrap').boundingBox();
    const yDrag = Math.max(10, Math.min(viewport.height - 10, (wrap?.y || 0) + (wrap?.height || viewport.height) / 2));
    const startX = Math.max(10, Math.min(viewport.width - 10, px >= viewport.width ? viewport.width - 10 : 10));
    const endX = px >= viewport.width ? Math.max(8, startX - 180) : Math.min(viewport.width - 8, startX + 180);
    await page.mouse.move(startX, yDrag);
    await page.mouse.down();
    await page.mouse.move(endX, yDrag, { steps: 6 });
    await page.mouse.up();
  }
  const rect = await page.locator('#runtimeWorldLayer').boundingBox();
  const px = rect.x + x / 1920 * rect.width, py = rect.y + y / 1080 * rect.height;
  assert.ok(px >= 4 && px < viewport.width - 4 && py >= 4 && py < viewport.height - 4, `umbral visible en viewport: ${JSON.stringify({ px, py, viewport })}`);
}
async function startNavigationTrace(page) {
  await page.evaluate(() => {
    const actor = document.querySelector('#runtimeActor');
    const status = document.querySelector('#runtimeStatus');
    window.__mi7NavigationTrace = { maxLeft: parseFloat(actor.style.left), statuses: [] };
    new MutationObserver(() => {
      const left = parseFloat(actor.style.left);
      if (Number.isFinite(left)) window.__mi7NavigationTrace.maxLeft = Math.max(window.__mi7NavigationTrace.maxLeft, left);
    }).observe(actor, { attributes: true, attributeFilter: ['style'] });
    new MutationObserver(() => window.__mi7NavigationTrace.statuses.push(status.textContent || ''))
      .observe(status, { subtree: true, childList: true, characterData: true });
  });
}
async function assertSceneBackground(page, width) {
  await page.waitForFunction(expected => {
    const image = document.querySelector('#runtimeBackground');
    return image?.complete && image.naturalWidth === expected;
  }, width, { timeout: 10000 });
}
async function runViewport(viewport, mobile) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/monkeyisland7/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Jugar' }).click();
  await page.locator('#runtimeOverlay:not([hidden])').waitFor();
  await assertSceneBackground(page, 1536);

  await ensureWorldPointVisible(page, 180, 940);
  await clickWorld(page, 180, 940);
  await assertStatus(page, 'Guybrush pasó a Pasadizo de las mareas.');
  await assertSceneBackground(page, 1672);

  await ensureWorldPointVisible(page, 1700, 720);
  await startNavigationTrace(page);
  await clickWorld(page, 1700, 720);
  await assertStatus(page, 'Guybrush pasó a Muelle del contrabando.');
  const walkTrace = await page.evaluate(() => window.__mi7NavigationTrace);
  assert.ok(walkTrace.statuses.some(status => status.includes('Caminando hacia Reja derecha hacia el Muelle')), `la salida pasa por caminata: ${JSON.stringify(walkTrace)}`);
  assert.ok(walkTrace.maxLeft > 85, `Guybrush llega al umbral derecho antes de cambiar: ${JSON.stringify(walkTrace)}`);
  await assertSceneBackground(page, 1672);

  await ensureWorldPointVisible(page, 100, 460);
  await clickWorld(page, 100, 460);
  await assertStatus(page, 'Guybrush pasó a Pasadizo de las mareas.');
  await page.waitForTimeout(800);
  assert.match(await page.locator('#runtimeStatus').innerText(), /Guybrush pasó a Pasadizo de las mareas/);

  await ensureWorldPointVisible(page, 1700, 720);
  await clickWorld(page, 1700, 720);
  await assertStatus(page, 'Guybrush pasó a Muelle del contrabando.');
  await assertSceneBackground(page, 1672);
  await ensureWorldPointVisible(page, 1720, 570);
  await clickWorld(page, 1720, 570);
  await assertStatus(page, 'Guybrush pasó a Aduana de la marea.');
  await assertSceneBackground(page, 1672);
  await ensureWorldPointVisible(page, 100, 480);
  await clickWorld(page, 100, 480);
  await assertStatus(page, 'Guybrush pasó a Muelle del contrabando.');
  await ensureWorldPointVisible(page, 100, 460);
  await clickWorld(page, 100, 460);
  await assertStatus(page, 'Guybrush pasó a Pasadizo de las mareas.');
  await page.waitForTimeout(800);
  assert.match(await page.locator('#runtimeStatus').innerText(), /Guybrush pasó a Pasadizo de las mareas/);

  await ensureWorldPointVisible(page, 950, 450);
  await clickWorld(page, 950, 450);
  await assertStatus(page, 'Guybrush pasó a Calabozo de la prisión pirata.');
  await assertSceneBackground(page, 1536);
  await ensureWorldPointVisible(page, 180, 940);
  await clickWorld(page, 180, 940);
  await assertStatus(page, 'Guybrush pasó a Pasadizo de las mareas.');
  assert.deepEqual(errors, [], `sin errores de navegador (${mobile ? 'móvil' : 'escritorio'})`);
  await context.close();
  return `${mobile ? 'móvil' : 'escritorio'}: Jugar, pasadizo transitable hasta el umbral, Muelle ↔ Aduana, Muelle ↔ Pasadizo, Pasadizo ↔ Calabozo, sin rebote al aparecer`;
}

try {
  const results = [await runViewport({ width: 1440, height: 900 }, false), await runViewport({ width: 390, height: 844 }, true)];
  console.log(results.join('\n'));
} finally {
  await browser.close();
  server.close();
}
