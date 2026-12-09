# Дорога для сну — план реалізації

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** режим «Дорога для сну»: поїздка на заданий час (типово 1:30–2:00), що закінчується в точці зупинки й оминає бруківку, корки та світлофори.

**Architecture:** дані доріг отримують прапорець бруківки й світлофори; роутер — режим «сон» (без правила лівих, зі штрафами) і старт з ребра; `traffic.js` декодує плитки потоку TomTom і перетворює їх на множники часу для ребер; `sleep.js` будує петлю-кільце через кілька точок і вирішує, коли повертати до точки зупинки; сторінка додає перемикач режиму й підгонку під час навігації.

**Tech Stack:** чистий JS (класичні скрипти з `module.exports` для Node, як `router.js`/`nav.js`), MapLibre 6.21.0, Python 3 + pyosmium у збирачі, тести `node --test` і `python3 -m unittest discover -s tests`.

**Spec:** `docs/superpowers/specs/2026-12-09-doroha-dlia-snu-design.md`

## Global Constraints

- Без нових залежностей; сайт статичний (GitHub Pages), без сервера.
- Звичайний режим «тільки праворуч» не змінюється; у режимі сну правила лівих нема, розвороти заборонені.
- Бруківка: `surface` ∈ {`sett`, `cobblestone`, `unhewn_cobblestone`}; `paving_stones` — не бруківка.
- Вікно часу — тривалість від «Почати навігацію»; типово 1:30–2:00; «Звідки» за замовчуванням — поточне місцезнаходження.
- TomTom: плитки `https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf?key=KEY&roadTypes=[0,1,2,3,4,5]`, шар `Traffic flow`, extent 4096, `traffic_level` 0–1 (частка вільної швидкості); зум 12; оновлення не частіше ніж раз на 5 хв (ліміт 200 тис. плиток/міс.).
- Без ключа, мережі, при помилці чи перевищенні ліміту — режим працює без заторів (штраф центру й світлофорів), статус «без даних про корки».
- Українські тексти; стиль сайту: лайм #c8ff00, Roboto Condensed + Roboto Mono, радіуси 8/16 px, розділювачі 1.5px dotted #999, обводка кнопок 30% чорного. Жодних доменів .ru.

## Review Focus

1. Проміжна точка петлі в тупику чи на односторонній «кишені» — друга частина не будується; такий кандидат пропускається, план однаково повертає маршрут. (тест у Task 4)
2. TomTom відповідає 401/429/повільно — прокладання не зависає: тайм-аут 6 с, перехід у режим без заторів. (тест у Task 3)
3. Вікно коротше, ніж прямий шлях до точки — не помилка, а прямий маршрут і повідомлення. (тест у Task 4)
4. Старт за межами файлу доріг або в розірваному шматку графа — повідомлення, не падіння. (тест у Task 4)
5. GPS-зчитування рідкі або затор виник у дорозі — правило «пора до точки» перевіряється на кожному зчитуванні з поточними заторами; межа правила покрита тестом. (тест у Task 4, перевірка в Task 6)

---

### Task 1: Збирач доріг — бруківка й світлофори

**Files:**
- Modify: `build/build_roads.py` (клас `Roads`: `way()`, новий `node()`; `build()`: поле `sig`, `'v': 2`)
- Test: `tests/test_build_roads.py`

**Interfaces:**
- Produces: `is_cobble(tags: dict) -> bool`; у файлі доріг — біт `8` у прапорцях шляху (бруківка) і `sig`: дельта-кодований відсортований список індексів вузлів зі світлофорами (`highway=traffic_signals`).

- [ ] **Step 1: Тест** `class Cobble`: `is_cobble({'surface':'sett'})`, `{'surface':'cobblestone'}`, `{'surface':'unhewn_cobblestone'}` → `True`; `{'surface':'paving_stones'}`, `{'surface':'asphalt'}`, `{}` → `False`.
- [ ] **Step 2:** `python3 -m unittest discover -s tests` → FAIL (`is_cobble` нема).
- [ ] **Step 3:** `is_cobble`; у `way()` — `flags |= 8`, якщо бруківка; `node(self, n)` збирає `n.id` з `highway=traffic_signals` у `self.signals`; у `build()` — `'sig': delta(sorted(idx[n] for n in r.signals if n in idx))`, `'v': 2`; друк кількості світлофорів у звіт.
- [ ] **Step 4:** тести зелені; локально `node -e` з `router.js` читає старий файл без змін у поведінці (поле `sig` необов'язкове).
- [ ] **Step 5: Commit** — пуш у `build/**` запускає `roads.yml`, що перезбирає `data/roads-lviv.json`; дочекатися й перевірити, що в новому файлі є `sig` (сотні вузлів) і шляхи з бітом 8.

### Task 2: Роутер — режим «сон», старт з ребра, ребро під авто

**Files:**
- Modify: `router.js` (`decodeRegion`, `regionSubset`, `build`, `route`, нові `edgeNear`, `wholeOf`; експорт)
- Test: `tests/router.test.mjs`

**Interfaces:**
- Consumes: біт 8 і `sig` з Task 1.
- Produces:
  - `decodeRegion` → додає `sig: Set<nodeIndex>`; `regionSubset` → у тегах шляху `cobble:'yes'`, у вузлів `sig:true`; `build(d)` → `g.SIG: Set<nodeId>`.
  - `route(g, s, t, o)`: `s` — масив вузлів **або** `{edge: e}` (шлях починається з ребра `e`, правило поворотів діє вже на його кінці). `o.sleep = {jam: Float32Array|null, center: boolean}` вмикає режим сну: правила лівих нема, розворот і поворот > 155° заборонені, ціна ребра = `E.t × (jam?.[e] || 1) + sleepPen(g, e, o.sleep)`.
  - `sleepPen(g, e, sl) -> seconds`: бруківка `300 + 2·len`; світлофор на `E.u` — `45`; `residential`/`living_street`/`unclassified` — `0.5·E.t`; якщо `sl.center` (нема даних про корки) — `0.5·E.t` для ребер у межах 2.5 км від центру (49.8419, 24.0315).
  - `edgeNear(g, ll, heading|null) -> edgeIndex|-1`: найближче ребро до 30 м; якщо курс відомий — лише з напрямком у межах ±60°.
  - `wholeOf(Rg) -> {d, g}`: граф усього файлу з кешем (той самий, що вже використовує `planRegion`).
  - `SLEEP_CONST = {COBBLE_BASE:300, COBBLE_PER_M:2, SIGNAL:45, MINOR:0.5, CENTER:0.5, CENTER_R:2500}`.

- [ ] **Step 1: Тести** (синтетичні графи, як наявні):
  - `сон: лівий поворот дозволено` — Т-перехрестя з «ніжки», фініш ліворуч: `route(g,[1],[3],{sleep:{}})` не `null` (а суворий режим — `null`, як і зараз).
  - `сон: оминає бруківку, якщо є об'їзд до ~3× довший` — два паралельні шляхи, коротший з `surface=sett` → обрано довший.
  - `сон: до точки на бруківці доїжджаємо` — бруківка — єдиний шлях → маршрут є.
  - `сон: множник заторів` — `jam[e]=5` на короткому шляху → обрано обхід.
  - `старт з ребра без розвороту` — авто на ребрі 2→3 на прямій; фініш позаду (вузол 1): маршрут не починається з 3→2.
  - `edgeNear` — точка за 8 м від ребра 1→2 з курсом цього ребра → це ребро; з протилежним курсом → зворотне ребро; за 50 м → `-1`.
- [ ] **Step 2:** `node --test` → нові тести FAIL.
- [ ] **Step 3:** реалізація за Interfaces; евристика A* лишається `dist/25` (усі штрафи ≥ 0, множники ≥ 1).
- [ ] **Step 4:** `node --test` — усі зелені, `node tests/bench.mjs` — звичайний режим без змін (86% / 12% / 2%).
- [ ] **Step 5: Commit.**

### Task 3: `traffic.js` — затори TomTom

**Files:**
- Create: `traffic.js` (класичний скрипт: `window.Traffic` / `module.exports`)
- Test: `tests/traffic.test.mjs` (міні-кодувальник MVT лише в тесті)

**Interfaces:**
- Consumes: `g` з Task 2 (`g.N`, `g.E`, `g.out`).
- Produces:
  - `tilesFor(bbox:[s,w,n,e], z) -> [{z,x,y}]`.
  - `decodeTile(buf:Uint8Array) -> [{props:{traffic_level, road_type, traffic_road_coverage, road_closure?}, lines:[[[px,py],…]]}]` — шар `Traffic flow`, команди MoveTo/LineTo/ClosePath, zigzag.
  - `toLL(z,x,y,px,py,extent=4096) -> [lat,lon]`.
  - Ознака затору (спільний формат): `{level:number, line:[[lat,lon],…], closed:boolean}`.
  - `jamFactors(g, feats:[ознака]) -> Float32Array(g.E.length)`: ребро, середина якого ближче 15 м до лінії потоку, отримує `1 / max(level, 0.15)` (беремо найбільший); напрямок не перевіряємо (обережно штрафуємо обидва боки); `closed` → `20`; решта — `1`.
  - `fetchJams(key, bbox, {timeout=6000, fetch}) -> Promise<[ознака]|null>` (плитки z12 через `tilesFor`, `decodeTile`, `toLL`) — `null` без ключа, при помилці, 401/403/429 чи тайм-ауті.
- [ ] **Step 1: Тести:** `tilesFor` для рамки Львова на z12 → 8×8 ± 1; `decodeTile` закодованого в тесті шару з однією лінією `(0,0)→(4096,4096)` і `traffic_level:0.25` → ті самі точки й властивості; `toLL` кутів плитки = межі плитки; `jamFactors` — лінія над ребром 1→2 з `level 0.25` → `4` на 1→2 і 2→1, `1` на сусідніх; `fetchJams` з підставним `fetch`, що відповідає 429 або не відповідає 7 с → `null` за ≤ 6.5 с.
- [ ] **Step 2:** FAIL. **Step 3:** реалізація. **Step 4:** зелені. **Step 5: Commit.**

### Task 4: `sleep.js` — петля на заданий час і «пора до точки»

**Files:**
- Create: `sleep.js` (класичний скрипт: `window.Sleep` / `module.exports`)
- Test: `tests/sleep.test.mjs`; `tests/sleep-bench.mjs` (реальні дані)

**Interfaces:**
- Consumes: `route`, `edgeNear`, `wholeOf`, `nearestK`, `dist` (Task 2); множники `jam` (Task 3).
- Produces:
  - `travelTime(g, path, jam|null) -> seconds` (без штрафів; це реальний час у дорозі).
  - `plan(g, start, dest, win, opts) -> {p, time, kind, stats, msg}` де `start` — `[lat,lon]` або `{edge}`, `dest` — `[lat,lon]`, `win = {min, max}` у секундах, `opts = {jam, center, bbox}`; `kind` ∈ `'loop' | 'direct' | 'none'`; `stats = {cobbleM, signals, jamDelay}`; `msg` — пояснення для `'direct'`/`'none'`.
  - `headHome(nowMs, startMs, win, ttdSec) -> boolean` — `true`, коли `nowMs + ttdSec·1000 ≥ startMs + (win.min+win.max)/2·1000`.
- Петля (алгоритм, бо його не визначають сигнатура й тести): центр — середина між стартом і точкою; радіус `R` — з оцінки `(win.max·1.1 · 45 км/год) / (2π · 1.3)`, обрізаний рамкою файлу; 6 точок на колі, 2 повороти кола (0° і 30°) × 2 напрямки обходу × `R` і `0.8R` = до 8 кандидатів. Кожна точка — найближчий вузол на `trunk/primary/secondary/tertiary` зі ступенем > 1. Частини: старт → W1 → … → W6 → точка, кожна наступна — з останнього ребра попередньої. Кандидат пропускається, якщо будь-яка частина `null`. Обираємо серед кандидатів із `time ≥ win.max` той, у кого найменша неспокійність `cobbleM·2 + signals·45 + jamDelay`; якщо жоден не дотягує — найдовший. Якщо прямий шлях `start→dest` ≥ `win.max` — `kind:'direct'`.
- [ ] **Step 1: Тести** (синтетична «решітка» 20×20 км з класами доріг): петля для вікна 30–40 хв: `kind:'loop'`, `win.max ≤ time ≤ 1.5·win.max`, останнє ребро закінчується у вузлі точки; кандидат із точкою в тупику пропускається, план однаково повертає петлю; вікно 5–10 хв при прямому шляху 15 хв → `kind:'direct'` і `msg`; старт поза графом → `kind:'none'`; `headHome` — межа: за 1 с до цілі `false`, у ціль `true`; продовження: `plan(g,{edge},…)` з ребра не починається розворотом.
- [ ] **Step 2:** FAIL. **Step 3:** реалізація. **Step 4:** зелені; `node tests/sleep-bench.mjs` на 20 випадкових парах у Львові з вікном 1:30–2:00: частка `loop` з `time` в [1:30, 2:30], середній і найгірший час розрахунку.
- [ ] **Step 5: Commit.**

### Task 5: Сторінка — режим «Для сну» і прокладання

**Files:**
- Modify: `index.html` (квиток, `run()`, `peekSync()`, підключення `traffic.js`/`sleep.js` з `?v=`)

**Interfaces:**
- Consumes: `Traffic.fetchJams`, `Traffic.jamFactors`, `Sleep.plan`, `Router.wholeOf`.
- Produces: глобальний стан `mode: 'right'|'sleep'`, `sleepWin: {min,max}`, `sleepPlan` (результат `Sleep.plan` + `jam`); константа `TOMTOM_KEY` (порожня, доки Богдан не дасть ключ).
- Інтерфейс: перемикач «Маршрут / Для сну» над полями (сегментований, стиль кнопок `.acts`); у режимі сну підписи «Звідки» / «Де зупинюсь», «Звідки» порожнє → поточне місце; вікно — два `<select>` «від» / «до» (0:30–3:00 крок 15 хв, типово 1:30 / 2:00); кнопка «Прокласти поїздку»; у квитку замість «Праворуч/Лівих» — «Приїзд» (ГГ:ХХ при старті зараз) і «Корки» (обійдено хв / «нема даних»); ліві повороти в кроках без позначки «неминучий»; у шторці — «1:45 · 82 км · приїзд о 14:20». Звичайний режим — без змін.
- [ ] **Step 1:** Playwright (`/home/claude/test`-подібний скрипт у робочій теці, не в репозиторії): перемикач, прокладання з підставною плиткою TomTom (корок на одній дорозі) і без ключа; маршрут оминає дорогу з корком; підсумок і «Почати навігацію» є; звичайний режим — ті самі маршрути, що й до змін.
- [ ] **Step 2:** реалізація; **Step 3:** прогін на 360/375/430 px і десктопі, без помилок JS. **Step 4: Commit.**

### Task 6: Навігація в режимі сну — підгонка часу

**Files:**
- Modify: `index.html` (`navStart`, `onFix`, `navStop`, шторка, плашка)

**Interfaces:**
- Consumes: `Sleep.headHome`, `Sleep.plan` (продовження з `{edge}`), `Router.route` з `{edge}` і `o.sleep`, `Router.edgeNear`, `Traffic.*`, наявні `NV.*`.
- Produces: `nav.sleep = {startMs, win, phase:'loop'|'home', jam, lastJamMs}`.
- Поведінка: на кожному зчитуванні в `loop` — ребро під авто (з прогресу маршруту, а не на маршруті — `edgeNear`), час до точки `route(g,{edge},dest,{sleep})`; `headHome` → маршрут до точки замінює петлю (`phase:'home'`), плашка «Їдемо до точки»; петля закінчилась раніше → продовження `Sleep.plan(g,{edge},dest,залишок вікна)`; з'їзд (`offRoute.out`) → у `loop` нова петля з поточного ребра, у `home` — шлях до точки з поточного ребра; затори оновлюються раз на 5 хв; кнопка «Прокинулась — до точки» в шторці — негайно `phase:'home'`; у шторці «до точки ~N хв · приїзд о ГГ:ХХ».
- [ ] **Step 1:** Playwright-імітація: GPS іде петлею; на ~середині вікна (прискорений годинник) маршрут перемикається до точки; «Прокинулась» перемикає одразу; з'їзд перебудовує; без ключа все працює.
- [ ] **Step 2:** реалізація. **Step 3:** прогін, без помилок. **Step 4: Commit.**

### Task 7: Ключ TomTom, живий запуск, документи

**Files:**
- Modify: `index.html` (`TOMTOM_KEY`), `docs/plan-navigation.md` (розділ «Пізніше» → посилання на задум і план)

- [ ] **Step 1:** Богдан створює безкоштовний ключ TomTom, у кабінеті — домен `prusdsgn.github.io` і лише продукт Traffic; ключ — у `TOMTOM_KEY`.
- [ ] **Step 2:** на живому сайті — прокладання «Для сну» з реальними плитками: запити ~60–80 плиток, статус з даними про корки, без помилок у консолі.
- [ ] **Step 3:** `node --test`, `python3 -m unittest discover -s tests`, `node tests/sleep-bench.mjs` — зелені; чек-лист для поїздки з донькою.
- [ ] **Step 4: Commit** і пуш; посилання на сайт.
