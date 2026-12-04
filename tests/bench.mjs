// Частка знайдених маршрутів на випадкових парах по Львову: node tests/bench.mjs
import fs from 'node:fs';
import Router from '../router.js';
const {decodeRegion, planRegion, dist} = Router;
const Rg = decodeRegion(JSON.parse(fs.readFileSync(new URL('../data/roads-lviv.json', import.meta.url))));
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const P = []; while (P.length < 150) { const a = [49.805 + rnd() * .06, 23.97 + rnd() * .12], b = [49.805 + rnd() * .06, 23.97 + rnd() * .12]; if (dist(a, b) > 1500) P.push([a, b]); }
let ok = 0, worst = 0; const t0 = performance.now();
for (const [a, b] of P) { const t = performance.now(); if (planRegion(Rg, a, b).p) ok++; worst = Math.max(worst, performance.now() - t); }
console.log(`знайдено ${ok}/${P.length} (${Math.round(ok / P.length * 100)}%), в середньому ${((performance.now() - t0) / P.length).toFixed(0)} мс, найдовше ${worst.toFixed(0)} мс`);
