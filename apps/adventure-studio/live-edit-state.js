// Explicit action types take precedence over legacy destination fields.
export function actionKind(zone = {}) {
  if (zone.actionType === 'change-room') return 'scene';
  if (['none', 'talk', 'inventory', 'scene'].includes(zone.actionType)) return zone.actionType;
  return zone.targetRoomId ? 'scene' : 'talk';
}

export function setActionKind(zone, kind) {
  if (!['none', 'talk', 'inventory', 'scene'].includes(kind)) throw new Error('Acción inválida.');
  zone.actionType = kind;
  if (kind !== 'scene') {
    zone.targetRoomId = '';
    zone.targetHotspotId = '';
  }
  if (kind !== 'talk') zone.dialogueId = '';
  if (kind !== 'inventory') {
    zone.inventoryItemId = '';
    zone.inventoryOperation = 'add';
  }
}

export function validPolygon(points) {
  if (!Array.isArray(points) || points.length < 3 ||
      points.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y))) return false;
  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    twiceArea += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twiceArea) > 1;
}

export function newWalkArea(width, height, index) {
  return { id: 'walk-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9),
    name: 'Área ' + index,
    points: [{x: width*.3,y: height*.65},{x: width*.7,y: height*.65},
      {x: width*.7,y: height*.9},{x: width*.3,y: height*.9}] };
}
