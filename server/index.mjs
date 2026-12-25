import express from "express";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createMotionLabEngine, PREVIEW_MEDIA_HELPER_JS } from "./engine.mjs";

function openInBrowser(url) {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    // non-fatal
  }
}

export async function createMotionLabServer(options = {}) {
  let listeningPort = Number(options.port ?? (process.env.PORT || 4179));
  const apiToken = options.apiToken || crypto.randomBytes(18).toString("hex");
  const requireToken = options.requireToken !== false;

  const app = express();
  const server = createServer(app);
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    verifyClient: ({ origin, req }) => !origin || origin === `http://${req.headers.host}`,
  });

  function broadcast(event) {
    const msg = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(msg);
    }
  }

  const engine = createMotionLabEngine({
    ...options,
    transport: "http",
    port: listeningPort,
    onEvent: broadcast,
  });

  app.use((req, res, next) => {
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(req.headers.host || "")) return res.sendStatus(403);
    next();
  });
  app.use(express.json({ limit: "24mb" }));

  app.use(["/project", "/api"], (req, res, next) => {
    if (req.headers["sec-fetch-site"] === "cross-site") return res.sendStatus(403);
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    next();
  });

  app.use("/api", (req, res, next) => {
    if (requireToken && req.method !== "GET" && req.headers["x-motion-lab-token"] !== apiToken) {
      return res.status(403).json({ error: "未授权的本地控制请求" });
    }
    next();
  });

  const routeAction = (action) => async (req, res) => {
    const projectEpoch = req.headers["x-motion-lab-project"];
    const result = await engine.invoke(action, req.body || {}, {
      projectEpoch: typeof projectEpoch === "string" ? projectEpoch : undefined,
    });
    res.status(result.status).json(result.data);
  };

  app.get("/api/env", routeAction("env"));
  app.get("/api/settings", routeAction("settings:get"));
  app.patch("/api/settings", routeAction("settings:patch"));
  app.get("/api/state", routeAction("state"));
  app.get("/api/projects", routeAction("projects:list"));
  app.post("/api/projects/rename", routeAction("projects:rename"));
  app.post("/api/projects/remove", routeAction("projects:remove"));
  app.post("/api/refresh", routeAction("refresh"));
  app.post("/api/local-source", routeAction("local-source"));
  app.post("/api/sync-discovered", routeAction("sync-discovered"));
  app.post("/api/import-html", routeAction("import-html"));
  app.post("/api/new-project", routeAction("new-project"));
  app.patch("/api/params", routeAction("params:patch"));
  app.put("/api/params", routeAction("params:put"));
  app.post("/api/reset-item", routeAction("reset-item"));
  app.post("/api/upload", routeAction("upload"));
  app.post("/api/undo", routeAction("undo"));
  app.post("/api/redo", routeAction("redo"));
  app.post("/api/selection", routeAction("selection"));
  app.post("/api/lint", routeAction("lint"));
  app.post("/api/render", routeAction("render:start"));
  app.post("/api/render/cancel", routeAction("render:cancel"));

  app.get("/fonts/NotoSansSC-VF.ttf", (_req, res) => {
    if (!engine.sharedFontPath) return res.sendStatus(404);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.sendFile(engine.sharedFontPath);
  });

  app.get("/ml-universal-runtime.js", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("application/javascript; charset=utf-8").sendFile(engine.runtimeTemplatePath);
  });

  app.get("/__ml-preview-media.js", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("application/javascript; charset=utf-8").send(PREVIEW_MEDIA_HELPER_JS);
  });

  app.use("/project", (req, res) => {
    const resource = engine.resolveStageResource(req.path);
    if (resource.kind === "not-found") return res.sendStatus(404);
    res.setHeader("Cache-Control", resource.cache || "no-store");
    if (resource.kind === "memory") {
      return res.type(resource.mime).send(resource.body);
    }
    return res.sendFile(resource.filePath);
  });

  app.use("/renders", express.static(engine.rendersDir));

  if (fs.existsSync(path.join(engine.distDir, "index.html"))) {
    const indexHtmlDist = path.join(engine.distDir, "index.html");
    const sendShellHtml = (_req, res) => {
      let html = fs.readFileSync(indexHtmlDist, "utf-8");
      html = html.replace(
        "</head>",
        `  <meta name="ml-api-token" content="${apiToken}">\n  </head>`
      );
      res.setHeader("Cache-Control", "no-store");
      res.type("text/html; charset=utf-8").send(html);
    };
    app.get("/", sendShellHtml);
    app.use(express.static(engine.distDir, { index: false }));
    app.get("/{*splat}", sendShellHtml);
  } else {
    app.get("/", (_req, res) => {
      res.status(503).type("text/html; charset=utf-8").send(
        `<!doctype html><meta charset="utf-8"><title>Motion Lab</title><body style="font-family:system-ui,sans-serif;padding:48px;background:#faf9f5;color:#1a1915;"><h2>Motion Lab Web 界面尚未构建</h2><p>请先运行 <code>npm run build</code> 或 <code>npm run web</code>。</p></body>`
      );
    });
  }

  const tryListen = (candidatePort) =>
    new Promise((resolve, reject) => {
      const onErr = (err) => {
        server.off("listening", onOk);
        reject(err);
      };
      const onOk = () => {
        server.off("error", onErr);
        const addr = server.address();
        resolve(typeof addr === "object" && addr ? addr.port : candidatePort);
      };
      server.once("error", onErr);
      server.once("listening", onOk);
      server.listen(candidatePort, "127.0.0.1");
    });

  const allowFallback = listeningPort !== 0 && options.strictPort !== true && process.env.STRICT_PORT !== "1";
  let boundPort = null;
  const portsToTry = allowFallback
    ? [listeningPort, ...Array.from({ length: 10 }, (_, i) => listeningPort + i + 1), 0]
    : [listeningPort];

  let lastListenErr = null;
  for (const p of portsToTry) {
    try {
      boundPort = await tryListen(p);
      break;
    } catch (err) {
      lastListenErr = err;
      if (err?.code !== "EADDRINUSE") throw err;
    }
  }
  if (boundPort === null) throw lastListenErr || new Error("Unable to bind server port");
  listeningPort = boundPort;

  engine.setListeningPort(listeningPort);

  async function close() {
    await engine.close();
    for (const client of wss.clients) {
      try { client.terminate(); } catch { /* ignore */ }
    }
    await new Promise((resolve) => wss.close(() => resolve()));
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    port: listeningPort,
    url: `http://127.0.0.1:${listeningPort}`,
    apiToken,
    dataDir: engine.dataDir,
    rendersDir: engine.rendersDir,
    close,
  };
}

// Standalone CLI execution (`node server/index.mjs`)
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const shouldOpen = process.argv.includes("--open");
  createMotionLabServer({ port: Number(process.env.PORT || 4179), packaged: false })
    .then((inst) => {
      console.log(`Motion Lab Web ready at ${inst.url}`);
      if (shouldOpen) openInBrowser(inst.url);
      const shutdown = () => inst.close().finally(() => process.exit(0));
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error("Failed to start Motion Lab server:", err);
      process.exit(1);
    });
}
