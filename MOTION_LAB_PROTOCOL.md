# Motion Lab Agent Protocol（零胶水接入规范）

> 给外部 Coding Agent（Codex / Claude / Antigravity）与人工协同使用的极简规范。
> 原则：**Python/FFmpeg 负责上游素材（配音、音效、录屏裁切），HTML + CSS + GSAP（HyperFrames）负责动效排版、预览精修与成片导出。**

---

## 一、两种接入方式

### L0 · 零改造直接贴入（最快）
把任意独立 HTML / CSS / GSAP 代码通过顶栏 `</>` 粘贴，或直接写入 `project/index.html`：
- Motion Lab 预览服务自动注入通用内核，无需手写 `params.json` 或绑定脚本；
- 若代码自带 `window.__timelines.main`（或任意 `gsap` 动画），内核会**原样保留作者的自定义动效**并接管时间轴拖拽；
- 内核自动识别页面可见元素（标题、段落、图片、视频、SVG），自动生成图层树、画布点选/拖拽偏移（`dx / dy`）、缩放、透明度、字号、颜色与文案面板。

### L1 · 声明式完整精修（推荐新工程默认规范）
写 `project/index.html` 与 `project/params.json` 时，**禁止修改 `project/motion-lab-runtime.js`**，只通过 HTML 声明式属性绑定参数：

| 属性 | 用法示例 | 作用 |
|---|---|---|
| `data-ml-managed="true"` | `<main data-composition-id="main" data-ml-managed="true" ...>` | 启用托管时间轴（由 `params.json` 驱动分镜切换与入出场动效） |
| `data-ml-id="hero-title"` | 挂在每个语义组件根节点 | 对应 `params.json` 里 `components[].id` 与 `.motion-lab/selection.json` |
| `data-ml-text="line1"` | `<div data-ml-text="line1">` | 绑定文案字段，自动支持任意位置 `【高亮词】` 语法 |
| `data-ml-style="..."` | `data-ml-style="fontSize:fontSize\|px; color:inkColor"` | 映射任意参数到行内样式，支持倍率（`fontSize*0.8\|px`）和模板（`rgba(17,17,16,{dim})`） |
| `data-ml-var="..."` | `data-ml-var="--bg-base:bgBase; --glow-opacity:glowOpacity"` | 映射任意参数到 CSS 变量 |
| `data-ml-attr="src:src"` | `<img data-ml-attr="src:src">` | 映射素材路径（配合 `schema` 的 `upload` 类型可上传替换） |
| `data-ml-show="..."` | `data-ml-show="mode=image"` / `mode!=image` | 条件显隐 |
| `data-ml-stagger` | 挂在需要逐行错峰入场的子节点 | 响应 `params.lineStagger` |
| `data-ml-typing="question"` | 配合 `data-ml-caret`、`data-ml-submit` | 确定性逐字打字机与按钮轻按动效 |

---

## 二、自定义动效扩展（`window.mlExtend`）

在托管模式（`data-ml-managed="true"`）下，每次调滑块都会重建 GSAP 时间轴。若要叠加自定义动效（如 SVG 路径描边、3D 翻转、粒子爆发），**不要直接往 `window.__timelines.main` 上硬插**，而是注册 `window.mlExtend` 钩子，使其与面板预设动效无冲突共存：

```html
<script>
  window.mlExtend = (tl, params, { findByMlId }) => {
    const logo = findByMlId("platform-logos");
    if (logo) tl.fromTo(logo, { rotationX: -18 }, { rotationX: 0, duration: 0.6 }, 3.46);
  };
</script>
```

---

## 三、外部 Agent 局部修改流程

1. 读取 `project/.motion-lab/selection.json`（当前用户选中的组件 ID、源码行号、当前播放时间与参数）和 `project/.motion-lab/index.json`。
2. **结构性改动**（增删 Logo、拆分独立图层、新增自定义 GSAP 特效、调整 HTML 布局）：直接修改 `project/index.html`，必要时在 `project/params.json` 中同步增删 `schema` 字段；Motion Lab 自动热更新。
3. **验证合规**：修改后执行 `npx hyperframes lint project --json`，确保 `errorCount: 0`。
   - 禁止在动画元素上写 CSS `transition`；
   - 禁止在脚本中使用 `Date.now()` / `Math.random()` 或手动赋值 `video.currentTime`（视频时间由 `data-start` / `data-duration` 声明）。

---

## 四、上游素材分工（Python / FFmpeg 取精华）

- **配音 / 音效**：用 Python（Qwen3-TTS / Foley 脚本 / FFmpeg）输出 `.wav` 放入 `project/assets/`，在 `index.html` 中用 `<audio data-ml-audio="..." data-start="..." data-duration="..." data-volume="..." src="./assets/...">` 声明。
- **重度录屏预处理**：2K/4K 原始录屏的裁切、局部打码、双视频羽化融合先用 FFmpeg 压成轻量 `.mp4`（`-g 10 -movflags +faststart`）放入 `project/assets/`，再交给 HTML/GSAP 做排版、动效、字幕与最终导出。
