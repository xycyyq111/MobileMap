# -*- coding: utf-8 -*-
"""
4G 工参总表(xlsb) -> 统一导入模板 CSV

统一表头（沿用 5G 模板的列序与写法，CGI 从「小区ID/PCI」里拆出来单列）：
  基站名称,经度,纬度,方位角,频段,PCI,CGI,运营商,波束宽度(°),挂高/海拔,小区名称

约定（与 5G 模板一致）：
  * 一行一个小区；室分方位角 0、波束 360（全向圆），宏站/微站波束 65；
  * 基站名称 = 物理站址名（地图上的站点标签），小区名称 = CELLName（排障用）；
  * 运营商统一填「中国移动」（4G 表里那列是设备厂家，不是运营商）；
  * CGI 取「CGI（现网）」，PCI 取「PCI（现网）」，室分同样带 CGI。

用法：python gen-4g-import.py [xlsb] [输出目录]
"""
import csv, os, sys
from pyxlsb import open_workbook

UNIFIED_HEADER = ['基站名称', '经度', '纬度', '方位角', '频段', 'PCI', 'CGI',
                  '运营商', '波束宽度(°)', '挂高/海拔', '小区名称']
OUTDOOR = ('宏站', '微站', '杆微站')
OPERATOR = '中国移动'


def az_norm(v):
    """方位角归一化：360 -> 0，越界值取模；软件只认 [0,360)。"""
    try:
        a = float(v)
    except (TypeError, ValueError):
        return 0
    if a != a:
        return 0
    a = a % 360
    return int(a) if a == int(a) else round(a, 2)


def clean(v):
    if v is None:
        return ''
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip().replace('\t', '')


def main(src, outdir):
    os.makedirs(outdir, exist_ok=True)
    wb = open_workbook(src)
    with wb.get_sheet('小区级') as sh:
        rows = [[c.v for c in r] for r in sh.rows()]
    head = [clean(h) for h in rows[0]]
    ix = {h: i for i, h in enumerate(head)}
    need = ['物理站址名', 'SiteName(基站标准名)', 'CELLName(小区标准名）', '经度', '纬度',
            'Azimuth（方位角）', '频段(E/F/D）', 'PCI（现网）', 'CGI（现网）',
            'Height（挂高）', '宏站/室分/小基站/天线对打']
    miss = [n for n in need if n not in ix]
    if miss:
        raise SystemExit('缺少列：%s' % miss)

    i_site, i_sname, i_cell = ix['物理站址名'], ix['SiteName(基站标准名)'], ix['CELLName(小区标准名）']
    i_lng, i_lat, i_az = ix['经度'], ix['纬度'], ix['Azimuth（方位角）']
    i_band, i_pci, i_cgi = ix['频段(E/F/D）'], ix['PCI（现网）'], ix['CGI（现网）']
    i_h, i_type = ix['Height（挂高）'], ix['宏站/室分/小基站/天线对打']

    outdoor, indoor, skip = [], [], 0
    for r in rows[1:]:
        def g(i):
            return clean(r[i]) if i is not None and i < len(r) else ''
        typ = g(i_type)
        if typ not in OUTDOOR and typ != '室分':
            skip += 1
            continue
        try:
            lng, lat = float(g(i_lng)), float(g(i_lat))
        except ValueError:
            skip += 1
            continue
        if not (-180 <= lng <= 180 and -90 <= lat <= 90):
            skip += 1
            continue

        is_indoor = typ == '室分'
        rec = {
            '基站名称': g(i_site) or g(i_sname) or g(i_cell),
            '经度': '%.6f' % lng,
            '纬度': '%.6f' % lat,
            '方位角': 0 if is_indoor else az_norm(g(i_az)),
            '频段': g(i_band),
            'PCI': g(i_pci),
            'CGI': g(i_cgi),
            '运营商': OPERATOR,
            '波束宽度(°)': 360 if is_indoor else 65,
            '挂高/海拔': g(i_h),
            '小区名称': g(i_cell),
        }
        (indoor if is_indoor else outdoor).append(rec)

    def write(fn, recs):
        path = os.path.join(outdir, fn)
        with open(path, 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.DictWriter(f, fieldnames=UNIFIED_HEADER, extrasaction='ignore')
            w.writeheader()
            for rec in recs:
                w.writerow(rec)
        print('%s  %d 行  %.1f MB' % (fn, len(recs), os.path.getsize(path) / 1048576))
        return path

    write('4G宏站基站导入模板_南昌20261110.csv', outdoor)
    write('4G室分导入模板_南昌20261110.csv', indoor)
    print('跳过无效/其他类型行：%d' % skip)


if __name__ == '__main__':
    src = sys.argv[1] if len(sys.argv) > 1 else 'input.xlsb'
    outdir = sys.argv[2] if len(sys.argv) > 2 else 'output'
    main(src, outdir)
