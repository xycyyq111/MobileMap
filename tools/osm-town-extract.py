# -*- coding: utf-8 -*-
"""
从 OpenStreetMap(Overpass) 抓取南昌市乡镇/街道边界，拼环成多边形，输出 GeoJSON。

用法:
  python osm-town-extract.py --out D:/workbuddy-output/nc-town/南昌乡镇.geojson
  python osm-town-extract.py --city 南昌市 --out x.geojson
"""
import json, sys, time, argparse, urllib.request, urllib.parse, math

MIRRORS = [
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass-api.de/api/interpreter',
]

Q_TEMPLATE = """[out:json][timeout:240];
area["name:zh"="{city}"]->.a;
(
  rel(area.a)["boundary"="administrative"]["admin_level"="8"];
);
out geom;"""

Q_PARENT = """[out:json][timeout:180];
area["name:zh"="{city}"]->.a;
(
  rel(area.a)["boundary"="administrative"]["admin_level"="6"];
);
out geom;"""


def overpass(q, tries=3):
    body = urllib.parse.urlencode({'data': q}).encode()
    last = None
    for i in range(tries):
        for m in MIRRORS:
            try:
                req = urllib.request.Request(m, data=body, headers={
                    'User-Agent': 'geomap-desktop/1.0 (town boundary fetch)',
                    'Content-Type': 'application/x-www-form-urlencoded'})
                with urllib.request.urlopen(req, timeout=240) as r:
                    return json.loads(r.read().decode('utf-8'))
            except Exception as e:
                last = '%s -> %s' % (m, e)
                print('  ! %s' % last, file=sys.stderr)
                time.sleep(2)
    raise RuntimeError('overpass 全部镜像失败: %s' % last)


def seg_key(p):
    return (round(p[0], 7), round(p[1], 7))


OPEN_STATS = {'rings': 0, 'open': 0}


def stitch(segments):
    """把 way 片段拼成闭合环；两端都能接。返回 [[ [lon,lat], ... ], ...]"""
    segs = [s for s in segments if len(s) >= 2]
    chains = []
    while segs:
        chain = list(segs.pop(0))
        changed = True
        while changed:
            changed = False
            h, t = seg_key(chain[0]), seg_key(chain[-1])
            if h == t:
                break
            for i, s2 in enumerate(segs):
                a, b = seg_key(s2[0]), seg_key(s2[-1])
                if a == t:
                    chain = chain + s2[1:]
                elif b == t:
                    chain = chain + list(reversed(s2))[1:]
                elif b == h:
                    chain = list(reversed(s2[:-1])) + chain
                elif a == h:
                    chain = s2[:-1] + chain
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        chains.append(chain)

    rings = []
    for ring in chains:
        if len(ring) < 4:
            continue
        OPEN_STATS['rings'] += 1
        if seg_key(ring[0]) != seg_key(ring[-1]):
            OPEN_STATS['open'] += 1
            ring = ring + [ring[0]]
        rings.append(ring)
    return rings


def ring_area(r):
    s = 0.0
    for i in range(len(r) - 1):
        s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
    return abs(s) / 2.0


def point_in_ring(pt, r):
    x, y = pt
    inside = False
    j = len(r) - 1
    for i in range(len(r)):
        xi, yi = r[i]
        xj, yj = r[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-18) + xi):
            inside = not inside
        j = i
    return inside


def relation_rings(rel):
    outer, inner = [], []
    for m in rel.get('members', []):
        if m.get('type') != 'way' or 'geometry' not in m:
            continue
        g = [[p['lon'], p['lat']] for p in m['geometry'] if p]
        if len(g) < 2:
            continue
        role = m.get('role') or 'outer'
        if role == 'inner':
            inner.append(g)
        else:
            outer.append(g)
    return outer, inner


def build_polygons(rel):
    outer_seg, inner_seg = relation_rings(rel)
    if not outer_seg:
        return []
    outers = stitch(outer_seg)
    inners = stitch(inner_seg)
    # 把洞挂到包含它的外环
    buckets = [[o, []] for o in outers]
    for ir in inners:
        pt = ir[0]
        best, bestA = None, None
        for o, holes in buckets:
            if point_in_ring(pt, o):
                a = ring_area(o)
                if bestA is None or a < bestA:
                    best, bestA = (o, holes), a
        if best:
            best[1].append(ir)
    polys = [[o] + holes for o, holes in buckets]
    # 丢掉退化环（点数太少或面积=0）
    cleaned = []
    for p in polys:
        o = p[0]
        if len(o) < 4 or ring_area(o) <= 0:
            continue
        cleaned.append([o] + [h for h in p[1:] if len(h) >= 4])
    return cleaned


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--city', default='南昌市')
    ap.add_argument('--out', default='D:/workbuddy-output/nc-town/nanchang-towns.geojson')
    ap.add_argument('--with-parent', action='store_true')
    ap.add_argument('--in-file', default=None, help='离线 overpass JSON（同时含 level 8/6），不再联网')
    a = ap.parse_args()

    rels = []
    parents_raw = []
    if a.in_file:
        print('读取离线数据:', a.in_file)
        d = json.load(open(a.in_file, encoding='utf-8'))
        els = [e for e in d.get('elements', []) if e.get('type') == 'relation']
        for e in els:
            lv = (e.get('tags') or {}).get('admin_level')
            if lv == '8':
                rels.append(e)
            elif lv == '6':
                parents_raw.append(e)
        print('  乡镇 relation:', len(rels), ' 区县 relation:', len(parents_raw))
    else:
        print('抓取 %s 乡镇(admin_level=8)...' % a.city)
        d = overpass(Q_TEMPLATE.format(city=a.city))
        rels = [e for e in d.get('elements', []) if e.get('type') == 'relation']
        print('  relation 数:', len(rels))
        if a.with_parent:
            print('抓取 %s 区县(admin_level=6)用于归属...' % a.city)
            try:
                dp = overpass(Q_PARENT.format(city=a.city))
                parents_raw = [e for e in dp.get('elements', []) if e.get('type') == 'relation']
            except Exception as e:
                print('  ! 区县抓取失败，跳过归属:', e, file=sys.stderr)

    parents = []
    if parents_raw:
        parents = [(p.get('tags', {}).get('name'), build_polygons(p)) for p in parents_raw]
        parents = [(n, g) for n, g in parents if g]
        print('  区县数(有几何):', len(parents))

    feats, no_geom = [], []
    for r in rels:
        tags = r.get('tags', {})
        name = tags.get('name') or tags.get('name:zh') or ''
        polys = build_polygons(r)
        if not polys:
            no_geom.append(name or ('rel/%s' % r.get('id')))
            continue
        geom = {'type': 'Polygon', 'coordinates': polys[0]} if len(polys) == 1 else \
               {'type': 'MultiPolygon', 'coordinates': polys}
        props = {
            'name': name,
            'level': 8,
            'osmid': r.get('id'),
            'source': 'OpenStreetMap',
        }
        if parents:
            c = polys[0][0][0]
            for pname, pgeoms in parents:
                hit = False
                for pg in pgeoms:
                    if point_in_ring(c, pg[0]):
                        hit = True
                        break
                if hit:
                    props['parent'] = pname
                    break
        feats.append({'type': 'Feature', 'properties': props, 'geometry': geom})

    feats.sort(key=lambda f: (f['properties'].get('parent') or '', f['properties']['name']))
    fc = {'type': 'FeatureCollection',
          'crs': {'type': 'name', 'properties': {'name': 'urn:ogc:def:crs:OGC:1.3:CRS84'}},
          'features': feats}
    with open(a.out, 'w', encoding='utf-8') as f:
        json.dump(fc, f, ensure_ascii=False)

    lons = [c[0] for f in feats for ring in
            (f['geometry']['coordinates'] if f['geometry']['type'] == 'Polygon' else
             [r for p in f['geometry']['coordinates'] for r in p]) for c in ring]
    lats = [c[1] for f in feats for ring in
            (f['geometry']['coordinates'] if f['geometry']['type'] == 'Polygon' else
             [r for p in f['geometry']['coordinates'] for r in p]) for c in ring]
    print('写出:', a.out)
    print('  要素:', len(feats), ' 无几何:', len(no_geom))
    if no_geom:
        print('  缺几何:', '、'.join(no_geom[:20]))
    if lons:
        print('  经度 %.4f ~ %.4f  纬度 %.4f ~ %.4f' % (min(lons), max(lons), min(lats), max(lats)))
    if parents:
        from collections import Counter
        print('  归属分布:', dict(Counter(f['properties'].get('parent', '未归属') for f in feats)))


if __name__ == '__main__':
    main()
