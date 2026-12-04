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
