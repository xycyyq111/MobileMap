# -*- coding: utf-8 -*-
"""gridcsv2geojson.py —— 5G 质差/覆盖 50m 栅格 CSV 转「分级着色 GeoJSON」

用途：把运营商下发的栅格明细表（每行一个 50m 网格，带 lon/lat + WKT POLYGON）
转成「强哥的破地图」可直接导入的 GeoJSON：每个网格一个面要素，属性带统计字段，
并按选定指标自动分级配色（质差率越高越红）。

用法：
  python gridcsv2geojson.py 输入.csv [-o 输出.geojson] [--field FIELD]

--field 可选：
  sinr_bad   SINR<-3 采样占比（默认，质差率）
  rsrp_weak  RSRP<-120 采样占比（弱覆盖率）
  rsrp       平均 RSRP（越高越好）
  sinr       平均 SINR（越高越好）
"""
import argparse, csv, io, json, math, os

RAMP = [
    (0.05, '#43a047', '＜5%'),
    (0.10, '#fdd835', '5%~10%'),
    (0.20, '#fb8c00', '10%~20%'),
    (0.35, '#e53935', '20%~35%'),
    (9.99, '#8e0000', '≥35%'),
]
# 平均 RSRP 只分两档：-110 以下深红，-110 及以上橙（本批数据集中在 -105 ~ -116）
RAMP_RSRP = [
    (-110, '#8e0000', '＜-110'),
    (999, '#fb8c00', '≥-110'),
]
RAMP_SINR = [
    (-3, '#8e0000', '＜-3'),
    (0, '#e53935', '-3~0'),
    (5, '#fb8c00', '0~5'),
    (10, '#fdd835', '5~10'),
    (999, '#43a047', '≥10'),
]


def num(v):
    try:
        f = float(v)
        return f if math.isfinite(f) else None
    except Exception:
        return None


def parse_wkt_polygon(wkt):
    s = (wkt or '').strip()
    if not s.upper().startswith('POLYGON'):
        return None
    a, b = s.find('(('), s.rfind('))')
    if a < 0 or b < 0:
        return None
    ring = []
    for pair in s[a + 2:b].split(','):
        p = pair.split()
        if len(p) < 2:
            continue
        x, y = num(p[0]), num(p[1])
        if x is None or y is None:
            continue
        ring.append([round(x, 7), round(y, 7)])
    return ring if len(ring) >= 3 else None


def square_ring(lng, lat, side_m):
    half = side_m / 2.0
    dlat = half / 111320.0
    dlon = half / (111320.0 * max(0.2, math.cos(math.radians(lat))))
    x0, x1 = round(lng - dlon, 7), round(lng + dlon, 7)
    y0, y1 = round(lat - dlat, 7), round(lat + dlat, 7)
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]


def class_of(v, ramp):
    for th, col, label in ramp:
        if v < th:
            return col, label
    return ramp[-1][1], ramp[-1][2]


def pick_metric(row, field):
    if field == 'sinr_bad':
        a, b = num(row.get('sinr_less_than_neg3_cm_5g')), num(row.get('num_sinr_all_cm_5g'))
        return (a / b if (a is not None and b) else None), RAMP, '质差率(SINR<-3)', '%'
    if field == 'rsrp_weak':
        a, b = num(row.get('rsrp_less_than_120_cm_5g')), num(row.get('num_all_cm_5g'))
        return (a / b if (a is not None and b) else None), RAMP, '弱覆盖率(RSRP<-120)', '%'
    if field in ('rsrp_weak100', 'rsrp_weak105', 'rsrp_weak110'):
        th = int(field.replace('rsrp_weak', ''))
        good = num(row.get('rsrp_greater_than_%d_cm_5g' % th))
        b = num(row.get('num_all_cm_5g'))
        v = ((b - good) / b) if (good is not None and b) else None
        return v, RAMP, '弱覆盖率(RSRP<%d)' % -th, '%'
    if field == 'rsrp':
        return num(row.get('rsrp_avg_cm_5g')), RAMP_RSRP, '平均RSRP', 'dBm'
    if field == 'sinr':
        return num(row.get('sinr_avg_cm_5g')), RAMP_SINR, '平均SINR', 'dB'
    raise SystemExit('未知指标: %s' % field)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('-o', '--out')
    ap.add_argument('--field', default='sinr_bad',
                    choices=['sinr_bad', 'rsrp_weak', 'rsrp_weak100', 'rsrp_weak105', 'rsrp_weak110', 'rsrp', 'sinr'])
    ap.add_argument('--side', type=float, default=50.0)
    ap.add_argument('--opacity', type=float, default=0.7)
    ap.add_argument('--rsrp-bands', default='',
                    help='平均RSRP分级上界，逗号分隔的降序阈值，如 -112,-110,-108,-106（全为负值）')
    args = ap.parse_args()

    if args.rsrp_bands:
        global RAMP_RSRP
        ths = sorted(float(x) for x in args.rsrp_bands.split(',') if x.strip())
        cols = ['#8e0000', '#e53935', '#fb8c00', '#fdd835', '#43a047']
        ramp = []
        for i, th in enumerate(ths):
            label = '＜%g' % th if i == 0 else '%g~%g' % (ths[i - 1], th)
            ramp.append((th, cols[min(i, 3)], label))
        ramp.append((999, '#43a047', '≥%g' % ths[-1]))
        RAMP_RSRP = ramp

    with io.open(args.src, encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    if not rows:
        raise SystemExit('CSV 为空')

    feats, dist, skipped = [], {}, 0
    for r in rows:
        lng, lat = num(r.get('lon')), num(r.get('lat'))
        ring = parse_wkt_polygon(r.get('geom'))
        if ring is None and lng is not None and lat is not None:
            ring = square_ring(lng, lat, args.side)
        if not ring:
            skipped += 1
            continue
        v, ramp, label, unit = pick_metric(r, args.field)
        col, band = ('#9e9e9e', '无数据') if v is None else class_of(v, ramp)
        dist[band] = dist.get(band, 0) + 1
        props = {
            '网格ID': r.get('grid_id', ''),
            label: (round(v * 100, 1) if unit == '%' else round(v, 2)) if v is not None else None,
            '等级': band,
            '采样数': num(r.get('num_all_cm_5g')),
            'SINR采样数': num(r.get('num_sinr_all_cm_5g')),
            '平均RSRP(dBm)': num(r.get('rsrp_avg_cm_5g')),
            '平均SINR(dB)': num(r.get('sinr_avg_cm_5g')),
            '质差采样数': num(r.get('sinr_less_than_neg3_cm_5g')),
            '弱覆盖采样数': num(r.get('rsrp_less_than_120_cm_5g')),
            '用户数': num(r.get('users_cm_5g')),
            '是否劣于竞对': r.get('是否劣于竞对', ''),
            '聚类编号': r.get('聚类编号', ''),
            '月份': r.get('pt_month', ''),
            '地市': r.get('city_id', ''),
        }
        props = {k: vv for k, vv in props.items() if vv not in (None, '')}
        feats.append({
            'type': 'Feature',
            'properties': dict(props, name=r.get('grid_id', '网格')),
            'style': {'fillColor': col, 'fillOpacity': args.opacity, 'color': col, 'weight': 0.4},
            'geometry': {'type': 'Polygon', 'coordinates': [ring]},
        })

    lngs = [c[0] for f in feats for c in f['geometry']['coordinates'][0]]
    lats = [c[1] for f in feats for c in f['geometry']['coordinates'][0]]
    out = {
        'type': 'FeatureCollection',
        'name': '5G质差栅格-%s' % args.field,
        'bbox': [round(min(lngs), 6), round(min(lats), 6), round(max(lngs), 6), round(max(lats), 6)],
        'features': feats,
    }
    dst = args.out or (os.path.splitext(args.src)[0] + '__' + args.field + '.geojson')
    d = os.path.dirname(os.path.abspath(dst))
    if not os.path.isdir(d):
        os.makedirs(d)
    with io.open(dst, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(out, f, ensure_ascii=False)
    print('输出:', dst)
    print('要素: %d（跳过 %d），指标: %s' % (len(feats), skipped, label))
    print('范围: %.5f,%.5f ~ %.5f,%.5f' % (out['bbox'][0], out['bbox'][1], out['bbox'][2], out['bbox'][3]))
    print('分级:')
    for th, col, band in ramp:
        print('  %-10s %-8s %d 个' % (band, col, dist.get(band, 0)))


if __name__ == '__main__':
    main()
