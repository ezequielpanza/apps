// Game content holds definitions. Play sessions hold their own boolean values.
export function createVariableState(game, saved = null) {
  const state = Object.create(null);
  for (const [id, variable] of Object.entries(game?.variables || {})) {
    if (!variable || typeof variable !== 'object') continue;
    state[id] = typeof saved?.[id] === 'boolean' ? saved[id] : variable.initialValue === true;
  }
  return state;
}

export function meetsCondition(zone, state) {
  const condition = zone?.condition;
  if (!condition?.variableId) return true;
  return typeof condition.value === 'boolean' &&
    Object.hasOwn(state || {}, condition.variableId) &&
    state[condition.variableId] === condition.value;
}

export function applyVariableAssignment(zone, state, completed = true) {
  const assignment = zone?.setVariable;
  if (!completed || !assignment?.variableId || typeof assignment.value !== 'boolean' ||
      !state || !Object.hasOwn(state, assignment.variableId)) return false;
  state[assignment.variableId] = assignment.value;
  return true;
}
