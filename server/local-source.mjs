import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export function getProjectPaths(directory, entry = path.join(directory, "index.html"), standalone = false) {
  const metaRoot = path.join(directory, ".motion-lab");
  const entryKey = createHash("sha256").update(path.basename(entry)).digest("hex").slice(0, 12);
  const meta = standalone ? path.join(metaRoot, entryKey) : metaRoot;
  return {
    directory,
    entry,
    meta,
    params: path.join(standalone ? meta : directory, "params.json"),
    assets: path.join(directory, "assets"),
    runtime: path.join(directory, "motion-lab-runtime.js"),
    backups: path.join(meta, "backups"),
    defaults: path.join(meta, "defaults.json"),
    index: path.join(meta, "index.json"),
    selection: path.join(meta, "selection.json"),
    annotations: path.join(meta, "annotations.json"),
  };
}

export function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export function getLocalSource(input, options = {}) {
  const requested = typeof input === "string" ? input.trim().replace(/^"(.+)"$/, "$1") : "";
  if (process.platform === "win32" ? !/^[a-z]:[\\/]/i.test(requested) : !path.isAbsolute(requested)) {
    throw new Error("请填写本机文件或工程目录的完整路径");
  }
  if (!fs.existsSync(requested)) throw new Error("找不到这个本地路径");
  const resolved = fs.realpathSync.native(requested);
  let candidate = resolved;
  if (fs.statSync(resolved).isDirectory()) {
    const idx = path.join(resolved, "index.html");
    if (fs.existsSync(idx) && fs.statSync(idx).isFile()) {
      candidate = idx;
    } else {
      const htmlFiles = fs
        .readdirSync(resolved, { withFileTypes: true })
        .filter((d) => d.isFile() && /\.(?:html|htm)$/i.test(d.name))
        .map((d) => path.join(resolved, d.name));
      if (htmlFiles.length === 1) {
        candidate = htmlFiles[0];
      } else {
        throw new Error(
          htmlFiles.length > 1
            ? "该目录含多个 HTML 文件且无 index.html，请直接选择目标 HTML 文件"
            : "该目录里没有 index.html"
        );
      }
    }
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    throw new Error("该目录里没有 index.html");
  }

  const entry = fs.realpathSync.native(candidate);
  const ext = path.extname(entry).toLowerCase();
  if (ext === ".mp4") {
    const dir = path.dirname(entry);
    return {
      kind: "video",
      entry,
      paths: {
        directory: dir,
        entry,
        meta: null,
        params: null,
        assets: dir,
        runtime: null,
        backups: null,
        defaults: null,
        index: null,
        selection: null,
        annotations: null,
      },
      params: readVideoParams(entry, options.ffprobeBin),
    };
  }
  if (![".html", ".htm"].includes(ext)) throw new Error("请选择 HTML、含 index.html 的工程目录或 MP4");

  const directory = path.dirname(entry);
  const managed = path.basename(entry).toLowerCase() === "index.html" &&
    fs.existsSync(path.join(directory, "params.json"));
  const paths = getProjectPaths(directory, entry, !managed);
  const html = fs.readFileSync(entry, "utf8");
  if (!html.trim()) throw new Error("这个 HTML 文件是空的");
  if (!managed && /data-ml-managed\s*=\s*["']true["']/i.test(html)) {
    throw new Error("该 Motion Lab 工程缺少同目录下的 params.json");
  }

  const params = fs.existsSync(paths.params)
    ? JSON.parse(fs.readFileSync(paths.params, "utf8"))
    : {
        version: 1,
        project: { name: path.basename(entry), compositionId: "main", width: 1920, height: 1080, fps: 30, duration: 6 },
        background: null,
        scenes: [{ id: "scene-main", label: "主画面", start: 0, duration: 6 }],
        components: [],
        audio: [],
      };
  validateProject(params);
  return { kind: "html", entry, paths, params };
}

function readVideoParams(entry, ffprobeBin = "ffprobe") {
  let data;
  try {
    const result = execFileSync(ffprobeBin || "ffprobe", [
      "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height,avg_frame_rate",
      "-of", "json", entry,
    ], { encoding: "utf8", timeout: 5000, windowsHide: true });
    data = JSON.parse(result);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("系统需要 FFmpeg 的 ffprobe 才能读取 MP4 时长");
    throw new Error("无法读取这个 MP4 文件");
  }
  const video = data.streams?.find((stream) => stream.codec_type === "video");
  const duration = Number(data.format?.duration);
  if (!video || !Number.isFinite(duration) || duration <= 0) throw new Error("这个 MP4 没有可播放的视频流");
  const [fpsNumerator, fpsDenominator] = (video.avg_frame_rate || "0/1").split("/").map(Number);
  const fps = fpsDenominator > 0 && fpsNumerator > 0 ? fpsNumerator / fpsDenominator : 30;
  const sceneId = "local-film";
  const src = "./local-media.mp4";
  return {
    version: 1,
    project: { name: path.basename(entry), compositionId: "main", width: video.width, height: video.height, fps, duration, mediaPlayback: true },
    background: null,
    scenes: [{ id: sceneId, label: "成片", start: 0, duration }],
    components: [{ id: "film", sceneId, label: "视频", kind: "video", file: entry, line: 1, start: 0, duration, locked: true, timingLocked: true, params: { src } }],
    audio: data.streams.some((stream) => stream.codec_type === "audio")
      ? [{ id: "mix", sceneId, label: "原声", kind: "audio", start: 0, baseDuration: duration, duration, locked: true, timingLocked: true, params: { src, volume: 1, speed: 1 } }]
      : [],
  };
}

export function validateProject(params) {
  const project = params?.project;
  if (typeof project?.name !== "string" || !project.name.trim() ||
      !Number.isFinite(project.duration) || project.duration <= 0) {
    throw new Error("请检查 params.json 的工程名称和时长");
  }
  for (const key of ["scenes", "components", "audio", "background"]) {
    if (key === "background" && params.background == null) continue;
    const items = key === "background" ? [params.background] : params[key];
    if (!Array.isArray(items)) throw new Error("params.json 缺少列表 " + key);
    const ids = new Set();
    for (const [index, item] of items.entries()) {
      const label = key + "[" + index + "]";
      if (typeof item?.id !== "string" || !item.id.trim() || ids.has(item.id)) {
        throw new Error("params.json 的 " + label + " 缺少有效或唯一的 ID");
      }
      ids.add(item.id);
      if (key !== "background" && (!Number.isFinite(item.start) || !Number.isFinite(item.duration))) {
        throw new Error("请检查 params.json 中 " + label + " 的入点和时长");
      }
      if (key !== "scenes" && (!item.params || typeof item.params !== "object" || Array.isArray(item.params))) {
        throw new Error("请检查 params.json 中 " + label + " 的参数");
      }
      if (item.schema != null && (!Array.isArray(item.schema) || item.schema.some(field => !field?.key))) {
        throw new Error("请检查 params.json 中 " + label + " 的属性定义");
      }
    }
  }
}
