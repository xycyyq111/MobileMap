# -*- coding: utf-8 -*-
"""统一模板：用「小区名称」填充「基站名称」，删除最后一列「小区名称」。

最终 10 列表头：
  基站名称,经度,纬度,方位角,频段,PCI,CGI,运营商,波束宽度(°),挂高/海拔
原 11 列文件先备份到各自目录的 _旧版-11列/。
"""
import csv
import os
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TPL = os.path.join(ROOT, 'templates')
G4 = r'D:\workbuddy-output\4g-import'
HEADER11 = ['基站名称', '经度', '纬度', '方位角', '频段', 'PCI', 'CGI',
            '运营商', '波束宽度(°)', '挂高/海拔', '小区名称']
HEADER10 = HEADER11[:10]
FILES = [os.path.join(TPL, n) for n in [
    '5G宏站基站导入模板_南昌20261103.csv',
    '5G宏站基站导入模板_南昌20261103_按小区名称.csv',
    '5G宏站基站导入模板_南昌20261103_按小区名称_频段细分.csv',
    '5G室分导入模板_南昌20261103_频段细分.csv',
    '基站导入模板.csv',
    '统一基站导入模板_表头.csv',
]] + [os.path.join(G4, n) for n in [
    '4G宏站基站导入模板_南昌20261110.csv',
    '4G室分导入模板_南昌20261110.csv',
]]


def main():
    for path in FILES:
        if not os.path.exists(path):
            print('跳过（不存在）:', path)
            continue
        with open(path, encoding='utf-8-sig', newline='') as f:
            rows = list(csv.reader(f))
        if not rows:
            continue
        if rows[0] == HEADER10:
            print('已处理，跳过:', os.path.basename(path))
            continue
        if rows[0] != HEADER11:
            print('表头不符，跳过:', os.path.basename(path), rows[0][:4])
            continue

        out = [HEADER10]
        changed = 0
        for r in rows[1:]:
            if len(r) < 11:
                continue
            cellname = r[10].strip()
            sitename = cellname or r[0].strip()   # 小区名优先；空则沿用原基站名
            if sitename != r[0].strip():
                changed += 1
            r[0] = sitename
            out.append(r[:10])

        bakdir = os.path.join(os.path.dirname(path), '_旧版-11列')
        os.makedirs(bakdir, exist_ok=True)
        shutil.copy2(path, os.path.join(bakdir, os.path.basename(path)))
        with open(path, 'w', encoding='utf-8-sig', newline='') as f:
            csv.writer(f).writerows(out)
        print('%-48s %6d 行  改名 %6d  备份->_旧版-11列/' % (
            os.path.basename(path), len(out) - 1, changed))


if __name__ == '__main__':
    main()
