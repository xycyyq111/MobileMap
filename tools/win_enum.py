#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""枚举指定进程的窗口与子控件文本，用于排查弹窗上有哪些按钮（开发调试用）。"""
import ctypes
import ctypes.wintypes as wt
import subprocess

user32 = ctypes.WinDLL("user32", use_last_error=True)

EnumWindowsProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
EnumChildProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)


def proc_pids(names=("BigemapPro.exe",)):
    out = subprocess.run(["tasklist", "/FO", "CSV", "/NH"], capture_output=True, text=True,
                         encoding="gbk", errors="ignore").stdout
    pids = {}
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) >= 2 and parts[0].lower() in [n.lower() for n in names]:
            try:
                pids[int(parts[1])] = parts[0]
            except ValueError:
                pass
    return pids


def win_text(hwnd):
    n = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(n + 2)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    return buf.value


def win_class(hwnd):
    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, buf, 256)
    return buf.value


def rect(hwnd):
    r = wt.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return (r.left, r.top, r.right, r.bottom)


def main():
    pids = proc_pids()
    if not pids:
        print("目标进程未运行")
        return
    print("pids:", list(pids.keys()))
    target = set(pids)
    tops = []

    def cb(hwnd, lparam):
        pid = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in target and user32.IsWindowVisible(hwnd):
            tops.append(hwnd)
        return True

    user32.EnumWindows(EnumWindowsProc(cb), 0)
    print("visible top windows:", len(tops))
    for hwnd in tops:
        print("\n[TOP] hwnd=%d class=%s rect=%s" % (hwnd, win_class(hwnd), rect(hwnd)))
        print("      title=%r" % win_text(hwnd))
        kids = []

        def ccb(h2, l2):
            kids.append(h2)
            return True

        user32.EnumChildWindows(hwnd, EnumChildProc(ccb), 0)
        for h2 in kids:
            t2 = win_text(h2)
            c2 = win_class(h2)
            if t2:
                print("   [CH] %-26s vis=%-5s rect=%s text=%r"
                      % (c2, bool(user32.IsWindowVisible(h2)), rect(h2), t2))


if __name__ == "__main__":
    main()
