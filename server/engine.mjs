import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getLocalSource, getProjectPaths, isWithin, validateProject } from "./local-source.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

/**
 * Preview-only media sync helper served virtually on ml-stage:// (never written to project/ on disk
 * and never copied into render-snap, so `hyperframes lint` stays 100% clean).
 */
export const PREVIEW_MEDIA_HELPER_JS = `(function () {
  var lastTime = 0;
  function syncVideos(time) {
    var videos = document.querySelectorAll("video[data-start]");
    for (var i = 0; i < videos.length; i += 1) {
      var vid = videos[i];
      if (vid.readyState < 1) continue;
      var start = Number(vid.getAttribute("data-start") || 0);
      var mediaStart = Math.max(0, Number(vid.getAttribute("data-media-start") || 0));
      var durAttr = Number(vid.getAttribute("data-duration") || vid.duration || 0);
      var maxT = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : durAttr + mediaStart;
      var localOffset = Math.max(0, time - start);
      var target = Math.max(0, Math.min(Math.max(0, maxT - 0.02), mediaStart + localOffset));
      if (Math.abs(vid.currentTime - target) > 0.03) {
        try {
          vid.currentTime = target;
        } catch (err) {
          // ignore seek before decode ready
        }
      }
    }
  }
  window.addEventListener("message", function (ev) {
    var msg = ev.data;
    if (msg && msg.type === "ml:seek" && typeof msg.time === "number") {
      lastTime = msg.time;
      syncVideos(msg.time);
    } else if (msg && msg.type === "ml:apply-params") {
      queueMicrotask(function () { syncVideos(lastTime); });
    }
  });
  document.addEventListener("loadedmetadata", function (ev) {
    if (ev.target && ev.target.tagName === "VIDEO") {
      syncVideos(lastTime);
    }
  }, true);
})();
`;

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
};

export function getMimeType(filePath) {
  return MIME_MAP[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    // ignore already exited
  }
}

function findBundledOrSystemBinary(binDir, name) {
  const exeName = process.platform === "win32" ? `${name}.exe` : name;
  if (binDir) {
    const local = path.join(binDir, exeName);
    if (fs.existsSync(local)) return local;
  }
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const out = execFileSync(cmd, [name], { encoding: "utf8", timeout: 2000, windowsHide: true });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  } catch {
    // not in PATH
  }
  return null;
}

function getUserAppDataRoot() {
  if (process.platform === "win32") {
    return process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support");
  }
  return process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
}

function detectBrowserBinary(resourcesDir, appRoot) {
  const candidates = [];
  if (process.env.HYPERFRAMES_BROWSER_PATH) candidates.push(process.env.HYPERFRAMES_BROWSER_PATH);
  const exeName = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  if (resourcesDir) {
    candidates.push(
      path.join(resourcesDir, "chrome-headless-shell", exeName),
      path.join(resourcesDir, "bin", "chrome-headless-shell", exeName)
    );
  }
  if (appRoot) {
    candidates.push(
      path.join(appRoot, "build-resources", "chrome-headless-shell", exeName)
    );
  }
  const cacheRoot = path.join(os.homedir(), ".cache", "hyperframes", "chrome", "chrome-headless-shell");
  if (fs.existsSync(cacheRoot)) {
    try {
      for (const ver of fs.readdirSync(cacheRoot)) {
        const verDir = path.join(cacheRoot, ver);
        for (const sub of ["chrome-headless-shell-win64", "chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64", "chrome-headless-shell-linux64"]) {
          const p = path.join(verDir, sub, exeName);
          if (fs.existsSync(p)) candidates.push(p);
        }
      }
    } catch {
      // ignore
    }
  }
  if (process.platform === "win32") {
    candidates.push(
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser"
    );
  }
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function defaultDataDir(packaged) {
  if (process.env.MOTION_LAB_DATA_DIR) return process.env.MOTION_LAB_DATA_DIR;
  if (packaged) {
    return path.join(getUserAppDataRoot(), "MotionLab");
  }
  return path.join(REPO_ROOT, ".motion-lab-data");
}

function agentPointerPath(dataDirOverride) {
  if (process.env.MOTION_LAB_DATA_DIR && dataDirOverride) {
    return path.join(dataDirOverride, "active-project.json");
  }
  return path.join(getUserAppDataRoot(), "MotionLab", "active-project.json");
}

const VIDEO_ALLOWED_ACTIONS = new Set([
  "state",
  "env",
  "settings:get",
  "settings:patch",
  "projects:list",
  "projects:rename",
  "projects:remove",
  "local-source",
  "refresh",
  "selection",
  "render:start",
  "render:cancel",
  "import-html",
  "new-project",
  "lint",
]);

const MUTATING_ACTIONS = new Set([
  "settings:patch",
  "projects:rename",
  "projects:remove",
  "local-source",
  "sync-discovered",
  "import-html",
  "new-project",
  "params:patch",
  "params:put",
  "reset-item",
  "upload",
  "undo",
  "redo",
  "selection",
  "lint",
  "render:start",
  "render:cancel",
]);

export function createMotionLabEngine(options = {}) {
  const packaged = Boolean(options.packaged || process.env.MOTION_LAB_PACKAGED === "1");
  const transport = options.transport || "ipc";
  let listeningPort = options.port ?? null;
  const appRoot = options.appRoot || REPO_ROOT;
  const resourcesDir = options.resourcesDir || (packaged ? process.resourcesPath : appRoot);
  const dataDir = options.dataDir || defaultDataDir(packaged);
  const binDir =
    options.binDir ||
    [
      path.join(resourcesDir, "bin"),
      path.join(appRoot, "build-resources", "bin"),
    ].find((p) => fs.existsSync(p)) ||
    null;
  const distDir = options.distDir || path.join(appRoot, "dist");
  const rendersDir =
    options.rendersDir ||
    (packaged ? path.join(os.homedir(), "Documents", "MotionLab") : path.join(appRoot, "renders"));

  const runtimeTemplatePath =
    options.runtimePath ||
    [
      path.join(resourcesDir, "templates", "motion-lab-runtime.js"),
      path.join(appRoot, "project", "motion-lab-runtime.js"),
    ].find((p) => fs.existsSync(p)) ||
    path.join(appRoot, "project", "motion-lab-runtime.js");

  const sharedFontPath = [
    path.join(resourcesDir, "fonts", "NotoSansSC-VF.ttf"),
    path.join(appRoot, "public", "fonts", "NotoSansSC-VF.ttf"),
    path.join(appRoot, "project", "vendor", "NotoSansSC-VF.ttf"),
    path.join(distDir, "fonts", "NotoSansSC-VF.ttf"),
  ].find((p) => fs.existsSync(p)) || null;

  const sharedGsapPath = [
    path.join(resourcesDir, "vendor", "gsap.min.js"),
    path.join(appRoot, "project", "vendor", "gsap.min.js"),
    path.join(appRoot, "node_modules", "gsap", "dist", "gsap.min.js"),
  ].find((p) => fs.existsSync(p)) || null;

  const hfMjsPath = [
    path.join(resourcesDir, "app.asar.unpacked", "node_modules", "hyperframes", "bin", "hyperframes.mjs"),
    path.join(appRoot, "node_modules", "hyperframes", "bin", "hyperframes.mjs"),
  ].find((p) => fs.existsSync(p)) || path.join(appRoot, "node_modules", "hyperframes", "bin", "hyperframes.mjs");

  const demoTemplateDir = [
    path.join(resourcesDir, "templates", "demo-project"),
    path.join(appRoot, "templates", "demo-project"),
  ].find((p) => fs.existsSync(p)) || null;

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(rendersDir, { recursive: true });

  // Resolve writable default project directory (auto-bootstrap from demo-project if absent or invalid)
  const ensureDemoSeed = (dir) => {
    if (demoTemplateDir) {
      copyDirRecursive(demoTemplateDir, dir);
    } else {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (fs.existsSync(runtimeTemplatePath)) {
      fs.copyFileSync(runtimeTemplatePath, path.join(dir, "motion-lab-runtime.js"));
    }
    if (sharedGsapPath) {
      fs.mkdirSync(path.join(dir, "vendor"), { recursive: true });
      const dstGsap = path.join(dir, "vendor", "gsap.min.js");
      if (!fs.existsSync(dstGsap)) fs.copyFileSync(sharedGsapPath, dstGsap);
    }
  };

  let defaultProjectDir;
  if (options.defaultProjectDir) {
    defaultProjectDir = options.defaultProjectDir;
    if (!fs.existsSync(path.join(defaultProjectDir, "index.html")) || !fs.existsSync(path.join(defaultProjectDir, "params.json"))) {
      ensureDemoSeed(defaultProjectDir);
    }
  } else if (packaged) {
    defaultProjectDir = path.join(dataDir, "workspace", "demo-project");
    if (!fs.existsSync(path.join(defaultProjectDir, "index.html")) || !fs.existsSync(path.join(defaultProjectDir, "params.json"))) {
      ensureDemoSeed(defaultProjectDir);
    }
  } else {
    const repoProj = path.join(appRoot, "project");
    if (fs.existsSync(path.join(repoProj, "index.html")) && fs.existsSync(path.join(repoProj, "params.json"))) {
      defaultProjectDir = repoProj;
    } else {
      defaultProjectDir = path.join(dataDir, "workspace", "demo-project");
      if (!fs.existsSync(path.join(defaultProjectDir, "index.html")) || !fs.existsSync(path.join(defaultProjectDir, "params.json"))) {
        ensureDemoSeed(defaultProjectDir);
      }
    }
  }

  let startupNotice = "";
  if (demoTemplateDir) {
    try {
      validateProject(JSON.parse(fs.readFileSync(path.join(defaultProjectDir, "params.json"), "utf8")));
    } catch {
      startupNotice = "示例工程参数异常，已打开新的示例副本";
      defaultProjectDir = path.join(dataDir, "workspace", "recovery-demo");
      if (!fs.existsSync(path.join(defaultProjectDir, "params.json"))) {
        ensureDemoSeed(defaultProjectDir);
      }
    }
  }
  const DEFAULT_PATHS = getProjectPaths(defaultProjectDir);
  const RENDER_SNAP_DIR = path.join(dataDir, "render-snap");
  const SCRATCH_PROJECTS_DIR = path.join(dataDir, "scratch-projects");
  const SETTINGS_PATH = path.join(dataDir, "settings.json");

  fs.mkdirSync(DEFAULT_PATHS.meta, { recursive: true });
  fs.mkdirSync(DEFAULT_PATHS.assets, { recursive: true });
  fs.mkdirSync(SCRATCH_PROJECTS_DIR, { recursive: true });

  const ffmpegBin = findBundledOrSystemBinary(binDir, "ffmpeg");
  const ffprobeBin = findBundledOrSystemBinary(binDir, "ffprobe");
  const browserBin = detectBrowserBinary(resourcesDir, appRoot);

  const listeners = new Set();
  if (typeof options.onEvent === "function") listeners.add(options.onEvent);

  function emit(event) {
    for (const fn of listeners) {
      try {
        fn(event);
      } catch {
        // ignore listener failure
      }
    }
  }

  function readSettings() {
    try {
      if (fs.existsSync(SETTINGS_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf-8"));
        return {
          recentProjects: Array.isArray(parsed.recentProjects) ? parsed.recentProjects : [],
          dismissedProjects: Array.isArray(parsed.dismissedProjects) ? parsed.dismissedProjects : [],
          lastProjectPath: typeof parsed.lastProjectPath === "string" ? parsed.lastProjectPath : "",
          lastExportDir: typeof parsed.lastExportDir === "string" ? parsed.lastExportDir : rendersDir,
          layout: parsed.layout && typeof parsed.layout === "object" ? parsed.layout : {},
          theme: parsed.theme === "dark" ? "dark" : "light",
        };
      }
    } catch {
      // fallback defaults
    }
    return {
      recentProjects: [],
      dismissedProjects: [],
      lastProjectPath: "",
      lastExportDir: rendersDir,
      layout: {},
      theme: "light",
    };
  }

  function writeSettings(patch) {
    const cur = readSettings();
    const next = { ...cur, ...patch };
    replaceText(SETTINGS_PATH, JSON.stringify(next, null, 2) + "\n");
    return next;
  }

  function recordRecentProject(entryPath, name, kind = "html", meta = {}) {
    if (!entryPath) return;
    const canonical = safeRealpath(entryPath);
    const cur = readSettings();
    const filtered = cur.recentProjects.filter((item) => !samePath(safeRealpath(item.path), canonical));
    const dismissed = (cur.dismissedProjects || []).filter((p) => !samePath(safeRealpath(p), canonical));
    filtered.unshift({
      path: canonical,
      name: name || path.basename(canonical),
      kind,
      openedAt: new Date().toISOString(),
      ...(Number.isFinite(meta.width) ? { width: meta.width } : {}),
      ...(Number.isFinite(meta.height) ? { height: meta.height } : {}),
      ...(Number.isFinite(meta.duration) ? { duration: meta.duration } : {}),
    });
    writeSettings({
      recentProjects: filtered.slice(0, 24),
      dismissedProjects: dismissed,
      lastProjectPath: canonical,
    });
  }

  function extractPreviewMeta(params) {
    if (!params || typeof params !== "object") return undefined;
    const bgParams = params.background?.params || {};
    const bgColor =
      typeof bgParams.bgBase === "string" && bgParams.bgBase
        ? bgParams.bgBase
        : typeof bgParams.baseColor === "string" && bgParams.baseColor
          ? bgParams.baseColor
          : typeof bgParams.bgColor === "string" && bgParams.bgColor
            ? bgParams.bgColor
            : undefined;
    let accentColor =
      typeof bgParams.glowColor === "string" && bgParams.glowColor ? bgParams.glowColor : undefined;
    let headline = "";
    let subline = "";
    const stripHighlight = (str) => String(str || "").replace(/[【】]/g, "").trim();
    for (const comp of params.components || []) {
      const p = comp?.params || {};
      if (!accentColor && typeof p.accentColor === "string" && p.accentColor) {
        accentColor = p.accentColor;
      }
      if (!headline) {
        const candidate = stripHighlight(
          (typeof p.line1 === "string" && p.line1.trim()) ||
            (typeof p.main === "string" && p.main.trim()) ||
            (typeof p.text === "string" && p.text.trim()) ||
            (typeof p.title === "string" && p.title.trim()) ||
            ""
        );
        if (candidate && comp.kind !== "subtitle") {
          headline = candidate.slice(0, 36);
          const subCand = stripHighlight(
            (typeof p.line2 === "string" && p.line2.trim()) ||
              (typeof p.sub === "string" && p.sub.trim()) ||
              (typeof p.eyebrow === "string" && p.eyebrow.trim()) ||
              (typeof p.kicker === "string" && p.kicker.trim()) ||
              ""
          );
          if (subCand) subline = subCand.slice(0, 44);
        }
      }
    }
    return {
      ...(bgColor ? { bgColor } : {}),
      ...(accentColor ? { accentColor } : {}),
      ...(headline ? { headline } : {}),
      ...(subline ? { subline } : {}),
    };
  }

  function resolveParamsFileForEntry(entryPath) {
    const dir = path.dirname(entryPath);
    const managed =
      path.basename(entryPath).toLowerCase() === "index.html" &&
      fs.existsSync(path.join(dir, "params.json"));
    return getProjectPaths(dir, entryPath, !managed).params;
  }

  function summarizeProjectEntry(entryPath, recentItem = null) {
    const canonical = safeRealpath(entryPath);
    const defaultEntry = safeRealpath(DEFAULT_PATHS.entry);
    const currentEntry = safeRealpath(localSource?.entry || DEFAULT_PATHS.entry);
    const isDefault = samePath(canonical, defaultEntry);
    const isCurrent = samePath(canonical, currentEntry);
    const ext = path.extname(canonical).toLowerCase();
    const kind = ext === ".mp4" || recentItem?.kind === "video" ? "video" : "html";
    const id = crypto.createHash("sha256").update(canonical.toLowerCase()).digest("hex").slice(0, 12);
    const directory = path.dirname(canonical);

    if (!fs.existsSync(canonical)) {
      return {
        id,
        entryPath: canonical,
        directory,
        name: recentItem?.name || path.basename(canonical),
        kind,
        isDefault,
        isCurrent,
        missing: true,
        width: Number(recentItem?.width) || 1920,
        height: Number(recentItem?.height) || 1080,
        duration: Number(recentItem?.duration) || 0,
        fps: 30,
        sceneCount: 0,
        componentCount: 0,
        updatedAt: recentItem?.openedAt || "",
        openedAt: recentItem?.openedAt || "",
      };
    }

    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(canonical).mtimeMs;
    } catch {
      mtimeMs = 0;
    }

    if (kind === "video") {
      const liveParams = isCurrent && localSource?.kind === "video" ? localSource.params : null;
      return {
        id,
        entryPath: canonical,
        directory,
        name: recentItem?.name || liveParams?.project?.name || path.basename(canonical),
        kind: "video",
        isDefault: false,
        isCurrent,
        missing: false,
        width: Number(liveParams?.project?.width || recentItem?.width) || 1920,
        height: Number(liveParams?.project?.height || recentItem?.height) || 1080,
        duration: Number(liveParams?.project?.duration || recentItem?.duration) || 0,
        fps: Number(liveParams?.project?.fps) || 30,
        sceneCount: 1,
        componentCount: 1,
        updatedAt: mtimeMs ? new Date(mtimeMs).toISOString() : recentItem?.openedAt || "",
        openedAt: recentItem?.openedAt || "",
      };
    }

    let parsed = null;
    const paramsPath = resolveParamsFileForEntry(canonical);
    if (paramsPath && fs.existsSync(paramsPath)) {
      try {
        const pStat = fs.statSync(paramsPath);
        if (pStat.mtimeMs > mtimeMs) mtimeMs = pStat.mtimeMs;
        parsed = JSON.parse(fs.readFileSync(paramsPath, "utf-8"));
        validateProject(parsed);
      } catch {
        parsed = null;
      }
    }

    return {
      id,
      entryPath: canonical,
      directory,
      name: parsed?.project?.name || recentItem?.name || path.basename(directory) || path.basename(canonical),
      kind: "html",
      isDefault,
      isCurrent,
      missing: false,
      width: Number(parsed?.project?.width || recentItem?.width) || 1920,
      height: Number(parsed?.project?.height || recentItem?.height) || 1080,
      duration: Number(parsed?.project?.duration || recentItem?.duration) || 6,
      fps: Number(parsed?.project?.fps) || 30,
      sceneCount: Array.isArray(parsed?.scenes) ? parsed.scenes.length : 1,
      componentCount: Array.isArray(parsed?.components) ? parsed.components.length : 0,
      updatedAt: mtimeMs ? new Date(mtimeMs).toISOString() : recentItem?.openedAt || "",
      openedAt: recentItem?.openedAt || "",
      preview: extractPreviewMeta(parsed),
    };
  }

  function listAllProjects() {
    const settings = readSettings();
    const dismissedSet = new Set(
      (settings.dismissedProjects || []).map((p) => safeRealpath(p).toLowerCase())
    );
    const seen = new Map();

    const addEntry = (entryPath, recentItem = null) => {
      if (!entryPath) return;
      const canonical = safeRealpath(entryPath);
      const key = process.platform === "win32" ? canonical.toLowerCase() : canonical;
      if (seen.has(key)) return;
      seen.set(key, summarizeProjectEntry(canonical, recentItem));
    };

    // 1. Recent projects (preserve cached metadata & openedAt)
    for (const item of settings.recentProjects || []) {
      if (!item?.path) continue;
      addEntry(item.path, item);
    }

    // 2. Managed workspace projects inside dataDir/projects
    const projectsRoot = path.join(dataDir, "projects");
    if (fs.existsSync(projectsRoot)) {
      try {
        for (const ent of fs.readdirSync(projectsRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const subDir = path.join(projectsRoot, ent.name);
          const idx = path.join(subDir, "index.html");
          let entry = fs.existsSync(idx) ? idx : null;
          if (!entry) {
            const htmls = fs
              .readdirSync(subDir, { withFileTypes: true })
              .filter((d) => d.isFile() && /\.(?:html|htm)$/i.test(d.name));
            if (htmls.length === 1) entry = path.join(subDir, htmls[0].name);
          }
          if (!entry) continue;
          const canon = safeRealpath(entry);
          if (dismissedSet.has(canon.toLowerCase())) continue;
          addEntry(canon, null);
        }
      } catch {
        // non-fatal scan error
      }
    }

    // 3. Currently loaded project (if not already included)
    addEntry(localSource?.entry || DEFAULT_PATHS.entry, null);

    // 4. Built-in default / demo project (always available)
    addEntry(DEFAULT_PATHS.entry, null);

    const list = Array.from(seen.values());
    list.sort((a, b) => {
      if (a.missing !== b.missing) return a.missing ? 1 : -1;
      const tA = Math.max(Date.parse(a.openedAt || "") || 0, Date.parse(a.updatedAt || "") || 0);
      const tB = Math.max(Date.parse(b.openedAt || "") || 0, Date.parse(b.updatedAt || "") || 0);
      if (tA !== tB) return tB - tA;
      if (a.isDefault !== b.isDefault) return a.isDefault ? 1 : -1;
      return a.name.localeCompare(b.name, "zh-CN");
    });

    return {
      projects: list,
      currentEntryPath: safeRealpath(localSource?.entry || DEFAULT_PATHS.entry),
      workspaceDir: projectsRoot,
    };
  }

  let projectFiles = DEFAULT_PATHS;
  let localSource = null;
  let projectEpoch = crypto.randomUUID();

  let undoStack = [];
  let redoStack = [];
  const revSnapshots = new Map();
  const projectHistory = new Map();
  let lastWrittenParamsText = "";
  let lastWrittenHtmlText = "";
  let activeRender = null;
  let currentSelection = { itemId: null, itemKind: "component", time: 0.8 };

  function computeRev(rawText) {
    return crypto.createHash("sha256").update(rawText).digest("hex").slice(0, 12);
  }

  function rememberRev(rev, params) {
    revSnapshots.set(rev, structuredClone(params));
    if (revSnapshots.size > 60) {
      const oldest = revSnapshots.keys().next().value;
      if (oldest) revSnapshots.delete(oldest);
    }
  }

  function readParamsWithRev() {
    const raw =
      localSource?.kind === "video"
        ? JSON.stringify(localSource.params)
        : fs.readFileSync(projectFiles.params, "utf-8");
    const params = JSON.parse(raw);
    validateProject(params);
    const rev = computeRev(raw);
    rememberRev(rev, params);
    return { params, rev, raw };
  }

  function readParams() {
    return readParamsWithRev().params;
  }

  function listBackups() {
    if (!fs.existsSync(projectFiles.backups)) return [];
    return fs
      .readdirSync(projectFiles.backups, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(projectFiles.backups, d.name, "index.html")))
      .map((d) => d.name)
      .sort();
  }

  function ensureDefaultsSnapshot(params) {
    if (!fs.existsSync(projectFiles.defaults)) {
      fs.writeFileSync(projectFiles.defaults, JSON.stringify(params, null, 2) + "\n", "utf-8");
      return params;
    }
    let existing;
    try {
      existing = JSON.parse(fs.readFileSync(projectFiles.defaults, "utf-8"));
      validateProject(existing);
    } catch (error) {
      if (error.code) throw error;
      fs.renameSync(projectFiles.defaults, projectFiles.defaults + ".invalid-" + crypto.randomUUID());
      return ensureDefaultsSnapshot(params);
    }
    if (!existing.background?.schema && params.background?.schema) {
      fs.writeFileSync(projectFiles.defaults, JSON.stringify(params, null, 2) + "\n", "utf-8");
      return params;
    }
    return existing;
  }

  function sourceFile() {
    return localSource?.entry || projectFiles.entry;
  }

  function scanSourceLines() {
    if (localSource?.kind === "video" || !fs.existsSync(projectFiles.entry)) return {};
    const lines = fs.readFileSync(projectFiles.entry, "utf-8").split(/\r?\n/);
    const map = {};
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/data-ml-id="([^"]+)"/);
      if (match) map[match[1]] = i + 1;
    }
    return map;
  }

  function buildAndSaveIndex(params) {
    const lineMap = scanSourceLines();
    const bg = params.background
      ? {
          id: params.background.id,
          label: params.background.label,
          kind: "background",
          file: localSource ? sourceFile() : params.background.file || "project/index.html",
          line: lineMap[params.background.id] || params.background.line || 1,
          paramKeys: Object.keys(params.background.params || {}),
        }
      : null;

    const index = {
      generatedAt: new Date().toISOString(),
      project: params.project,
      background: bg,
      scenes: params.scenes,
      components: params.components.map((c) => ({
        id: c.id,
        sceneId: c.sceneId,
        label: c.label,
        kind: c.kind,
        file: localSource ? sourceFile() : c.file || "project/index.html",
        line: lineMap[c.id] || c.line || 1,
        start: c.start,
        duration: c.duration,
        paramKeys: Object.keys(c.params || {}),
      })),
      audio: (params.audio || []).map((a) => ({
        id: a.id,
        sceneId: a.sceneId,
        label: a.label,
        kind: "audio",
        start: a.start,
        duration: a.duration,
        paramKeys: Object.keys(a.params || {}),
      })),
    };
    if (localSource?.kind !== "video") {
      fs.mkdirSync(projectFiles.meta, { recursive: true });
      fs.writeFileSync(projectFiles.index, JSON.stringify(index, null, 2), "utf-8");
    }
    return index;
  }

  function findSelectedEntity(params, selection, lineMap) {
    const id = selection.itemId;
    if (!id) return null;
    if (params.background && params.background.id === id) {
      return {
        id: params.background.id,
        label: params.background.label,
        kind: "background",
        scope: "global",
        file: localSource ? sourceFile() : params.background.file || "project/index.html",
        line: lineMap[params.background.id] || params.background.line || 1,
        params: params.background.params,
      };
    }
    const comp = params.components.find((c) => c.id === id);
    if (comp) {
      return {
        id: comp.id,
        label: comp.label,
        sceneId: comp.sceneId,
        kind: comp.kind,
        file: localSource ? sourceFile() : comp.file || "project/index.html",
        line: lineMap[comp.id] || comp.line || 1,
        start: comp.start,
        duration: comp.duration,
        params: comp.params,
      };
    }
    const audio = (params.audio || []).find((a) => a.id === id);
    if (audio) {
      return {
        id: audio.id,
        label: audio.label,
        sceneId: audio.sceneId,
        kind: "audio",
        file: projectFiles.params,
        start: audio.start,
        duration: audio.duration,
        baseDuration: audio.baseDuration,
        params: audio.params,
      };
    }
    return null;
  }

  function resolveActiveScene(params, timeSec) {
    const scenes = params.scenes || [];
    if (scenes.length === 0) return null;
    const hit =
      scenes.find((s) => timeSec >= s.start && timeSec < s.start + s.duration) ||
      scenes[scenes.length - 1];
    return hit ? { id: hit.id, label: hit.label, start: hit.start, duration: hit.duration } : null;
  }

  function writeSelectionFile(params, selection, rev = "") {
    const lineMap = scanSourceLines();
    const entity = findSelectedEntity(params, selection, lineMap);
    const t = Number((selection.time ?? 0).toFixed(3));
    const payload = {
      updatedAt: new Date().toISOString(),
      version: params.version || 1,
      rev: rev || undefined,
      time: t,
      compositionId: params.project?.compositionId || "main",
      activeScene: resolveActiveScene(params, t),
      selection: entity,
    };
    if (localSource?.kind !== "video") {
      fs.mkdirSync(projectFiles.meta, { recursive: true });
      fs.writeFileSync(projectFiles.selection, JSON.stringify(payload, null, 2), "utf-8");
    }
    return payload;
  }

  function writeActiveProjectPointer() {
    try {
      const pointerFile = agentPointerPath(dataDir);
      fs.mkdirSync(path.dirname(pointerFile), { recursive: true });
      const params = readParams();
      const isVideo = localSource?.kind === "video";
      const payload = {
        updatedAt: new Date().toISOString(),
        pid: process.pid,
        transport,
        port: transport === "http" ? listeningPort : null,
        name: params.project?.name || "Motion Lab",
        kind: localSource?.kind || "html",
        projectDir: isVideo ? path.dirname(localSource.entry) : projectFiles.directory,
        entryPath: isVideo ? localSource.entry : projectFiles.entry,
        paramsPath: isVideo ? null : projectFiles.params,
        selectionPath: isVideo ? null : projectFiles.selection,
        indexPath: isVideo ? null : projectFiles.index,
      };
      fs.writeFileSync(pointerFile, JSON.stringify(payload, null, 2) + "\n", "utf-8");
    } catch {
      // non-fatal
    }
  }

  function replaceText(file, text) {
    const temp = path.join(path.dirname(file), ".ml-" + crypto.randomUUID() + ".tmp");
    try {
      fs.writeFileSync(temp, text, { encoding: "utf8", flag: "wx" });
      fs.renameSync(temp, file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  function writeIndexHtmlQuietly(nextHtml) {
    replaceText(projectFiles.entry, nextHtml);
    lastWrittenHtmlText = nextHtml;
  }

  function setTagAttr(tagMarkup, attrName, value) {
    const re = new RegExp(`(\\s${attrName}=")([^"]*)(")`, "i");
    if (value === null || value === undefined) {
      return tagMarkup.replace(new RegExp(`\\s${attrName}="[^"]*"`, "i"), "");
    }
    if (re.test(tagMarkup)) return tagMarkup.replace(re, `$1${String(value)}$3`);
    return tagMarkup.replace(/>$/, ` ${attrName}="${String(value)}">`);
  }

  function clampParamsTiming(params) {
    const totalDur = Math.max(0.5, Number(params.project?.duration) || 10);
    const scenes = params.scenes || [];
    const next = structuredClone(params);

    next.components = (next.components || []).map((c) => {
      const scene = c.sceneId ? scenes.find((s) => s.id === c.sceneId) : null;
      const minStart = scene ? Number(scene.start) || 0 : 0;
      const maxEnd = scene ? Math.min(totalDur, minStart + (Number(scene.duration) || totalDur)) : totalDur;
      const safeMaxEnd = Math.max(minStart + 0.1, maxEnd);
      const start = Number(Math.max(minStart, Math.min(safeMaxEnd - 0.1, Number(c.start) || 0)).toFixed(2));
      const duration = Number(Math.max(0.1, Math.min(safeMaxEnd - start, Number(c.duration) || 0.1)).toFixed(2));
      const nextComp = { ...c, start, duration };
      if (c.params && c.params.mediaStart !== undefined) {
        nextComp.params = {
          ...c.params,
          mediaStart: Number(Math.max(0, Number(c.params.mediaStart) || 0).toFixed(2)),
        };
      }
      return nextComp;
    });

    next.audio = (next.audio || []).map((a) => {
      const start = Number(Math.max(0, Math.min(totalDur - 0.1, Number(a.start) || 0)).toFixed(2));
      const duration = Number(Math.max(0.1, Math.min(totalDur - start, Number(a.duration) || 0.1)).toFixed(2));
      const vol = Number(Math.max(0, Math.min(1, Number(a.params?.volume ?? 1))).toFixed(2));
      const nextAudioParams = { ...a.params, volume: vol };
      if (a.params && a.params.mediaStart !== undefined) {
        nextAudioParams.mediaStart = Number(Math.max(0, Number(a.params.mediaStart) || 0).toFixed(2));
      }
      return { ...a, start, duration, params: nextAudioParams };
    });

    return next;
  }

  function syncMediaAttrsInHtml(params) {
    if (localSource?.kind === "video" || !fs.existsSync(projectFiles.entry)) return;
    let html = fs.readFileSync(projectFiles.entry, "utf-8");
    const original = html;

    for (const clip of params.audio || []) {
      const escapedId = String(clip.id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const audioRe = new RegExp(`<audio\\b[^>]*data-ml-audio="${escapedId}"[^>]*>`, "i");
      html = html.replace(audioRe, (tag) => {
        let updated = setTagAttr(tag, "data-start", clip.start);
        updated = setTagAttr(updated, "data-duration", clip.duration);
        const effVol = clip.params?.muted ? 0 : (clip.params?.volume ?? 1);
        updated = setTagAttr(updated, "data-volume", effVol);
        const speed = Number(clip.params?.speed ?? 1);
        updated = setTagAttr(updated, "data-playback-rate", Math.abs(speed - 1) > 0.001 ? speed : null);
        const mediaStart = Math.max(0, Number(clip.params?.mediaStart ?? 0));
        updated = setTagAttr(updated, "data-media-start", mediaStart > 0.001 ? Number(mediaStart.toFixed(2)) : null);
        return updated;
      });
    }

    for (const comp of params.components || []) {
      if (comp.kind !== "video") continue;
      const escapedId = String(comp.id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const mediaStart = Math.max(0, Number(comp.params?.mediaStart ?? 0));
      const mediaStartVal = mediaStart > 0.001 ? Number(mediaStart.toFixed(2)) : null;
      const directVideoRe = new RegExp(`<video\\b[^>]*(?:data-ml-video|data-ml-id)="${escapedId}"[^>]*>`, "i");
      if (directVideoRe.test(html)) {
        html = html.replace(directVideoRe, (tag) => {
          let updated = setTagAttr(tag, "data-start", comp.start);
          updated = setTagAttr(updated, "data-duration", comp.duration);
          updated = setTagAttr(updated, "data-media-start", mediaStartVal);
          return updated;
        });
      } else {
        const nestedRe = new RegExp(`(data-ml-id="${escapedId}"[^>]*>[\\s\\S]*?)(<video\\b[^>]*>)`, "i");
        html = html.replace(nestedRe, (_full, prefix, videoTag) => {
          let updated = setTagAttr(videoTag, "data-start", comp.start);
          updated = setTagAttr(updated, "data-duration", comp.duration);
          updated = setTagAttr(updated, "data-media-start", mediaStartVal);
          return `${prefix}${updated}`;
        });
      }
    }

    if (html !== original) writeIndexHtmlQuietly(html);
  }

  function applyHtmlAnnotations(html, annotations) {
    if (!Array.isArray(annotations) || annotations.length === 0) return html;
    const bodyStartMatch = html.match(/<body\b[^>]*>/i);
    const bodyEndIdx = html.search(/<\/body>/i);
    if (!bodyStartMatch || bodyEndIdx < 0) return html;

    const bodyStartIdx = bodyStartMatch.index + bodyStartMatch[0].length;
    const before = html.slice(0, bodyStartIdx);
    let body = html.slice(bodyStartIdx, bodyEndIdx);
    const after = html.slice(bodyEndIdx);

    const masked = [];
    body = body.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => {
      const token = `__ML_MASK_${masked.length}__`;
      masked.push(m);
      return token;
    });

    const byTag = new Map();
    for (const item of annotations) {
      if (!/^[a-z][a-z0-9]*$/i.test(item?.tag || "") || !Number.isInteger(item.nthOfTag) || !item.id) continue;
      const key = String(item.tag).toLowerCase();
      if (!byTag.has(key)) byTag.set(key, new Map());
      byTag.get(key).set(item.nthOfTag, String(item.id).replace(/[^a-zA-Z0-9_-]/g, "-"));
    }

    for (const [tag, indexMap] of byTag.entries()) {
      let seen = 0;
      const tagRe = new RegExp(`<${tag}(?=[\\s>/])([^>]*)>`, "gi");
      body = body.replace(tagRe, (full, attrs) => {
        const idx = seen;
        seen += 1;
        const targetId = indexMap.get(idx);
        if (!targetId || /\bdata-ml-id\s*=/i.test(attrs)) return full;
        return `<${tag} data-ml-id="${targetId}"${attrs}>`;
      });
    }

    body = body.replace(/__ML_MASK_(\d+)__/g, (_m, i) => masked[Number(i)]);
    return `${before}${body}${after}`;
  }

  function readPreviewSource() {
    const html = fs.readFileSync(projectFiles.entry, "utf8");
    if (!localSource || !fs.existsSync(projectFiles.annotations)) return html;
    return applyHtmlAnnotations(html, JSON.parse(fs.readFileSync(projectFiles.annotations, "utf8")));
  }

  function appendScriptBeforeBodyEnd(html, scriptSrc) {
    const tag = `\n  <script src="${scriptSrc}"></script>\n`;
    return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${tag}</body>`) : `${html}${tag}`;
  }

  function injectRuntime(html, scriptSrc) {
    if (/<script\b[^>]*\bsrc\s*=\s*["'][^"']*(?:motion-lab-runtime|ml-universal-runtime)\.js(?:[?#][^"']*)?["']/i.test(html)) {
      return html;
    }
    return appendScriptBeforeBodyEnd(html, scriptSrc);
  }

  function getPreviewHtml({ runtimeSrc = "./ml-universal-runtime.js", previewHelperSrc = "./__ml-preview-media.js" } = {}) {
    if (localSource?.kind === "video") return null;
    let html = injectRuntime(readPreviewSource(), runtimeSrc);
    if (previewHelperSrc) {
      html = appendScriptBeforeBodyEnd(html, previewHelperSrc);
    }
    return html;
  }

  function resolveStageResource(urlPathname) {
    const cleanPath = String(urlPathname || "/").split("?")[0];
    let decoded;
    try {
      decoded = decodeURIComponent(cleanPath);
    } catch {
      return { kind: "not-found" };
    }

    if (decoded === "/__ml-preview-media.js") {
      return { kind: "memory", body: PREVIEW_MEDIA_HELPER_JS, mime: "application/javascript; charset=utf-8", cache: "no-store" };
    }
    if (decoded === "/ml-universal-runtime.js") {
      return { kind: "file", filePath: runtimeTemplatePath, mime: "application/javascript; charset=utf-8", cache: "no-store" };
    }
    if (decoded === "/params.json") {
      return { kind: "memory", body: JSON.stringify(readParams()), mime: "application/json; charset=utf-8", cache: "no-store" };
    }
    if (decoded === "/local-media.mp4") {
      if (localSource?.kind !== "video") return { kind: "not-found" };
      return { kind: "file", filePath: localSource.entry, mime: "video/mp4", cache: "no-store" };
    }
    if (localSource?.kind === "video") {
      return { kind: "not-found" };
    }
    if (decoded === "/" || decoded === "/index.html") {
      const html = getPreviewHtml({
        runtimeSrc: "/ml-universal-runtime.js",
        previewHelperSrc: "/__ml-preview-media.js",
      });
      if (html === null) return { kind: "not-found" };
      return { kind: "memory", body: html, mime: "text/html; charset=utf-8", cache: "no-store" };
    }
    if (decoded === "/motion-lab-runtime.js") {
      const target = fs.existsSync(projectFiles.runtime) ? projectFiles.runtime : runtimeTemplatePath;
      return { kind: "file", filePath: target, mime: "application/javascript; charset=utf-8", cache: "no-store" };
    }
    if (decoded === "/vendor/NotoSansSC-VF.ttf") {
      const localFont = path.join(projectFiles.directory, "vendor", "NotoSansSC-VF.ttf");
      const target = fs.existsSync(localFont) ? localFont : sharedFontPath;
      if (target) return { kind: "file", filePath: target, mime: "font/ttf", cache: "public, max-age=86400" };
    }
    if (decoded === "/vendor/gsap.min.js") {
      const localGsap = path.join(projectFiles.directory, "vendor", "gsap.min.js");
      const target = fs.existsSync(localGsap) ? localGsap : sharedGsapPath;
      if (target) return { kind: "file", filePath: target, mime: "application/javascript; charset=utf-8", cache: "public, max-age=86400" };
    }

    const rel = decoded.replace(/^\/+/, "");
    if (!rel) return { kind: "not-found" };
    const rootDir = safeRealpath(projectFiles.directory);
    const requested = path.resolve(rootDir, rel);
    if (!isWithin(rootDir, requested)) return { kind: "not-found" };
    let realPath;
    try {
      realPath = fs.realpathSync.native(requested);
    } catch {
      return { kind: "not-found" };
    }
    if (!isWithin(rootDir, realPath)) return { kind: "not-found" };
    const relativeParts = path.relative(rootDir, realPath).split(path.sep);
    if (relativeParts.some((part) => part.startsWith("."))) return { kind: "not-found" };
    try {
      if (!fs.statSync(realPath).isFile()) return { kind: "not-found" };
    } catch {
      return { kind: "not-found" };
    }
    return { kind: "file", filePath: realPath, mime: getMimeType(realPath), cache: "no-store" };
  }

  function findEntityInParams(params, target, id) {
    if (target === "background") return params.background && params.background.id === id ? params.background : null;
    if (target === "component") return (params.components || []).find((c) => c.id === id) || null;
    if (target === "audio") return (params.audio || []).find((a) => a.id === id) || null;
    return null;
  }

  function valuesEqual(a, b) {
    if (a === b) return true;
    if (typeof a === "number" && typeof b === "number") {
      return Math.abs(a - b) <= 1e-6;
    }
    return false;
  }

  const durationCache = new Map();

  function sourceDuration(clip) {
    const fallback = Number(clip.baseDuration) || 0;
    const src = clip.params.src;
    if (!ffprobeBin || typeof src !== "string" || !src || path.isAbsolute(src)) return fallback;
    const file = path.resolve(projectFiles.directory, src);
    if (!isWithin(projectFiles.directory, file)) return fallback;
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) return fallback;
      const cached = durationCache.get(file);
      if (cached?.mtime === stat.mtimeMs && cached.size === stat.size) return cached.duration;
      const result = execFileSync(ffprobeBin, [
        "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file,
      ], { encoding: "utf8", timeout: 3000, windowsHide: true });
      const duration = Number(result.trim());
      if (!Number.isFinite(duration) || duration <= 0) return fallback;
      durationCache.set(file, { mtime: stat.mtimeMs, size: stat.size, duration });
      return duration;
    } catch {
      return fallback;
    }
  }

  function limitMediaRange(clip) {
    const length = sourceDuration(clip);
    if (!length) return;
    const speed = clip.kind === "audio" ? Math.max(0.5, Math.min(2, Number(clip.params.speed) || 1)) : 1;
    const maxOffset = Math.max(0, Math.floor((length - 0.1 * speed) * 100 + 1e-6) / 100);
    const offset = Math.min(maxOffset, clip.params.mediaStart ?? 0);
    if (clip.params.mediaStart !== undefined) clip.params.mediaStart = offset;
    const available = Math.floor((length - offset) / speed * 100 + 1e-6) / 100;
    clip.duration = Math.min(clip.duration, Math.max(0.1, available));
  }

  function applyScopedPatch(params, target, id, patch) {
    const next = structuredClone(params);
    const entity = findEntityInParams(next, target, id);
    if (!entity) return null;

    const origStart = entity.start;
    const origDuration = entity.duration;
    const before = {};
    const after = {};

    if (patch.start !== undefined && target !== "background") {
      entity.start = Number(patch.start);
    }
    if (patch.duration !== undefined && target !== "background") {
      entity.duration = Number(patch.duration);
    }
    if (patch.params && typeof patch.params === "object") {
      before.params = {};
      for (const [k, v] of Object.entries(patch.params)) {
        before.params[k] = entity.params[k];
        if (v === undefined) delete entity.params[k];
        else entity.params[k] = v;
      }
    }

    const clamped = clampParamsTiming(next);
    const updatedEntity = findEntityInParams(clamped, target, id);

    const timingEdit = patch.duration !== undefined || patch.params?.mediaStart !== undefined ||
      patch.params?.speed !== undefined || patch.params?.src !== undefined;
    if (timingEdit && (target === "audio" || entity.kind === "video")) {
      limitMediaRange(updatedEntity);
      if (entity.params.mediaStart !== updatedEntity.params.mediaStart && !("mediaStart" in (before.params || {}))) {
        before.params ??= {};
        after.params ??= {};
        before.params.mediaStart = entity.params.mediaStart;
        after.params.mediaStart = updatedEntity.params.mediaStart;
      }
    }

    // Always capture start & duration if explicitly patched OR changed as a side effect of timing clamp!
    if (target !== "background") {
      if (patch.start !== undefined || !valuesEqual(updatedEntity.start, origStart)) {
        before.start = origStart;
        after.start = updatedEntity.start;
      }
      if (patch.duration !== undefined || !valuesEqual(updatedEntity.duration, origDuration)) {
        before.duration = origDuration;
        after.duration = updatedEntity.duration;
      }
    }
    if (patch.params && typeof patch.params === "object") {
      after.params ??= {};
      for (const k of Object.keys(patch.params)) after.params[k] = updatedEntity.params[k];
    }

    return { next: clamped, before, after };
  }

  function detectSameFieldConflicts(baseParams, currentParams, target, id, patch) {
    const baseEnt = findEntityInParams(baseParams, target, id);
    const curEnt = findEntityInParams(currentParams, target, id);
    if (!baseEnt || !curEnt) return ["entity"];
    const conflicts = [];
    if (patch.start !== undefined && !valuesEqual(baseEnt.start, curEnt.start)) conflicts.push("start");
    if (patch.duration !== undefined && !valuesEqual(baseEnt.duration, curEnt.duration)) conflicts.push("duration");
    if (patch.params && typeof patch.params === "object") {
      for (const k of Object.keys(patch.params)) {
        if (!valuesEqual(baseEnt.params?.[k], curEnt.params?.[k])) conflicts.push(`params.${k}`);
      }
    }
    return conflicts;
  }

  function detectUndoRedoConflicts(currentParams, target, id, expectedState) {
    const curEnt = findEntityInParams(currentParams, target, id);
    if (!curEnt) return ["entity"];
    const conflicts = [];
    if (expectedState.start !== undefined && !valuesEqual(curEnt.start, expectedState.start)) {
      conflicts.push("start");
    }
    if (expectedState.duration !== undefined && !valuesEqual(curEnt.duration, expectedState.duration)) {
      conflicts.push("duration");
    }
    if (expectedState.params && typeof expectedState.params === "object") {
      for (const [k, expectedVal] of Object.entries(expectedState.params)) {
        if (!valuesEqual(curEnt.params?.[k], expectedVal)) {
          conflicts.push(`params.${k}`);
        }
      }
    }
    return conflicts;
  }

  function writeParamsToDisk(nextParams, prevVersion = 1) {
    validateProject(nextParams);
    const clamped = clampParamsTiming(nextParams);
    const versioned = { ...clamped, version: (prevVersion || 1) + 1 };
    const serialized = JSON.stringify(versioned, null, 2) + "\n";
    const rev = computeRev(serialized);
    const previousHtml = fs.readFileSync(projectFiles.entry, "utf8");
    const previousParams = fs.readFileSync(projectFiles.params, "utf8");
    let changedHtml = false;
    let index;
    try {
      syncMediaAttrsInHtml(versioned);
      changedHtml = previousHtml !== fs.readFileSync(projectFiles.entry, "utf8");
      index = buildAndSaveIndex(versioned);
      writeSelectionFile(versioned, currentSelection, rev);
      replaceText(projectFiles.params, serialized);
    } catch (error) {
      if (changedHtml && fs.readFileSync(projectFiles.entry, "utf8") === lastWrittenHtmlText) {
        writeIndexHtmlQuietly(previousHtml);
      }
      const previous = JSON.parse(previousParams);
      buildAndSaveIndex(previous);
      writeSelectionFile(previous, currentSelection, computeRev(previousParams));
      throw error;
    }
    lastWrittenParamsText = serialized;
    rememberRev(rev, versioned);
    return { params: versioned, rev, index };
  }

  function saveParams(nextParams, { recordUndo = true, undoEntry = null } = {}) {
    const { params: prevObj } = readParamsWithRev();
    const written = writeParamsToDisk(nextParams, prevObj.version || 1);
    if (recordUndo) {
      undoStack.push(undoEntry || { kind: "full", before: prevObj, afterRev: written.rev });
      if (undoStack.length > 80) undoStack.shift();
      redoStack = [];
    }
    return written;
  }

  const WATCHED_ASSET_EXTS = new Set([
    ".css", ".js", ".mjs", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg",
    ".mp4", ".webm", ".mov", ".wav", ".mp3", ".ogg", ".m4a", ".ttf", ".otf", ".woff", ".woff2",
  ]);

  function safeRealpath(p) {
    if (!p) return "";
    try {
      return fs.realpathSync.native(p);
    } catch {
      try {
        return fs.realpathSync(p);
      } catch {
        // Resolve parent directory canonically so non-existent child files still get canonical Windows long paths
        const parent = path.dirname(p);
        if (parent && parent !== p) {
          try {
            return path.join(fs.realpathSync.native(parent), path.basename(p));
          } catch {
            // fallback below
          }
        }
        return path.resolve(p);
      }
    }
  }

  function samePath(a, b) {
    if (!a || !b) return false;
    if (process.platform === "win32") return a.toLowerCase() === b.toLowerCase();
    return a === b;
  }

  let watcher = null;
  const watcherTimers = new Map();
  let assetRefreshTimer = null;
  let watcherHadError = false;

  function teardownWatcher() {
    for (const timer of watcherTimers.values()) clearTimeout(timer);
    watcherTimers.clear();
    if (assetRefreshTimer) {
      clearTimeout(assetRefreshTimer);
      assetRefreshTimer = null;
    }
    if (watcher) {
      const prev = watcher;
      watcher = null;
      try {
        prev.close();
      } catch {
        // ignore close error
      }
    }
  }

  function setupWatcher() {
    teardownWatcher();
    watcherHadError = false;

    const isVideo = localSource?.kind === "video";
    const watchDir = isVideo
      ? safeRealpath(path.dirname(localSource.entry))
      : safeRealpath(projectFiles.directory);
    if (!watchDir || !fs.existsSync(watchDir)) return;

    const activeEpoch = projectEpoch;
    const entryReal = safeRealpath(projectFiles.entry);
    const paramsReal = safeRealpath(projectFiles.params);
    const runtimeReal = safeRealpath(projectFiles.runtime);

    const onFileEvent = (fullPath) => {
      if (projectEpoch !== activeEpoch) return;
      const resolved = safeRealpath(fullPath);
      try {
        if (isVideo) {
          if (!fs.existsSync(entryReal)) throw new Error("找不到当前视频文件");
          if (samePath(resolved, entryReal)) {
            const { params, rev, index } = refreshVideo();
            emit({ type: "source:changed", file: path.basename(fullPath), assetChanged: true, params, rev, index });
          }
          return;
        }
        if (samePath(resolved, paramsReal)) {
          if (!fs.existsSync(projectFiles.params)) throw new Error("找不到工程参数文件");
          const raw = fs.readFileSync(projectFiles.params, "utf-8");
          if (raw === lastWrittenParamsText && !watcherHadError) return;
          const params = JSON.parse(raw);
          validateProject(params);
          watcherHadError = false;
          const rev = computeRev(raw);
          rememberRev(rev, params);
          if (!localSource) syncMediaAttrsInHtml(params);
          const index = buildAndSaveIndex(params);
          writeSelectionFile(params, currentSelection, rev);
          emit({
            type: "params:updated",
            source: "external",
            params,
            rev,
            index,
            canUndo: undoStack.length > 0,
            canRedo: redoStack.length > 0,
          });
          return;
        }
        if (samePath(resolved, entryReal)) {
          if (!fs.existsSync(projectFiles.entry)) return;
          const rawHtml = fs.readFileSync(projectFiles.entry, "utf-8");
          if (rawHtml === lastWrittenHtmlText) return;
          const { params, rev } = readParamsWithRev();
          const index = buildAndSaveIndex(params);
          writeSelectionFile(params, currentSelection, rev);
          emit({ type: "source:changed", file: path.basename(fullPath), index });
          return;
        }
        if (samePath(resolved, runtimeReal)) {
          if (!fs.existsSync(projectFiles.runtime)) return;
          const { params } = readParamsWithRev();
          const index = buildAndSaveIndex(params);
          emit({ type: "source:changed", file: path.basename(fullPath), index });
          return;
        }
        const ext = path.extname(resolved).toLowerCase();
        if (WATCHED_ASSET_EXTS.has(ext) && isWithin(watchDir, resolved)) {
          if (assetRefreshTimer) clearTimeout(assetRefreshTimer);
          assetRefreshTimer = setTimeout(() => {
            assetRefreshTimer = null;
            if (projectEpoch !== activeEpoch) return;
            emit({ type: "source:changed", file: path.basename(fullPath), assetChanged: true });
          }, 160);
        }
      } catch (err) {
        watcherHadError = true;
        emit({ type: "watch:error", error: String(err?.message || err) });
      }
    };

    try {
      // Directory-only native fs.watch avoids Windows Node 24 libuv fs-event.c:72 crash on single-file handles
      const fsWatcher = fs.watch(watchDir, { recursive: !isVideo }, (_eventType, filename) => {
        if (projectEpoch !== activeEpoch || !filename) return;
        const fullPath = path.resolve(watchDir, String(filename));
        const isParams = samePath(fullPath, paramsReal);
        const isEntry = samePath(fullPath, entryReal);
        const isRuntime = samePath(fullPath, runtimeReal);

        if (isVideo) {
          if (!isEntry) return;
        } else if (!isParams && !isEntry && !isRuntime) {
          const rel = path.relative(watchDir, fullPath);
          if (!rel || rel.startsWith("..")) return;
          const parts = rel.split(path.sep);
          if (parts.some((p) => p.startsWith(".") || p === "node_modules")) return;
          if (!WATCHED_ASSET_EXTS.has(path.extname(fullPath).toLowerCase())) return;
        }

        const key = process.platform === "win32" ? fullPath.toLowerCase() : fullPath;
        const prevTimer = watcherTimers.get(key);
        if (prevTimer) clearTimeout(prevTimer);
        watcherTimers.set(
          key,
          setTimeout(() => {
            watcherTimers.delete(key);
            onFileEvent(fullPath);
          }, 140)
        );
      });

      fsWatcher.on("error", (err) => {
        if (projectEpoch !== activeEpoch) return;
        emit({ type: "watch:error", error: String(err?.message || err) });
      });

      watcher = fsWatcher;
    } catch (err) {
      emit({ type: "watch:error", error: String(err?.message || err) });
    }
  }

  function restoreVideoName(next) {
    // Preserve custom renamed title for MP4 projects across reopens
    if (next?.kind === "video" && next.params?.project) {
      const canonicalEntry = safeRealpath(next.entry);
      const savedRecent = (readSettings().recentProjects || []).find((item) =>
        samePath(safeRealpath(item.path), canonicalEntry)
      );
      if (savedRecent?.name && savedRecent.name.trim()) {
        next.params.project.name = savedRecent.name.trim();
      }
    }
  }

  function refreshVideo() {
    const refreshed = getLocalSource(localSource.entry, { ffprobeBin });
    restoreVideoName(refreshed);
    localSource = refreshed;
    projectFiles = refreshed.paths;
    currentSelection.time = Math.min(currentSelection.time, refreshed.params.project.duration);
    recordRecentProject(refreshed.entry, refreshed.params.project.name, "video", refreshed.params.project);
    writeActiveProjectPointer();
    return getState();
  }

  function switchProject(next, { skipRecent = false, reason = "switch" } = {}) {
    let leavingRev = "";
    try {
      leavingRev = readParamsWithRev().rev;
    } catch {
      leavingRev = "";
    }
    projectHistory.set(localSource?.entry || DEFAULT_PATHS.entry, {
      undoStack,
      redoStack,
      currentSelection,
      lastRev: leavingRev,
    });
    restoreVideoName(next);
    const incomingFiles = next?.paths || DEFAULT_PATHS;
    const raw = next?.kind === "video" ? JSON.stringify(next.params) : fs.readFileSync(incomingFiles.params, "utf8");
    const params = JSON.parse(raw);
    validateProject(params);
    const currentDiskRev = computeRev(raw);
    const saved = projectHistory.get(next?.entry || DEFAULT_PATHS.entry);
    if (next && !skipRecent) {
      recordRecentProject(
        next.entry,
        params.project?.name || path.basename(next.entry),
        next.kind,
        {
          width: params.project?.width,
          height: params.project?.height,
          duration: params.project?.duration,
        }
      );
    } else if (!next) {
      writeSettings({ lastProjectPath: "" });
    }

    localSource = next;
    projectFiles = incomingFiles;
    projectEpoch = crypto.randomUUID();
    revSnapshots.clear();
    lastWrittenHtmlText = "";
    lastWrittenParamsText = "";

    rememberRev(currentDiskRev, params);
    // Invalidate saved undo/redo stack if the project was externally modified while away!
    const externallyModifiedWhileAway = Boolean(saved?.lastRev && saved.lastRev !== currentDiskRev);
    undoStack = externallyModifiedWhileAway ? [] : (saved?.undoStack || []);
    redoStack = externallyModifiedWhileAway ? [] : (saved?.redoStack || []);

    currentSelection = saved?.currentSelection || {
      itemId: params.components[0]?.id || null,
      itemKind: "component",
      time: Math.min(1.2, (params.project?.duration || 6) * 0.2),
    };

    setupWatcher();

    writeActiveProjectPointer();
    emit({ type: "project:switched", projectEpoch, reason });
  }

  function getSelectionPath() {
    if (localSource?.kind === "video") return "";
    return projectFiles.selection;
  }

  function getState() {
    const { params, rev } = readParamsWithRev();
    const index = buildAndSaveIndex(params);
    if (localSource?.kind === "html" && !fs.existsSync(projectFiles.selection)) {
      writeSelectionFile(params, currentSelection, rev);
    }
    const backups = localSource?.kind === "video" ? [] : listBackups();
    const settings = readSettings();
    return {
      params,
      rev,
      index,
      projectEpoch,
      projectDir: localSource?.kind === "video" ? path.dirname(localSource.entry) : projectFiles.directory,
      rendersDir,
      lastExportDir: settings.lastExportDir || rendersDir,
      localSource: localSource ? { path: localSource.entry, kind: localSource.kind } : null,
      selection: currentSelection,
      selectionPath: getSelectionPath(),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      rendering: Boolean(activeRender),
      hasBackup: backups.length > 0,
      backupCount: backups.length,
      recentProjects: settings.recentProjects,
      layout: settings.layout,
      packaged,
      transport,
    };
  }

  function getEnv() {
    return {
      packaged,
      transport,
      dataDir,
      rendersDir,
      ffmpeg: Boolean(ffmpegBin),
      ffprobe: Boolean(ffprobeBin),
      browser: Boolean(browserBin),
      browserName: browserBin ? path.basename(browserBin) : null,
    };
  }

  function wrapImportedHtml(rawCode, title = "粘贴动效预览") {
    const trimmed = String(rawCode || "").trim();
    const isFullDoc = /<!doctype|<html[\s>]/i.test(trimmed);
    if (isFullDoc) {
      return injectRuntime(trimmed, "./motion-lab-runtime.js");
    }
    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=1920, initial-scale=1">
  <title>${title.replace(/[<>&"]/g, "")}</title>
  <style>
    @font-face {
      font-family: "Noto Sans SC VF";
      src: url("./vendor/NotoSansSC-VF.ttf") format("truetype");
      font-weight: 100 900;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1920px;
      height: 1080px;
      overflow: hidden;
      background: #F7F5F0;
      font-family: "Noto Sans SC VF", system-ui, sans-serif;
    }
    [data-composition-id="main"] {
      position: relative;
      width: 1920px;
      height: 1080px;
      overflow: hidden;
    }
  </style>
  <script src="./vendor/gsap.min.js"></script>
</head>
<body>
  <main data-composition-id="main" data-start="0" data-width="1920" data-height="1080" data-fps="30" data-duration="6">
${trimmed}
  </main>
  <script src="./motion-lab-runtime.js"></script>
</body>
</html>
`;
  }

  function buildChildEnv() {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
    if (binDir) {
      const sep = process.platform === "win32" ? ";" : ":";
      env.PATH = `${binDir}${sep}${env.PATH || ""}`;
    }
    if (browserBin && !env.HYPERFRAMES_BROWSER_PATH) {
      env.HYPERFRAMES_BROWSER_PATH = browserBin;
    }
    return env;
  }

  function runLint() {
    if (localSource?.kind === "video") {
      return Promise.resolve({
        status: 400,
        data: { ok: false, error: "当前打开的是 MP4 成片，无需代码规范体检" },
      });
    }
    const targetFile = projectFiles.entry;
    if (!targetFile || !fs.existsSync(targetFile)) {
      return Promise.resolve({
        status: 400,
        data: { ok: false, error: "找不到可体检的 HTML 入口文件" },
      });
    }
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [hfMjsPath, "lint", targetFile, "--json"], {
        cwd: projectFiles.directory,
        env: buildChildEnv(),
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let errOut = "";
      child.stdout.on("data", (d) => (out += d.toString()));
      child.stderr.on("data", (d) => (errOut += d.toString()));
      child.on("close", (code) => {
        try {
          const parsed = JSON.parse(out);
          const scanned = Number(parsed.filesScanned ?? 0);
          const errs = Number(parsed.errorCount ?? 0);
          const realOk = code === 0 && parsed.ok === true && scanned > 0 && errs === 0;
          resolve({
            status: 200,
            data: {
              ...parsed,
              ok: realOk,
              exitCode: code,
              targetFile: path.basename(targetFile),
              error: realOk
                ? undefined
                : parsed.error || (scanned === 0 ? "未扫描到有效 HTML 文件" : errOut.trim() || undefined),
            },
          });
        } catch {
          resolve({
            status: 500,
            data: {
              ok: false,
              exitCode: code,
              filesScanned: 0,
              targetFile: path.basename(targetFile),
              raw: out,
              error: errOut.trim() || out.trim() || "体检执行失败",
            },
          });
        }
      });
    });
  }

  async function startRender(body = {}) {
    if (activeRender) return { status: 409, data: { error: "已有导出任务正在进行" } };
    if (!ffmpegBin) {
      return { status: 400, data: { error: "未检测到 FFmpeg，请检查离线运行组件" } };
    }

    const customOutput =
      typeof body?.outputPath === "string" && body.outputPath.trim()
        ? path.resolve(body.outputPath.trim())
        : null;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const filename = customOutput ? path.basename(customOutput) : `motion-lab-${stamp}.mp4`;
    const outPath = customOutput || path.join(rendersDir, filename);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    if (customOutput) writeSettings({ lastExportDir: path.dirname(customOutput) });

    const { project, components, audio, background } = readParams();
    const film = components[0];
    const mix = audio?.[0];
    const source = film?.params?.src;
    const directExport =
      project.mediaPlayback &&
      !background &&
      components.length === 1 &&
      film.kind === "video" &&
      film.locked &&
      film.start === 0 &&
      film.duration === project.duration &&
      audio?.length === 1 &&
      mix.locked &&
      mix.start === 0 &&
      mix.duration === project.duration &&
      mix.params.speed === 1 &&
      mix.params.volume === 1 &&
      mix.params.src === source &&
      typeof source === "string";

    const job = { filename, outPath, startedAt: Date.now(), child: null, cancelled: false };
    activeRender = job;
    emit({ type: "render:started", filename });

    const finishRender = (code, errDetail = "") => {
      if (job.cancelled) return;
      const ok = code === 0 && fs.existsSync(outPath);
      if (activeRender === job) activeRender = null;
      if (ok) {
        const sizeMb = Number((fs.statSync(outPath).size / 1024 / 1024).toFixed(2));
        const inRendersDir = isWithin(rendersDir, outPath);
        emit({
          type: "render:done",
          filename,
          filePath: outPath,
          exportDir: path.dirname(outPath),
          url: inRendersDir ? `/renders/${path.relative(rendersDir, outPath).replace(/\\/g, "/")}` : "",
          sizeMb,
        });
      } else {
        const cleanMsg = errDetail.trim().split(/\r?\n/).slice(-3).join(" ").slice(0, 200) || "导出失败";
        emit({ type: "render:error", code, message: cleanMsg });
      }
    };

    if (localSource?.kind === "video" || directExport) {
      const mediaPath =
        localSource?.kind === "video" ? localSource.entry : path.resolve(projectFiles.directory, source);
      fs.promises
        .copyFile(mediaPath, outPath)
        .then(() => finishRender(0))
        .catch((err) => finishRender(1, String(err)));
      return { status: 200, data: { started: true, filename, filePath: outPath } };
    }

    const { params: renderParams } = readParamsWithRev();
    syncMediaAttrsInHtml(renderParams);
    const cleanupSnap = () => {
      try {
        fs.rmSync(RENDER_SNAP_DIR, { recursive: true, force: true });
      } catch {
        // ignore
      }
    };

    try {
      cleanupSnap();
      fs.mkdirSync(RENDER_SNAP_DIR, { recursive: true });
      let html = injectRuntime(
        readPreviewSource().replaceAll("/ml-universal-runtime.js", "./motion-lab-runtime.js"),
        "./motion-lab-runtime.js"
      );
      // Ensure bare standalone HTML has a [data-composition-id] root and GSAP for deterministic HyperFrames export
      if (!/\bdata-composition-id\s*=/i.test(html)) {
        const w = Number(renderParams.project?.width) || 1920;
        const h = Number(renderParams.project?.height) || 1080;
        const fps = Number(renderParams.project?.fps) || 30;
        const dur = Number(renderParams.project?.duration) || 6;
        html = html.replace(
          /(<body\b[^>]*>)([\s\S]*?)(<\/body>)/i,
          `$1<main data-composition-id="main" data-start="0" data-width="${w}" data-height="${h}" data-fps="${fps}" data-duration="${dur}">$2</main>$3`
        );
      }
      if (!/<script\b[^>]*\bsrc\s*=\s*["'][^"']*gsap[^"']*["']/i.test(html)) {
        const gsapTag = `\n  <script src="./vendor/gsap.min.js"></script>\n`;
        if (/<\/head>/i.test(html)) {
          html = html.replace(/<\/head>/i, `${gsapTag}</head>`);
        } else {
          html = html.replace(/<script\b[^>]*motion-lab-runtime\.js/i, `${gsapTag}$&`);
        }
      }
      fs.writeFileSync(path.join(RENDER_SNAP_DIR, "index.html"), html, "utf8");
      fs.copyFileSync(projectFiles.params, path.join(RENDER_SNAP_DIR, "params.json"));
      const runtime = fs.existsSync(projectFiles.runtime) ? projectFiles.runtime : runtimeTemplatePath;
      fs.copyFileSync(runtime, path.join(RENDER_SNAP_DIR, "motion-lab-runtime.js"));

      const snapVendor = path.join(RENDER_SNAP_DIR, "vendor");
      fs.mkdirSync(snapVendor, { recursive: true });
      const projVendor = path.join(projectFiles.directory, "vendor");
      if (fs.existsSync(projVendor)) {
        for (const f of fs.readdirSync(projVendor)) {
          const srcF = path.join(projVendor, f);
          const dstF = path.join(snapVendor, f);
          if (fs.statSync(srcF).isFile() && !fs.existsSync(dstF)) {
            try { fs.linkSync(srcF, dstF); } catch { fs.copyFileSync(srcF, dstF); }
          }
        }
      }
      if (sharedFontPath && !fs.existsSync(path.join(snapVendor, "NotoSansSC-VF.ttf"))) {
        try { fs.linkSync(sharedFontPath, path.join(snapVendor, "NotoSansSC-VF.ttf")); }
        catch { fs.copyFileSync(sharedFontPath, path.join(snapVendor, "NotoSansSC-VF.ttf")); }
      }
      if (sharedGsapPath && !fs.existsSync(path.join(snapVendor, "gsap.min.js"))) {
        try { fs.linkSync(sharedGsapPath, path.join(snapVendor, "gsap.min.js")); }
        catch { fs.copyFileSync(sharedGsapPath, path.join(snapVendor, "gsap.min.js")); }
      }

      const linkType = process.platform === "win32" ? "junction" : "dir";
      for (const entry of fs.readdirSync(projectFiles.directory, { withFileTypes: true })) {
        if (
          entry.name.startsWith(".") ||
          ["index.html", "params.json", "motion-lab-runtime.js", "vendor", "node_modules"].includes(entry.name.toLowerCase())
        ) {
          continue;
        }
        const sourcePath = path.join(projectFiles.directory, entry.name);
        if (sourcePath === projectFiles.entry) continue;
        const snapPath = path.join(RENDER_SNAP_DIR, entry.name);
        if (entry.isDirectory()) {
          fs.symlinkSync(sourcePath, snapPath, linkType);
        } else if (entry.isFile()) {
          try { fs.linkSync(sourcePath, snapPath); } catch { fs.copyFileSync(sourcePath, snapPath); }
        }
      }
    } catch (err) {
      cleanupSnap();
      finishRender(1, `渲染快照准备失败: ${err.message || err}`);
      return { status: 200, data: { started: true, filename, filePath: outPath } };
    }

    const child = spawn(process.execPath, [hfMjsPath, "render", ".", "-o", outPath], {
      cwd: RENDER_SNAP_DIR,
      env: buildChildEnv(),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    job.child = child;

    let stderrTail = "";
    const handleChunk = (chunk, isErr = false) => {
      const text = chunk.toString();
      if (isErr) stderrTail = (stderrTail + text).slice(-2000);
      let pct = null;
      const hfLines = text.match(/@hf-progress\s+\{[^\n]+\}/g);
      if (hfLines && hfLines.length > 0) {
        try {
          const parsed = JSON.parse(hfLines[hfLines.length - 1].replace(/^@hf-progress\s+/, ""));
          if (typeof parsed.pct === "number") pct = Math.min(99, Math.round(parsed.pct));
        } catch {
          // ignore
        }
      }
      if (pct === null) {
        const match = text.match(/(\d{1,3})%/);
        if (match) pct = Math.min(99, Number(match[1]));
      }
      emit({
        type: "render:progress",
        percent: pct,
        line: text.trim().split(/\r?\n/).pop() || "",
      });
    };

    child.stdout.on("data", (d) => handleChunk(d, false));
    child.stderr.on("data", (d) => handleChunk(d, true));

    child.once("error", (err) => {
      cleanupSnap();
      finishRender(1, String(err));
    });
    child.once("close", (code) => {
      cleanupSnap();
      finishRender(code, stderrTail);
    });

    return { status: 200, data: { started: true, filename, filePath: outPath } };
  }

  async function invoke(action, body = {}, meta = {}) {
    if (meta?.projectEpoch && meta.projectEpoch !== projectEpoch) {
      return { status: 409, data: { error: "工程已切换，请刷新后再试" } };
    }
    if (
      MUTATING_ACTIONS.has(action) &&
      localSource?.kind === "video" &&
      !VIDEO_ALLOWED_ACTIONS.has(action)
    ) {
      return { status: 400, data: { error: "当前打开的是成片" } };
    }

    try {
      switch (action) {
        case "env":
          return { status: 200, data: getEnv() };
        case "settings:get":
          return { status: 200, data: readSettings() };
        case "settings:patch": {
          const patch = {};
          if (body?.layout && typeof body.layout === "object") patch.layout = body.layout;
          if (typeof body?.lastExportDir === "string") patch.lastExportDir = body.lastExportDir;
          if (body?.theme === "light" || body?.theme === "dark") patch.theme = body.theme;
          return { status: 200, data: writeSettings(patch) };
        }
        case "state": {
          const data = { ...getState(), startupNotice };
          startupNotice = "";
          return { status: 200, data };
        }
        case "projects:list":
          return { status: 200, data: listAllProjects() };
        case "projects:rename": {
          const entryInput = typeof body?.entryPath === "string" ? body.entryPath.trim() : "";
          const nextName = typeof body?.name === "string" ? body.name.trim() : "";
          if (!entryInput || !nextName) {
            return { status: 400, data: { error: "请填写有效的项目名称" } };
          }
          const canonical = safeRealpath(entryInput);
          const currentEntry = safeRealpath(localSource?.entry || DEFAULT_PATHS.entry);
          const isCurrent = samePath(canonical, currentEntry);
          const ext = path.extname(canonical).toLowerCase();

          if (ext === ".mp4") {
            if (isCurrent && localSource?.params?.project) {
              localSource.params.project.name = nextName;
              const liveState = getState();
              emit({
                type: "params:updated",
                source: "gui",
                params: liveState.params,
                rev: liveState.rev,
                index: liveState.index,
                canUndo: false,
                canRedo: false,
              });
            }
          } else if (fs.existsSync(canonical)) {
            const targetParamsPath = resolveParamsFileForEntry(canonical);
            if (targetParamsPath && fs.existsSync(targetParamsPath)) {
              try {
                const raw = fs.readFileSync(targetParamsPath, "utf-8");
                const parsed = JSON.parse(raw);
                parsed.project = { ...(parsed.project || {}), name: nextName };
                if (isCurrent) {
                  const written = writeParamsToDisk(parsed, parsed.version || 1);
                  emit({
                    type: "params:updated",
                    source: "gui",
                    params: written.params,
                    rev: written.rev,
                    index: written.index,
                    canUndo: undoStack.length > 0,
                    canRedo: redoStack.length > 0,
                  });
                } else {
                  parsed.version = (parsed.version || 1) + 1;
                  fs.writeFileSync(targetParamsPath, JSON.stringify(parsed, null, 2) + "\n", "utf-8");
                }
              } catch {
                return { status: 500, data: { error: "无法更新项目 params.json 名称" } };
              }
            }
          }

          const cur = readSettings();
          let matchedRecent = false;
          const updatedRecent = (cur.recentProjects || []).map((item) => {
            if (samePath(safeRealpath(item.path), canonical)) {
              matchedRecent = true;
              return { ...item, name: nextName };
            }
            return item;
          });
          if (!matchedRecent && ext === ".mp4") {
            updatedRecent.unshift({
              path: canonical,
              name: nextName,
              kind: "video",
              openedAt: new Date().toISOString(),
            });
          }
          const savedSettings = writeSettings({ recentProjects: updatedRecent.slice(0, 24) });
          if (isCurrent) {
            writeActiveProjectPointer();
          }
          return {
            status: 200,
            data: { ok: true, recentProjects: savedSettings.recentProjects, ...listAllProjects() },
          };
        }
        case "projects:remove": {
          const entryInput = typeof body?.entryPath === "string" ? body.entryPath.trim() : "";
          if (!entryInput) return { status: 400, data: { error: "缺少项目路径" } };
          const canonical = safeRealpath(entryInput);
          if (samePath(canonical, safeRealpath(DEFAULT_PATHS.entry))) {
            return { status: 400, data: { error: "内置示例工程不可从列表移除" } };
          }
          const currentEntry = safeRealpath(localSource?.entry || DEFAULT_PATHS.entry);
          const isCurrent = samePath(canonical, currentEntry);
          if (isCurrent && activeRender) {
            return { status: 409, data: { error: "当前项目正在导出，请等待或取消导出后再移除" } };
          }
          const cur = readSettings();
          const nextRecent = (cur.recentProjects || []).filter(
            (item) => !samePath(safeRealpath(item.path), canonical)
          );
          const dismissed = Array.from(
            new Set([...(cur.dismissedProjects || []), canonical])
          );
          const nextLast = samePath(safeRealpath(cur.lastProjectPath || ""), canonical)
            ? ""
            : cur.lastProjectPath;
          const savedSettings = writeSettings({
            recentProjects: nextRecent,
            dismissedProjects: dismissed,
            lastProjectPath: nextLast,
          });
          if (isCurrent) {
            switchProject(null, { skipRecent: true, reason: "removed" });
          }
          return {
            status: 200,
            data: {
              ok: true,
              removedCurrent: isCurrent,
              recentProjects: savedSettings.recentProjects,
              ...listAllProjects(),
            },
          };
        }
        case "refresh": {
          if (localSource?.kind === "video") {
            return { status: 200, data: refreshVideo() };
          }
          return { status: 200, data: getState() };
        }
        case "local-source": {
          if (activeRender) return { status: 409, data: { error: "请等待当前导出结束" } };
          try {
            let next = body?.useDefault ? null : getLocalSource(body?.path, { ffprobeBin });
            if (next?.entry === DEFAULT_PATHS.entry) next = null;
            if (next?.entry === localSource?.entry) return { status: 200, data: { ok: true, unchanged: true } };
            if (next?.kind === "html") {
              fs.mkdirSync(next.paths.meta, { recursive: true });
              if (!fs.existsSync(next.paths.params)) {
                fs.writeFileSync(next.paths.params, JSON.stringify(next.params, null, 2) + "\n", { flag: "wx" });
              }
              if (!fs.existsSync(next.paths.defaults)) {
                fs.writeFileSync(next.paths.defaults, JSON.stringify(next.params, null, 2) + "\n", { flag: "wx" });
              }
            }
            switchProject(next);
            return { status: 200, data: { ok: true } };
          } catch (err) {
            return {
              status: 400,
              data: { error: err instanceof SyntaxError ? "params.json 格式有误" : err.message },
            };
          }
        }
        case "sync-discovered": {
          const { params: discovered, annotations } = body || {};
          if (!discovered || !Array.isArray(discovered.components)) {
            return { status: 400, data: { error: "Invalid discovered params" } };
          }
          if (localSource) {
            if (Array.isArray(annotations) && annotations.length) {
              fs.mkdirSync(projectFiles.meta, { recursive: true });
              fs.writeFileSync(projectFiles.annotations, JSON.stringify(annotations), "utf8");
            }
          } else {
            const html = fs.readFileSync(projectFiles.entry, "utf8");
            const annotated = applyHtmlAnnotations(html, annotations);
            if (annotated !== html) writeIndexHtmlQuietly(annotated);
          }

          const lineMap = scanSourceLines();
          validateProject(discovered);
          const annotatedParams = {
            ...discovered,
            version: 1,
            components: discovered.components.map((c) => ({ ...c, line: lineMap[c.id] || c.line || 1 })),
          };

          undoStack = [];
          redoStack = [];
          const serialized = JSON.stringify(annotatedParams, null, 2) + "\n";
          const rev = computeRev(serialized);
          lastWrittenParamsText = serialized;
          fs.writeFileSync(projectFiles.params, serialized, "utf-8");
          fs.writeFileSync(projectFiles.defaults, serialized, "utf-8");
          const parsed = JSON.parse(serialized);
          rememberRev(rev, parsed);
          const index = buildAndSaveIndex(parsed);
          const first = parsed.components[0];
          currentSelection = {
            itemId: first ? first.id : null,
            itemKind: first ? "component" : "background",
            time: Math.min(0.6, (parsed.project?.duration || 6) * 0.2),
          };
          writeSelectionFile(parsed, currentSelection, rev);
          writeActiveProjectPointer();
          const backups = listBackups();
          const payload = {
            type: "params:updated",
            source: "discover",
            params: parsed,
            rev,
            index,
            canUndo: false,
            canRedo: false,
          };
          emit(payload);
          return { status: 200, data: { ...payload, hasBackup: backups.length > 0, backupCount: backups.length } };
        }
        case "import-html": {
          if (activeRender) return { status: 409, data: { error: "请等待当前导出结束" } };
          const { html, name } = body || {};
          if (!html || typeof html !== "string" || !html.trim()) {
            return { status: 400, data: { error: "请粘贴 HTML / GSAP 代码" } };
          }
          const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
          const dir = fs.mkdtempSync(path.join(SCRATCH_PROJECTS_DIR, "paste-" + stamp + "-"));
          fs.mkdirSync(path.join(dir, "vendor"), { recursive: true });
          fs.mkdirSync(path.join(dir, ".motion-lab"), { recursive: true });

          const title = (name || `粘贴预览 ${stamp.slice(11).replace(/-/g, ":")}`).trim();
          const nextHtml = wrapImportedHtml(html, title);
          const entryPath = path.join(dir, "index.html");
          fs.writeFileSync(entryPath, nextHtml, "utf-8");
          if (fs.existsSync(runtimeTemplatePath)) {
            fs.copyFileSync(runtimeTemplatePath, path.join(dir, "motion-lab-runtime.js"));
          }
          if (sharedGsapPath) {
            fs.copyFileSync(sharedGsapPath, path.join(dir, "vendor", "gsap.min.js"));
          }

          const placeholder = {
            version: 1,
            project: { name: title, compositionId: "main", width: 1920, height: 1080, fps: 30, duration: 6, mediaPlayback: false },
            background: null,
            scenes: [{ id: "scene-main", label: "主画面", start: 0, duration: 6 }],
            components: [],
            audio: [],
          };
          fs.writeFileSync(path.join(dir, "params.json"), JSON.stringify(placeholder, null, 2) + "\n", "utf-8");
          const next = getLocalSource(entryPath, { ffprobeBin });
          switchProject(next);
          return { status: 200, data: { ok: true, path: entryPath } };
        }
        case "new-project": {
          if (activeRender) return { status: 409, data: { error: "请等待当前导出结束" } };
          const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
          let targetDir;
          if (body?.directory) {
            let resolved = path.resolve(body.directory);
            if (body?.createInParent) {
              try {
                if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
                  resolved = path.dirname(resolved);
                }
              } catch {
                // ignore
              }
              // Always create a brand-new unique subfolder inside the chosen parent folder (never overwrite!)
              let candidate = path.join(resolved, `motion-lab-${stamp}`);
              let suffix = 2;
              while (fs.existsSync(candidate)) {
                candidate = path.join(resolved, `motion-lab-${stamp}-${suffix}`);
                suffix += 1;
              }
              targetDir = candidate;
            } else {
              // Direct directory specified: strictly refuse if directory already contains any files!
              if (fs.existsSync(resolved)) {
                const entries = fs.readdirSync(resolved);
                if (entries.length > 0) {
                  return {
                    status: 409,
                    data: { error: "所选目录非空（已有文件），为防止覆盖现有工程已阻止创建；请选择空目录" },
                  };
                }
              }
              targetDir = resolved;
            }
          } else {
            let candidate = path.join(dataDir, "projects", `project-${stamp}`);
            let suffix = 2;
            while (fs.existsSync(candidate)) {
              candidate = path.join(dataDir, "projects", `project-${stamp}-${suffix}`);
              suffix += 1;
            }
            targetDir = candidate;
          }
          if (demoTemplateDir && fs.existsSync(demoTemplateDir)) {
            copyDirRecursive(demoTemplateDir, targetDir);
          } else {
            fs.mkdirSync(targetDir, { recursive: true });
          }
          if (fs.existsSync(runtimeTemplatePath)) {
            fs.copyFileSync(runtimeTemplatePath, path.join(targetDir, "motion-lab-runtime.js"));
          }
          if (sharedGsapPath) {
            fs.mkdirSync(path.join(targetDir, "vendor"), { recursive: true });
            fs.copyFileSync(sharedGsapPath, path.join(targetDir, "vendor", "gsap.min.js"));
          }
          const nowLocal = new Date();
          const hhmm = `${String(nowLocal.getHours()).padStart(2, "0")}:${String(nowLocal.getMinutes()).padStart(2, "0")}`;
          const customName =
            typeof body?.name === "string" && body.name.trim()
              ? body.name.trim()
              : `新项目 ${hhmm}`;
          const newParamsPath = path.join(targetDir, "params.json");
          if (fs.existsSync(newParamsPath)) {
            try {
              const pObj = JSON.parse(fs.readFileSync(newParamsPath, "utf-8"));
              pObj.project = { ...(pObj.project || {}), name: customName };
              fs.writeFileSync(newParamsPath, JSON.stringify(pObj, null, 2) + "\n", "utf-8");
            } catch {
              // keep template default
            }
          }
          const next = getLocalSource(targetDir, { ffprobeBin });
          fs.mkdirSync(next.paths.meta, { recursive: true });
          fs.copyFileSync(newParamsPath, next.paths.defaults);
          switchProject(next);
          return { status: 200, data: { ok: true, path: next.entry, directory: targetDir, name: customName } };
        }
        case "params:patch": {
          const { target, id, patch, baseRev } = body || {};
          if (!target || !id || !patch || typeof patch !== "object") {
            return { status: 400, data: { error: "Invalid patch payload" } };
          }
          const { params: current, rev: currentRev } = readParamsWithRev();
          let mergedExternal = false;

          if (baseRev && baseRev !== currentRev) {
            const baseSnap = revSnapshots.get(baseRev);
            if (!baseSnap) {
              return {
                status: 409,
                data: {
                  conflict: true,
                  error: "工程已被外部更新，请刷新最新状态后再改",
                  params: current,
                  rev: currentRev,
                  index: buildAndSaveIndex(current),
                },
              };
            }
            const conflicts = detectSameFieldConflicts(baseSnap, current, target, id, patch);
            if (conflicts.length > 0) {
              return {
                status: 409,
                data: {
                  conflict: true,
                  changedFields: conflicts,
                  error: `字段冲突 (${conflicts.join(", ")})，已保留外部最新修改`,
                  params: current,
                  rev: currentRev,
                  index: buildAndSaveIndex(current),
                },
              };
            }
            mergedExternal = true;
          }

          const applied = applyScopedPatch(current, target, id, patch);
          if (!applied) return { status: 404, data: { error: "Target entity not found" } };

          const undoEntry = { kind: "patch", target, id, before: applied.before, after: applied.after };
          const { params, rev, index } = saveParams(applied.next, { recordUndo: true, undoEntry });
          const payload = {
            type: "params:updated",
            source: "gui",
            mergedExternal,
            params,
            rev,
            index,
            canUndo: undoStack.length > 0,
            canRedo: redoStack.length > 0,
          };
          emit(payload);
          return { status: 200, data: payload };
        }
        case "params:put": {
          const { params: nextParams, expectedVersion, expectedRev } = body || {};
          if (!nextParams || !Array.isArray(nextParams.components)) {
            return { status: 400, data: { error: "Invalid params payload" } };
          }
          const { params: current, rev: currentRev } = readParamsWithRev();
          if (
            (typeof expectedRev === "string" && expectedRev && expectedRev !== currentRev) ||
            (typeof expectedVersion === "number" && current.version && expectedVersion !== current.version)
          ) {
            return {
              status: 409,
              data: {
                conflict: true,
                error: "Version conflict: file updated externally",
                params: current,
                rev: currentRev,
                index: buildAndSaveIndex(current),
              },
            };
          }
          const { params, rev, index } = saveParams(nextParams, { recordUndo: true });
          const payload = {
            type: "params:updated",
            source: "gui",
            params,
            rev,
            index,
            canUndo: undoStack.length > 0,
            canRedo: redoStack.length > 0,
          };
          emit(payload);
          return { status: 200, data: payload };
        }
        case "reset-item": {
          const { itemId } = body || {};
          if (!itemId) return { status: 400, data: { error: "Missing itemId" } };
          const current = readParams();
          const defaults = ensureDefaultsSnapshot(current);

          let target = null;
          let defaultEntity = null;
          if (defaults.background && defaults.background.id === itemId) {
            target = "background";
            defaultEntity = defaults.background;
          } else {
            const defComp = defaults.components.find((c) => c.id === itemId);
            const defAudio = (defaults.audio || []).find((a) => a.id === itemId);
            if (defComp) {
              target = "component";
              defaultEntity = defComp;
            } else if (defAudio) {
              target = "audio";
              defaultEntity = defAudio;
            } else {
              return { status: 404, data: { error: "Default not found for item" } };
            }
          }

          const entity = findEntityInParams(current, target, itemId);
          if (!entity) return { status: 404, data: { error: "图层已不存在" } };
          const resetParams = structuredClone(defaultEntity.params);
          for (const key of ["mediaStart", "muted"]) {
            if (key in entity.params && !(key in resetParams)) resetParams[key] = undefined;
          }
          const resetPatch = {
            ...(target !== "background" ? { start: defaultEntity.start, duration: defaultEntity.duration } : {}),
            params: resetParams,
          };
          const applied = applyScopedPatch(current, target, itemId, resetPatch);
          if (!applied) return { status: 404, data: { error: "Item not found" } };

          const undoEntry = { kind: "patch", target, id: itemId, before: applied.before, after: applied.after };
          const { params, rev, index } = saveParams(applied.next, { recordUndo: true, undoEntry });
          const payload = {
            type: "params:updated",
            source: "reset",
            params,
            rev,
            index,
            canUndo: undoStack.length > 0,
            canRedo: redoStack.length > 0,
          };
          emit(payload);
          return { status: 200, data: payload };
        }
        case "upload": {
          const { filename, dataUrl } = body || {};
          if (!filename || typeof dataUrl !== "string") {
            return { status: 400, data: { error: "Missing filename or dataUrl" } };
          }
          const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
          if (!match) return { status: 400, data: { error: "Only PNG/JPG/WebP images supported" } };
          const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
          const base =
            path.basename(filename, path.extname(filename)).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "asset";
          const safeName = `${base}-${Date.now().toString(36)}.${ext}`;
          fs.mkdirSync(projectFiles.assets, { recursive: true });
          const dest = path.join(projectFiles.assets, safeName);
          fs.writeFileSync(dest, Buffer.from(match[2], "base64"));
          return { status: 200, data: { ok: true, path: `./assets/${safeName}`, filename: safeName } };
        }
        case "undo": {
          if (undoStack.length === 0) return { status: 400, data: { error: "没有可撤销的操作" } };
          const { params: current, rev: currentRev } = readParamsWithRev();
          const entry = undoStack[undoStack.length - 1];
          let nextParams;
          if (entry.kind === "patch") {
            const conflicts = detectUndoRedoConflicts(current, entry.target, entry.id, entry.after);
            if (conflicts.length > 0) {
              undoStack.pop();
              return {
                status: 409,
                data: {
                  conflict: true,
                  changedFields: conflicts,
                  error: `撤销已阻止：${conflicts.join(", ")} 已被外部修改，已保留外部最新内容`,
                  params: current,
                  rev: currentRev,
                  index: buildAndSaveIndex(current),
                  canUndo: undoStack.length > 0,
                  canRedo: redoStack.length > 0,
                },
              };
            }
            const applied = applyScopedPatch(current, entry.target, entry.id, entry.before);
            if (!applied) {
              undoStack.pop();
              return {
                status: 409,
                data: {
                  conflict: true,
                  error: "目标组件已不存在，无法撤销",
                  params: current,
                  rev: currentRev,
                  index: buildAndSaveIndex(current),
                  canUndo: undoStack.length > 0,
                  canRedo: redoStack.length > 0,
                },
              };
            }
            nextParams = applied.next;
          } else {
            if (entry.afterRev && entry.afterRev !== currentRev) {
              undoStack.pop();
              return {
                status: 409,
                data: {
                  conflict: true,
                  error: "撤销已阻止：参数文件已被外部修改，已保留外部最新内容",
                  params: current,
                  rev: currentRev,
                  index: buildAndSaveIndex(current),
                  canUndo: undoStack.length > 0,
                  canRedo: redoStack.length > 0,
                },
              };
            }
            nextParams = entry.before || entry;
          }
          const { params, rev, index } = saveParams(nextParams, { recordUndo: false });
          undoStack.pop();
          redoStack.push(entry.kind === "patch" ? entry : { kind: "full", before: current, afterRev: rev });
          const payload = {
            type: "params:updated",
            source: "undo",
            params,
            rev,
            index,
            canUndo: undoStack.length > 0,
            canRedo: redoStack.length > 0,
          };
          emit(payload);
          return { status: 200, data: payload };
        }
        case "redo": {
          if (redoStack.length === 0) return { status: 400, data: { error: "没有可重做的操作" } };
          const { params: current, rev: currentRev } = readParamsWithRev();
          const entry = redoStack[redoStack.length - 1];
          let nextParams;
          if (entry.kind === "patch") {
            const conflicts = detectUndoRedoConflicts(current, entry.target, entry.id, entry.before);
            if (conflicts.length > 0) {
              redoStack.pop();
              return {
                status: 409,
                data: {
                  conflict: true,
                  changedFields: conflicts,
                  error: `重做已阻止：${conflicts.join(", ")} 已被外部修改，已保留外部最新内容`,
                  params: current,
                  rev: currentRev,
                  index: buildAndSaveIndex(current),
                  canUndo: undoStack.length > 0,
                  canRedo: redoStack.length > 0,
                },
              };
            }
            const applied = applyScopedPatch(current, entry.target, entry.id, entry.after);
            if (!applied) {
              redoStack.pop();
              return {
                status: 409,
                data: {
                  conflict: true,
                  error: "目标组件已不存在，无法重做",
                  params: current,
                  rev: currentRev,
                  index: buildAndSaveIndex(current),
                  canUndo: undoStack.length > 0,
                  canRedo: redoStack.length > 0,
                },
              };
            }
            nextParams = applied.next;
          } else {
            if (entry.afterRev && entry.afterRev !== currentRev) {
              redoStack.pop();
              return {
                status: 409,
                data: {
                  conflict: true,
                  error: "重做已阻止：参数文件已被外部修改，已保留外部最新内容",
                  params: current,
                  rev: currentRev,
                  index: buildAndSaveIndex(current),
                  canUndo: undoStack.length > 0,
                  canRedo: redoStack.length > 0,
                },
              };
            }
            nextParams = entry.before || entry;
          }
          const { params, rev, index } = saveParams(nextParams, { recordUndo: false });
          redoStack.pop();
          undoStack.push(entry.kind === "patch" ? entry : { kind: "full", before: current, afterRev: rev });
          const payload = {
            type: "params:updated",
            source: "redo",
            params,
            rev,
            index,
            canUndo: undoStack.length > 0,
            canRedo: redoStack.length > 0,
          };
          emit(payload);
          return { status: 200, data: payload };
        }
        case "selection": {
          const { itemId, itemKind, time } = body || {};
          currentSelection = {
            itemId: itemId ?? currentSelection.itemId,
            itemKind: itemKind ?? currentSelection.itemKind,
            time: typeof time === "number" ? time : currentSelection.time,
          };
          const { params, rev } = readParamsWithRev();
          const written = writeSelectionFile(params, currentSelection, rev);
          return { status: 200, data: { ok: true, selection: written, path: getSelectionPath() } };
        }
        case "lint":
          return await runLint();
        case "render:start":
          return await startRender(body);
        case "render:cancel": {
          if (!activeRender) return { status: 200, data: { ok: true, cancelled: false } };
          const job = activeRender;
          job.cancelled = true;
          if (job.child) killProcessTree(job.child);
          activeRender = null;
          try {
            fs.rmSync(RENDER_SNAP_DIR, { recursive: true, force: true });
          } catch {
            // ignore
          }
          emit({ type: "render:cancelled", filename: job.filename });
          return { status: 200, data: { ok: true, cancelled: true } };
        }
        default:
          return { status: 404, data: { error: `Unknown action: ${action}` } };
      }
    } catch (err) {
      return { status: 500, data: { error: String(err?.message || err) } };
    }
  }

  // Restore last opened project if it still exists on disk (desktop & web parity)
  {
    const saved = readSettings();
    if (saved.lastProjectPath && fs.existsSync(saved.lastProjectPath)) {
      try {
        const last = getLocalSource(saved.lastProjectPath, { ffprobeBin });
        if (last && last.entry !== DEFAULT_PATHS.entry) {
          if (last.kind === "html") {
            fs.mkdirSync(last.paths.meta, { recursive: true });
            if (!fs.existsSync(last.paths.params)) {
              fs.writeFileSync(last.paths.params, JSON.stringify(last.params, null, 2) + "\n", { flag: "wx" });
            }
          }
          restoreVideoName(last);
          localSource = last;
          projectFiles = last.paths || DEFAULT_PATHS;
        }
      } catch {
        startupNotice = "上次工程加载失败，已打开示例工程。请检查原工程参数和素材";
      }
    }
  }

  // Initial sync
  {
    const { params: initialParams, rev: initialRev } = readParamsWithRev();
    if (localSource?.kind !== "video") {
      ensureDefaultsSnapshot(initialParams);
      syncMediaAttrsInHtml(initialParams);
      buildAndSaveIndex(initialParams);
    }
    currentSelection = {
      itemId: initialParams.components?.[0]?.id || null,
      itemKind: "component",
      time: Math.min(1.2, (initialParams.project?.duration || 6) * 0.2),
    };
    writeSelectionFile(initialParams, currentSelection, initialRev);
  }

  setupWatcher();

  writeActiveProjectPointer();

  async function close() {
    teardownWatcher();
    if (activeRender?.child) {
      activeRender.cancelled = true;
      killProcessTree(activeRender.child);
      activeRender = null;
    }
    try {
      fs.rmSync(RENDER_SNAP_DIR, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  return {
    dataDir,
    rendersDir,
    distDir,
    sharedFontPath,
    sharedGsapPath,
    runtimeTemplatePath,
    getProjectEpoch: () => projectEpoch,
    setListeningPort: (p) => {
      listeningPort = p;
      writeActiveProjectPointer();
    },
    onEvent: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getState,
    getSettings: readSettings,
    getEnv,
    getPreviewHtml,
    resolveStageResource,
    invoke,
    close,
  };
}
