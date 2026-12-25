import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVariableState,
  meetsCondition,
  applyVariableAssignment,
} from '../conditional-variables.js';

const game = {
  variables: {
    unlocked: { id: 'unlocked', name: 'Puerta abierta', initialValue: false },
    visited: { id: 'visited', name: 'Visitado', initialValue: true },
  },
};
const door = { condition: { variableId: 'unlocked', value: true } };
const key = { setVariable: { variableId: 'unlocked', value: true } };

test('initial boolean state is independent for each play session', () => {
  const first = createVariableState(game);
  const second = createVariableState(game);
  assert.equal(first.unlocked, false);
  assert.equal(first.visited, true);
  applyVariableAssignment(key, first);
  assert.equal(first.unlocked, true);
  assert.equal(second.unlocked, false);
  assert.equal(game.variables.unlocked.initialValue, false);
});

test('unconditional and boolean conditions respect both values', () => {
  const state = createVariableState(game);
  assert.equal(meetsCondition({}, state), true);
  assert.equal(meetsCondition(door, state), false);
  assert.equal(meetsCondition({condition: {variableId: 'unlocked', value: false}}, state), true);
  applyVariableAssignment(key, state);
  assert.equal(meetsCondition(door, state), true);
  assert.equal(meetsCondition({condition: {variableId: 'unlocked', value: false}}, state), false);
});

test('door and key progression, including closing again', () => {
  const state = createVariableState(game);
  assert.equal(meetsCondition(door, state), false);
  applyVariableAssignment(key, state);
  assert.equal(meetsCondition(door, state), true);
  applyVariableAssignment({setVariable: {variableId: 'unlocked', value: false}}, state);
  assert.equal(meetsCondition(door, state), false);
  assert.equal(state.visited, true);
});

test('legacy projects without variables and zones without assignments remain usable', () => {
  const state = createVariableState({});
  assert.deepEqual(Object.keys(state), []);
  assert.equal(meetsCondition({}, state), true);
  assert.doesNotThrow(() => applyVariableAssignment({}, state));
});

test('JSON round trip retains boolean definitions and progression', () => {
  const state = createVariableState(game);
  applyVariableAssignment(key, state);
  const restored = JSON.parse(JSON.stringify({game, state}));
  assert.equal(restored.game.variables.unlocked.initialValue, false);
  assert.equal(meetsCondition(door, restored.state), true);
  assert.equal(restored.state.visited, true);
  assert.equal(createVariableState(restored.game).unlocked, false);
});

test('cancelled completion never changes state', () => {
  const state = createVariableState(game);
  assert.equal(applyVariableAssignment(key, state, false), false);
  assert.equal(state.unlocked, false);
  assert.equal(meetsCondition(door, state), false);
  assert.equal(applyVariableAssignment(key, state, true), true);
  assert.equal(meetsCondition(door, state), true);
});

test('restoration uses saved values for known variables without mutating definitions', () => {
  const state = createVariableState(game, {unlocked: true, visited: false, removed: true});
  assert.equal(state.unlocked, true);
  assert.equal(state.visited, false);
  assert.equal(Object.hasOwn(state, 'removed'), false);
  assert.equal(meetsCondition(door, state), true);
  assert.equal(game.variables.unlocked.initialValue, false);
});

test('state survives a scene change and is reset for a new game session', () => {
  const session = createVariableState(game);
  applyVariableAssignment(key, session);
  const nextSceneDoor = {condition: {variableId: 'unlocked', value: true}};
  assert.equal(meetsCondition(nextSceneDoor, session), true);
  assert.equal(meetsCondition(nextSceneDoor, createVariableState(game)), false);
});

test('save and restore through the state initializer', () => {
  const state = createVariableState(game);
  applyVariableAssignment(key, state);
  const saved = JSON.parse(JSON.stringify(state));
  const restored = createVariableState(game, saved);
  assert.equal(meetsCondition(door, restored), true);
  assert.equal(restored.visited, true);
  assert.notEqual(restored, state);
});

test('unknown variables and non-boolean values cannot unlock or mutate state', () => {
  const state = createVariableState(game, {unlocked: 'true', visited: null});
  assert.equal(state.unlocked, false);
  assert.equal(state.visited, true);
  assert.equal(meetsCondition({condition: {variableId: 'missing', value: false}}, state), false);
  assert.equal(meetsCondition({condition: {variableId: 'unlocked', value: 'false'}}, state), false);
  assert.equal(applyVariableAssignment({setVariable: {variableId: 'missing', value: true}}, state), false);
  assert.equal(applyVariableAssignment({setVariable: {variableId: 'unlocked', value: 'true'}}, state), false);
  assert.equal(state.unlocked, false);
});
