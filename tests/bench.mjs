// Частка знайдених маршрутів на випадкових парах по Львову: node tests/bench.mjs
import fs from 'node:fs';
import Router from '../router.js';
const {decodeRegion, planRegion, describe, dist} = Router;
const Rg = decodeRegion(JSON.parse(fs.readFileSync(new URL('../data/roads-lviv.json', import.meta.url))));
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const P = []; while (P.length < 150) { const a = [49.805 + rnd() * .06, 23.97 + rnd() * .12], b = [49.805 + rnd() * .06, 23.97 + rnd() * .12]; if (dist(a, b) > 1500) P.push([a, b]); }
let clean = 0, withLeft = 0, none = 0, worst = 0; const lefts = {}; const t0 = performance.now();
for (const [a, b] of P) {
  const t = performance.now(), r = planRegion(Rg, a, b); worst = Math.max(worst, performance.now() - t);
  if (!r.p) { none++; continue; }
  if (!r.mode.left) { clean++; continue; }
  withLeft++; const n = describe(r.g, r.p, r.mode.lim).steps.filter(s => s.left).length; lefts[n] = (lefts[n] || 0) + 1;
}
console.log(`без лівих ${clean}/${P.length} · з неминучими лівими ${withLeft} (к-сть лівих: ${JSON.stringify(lefts)}) · не знайдено ${none}`);
console.log(`в середньому ${((performance.now() - t0) / P.length).toFixed(0)} мс, найдовше ${worst.toFixed(0)} мс`);
