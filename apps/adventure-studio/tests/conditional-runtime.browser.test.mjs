// Optional real-browser integration test. Set ADVENTURE_STUDIO_BROWSER_TEST=1
// and install Playwright with Chromium (or set CHROMIUM_PATH).
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, extname} from 'node:path';
import {fileURLToPath} from 'node:url';

const enabled = process.env.ADVENTURE_STUDIO_BROWSER_TEST === '1';
const root = process.env.ADVENTURE_STUDIO_ROOT || fileURLToPath(new URL('..', import.meta.url));

test('runtime enforces conditions, completion, transitions and persisted session', {skip: !enabled}, async () => {
  const {chromium} = createRequire(import.meta.url)('playwright');
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    try {
      if (!file.startsWith(resolve(root) + '/')) throw new Error('Invalid path');
      let data = await readFile(file);
      if (path === '/') {
        data = Buffer.from(data.toString().replace(/<script type="module" src="app\.js[^"]*"><\/script>/, ''));
      }
      res.setHeader('Content-Type', ({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[extname(file)] || 'application/octet-stream');
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, args: ['--no-sandbox']});
    const page = await browser.newPage({viewport: {width: 1200, height: 800}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.evaluate(async () => {
      const {createRuntimePlayer} = await import('/runtime-player.js');
      const polygon = [{x:10,y:10},{x:390,y:10},{x:390,y:290},{x:10,y:290}];
      const zone = (id, extra) => ({id, name:id, points:[{x:100,y:100},{x:140,y:100},{x:140,y:140},{x:100,y:140}], trigger:'click-instant', ...extra});
      const tree = [{id:'games',kind:'root',children:[{id:'g',kind:'item',itemType:'game',gameId:'g',children:[
        {id:'r',kind:'item',itemType:'room',gameId:'g',label:'Sala'},
        {id:'next',kind:'item',itemType:'room',gameId:'g',label:'Otra sala'},
      ]}]}];
      const bg = {id:'bg',assetKey:'bg',width:400,height:300};
      const room = zones => ({type:'room',backgrounds:[{...bg}],defaultBackgroundId:'bg',walkAreas:[{points:polygon}],playerStart:{x:50,y:150},actionZones:zones});
      const resources = {games:{g:{settings:{width:400,height:300},variables:{unlocked:{id:'unlocked',name:'Abierta',initialValue:false}},
        rooms:{r:room([
          zone('key',{actionType:'inventory',inventoryItemId:'keyItem',setVariable:{variableId:'unlocked',value:true}}),
          zone('door',{actionType:'scene',targetRoomId:'next',condition:{variableId:'unlocked',value:true}}),
        ]),next:room([zone('back',{actionType:'scene',targetRoomId:'r',condition:{variableId:'unlocked',value:true}})])},
        inventory:{keyItem:{id:'keyItem',name:'Llave',visibleInPouch:false}},characters:{},dialogues:{},audio:{}}}};
      const blob = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="white"/></svg>'], {type:'image/svg+xml'});
      const button = document.createElement('button');
      const player = createRuntimePlayer({getTree:()=>tree,getResources:()=>resources,getActiveNode:()=>tree[0].children[0].children[0],assets:{get:async()=>blob},playButton:button,editingEnabled:false});
      window.fixture = {player, resources};
      await player.open();
    });
    const clickZone = id => page.evaluate(id => {
      const el = document.querySelector('[data-action-zone-id="' + id + '"]');
      if (!el) throw Error('Missing zone ' + id);
      const rect = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:rect.x+rect.width/2,clientY:rect.y+rect.height/2}));
    }, id);
    const waitZone = id => page.waitForSelector('[data-action-zone-id="' + id + '"]', {state:'attached'});
    await waitZone('door');
    await clickZone('door');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('[data-action-zone-id="back"]').count(), 0, 'locked door must not transition');
    await clickZone('key');
    await clickZone('door');
    await waitZone('back');
    await clickZone('back');
    await waitZone('door');
    await clickZone('door');
    await waitZone('back');
    await page.evaluate(async () => { window.fixture.player.close(); await window.fixture.player.open(); });
    await waitZone('back');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('adventureStudioPlayStateV1:g')));
    assert.equal(saved.roomId, 'next');
    assert.equal(saved.variables.unlocked, true);
    assert.deepEqual(saved.inventory, ['keyItem']);
    assert.ok(Number.isFinite(saved.position.x) && Number.isFinite(saved.position.y));
    assert.ok(saved.facing === -1 || saved.facing === 1);
    // Verify restoration from a deliberately changed persisted position and facing.
    await page.evaluate(async () => {
      window.fixture.player.close();
      const key = 'adventureStudioPlayStateV1:g';
      const state = JSON.parse(localStorage.getItem(key));
      state.position = {x:120,y:180};
      state.facing = -1;
      localStorage.setItem(key, JSON.stringify(state));
      await window.fixture.player.open();
    });
    await waitZone('back');
    const restored = await page.evaluate(() => JSON.parse(localStorage.getItem('adventureStudioPlayStateV1:g')));
    assert.deepEqual(restored.position, {x:120,y:180});
    assert.equal(restored.facing, -1);
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', {name:'Menú', exact:true}).click();
    await page.getByRole('button', {name:'Nueva partida', exact:true}).click();
    await waitZone('door');
    const fresh = await page.evaluate(() => JSON.parse(localStorage.getItem('adventureStudioPlayStateV1:g')));
    assert.equal(fresh.roomId, 'r');
    assert.equal(fresh.variables.unlocked, false);
    assert.deepEqual(fresh.inventory, []);
    assert.equal(fresh.facing, 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
