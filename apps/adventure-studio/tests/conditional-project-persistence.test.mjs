import test from 'node:test';
import assert from 'node:assert/strict';
import { saveProject, loadResources, loadTree, ensureGameResource, ensureResource, initialTree } from '../project-model.js';

function installStorage() {
  const entries = new Map();
  globalThis.localStorage = {
    getItem: key => entries.has(key) ? entries.get(key) : null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: key => entries.delete(key),
  };
}

test('project storage retains variable definitions and hotspot settings', () => {
  installStorage();
  const resources = {games: {g: {
    variables: {unlocked: {id: 'unlocked', name: 'Abierta', initialValue: false}},
    rooms: {r: {id: 'r', type: 'room', actionZones: [
      {id: 'key', setVariable: {variableId: 'unlocked', value: true}},
      {id: 'door', condition: {variableId: 'unlocked', value: true}, targetRoomId: 'next'},
    ]}},
  }}};
  saveProject({tree: initialTree(), resources, selectedId: 'games', activeEditorId: null});
  const restored = loadResources();
  const game = ensureGameResource(restored, 'g');
  const room = ensureResource(restored, {kind: 'item', itemType: 'room', id: 'r', gameId: 'g'});
  assert.deepEqual(game.variables, resources.games.g.variables);
  assert.deepEqual(room.actionZones, resources.games.g.rooms.r.actionZones);
  assert.equal(loadTree()[0].id, 'games');
});

test('legacy projects without variables or conditional hotspots still load', () => {
  installStorage();
  const resources = {games: {g: {rooms: {r: {actionZones: [{id: 'old', actionType: 'scene'}]}}}}};
  saveProject({tree: initialTree(), resources, selectedId: 'games', activeEditorId: null});
  const restored = loadResources();
  const room = ensureResource(restored, {kind: 'item', itemType: 'room', id: 'r', gameId: 'g'});
  assert.equal(room.actionZones[0].id, 'old');
  assert.ok(restored.games.g);
});
