# -*- coding: utf-8 -*-
"""
清洗 OSM 乡镇面：按区县归属、裁掉越界部分、消除同区县内重叠，输出可用 GeoJSON。
依赖 shapely（D:/workbuddy-envs/pylibs）
"""
import json, sys, math
from collections import defaultdict
from shapely.geometry import shape, mapping, Polygon
from shapely.ops import unary_union
from shapely.validation import make_valid

RAW = 'D:/workbuddy-temp/_raw.geojson'
OUT = 'D:/workbuddy-output/nc-town/nanchang-towns.geojson'
NC = ['东湖区', '西湖区', '青云谱区', '青山湖区', '红谷滩区', '新建区', '南昌县', '安义县', '进贤县']
KM2 = 111.32 * 111.32  # 近似：1 平方度 ≈ 12392 km²（纬度 28.5°，经度缩放略去，用于相对比较）


def poly_only(g):
    """make_valid 后可能混入线/点，只保留面"""
    if g.is_empty:
        return g
    if g.geom_type in ('Polygon', 'MultiPolygon'):
        return g
    parts = [p for p in getattr(g, 'geoms', []) if p.geom_type in ('Polygon', 'MultiPolygon')]
    return unary_union(parts) if parts else Polygon()


def load():
    fc = json.load(open(RAW, encoding='utf-8'))
    geoms = []
    for f in fc['features']:
        p = dict(f['properties'])
        try:
            g = poly_only(make_valid(shape(f['geometry'])))
            if g.is_empty:
                g = poly_only(shape(f['geometry']).buffer(0))
        except Exception:
            continue
        if g.is_empty:
            continue
        geoms.append((p, g))
    return geoms


def area_km2(g):
    """球面近似面积"""
    R = 6371.0088

    def ring_area(coords):
        s = 0.0
        n = len(coords)
        for i in range(n):
            x1, y1 = coords[i][:2]
            x2, y2 = coords[(i + 1) % n][:2]
            s += math.radians(x2 - x1) * (2 + math.sin(math.radians(y1)) + math.sin(math.radians(y2)))
        return abs(s * R * R / 2)

    if g.geom_type not in ('Polygon', 'MultiPolygon'):
        g = poly_only(g)
    if g.geom_type == 'Polygon':
        return ring_area(list(g.exterior.coords)) - sum(ring_area(list(r.coords)) for r in g.interiors)
    if g.geom_type == 'MultiPolygon':
        return sum(area_km2(p) for p in g.geoms)
    return 0.0


def main():
    items = load()
    print('载入要素:', len(items))
    # 区县面（由 _raw 里 parent 无法用，改从 level6 重新拼：这里直接用 osm 区县面文件）
    dist_file = 'D:/workbuddy-temp/nc-districts.geojson'
    dm = json.load(open(dist_file, encoding='utf-8'))
    districts = {}
    for f in dm['features']:
        n = f['properties']['name']
        if n in NC:
            districts[n] = poly_only(make_valid(shape(f['geometry'])))
    print('区县面:', {k: round(area_km2(v)) for k, v in districts.items()})

    # 1) 归属：取重叠面积最大的区县
    assigned = defaultdict(list)
    orphan = []
    for p, g in items:
        best, bestA = None, 0.0
        for n, dg in districts.items():
            inter = g.intersection(dg)
            if inter.is_empty:
                continue
            a = area_km2(inter)
            if a > bestA:
                best, bestA = n, a
        tot = area_km2(g) or 1e-9
        if best and bestA >= 1.0:
            clipped = g.intersection(districts[best])
            if not clipped.is_empty:
                assigned[best].append((p, clipped, bestA / tot))
        else:
            orphan.append((p['name'], round(tot, 1), round(bestA, 1), best))
    print('已归属:', sum(len(v) for v in assigned.values()), ' 放弃:', len(orphan))

    # 2) 同一区县内消除重叠 + 去掉过小碎片
    out = []
    for dname in NC:
        lst = assigned.get(dname, [])
        lst.sort(key=lambda x: -area_km2(x[1]))
        covered = None
        kept = []
        for p, g, ratio in lst:
            if covered is not None:
                g2 = g.difference(covered)
                if g2.is_empty:
                    continue
                a0, a1 = area_km2(g), area_km2(g2)
                if a1 < 0.5:
                    continue  # 被压得太碎，丢弃（多为重复面）
                g = unary_union([g2])
                p = dict(p, clipped=1, orig_km2=round(a0, 2))
            covered = g if covered is None else unary_union([covered, g])
            p['parent'] = dname
            p['area_km2'] = round(area_km2(g), 2)
            if p['area_km2'] < 0.3:
                continue
            kept.append((p, g))
        out.extend(kept)
        tot = sum(area_km2(g) for _, g in kept)
        print('  %-6s %3d 个  %7.0f km²  区县面 %7.0f km²' % (dname, len(kept), tot, area_km2(districts[dname])))

    # 3) 轻量简化
    feats = []
    for p, g in out:
        gs = g.simplify(0.00004, preserve_topology=True)
        if gs.is_empty:
            gs = g
        gs = poly_only(gs)  # 保证输出只有 Polygon / MultiPolygon，避免 GeometryCollection
        if gs.is_empty:
            continue
        feats.append({'type': 'Feature', 'properties': p, 'geometry': mapping(gs)})
    fc = {'type': 'FeatureCollection', 'features': feats}
    json.dump(fc, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
    import os
    print('写出 %s  要素 %d  %.2f MB' % (OUT, len(feats), os.path.getsize(OUT) / 1048576))
    print('总计 %.0f km²（南昌市官方 7195）' % sum(f['properties']['area_km2'] for f in feats))
    if orphan:
        print('放弃样例:', orphan[:8])


if __name__ == '__main__':
    main()
