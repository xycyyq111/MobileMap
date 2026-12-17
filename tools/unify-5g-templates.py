# -*- coding: utf-8 -*-
"""把 5G 导入模板统一成 11 列（与 4G 模板、统一表头一致）。

统一表头：
  基站名称,经度,纬度,方位角,频段,PCI,CGI,运营商,波束宽度(°),挂高/海拔,小区名称

PCI 与小区名称从「南昌华为5G现网工参1103.xlsx」的小区级表按 CGI 关联补齐
（物理小区标识 / NR DU小区名称）。原文件先备份到 templates/_旧版-9列/。
"""
import csv
import json
import os
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TPL = os.path.join(ROOT, 'templates')
LOOKUP = r'D:\workbuddy-temp\5g-lookup.json'
HEADER = ['基站名称', '经度', '纬度', '方位角', '频段', 'PCI', 'CGI',
          '运营商', '波束宽度(°)', '挂高/海拔', '小区名称']
FILES = [
    '5G宏站基站导入模板_南昌20261103.csv',
    '5G宏站基站导入模板_南昌20261103_按小区名称.csv',
    '5G宏站基站导入模板_南昌20261103_按小区名称_频段细分.csv',
    '5G室分导入模板_南昌20261103_频段细分.csv',
    '基站导入模板.csv',
]


def main():
    with open(LOOKUP, encoding='utf-8') as f:
        lookup = json.load(f)
    bak = os.path.join(TPL, '_旧版-9列')
    os.makedirs(bak, exist_ok=True)

    for name in FILES:
        path = os.path.join(TPL, name)
        if not os.path.exists(path):
            print('跳过（不存在）:', name)
            continue
        with open(path, encoding='utf-8-sig', newline='') as f:
            rows = list(csv.reader(f))
        if not rows:
            continue
        if rows[0] == HEADER:
            print('已统一，跳过:', name)
            continue

        out = [HEADER]
        hit = 0
        for r in rows[1:]:
            if len(r) < 9:
                continue
            sitename, lng, lat, az, band, cgi, op, bw, height = r[:9]
            cgi = cgi.strip()
            info = lookup.get(cgi)
            if info:
                hit += 1
                pci = info.get('pci', '')
                cellname = info.get('cell') or sitename
            else:
                pci = ''
                cellname = sitename
            out.append([sitename, lng, lat, az, band, pci, cgi,
                        op, bw, height, cellname])

        shutil.copy2(path, os.path.join(bak, name))
        with open(path, 'w', encoding='utf-8-sig', newline='') as f:
            csv.writer(f).writerows(out)
        print('%-52s %5d 行  CGI命中 %5d  备份->%s' % (name, len(out) - 1, hit, '_旧版-9列/'))


if __name__ == '__main__':
    main()
