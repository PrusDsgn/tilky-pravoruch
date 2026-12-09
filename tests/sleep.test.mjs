// Тести «Дороги для сну»: петля на заданий час і правило «пора до точки». node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import Router from '../router.js';
import Sleep from '../sleep.js';

const {build, nearest} = Router;
const {plan, travelTime, headHome, loopPoints, legs} = Sleep;

// Точки — зміщення в метрах від умовного центру (схід, північ)
const O = [49.84, 24.03];
const at = (e, n) => [O[0] + n / 111320, O[1] + e / (111320 * Math.cos(O[0] * Math.PI / 180))];
// Решітка 20×20 км: вузли через 1 км, кожна друга лінія — primary, решта — tertiary; extra — додаткові вузли й шляхи
const NN = 21, id = (i, j) => i * NN + j + 1;
function grid(extra = {nodes: [], ways: []}) {
  const els = [];
  for (let i = 0; i < NN; i++) for (let j = 0; j < NN; j++) { const [lat, lon] = at((j - 10) * 1000, (i - 10) * 1000); els.push({type: 'node', id: id(i, j), lat, lon}); }
  let w = 0;
  for (let i = 0; i < NN; i++) els.push({type: 'way', id: w++, tags: {highway: i % 2 ? 'tertiary' : 'primary', name: 'Ряд ' + i}, nodes: Array.from({length: NN}, (_, j) => id(i, j))});
  for (let j = 0; j < NN; j++) els.push({type: 'way', id: w++, tags: {highway: j % 2 ? 'tertiary' : 'primary', name: 'Стовпець ' + j}, nodes: Array.from({length: NN}, (_, i) => id(i, j))});
  for (const n of extra.nodes) els.push({type: 'node', ...n});
  for (const x of extra.ways) els.push({type: 'way', id: w++, ...x});
  return build({elements: els});
}
const edgeOf = (g, u, v) => g.E.findIndex(E => E.u === u && E.v === v);
const WIN = {min: 1800, max: 2400};   // 30–40 хв
const C = at(0, 0);

test('travelTime: сума часу ребер, затор множить час ребра', () => {
  const g = grid(), a = edgeOf(g, id(10, 10), id(10, 11)), b = edgeOf(g, id(10, 11), id(10, 12));
  const t = g.E[a].t + g.E[b].t;
  assert.ok(Math.abs(travelTime(g, [a, b], null) - t) < 1e-9);
  const jam = new Float32Array(g.E.length).fill(1); jam[b] = 3;
  assert.ok(Math.abs(travelTime(g, [a, b], jam) - (g.E[a].t + 3 * g.E[b].t)) < 1e-6);
});

test('петля на 30–40 хв: не коротша за кінець вікна, не довша за 1.5×, закінчується в точці', () => {
  const g = grid(), r = plan(g, C, C, WIN, {});
  assert.equal(r.kind, 'loop', r.msg);
  assert.ok(r.time >= WIN.max && r.time <= 1.5 * WIN.max, `${(r.time / 60).toFixed(1)} хв`);
  assert.ok(Math.abs(travelTime(g, r.p, null) - r.time) < 1e-6);
  assert.equal(g.E[r.p.at(-1)].v, nearest(g, C), 'фініш у вузлі точки');
  assert.deepEqual(Object.keys(r.stats).sort(), ['cobbleM', 'jamDelay', 'signals']);
  for (let i = 1; i < r.p.length; i++) {
    const A = g.E[r.p[i - 1]], B = g.E[r.p[i]];
    assert.equal(A.v, B.u, 'ребра йдуть одне за одним');
    assert.ok(!(B.v === A.u), 'без розворотів');
  }
});

test('проміжна точка в тупику — план однаково дає петлю, тупик оминає', () => {
  // тупик: з вузла решітки до точки кола P, а з P — два глухі відгалуження (P — перехрестя, тож годиться в проміжні точки)
  const P = loopPoints(C, C, WIN)[0].pts[2], g0 = grid(), q = nearest(g0, P);
  const k = 150 / Math.hypot(P[0] - C[0], (P[1] - C[1]) * Math.cos(O[0] * Math.PI / 180)) / 111320;
  const tip = [P[0] + (P[0] - C[0]) * k, P[1] + (P[1] - C[1]) * k], tip2 = [P[0] + (P[1] - C[1]) * k, P[1] - (P[0] - C[0]) * k];
  const g = grid({nodes: [{id: 9001, lat: P[0], lon: P[1]}, {id: 9002, lat: tip[0], lon: tip[1]}, {id: 9003, lat: tip2[0], lon: tip2[1]}],
    ways: [{tags: {highway: 'secondary', name: 'Тупик'}, nodes: [q, 9001, 9002]}, {tags: {highway: 'secondary', name: 'Тупик 2'}, nodes: [9001, 9003]}]});
  assert.equal(g.deg(9001), 3);
  const r = plan(g, C, C, WIN, {});
  assert.equal(r.kind, 'loop', r.msg);
  assert.ok(!r.p.some(e => g.E[e].v === 9001), 'тупик оминули');
});

test('legs: з проміжної точки-пастки не виїхати — переробляємо попередню частину, минаючи її', () => {
  // пряма 1 → 2 → 3 → 4; з 2 відгалуження до перехрестя 5, звідки лише два тупики (6 і 7)
  const els = [[1, 0, 0], [2, 0, 300], [3, 0, 600], [4, 0, 900], [5, 200, 300], [6, 400, 300], [7, 200, 500]]
    .map(([id, e, n]) => { const [lat, lon] = at(e, n); return {type: 'node', id, lat, lon}; });
  els.push({type: 'way', id: 0, tags: {highway: 'primary'}, nodes: [1, 2, 3, 4]}, {type: 'way', id: 1, tags: {highway: 'secondary'}, nodes: [2, 5, 6]},
    {type: 'way', id: 2, tags: {highway: 'secondary'}, nodes: [5, 7]});
  const g = build({elements: els}), p = legs(g, [1], [[5], [4]], {sleep: {}});
  assert.ok(p, 'шлях має знайтись');
  assert.ok(!p.some(e => g.E[e].v === 5), 'пастку 5 оминули');
  assert.equal(g.E[p.at(-1)].v, 4);
  assert.equal(legs(g, [1], [[6]], {sleep: {}}).length > 0, true, 'до самої пастки, якщо вона остання, доїжджаємо');
});

test('вікно 5–10 хв, а прямий шлях ~15 хв — їдемо прямо, з поясненням', () => {
  const g = grid(), r = plan(g, at(-6000, 0), at(6000, 0), {min: 300, max: 600}, {});
  assert.equal(r.kind, 'direct');
  assert.ok(r.time >= 600);
  assert.ok(r.msg && r.msg.length > 10);
  assert.equal(g.E[r.p.at(-1)].v, nearest(g, at(6000, 0)));
});

test('старт поза картою доріг — kind none з поясненням, без падіння', () => {
  const g = grid(), r = plan(g, [50.9, 24.03], C, WIN, {});
  assert.equal(r.kind, 'none');
  assert.equal(r.p, null);
  assert.ok(r.msg);
});

test('старт на відірваному шматку доріг — kind none з поясненням', () => {
  const [a, b] = [at(12000, 0), at(12300, 0)];
  const g = grid({nodes: [{id: 9101, lat: a[0], lon: a[1]}, {id: 9102, lat: b[0], lon: b[1]}], ways: [{tags: {highway: 'residential'}, nodes: [9101, 9102]}]});
  const r = plan(g, at(12100, 0), C, WIN, {});
  assert.equal(r.kind, 'none');
  assert.ok(r.msg);
});

test('продовження з ребра: не починається розворотом', () => {
  const g = grid(), e = edgeOf(g, id(10, 10), id(10, 11)), r = plan(g, {edge: e}, C, WIN, {});
  assert.equal(r.kind, 'loop', r.msg);
  assert.equal(r.p[0], e);
  assert.notEqual(r.p[1], edgeOf(g, id(10, 11), id(10, 10)));
});

test('headHome: за 1 с до середини вікна — ще ні, рівно в середину — пора', () => {
  const win = {min: 5400, max: 7200}, start = 1e12, ttd = 1800;   // ціль — через 6300 с від старту
  assert.equal(headHome(start + (6300 - ttd) * 1000 - 1000, start, win, ttd), false);
  assert.equal(headHome(start + (6300 - ttd) * 1000, start, win, ttd), true);
});
