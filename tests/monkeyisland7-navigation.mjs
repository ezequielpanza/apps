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
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pathname = decodeURIComponent(url.pathname);
  if (pathname.startsWith('/api/')) {
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    try {
      const upstream = await fetch(`https://adventure-studio.pages.dev${url.pathname}${url.search}`, { cache: 'no-store' });
      const body = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch (error) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end(`Live Edit API proxy failed: ${error.message}`);
    }
    return;
  }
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
const baseUrl = (process.env.MI7_BASE_URL || `http://127.0.0.1:${address.port}`).replace(/\/$/, '');
async function waitForPublishedTouchFix() {
  if (!process.env.MI7_BASE_URL) return;
  const deadline = Date.now() + 180000;
  let last = 'sin respuesta';
  while (Date.now() < deadline) {
    try {
      const [pageResponse, runtimeResponse, workerResponse] = await Promise.all([
        fetch(`${baseUrl}/monkeyisland7/?touch-check=${Date.now()}`, { cache: 'no-store' }),
        fetch(`${baseUrl}/runtime-player.js?v=cloud-authoritative-1&touch-check=${Date.now()}`, { cache: 'no-store' }),
        fetch(`${baseUrl}/monkeyisland7/sw.js?touch-check=${Date.now()}`, { cache: 'no-store' })
      ]);
      const [pageSource, runtimeSource, workerSource] = await Promise.all([pageResponse.text(), runtimeResponse.text(), workerResponse.text()]);
      last = `html=${pageResponse.status}, runtime=${runtimeResponse.status}, service-worker=${workerResponse.status}`;
      if (pageResponse.ok && runtimeResponse.ok && workerResponse.ok && pageSource.includes('#runtimeOverlay .runtime-stage-wrap{touch-action:none}') && runtimeSource.includes('pendingTouchTap') && workerSource.includes('v106-hotspot-destination')) return;
    } catch (error) { last = error.message; }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  throw new Error(`Cloudflare todavía no sirve la corrección táctil esperada: ${last}`);
}
await waitForPublishedTouchFix();

const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function assertStatus(page, text) {
  try {
    await page.waitForFunction(value => document.querySelector('#runtimeStatus')?.textContent.includes(value), text, { timeout: 15000 });
  } catch (error) {
    const state = await page.evaluate(() => ({ status: document.querySelector('#runtimeStatus')?.textContent, actor: { left: document.querySelector('#runtimeActor')?.style.left, top: document.querySelector('#runtimeActor')?.style.top, className: document.querySelector('#runtimeActor')?.className }, world: document.querySelector('#runtimeWorldLayer')?.getBoundingClientRect().toJSON(), lastClick: window.__mi7LastClick, pointerEvents: window.__mi7PointerEvents }));
    throw new Error(`No apareció «${text}»; estado actual: ${JSON.stringify(state)}; ${error.message}`);
  }
}
async function clickWorld(page, x, y, mobile = false) {
  const rect = await page.locator('#runtimeWorldLayer').boundingBox();
  assert.ok(rect, 'runtime world is visible');
  const point = { x: rect.x + x / 1920 * rect.width, y: rect.y + y / 1080 * rect.height, worldX: x, worldY: y };
  await page.evaluate(p => { const el = document.elementFromPoint(p.x, p.y),svg=document.querySelector('#runtimeActionLayer'),svgPoint=svg.createSVGPoint();svgPoint.x=p.x;svgPoint.y=p.y;const matrix=svg.getScreenCTM();window.__mi7LastClick = { ...p, viewport: { width: innerWidth, height: innerHeight }, hit: el ? { tag: el.tagName, id: el.id, className: el.getAttribute('class'), zone: el.getAttribute('data-action-zone-id') } : null, svgRect:svg.getBoundingClientRect().toJSON(),viewBox:svg.getAttribute('viewBox'),localPoint:matrix?(()=>{const local=svgPoint.matrixTransform(matrix.inverse());return{x:local.x,y:local.y};})():null,polygons:Array.from(svg.querySelectorAll('polygon')).map(poly=>({id:poly.dataset.actionZoneId,points:poly.getAttribute('points')})) }; }, point);
  await page.evaluate(() => { const wrap = document.querySelector('.runtime-stage-wrap'); if (!window.__mi7PointerEvents) { window.__mi7PointerEvents = []; for (const type of ['pointerdown','pointerup','pointercancel','click']) wrap.addEventListener(type, event => window.__mi7PointerEvents.push({ type, pointerType: event.pointerType || '', x: event.clientX, y: event.clientY, defaultPrevented: event.defaultPrevented, zone: event.target.closest('[data-action-zone-id]')?.dataset.actionZoneId || '' }), true); } });
  if (mobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
}
async function dragViewport(page, from, to, mobile) {
  if (!mobile) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    return;
  }
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
  for (let step = 1; step <= 8; step++) {
    const ratio = step / 8;
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio, id: 1 }] });
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
}
async function ensureWorldPointVisible(page, x, y, mobile) {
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
    await dragViewport(page, { x: startX, y: yDrag }, { x: endX, y: yDrag }, mobile);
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
async function waitForCloudProject(page) {
  await page.waitForFunction(() => ['ready', 'error'].includes(document.documentElement.dataset.mi7CloudProject), { timeout: 20000 });
  const state = await page.evaluate(() => ({ status: document.documentElement.dataset.mi7CloudProject, error: document.documentElement.dataset.mi7CloudError || '' }));
  assert.equal(state.status, 'ready', `Cloudflare project load failed: ${JSON.stringify(state)}`);
}
async function assertSceneBackground(page, width) {
  await page.waitForFunction(expected => {
    const image = document.querySelector('#runtimeBackground');
    return image?.complete && image.naturalWidth === expected;
  }, width, { timeout: 10000 });
}
async function seedLegacyGameData(context) {
  await context.addInitScript(async () => {
    if (location.origin === 'null' || !location.pathname.startsWith('/monkeyisland7')) return;
    if (sessionStorage.getItem('__mi7LegacySeeded')) return;
    sessionStorage.setItem('__mi7LegacySeeded', 'yes');
    const gameId = 'game-2f777638-936f-4a50-94c3-38369f415d19';
    const passageId = 'room-bb8fb2a8-c231-4022-87c6-d6b6ac099881';
    const staleZones = [{ id: 'hotspot-9xr1hx7p', name: 'Copia local obsoleta', points: [{ x: 1500, y: 400 }, { x: 1910, y: 400 }, { x: 1910, y: 800 }], trigger: 'click-instant', actionType: 'talk' }];
    localStorage.setItem('adventureStudioLiveActionZonesV1:' + gameId + ':' + passageId, JSON.stringify(staleZones));
    localStorage.setItem('adventureStudioLiveWalkAreasV1:' + gameId + ':' + passageId, JSON.stringify([{ id: 'old-floor', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] }]));
    localStorage.setItem('adventureStudioLiveScenesV1:' + gameId, JSON.stringify({ rooms: {}, removedRoomIds: ['room-muelle-contrabando', 'room-aduana-marea'] }));
    localStorage.setItem('adventureStudioLiveInventarioTreeV1:' + gameId, JSON.stringify([{ id: 'stale-tree' }]));
    localStorage.setItem('adventureStudioLiveInventarioV1:' + gameId, JSON.stringify({ stale: true }));
    localStorage.setItem('adventureStudioLiveDialoguesV1:' + gameId, JSON.stringify({ stale: true }));
    localStorage.setItem('adventureStudioLiveActionZonesV1:other-game:room-1', JSON.stringify([{ id: 'keep-other-game' }]));
    localStorage.setItem('adventureStudioLiveWalkAreasV1:other-game:room-1', JSON.stringify([{ id: 'keep-other-floor' }]));
    localStorage.setItem('adventureStudioLiveActionZonesV1:' + gameId + '-not-the-game:room-1', JSON.stringify([{ id: 'keep-prefix-neighbor' }]));
    localStorage.setItem('adventureStudioLiveScenesV1:' + gameId + '-not-the-game', JSON.stringify({ keep: true }));
    localStorage.setItem('unrelatedUserPreference', 'keep');
    if ('caches' in globalThis) {
      const retired = await caches.open('monkey-island-7-v101-scenes');
      await retired.put(location.origin + '/monkeyisland7/retired-probe', new Response('old game cache'));
      const previous = await caches.open('monkey-island-7-v102-cloud-authoritative');
      await previous.put(location.origin + '/runtime-player.js?v=cloud-authoritative-1', new Response('stale MI7 runtime'));
      const other = await caches.open('unrelated-game-cache');
      await other.put(location.origin + '/other-game/probe', new Response('keep other cache'));
    }
  });
}

async function assertLegacyCleanup(page) {
  const state = await page.evaluate(() => {
    const gameId = 'game-2f777638-936f-4a50-94c3-38369f415d19';
    const stale = [
      'adventureStudioLiveActionZonesV1:' + gameId + ':room-bb8fb2a8-c231-4022-87c6-d6b6ac099881',
      'adventureStudioLiveWalkAreasV1:' + gameId + ':room-bb8fb2a8-c231-4022-87c6-d6b6ac099881',
      'adventureStudioLiveScenesV1:' + gameId,
      'adventureStudioLiveInventarioTreeV1:' + gameId,
      'adventureStudioLiveInventarioV1:' + gameId,
      'adventureStudioLiveDialoguesV1:' + gameId
    ];
    return {
      staleKeysRemaining: stale.filter(key => localStorage.getItem(key) !== null),
      otherGameZone: localStorage.getItem('adventureStudioLiveActionZonesV1:other-game:room-1'),
      otherGameFloor: localStorage.getItem('adventureStudioLiveWalkAreasV1:other-game:room-1'),
      prefixNeighbor: localStorage.getItem('adventureStudioLiveActionZonesV1:' + gameId + '-not-the-game:room-1'),
      scenePrefixNeighbor: localStorage.getItem('adventureStudioLiveScenesV1:' + gameId + '-not-the-game'),
      unrelatedPreference: localStorage.getItem('unrelatedUserPreference'),
    };
  });
  assert.deepEqual(state.staleKeysRemaining, [], `se eliminaron únicamente los overlays del juego: ${JSON.stringify(state)}`);
  assert.ok(state.otherGameZone && state.otherGameFloor && state.prefixNeighbor && state.scenePrefixNeighbor && state.unrelatedPreference, `se conservaron los datos ajenos: ${JSON.stringify(state)}`);
}

async function waitForServiceWorker(page) {
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return;
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !('serviceWorker' in navigator) || navigator.serviceWorker.controller !== null);
}

async function runViewport(viewport, mobile, { legacy = true, serviceWorker = true } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1, serviceWorkers: serviceWorker ? 'allow' : 'block' });
  if (legacy) await seedLegacyGameData(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${baseUrl}/monkeyisland7/`, { waitUntil: 'networkidle' });
  await waitForCloudProject(page);
  if (serviceWorker) {
    await waitForServiceWorker(page);
    const cacheState = await page.evaluate(async () => {
      const keys = await caches.keys();
      const own = await caches.open('monkey-island-7-v103-touch-input');
      const projectUrl = new URL('./monkeyisland7.asproject.json?rev=cloud-authoritative-1', location.href).href;
      return { keys, controller: Boolean(navigator.serviceWorker.controller), projectCached: Boolean(await own.match(projectUrl)) };
    });
    assert.ok(cacheState.controller, `la PWA de MI7 controla la página: ${JSON.stringify(cacheState)}`);
    assert.ok(cacheState.keys.includes('unrelated-game-cache'), `se conserva la caché de otro juego: ${JSON.stringify(cacheState)}`);
    assert.ok(!cacheState.keys.includes('monkey-island-7-v101-scenes') && !cacheState.keys.includes('monkey-island-7-v102-cloud-authoritative'), `solo se retira las cachés antiguas de MI7: ${JSON.stringify(cacheState)}`);
    assert.equal(cacheState.projectCached, false, 'el export publicado no queda guardado en caché local de la PWA');
    await page.reload({ waitUntil: 'networkidle' });
    await waitForCloudProject(page);
  }
  if (legacy) await assertLegacyCleanup(page);
  await page.getByRole('button', { name: 'Jugar' }).click();
  await page.locator('#runtimeOverlay:not([hidden])').waitFor();
  await page.locator('#runtimeMenuButton').click();
  await page.locator('#runtimeMenuPanel:not([hidden])').waitFor();
  await page.waitForFunction(() => document.querySelector('#runtimeLiveModeToggle')?.disabled === false);
  assert.equal(await page.locator('#runtimeLiveModeToggle').isDisabled(), false, 'Live Edit permite iniciar la autenticación del juego');
  await page.locator('.runtime-live-switch').click();
  const passwordDialog = page.getByRole('dialog');
  await passwordDialog.waitFor();
  assert.match(await passwordDialog.innerText(), /Contraseña de edición de Monkey Island 7/);
  await passwordDialog.getByRole('button', { name: 'Cancelar' }).click();
  await page.waitForFunction(() => !document.querySelector('#runtimeLiveModeToggle')?.checked);
  assert.equal(await page.locator('.runtime-live-unavailable').innerText(), 'La edición de Monkey Island 7 requiere validar la clave del juego.');
  await page.waitForFunction(() => document.querySelector('#runtimeLiveModeToggle')?.disabled === false);
  assert.equal(await page.locator('#runtimeLiveModeToggle').isDisabled(), false);
  await page.locator('#runtimeMenuResumeButton').click();
  if (legacy) assert.equal(await page.locator('[data-action-zone-id="hotspot-9xr1hx7p"]').count(), 0, 'Jugar no dibuja el Hot Spot local antiguo');
  await assertSceneBackground(page, 1536);

  await ensureWorldPointVisible(page, 180, 700, mobile);
  await clickWorld(page, 180, 700, mobile);
  await assertStatus(page, 'Guybrush pasó a Pasadizo de las mareas.');
  const remainingGameDrafts = await page.evaluate(() => {
    const gameId='game-2f777638-936f-4a50-94c3-38369f415d19';
    const exact=['adventureStudioLiveInventarioTreeV1:'+gameId,'adventureStudioLiveScenesV1:'+gameId,'adventureStudioLiveInventarioV1:'+gameId,'adventureStudioLiveDialoguesV1:'+gameId];
    const prefixes=['adventureStudioLiveWalkAreasV1:'+gameId+':','adventureStudioLiveActionZonesV1:'+gameId+':'];
    return Array.from({length:localStorage.length},(_,index)=>localStorage.key(index)).filter(key=>exact.includes(key)||prefixes.some(prefix=>key.startsWith(prefix)));
  });
  assert.deepEqual(remainingGameDrafts, [], 'Live Edit no vuelve a guardar una copia local de MI7');
  await assertSceneBackground(page, 1672);

  await ensureWorldPointVisible(page, 1700, 720, mobile);
  await startNavigationTrace(page);
  await clickWorld(page, 1700, 720, mobile);
  await assertStatus(page, 'Guybrush pasó a Muelle del contrabando.');
  const walkTrace = await page.evaluate(() => window.__mi7NavigationTrace);
  assert.ok(walkTrace.statuses.some(status => status.includes('Caminando hacia Reja derecha hacia el Muelle')), `la salida pasa por caminata: ${JSON.stringify(walkTrace)}`);
  assert.ok(walkTrace.maxLeft > 85, `Guybrush llega al umbral derecho antes de cambiar: ${JSON.stringify(walkTrace)}`);
  await assertSceneBackground(page, 1672);

  await ensureWorldPointVisible(page, 100, 460, mobile);
  await clickWorld(page, 100, 460, mobile);
  await assertStatus(page, 'Guybrush pasó a Pasadizo de las mareas.');
  await page.waitForTimeout(800);
  assert.match(await page.locator('#runtimeStatus').innerText(), /Guybrush pasó a Pasadizo de las mareas/);

  await ensureWorldPointVisible(page, 1700, 720, mobile);
  await clickWorld(page, 1700, 720, mobile);
  await assertStatus(page, 'Guybrush pasó a Muelle del contrabando.');
  await assertSceneBackground(page, 1672);
  await ensureWorldPointVisible(page, 1720, 570, mobile);
  await clickWorld(page, 1720, 570, mobile);
  await assertStatus(page, 'Guybrush pasó a Aduana de la marea.');
  await assertSceneBackground(page, 1672);
  await ensureWorldPointVisible(page, 100, 480, mobile);
  await clickWorld(page, 100, 480, mobile);
  await assertStatus(page, 'Guybrush pasó a Muelle del contrabando.');
  await ensureWorldPointVisible(page, 100, 460, mobile);
  await clickWorld(page, 100, 460, mobile);
  await assertStatus(page, 'Guybrush pasó a Pasadizo de las mareas.');
  await page.waitForTimeout(800);
  assert.match(await page.locator('#runtimeStatus').innerText(), /Guybrush pasó a Pasadizo de las mareas/);

  await ensureWorldPointVisible(page, 950, 450, mobile);
  await clickWorld(page, 950, 450, mobile);
  await assertStatus(page, 'Guybrush pasó a Calabozo de la prisión pirata.');
  await assertSceneBackground(page, 1536);
  await ensureWorldPointVisible(page, 180, 700, mobile);
  await clickWorld(page, 180, 700, mobile);
  await assertStatus(page, 'Guybrush pasó a Pasadizo de las mareas.');
  assert.deepEqual(errors, [], `sin errores de navegador (${mobile ? 'móvil' : 'escritorio'})`);
  await context.close();
  return `${mobile ? 'móvil táctil' : 'escritorio'}${legacy ? ' con copia local vieja' : ' con perfil limpio'}: export Cloudflare, solo se borra el estado de MI7, Live Edit desactivado, Jugar y recorrido Calabozo ↔ Pasadizo ↔ Muelle ↔ Aduana, regreso sin bucle`;
}

async function invalidExportKeepsLocalDraft(){
  const context=await browser.newContext({serviceWorkers:'block'});
  await seedLegacyGameData(context);
  const page=await context.newPage();
  await page.route('**/monkeyisland7.asproject.json**',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({format:'wrong-project'})}));
  await page.goto(`${baseUrl}/monkeyisland7/`,{waitUntil:'networkidle'});
  await page.waitForFunction(()=>document.documentElement.dataset.mi7CloudProject==='error');
  const staleKey='adventureStudioLiveActionZonesV1:game-2f777638-936f-4a50-94c3-38369f415d19:room-bb8fb2a8-c231-4022-87c6-d6b6ac099881';
  assert.notEqual(await page.evaluate(key=>localStorage.getItem(key),staleKey),null,'un export incompleto no autoriza borrar la copia local');
  await page.getByRole('button',{name:'Jugar'}).click();
  await page.waitForFunction(()=>document.querySelector('#room-status')?.textContent.includes('No se pudo confirmar el proyecto de Cloudflare'));
  await context.close();
}

try {
  const results = [
    await runViewport({ width: 1440, height: 900 }, false, { legacy: true, serviceWorker: true }),
    await runViewport({ width: 390, height: 844 }, true, { legacy: true, serviceWorker: true }),
    await runViewport({ width: 1440, height: 900 }, false, { legacy: false, serviceWorker: false })
  ];
  await invalidExportKeepsLocalDraft();
  results.push('export incompleto: copia local y datos ajenos preservados');
  console.log(results.join('\n'));
} finally {
  await browser.close();
  server.close();
}
