# MobileMap

一个基于 Electron 的合规桌面 GIS 客户端，构建于天地图 / 高德地图之上，面向本地数据工作流设计。软件**不内置任何地图密钥**，密钥由使用者自行申请并保存在本机，不随程序分发。

## 功能特性

- **多底图源**：天地图（电子 / 影像 / 地形）、高德（电子 / 影像），可切换；底图需联网。
- **基站工参导入**：统一模板 CSV 导入，支持宏站 / 室分、4G / 5G，CGI 可自动补全。
- **一键生成基站图层**：从 4G/5G 原始总表（xlsb/xlsx）拆层生成面状扇区，支持按频段分色。
- **弱覆盖栅格**：50m 网格导入与「采样来源」连线分析，可事后补齐采样明细，无需重新导入。
- **矢量绘制与选择**：点 / 线 / 矩形 / 圆 / 面 / 箭头，框选、多边形选择、所见即所得判定。
- **属性与导出**：右侧属性面板查看 / 复制字段，按图层导出带 BOM 的 CSV（Excel 直接打开）。
- **定位与标注**：经纬度定位、地图拾取、可拖动图钉、保存为标注点。
- **项目文件**：`.gmproj` / `.gmlyr` 双击打开，支持另存、撤销 / 重做、快捷键操作。
- **自动升级**：启动检查 + 帮助菜单手动检查，差量包校验 SHA256 后安全解压、备份回滚、重启生效。

## 技术栈

- Electron 33
- 原生 JavaScript（主进程 `main.js` / 渲染进程 `src/` / 预加载 `preload.js`）
- xlsx（表格解析）、extract-zip、semver

## 快速开始

```bash
# 安装依赖
npm install

# 启动开发版
npm start
```

Electron 可执行文件由 npm 依赖提供，无需全局安装。

## 地图密钥配置（必需）

本软件不内置、不分发任何地图 Key。请将 `config.example.json` 复制为 `config.json` 后填写，或在程序内「设置 → 天地图密钥」中录入：

- **天地图 Key（必需）**：到 [天地图开放平台](http://lbs.tianditu.gov.cn/) 注册并实名认证，创建应用时类型选「浏览器端」。
- **高德 Key（可选）**：到 [高德开放平台](https://console.amap.com/dev/key/app) 创建 Web 端 (JS API) Key，并填写配套的安全密钥 securityJsCode。

你填写的密钥只保存在本机用户目录（`%APPDATA%\geomapper-desktop\config.json`），不会写进程序目录，也不会随仓库传播。`config.json` 已在 `.gitignore` 中排除。

## 自动升级配置（可选）

将 `update.json.example` 复制为 `update.json`，把 `versionUrl` 指向你自己的版本清单地址。升级包为 `patch-<版本>.zip`，清单包含 `version` / `url` / `sha256` / `size` 等字段。`update.json` 已在 `.gitignore` 中排除。

## 项目结构

```
.
├── main.js            # Electron 主进程：窗口、菜单、IPC、升级逻辑
├── preload.js         # 渲染进程安全桥接
├── updater.js         # 检查更新、下载、SHA256 校验、安全解压、备份回滚
├── src/               # 渲染进程：界面与业务逻辑
│   ├── app.js
│   ├── index.html
│   ├── styles.css
│   └── core/          # 坐标、格式、运行时等核心模块
├── tools/             # 数据处理与发版辅助脚本
├── config.example.json
├── update.json.example
└── package.json
```

## 许可证

[MIT](LICENSE) © 2026 xycyyq111

本项目为学习交流用途，地图数据的使用请遵守天地图、高德开放平台各自的服务条款。
