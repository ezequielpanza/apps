const EARTH_RADIUS_M = 6371000;
const KNOTS_PER_MPS = 1.9438444924406;
const MIN_APPROACH_KTS = 0.35;
const MIN_REVERSE_KTS = 0.25;
const MAX_SEGMENT_GAP_MS = 180000;
const SETTLED_MS = 5 * 60 * 1000;
const SETTLED_RADIUS_M = 55;
const PHONE_TO_BOW_M = 35 * 0.3048;
const ALARM_MARGIN_M = 10 * 0.3048;

function rad(value) { return value * Math.PI / 180; }
function finite(value) { if (value === null || value === undefined || value === '') return null; const n = Number(value); return Number.isFinite(n) ? n : null; }
function distanceMeters(a, b) {
  const lat1 = finite(a?.lat), lon1 = finite(a?.lon), lat2 = finite(b?.lat), lon2 = finite(b?.lon);
  if ([lat1, lon1, lat2, lon2].some(v => v === null)) return null;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
function bearingBetween(a, b) {
  const lat1 = rad(Number(a.lat)), lat2 = rad(Number(b.lat)), dLon = rad(Number(b.lon) - Number(a.lon));
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function angleDifference(a, b) { return Math.abs(((a - b + 540) % 360) - 180); }
function meanBearing(values) {
  const x = values.reduce((sum, value) => sum + Math.cos(rad(value)), 0);
  const y = values.reduce((sum, value) => sum + Math.sin(rad(value)), 0);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function percentile(values, fraction) {
  if (!values.length) return Infinity;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}
function cleanPoints(input) {
  const byTime = new Map();
  for (const source of Array.isArray(input) ? input : []) {
    const lat = finite(source?.lat), lon = finite(source?.lon), time = finite(source?.time);
    if (lat === null || lon === null || time === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    const accuracy = finite(source?.accuracy);
    if (accuracy !== null && accuracy > 30) continue;
    byTime.set(time, { lat, lon, time, accuracy, speedKts: finite(source?.speedKts), bearing: finite(source?.bearing) });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}
function destination(point, bearing, distance) {
  const angular = distance / EARTH_RADIUS_M, direction = rad(bearing), lat1 = rad(point.lat), lon1 = rad(point.lon);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(direction));
  const lon2 = lon1 + Math.atan2(Math.sin(direction) * Math.sin(angular) * Math.cos(lat1), Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: lat2 * 180 / Math.PI, lon: ((lon2 * 180 / Math.PI + 540) % 360) - 180 };
}
function stableNow(points) {
  if (points.length < 6) return false;
  const end = points[points.length - 1], startTime = end.time - SETTLED_MS;
  const window = points.filter(p => p.time >= startTime);
  if (window.length < 6 || window[0].time > startTime + 30000 || end.time - window[0].time < SETTLED_MS) return false;
  if (end.time - Date.now() > 120000 || Date.now() - end.time > 120000) return false;
  const center = { lat: window.reduce((s, p) => s + p.lat, 0) / window.length, lon: window.reduce((s, p) => s + p.lon, 0) / window.length };
  if (Math.max(...window.map(p => distanceMeters(center, p))) > SETTLED_RADIUS_M) return false;
  const speeds = [];
  for (let i = 0; i < window.length; i++) {
    const direct = window[i].speedKts;
    if (direct !== null && direct >= 0) speeds.push(direct);
    else if (i > 0) {
      const dt = (window[i].time - window[i - 1].time) / 1000;
      const distance = distanceMeters(window[i - 1], window[i]);
      if (dt > 0 && dt <= MAX_SEGMENT_GAP_MS / 1000 && distance !== null) speeds.push(distance / dt * KNOTS_PER_MPS);
    }
  }
  return speeds.length >= 5 && percentile(speeds, .5) <= .7 && percentile(speeds, .8) <= 1.5;
}

function findReversal(points) {
  const segments = [];
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i], to = points[i + 1], dt = to.time - from.time;
    if (dt <= 0 || dt > MAX_SEGMENT_GAP_MS) continue;
    const distance = distanceMeters(from, to);
    if (distance === null) continue;
    const directSpeed = to.speedKts;
    const speedKts = directSpeed !== null && directSpeed > 0.25 ? directSpeed : distance / (dt / 1000) * KNOTS_PER_MPS;
    segments.push({ index: i, from, to, distance, speedKts, bearing: bearingBetween(from, to) });
  }
  for (let j = segments.length - 1; j >= 0; j--) {
    const reverse = [segments[j], segments[j + 1]];
    if (!reverse[1] || reverse[1].index !== reverse[0].index + 1) continue;
    if (reverse.some(s => s.distance < 3 || s.speedKts < MIN_REVERSE_KTS)) continue;
    if (angleDifference(reverse[0].bearing, reverse[1].bearing) > 55) continue;
    const approach = [];
    for (let k = j - 1; k >= 0 && j - k <= 6; k--) {
      const segment = segments[k];
      if (segments[k + 1].index - segment.index > 1) break;
      if ((segments[j].from.time - segment.to.time) > MAX_SEGMENT_GAP_MS) break;
      if (segment.speedKts >= MIN_APPROACH_KTS && segment.distance >= 3) approach.unshift(segment);
      if (approach.length === 3) break;
    }
    if (approach.length < 3) continue;
    const approachBearing = meanBearing(approach.map(s => s.bearing));
    if (approach.some(s => angleDifference(s.bearing, approachBearing) > 45)) continue;
    if (angleDifference(approachBearing, reverse[0].bearing) < 135) continue;
    if (reverse[0].to.time - approach[0].from.time > 6 * 60 * 1000) continue;
    return { point: reverse[0].from, approachBearing };
  }
  return null;
}

/**
 * Detect a completed anchoring maneuver from the retained GPS history.
 * The result is returned only when a forward-to-reverse course change is
 * followed by at least five minutes of a low-speed, compact GPS cluster.
 */
export function detectAnchoredPoint(input) {
  const points = cleanPoints(input);
  if (points.length < 12 || !stableNow(points)) return null;
  const reversal = findReversal(points);
  if (!reversal || points[points.length - 1].time - reversal.point.time < SETTLED_MS) return null;
  const anchor = destination(reversal.point, reversal.approachBearing, PHONE_TO_BOW_M);
  const current = points[points.length - 1];
  const distance = distanceMeters(anchor, current);
  if (distance === null) return null;
  return {
    anchor,
    reversal: { lat: reversal.point.lat, lon: reversal.point.lon, time: reversal.point.time },
    approachBearing: reversal.approachBearing,
    distanceMeters: distance,
    radiusMeters: distance + ALARM_MARGIN_M,
    settledMinutes: Math.round((current.time - reversal.point.time) / 60000)
  };
}
