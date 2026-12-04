// Тести логіки навігації: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import Nav from '../nav.js';

const {prep, snap, next, offRoute, say, course, turnToward} = Nav;

// Точки в метрах від умовного центру (схід, північ) → [lat, lon]
const O = [49.84, 24.03];
const at = (e, n) => [O[0] + n / 111320, O[1] + e / (111320 * Math.cos(O[0] * Math.PI / 180))];
const fix = (e, n, o = {}) => ({ll: at(e, n), acc: 8, ...o});

// Пряма на схід 1000 м, кроки: старт, праворуч на 200 м, «прямо, далі» на 210 м, праворуч на 500 м, фініш
const straight = () => prep([at(0, 0), at(1000, 0)], [
  {txt: 'Рушай по: Головна'},
  {d: 200, txt: 'Праворуч на вулиця Городоцька'},
  {d: 10, txt: 'Прямо, далі Сихівська'},
  {d: 290, txt: 'Праворуч на площа Ринок'},
  {d: 500, txt: 'Фініш'},
]);
// Та сама вулиця туди й назад: схід 400 м, коротко на південь, і назад на захід по тих самих координатах
const uturnish = () => prep([at(0, 0), at(400, 0), at(400, -30), at(400, 0), at(0, 0)], [{txt: 'Рушай'}, {d: 860, txt: 'Фініш'}]);

// ── Прив'язка до маршруту ──
test('точку поруч із маршрутом прив’язуємо: прогрес по маршруту і відстань до нього', () => {
  const r = snap(straight(), fix(120, 10), null);
  assert.ok(r.ok);
  assert.ok(Math.abs(r.s - 120) < 1, `s=${r.s}`);
  assert.ok(Math.abs(r.off - 10) < 1, `off=${r.off}`);
});

test('точність гірша за 30 м — не прив’язуємо', () => {
  const r = snap(straight(), fix(120, 10, {acc: 45}), 100);
  assert.equal(r.ok, false);
});

test('вулиця двічі в різні боки: їдучи туди, не перескакуємо на зворотний прохід', () => {
  const r = snap(uturnish(), fix(150, 3), 100);
  assert.ok(Math.abs(r.s - 150) < 5, `s=${r.s}`);
});

test('вулиця двічі в різні боки: на зворотному проході лишаємось на ньому', () => {
  const r = snap(uturnish(), fix(150, 3), 600);
  assert.ok(Math.abs(r.s - 710) < 5, `s=${r.s}`);
});

test('петля навколо кварталу повертається майже в ту саму точку — не перестрибуємо на петлю наперед', () => {
  // схід 100 м, петля (північ, захід, південь) і далі на схід за 5 м від першого проходу
  const rt = prep([at(0, 0), at(100, 0), at(100, 60), at(40, 60), at(40, 5), at(200, 5)], [{txt: 'Рушай'}, {d: 435, txt: 'Фініш'}]);
  const r = snap(rt, fix(62, 3), 50);
  assert.ok(Math.abs(r.s - 62) < 5, `s=${r.s}`);
});

test('«шпилька» (туди й одразу назад за 8 м): курс руху вирішує, на якому відрізку авто', () => {
  // захід 100 м, різкий розворот через бічну вулицю, назад на схід за 8 м від першого відрізка
  const rt = prep([at(100, 0), at(0, 0), at(-10, 8), at(100, 8)], [{txt: 'Рушай'}, {d: 223, txt: 'Фініш'}]);
  const r = snap(rt, fix(20, 5, {heading: 90, speed: 10}), 70);
  assert.ok(r.s > 130, `досі на відрізку «туди»: s=${r.s}`);
});

test('перше зчитування без історії: прохід обираємо за курсом руху', () => {
  assert.ok(Math.abs(snap(uturnish(), fix(150, 3, {heading: 90, speed: 10}), null).s - 150) < 5);
  assert.ok(Math.abs(snap(uturnish(), fix(150, 3, {heading: 270, speed: 10}), null).s - 710) < 5);
});

test('шум GPS ±12 м: прогрес майже не йде назад і тримається біля справжнього', () => {
  const rt = straight(); let s = null, seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - .5) * 24;
  for (let x = 0; x <= 900; x += 15) {
    const r = snap(rt, fix(x + rnd(), rnd(), {acc: 12}), s);
    assert.ok(r.ok);
    if (s != null) assert.ok(r.s >= s - 15, `назад: ${s} → ${r.s}`);
    assert.ok(Math.abs(r.s - x) < 20, `далеко від справжнього: ${x} → ${r.s}`);
    s = r.s;
  }
});

// ── Наступний маневр ──
test('наступний маневр і відстань до нього; «прямо, далі» — не маневр', () => {
  const rt = straight();
  let n = next(rt, 150);
  assert.equal(n.step.txt, 'Праворуч на вулиця Городоцька'); assert.equal(Math.round(n.dist), 50);
  n = next(rt, 250);
  assert.equal(n.step.txt, 'Праворуч на площа Ринок'); assert.equal(Math.round(n.dist), 250);
  n = next(rt, 990);
  assert.equal(n.step.txt, 'Фініш'); assert.equal(Math.round(n.dist), 10);
});

test('два маневри поспіль ближче 50 м — один озвучується разом із другим («…, далі …») і більше не повторюється', () => {
  const rt = prep([at(0, 0), at(1000, 0)], [{txt: 'Рушай'}, {d: 300, txt: 'На кільце праворуч'}, {d: 3, txt: 'З кільця на вулиця Городоцька'}, {d: 697, txt: 'Фініш'}]);
  const said = new Set();
  let n = next(rt, 100);
  assert.equal(n.then[0].step.txt, 'З кільця на вулиця Городоцька');
  assert.equal(say(n.i, n.step, n.dist, 10, said, n.then), 'Через 200 метрів на кільце праворуч, далі з кільця на вулицю Городоцька');
  n = next(rt, 260);
  assert.equal(say(n.i, n.step, n.dist, 10, said, n.then), 'На кільце праворуч, далі з кільця на вулицю Городоцька');
  n = next(rt, 302);
  assert.equal(n.step.txt, 'З кільця на вулиця Городоцька');
  assert.equal(say(n.i, n.step, n.dist, 10, said, n.then), null);
});

test('ланцюжок із трьох близьких маневрів озвучується весь; однакові підряд — один раз', () => {
  const rt = prep([at(0, 0), at(1000, 0)], [{txt: 'Рушай'}, {d: 300, txt: 'Праворуч на Лазнева вулиця'},
    {d: 31, txt: 'Праворуч на вулиця Удатного'}, {d: 12, txt: 'Праворуч на вулиця Удатного'}, {d: 657, txt: 'Фініш'}]);
  const said = new Set(), n = next(rt, 280);
  assert.deepEqual(n.then.map(x => x.i), [2, 3]);
  assert.equal(say(n.i, n.step, n.dist, 10, said, n.then), 'Праворуч на Лазнева вулиця, далі праворуч на вулицю Удатного');
  for (const s of [320, 335]) { const m = next(rt, s); assert.equal(say(m.i, m.step, m.dist, 10, said, m.then), null, `повтор на ${s} м`); }
});

// ── З'їзд з маршруту ──
test('з’їзд: три зчитування поспіль далі 35 м', () => {
  let st = {n: 0};
  for (const off of [50, 50]) st = offRoute(st, {off, acc: 10});
  assert.equal(st.out, false);
  st = offRoute(st, {off: 50, acc: 10});
  assert.equal(st.out, true);
});

test('з’їзд: повернення на маршрут скидає лічильник', () => {
  let st = {n: 0};
  for (const off of [50, 50, 10, 50, 50]) st = offRoute(st, {off, acc: 10});
  assert.equal(st.out, false);
});

test('з’їзд: зчитування з поганою точністю не рахується й не скидає', () => {
  let st = {n: 0};
  for (const [off, acc] of [[50, 10], [90, 60], [50, 10]]) st = offRoute(st, {off, acc});
  assert.equal(st.out, false);
  st = offRoute(st, {off: 50, acc: 10});
  assert.equal(st.out, true);
});

test('з’їзд: шум 25 м біля маршруту — не з’їзд', () => {
  let st = {n: 0};
  for (let i = 0; i < 20; i++) st = offRoute(st, {off: 25, acc: 15});
  assert.equal(st.out, false);
});

// ── Голос ──
const turn = {txt: 'Праворуч на вулиця Городоцька'};
test('голос: за ~300 м і перед самим поворотом, кожне один раз', () => {
  const said = new Set();
  assert.equal(say(1, turn, 320, 10, said), null);
  assert.equal(say(1, turn, 290, 10, said), 'Через 300 метрів праворуч на вулицю Городоцька');
  assert.equal(say(1, turn, 280, 10, said), null);
  assert.equal(say(1, turn, 100, 10, said), null);
  assert.equal(say(1, turn, 55, 10, said), 'Праворуч на вулицю Городоцька');
  assert.equal(say(1, turn, 30, 10, said), null);
});

test('голос: на швидкості близьке попередження раніше (~6 с до повороту)', () => {
  const said = new Set(['1:far']);
  assert.equal(say(1, turn, 130, 20, said), null);
  assert.equal(say(1, turn, 115, 20, said), 'Праворуч на вулицю Городоцька');
});

test('голос: дальнє попередження з округленням до 50 м (або 10 м, якщо ближче за 100)', () => {
  assert.equal(say(2, {txt: 'Праворуч на площа Ринок'}, 180, 8, new Set()), 'Через 200 метрів праворуч на площу Ринок');
  assert.equal(say(3, {txt: 'На кільце праворуч'}, 74, 5, new Set()), 'Через 70 метрів на кільце праворуч');
});

test('голос: фініш', () => {
  const said = new Set();
  assert.equal(say(4, {txt: 'Фініш'}, 250, 10, said), 'Через 250 метрів фініш');
  assert.equal(say(4, {txt: 'Фініш'}, 20, 10, said), 'Ви на місці');
});

// ── Напрямок камери ──
const eastThenNorth = () => prep([at(0, 0), at(100, 0), at(100, 200)], [{txt: 'Рушай'}, {d: 300, txt: 'Фініш'}]);
test('камера: на ходу — курс із GPS', () => {
  const rt = eastThenNorth(), f = snap(rt, fix(50, 2), 40);
  assert.equal(course(rt, f, {heading: 45, speed: 10}, null), 45);
});
test('камера: повільно — напрямок маршруту на 30 м уперед, а не курс GPS', () => {
  const rt = eastThenNorth();
  assert.ok(Math.abs(course(rt, snap(rt, fix(30, 1), 20), {heading: 200, speed: 1}, null) - 90) < 3);
  const nearCorner = course(rt, snap(rt, fix(95, 0), 90), {heading: null, speed: 0}, null);
  assert.ok(nearCorner < 45, `перед поворотом дивимось уже за поворот: ${nearCorner}`);
});
test('камера: без прив’язки і повільно — напрямок останнього руху, а якщо стоїмо — попередній', () => {
  const rt = eastThenNorth(), lost = {ok: false};
  const c = course(rt, lost, {ll: at(0, 50), heading: null, speed: 1}, {deg: 10, ll: at(0, 0)});
  assert.ok(Math.abs(c) < 2 || Math.abs(c - 360) < 2, `рух на північ: ${c}`);
  assert.equal(course(rt, lost, {ll: at(0, 3), heading: null, speed: 0}, {deg: 77, ll: at(0, 0)}), 77);
});
test('камера: поворот згладжується найкоротшим шляхом через 0°', () => {
  assert.equal(Math.round(turnToward(350, 10, .5)), 0);
  assert.equal(Math.round(turnToward(10, 350, .5)), 0);
  assert.equal(Math.round(turnToward(90, 180, .5)), 135);
});

// ── Справжній маршрут Львова (з повторними проходами тих самих вулиць) ──
import fs from 'node:fs';
import Router from '../router.js';
test('Львів, 17 км з повторними проходами: шум ±10 м і ±15° курсу — прогрес не губиться, хибних з’їздів нема, кожен поворот озвучено', () => {
  const Rg = Router.decodeRegion(JSON.parse(fs.readFileSync(new URL('../data/roads-lviv.json', import.meta.url))));
  const r = Router.planRegion(Rg, [49.85, 24.01], [49.835, 24.06]), g = r.g;
  const pts = [g.N.get(g.E[r.p[0]].u), ...r.p.map(e => g.N.get(g.E[e].v))];
  const rt = prep(pts, Router.describe(g, r.p, r.mode.lim).steps);
  const posAt = s => { let i = 1; while (i < pts.length - 1 && rt.cum[i] < s) i++; const k = (s - rt.cum[i - 1]) / ((rt.cum[i] - rt.cum[i - 1]) || 1);
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]; };
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - .5) * 20;
  let s = null, st = {n: 0}, worst = 0; const said = new Set(), spokenFor = new Set();
  for (let t = 0; t <= rt.total; t += 14) {                     // ~50 км/год, 1 зчитування на секунду
    const [la, lo] = posAt(t), ll = [la + rnd() / 111320, lo + rnd() / 71700];
    const [la2, lo2] = posAt(t + 5), heading = (Math.atan2((lo2 - lo) * 71700, (la2 - la) * 111320) * 180 / Math.PI + 360 + rnd() * 1.5) % 360;
    const f = snap(rt, {ll, acc: 10, heading, speed: 14}, s);
    assert.ok(f.ok); worst = Math.max(worst, Math.abs(f.s - t)); s = f.s;
    st = offRoute(st, {off: f.off, acc: 10}); assert.equal(st.out, false, `хибний з’їзд на ${t} м`);
    const n = next(rt, s); if (say(n.i, n.step, n.dist, 14, said, n.then)) { spokenFor.add(n.i); for (const x of n.then) spokenFor.add(x.i); }
  }
  assert.ok(worst < 30, `прогрес відставав/випереджав на ${worst.toFixed(0)} м`);
  const turns = rt.steps.map((x, i) => [x, i]).filter(([x]) => !/^(Рушай|Прямо)/.test(x.txt)).map(([, i]) => i);
  const missed = turns.filter(i => !spokenFor.has(i)).map(i => rt.steps[i].txt);
  assert.deepEqual(missed, [], 'неозвучені маневри');
});
