// Тести роутера: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Router from '../router.js';

const {build, route, describe, MODES, planRegion, decodeRegion, dist} = Router;

// ── Синтетичні графи ──
// Точки задаються зміщенням у метрах від умовного центру (схід, північ)
const O = [49.84, 24.03];
const at = (e, n) => [O[0] + n / 111320, O[1] + e / (111320 * Math.cos(O[0] * Math.PI / 180))];
function graph(nodes, ways) {
  const els = Object.entries(nodes).map(([id, [e, n]]) => { const [lat, lon] = at(e, n); return {type: 'node', id: +id, lat, lon}; });
  ways.forEach(([nds, tags], i) => els.push({type: 'way', id: i, tags: {highway: 'residential', ...tags}, nodes: nds}));
  return build({elements: els});
}
// Точні вузли старту й фінішу; пробуємо обидва режими, як і сторінка
const go = (g, from, to) => MODES.filter(m => !m.left).map(m => route(g, [from], [to], m)).find(Boolean) || null;

test('дорога вигинається на перехресті ліворуч на 45° — їдемо далі нею, це не лівий поворот', () => {
  // 1 → 2 на північ, далі та сама вулиця йде на північний захід (−45°); праворуч від 2 — бічна вулиця
  const g = graph({1: [0, 0], 2: [0, 200], 3: [-140, 340], 4: [200, 200]},
    [[[1, 2, 3], {name: 'Головна', oneway: 'yes'}], [[2, 4], {name: 'Бічна'}]]);
  assert.ok(go(g, 1, 3), 'маршрут уздовж тієї самої дороги має знайтись');
});

test('справжній лівий з «ніжки» Т-перехрестя заборонено', () => {
  // 1 → 2 на північ; угорі дорога захід (3) — схід (4); фініш на заході, обидва кінці — тупики
  const g = graph({1: [0, 0], 2: [0, 200], 3: [-200, 200], 4: [200, 200]},
    [[[1, 2], {name: 'Ніжка'}], [[3, 2, 4], {name: 'Поперечна'}]]);
  assert.equal(go(g, 1, 3), null);
});

test('та сама вулиця, але різкий поворот ліворуч на 90° — це вже лівий поворот', () => {
  const g = graph({1: [0, 0], 2: [0, 200], 3: [-200, 200], 4: [200, 200]},
    [[[1, 2, 3], {name: 'Головна', oneway: 'yes'}], [[2, 4], {name: 'Бічна'}]]);
  assert.equal(go(g, 1, 3), null);
});

test('та сама вулиця вигинається ліворуч, але інша дорога йде прямо — вигин рахується як лівий поворот', () => {
  const g = graph({1: [0, 0], 2: [0, 200], 3: [-140, 340], 4: [0, 400]},
    [[[1, 2, 3], {name: 'Головна', oneway: 'yes'}], [[2, 4], {name: 'Інша'}]]);
  assert.equal(go(g, 1, 3), null);
});

// ── Справжні дороги Львова ──
const Rg = decodeRegion(JSON.parse(fs.readFileSync(new URL('../data/roads-lviv.json', import.meta.url))));

test('Львів: пара, що працювала й раніше, прокладається', () => {
  const r = planRegion(Rg, [49.85, 24.01], [49.835, 24.06]);
  assert.ok(r.p);
});

test('Львів: центр — Стрийська (кільце навколо центру з вигинами) прокладається', () => {
  const r = planRegion(Rg, [49.8397, 24.0297], [49.8327, 24.0123]);
  assert.ok(r.p, 'маршрут має знайтись');
});

test('Львів: якщо в рамці навколо точок шляху нема, шукаємо на всьому файлі доріг', () => {
  const r = planRegion(Rg, [49.8604, 24.0526], [49.8436, 24.0393]);
  assert.ok(r.p, 'маршрут має знайтись');
  assert.ok(dist(r.g.N.get(r.g.E[r.p.at(-1)].v), [49.8436, 24.0393]) < 150, 'фініш поруч із точкою');
});

// ── Коли без лівих ніяк: найменше лівих поворотів ──
// S→J1 на північ. Коротко: ліворуч на J2 і ще раз ліворуч до T (2 лівих, 200 м).
// Довго: прямо до J3, там ліворуч (J3 — перехрестя, бо на північ тупик J5), далі на південь через J2 прямо до T (1 лівий).
const pocket = () => graph(
  {1: [0, 0], 2: [0, 200], 3: [-100, 200], 4: [-100, 100], 5: [0, 1200], 6: [-100, 1200], 7: [0, 1400]},
  [[[1, 2, 5, 7], {name: 'Головна'}], [[2, 3], {name: 'Західна'}], [[3, 4], {name: 'Південна'}],
   [[5, 6], {name: 'Верхня'}], [[6, 3], {name: 'Довга'}]]);
const LEFT = MODES.find(m => m.left);

test('без лівих шляху нема — суворі режими нічого не дають', () => {
  assert.equal(go(pocket(), 1, 4), null);
});

test('режим «найменше лівих» обирає довший шлях з 1 лівим, а не короткий з 2', () => {
  const g = pocket(), p = route(g, [1], [4], LEFT);
  assert.ok(p, 'маршрут має знайтись');
  const lefts = describe(g, p, LEFT.lim).steps.filter(s => s.left);
  assert.equal(lefts.length, 1);
  assert.match(lefts[0].txt, /^Ліворуч на Верхня/);
});

test('Львів: фініш у «кишені» (з Зеленої на Семена Палія лише ліворуч) — маршрут з неминучими лівими', () => {
  const r = planRegion(Rg, [49.85, 24.01], [49.8348, 24.0369]);
  assert.ok(r.p, 'маршрут має знайтись');
  assert.ok(r.mode.left, 'режим «найменше лівих»');
  assert.ok(describe(r.g, r.p, r.mode.lim).steps.some(s => s.left));
});

// ── «Дорога для сну»: інша ціна дороги, без правила лівих, старт з ребра ──
const {edgeNear, sleepPen, SLEEP_CONST, wholeOf, regionSubset} = Router;
const edgeOf = (g, u, v) => g.E.findIndex(E => E.u === u && E.v === v);
// 1 → 2 напряму 300 м або в обхід через 3 і 4 (~516 м, у 1.7 раза довше)
const twoWays = short => graph({1: [0, 0], 2: [0, 300], 3: [150, 50], 4: [150, 250]},
  [[[1, 2], {name: 'Коротка', ...short}], [[1, 3, 4, 2], {name: 'Обхід'}]]);

test('сон: лівий поворот дозволено', () => {
  const g = graph({1: [0, 0], 2: [0, 200], 3: [-200, 200], 4: [200, 200]},
    [[[1, 2], {name: 'Ніжка'}], [[3, 2, 4], {name: 'Поперечна'}]]);
  assert.equal(go(g, 1, 3), null, 'у звичайному режимі — ні');
  assert.ok(route(g, [1], [3], {sleep: {}}), 'у режимі сну — так');
});

test('сон: розворот на перехресті (гостріше 155°) заборонено — їдемо в об\'їзд', () => {
  // з 2 на 3 — майже назад (~172° ліворуч); об'їзд 2 → 4 → 5 → 6 → 3 без розворотів
  const g = graph({1: [0, 0], 2: [0, 200], 3: [-30, 0], 4: [0, 400], 5: [-200, 400], 6: [-200, 0]},
    [[[1, 2, 4], {name: 'Пряма'}], [[2, 3], {name: 'Гостра'}], [[4, 5, 6, 3], {name: 'Петля'}]]);
  const p = route(g, [1], [3], {sleep: {}});
  assert.ok(p, 'маршрут має знайтись');
  assert.ok(!p.includes(edgeOf(g, 2, 3)), 'без різкого розвороту з 2 на 3');
});

test('сон: оминає бруківку, якщо є об\'їзд до ~3× довший', () => {
  const g = twoWays({surface: 'sett'}), p = route(g, [1], [2], {sleep: {}});
  assert.ok(p && !p.includes(edgeOf(g, 1, 2)), 'обрано обхід');
  const g2 = twoWays({cobble: 'yes'}), p2 = route(g2, [1], [2], {sleep: {}});
  assert.ok(p2 && !p2.includes(edgeOf(g2, 1, 2)), 'прапорець з файлу доріг теж працює');
});

test('сон: до точки на бруківці доїжджаємо', () => {
  const g = graph({1: [0, 0], 2: [0, 200], 3: [0, 400]}, [[[1, 2], {}], [[2, 3], {surface: 'sett'}]]);
  assert.ok(route(g, [1], [3], {sleep: {}}));
});

test('сон: множник заторів', () => {
  const g = twoWays({}), jam = new Float32Array(g.E.length);
  assert.ok(route(g, [1], [2], {sleep: {jam}}).includes(edgeOf(g, 1, 2)), 'без корків — напряму');
  jam[edgeOf(g, 1, 2)] = 5;
  assert.ok(!route(g, [1], [2], {sleep: {jam}}).includes(edgeOf(g, 1, 2)), 'з корком — в обхід');
});

test('старт з ребра без розвороту', () => {
  // авто на 2 → 3 (північ); фініш позаду в 1; об'їзд 3 → 5 → 6 → 1
  const g = graph({1: [0, 0], 2: [0, 200], 3: [0, 400], 4: [0, 600], 5: [200, 400], 6: [200, 0]},
    [[[1, 2, 3, 4], {name: 'Пряма'}], [[3, 5, 6, 1], {name: 'Об\'їзд'}]]);
  const e = edgeOf(g, 2, 3), p = route(g, {edge: e}, [1], {sleep: {}});
  assert.ok(p, 'маршрут має знайтись');
  assert.equal(p[0], e, 'починається з поточного ребра');
  assert.ok(!p.includes(edgeOf(g, 3, 2)), 'без розвороту');
  assert.ok(route(g, {edge: e}, [1], MODES[0]), 'старт з ребра працює і у звичайному режимі');
});

test('edgeNear: ребро під авто з урахуванням курсу', () => {
  const g = graph({1: [0, 0], 2: [0, 200]}, [[[1, 2], {}]]), ll = at(8, 100);
  assert.equal(edgeNear(g, ll, 0), edgeOf(g, 1, 2));
  assert.equal(edgeNear(g, ll, 180), edgeOf(g, 2, 1));
  assert.ok(edgeNear(g, ll, null) >= 0, 'без курсу — будь-яке з двох');
  assert.equal(edgeNear(g, ll, 90), -1, 'курс поперек дороги — нема');
  assert.equal(edgeNear(g, at(50, 100), 0), -1, 'за 50 м — нема');
});

test('sleepPen: бруківка, світлофор, дрібна вулиця, центр без даних про корки', () => {
  const C = SLEEP_CONST;
  assert.deepEqual(C, {COBBLE_BASE: 300, COBBLE_PER_M: 2, SIGNAL: 45, MINOR: 0.5, CENTER: 0.5, CENTER_R: 2500});
  const els = [{type: 'node', id: 1, lat: 49.84, lon: 24.03, sig: true}, {type: 'node', id: 2, lat: 49.84 + 200 / 111320, lon: 24.03},
    {type: 'node', id: 3, lat: 49.84 + 400 / 111320, lon: 24.03}];
  els.push({type: 'way', id: 0, tags: {highway: 'primary', cobble: 'yes'}, nodes: [1, 2]}, {type: 'way', id: 1, tags: {highway: 'residential'}, nodes: [2, 3]});
  const g = build({elements: els}), a = edgeOf(g, 1, 2), b = edgeOf(g, 2, 3), A = g.E[a], B = g.E[b];
  assert.ok(g.SIG.has(1) && !g.SIG.has(2));
  near(sleepPen(g, a, {}), C.COBBLE_BASE + C.COBBLE_PER_M * A.len + C.SIGNAL);
  near(sleepPen(g, b, {}), C.MINOR * B.t);
  near(sleepPen(g, b, {center: true}), (C.MINOR + C.CENTER) * B.t, 'біля центру (49.8419, 24.0315)');
  near(sleepPen(g, edgeOf(g, 2, 1), {}), C.COBBLE_BASE + C.COBBLE_PER_M * A.len, 'світлофор лише на початку ребра');
});
function near(a, b, m) { assert.ok(Math.abs(a - b) < 1e-6, `${m || ''} ${a} ≠ ${b}`); }

test('Львів: світлофори й бруківка доходять до графа', () => {
  assert.ok(Rg.sig instanceof Set && Rg.sig.size > 100, 'світлофори у файлі');
  const {d, g} = wholeOf(Rg);
  assert.equal(wholeOf(Rg).g, g, 'граф усього файлу кешується');
  assert.ok(g.SIG.size > 100);
  assert.ok(d.elements.some(e => e.type === 'way' && e.tags.cobble === 'yes'), 'бруківка в тегах');
  assert.ok(regionSubset(Rg, [49.83, 24.01, 49.85, 24.05]).elements.some(e => e.type === 'node' && e.sig), 'світлофори в рамці центру');
});
