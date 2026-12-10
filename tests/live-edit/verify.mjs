import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(root, 'fixture');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(fixture, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(fixture + path.sep) && file !== path.join(fixture, 'index.html')) { res.writeHead(403).end(); return; }
  fs.readFile(file, (error, data) => { if (error) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(data); });
});
await new Promise(resolve => server.listen(4173, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const results = [];
const check = (condition, message) => { assert.ok(condition, message); results.push(message); };
async function shot(page, name) { await page.screenshot({ path: path.join(shots, name + '.jpg'), type: 'jpeg', quality: 62, fullPage: false }); }
async function launch(viewport, prefix) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.stack || error.message));
  await page.goto('http://127.0.0.1:4173/');
  await page.locator('#fixtureLaunch').click();
  const rootWindow = page.locator('#runtimeToolbar');
  try { await rootWindow.waitFor({ state: 'visible', timeout: 12000 }); } catch (error) {
    const state = await page.evaluate(() => ({ overlayHidden: document.querySelector('#runtimeOverlay').hidden, toolbarHidden: document.querySelector('#runtimeToolbar').hidden, menuHidden: document.querySelector('#runtimeMenuPanel').hidden, liveChecked: document.querySelector('#runtimeLiveModeToggle').checked, status: document.querySelector('#runtimeStatus').textContent, startError: window.fixtureState?.startError || null, stageMatches: document.querySelectorAll('.runtime-stage-wrap').length, stageInsideOverlay: Boolean(document.querySelector('#runtimeOverlay .runtime-stage-wrap')), overlayTail: document.querySelector('#runtimeOverlay')?.innerHTML.slice(-400) || null }));
    throw new Error(`No abrió la ventana raíz: ${JSON.stringify(state)}; page errors=${JSON.stringify(pageErrors)}; ${error.message}`);
  }
  const rootRect = await rootWindow.boundingBox();
  const view = page.viewportSize();
  const rootStyle = await rootWindow.evaluate(el => getComputedStyle(el).backgroundColor);
  const xBox = await page.locator('#runtimeToolbarCloseButton').boundingBox();
  check(rootRect && rootRect.width <= view.width && rootRect.x >= 0 && rootRect.x + rootRect.width <= view.width + 1, `${prefix}: ventana raíz dentro del viewport`);
  check(rootStyle !== 'rgba(0, 0, 0, 0)' && rootStyle !== 'transparent', `${prefix}: raíz con superficie visible`);
  check(xBox && xBox.width >= 40 && xBox.height >= 40 && xBox.x >= rootRect.x && xBox.y >= rootRect.y, `${prefix}: X raíz alineada dentro del encabezado`);
  check(await page.locator('#runtimeLiveEditTitle').innerText() === 'Live Edit', `${prefix}: título Live Edit presente en la ventana raíz`);
  const rootControls = await page.locator('.runtime-actions .runtime-live-control').evaluateAll(nodes => nodes.map(el => ({ id: el.id, background: getComputedStyle(el).backgroundColor })));
  await shot(page, `${prefix}-01-raiz`);
  check(rootControls.length === 7 && rootControls.every(item => item.background === rootControls[0]?.background && item.background !== 'rgb(255, 255, 255)'), `${prefix}: los seis botones raíz comparten estilo y contenedor ${JSON.stringify(rootControls)}`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${prefix}: sin desborde horizontal`);

  const toolbarClose = page.locator('#runtimeToolbarCloseButton');
  check(await rootWindow.locator('.runtime-toolbar-header #runtimeToolbarCloseButton').count() === 1, `${prefix}: X está dentro del encabezado raíz`);
  await toolbarClose.click();
  await rootWindow.waitFor({ state: 'hidden' });
  check(await rootWindow.isHidden(), `${prefix}: X raíz cierra Live Edit`);
  await page.waitForFunction(() => document.activeElement?.id === 'runtimeMenuButton');
  check(await page.locator('#runtimeMenuButton').evaluate(el => document.activeElement === el), `${prefix}: X raíz devuelve foco al menú`);
  await page.locator('#runtimeMenuButton').click();
  await page.locator('#runtimeLiveModeToggle').click();

  await page.locator('#runtimeScenesButton').click();
  const scene = page.locator('#runtimeScenesPanel');
  await scene.waitFor({ state: 'visible' });
  await alignedPair(page, scene, prefix + ': Escena');
  const sceneRect = await scene.boundingBox();
  if (viewport.width < 500) check(sceneRect && sceneRect.x >= 0 && sceneRect.y >= 0 && sceneRect.x + sceneRect.width <= view.width + 1 && sceneRect.y + sceneRect.height <= view.height + 1, `${prefix}: ventana Escena completa dentro del viewport ${JSON.stringify(sceneRect)}`);
  await shot(page, `${prefix}-02-escena`);
  const originalName = await page.locator('#runtimeSceneSelect').inputValue().catch(async () => page.locator('#runtimeSceneRenameName').getAttribute('value'));
  await page.locator('#runtimeSceneRenameButton').click();
  await page.locator('#runtimeSceneRenameName').fill('Escena ficticia editada');
  await page.locator('#runtimeSceneRenameSaveButton').click();
  await page.locator('#runtimeSceneCloseButton').click();
  check(await page.locator('#runtimeScenesPanel').isHidden(), `${prefix}: × cancela y cierra Escena`);
  check((await page.evaluate(() => window.fixtureState.commits.filter(x => x[0] === 'scene').length)) === 0, `${prefix}: × de Escena no persiste el borrador`);
  const roomNameAfterCancel = await page.evaluate(() => window.fixtureState.tree[0].children[0].children.find(x => x.sectionKey === 'rooms').children[0].label);
  check(roomNameAfterCancel === 'Habitación de prueba', `${prefix}: × de Escena restaura el nombre original`);
  await page.locator('#runtimeScenesButton').click();
  await page.locator('#runtimeSceneRenameButton').click();
  await page.locator('#runtimeSceneRenameName').fill('Escena ficticia guardada');
  await page.locator('#runtimeSceneRenameSaveButton').click();
  await page.locator('#runtimeSceneSaveButton').click();
  check((await page.evaluate(() => window.fixtureState.commits.filter(x => x[0] === 'scene').length)) === 1, `${prefix}: ✓ de Escena persiste una vez`);

  await page.locator('#runtimePersonajeButton').click();
  const character = page.locator('#runtimePersonajePanel');
  await character.waitFor({ state: 'visible' });
  check(await page.locator('#runtimePersonajePanelName').isVisible() && await page.locator('#runtimeTalkButton').isVisible(), `${prefix}: Personaje muestra controles y Hablar`);
  await alignedPair(page, character, prefix + ': Personaje');
  await shot(page, `${prefix}-03-personaje`);
  await page.locator('#runtimeTalkButton').click();
  check((await page.locator('#runtimeStatus').innerText()).toLocaleLowerCase('es').includes('hablando'), `${prefix}: Hablar ejecuta la acción existente`);
  await page.locator('#runtimeCharacterCloseButton').click();

  await page.locator('#runtimeActionZonesToggle').click();
  const hotspot = page.locator('#runtimeHotspotWindow');
  await hotspot.waitFor({ state: 'visible' });
  await alignedPair(page, hotspot, prefix + ': Hot Spots');
  await page.locator('#runtimeHotspotActionType').selectOption('talk');
  await page.locator('#runtimeHotspotDialogue').selectOption('__new_dialogue__');
  const dialogueName = page.locator('#runtimeDialogueNameInput');
  await dialogueName.waitFor({ state: 'visible' });
  await page.locator('#runtimeDialogueNameCancel').click();
  check(await page.locator('#runtimeDialoguesWindow').isHidden(), `${prefix}: cancelar el nombre vuelve al Hot Spot`);
  check((await page.evaluate(() => Object.keys(window.fixtureState.resources.games['fixture-game'].dialogues).length)) === 1, `${prefix}: cancelar el nombre no crea diálogo`);
  check(await page.locator('#runtimeHotspotDialogue').inputValue() === '', `${prefix}: cancelar el nombre deja diálogo sin vínculo`);
  await page.locator('#runtimeHotspotDialogue').selectOption('__new_dialogue__');
  await page.locator('#runtimeDialogueNameInput').fill('Diálogo ficticio guardado');
  await page.locator('#runtimeDialogueNameContinue').click();
  await page.locator('#runtimeDialogueAddLine').click();
  const text = page.locator('#runtimeDialogueLines textarea').first();
  await text.fill('Texto inventado para la verificación.');
  await alignedPair(page, page.locator('#runtimeDialoguesWindow'), prefix + ': Diálogo');
  const dialogueRect = await page.locator('#runtimeDialoguesWindow').boundingBox();
  if (viewport.width < 500) check(dialogueRect && dialogueRect.x >= 0 && dialogueRect.y >= 0 && dialogueRect.x + dialogueRect.width <= view.width + 1 && dialogueRect.y + dialogueRect.height <= view.height + 1, `${prefix}: ventana Diálogos completa dentro del viewport ${JSON.stringify(dialogueRect)}`);
  await shot(page, `${prefix}-04-dialogo`);
  await page.locator('#runtimeDialogueSave').click();
  const afterSave = await page.evaluate(() => ({
    dialogueCount: Object.keys(window.fixtureState.resources.games['fixture-game'].dialogues).length,
    linked: window.fixtureState.resources.games['fixture-game'].rooms['fixture-room'].actionZones[0].dialogueId,
    treeLabels: window.fixtureState.tree[0].children[0].children.find(x => x.sectionKey === 'dialogues').children.map(x => x.label)
  }));
  check(afterSave.dialogueCount === 2 && afterSave.linked && afterSave.treeLabels.includes('Diálogo ficticio guardado'), `${prefix}: ✓ guarda el diálogo y lo vincula al Hot Spot`);
  await page.locator('#runtimeHotspotCancelButton').click();
  const afterOuterCancel = await page.evaluate(() => ({
    dialogueCount: Object.keys(window.fixtureState.resources.games['fixture-game'].dialogues).length,
    linked: window.fixtureState.resources.games['fixture-game'].rooms['fixture-room'].actionZones[0].dialogueId
  }));
  check(afterOuterCancel.dialogueCount === 2 && afterOuterCancel.linked === 'fixture-dialogue', `${prefix}: × de Hot Spot revierte la acción y conserva el diálogo guardado`);

  // New page, independent state: cancel the dialogue editor itself before saving.
  await page.close();
  const cancelPage = await context.newPage();
  cancelPage.on('pageerror', error => pageErrors.push(error.stack || error.message));
  await cancelPage.goto('http://127.0.0.1:4173/');
  await cancelPage.locator('#fixtureLaunch').click();
  await cancelPage.locator('#runtimeToolbar').waitFor({ state: 'visible', timeout: 12000 });
  await cancelPage.locator('#runtimeActionZonesToggle').click();
  await cancelPage.locator('#runtimeHotspotDialogue').selectOption('__new_dialogue__');
  await cancelPage.locator('#runtimeDialogueNameInput').fill('Diálogo que se cancela');
  await cancelPage.locator('#runtimeDialogueNameContinue').click();
  await cancelPage.locator('#runtimeDialogueWindowClose').click();
  const afterEditorCancel = await cancelPage.evaluate(() => ({
    dialogueCount: Object.keys(window.fixtureState.resources.games['fixture-game'].dialogues).length,
    linked: window.fixtureState.resources.games['fixture-game'].rooms['fixture-room'].actionZones[0].dialogueId
  }));
  check(afterEditorCancel.dialogueCount === 1 && afterEditorCancel.linked === '', `${prefix}: × del diálogo nuevo no guarda ni vincula`);
  const mobileDialogRect = await cancelPage.locator('#runtimeDialoguesWindow').boundingBox().catch(() => null);
  if (viewport.width < 500 && mobileDialogRect) check(mobileDialogRect.x >= 0 && mobileDialogRect.x + mobileDialogRect.width <= viewport.width + 1, `${prefix}: diálogo móvil dentro del viewport`);
  check(pageErrors.length === 0, `${prefix}: sin errores JavaScript (${pageErrors.join('; ') || 'ok'})`);
  await context.close();
}
async function alignedPair(page, panel, label) {
  const buttons = panel.locator('.as-window-header-actions button');
  const cancel = buttons.first();
  const save = buttons.last();
  const a = await cancel.boundingBox();
  const b = await save.boundingBox();
  check(Boolean(a && b && Math.abs(a.width-b.width)<=2 && Math.abs(a.height-b.height)<=2 && Math.abs(a.y-b.y)<=2 && b.x>a.x), `${label}: × y ✓ de igual tamaño y alineadas`);
}
try {
  await launch({ width: 1440, height: 900 }, 'desktop');
  await launch({ width: 390, height: 844 }, 'movil');
  console.log('LIVE_EDIT_RESULTS=' + JSON.stringify(results));
  for (const file of fs.readdirSync(shots)) {
    const full = fs.readFileSync(path.join(shots, file));
    console.log('LIVE_EDIT_SHOT=' + file + '::' + full.toString('base64'));
  }
} finally {
  await browser.close();
  server.close();
}
