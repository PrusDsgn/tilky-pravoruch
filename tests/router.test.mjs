// Тести роутера: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Router from '../router.js';

const {build, route, MODES, planRegion, decodeRegion, dist} = Router;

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
const go = (g, from, to) => MODES.map(m => route(g, [from], [to], m)).find(Boolean) || null;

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
