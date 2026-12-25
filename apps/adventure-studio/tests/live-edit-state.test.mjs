import test from 'node:test';
import assert from 'node:assert/strict';
import { actionKind, setActionKind, validPolygon, newWalkArea } from '../live-edit-state.js';

test('explicit action takes precedence over stale scene destination', () => {
  for (const kind of ['none', 'talk', 'inventory']) {
    assert.equal(actionKind({ actionType: kind, targetRoomId: 'old' }), kind);
  }
  assert.equal(actionKind({ actionType: 'change-room' }), 'scene');
  assert.equal(actionKind({ targetRoomId: 'legacy' }), 'scene');
  assert.equal(actionKind({}), 'talk');
});

test('changing action clears incompatible references', () => {
  const zone = { actionType: 'scene', targetRoomId: 'room', targetHotspotId: 'arrival',
    dialogueId: 'dialogue', inventoryItemId: 'item', inventoryOperation: 'remove' };
  setActionKind(zone, 'talk');
  assert.equal(zone.targetRoomId, '');
  assert.equal(zone.targetHotspotId, '');
  assert.equal(zone.dialogueId, 'dialogue');
  assert.equal(zone.inventoryItemId, '');
  setActionKind(zone, 'none');
  assert.equal(zone.dialogueId, '');
  assert.equal(actionKind(zone), 'none');
  assert.throws(() => setActionKind(zone, 'invalid'));
});

test('walk polygons require finite, non-collinear points', () => {
  assert.equal(validPolygon([{x:0,y:0},{x:1,y:1},{x:2,y:2}]), false);
  assert.equal(validPolygon([{x:0,y:0},{x:1,y:1},{x:NaN,y:2}]), false);
  assert.equal(validPolygon([{x:0,y:0},{x:10,y:0},{x:0,y:10}]), true);
});

test('new areas use the current game resolution and independent points', () => {
  const first = newWalkArea(640, 360, 1), second = newWalkArea(640, 360, 2);
  assert.equal(validPolygon(first.points), true);
  assert.ok(first.points.every(p => p.x >= 0 && p.x <= 640 && p.y >= 0 && p.y <= 360));
  assert.notEqual(first.points, second.points);
  assert.notEqual(first.id, second.id);
});
