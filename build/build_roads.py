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
CLOSED = ('no', 'private')
SCALE = 100000


class Roads(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ways = []
        self.ids = []        # OSM id кожної дороги у self.ways
        self.rels = []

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

    def way(self, w):
        t = w.tags
        h = t.get('highway')
        if h not in CI:
            return
        if any(t.get(k) in CLOSED for k in ('access', 'vehicle', 'motor_vehicle', 'motorcar')):
            return
        if t.get('area') == 'yes':
            return
        o = t.get('oneway')
        if o in ('reversible', 'alternating'):
            return
        flags = 0
        if o in ('yes', '1', 'true'):
            flags |= 1
        elif o == '-1':
            flags |= 2
        if t.get('junction') in ('roundabout', 'circular'):
            flags |= 4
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

    data = {
        'v': 1,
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
    }
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print(f'ways={len(r.ways)} nodes={len(lat)} names={len(names)} restrictions={len(rest)//4} -> {dst}')


if __name__ == '__main__':
    # build_roads.py SRC DST S,W,N,E
    build(sys.argv[1], sys.argv[2], [float(x) for x in sys.argv[3].split(',')])
