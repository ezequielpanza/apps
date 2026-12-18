import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const base=new URL('../',import.meta.url);
const [html,js,css,gps]=await Promise.all([
  readFile(new URL('dashboard.html',base),'utf8'),
  readFile(new URL('dashboard.js',base),'utf8'),
  readFile(new URL('dashboard.css',base),'utf8'),
  readFile(new URL('modules/gps-stable.js',base),'utf8')
]);

test('Dashboard has no standalone fleet map or map-specific fetch/rendering',()=>{
  assert.doesNotMatch(html,/map-panel|id="map"|mapNotice|basemapStreet|basemapSatellite|id="fit"|id="routes"/i);
  assert.doesNotMatch(js,/L\.map\(|tileLayer\(|renderMap\(|mapNotice|basemapStreet|basemapSatellite|gpsState\?\.route|\.fitBounds\(/);
  assert.doesNotMatch(css,/map-panel|map-tools|#map(?:\{|Notice)|basemap-switch|sensor-resize/i);
});

test('Ubicación keeps its Leaflet map within the shared card',()=>{
  const leafletScript=html.indexOf('<script src="./leaflet.js">'),dashboardScript=html.indexOf('<script type="module" src="./dashboard.js">');
  assert.ok(leafletScript>=0&&leafletScript<dashboardScript,'Leaflet loads before the Dashboard module');
  assert.match(js,/leafletStyles\.href=new URL\('\.\/leaflet\.css',import\.meta\.url\)/,'Leaflet styles load into the shared renderer shadow root');
  assert.match(gps,/const L=window\.L/);
  assert.match(gps,/L\.map\(element/);
});

test('Stations and the shared module renderer remain on the Dashboard',()=>{
  assert.match(html,/id="boatList"/);
  assert.match(html,/id="boatTelemetry"/);
  assert.match(html,/id="selectedStationName"/);
  assert.ok(js.includes("fetch(backend+'/api/boat/'+encodeURIComponent(boatSession.boatId)+'/state'"));
  assert.match(js,/createStationModuleCatalog\(\{readOnly:true/);
  assert.match(js,/renderModuleCard\(module,\{controls:false\}\)/);
  assert.match(js,/modulesForLayout\(ids,remoteModuleCatalog\.modules\)/);
  assert.match(js,/t\.layout\?\.order/);
});

test('Dashboard keeps its five-second refresh and APK/PWA entry points',()=>{
  assert.match(js,/setTimeout\(cycle,pending\?0:5000\)/);
  assert.match(html,/id="downloadBoatStation"/);
  assert.match(html,/class="pwa-install"/);
});
