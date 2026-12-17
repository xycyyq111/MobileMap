# -*- coding: utf-8 -*-
"""断点续传式抓取 OSM 行政边界 relation 的 out geom JSON（每个 relation 一个缓存文件）"""
import json, os, sys, time, urllib.request, urllib.parse

CACHE = 'D:/workbuddy-temp/osm-cache'
os.makedirs(CACHE, exist_ok=True)
MIRRORS = ['https://overpass.kumi.systems/api/interpreter',
           'https://overpass.private.coffee/api/interpreter']


def post(q, timeout=150):
    body = urllib.parse.urlencode({'data': q}).encode()
    for m in MIRRORS:
        try:
            req = urllib.request.Request(m, data=body, headers={'User-Agent': 'geomap-desktop/1.0'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode('utf-8'))
        except Exception as e:
            print('   !', m, e, flush=True)
    return None


def ids_of_level(city, level):
    p = os.path.join(CACHE, 'ids_%s.json' % level)
    if os.path.exists(p):
        return json.load(open(p))
    q = '[out:json][timeout:120];area["name:zh"="%s"]->.a;rel(area.a)["boundary"="administrative"]["admin_level"="%s"];out tags;' % (city, level)
    d = post(q, 180)
    if not d:
        print('ids 拉取失败 level', level, flush=True)
        return []
    els = [{'id': e['id'], 'name': (e.get('tags') or {}).get('name', '')}
           for e in d['elements'] if e.get('type') == 'relation']
    json.dump(els, open(p, 'w'), ensure_ascii=False)
    print('ids level %s: %d 个' % (level, len(els)), flush=True)
    return els


def fetch(id_):
    p = os.path.join(CACHE, '%d.json' % id_)
    if os.path.exists(p) and os.path.getsize(p) > 200:
        return json.load(open(p))
    q = '[out:json][timeout:120];rel(%d);out geom;' % id_
    d = post(q)
    if not d:
        return None
    json.dump(d, open(p, 'w'))
    return d


if __name__ == '__main__':
    city = sys.argv[1] if len(sys.argv) > 1 else '南昌市'
    for level in ('8', '6'):
        els = ids_of_level(city, level)
        print('== level %s: %d' % (level, len(els)), flush=True)
        for i, e in enumerate(els, 1):
            d = fetch(e['id'])
            ok = 'ok' if d else 'FAIL'
            print('  [%d/%d] %s %s %s' % (i, len(els), e['id'], e['name'], ok), flush=True)
            if not d:
                time.sleep(1)
