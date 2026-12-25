import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, protocol, shell } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createMotionLabEngine, getMimeType } from "../server/engine.mjs";
import { isWithin } from "../server/local-source.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");

const APP_ORIGIN = "ml-app://host";
const STAGE_ORIGIN = "ml-stage://host";

// Must be called BEFORE app.whenReady() so Chromium grants fetch, streaming Range 206, storage & secure-context APIs
protocol.registerSchemesAsPrivileged([
  {
    scheme: "ml-app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
  {
    scheme: "ml-stage",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow = null;
let engine = null;
let shuttingDown = false;

// Enforce single instance (bypass during automated isolated self-test runs)
if (!process.env.MOTION_LAB_SELFTEST_OUT) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on("second-instance", () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  }
}

function getIconPath() {
  const candidates = [
    path.join(process.resourcesPath || "", "icon.ico"),
    path.join(APP_ROOT, "build-resources", "icon.ico"),
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

function isMainFrame(event) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.senderFrame === mainWindow.webContents.mainFrame);
}

function getTitleBarOverlay(theme) {
  return theme === "dark"
    ? { color: "#161513", symbolColor: "#d6d1c7", height: 42 }
    : { color: "#faf9f5", symbolColor: "#4a4740", height: 42 };
}

/**
 * Streams a local file with full HTTP Range (206 Partial Content) support for <video> and <audio> scrubbing.
 */
async function serveLocalFile(request, filePath, { mime, cache = "no-store", cors = false } = {}) {
  let stat;
  try {
    stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return new Response("Not Found", { status: 404 });
  } catch {
    return new Response("Not Found", { status: 404 });
  }

  const size = stat.size;
  const headers = new Headers();
  headers.set("Content-Type", mime || getMimeType(filePath));
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", cache);
  if (cors) {
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  }

  if (request.method === "HEAD") {
    headers.set("Content-Length", String(size));
    return new Response(null, { status: 200, headers });
  }

  const rangeHeader = request.headers.get("range");
  if (rangeHeader && rangeHeader.startsWith("bytes=") && size > 0) {
    const firstRange = rangeHeader.slice(6).split(",")[0].trim();
    const dashIdx = firstRange.indexOf("-");
    if (dashIdx < 0) {
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    const rawStart = firstRange.slice(0, dashIdx).trim();
    const rawEnd = firstRange.slice(dashIdx + 1).trim();
    let start;
    let end;
    if (rawStart === "") {
      const suffix = Number(rawEnd);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        headers.set("Content-Range", `bytes */${size}`);
        return new Response(null, { status: 416, headers });
      }
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number(rawStart);
      end = rawEnd === "" ? size - 1 : Math.min(size - 1, Number(rawEnd));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || start > end) {
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }

    const chunkSize = end - start + 1;
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on("error", () => {});
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(chunkSize));
    return new Response(Readable.toWeb(stream), { status: 206, headers });
  }

  headers.set("Content-Length", String(size));
  if (size === 0) {
    return new Response(new Uint8Array(0), { status: 200, headers });
  }
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {});
  return new Response(Readable.toWeb(stream), { status: 200, headers });
}

function registerProtocols() {
  // Editor UI shell protocol (ml-app://host/...)
  protocol.handle("ml-app", async (request) => {
    try {
      const parsed = new URL(request.url);
      let decoded;
      try {
        decoded = decodeURIComponent(parsed.pathname);
      } catch {
        return new Response("Bad Request", { status: 400 });
      }

      if (decoded === "/fonts/NotoSansSC-VF.ttf" && engine?.sharedFontPath) {
        return await serveLocalFile(request, engine.sharedFontPath, {
          mime: "font/ttf",
          cache: "public, max-age=86400",
        });
      }

      const distDir = engine.distDir;
      const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
      const candidate = path.resolve(distDir, rel);
      if (isWithin(distDir, candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const isHashedAsset = decoded.startsWith("/assets/");
        return await serveLocalFile(request, candidate, {
          cache: isHashedAsset ? "public, max-age=31536000, immutable" : "no-store",
        });
      }

      if (!path.extname(rel)) {
        const fallback = path.join(distDir, "index.html");
        if (fs.existsSync(fallback)) {
          return await serveLocalFile(request, fallback, { mime: "text/html; charset=utf-8", cache: "no-store" });
        }
      }
      return new Response("Not Found", { status: 404 });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  });

  // Preview stage & active project assets protocol (ml-stage://host/...) — distinct origin from ml-app://!
  protocol.handle("ml-stage", async (request) => {
    try {
      const parsed = new URL(request.url);
      const resource = engine.resolveStageResource(parsed.pathname);
      if (resource.kind === "not-found") {
        return new Response("Not Found", { status: 404 });
      }
      if (resource.kind === "memory") {
        return new Response(resource.body, {
          status: 200,
          headers: {
            "Content-Type": resource.mime,
            "Cache-Control": resource.cache || "no-store",
            "Access-Control-Allow-Origin": "*",
            "Cross-Origin-Resource-Policy": "cross-origin",
          },
        });
      }
      return await serveLocalFile(request, resource.filePath, {
        mime: resource.mime,
        cache: resource.cache || "no-store",
        cors: true,
      });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  });
}

function registerIpc() {
  ipcMain.handle("ml:invoke", async (event, action, payload, projectEpoch) => {
    if (!isMainFrame(event)) {
      return { status: 403, data: { error: "未授权的本地控制请求" } };
    }
    return await engine.invoke(String(action || ""), payload || {}, {
      projectEpoch: typeof projectEpoch === "string" && projectEpoch ? projectEpoch : undefined,
    });
  });

  ipcMain.handle("ml:pick-folder", async (event) => {
    if (!isMainFrame(event) || !mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "打开已有 Motion Lab 工程目录",
      buttonLabel: "打开工程",
      properties: ["openDirectory"],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle("ml:pick-new-project-folder", async (event) => {
    if (!isMainFrame(event) || !mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "选择新工程存放目录（将自动创建独立子目录，不会覆盖原文件）",
      buttonLabel: "在此新建工程",
      properties: ["openDirectory", "createDirectory"],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle("ml:pick-file", async (event) => {
    if (!isMainFrame(event) || !mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "选择 HTML 工程或 MP4 成片",
      properties: ["openFile"],
      filters: [
        { name: "Motion Lab 支持的文件", extensions: ["html", "htm", "mp4"] },
        { name: "HTML 动效", extensions: ["html", "htm"] },
        { name: "MP4 视频", extensions: ["mp4"] },
      ],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle("ml:pick-save-mp4", async (event, defaultFilename) => {
    if (!isMainFrame(event) || !mainWindow) return null;
    const defaultDir =
      engine?.getSettings?.().lastExportDir ||
      engine?.rendersDir ||
      path.join(os.homedir(), "Documents", "MotionLab");
    fs.mkdirSync(defaultDir, { recursive: true });
    const res = await dialog.showSaveDialog(mainWindow, {
      title: "导出 MP4 成片",
      defaultPath: path.join(defaultDir, defaultFilename || "motion-lab-export.mp4"),
      filters: [{ name: "MP4 视频", extensions: ["mp4"] }],
    });
    return res.canceled ? null : res.filePath || null;
  });

  ipcMain.handle("ml:reveal-in-folder", async (event, filePath) => {
    if (!isMainFrame(event)) return;
    if (typeof filePath === "string" && filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });

  ipcMain.handle("ml:open-path", async (event, dirPath) => {
    if (!isMainFrame(event)) return;
    if (typeof dirPath === "string" && dirPath) {
      fs.mkdirSync(dirPath, { recursive: true });
      await shell.openPath(dirPath);
    }
  });

  ipcMain.handle("ml:copy-text", (event, text) => {
    if (!isMainFrame(event)) return { ok: false };
    try {
      clipboard.writeText(String(text ?? ""));
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle("ml:set-theme", (event, nextTheme) => {
    if (!isMainFrame(event) || !mainWindow || mainWindow.isDestroyed()) return;
    const t = nextTheme === "dark" ? "dark" : "light";
    try {
      mainWindow.setTitleBarOverlay(getTitleBarOverlay(t));
    } catch {
      // platform without overlay support
    }
    try {
      mainWindow.setBackgroundColor(t === "dark" ? "#161513" : "#faf9f5");
    } catch {
      // ignore
    }
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSelfTestIfRequested(consoleErrors) {
  const outPath = process.env.MOTION_LAB_SELFTEST_OUT;
  if (!outPath || !mainWindow || !engine) return;

  const report = { ok: false, consoleErrors };
  try {
    const waitForStageFrame = async (timeoutMs = 10000, requireTimeline = true) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const child = mainWindow.webContents.mainFrame.frames.find((f) => f.url.startsWith(`${STAGE_ORIGIN}/`));
        if (child) {
          try {
            const ready = await child.executeJavaScript(
              requireTimeline
                ? "Boolean(document.readyState === 'complete' && window.__timelines && window.__timelines.main)"
                : "Boolean(document.readyState === 'complete' && document.body && document.body.children.length > 0)"
            );
            if (ready) return child;
          } catch {
            // still booting
          }
        }
        await sleep(150);
      }
      return null;
    };

    // Verify CapCut-style Project Home launcher loads first, then click into active project
    const waitForHome = async (timeoutMs = 8000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const info = await mainWindow.webContents.executeJavaScript(`({
          hasHome: Boolean(document.querySelector('.ml-home-shell')),
          cardCount: document.querySelectorAll('.ml-project-card').length,
          hasCreateBtn: Boolean(document.querySelector('.ml-home-create-btn'))
        })`);
        if (info.hasHome && info.cardCount > 0) return info;
        await sleep(120);
      }
      return null;
    };

    const homeCheck = await waitForHome(8000);
    report.homeCheck = homeCheck;

    const homeShotPath = process.env.MOTION_LAB_SELFTEST_HOME_SCREENSHOT;
    if (homeShotPath && homeCheck) {
      await sleep(500);
      const homeImg = await mainWindow.webContents.capturePage();
      fs.mkdirSync(path.dirname(homeShotPath), { recursive: true });
      fs.writeFileSync(homeShotPath, homeImg.toPNG());
      report.homeScreenshotSaved = homeShotPath;
    }

    // Enter editor by clicking the first project card
    await mainWindow.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('.ml-project-card .ml-project-thumb-btn');
      if (btn) btn.click();
    })()`);

    const demoFrame = await waitForStageFrame(10000);
    report.rendererUrl = mainWindow.webContents.getURL();
    report.uiCheck = await mainWindow.webContents.executeJavaScript(`({
      wordmark: document.querySelector('.ml-left-brand')?.textContent || '',
      hasBackHomeBtn: Boolean(document.querySelector('.ml-brand-home-btn')),
      menuCount: document.querySelectorAll('.ml-menu-btn').length,
      nativeSelectCount: document.querySelectorAll('select').length,
      projectName: document.querySelector('.ml-stage-project-name')?.textContent || '',
      iframeSrc: document.querySelector('iframe.ml-stage-iframe')?.getAttribute('src') || '',
      transport: window.motionLabDesktop?.transport || '',
      stageOrigin: window.motionLabDesktop?.stageOrigin || ''
    })`);

    if (demoFrame) {
      report.demoStage = await demoFrame.executeJavaScript(`({
        url: location.href,
        origin: location.origin,
        hasDesktopBridgeInIframe: typeof window.motionLabDesktop !== 'undefined',
        hasGsap: typeof window.gsap !== 'undefined',
        duration: window.__timelines?.main?.duration?.() || 0,
        managed: document.querySelector('[data-composition-id]')?.getAttribute('data-ml-managed') || ''
      })`);
    }

    // Optional hold window so an external script can inspect OS TCP sockets while editing/previewing
    const holdMs = Number(process.env.MOTION_LAB_SELFTEST_HOLD_MS || 0);
    if (holdMs > 0) {
      fs.writeFileSync(
        `${outPath}.ready`,
        JSON.stringify({ pid: process.pid, readyAt: new Date().toISOString() }),
        "utf-8"
      );
      await sleep(holdMs);
    }

    // Test IPC patch + undo on active demo project
    const beforeState = engine.getState();
    const targetComp = beforeState.params.components[0];
    if (targetComp && typeof targetComp.params?.x === "number") {
      const origX = targetComp.params.x;
      const patchRes = await engine.invoke("params:patch", {
        target: "component",
        id: targetComp.id,
        patch: { params: { x: origX + 17 } },
        baseRev: beforeState.rev,
      });
      const undoRes = await engine.invoke("undo");
      report.ipcRoundtrip = {
        patchStatus: patchRes.status,
        patchedX: patchRes.data?.params?.components?.find((c) => c.id === targetComp.id)?.params?.x,
        undoStatus: undoRes.status,
        restoredX: undoRes.data?.params?.components?.find((c) => c.id === targetComp.id)?.params?.x,
        origX,
      };
    }

    // Optional test: capture rendered workbench screenshot so UI padding & layout can be visually inspected
    const screenshotPath = process.env.MOTION_LAB_SELFTEST_SCREENSHOT;
    if (screenshotPath) {
      await sleep(700);
      const img = await mainWindow.webContents.capturePage();
      fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
      fs.writeFileSync(screenshotPath, img.toPNG());
      report.screenshotSaved = screenshotPath;
    }

    // Optional test: switch to standalone HTML file (L0 auto-discovery via ml-stage://)
    const standaloneHtml = process.env.MOTION_LAB_SELFTEST_HTML;
    if (standaloneHtml && fs.existsSync(standaloneHtml)) {
      const swHtml = await engine.invoke("local-source", { path: standaloneHtml });
      await sleep(1100);
      const htmlFrame = await waitForStageFrame(10000, false);
      let discoveredCount = 0;
      const tWait = Date.now();
      while (Date.now() - tWait < 5000) {
        discoveredCount = engine.getState().params.components.length;
        if (discoveredCount > 0) break;
        await sleep(150);
      }
      report.standaloneHtmlCheck = {
        switchStatus: swHtml.status,
        projectName: engine.getState().params.project.name,
        discoveredComponents: discoveredCount,
        stageLoaded: Boolean(htmlFrame),
      };
    }

    // Optional test: switch to standalone MP4 file (direct video playback via ml-stage://local-media.mp4)
    const standaloneMp4 = process.env.MOTION_LAB_SELFTEST_MP4_OPEN;
    if (standaloneMp4 && fs.existsSync(standaloneMp4)) {
      const swMp4 = await engine.invoke("local-source", { path: standaloneMp4 });
      await sleep(900);
      let directVid = null;
      const tWait = Date.now();
      while (Date.now() - tWait < 7000) {
        directVid = await mainWindow.webContents.executeJavaScript(`(() => {
          const v = document.querySelector('video');
          if (!v) return null;
          return { src: v.currentSrc, readyState: v.readyState, videoWidth: v.videoWidth, duration: Number((v.duration || 0).toFixed(2)) };
        })()`);
        if (directVid && directVid.readyState >= 1 && directVid.videoWidth > 0) break;
        await sleep(150);
      }
      report.standaloneMp4Check = {
        switchStatus: swMp4.status,
        projectName: engine.getState().params.project.name,
        video: directVid,
      };
      await engine.invoke("local-source", { useDefault: true });
      await sleep(600);
    }

    // Optional test: switch to a video-bearing project to verify ml-stage:// Range 206 streaming + seek
    const videoProject = process.env.MOTION_LAB_SELFTEST_VIDEO_PROJECT;
    if (videoProject && fs.existsSync(videoProject)) {
      const swRes = await engine.invoke("local-source", { path: videoProject });
      report.videoProjectSwitch = swRes;
      await sleep(900);
      const vidFrame = await waitForStageFrame(12000);
      if (vidFrame) {
        // Wait for <video> metadata & seek via ml:seek postMessage
        const startWait = Date.now();
        let vidInfo = null;
        while (Date.now() - startWait < 8000) {
          vidInfo = await vidFrame.executeJavaScript(`(() => {
            const v = document.querySelector('video[data-start]');
            if (!v) return null;
            return { src: v.currentSrc, readyState: v.readyState, duration: v.duration, videoWidth: v.videoWidth, currentTime: v.currentTime };
          })()`);
          if (vidInfo && vidInfo.readyState >= 1 && vidInfo.videoWidth > 0) break;
          await sleep(150);
        }
        await mainWindow.webContents.executeJavaScript(`(() => {
          const f = document.querySelector('iframe.ml-stage-iframe');
          f?.contentWindow?.postMessage({ type: 'ml:seek', time: 4.8 }, '${STAGE_ORIGIN}');
        })()`);
        await sleep(500);
        const afterSeek = await vidFrame.executeJavaScript(`(() => {
          const v = document.querySelector('video[data-start]');
          return v ? { currentTime: Number(v.currentTime.toFixed(3)), start: Number(v.getAttribute('data-start') || 0), readyState: v.readyState } : null;
        })()`);
        report.videoStreamCheck = { loaded: vidInfo, afterSeek };
      }
      // Switch back to demo project for fast clean export test
      await engine.invoke("local-source", { useDefault: true });
      await sleep(500);
    }

    // Optional real offline MP4 export test
    const mp4Out = process.env.MOTION_LAB_SELFTEST_MP4;
    if (mp4Out) {
      const renderDone = new Promise((resolve) => {
        const off = engine.onEvent((ev) => {
          if (ev.type === "render:done" || ev.type === "render:error" || ev.type === "render:cancelled") {
            off();
            resolve(ev);
          }
        });
      });
      const t0 = Date.now();
      const startRes = await engine.invoke("render:start", { outputPath: mp4Out });
      const finalEvent = await renderDone;
      report.exportTest = {
        startStatus: startRes.status,
        elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
        finalEvent,
      };
    }

    report.env = engine.getEnv();
    report.ok =
      consoleErrors.length === 0 &&
      Boolean(report.homeCheck?.hasHome && report.homeCheck?.cardCount >= 1) &&
      report.rendererUrl.startsWith(`${APP_ORIGIN}/`) &&
      report.uiCheck?.transport === "ipc" &&
      report.uiCheck?.hasBackHomeBtn === true &&
      report.demoStage?.hasDesktopBridgeInIframe === false &&
      report.demoStage?.hasGsap === true &&
      (!mp4Out || report.exportTest?.finalEvent?.type === "render:done");
  } catch (err) {
    report.error = String(err?.stack || err);
  } finally {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf-8");
    app.quit();
  }
}

async function boot() {
  Menu.setApplicationMenu(null);

  const isPackaged = app.isPackaged;
  const resourcesDir = isPackaged ? process.resourcesPath : APP_ROOT;
  const appDataRoot =
    process.platform === "win32"
      ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
      : process.platform === "darwin"
        ? path.join(os.homedir(), "Library", "Application Support")
        : process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  const dataDir = process.env.MOTION_LAB_DATA_DIR || path.join(appDataRoot, "MotionLab");
  const binDir = fs.existsSync(path.join(resourcesDir, "bin"))
    ? path.join(resourcesDir, "bin")
    : fs.existsSync(path.join(APP_ROOT, "build-resources", "bin"))
      ? path.join(APP_ROOT, "build-resources", "bin")
      : null;

  engine = createMotionLabEngine({
    packaged: isPackaged,
    transport: "ipc",
    port: null,
    appRoot: APP_ROOT,
    resourcesDir,
    dataDir,
    binDir,
    rendersDir: path.join(os.homedir(), "Documents", "MotionLab"),
    onEvent: (event) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("ml:event", event);
      }
    },
  });

  registerProtocols();
  registerIpc();

  const consoleErrors = [];
  const savedTheme = engine.getSettings?.().theme === "dark" ? "dark" : "light";
  const isSelfTest = Boolean(process.env.MOTION_LAB_SELFTEST_OUT);
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: "Motion Lab",
    titleBarStyle: "hidden",
    titleBarOverlay: getTitleBarOverlay(savedTheme),
    backgroundColor: savedTheme === "dark" ? "#161513" : "#faf9f5",
    icon: getIconPath(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  mainWindow.webContents.on("console-message", (ev) => {
    if (ev.level === "error" || Number(ev.level) >= 3) {
      consoleErrors.push(ev.message);
    }
  });

  mainWindow.once("ready-to-show", () => {
    if (!mainWindow || mainWindow.isDestroyed() || isSelfTest) return;
    mainWindow.show();
  });

  let checkingSave = false;
  let closeFlushed = false;
  mainWindow.on("close", async (ev) => {
    if (closeFlushed || !mainWindow || mainWindow.isDestroyed()) return;
    ev.preventDefault();
    if (checkingSave) return;
    checkingSave = true;
    const win = mainWindow;
    try {
      const saved = await win.webContents
        .executeJavaScript("typeof window.__mlFlushPending === 'function' ? window.__mlFlushPending() : true")
        .catch(() => false);
      if (win.isDestroyed()) return;
      if (!saved) {
        const choice = await dialog.showMessageBox(win, {
          type: "warning",
          message: "还有修改未能保存",
          detail: "返回编辑器后可按 Ctrl+S 重试。放弃修改将丢失未保存的内容。",
          buttons: ["返回编辑器", "放弃修改并退出"],
          defaultId: 0,
          cancelId: 0,
        });
        if (choice.response !== 1) return;
      }
      closeFlushed = true;
      if (!win.isDestroyed()) win.close();
    } finally {
      checkingSave = false;
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.on("will-navigate", (ev, targetUrl) => {
    if (!targetUrl.startsWith(`${APP_ORIGIN}/`)) {
      ev.preventDefault();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });

  await mainWindow.loadURL(`${APP_ORIGIN}/index.html`);

  if (process.env.MOTION_LAB_SELFTEST_OUT) {
    void runSelfTestIfRequested(consoleErrors);
  }
}

app.whenReady().then(() => {
  boot().catch((err) => {
    if (process.env.MOTION_LAB_SELFTEST_OUT) {
      fs.writeFileSync(
        process.env.MOTION_LAB_SELFTEST_OUT,
        JSON.stringify({ ok: false, bootError: String(err?.stack || err) }, null, 2),
        "utf-8"
      );
    } else {
      dialog.showErrorBox("Motion Lab 启动失败", String(err?.stack || err));
    }
    app.quit();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", (event) => {
  if (shuttingDown || !engine) return;
  event.preventDefault();
  shuttingDown = true;
  engine
    .close()
    .catch(() => {})
    .finally(() => {
      engine = null;
      app.quit();
    });
});
