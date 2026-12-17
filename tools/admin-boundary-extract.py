#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从地图软件安装目录中的本地行政区划库（abj.bin / abju.bin）导出边界为 GeoJSON。

数据位置：
  abj.bin  : <安装目录>\\data\\bm\\AdminArea\\abj.bin
  abju.bin : <安装目录>\\data\\abju.bin

abj.bin 其实是一个 SQLite 数据库，表 AdminArea(ID, ParentID, Name, AdminLevel, HasChildren, Area)。
Area 为自定义二进制（大端）：
  u32BE  环数量 ringCount
  u8[ringCount] 每环标记，0=面环 1=点（洲/国家中心点）
  每环： u32BE 点数 n，然后 n 组 (f64BE 经度, f64BE 纬度)

注意：行政边界由地图软件在线提供，本地只缓存浏览/加载过的区域。
如果某个区县下面查不到乡镇，先在软件里把该区域按“乡镇”级别加载一次，再运行本脚本。

用法：
  python admin-boundary-extract.py --list
  python admin-boundary-extract.py --children 南昌市
  python admin-boundary-extract.py --subtree 南昌市 --out D:/workbuddy-output/南昌乡镇.geojson
  python admin-boundary-extract.py --subtree 南昌市 --min-level 7 --out ...   # 只要乡镇
"""
import argparse
import json
import os
import shutil
import sqlite3
import struct
import sys
import tempfile

# 地图软件的默认安装位置；目录名沿用软件原名，脚本据此定位数据文件。
DEFAULT_DBS = [
    r"D:\Program Files\Bigemap Pro\data\bm\AdminArea\abj.bin",
    r"C:\Program Files\Bigemap Pro\data\bm\AdminArea\abj.bin",
    r"D:\Program Files (x86)\Bigemap Pro\data\bm\AdminArea\abj.bin",
    r"D:\Program Files (x86)\Bigemap GIS Office\data\abju.bin",
    r"C:\Program Files (x86)\Bigemap GIS Office\data\abju.bin",
]

LEVEL_NAMES = {1: "洲", 2: "国家", 3: "?", 4: "省", 5: "市", 6: "区县", 7: "乡镇", 8: "村"}


def find_db(explicit=None):
    if explicit:
        if not os.path.exists(explicit):
            sys.exit("找不到指定文件：%s" % explicit)
        return explicit
    for p in DEFAULT_DBS:
        if os.path.exists(p):
            return p
    sys.exit("没有找到本地行政区划库，请用 --db 指定 abj.bin 路径")


def open_db(path):
    """地图软件运行时会锁库，且安装目录通常不可写：先复制到临时目录再只读打开。

    临时副本优先落 D 盘（本机 C 盘空间紧张），不可用时才退回系统临时目录。
    """
    base = r"D:\workbuddy-temp\bm"
    try:
        os.makedirs(base, exist_ok=True)
    except OSError:
        base = tempfile.gettempdir()
    tmp = os.path.join(base, "abj_extract_%d.sqlite" % os.getpid())
    shutil.copyfile(path, tmp)
    con = sqlite3.connect(tmp)
    con.row_factory = sqlite3.Row
    return con, tmp


def parse_area(blob):
    """解析 Area 二进制 → [(flag, [(lng,lat), ...]), ...]；解析失败返回 None。"""
    if not blob or len(blob) < 8:
        return None
    try:
        ring_count = struct.unpack(">I", blob[:4])[0]
        if ring_count <= 0 or ring_count > 20000 or 4 + ring_count > len(blob):
            return None
        flags = list(blob[4:4 + ring_count])
        pos = 4 + ring_count
        rings = []
        for k in range(ring_count):
            if pos + 4 > len(blob):
                return None
            n = struct.unpack(">I", blob[pos:pos + 4])[0]
            pos += 4
            if n < 1 or pos + n * 16 > len(blob):
                return None
            pts = []
            for _ in range(n):
                lng, lat = struct.unpack(">dd", blob[pos:pos + 16])
                pos += 16
                if not (-180.0 <= lng <= 180.0 and -90.0 <= lat <= 90.0):
                    return None
                pts.append((round(lng, 7), round(lat, 7)))
            rings.append((flags[k], pts))
        if pos != len(blob):
            return None
        return rings
    except Exception:
        return None


def ring_area(ring):
    s = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        s += x1 * y2 - x2 * y1
    return s / 2.0


def point_in_ring(pt, ring):
    x, y = pt
    inside = False
    n = len(ring)
    for i in range(n - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        if (y1 > y) != (y2 > y):
            xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1 + 1e-18)
            if xi > x:
                inside = not inside
    return inside


def rings_to_geometry(rings):
    """把 ring 列表拼成 Polygon / MultiPolygon：大环当外环，落在其中的小环当洞。"""
    poly_rings = [r for f, r in rings if f == 0 and len(r) >= 4]
    if not poly_rings:
        pts = [r[0] for f, r in rings if f == 1 and r]
        if not pts:
            return None
        return {"type": "Point", "coordinates": list(pts[0])}
    poly_rings.sort(key=lambda r: abs(ring_area(r)), reverse=True)
    outers, holes = [], []
    for r in poly_rings:
        placed = False
        for o in outers:
            if point_in_ring(r[0], o):
                holes.append((r, o))
                placed = True
                break
        if not placed:
            outers.append(r)
    polys = []
    for o in outers:
        rings = [o] + [h for h, owner in holes if owner is o]
        polys.append(rings)
    coords = [[[[x, y] for x, y in ring] for ring in p] for p in polys]
    if len(coords) == 1:
        return {"type": "Polygon", "coordinates": coords[0]}
    return {"type": "MultiPolygon", "coordinates": coords}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", help="abj.bin / abju.bin 路径（默认自动探测）")
    ap.add_argument("--list", action="store_true", help="列出所有已缓存的行政区（含是否有边界）")
    ap.add_argument("--grep", help="按名称过滤列表")
    ap.add_argument("--children", help="列出某个行政区的下级")
    ap.add_argument("--subtree", help="导出某个行政区及其全部下级")
    ap.add_argument("--min-level", type=int, default=0, help="只导出该级别及以下（如 7=乡镇）")
    ap.add_argument("--with-boundary-only", action="store_true", default=True,
                    help="只导出有边界的记录（默认开启）")
    ap.add_argument("--out", help="输出 GeoJSON 路径")
    args = ap.parse_args()

    db_path = find_db(args.db)
    con, tmp = open_db(db_path)
    cur = con.cursor()
    print("库文件：%s（副本 %s）" % (db_path, tmp))

    def rows(sql, p=()):
        return cur.execute(sql, p).fetchall()

    if args.list:
        rs = rows("select ID,ParentID,Name,AdminLevel,length(Area) from AdminArea order by AdminLevel, ID")
        for r in rs:
            if args.grep and args.grep not in r["Name"]:
                continue
            print("%-16s lvl%-2s %-12s %s" % (r["ID"], r["AdminLevel"], r["Name"],
                                               ("边界 %d 字节" % r[4]) if r[4] else "无边界"))
        print("共 %d 条" % len(rs))
        return

    def find_by_name(name):
        rs = rows("select * from AdminArea where Name = ?", (name,))
        if not rs:
            rs = rows("select * from AdminArea where Name like ?", ("%" + name + "%",))
        return rs

    if args.children:
        target = find_by_name(args.children)
        if not target:
            sys.exit("找不到：%s" % args.children)
        t = target[0]
        print("「%s」(ID %s, level %s) 的下级：" % (t["Name"], t["ID"], t["AdminLevel"]))
        kids = rows("select ID,Name,AdminLevel,length(Area) len from AdminArea where ParentID = ? order by ID", (t["ID"],))
        if not kids:
            print("  （无）—— 本地尚未缓存下级；先在软件里把该区域按需要的级别加载一次")
        for k in kids:
            print("  %-16s lvl%-2s %-14s %s" % (k["ID"], k["AdminLevel"], k["Name"],
                                                ("边界 %d 字节" % k[3]) if k[3] else "无边界"))
        return

    if args.subtree:
        target = find_by_name(args.subtree)
        if not target:
            sys.exit("找不到：%s" % args.subtree)
        root = target[0]
        allrows = rows("select ID,ParentID,Name,AdminLevel,Area from AdminArea")
        by_parent = {}
        info = {}
        for r in allrows:
            info[r["ID"]] = r
            by_parent.setdefault(r["ParentID"], []).append(r["ID"])
        stack, order = [root["ID"]], []
        while stack:
            nid = stack.pop()
            order.append(nid)
            stack.extend(by_parent.get(nid, []))
        feats, skipped = [], 0
        for nid in order:
            r = info[nid]
            if args.min_level and (r["AdminLevel"] or 0) < args.min_level:
                continue
            if not r["Area"]:
                skipped += 1
                continue
            rings = parse_area(r["Area"])
            if not rings:
                skipped += 1
                continue
            geom = rings_to_geometry(rings)
            if not geom:
                skipped += 1
                continue
            parent = info.get(r["ParentID"])
            feats.append({
                "type": "Feature",
                "properties": {
                    "name": r["Name"], "gb": r["ID"], "level": r["AdminLevel"],
                    "levelName": LEVEL_NAMES.get(r["AdminLevel"], ""),
                    "parent": parent["Name"] if parent else "",
                },
                "geometry": geom,
            })
        if not feats:
            sys.exit("「%s」及其下级都没有边界数据（%d 条无边界）。\n"
                     "请先在软件里把该区域的边界加载一次（行政区划 → 选择区域 → 边界类型 → 加载）。"
                     % (root["Name"], skipped))
        out = args.out or os.path.splitext(os.path.basename(db_path))[0] + "_" + args.subtree + ".geojson"
        fc = {"type": "FeatureCollection", "name": args.subtree, "features": feats}
        with open(out, "w", encoding="utf-8") as f:
            json.dump(fc, f, ensure_ascii=False)
        levels = {}
        for ft in feats:
            k = ft["properties"]["levelName"] or ft["properties"]["level"]
            levels[k] = levels.get(k, 0) + 1
        print("已导出 %d 个要素 → %s" % (len(feats), out))
        print("按级别：%s；跳过无边界 %d 条" % (levels, skipped))
        return

    ap.print_help()


if __name__ == "__main__":
    main()
