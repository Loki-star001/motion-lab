# Motion Lab

源码驱动的 AI 动效精修工作台（Source-driven AI Motion Workbench）。  
一套代码同时提供 **Windows 桌面便携版（Electron 零端口 IPC）** 与 **网页版（Web / HTML 本地服务）**，两边功能完全一致：AI 负责生成 HTML / CSS / GSAP 动效，人工在可视化工作台里点选拖拽、调参微调、时间轴精修并一键导出 MP4。

---

## 一、怎么用？（二选一，30 秒开跑）

### 方式 A：免环境桌面便携版（Windows 最省事，推荐）

1. 打开本仓库右侧 **[Releases](../../releases)**，下载最新 `Motion-Lab-*-win-x64-portable.zip`。
2. **解压整个压缩包**到任意目录（不要直接在压缩包里双击运行）。
3. 双击 `Motion Lab.exe` 即可使用（完整离线版已内置 FFmpeg 与无头浏览器，无需安装 Node.js）。

### 方式 B：从源码一键启动网页版 / 桌面版（全平台）

前提：本机已安装 **Node.js 20+**（推荐 22 / 24）。

- **Windows 网页版（推荐）**：下载源码后，直接双击根目录的 **`start-web.bat`**，自动安装依赖、构建前端并弹出浏览器（默认 `http://127.0.0.1:4179`，端口冲突自动顺延）。
- **Windows 桌面版**：双击根目录的 **`start-desktop.bat`**，自动启动 Electron 桌面窗口。
- **macOS / Linux 网页版**：终端执行 `./start-web.sh`（或 `npm install && npm run web`）。
- **命令行方式**：
  ```bash
  npm install
  npm run web          # 启动网页版（自动构建并打开浏览器）
  # 或启动桌面版：
  npm run build && npm run electron:dev
  ```

> 网页版导出 MP4 或读取 MP4 时长依赖本机可用的 `ffmpeg`、`ffprobe` 与 Chrome / Edge（或 HyperFrames 浏览器缓存）。

---

## 二、30 秒上手流程

软件首页与编辑器右上角均内置 **`?`（使用方式与快捷键）** 入口，随时按键盘 `?` 键即可呼出。

1. **导入或新建工程**
   - 点击首页 **「新建项目」** 直接体验内置动效；
   - 或直接把 **本地工程目录 / 独立 `.html` 文件 / `.mp4` 视频** 拖入窗口；
   - 或点击 **「粘贴代码」**（`Ctrl+Shift+V`），免配置贴入任意 HTML / CSS / GSAP 动效，自动识别可编辑图层。
2. **画布与时间轴精修**
   - 画布内直接点选、拖拽定位（自动居中吸附），右侧面板细调字号、文案高亮（`【词】`）、配色、动效预设与入出场时间；
   - 时间轴顶部刻度条独立拖拽播放头，片段左右边缘裁切时长，`Ctrl / Alt + 滚轮` 缩放刻度，直接滚轮横向滚动，播放头越界自动翻页跟随；
   - 音轨按 **旁白 / 音效 / 配乐** 自动分道，后台 Web Audio 预解码内存缓存，多轨混播流畅不卡顿。
3. **协同外部 AI Agent 局部改源码**
   - 选中需要改造的组件，按 **`Ctrl+Shift+C`** 复制协同上下文（同时自动写入工程下的 `.motion-lab/selection.json` 与 `.motion-lab/index.json`）；
   - 把下方提示词发给 Codex / Claude / Cursor / Antigravity，改完源码后工作台自动热刷新，且带字段级合并与冲突保护（`409` 拦截），互不覆盖：
     ```text
     请读取当前工程的 .motion-lab/selection.json 与 .motion-lab/index.json，按 MOTION_LAB_PROTOCOL.md 规范仅修改当前选中组件源码（不要修改 motion-lab-runtime.js，不要给动画元素添加 CSS transition），完成后执行 hyperframes lint 校验。
     ```
4. **体检与导出 MP4**
   - 菜单 **工程 → 规范体检** 校验 HyperFrames 合规性；
   - 点击右上角 **「导出」**（`Ctrl+E`）逐帧渲染带音轨的 MP4 成片。

---

## 三、常用快捷键速查

| 快捷键 / 交互 | 作用 |
|---|---|
| `Space` | 播放 / 暂停 |
| `←` / `→` | 逐帧后退 / 前进 |
| `Ctrl` 或 `Alt` + 滚轮 | 缩放时间轴刻度 |
| 滚轮 | 横向滚动时间轴 |
| `H` | 隐藏 / 显示画布选框 |
| `Ctrl + Z` / `Ctrl + Shift + Z` | 撤销 / 重做（含外部改动冲突保护） |
| `Ctrl + Shift + C` | 复制当前选中组件的 Agent 协同指令 |
| `Ctrl + E` | 导出 MP4 成片 |
| `Ctrl + O` / `Ctrl + N` | 打开本地工程 / 新建项目 |
| `Ctrl + Shift + V` | 粘贴 HTML / GSAP 代码 |
| `Ctrl + R` | 强刷舞台画布与音频缓存 |
| `?` | 打开内置「使用方式与快捷键」 |
| 双击面板分割线 | 复位左右栏或时间轴高度 |
| 悬浮左上角图标 | 变为小房子，一键返回项目首页 |

---

## 四、给维护者：如何打包 EXE 与发布到 GitHub Releases

> 为什么 `.exe` 不直接放进 Git 源码提交？  
> GitHub 强制限制单文件上限 **100 MB**，而 Electron 桌面主程序与离线依赖超过该限制。标准做法是**源码仓库保持轻量（< 1 MB），便携包挂在 GitHub Releases（单文件支持 2 GB）**。

### 方式 1：本地手动打包并上传 Releases（支持内置完全离线组件）
```bash
npm run build:exe
```
产物生成在 `dist-exe/win-unpacked/`，压缩为 `.zip` 后在 GitHub 仓库右侧 **Releases → Draft a new release** 直接拖入上传即可。  
> 若需打成**完全离线无需本机环境的便携版**，打包前先将 `ffmpeg.exe` / `ffprobe.exe` 放入 `build-resources/bin/`、将 `chrome-headless-shell` 放入 `build-resources/chrome-headless-shell/`（可选中文字体放 `public/fonts/NotoSansSC-VF.ttf`）。未放置时打包脚本会自动跳过，运行时回退使用本机环境。

### 方式 2：推标签自动触发 GitHub Actions 编译发版
仓库已内置 [`.github/workflows/release-win.yml`](./.github/workflows/release-win.yml)：
```bash
git tag v0.1.0
git push origin v0.1.0
```
GitHub Actions 会自动在 Windows 环境编译并把 `Motion-Lab-v0.1.0-win-x64-portable.zip` 发布到 Releases（也可在 Actions 页面手动点 **Run workflow** 触发）。

---

## 五、目录结构

```text
├── src/                        # React + TypeScript 前端工作台（桌面版 & 网页版共用）
│   ├── audioEngine.ts          # Web Audio 预解码多轨音频引擎
│   └── components/             # 项目首页、画布、时间轴、属性面板、状态栏、使用方式弹窗
├── server/                     # 引擎核心、本地工程解析、Web/HTML Express + WS 服务
├── electron/                   # Electron 零端口 IPC 主进程与安全预加载桥
├── scripts/build-exe.mjs       # 兼容离线/在线环境的便携版 EXE 打包脚本
├── templates/                  # 内置示例工程与通用运行时 motion-lab-runtime.js
├── .github/workflows/          # GitHub Actions 自动构建并发布 Windows Releases
├── MOTION_LAB_PROTOCOL.md      # AI Agent 零胶水接入协议（L0 / L1 / mlExtend）
├── start-web.bat               # Windows 网页版一键启动脚本
├── start-desktop.bat           # Windows 桌面版一键启动脚本
└── start-web.sh                # macOS / Linux 网页版一键启动脚本
```

## License

MIT
