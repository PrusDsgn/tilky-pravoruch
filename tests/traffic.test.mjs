// Тести модуля заторів TomTom: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import Traffic from '../traffic.js';
import Router from '../router.js';

const {tilesFor, decodeTile, toLL, jamFactors, fetchJams} = Traffic;

// ── Міні-кодувальник векторних плиток (MVT) — лише для тестів ──
const varint = (out, v) => { while (v >= 128) { out.push(v % 128 + 128); v = Math.floor(v / 128); } out.push(v); };
const zz = v => v < 0 ? -2 * v - 1 : 2 * v;
const key = (out, field, wire) => varint(out, field * 8 + wire);
const bytes = (out, field, b) => { key(out, field, 2); varint(out, b.length); out.push(...b); };
const str = s => [...new TextEncoder().encode(s)];
const packed = a => { const o = []; for (const v of a) varint(o, v); return o; };
function value(v) {
  const o = [];
  if (typeof v === 'string') bytes(o, 1, str(v));
  else if (typeof v === 'boolean') { key(o, 7, 0); varint(o, v ? 1 : 0); }
  else { key(o, 3, 1); const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); o.push(...b); }
  return o;
}
// Шар з лініями: кожна ознака — {props, lines:[[[x,y],…]]}
function encodeLayer(name, feats, extent = 4096) {
  const keys = [], vals = [], layer = [];
  key(layer, 15, 0); varint(layer, 2);
  bytes(layer, 1, str(name));
  for (const f of feats) {
    const tags = [];
    for (const [k, v] of Object.entries(f.props)) {
      let ki = keys.indexOf(k); if (ki < 0) { keys.push(k); ki = keys.length - 1; }
      let vi = vals.findIndex(x => x === v); if (vi < 0) { vals.push(v); vi = vals.length - 1; }
      tags.push(ki, vi);
    }
    const geom = []; let cx = 0, cy = 0;
    for (const line of f.lines) {
      geom.push(1 | (1 << 3), zz(line[0][0] - cx), zz(line[0][1] - cy)); [cx, cy] = line[0];
      geom.push(2 | ((line.length - 1) << 3));
      for (const [x, y] of line.slice(1)) { geom.push(zz(x - cx), zz(y - cy)); cx = x; cy = y; }
    }
    const fo = []; bytes(fo, 2, packed(tags)); key(fo, 3, 0); varint(fo, 2); bytes(fo, 4, packed(geom));
    bytes(layer, 2, fo);
  }
  for (const k of keys) bytes(layer, 3, str(k));
  for (const v of vals) bytes(layer, 4, value(v));
  key(layer, 5, 0); varint(layer, extent);
  const tile = []; bytes(tile, 3, layer); return new Uint8Array(tile);
}
const tile = feats => encodeLayer('Traffic flow', feats);

test('tilesFor: рамка файлу доріг Львова на z12 — приблизно 8×8 плиток', () => {
  const t = tilesFor([49.65, 23.7, 50.1, 24.4], 12);
  const xs = new Set(t.map(p => p.x)), ys = new Set(t.map(p => p.y));
  assert.ok(xs.size >= 7 && xs.size <= 9, `по x ${xs.size}`);
  assert.ok(ys.size >= 7 && ys.size <= 9, `по y ${ys.size}`);
  assert.equal(t.length, xs.size * ys.size);
  assert.ok(t.every(p => p.z === 12));
  // плитка з прикладу TomTom (12/2104/1346) — не Львів, а центр Львова — 2321/1391
  assert.ok(t.some(p => p.x === 2321 && p.y === 1391), 'центр Львова');
});

test('decodeTile: шар «Traffic flow» — ті самі точки й властивості', () => {
  const buf = tile([{props: {traffic_level: 0.25, road_type: 'Major road', traffic_road_coverage: 'full'}, lines: [[[0, 0], [4096, 4096]]]},
    {props: {traffic_level: 0, road_closure: true}, lines: [[[100, 200], [300, 200], [300, 50]], [[10, 10], [20, 30]]]}]);
  const f = decodeTile(buf);
  assert.equal(f.length, 2);
  assert.deepEqual(f[0].props, {traffic_level: 0.25, road_type: 'Major road', traffic_road_coverage: 'full'});
  assert.deepEqual(f[0].lines, [[[0, 0], [4096, 4096]]]);
  assert.equal(f[1].props.road_closure, true);
  assert.deepEqual(f[1].lines, [[[100, 200], [300, 200], [300, 50]], [[10, 10], [20, 30]]]);
});

test('decodeTile: інші шари й порожня плитка не заважають', () => {
  assert.deepEqual(decodeTile(new Uint8Array(0)), []);
  assert.deepEqual(decodeTile(encodeLayer('Інший шар', [{props: {traffic_level: 0.1}, lines: [[[0, 0], [1, 1]]]}])), []);
});

test('toLL: кути плитки — межі плитки', () => {
  const z = 12, x = 2321, y = 1391, n = 2 ** z;
  const lon = x => x / n * 360 - 180, lat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
  const [a, b] = toLL(z, x, y, 0, 0), [c, d] = toLL(z, x, y, 4096, 4096);
  assert.ok(Math.abs(a - lat(y)) < 1e-9 && Math.abs(b - lon(x)) < 1e-9, 'північно-західний кут');
  assert.ok(Math.abs(c - lat(y + 1)) < 1e-9 && Math.abs(d - lon(x + 1)) < 1e-9, 'південно-східний кут');
  const [e] = toLL(z, x, y, 0, 512, 512);
  assert.ok(Math.abs(e - lat(y + 1)) < 1e-9, 'інший extent');
});

// ── Множники заторів на графі ──
const O = [49.84, 24.03];
const at = (e, n) => [O[0] + n / 111320, O[1] + e / (111320 * Math.cos(O[0] * Math.PI / 180))];
function graph(nodes, ways) {
  const els = Object.entries(nodes).map(([id, [e, n]]) => { const [lat, lon] = at(e, n); return {type: 'node', id: +id, lat, lon}; });
  ways.forEach(([nds, tags], i) => els.push({type: 'way', id: i, tags: {highway: 'residential', ...tags}, nodes: nds}));
  return Router.build({elements: els});
}
const edgeOf = (g, u, v) => g.E.findIndex(E => E.u === u && E.v === v);
// 1 → 2 на північ, далі 2 → 3 на схід
const g3 = () => graph({1: [0, 0], 2: [0, 200], 3: [200, 200]}, [[[1, 2, 3], {}]]);

test('jamFactors: лінія над ребром 1→2 з level 0.25 — множник 4 в обидва боки, сусіди 1', () => {
  const g = g3(), j = jamFactors(g, [{level: 0.25, line: [at(6, -20), at(6, 220)], closed: false}]);
  assert.ok(j instanceof Float32Array && j.length === g.E.length);
  assert.equal(j[edgeOf(g, 1, 2)], 4);
  assert.equal(j[edgeOf(g, 2, 1)], 4);
  assert.equal(j[edgeOf(g, 2, 3)], 1);
  assert.equal(j[edgeOf(g, 3, 2)], 1);
});

test('jamFactors: найбільший множник, межа 0.15, перекриття — 20, далі 15 м — нічого', () => {
  const g = g3(), e = edgeOf(g, 1, 2), line = [at(0, -20), at(0, 220)];
  assert.equal(jamFactors(g, [{level: 0.5, line, closed: false}, {level: 0.25, line, closed: false}])[e], 4);
  assert.ok(Math.abs(jamFactors(g, [{level: 0.01, line, closed: false}])[e] - 1 / 0.15) < 1e-5);
  assert.equal(jamFactors(g, [{level: 1, line, closed: true}])[e], 20);
  assert.equal(jamFactors(g, [{level: 0.25, line: [at(30, -20), at(30, 220)], closed: false}])[e], 1);
});

// ── Завантаження ──
const okTile = () => ({ok: true, status: 200, arrayBuffer: async () => tile([{props: {traffic_level: 0.5}, lines: [[[0, 0], [4096, 4096]]]}]).buffer});
const small = [49.83, 24.02, 49.85, 24.04];

test('fetchJams: без ключа — null, без мережі', async () => {
  let calls = 0;
  assert.equal(await fetchJams('', small, {fetch: async () => { calls++; return okTile(); }}), null);
  assert.equal(calls, 0);
});

test('fetchJams: плитки z12 з ключем → ознаки з координатами', async () => {
  const urls = [];
  const f = await fetchJams('K', small, {fetch: async u => { urls.push(u); return okTile(); }});
  assert.ok(urls.length >= 1 && urls.every(u => u.startsWith('https://api.tomtom.com/traffic/map/4/tile/flow/relative/12/') && u.includes('key=K')));
  assert.equal(f.length, urls.length);
  assert.equal(f[0].level, 0.5);
  assert.equal(f[0].closed, false);
  assert.ok(f[0].line[0][0] > 49 && f[0].line[0][0] < 51 && f[0].line[0][1] > 23 && f[0].line[0][1] < 25);
});

test('fetchJams: 429, 403 чи помилка мережі → null', async () => {
  for (const status of [429, 403, 401, 500]) assert.equal(await fetchJams('K', small, {fetch: async () => ({ok: false, status})}), null, `статус ${status}`);
  assert.equal(await fetchJams('K', small, {fetch: async () => { throw new TypeError('Failed to fetch'); }}), null);
});

test('fetchJams: TomTom мовчить 7 с → null не пізніше ніж за 6.5 с', async () => {
  const t = performance.now();
  const r = await fetchJams('K', small, {fetch: () => new Promise(res => setTimeout(() => res(okTile()), 7000).unref())});
  const ms = performance.now() - t;
  assert.equal(r, null);
  assert.ok(ms <= 6500, `${ms.toFixed(0)} мс`);
});
