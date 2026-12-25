export interface DesktopBridge {
  isDesktop: boolean;
  transport?: "ipc" | "http";
  stageOrigin?: string;
  apiToken?: string;
  invoke?: (
    action: string,
    payload?: unknown,
    projectEpoch?: string
  ) => Promise<{ status: number; data: unknown }>;
  onEvent?: (callback: (event: unknown) => void) => () => void;
  pickFolder: () => Promise<string | null>;
  pickNewProjectFolder?: () => Promise<string | null>;
  pickFile: () => Promise<string | null>;
  pickSaveMp4: (defaultFilename: string) => Promise<string | null>;
  revealInFolder: (filePath: string) => Promise<void>;
  openPath?: (dirPath: string) => Promise<void>;
  copyText?: (text: string) => Promise<{ ok: boolean }>;
  setTheme?: (theme: "light" | "dark") => Promise<void>;
  getPathForFile?: (file: File) => string;
}

export interface ApiResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T;
}

declare global {
  interface Window {
    motionLabDesktop?: DesktopBridge;
  }
}

// Capture and immediately strip <meta name="ml-api-token"> from DOM (browser dev mode fallback)
let cachedToken: string = "";

export function initApiToken(): string {
  if (cachedToken) return cachedToken;
  if (window.motionLabDesktop?.apiToken) {
    cachedToken = window.motionLabDesktop.apiToken;
    return cachedToken;
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="ml-api-token"]');
  if (meta) {
    cachedToken = meta.content || "";
    meta.remove();
  }
  return cachedToken;
}

export function getApiToken(): string {
  return cachedToken || initApiToken();
}

export function getDesktop(): DesktopBridge | null {
  return window.motionLabDesktop?.isDesktop ? window.motionLabDesktop : null;
}

export function getStageOrigin(): string {
  return getDesktop()?.stageOrigin || window.location.origin;
}

export function getStageBaseUrl(): string {
  return getDesktop()?.stageOrigin || "/project";
}

export function getStageAssetUrl(relPath: string): string {
  const clean = String(relPath || "").replace(/^\.\//, "").replace(/^\/+/, "");
  return `${getStageBaseUrl()}/${clean}`;
}

const HTTP_ROUTES: Record<string, { method: string; url: string }> = {
  state: { method: "GET", url: "/api/state" },
  "projects:list": { method: "GET", url: "/api/projects" },
  "projects:rename": { method: "POST", url: "/api/projects/rename" },
  "projects:remove": { method: "POST", url: "/api/projects/remove" },
  refresh: { method: "POST", url: "/api/refresh" },
  env: { method: "GET", url: "/api/env" },
  "settings:get": { method: "GET", url: "/api/settings" },
  "settings:patch": { method: "PATCH", url: "/api/settings" },
  "local-source": { method: "POST", url: "/api/local-source" },
  "sync-discovered": { method: "POST", url: "/api/sync-discovered" },
  "import-html": { method: "POST", url: "/api/import-html" },
  "new-project": { method: "POST", url: "/api/new-project" },
  "params:patch": { method: "PATCH", url: "/api/params" },
  "params:put": { method: "PUT", url: "/api/params" },
  "reset-item": { method: "POST", url: "/api/reset-item" },
  upload: { method: "POST", url: "/api/upload" },
  undo: { method: "POST", url: "/api/undo" },
  redo: { method: "POST", url: "/api/redo" },
  selection: { method: "POST", url: "/api/selection" },
  lint: { method: "POST", url: "/api/lint" },
  "render:start": { method: "POST", url: "/api/render" },
  "render:cancel": { method: "POST", url: "/api/render/cancel" },
};

/**
 * Unified backend call: uses zero-port Electron IPC in desktop mode,
 * and falls back to HTTP fetch in browser dev mode.
 */
export async function callApi<T = Record<string, unknown>>(
  action: string,
  payload?: unknown,
  projectEpoch?: string
): Promise<ApiResult<T>> {
  const desktop = getDesktop();
  if (desktop?.invoke) {
    const res = await desktop.invoke(action, payload ?? {}, projectEpoch || "");
    const status = typeof res?.status === "number" ? res.status : 500;
    return {
      ok: status >= 200 && status < 300,
      status,
      data: (res?.data ?? {}) as T,
    };
  }

  const route = HTTP_ROUTES[action];
  if (!route) {
    return { ok: false, status: 404, data: { error: `Unknown action: ${action}` } as T };
  }

  const headers = new Headers();
  const token = getApiToken();
  if (token) headers.set("X-Motion-Lab-Token", token);
  if (projectEpoch) headers.set("X-Motion-Lab-Project", projectEpoch);
  const init: RequestInit = { method: route.method, headers };
  if (route.method !== "GET" && payload !== undefined) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(payload);
  }
  const r = await fetch(route.url, init);
  const data = (await r.json().catch(() => ({}))) as T;
  return { ok: r.ok, status: r.status, data };
}

/**
 * Unified real-time event subscription: uses Electron IPC push in desktop mode (0 ports!),
 * and auto-reconnecting WebSocket in browser dev mode.
 */
export function subscribeEvents(onMessage: (msg: Record<string, unknown>) => void): () => void {
  const desktop = getDesktop();
  if (desktop?.onEvent) {
    return desktop.onEvent((event) => {
      if (event && typeof event === "object") {
        onMessage(event as Record<string, unknown>);
      }
    });
  }

  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  let ws: WebSocket | null = null;
  let retryMs = 600;
  let timer: number | null = null;
  let closed = false;

  const connect = () => {
    if (closed) return;
    ws = new WebSocket(`${proto}://${window.location.host}/ws`);
    ws.onopen = () => {
      retryMs = 600;
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg && typeof msg === "object") onMessage(msg);
      } catch {
        // ignore
      }
    };
    ws.onclose = () => {
      if (closed) return;
      timer = window.setTimeout(() => {
        retryMs = Math.min(5000, Math.round(retryMs * 1.6));
        connect();
      }, retryMs);
    };
  };

  connect();
  return () => {
    closed = true;
    if (timer) window.clearTimeout(timer);
    ws?.close();
  };
}

// Capture immediately at module evaluation time (before React mounts iframe)
initApiToken();
