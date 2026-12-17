# -*- coding: utf-8 -*-
"""把分级着色的 GeoJSON 网格转成「强哥的破地图」项目文件（.gmproj）。

用法：
    python tools/geojson2gmproj.py 输入.geojson -o 输出.gmproj [--layer 图层名]

生成的项目双击即可打开：图层、逐格配色、属性、视野范围都已就位。
"""
import argparse
import io
import json
import math

APP_ID = 'GeoMapperDesktop'
DEFAULT_STYLE_KEYS = ('fillColor', 'fillOpacity', 'color', 'weight', 'lineOpacity', 'dash')


def ring_to_points(ring):
    """GeoJSON 闭合环 -> 图元 points（去掉与首点重复的末点）。"""
    pts = [{'lng': float(c[0]), 'lat': float(c[1])} for c in ring]
    if len(pts) > 1:
        a, b = pts[0], pts[-1]
        if abs(a['lng'] - b['lng']) < 1e-12 and abs(a['lat'] - b['lat']) < 1e-12:
            pts.pop()
    return pts


def bbox_of(features):
    min_lng = min_lat = float('inf')
    max_lng = max_lat = float('-inf')
    for f in features:
        for p in f['points']:
            min_lng = min(min_lng, p['lng']); max_lng = max(max_lng, p['lng'])
            min_lat = min(min_lat, p['lat']); max_lat = max(max_lat, p['lat'])
    return min_lng, min_lat, max_lng, max_lat


def pick_zoom(width_deg, height_deg, pad=0.92):
    """按 1200x800 视口估算合适的缩放级别。"""
    best = 10
    for z in range(3, 19):
        deg_per_tile = 360.0 / (2 ** z)
        px_per_deg = 256.0 / deg_per_tile
        if width_deg * px_per_deg <= 1200 * pad and height_deg * px_per_deg <= 800 * pad:
            best = z
        else:
            break
    return best


def convert(src, layer_name, source='tianditu_vec', opacity=100):
    doc = json.load(io.open(src, encoding='utf-8'))
    feats = doc.get('features') or []
    if not feats:
        raise SystemExit('输入文件没有要素')

    layer_id = 'c5g01'
    out = []
    seq = 0
    for ft in feats:
        geom = ft.get('geometry') or {}
        props = ft.get('properties') or {}
        style = ft.get('style') or {}
        kind = None
        points = None
        if geom.get('type') == 'Polygon' and geom.get('coordinates'):
            kind, points = 'polygon', ring_to_points(geom['coordinates'][0])
        elif geom.get('type') == 'LineString' and geom.get('coordinates'):
            kind, points = 'line', ring_to_points(geom['coordinates'])
        elif geom.get('type') == 'Point' and geom.get('coordinates'):
            kind = 'point'
            points = None
        else:
            continue
        if kind in ('polygon', 'line') and not points:
            continue

        seq += 1
        name = props.get('name') or props.get('名称') or ('网格 %d' % seq)
        attrs = {k: v for k, v in props.items() if k != 'name' and not isinstance(v, (dict, list))}
        f = {
            'id': 'f%d' % seq,
            'kind': kind,
            'name': str(name),
            'layerId': layer_id,
            'visible': True,
            'attrs': attrs,
            'style': {k: style[k] for k in DEFAULT_STYLE_KEYS if k in style},
        }
        if kind == 'point':
            f['lng'] = float(geom['coordinates'][0]); f['lat'] = float(geom['coordinates'][1])
        else:
            f['points'] = points
        out.append(f)

    min_lng, min_lat, max_lng, max_lat = bbox_of(out)
    cx = (min_lng + max_lng) / 2.0
    cy = (min_lat + max_lat) / 2.0
    zoom = pick_zoom(max_lng - min_lng, max_lat - min_lat)

    bs_root = {
        'id': 'cbsroot', 'type': 'group', 'name': '我的基站图层', 'bsRoot': True,
        'visible': True, 'open': True, 'parentId': None, 'opacity': 100, 'style': {},
        'colorBy': 'single', 'showText': False, 'labelField': 'name', 'expr': '',
        'fontColor': '#1f2937', 'fontSize': 12, 'filter': '', 'createdAt': 1764547200000,
    }
    layer = {
        'id': layer_id, 'type': 'layer', 'name': layer_name, 'visible': True, 'open': True,
        'parentId': '__raster_root__', 'rasterLayer': True, 'opacity': opacity, 'style': {},
        # 图层样式留空：栅格按每格自带的分级色画，不能被图层统一色覆盖
        'colorBy': 'single', 'showText': False, 'labelField': 'name', 'expr': '',
        'fontColor': '#1f2937', 'fontSize': 12, 'filter': '', 'createdAt': 1764547200000,
        'scaleMode': 'auto', 'minScale': 0, 'maxScale': 0, 'encoding': 'UTF-8',
        'renderMode': 'feature', 'blendMode': 'normal', 'lastModified': 1764547200000,
    }
    project = {
        'app': APP_ID, 'version': 3, 'source': source,
        'view': {'lng': round(cx, 6), 'lat': round(cy, 6), 'zoom': zoom},
        'features': out,
        'layers': {
            'customNodes': [bs_root, layer],
            'activeLayerId': layer_id,
            'groups': {},
            'vectorVisible': True, 'rasterVisible': True, 'baseVisible': True,
            'baseGroup': True, 'subImage': True, 'subLabels': True,
            'vectorRoot': True, 'rasterRoot': True, 'rasterMigrated': True,
            'textCluster': False, 'sectorClamp': False,
            'sectorSize': 'normal', 'sectorStack': True, 'bandHidden': {},
            'rootOrder': ['map', 'raster', 'bs', 'vector'],
            'bsRootId': 'cbsroot', 'bsMigrated': True,
            'viewClipMask': None,
            'searchOpts': {}, 'pinned': None, 'floating': None,
        },
    }
    return project, (min_lng, min_lat, max_lng, max_lat, zoom)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('-o', '--out', required=True)
    ap.add_argument('--layer', default='5G质差栅格')
    ap.add_argument('--source', default='tianditu_vec', choices=['tianditu_vec', 'tianditu_img', 'tianditu_ter'])
    ap.add_argument('--opacity', type=int, default=100)
    a = ap.parse_args()

    project, box = convert(a.src, a.layer, a.source, a.opacity)
    text = json.dumps(project, ensure_ascii=False, separators=(',', ':'))
    io.open(a.out, 'w', encoding='utf-8', newline='\n').write(text)
    print('要素数:', len(project['features']))
    print('图层:', a.layer)
    print('范围: %.5f, %.5f ~ %.5f, %.5f' % box[:4])
    print('视野: lng %.5f lat %.5f zoom %d' % (project['view']['lng'], project['view']['lat'], project['view']['zoom']))
    print('输出:', a.out, '%.2f MB' % (len(text.encode('utf-8')) / 1048576.0))


if __name__ == '__main__':
    main()
