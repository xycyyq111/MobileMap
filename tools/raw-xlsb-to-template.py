# -*- coding: utf-8 -*-
"""原始工参 xlsb（4G/5G）-> 统一基站导入模板 CSV（宏站 / 室分两份）。

供软件「南昌基站总表导入」弹窗调用：用户自己选原始工参表，脚本按前期模板的
字段口径转换，输出两个 CSV，软件再按开关拆成 5G宏站/5G室分/4G宏站/4G室分图层。

用法：python raw-xlsb-to-template.py <xlsb路径> <输出目录> <4g|5g>
stdout 输出一行 JSON：{"ok":true,"macro":"...","indoor":"...","macroRows":N,"indoorRows":M,"skipped":K}
"""
import csv
import json
import os
import sys
from pyxlsb import open_workbook

HEADER = ['基站名称', '经度', '纬度', '方位角', '频段', 'PCI', 'CGI',
          '运营商', '波束宽度(°)', '挂高/海拔']
INDOOR_TYPES = ('室分',)
# 与前期模板口径一致：4G 只保留宏站/微站/杆微站 + 室分；5G 还含高铁等类型
OUTDOOR_4G = ('宏站', '微站', '杆微站')
OUTDOOR_5G = ('宏站', '高铁', '杆微站', '微站')
OPERATOR = '中国移动'


def clean(v):
    if v is None or v == 'None':
        return ''
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip().replace('\t', '').replace('\n', ' ')


def az_norm(v):
    try:
        a = float(clean(v))
    except (TypeError, ValueError):
        return 0
    if a != a:
        return 0
    a = a % 360
    return int(a) if a == int(a) else round(a, 2)


def band5g(freq, bw, typ):
    """按 CGI 关联既有模板推导出的映射规则；未覆盖的频带保持原值。

    N41（2.6G）宏站与室分都按下行带宽细分：60M→二载波60M、40M→二载波40M，
    其余（含 100M）保持 2.6G。前期宏站细分模板中 60M 5035 / 40M 882 / 100M 14063，
    室分细分模板中 60M 1542 / 40M 54，与此规则一致。"""
    f = freq.strip().upper()
    if f == 'N28':
        return '700M'
    if f == 'N41':
        if bw == '60M':
            return '二载波60M'
        if bw == '40M':
            return '二载波40M'
        return '2.6G'
    if f == 'N79':
        return '4.9G'
    if f == 'N95':
        return '2.0G'
    return freq.strip()


def read_rows(src):
    wb = open_workbook(src)
    with wb.get_sheet('小区级') as sh:
        return [[c.v for c in r] for r in sh.rows()]


def convert(src, outdir, kind):
    rows = read_rows(src)
    head = [clean(h) for h in rows[0]]
    ix = {h: i for i, h in enumerate(head)}

    def col(names):
        for n in names:
            if n in ix:
                return ix[n]
        return None

    if kind == '5g':
        need = {
            'name': col(['NR DU小区名称', '小区名称']),
            'lng': col(['经度']), 'lat': col(['纬度']), 'az': col(['方位角']),
            'band': col(['频带']), 'bw': col(['下行带宽']), 'pci': col(['物理小区标识']),
            'cgi': col(['CGI']), 'height': col(['挂高']), 'typ': col(['宏站/室分']),
        }
    else:
        need = {
            'name': col(['CELLName(小区标准名）', 'CELLName(小区标准名)', '小区名称']),
            'lng': col(['经度']), 'lat': col(['纬度']), 'az': col(['Azimuth（方位角）']),
            'band': col(['频段(E/F/D）']), 'bw': None,
            'pci': col(['PCI（现网）']), 'cgi': col(['CGI（现网）']),
            'height': col(['Height（挂高）']),
            'typ': col(['宏站/室分/小基站/天线对打']),
        }
    missing = [k for k, v in need.items() if v is None and k not in ('bw',)]
    if missing:
        raise SystemExit('缺少列：' + ', '.join(missing))

    def g(r, key):
        i = need.get(key)
        return clean(r[i]) if i is not None and i < len(r) else ''

    outdoor_types = OUTDOOR_5G if kind == '5g' else OUTDOOR_4G
    macro, indoor, skipped = [], [], 0
    for r in rows[1:]:
        typ = g(r, 'typ')
        if typ not in INDOOR_TYPES and typ not in outdoor_types:
            skipped += 1
            continue
        is_indoor = typ in INDOOR_TYPES
        try:
            lng, lat = float(g(r, 'lng')), float(g(r, 'lat'))
        except ValueError:
            skipped += 1
            continue
        if not (-180 <= lng <= 180 and -90 <= lat <= 90):
            skipped += 1
            continue
        band = g(r, 'band')
        if kind == '5g':
            band = band5g(band, g(r, 'bw'), typ)
        rec = [
            g(r, 'name'), '%.6f' % lng, '%.6f' % lat,
            0 if is_indoor else az_norm(g(r, 'az')),
            band, g(r, 'pci'), g(r, 'cgi'), OPERATOR,
            360 if is_indoor else 65, g(r, 'height'),
        ]
        (indoor if is_indoor else macro).append(rec)

    os.makedirs(outdir, exist_ok=True)
    tag = '5g' if kind == '5g' else '4g'
    paths = {}
    for key, recs in (('macro', macro), ('indoor', indoor)):
        p = os.path.join(outdir, 'nc-raw-%s-%s.csv' % (tag, key))
        with open(p, 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.writer(f)
            w.writerow(HEADER)
            w.writerows(recs)
        paths[key] = p.replace('\\', '/')
    return {
        'ok': True, 'macro': paths['macro'], 'indoor': paths['indoor'],
        'macroRows': len(macro), 'indoorRows': len(indoor), 'skipped': skipped,
    }


if __name__ == '__main__':
    src, outdir, kind = sys.argv[1], sys.argv[2], sys.argv[3].lower()
    try:
        result = convert(src, outdir, kind)
    except Exception as e:
        result = {'ok': False, 'msg': '%s: %s' % (type(e).__name__, e)}
    sys.stdout.write(json.dumps(result, ensure_ascii=False))
