"""Збирає компактний файл доріг для інструмента «Тільки праворуч».

Вхід: .osm.pbf (вже обрізаний до району й відфільтрований до highway=*).
Вихід: JSON з дельта-кодованими координатами й вузлами доріг.

Формат (v1):
  scale    — множник координат (1e5 ≈ 1 м)
  bbox     — [південь, захід, північ, схід]
  classes  — типи доріг; у ways стоїть індекс
  names    — унікальні назви; у ways стоїть індекс + 1 (0 = без назви)
  lat, lon — координати вузлів: перший — абсолютний, далі різниця з попереднім
  ways     — плаский масив: клас, прапорці, назва, кількість вузлів, далі номери
             вузлів як різниця з попереднім номером (наскрізно по всьому масиву)
  прапорці: 1 — одностороння вперед, 2 — одностороння назад, 4 — кільце
  rest     — заборони поворотів, плаский масив четвірок:
             дорога «звідки», вузол перехрестя, дорога «куди», тип (0 — no_*, 1 — only_*)
"""
import json
import sys
from datetime import datetime, timezone

import osmium

CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified',
           'residential', 'living_street', 'motorway_link', 'trunk_link',
           'primary_link', 'secondary_link', 'tertiary_link']
CI = {c: i for i, c in enumerate(CLASSES)}
# Значення, з якими легковику не можна: заборона, приватна, лише громадський транспорт, службові
CLOSED = ('no', 'private', 'psv', 'bus', 'emergency', 'agricultural', 'forestry', 'delivery')
ACCESS = ('access', 'vehicle', 'motor_vehicle', 'motorcar')   # від загального до конкретного
SCALE = 100000


# Бруківка будить дитину — у режимі «Дорога для сну» її оминаємо. Рівна плитка (paving_stones) — не бруківка.
COBBLE = ('sett', 'cobblestone', 'unhewn_cobblestone')


def is_cobble(t):
    return t.get('surface') in COBBLE


def car_dirs(t):
    """(вперед, назад): чи може легковик їхати шляхом у напрямку його точок і проти нього.

    Конкретніший ключ перекриває загальніший (access=no + motor_vehicle=yes — можна).
    Заборона в один бік (motor_vehicle:backward=no, access:forward=psv…) — це, наприклад, автобусна
    смуга лише в одному напрямку: шлях стає одностороннім для легковиків.
    """
    def value(suffix):
        v = None
        for k in ACCESS:
            if t.get(k + suffix) is not None:
                v = t.get(k + suffix)
        return v
    base = value('')
    fwd = value(':forward')
    bwd = value(':backward')
    f = (fwd if fwd is not None else base) not in CLOSED
    b = (bwd if bwd is not None else base) not in CLOSED
    o = t.get('oneway')
    if o in ('reversible', 'alternating'):
        return False, False
    if o in ('yes', '1', 'true'):
        b = False
    elif o == '-1':
        f = False
    one = o in ('yes', '1', 'true', '-1')
    f = f and not lanes_closed(t, 'forward', 'backward', one)
    b = b and not lanes_closed(t, 'backward', 'forward', one)
    return f, b


def lanes_closed(t, d, other, oneway):
    """Чи всі смуги в напрямку d — лише для громадського транспорту (легковику туди ніяк).

    Напр. Шевченка біля Залізничної: lanes:backward=1, lanes:bus:backward=1 — назад лише автобусна смуга,
    хоч oneway=yes ніхто не поставив. Кількість смуг у напрямку береться з lanes:d або lanes мінус lanes:other;
    на односторонній — з lanes. Невідомо скільки — не вгадуємо.
    """
    def num(k):
        try:
            return int(t.get(k))
        except (TypeError, ValueError):
            return None
    n = num(f'lanes:{d}')
    if n is None:
        total, rest = num('lanes'), num(f'lanes:{other}')
        n = total - rest if total is not None and rest is not None else (total if oneway else None)
    pt = (num(f'lanes:bus:{d}') or 0) + (num(f'lanes:psv:{d}') or 0)
    if oneway:
        pt += (num('lanes:bus') or 0) + (num('lanes:psv') or 0)
    if n and pt >= n:
        return True
    # доступ по смугах (vehicle:lanes:backward=no|no…): закрита кожна смуга
    for k in ACCESS:
        v = t.get(f'{k}:lanes:{d}') or (t.get(f'{k}:lanes') if oneway else None)
        if v and all(x in CLOSED for x in v.split('|')):
            return True
    return False


class Roads(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ways = []
        self.ids = []        # OSM id кожної дороги у self.ways
        self.rels = []
        self.report = []     # шляхи, які закрито або зроблено односторонніми через обмеження доступу
        self.via_way = []    # заборони поворотів через дорогу (не через вузол) — поки не враховуємо
        self.lanes = []      # шляхи зі смугами для громадського транспорту (bus:lanes, psv:lanes, …)
        self.names = {}      # OSM id → назва, для звіту
        self.signals = set() # вузли зі світлофорами — у режимі «Дорога для сну» це зупинки

    def node(self, n):
        if n.tags.get('highway') == 'traffic_signals':
            self.signals.add(n.id)

    def relation(self, r):
        t = r.tags
        if t.get('type') != 'restriction':
            return
        kind = t.get('restriction:motorcar') or t.get('restriction')
        if not kind or not kind.startswith(('no_', 'only_')):
            return
        exc = (t.get('except') or '').split(';')
        if 'motorcar' in exc or 'motor_vehicle' in exc:
            return
        fr = to = via = None
        for m in r.members:
            if m.role == 'from' and m.type == 'w':
                fr = m.ref
            elif m.role == 'to' and m.type == 'w':
                to = m.ref
            elif m.role == 'via':
                via = m.ref if m.type == 'n' else 'way'   # через дорогу — пропускаємо
        if fr and to and isinstance(via, int):
            self.rels.append((fr, via, to, 1 if kind.startswith('only_') else 0))
        elif via == 'way':
            self.via_way.append((r.id, kind, fr, to, [m.ref for m in r.members if m.role == 'via']))

    def way(self, w):
        t = w.tags
        h = t.get('highway')
        if h not in CI:
            return
        if t.get('area') == 'yes':
            return
        f, b = car_dirs(t)
        tags = {x.k: x.v for x in t}
        self.names[w.id] = tags.get('name') or '?'
        pt = sorted(k for k in tags if any(x in ('bus', 'psv', 'lanes') for x in k.split(':')) and k not in ('lanes',))
        if any(x in k for k in pt for x in ('bus', 'psv')):
            n0 = next((n for n in w.nodes if n.location.valid()), None)
            self.lanes.append((tags.get('name') or '?', w.id, f'{n0.location.lat:.5f},{n0.location.lon:.5f}' if n0 else '',
                               ' '.join(f'{k}={tags[k]}' for k in pt)))
        # у звіт — лише те, що змінили нові правила: заборони в один бік і «лише громадський транспорт»
        # (звичайні access=no/private, яких тисячі, відкидались і раніше)
        old = {k: v for k, v in tags.items() if k in ACCESS or k == 'oneway'}
        old_f, old_b = car_dirs({k: ('no' if v in ('no', 'private') else 'yes') if k in ACCESS else v for k, v in old.items()})
        if (f, b) != (old_f, old_b):
            keys = sorted(k for k in tags if k.split(':')[0] in ACCESS + ('bus', 'psv', 'oneway'))
            self.report.append((tags.get('name') or '?', w.id, 'закрито' if not (f or b) else ('лише вперед' if f else 'лише назад'),
                                ' '.join(f'{k}={tags[k]}' for k in keys)))
        if not (f or b):
            return
        flags = 0
        if f and not b:
            flags |= 1
        elif b and not f:
            flags |= 2
        if t.get('junction') in ('roundabout', 'circular'):
            flags |= 4
        if is_cobble(t):
            flags |= 8
        name = t.get('name') or t.get('ref') or ''
        pts = [(n.ref, n.location.lat, n.location.lon) for n in w.nodes if n.location.valid()]
        if len(pts) >= 2:
            self.ways.append((CI[h], flags, name, pts))
            self.ids.append(w.id)


def build(src, dst, bbox):
    r = Roads()
    r.apply_file(src, locations=True)

    idx, lat, lon = {}, [], []
    names, name_idx = [], {}
    flat = []
    prev_ref = 0
    for cls, flags, name, pts in r.ways:
        refs = []
        for osm_id, la, lo in pts:
            i = idx.get(osm_id)
            if i is None:
                i = idx[osm_id] = len(lat)
                lat.append(round(la * SCALE))
                lon.append(round(lo * SCALE))
            refs.append(i)
        ni = 0
        if name:
            ni = name_idx.get(name)
            if ni is None:
                names.append(name)
                ni = name_idx[name] = len(names)
        flat += [cls, flags, ni, len(refs)]
        for i in refs:
            flat.append(i - prev_ref)
            prev_ref = i

    widx = {osm: i for i, osm in enumerate(r.ids)}
    rest = []
    for fr, via, to, kind in r.rels:
        if fr in widx and to in widx and via in idx:
            rest += [widx[fr], idx[via], widx[to], kind]

    def delta(a):
        out, p = [], 0
        for v in a:
            out.append(v - p)
            p = v
        return out

    # світлофори — лише на вузлах, що лежать на дорогах файлу; індекси вузлів, відсортовані й дельта-кодовані
    sig = sorted(idx[n] for n in r.signals if n in idx)

    data = {
        'v': 2,
        'generated': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'source': '© OpenStreetMap contributors (ODbL), extract: Geofabrik',
        'bbox': bbox,
        'scale': SCALE,
        'classes': CLASSES,
        'names': names,
        'lat': delta(lat),
        'lon': delta(lon),
        'ways': flat,
        'rest': rest,
        'sig': delta(sig),
    }
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print(f'ways={len(r.ways)} nodes={len(lat)} names={len(names)} restrictions={len(rest)//4} '
          f'signals={len(sig)} cobble={sum(1 for w in r.ways if w[1] & 8)} -> {dst}')
    print(f'заборон поворотів через дорогу (не враховано): {len(r.via_way)}')
    for rid, kind, fr, to, via in r.via_way:
        print(f'  relation {rid}: {kind} з «{r.names.get(fr, fr)}» (way {fr}) через way {via} на «{r.names.get(to, to)}» (way {to})')
    print(f'шляхів зі смугами/доступом для громадського транспорту: {len(r.lanes)}')
    for name, wid, at, tags in sorted(r.lanes):
        print(f'  {name} (way {wid}, {at}): {tags}')
    print(f'шляхів, закритих або односторонніх через обмеження доступу: {len(r.report)}')
    for name, wid, what, tags in sorted(r.report):
        print(f'  {name} (way {wid}): {what} — {tags}')


if __name__ == '__main__':
    # build_roads.py SRC DST S,W,N,E
    build(sys.argv[1], sys.argv[2], [float(x) for x in sys.argv[3].split(',')])
