// «Дорога для сну» на справжніх дорогах Львова: node tests/sleep-bench.mjs
// 20 випадкових пар старт/точка в місті, вікно 1:30–2:00, без даних про корки (штраф центру)
import fs from 'node:fs';
import Router from '../router.js';
import Sleep from '../sleep.js';
const {decodeRegion, wholeOf} = Router;
const Rg = decodeRegion(JSON.parse(fs.readFileSync(new URL('../data/roads-lviv.json', import.meta.url))));
const {g} = wholeOf(Rg), WIN = {min: 5400, max: 7200};
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const kinds = {}, times = []; let inBand = 0, worst = 0, sum = 0, cob = 0, sig = 0;
for (let i = 0; i < 20; i++) {
  const a = [49.805 + rnd() * .06, 23.97 + rnd() * .12], b = [49.805 + rnd() * .06, 23.97 + rnd() * .12];
  const t = performance.now(), r = Sleep.plan(g, a, b, WIN, {center: true, bbox: Rg.bbox}), ms = performance.now() - t;
  worst = Math.max(worst, ms); sum += ms; kinds[r.kind] = (kinds[r.kind] || 0) + 1;
  if (r.kind === 'loop') { times.push(r.time); if (r.time >= 5400 && r.time <= 9000) inBand++; cob += r.stats.cobbleM; sig += r.stats.signals; }
  if (process.argv.includes('-v')) console.log(r.kind, (r.time / 60).toFixed(0) + ' хв', r.stats && `бруківка ${r.stats.cobbleM.toFixed(0)} м, світлофорів ${r.stats.signals}`, ms.toFixed(0) + ' мс', r.msg);
}
const hm = s => `${Math.floor(s / 3600)}:${String(Math.round(s % 3600 / 60)).padStart(2, '0')}`;
console.log(`види: ${JSON.stringify(kinds)} · петель у 1:30–2:30: ${inBand}/${times.length} · тривалість ${hm(Math.min(...times))}–${hm(Math.max(...times))}`);
console.log(`у середньому на петлю: бруківки ${(cob / times.length).toFixed(0)} м, світлофорів ${(sig / times.length).toFixed(1)}`);
console.log(`розрахунок: у середньому ${(sum / 20 / 1000).toFixed(1)} с, найдовше ${(worst / 1000).toFixed(1)} с`);
