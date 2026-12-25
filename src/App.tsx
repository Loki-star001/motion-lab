import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { flushSync } from "react-dom";
import { MotionAudioEngine } from "./audioEngine";
import { ComponentTree } from "./components/ComponentTree";
import { HelpDialog } from "./components/HelpDialog";
import { Inspector } from "./components/Inspector";
import { LocalSourceDialog } from "./components/LocalSourceDialog";
import { ProjectHome } from "./components/ProjectHome";
import { StageViewport } from "./components/StageViewport";
import { StatusBar } from "./components/StatusBar";
import type { LogEntry } from "./components/StatusBar";
import { Timeline } from "./components/Timeline";
import { TopBar } from "./components/TopBar";
import {
  callApi,
  getDesktop,
  getStageAssetUrl,
  getStageBaseUrl,
  getStageOrigin,
  subscribeEvents,
} from "./desktop";
import type {
  ProjectIndex,
  ProjectParams,
  ProjectSummary,
  RecentProject,
  RenderState,
  SceneDef,
  SelectedItemKind,
  SelectionRect,
  ThemeMode,
} from "./types";

const DEFAULT_LEFT = 244;
const DEFAULT_RIGHT = 296;
const DEFAULT_BOTTOM = typeof window !== "undefined" && window.innerHeight <= 780 ? 228 : 268;

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = window.localStorage.getItem("motion-lab-theme");
    return saved === "dark" ? "dark" : "light";
  });
  const [viewMode, setViewMode] = useState<"home" | "editor">("home");
  const [hasEnteredEditor, setHasEnteredEditor] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [params, setParams] = useState<ProjectParams | null>(null);
  const [index, setIndex] = useState<ProjectIndex | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>("hero-title");
  const [selectedKind, setSelectedKind] = useState<SelectedItemKind>("component");
  const [selectionPath, setSelectionPath] = useState("project/.motion-lab/selection.json");
  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean } | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error" | "watch-error">("idle");
  const [currentTime, setCurrentTime] = useState(1.5);
  const [playing, setPlaying] = useState(false);
  const [loopScene, setLoopScene] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [dragOverFile, setDragOverFile] = useState(false);
  const [localOpen, setLocalOpen] = useState(false);
  const [localPath, setLocalPath] = useState<string>();
  const [projectDir, setProjectDir] = useState<string>("");
  const [rendersDir, setRendersDir] = useState<string>("");
  const [exportDir, setExportDir] = useState<string>("");
  const [hideOverlay, setHideOverlay] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [importCode, setImportCode] = useState("");
  const [importing, setImporting] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [projectEpoch, setProjectEpoch] = useState("");
  const [stageLoaded, setStageLoaded] = useState(false);
  const [renderState, setRenderState] = useState<RenderState>({
    status: "idle",
    percent: null,
  });

  const desktop = getDesktop();

  const [leftW, setLeftW] = useState(DEFAULT_LEFT);
  const [rightW, setRightW] = useState(DEFAULT_RIGHT);
  const [bottomH, setBottomH] = useState(DEFAULT_BOTTOM);
  const [resizingAxis, setResizingAxis] = useState<"left" | "right" | "bottom" | null>(null);
  const [stageScale, setStageScale] = useState(0.5);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1440,
    h: typeof window !== "undefined" ? window.innerHeight : 900,
  }));
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logSeqRef = useRef(0);

  const pushLog = useCallback((text: string, level: LogEntry["level"] = "info") => {
    const trimmed = String(text || "").trim();
    if (!trimmed) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    const id = ++logSeqRef.current;
    setLogs((prev) => {
      const next = [...prev, { id, time: `${hh}:${mm}:${ss}`, level, text: trimmed }];
      return next.length > 80 ? next.slice(next.length - 80) : next;
    });
  }, []);

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Dynamically clamp sidebar/timeline sizes when window shrinks so center stage never clips
  const effectiveLeftW = Math.min(leftW, Math.max(176, Math.floor(viewport.w * 0.24)));
  const effectiveRightW = Math.min(rightW, Math.max(216, Math.floor(viewport.w * 0.27)));
  const effectiveBottomH = Math.min(bottomH, Math.max(150, Math.floor((viewport.h - 68) * 0.38)));

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webHtmlInputRef = useRef<HTMLInputElement | null>(null);
  const audioEngineRef = useRef<MotionAudioEngine | null>(null);
  if (!audioEngineRef.current) {
    audioEngineRef.current = new MotionAudioEngine();
  }
  const saveTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const paramsRef = useRef<ProjectParams | null>(null);
  const revRef = useRef<string>("");
  const projectEpochRef = useRef("");
  const loopSceneRef = useRef(false);
  const pendingPatchesRef = useRef<
    Map<
      string,
      {
        baseRev: string;
        target: SelectedItemKind;
        id: string;
        patch: { start?: number; duration?: number; params?: Record<string, string | number> };
      }
    >
  >(new Map());
  const flushChainRef = useRef(Promise.resolve(true));
  const undoRef = useRef<() => Promise<void>>(async () => {});
  const redoRef = useRef<() => Promise<void>>(async () => {});

  loopSceneRef.current = loopScene;

  const api = useCallback(
    <T = Record<string, any>>(action: string, payload?: unknown) =>
      callApi<T>(action, payload, projectEpochRef.current),
    []
  );

  const prevPlayingRef = useRef<boolean>(false);
  const timeRef = useRef(1.5);
  const selectedIdRef = useRef<string | null>("hero-title");
  const selectedKindRef = useRef<SelectedItemKind>("component");

  const flashNotice = useCallback((msg: string) => {
    setSaveNotice(msg);
    const level: LogEntry["level"] = /规范体检通过/.test(msg)
      ? /0\s*警告/.test(msg)
        ? "ok"
        : "warn"
      : /失败|错误|无法|缺失|冲突/.test(msg)
        ? "error"
        : /警告|取消|外部/.test(msg)
          ? "warn"
          : /通过|已|完成|重置|复制/.test(msg)
            ? "ok"
            : "info";
    pushLog(msg, level);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setSaveNotice(null), 3200);
  }, [pushLog]);

  paramsRef.current = params;
  timeRef.current = currentTime;
  selectedIdRef.current = selectedId;
  selectedKindRef.current = selectedKind;

  const film = params?.project.mediaPlayback
    ? params.components.find((component) => component.kind === "video")
    : undefined;
  const cacheBust = encodeURIComponent(projectEpoch + "-" + iframeKey);
  const filmSrc = film ? `${getStageAssetUrl(String(film.params.src))}?v=${cacheBust}` : undefined;
  const stageSrc = `${getStageBaseUrl()}/index.html?v=${cacheBust}`;

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    window.localStorage.setItem("motion-lab-theme", theme);
    desktop?.setTheme?.(theme).catch(() => {});
    callApi("settings:patch", { theme }).catch(() => {});
  }, [theme, desktop]);

  const handleToggleTheme = useCallback(
    (e?: MouseEvent<HTMLButtonElement>) => {
      const nextTheme: ThemeMode = theme === "light" ? "dark" : "light";
      const rect = e?.currentTarget.getBoundingClientRect();
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 140;
      const y = rect ? rect.top + rect.height / 2 : 24;
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );

      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => { ready: Promise<void> };
      };
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (!doc.startViewTransition || reduceMotion) {
        setTheme(nextTheme);
        return;
      }

      const transition = doc.startViewTransition(() => {
        flushSync(() => {
          setTheme(nextTheme);
        });
        document.documentElement.setAttribute("data-theme", nextTheme);
        window.localStorage.setItem("motion-lab-theme", nextTheme);
        desktop?.setTheme?.(nextTheme).catch(() => {});
      });

      transition.ready
        .then(() => {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${endRadius}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 540,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              pseudoElement: "::view-transition-new(root)",
            }
          );
        })
        .catch(() => {});
    },
    [theme, desktop]
  );

  const activeSceneId = useMemo(() => {
    const scenes = params?.scenes || [];
    if (scenes.length === 0) return "";
    const hit = scenes.find(
      (s) => currentTime >= s.start && currentTime < s.start + s.duration
    );
    return hit ? hit.id : scenes[scenes.length - 1].id;
  }, [params, currentTime]);

  const postToStage = useCallback((msg: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(msg, getStageOrigin());
  }, []);

  const syncSelectionFile = useCallback(
    (itemId: string | null, itemKind: SelectedItemKind, time: number) => {
      api("selection", { itemId, itemKind, time }).catch(() => {});
    },
    [api]
  );

  const flushPendingPatches = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const task = flushChainRef.current.then(async () => {
      const queue = pendingPatchesRef.current;
      if (!queue.size) return true;
      setSaveStatus("saving");
      // Keep the current entry until the engine acknowledges it. New edits may
      // replace it while the request is in flight.
      while (queue.size) {
        const [key, item] = queue.entries().next().value!;
        const { status, data: res } = await api<Record<string, any>>("params:patch", item);
        if (status >= 400 || res.conflict) {
          if (res.conflict && res.params) {
            const discard = window.confirm(
              (res.error || "工程已在外部修改") + "\n确定放弃该项待保存的修改并使用磁盘版本？取消可保留本次编辑。"
            );
            if (discard && queue.get(key) === item) {
              queue.delete(key);
              revRef.current = res.rev;
              if (!queue.size) {
                setParams(res.params);
                setIndex(res.index);
                postToStage({ type: "ml:apply-params", params: res.params });
                setSaveStatus("saved");
                return true;
              }
              continue;
            }
          }
          throw new Error(res.error || "保存失败");
        }
        if (res.rev) revRef.current = res.rev;
        if (queue.get(key) === item) {
          queue.delete(key);
        } else {
          const replacement = queue.get(key);
          if (replacement) replacement.baseRev = res.rev;
        }
        if (!queue.size && res.params) {
          setParams(res.params);
          setIndex(res.index);
          postToStage({ type: "ml:apply-params", params: res.params });
        }
        setCanUndo(Boolean(res.canUndo));
        setCanRedo(Boolean(res.canRedo));
        if (res.mergedExternal) flashNotice("已合并外部修改");
      }
      setSaveStatus("saved");
      return true;
    });
    flushChainRef.current = task.catch(() => {
      setSaveStatus("error");
      flashNotice("修改待保存，请检查工程后按 Ctrl+S 重试");
      return false;
    });
    return flushChainRef.current;
  }, [api, postToStage, flashNotice]);

  useEffect(() => {
    const win = window as unknown as { __mlFlushPending?: () => Promise<boolean> };
    win.__mlFlushPending = flushPendingPatches;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!desktop && pendingPatchesRef.current.size > 0) {
        event.preventDefault();
        void flushPendingPatches();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      delete win.__mlFlushPending;
    };
  }, [desktop, flushPendingPatches]);

  const persistPatch = useCallback(
    (
      target: SelectedItemKind,
      id: string,
      patch: { start?: number; duration?: number; params?: Record<string, string | number> },
      immediate = false
    ) => {
      const key = `${target}:${id}`;
      const existing = pendingPatchesRef.current.get(key);
      if (existing) {
        pendingPatchesRef.current.set(key, {
          baseRev: existing.baseRev,
          target,
          id,
          patch: {
            ...existing.patch,
            ...patch,
            ...(existing.patch.params || patch.params
              ? { params: { ...(existing.patch.params || {}), ...(patch.params || {}) } }
              : {}),
          },
        });
      } else {
        pendingPatchesRef.current.set(key, {
          baseRev: revRef.current,
          target,
          id,
          patch: {
            ...(patch.start !== undefined ? { start: patch.start } : {}),
            ...(patch.duration !== undefined ? { duration: patch.duration } : {}),
            ...(patch.params ? { params: { ...patch.params } } : {}),
          },
        });
      }
      setSaveStatus("saving");

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (immediate) {
        void flushPendingPatches();
      } else {
        saveTimerRef.current = window.setTimeout(() => {
          saveTimerRef.current = null;
          void flushPendingPatches();
        }, 140);
      }
    },
    [flushPendingPatches]
  );

  const commitPatch = useCallback(
    (
      optimisticNext: ProjectParams,
      target: SelectedItemKind,
      id: string,
      patch: { start?: number; duration?: number; params?: Record<string, string | number> },
      immediate = false
    ) => {
      setParams(optimisticNext);
      postToStage({ type: "ml:apply-params", params: optimisticNext });
      persistPatch(target, id, patch, immediate);
    },
    [postToStage, persistPatch]
  );

  const loadWorkspaceState = useCallback(
    async (isSwitch = false) => {
      if (isSwitch) {
        setPlaying(false);
        audioEngineRef.current?.clearCache();
        setSelectionRect(null);
        setSnapGuides(null);
        setStageLoaded(false);
        setRenderState({ status: "idle", percent: null });
      }
      const { ok, data } = await callApi<Record<string, any>>("state");
      if (!ok || !data.params) throw new Error(data.error || "无法加载工程");
      if (data.startupNotice) flashNotice(data.startupNotice);
      const pInfo = data.params.project;
      if (pInfo) {
        pushLog(
          `已加载「${pInfo.name || "工程"}」(${pInfo.width}×${pInfo.height} · ${pInfo.fps} fps · ${Number(pInfo.duration || 0).toFixed(1)}s)`,
          "ok"
        );
      }
      const nextEpoch = data.projectEpoch || "";
      projectEpochRef.current = nextEpoch;
      setProjectEpoch(nextEpoch);
      setLocalPath(data.localSource?.path);
      if (typeof data.projectDir === "string") setProjectDir(data.projectDir);
      if (typeof data.rendersDir === "string") setRendersDir(data.rendersDir);
      if (typeof data.lastExportDir === "string") setExportDir(data.lastExportDir);
      else if (typeof data.rendersDir === "string") setExportDir(data.rendersDir);
      setSaveStatus("idle");
      setParams(data.params);
      if (data.rev) revRef.current = data.rev;
      setIndex(data.index);
      setCanUndo(Boolean(data.canUndo));
      setCanRedo(Boolean(data.canRedo));
      if (Array.isArray(data.recentProjects)) setRecentProjects(data.recentProjects);
      if (!isSwitch && data.layout) {
        if (typeof data.layout.leftW === "number") setLeftW(data.layout.leftW);
        if (typeof data.layout.rightW === "number") setRightW(data.layout.rightW);
        if (typeof data.layout.bottomH === "number") setBottomH(data.layout.bottomH);
      }
      if (typeof data.selectionPath === "string") setSelectionPath(data.selectionPath);
      const selected = data.selection?.itemId;
      const hasSelection =
        selected &&
        (data.params.background?.id === selected ||
          data.params.components.some((item: { id: string }) => item.id === selected) ||
          data.params.audio.some((item: { id: string }) => item.id === selected));
      const rawTime = typeof data.selection?.time === "number" ? data.selection.time : 1.2;
      const maxDur = data.params?.project?.duration ?? 10;
      const initTime = rawTime > maxDur || rawTime < 0 ? Math.min(1.2, maxDur * 0.2) : rawTime;
      if (hasSelection) {
        setSelectedId(selected);
        setSelectedKind(data.selection.itemKind);
      } else if (data.params.components[0]) {
        const first = data.params.components[0].id;
        setSelectedId(first);
        setSelectedKind("component");
        syncSelectionFile(first, "component", initTime);
      } else {
        setSelectedId(null);
      }
      setCurrentTime(initTime);
      if (isSwitch) {
        setIframeKey((k) => k + 1);
      }
    },
    [syncSelectionFile, flashNotice, pushLog]
  );

  const loadProjectsList = useCallback(async () => {
    setProjectsLoading(true);
    try {
      const res = await callApi<{ projects?: ProjectSummary[] }>("projects:list");
      if (res.ok && Array.isArray(res.data?.projects)) {
        setProjects(res.data.projects);
      }
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspaceState(false).catch((err) => console.error("Failed to load state:", err));
    loadProjectsList().catch(() => {});
  }, [loadWorkspaceState, loadProjectsList]);

  // Live engine events (zero-port IPC push in desktop mode; WebSocket fallback in browser dev mode)
  useEffect(() => {
    return subscribeEvents((msg: Record<string, any>) => {
      if (msg.type === "project:switched") {
        if (msg.projectEpoch && msg.projectEpoch !== projectEpochRef.current) {
          if (msg.reason === "removed") {
            setHasEnteredEditor(false);
          } else {
            setHasEnteredEditor(true);
            setViewMode("editor");
          }
          void loadWorkspaceState(true);
          void loadProjectsList();
        }
      } else if (msg.type === "params:updated") {
        if (pendingPatchesRef.current.size) return;
        if (msg.rev) revRef.current = msg.rev;
        setParams(msg.params);
        setIndex(msg.index);
        setCanUndo(Boolean(msg.canUndo));
        setCanRedo(Boolean(msg.canRedo));
        setSaveStatus((prev) => {
          if (prev === "watch-error") {
            setSaveNotice("");
            return "saved";
          }
          return prev;
        });
        postToStage({ type: "ml:apply-params", params: msg.params });
      } else if (msg.type === "source:changed") {
        if (msg.params) {
          setParams(msg.params);
          revRef.current = msg.rev;
          setCurrentTime(t => Math.min(t, msg.params.project.duration));
          void loadProjectsList();
        }
        if (msg.index) setIndex(msg.index);
        audioEngineRef.current?.clearCache();
        setStageLoaded(false);
        setIframeKey((k) => k + 1);
        pushLog("检测到工程源码变动，已自动重载舞台", "info");
      } else if (msg.type === "watch:error") {
        setSaveStatus("watch-error");
        flashNotice(msg.error || "无法读取外部修改");
      } else if (msg.type === "render:started") {
        setRenderState({ status: "rendering", percent: 0, filename: msg.filename });
        pushLog(`开始导出 ${msg.filename || "MP4"}`, "info");
      } else if (msg.type === "render:progress") {
        setRenderState((prev) => ({
          ...prev,
          status: "rendering",
          percent: msg.percent ?? prev.percent,
        }));
      } else if (msg.type === "render:done") {
        if (typeof msg.exportDir === "string" && msg.exportDir) {
          setExportDir(msg.exportDir);
        }
        setRenderState({
          status: "done",
          percent: 100,
          filename: msg.filename,
          filePath: msg.filePath,
          url: msg.url,
          sizeMb: msg.sizeMb,
        });
        pushLog(`导出完成：${msg.filename || "成片"}`, "ok");
      } else if (msg.type === "render:cancelled") {
        setRenderState({ status: "idle", percent: null });
        flashNotice("已取消导出");
      } else if (msg.type === "render:error") {
        setRenderState({
          status: "error",
          percent: null,
          error: msg.message || "导出失败",
        });
        pushLog(`导出失败：${msg.message || "未知错误"}`, "error");
      }
    });
  }, [postToStage, flashNotice, loadWorkspaceState, loadProjectsList, pushLog]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== iframeRef.current?.contentWindow || ev.origin !== getStageOrigin()) return;
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ml:discovered" && msg.params) {
        api<Record<string, any>>("sync-discovered", {
          params: msg.params,
          annotations: msg.annotations || [],
        })
          .then(({ data: res }) => {
            if (res.params) {
              if (res.rev) revRef.current = res.rev;
              setParams(res.params);
              setIndex(res.index);
              setCanUndo(false);
              setCanRedo(false);
              const first = res.params.components?.[0];
              if (first) {
                setSelectedId(first.id);
                setSelectedKind("component");
              }
              const initT = Math.min(0.6, (res.params.project?.duration || 6) * 0.2);
              setCurrentTime(initT);
              postToStage({ type: "ml:seek", time: initT });
              if (first) postToStage({ type: "ml:select", id: first.id });
            }
          })
          .catch(() => {});
      } else if (msg.type === "ml:ready") {
        setStageLoaded(true);
        if (paramsRef.current) {
          postToStage({ type: "ml:apply-params", params: paramsRef.current });
        }
        postToStage({ type: "ml:seek", time: timeRef.current });
        postToStage({
          type: "ml:select",
          id: selectedKindRef.current === "component" ? selectedIdRef.current : null,
        });
      } else if (msg.type === "ml:clicked") {
        const kind: SelectedItemKind = msg.id === "global-bg" ? "background" : "component";
        setSelectedId(msg.id);
        setSelectedKind(kind);
        setSelectionRect(msg.rect || null);
        syncSelectionFile(msg.id, kind, timeRef.current);
      } else if (msg.type === "ml:drag-preview") {
        setSelectionRect(msg.rect || null);
        setSnapGuides(msg.snap || null);
        const cur = paramsRef.current;
        if (!cur) return;
        const xKey = msg.useOffset ? "dx" : "x";
        const yKey = msg.useOffset ? "dy" : "y";
        const next: ProjectParams = {
          ...cur,
          components: cur.components.map((c) => {
            if (c.id !== msg.id) return c;
            const updatedParams = { ...c.params };
            if (typeof msg.x === "number") updatedParams[xKey] = msg.x;
            if (typeof msg.y === "number") updatedParams[yKey] = msg.y;
            return { ...c, params: updatedParams };
          }),
        };
        setParams(next);
      } else if (msg.type === "ml:drag-commit") {
        setSelectionRect(msg.rect || null);
        setSnapGuides(null);
        const cur = paramsRef.current;
        if (!cur) return;
        const xKey = msg.useOffset ? "dx" : "x";
        const yKey = msg.useOffset ? "dy" : "y";
        const paramPatch: Record<string, number> = {};
        if (typeof msg.x === "number") paramPatch[xKey] = msg.x;
        if (typeof msg.y === "number") paramPatch[yKey] = msg.y;
        const next: ProjectParams = {
          ...cur,
          components: cur.components.map((c) =>
            c.id === msg.id ? { ...c, params: { ...c.params, ...paramPatch } } : c
          ),
        };
        commitPatch(next, "component", msg.id, { params: paramPatch }, true);
      } else if (msg.type === "ml:hotkey") {
        if (msg.action === "undo") {
          void undoRef.current();
        } else if (msg.action === "redo") {
          void redoRef.current();
        } else if (msg.action === "toggle-play") {
          setPlaying((p) => !p);
        } else if (msg.action === "step-prev" || msg.action === "step-next") {
          const fps = paramsRef.current?.project.fps || 30;
          const dur = paramsRef.current?.project.duration ?? 8;
          const delta = msg.action === "step-prev" ? -1 : 1;
          const clamped = Math.min(dur, Math.max(0, timeRef.current + delta / fps));
          setPlaying(false);
          setCurrentTime(clamped);
          postToStage({ type: "ml:seek", time: clamped });
          syncSelectionFile(selectedIdRef.current, selectedKindRef.current, clamped);
        }
      } else if (msg.type === "ml:rect") {
        setSelectionRect(msg.rect || null);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [postToStage, syncSelectionFile, commitPatch, api]);

  // Immediately flush current playhead time to selection.json whenever playback pauses
  useEffect(() => {
    if (prevPlayingRef.current && !playing) {
      syncSelectionFile(selectedIdRef.current, selectedKindRef.current, timeRef.current);
    }
    prevPlayingRef.current = playing;
  }, [playing, syncSelectionFile]);

  // Pre-decode project audio clips silently in the background so playback never stutters
  const audioSourcesKey = useMemo(
    () =>
      (params?.audio || [])
        .map((c) => `${c.id}:${String(c.params.src || "")}`)
        .join("|"),
    [params?.audio]
  );

  useEffect(() => {
    const engine = audioEngineRef.current;
    if (!engine || !params || params.project.mediaPlayback || !params.audio.length) return;
    engine.warm(params.audio, timeRef.current);
  }, [audioSourcesKey, projectEpoch, iframeKey, params?.project.mediaPlayback]);

  useEffect(() => {
    const win = window as unknown as {
      __mlAudioStats?: () => { decoded: number; loading: number; activeVoices: number; fallbacks: number };
    };
    win.__mlAudioStats = () =>
      audioEngineRef.current?.getStats() ?? { decoded: 0, loading: 0, activeVoices: 0, fallbacks: 0 };
    return () => {
      delete win.__mlAudioStats;
    };
  }, []);

  const hasTimelinePlayback = Boolean(params && !params.project.mediaPlayback);

  useEffect(() => {
    const engine = audioEngineRef.current;
    if (!playing || !hasTimelinePlayback || !engine) {
      engine?.stopAll();
      return;
    }

    let raf = 0;
    let last = performance.now();

    engine.sync(timeRef.current, paramsRef.current?.audio || []);

    const tick = (now: number) => {
      const curParams = paramsRef.current;
      if (!curParams) return;
      const total = curParams.project.duration || 8;
      // Cap frame dt so window backgrounding / debugger stalls don't leap wildly
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      let next = timeRef.current + dt;
      if (loopSceneRef.current && curParams.scenes?.length) {
        const curScene = curParams.scenes.find(
          (s) => timeRef.current >= s.start && timeRef.current < s.start + s.duration
        );
        if (curScene && next >= curScene.start + curScene.duration) {
          next = curScene.start;
        }
      }
      if (next >= total) next = 0;
      timeRef.current = next;
      setCurrentTime(next);
      postToStage({ type: "ml:seek", time: next });
      engine.sync(next, curParams.audio || []);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      engine.stopAll();
    };
  }, [playing, hasTimelinePlayback, postToStage]);

  useEffect(() => {
    const video = videoRef.current;
    if (!filmSrc || !video) return;
    const onLoadedMetadata = () => {
      video.currentTime = Math.min(timeRef.current, video.duration);
    };
    video.addEventListener("loadedmetadata", onLoadedMetadata);
    if (video.readyState >= 1) onLoadedMetadata();
    return () => video.removeEventListener("loadedmetadata", onLoadedMetadata);
  }, [filmSrc, viewMode]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!playing) {
      video.pause();
      return;
    }
    if (video.ended) video.currentTime = 0;
    video.play().catch(() => setPlaying(false));
  }, [filmSrc, playing, viewMode]);

  const seek = useCallback(
    (t: number) => {
      const dur = paramsRef.current?.project.duration ?? 8;
      const clamped = Math.min(dur, Math.max(0, t));
      setPlaying(false);
      setCurrentTime(clamped);
      const video = videoRef.current;
      if (video) {
        video.pause();
        video.currentTime = clamped;
      } else {
        postToStage({ type: "ml:seek", time: clamped });
      }
      syncSelectionFile(selectedIdRef.current, selectedKindRef.current, clamped);
    },
    [postToStage, syncSelectionFile]
  );

  const jumpScene = useCallback(
    (scene: SceneDef) => {
      const targetTime = Number(
        Math.min(scene.start + 0.8, scene.start + scene.duration * 0.4).toFixed(2)
      );
      seek(targetTime);
      const firstComp = paramsRef.current?.components.find((c) => c.sceneId === scene.id);
      if (firstComp) {
        setSelectedId(firstComp.id);
        setSelectedKind("component");
        postToStage({ type: "ml:select", id: firstComp.id });
        syncSelectionFile(firstComp.id, "component", targetTime);
      }
    },
    [seek, postToStage, syncSelectionFile]
  );

  const selectItem = useCallback(
    (id: string, kind: SelectedItemKind, opts?: { preserveTime?: boolean }) => {
      setSelectedId(id);
      setSelectedKind(kind);
      let nextTime = timeRef.current;
      const shouldSeek = !opts?.preserveTime;

      if (kind === "component") {
        const comp = paramsRef.current?.components.find((c) => c.id === id);
        if (comp && shouldSeek) {
          const outside = nextTime < comp.start || nextTime > comp.start + comp.duration - 0.05;
          if (outside) {
            nextTime = Math.min(comp.start + comp.duration * 0.45, comp.start + 1.2);
            setPlaying(false);
            setCurrentTime(nextTime);
            if (videoRef.current) videoRef.current.currentTime = nextTime;
            else postToStage({ type: "ml:seek", time: nextTime });
          }
        }
        postToStage({ type: "ml:select", id });
      } else if (kind === "audio") {
        const clip = paramsRef.current?.audio.find((a) => a.id === id);
        if (clip && shouldSeek) {
          const outside = nextTime < clip.start || nextTime > clip.start + clip.duration;
          if (outside) {
            nextTime = clip.start + Math.min(0.4, clip.duration * 0.5);
            setPlaying(false);
            setCurrentTime(nextTime);
            if (videoRef.current) videoRef.current.currentTime = nextTime;
            else postToStage({ type: "ml:seek", time: nextTime });
          }
        }
        setSelectionRect(null);
        postToStage({ type: "ml:select", id: null });
      } else {
        setSelectionRect(null);
        postToStage({ type: "ml:select", id: null });
      }

      syncSelectionFile(id, kind, nextTime);
    },
    [postToStage, syncSelectionFile]
  );

  const startResize = (axis: "left" | "right" | "bottom", e: React.PointerEvent) => {
    e.preventDefault();
    setResizingAxis(axis);
    const startX = e.clientX;
    const startY = e.clientY;
    const origLeft = effectiveLeftW;
    const origRight = effectiveRightW;
    const origBottom = effectiveBottomH;

    let latestLeft = origLeft;
    let latestRight = origRight;
    let latestBottom = origBottom;

    const onMove = (me: PointerEvent) => {
      if (axis === "left") {
        latestLeft = Math.max(196, Math.min(360, Math.round(origLeft + (me.clientX - startX))));
        setLeftW(latestLeft);
      } else if (axis === "right") {
        latestRight = Math.max(248, Math.min(400, Math.round(origRight - (me.clientX - startX))));
        setRightW(latestRight);
      } else {
        latestBottom = Math.max(180, Math.min(380, Math.round(origBottom - (me.clientY - startY))));
        setBottomH(latestBottom);
      }
    };

    const onUp = () => {
      setResizingAxis(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      api("settings:patch", {
        layout: { leftW: latestLeft, rightW: latestRight, bottomH: latestBottom },
      }).catch(() => {});
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleChangeBgParam = useCallback(
    (key: string, value: string | number) => {
      if (!params?.background) return;
      commitPatch(
        {
          ...params,
          background: {
            ...params.background,
            params: { ...params.background.params, [key]: value },
          },
        },
        "background",
        params.background.id,
        { params: { [key]: value } }
      );
    },
    [params, commitPatch]
  );

  const handleChangeCompParam = useCallback(
    (key: string, value: string | number) => {
      if (!params || !selectedId) return;
      commitPatch(
        {
          ...params,
          components: params.components.map((c) =>
            c.id === selectedId ? { ...c, params: { ...c.params, [key]: value } } : c
          ),
        },
        "component",
        selectedId,
        { params: { [key]: value } }
      );
    },
    [params, selectedId, commitPatch]
  );

  const handleChangeCompTiming = useCallback(
    (field: "start" | "duration", value: number) => {
      if (!params || !selectedId) return;
      const comp = params.components.find((c) => c.id === selectedId);
      if (!comp) return;
      const scene = comp.sceneId ? params.scenes.find((s) => s.id === comp.sceneId) : null;
      const minStart = scene ? scene.start : 0;
      const maxEnd = scene ? Math.min(params.project.duration, scene.start + scene.duration) : params.project.duration;
      let nextStart = comp.start;
      let nextDur = comp.duration;
      if (field === "start") {
        nextStart = Number(Math.max(minStart, Math.min(maxEnd - 0.1, value)).toFixed(2));
        nextDur = Number(Math.min(nextDur, maxEnd - nextStart).toFixed(2));
      } else {
        nextDur = Number(Math.max(0.1, Math.min(maxEnd - nextStart, value)).toFixed(2));
      }
      commitPatch(
        {
          ...params,
          components: params.components.map((c) =>
            c.id === selectedId ? { ...c, start: nextStart, duration: nextDur } : c
          ),
        },
        "component",
        selectedId,
        { start: nextStart, duration: nextDur }
      );
    },
    [params, selectedId, commitPatch]
  );

  const handleChangeAudio = useCallback(
    (patch: { start?: number; duration?: number; speed?: number; volume?: number; muted?: boolean; mediaStart?: number }) => {
      if (!params || !selectedId) return;
      const clip = params.audio.find((a) => a.id === selectedId);
      if (!clip) return;
      const totalDur = params.project.duration;
      const nextSpeed = patch.speed ?? clip.params.speed;
      const nextVol = Number(Math.max(0, Math.min(1, patch.volume ?? clip.params.volume)).toFixed(2));
      const nextMuted = patch.muted !== undefined ? patch.muted : Boolean(clip.params.muted);
      const nextMediaStart =
        patch.mediaStart !== undefined
          ? Number(Math.max(0, patch.mediaStart).toFixed(2))
          : Math.max(0, Number(clip.params.mediaStart ?? 0));
      const nextStart =
        patch.start !== undefined
          ? Number(Math.max(0, Math.min(totalDur - 0.1, patch.start)).toFixed(2))
          : clip.start;
      const rawDur =
        patch.speed !== undefined
          ? Number(((clip.baseDuration - nextMediaStart) / nextSpeed).toFixed(2))
          : patch.duration !== undefined
            ? Number(patch.duration.toFixed(2))
            : clip.duration;
      const nextDuration = Number(Math.max(0.1, Math.min(totalDur - nextStart, rawDur)).toFixed(2));

      const next: ProjectParams = {
        ...params,
        audio: params.audio.map((a) =>
          a.id === selectedId
            ? {
                ...a,
                start: nextStart,
                duration: nextDuration,
                params: { ...a.params, speed: nextSpeed, volume: nextVol, muted: nextMuted, mediaStart: nextMediaStart },
              }
            : a
        ),
      };
      commitPatch(next, "audio", selectedId, {
        start: nextStart,
        duration: nextDuration,
        params: { speed: nextSpeed, volume: nextVol, muted: nextMuted ? 1 : 0, mediaStart: nextMediaStart },
      });
    },
    [params, selectedId, commitPatch]
  );

  const handleMoveTimelineClip = useCallback(
    (
      id: string,
      kind: "component" | "audio",
      start: number,
      duration: number,
      commit: boolean,
      mediaStart?: number
    ) => {
      const cur = paramsRef.current;
      if (!cur) return;
      const next: ProjectParams =
        kind === "component"
          ? {
              ...cur,
              components: cur.components.map((c) =>
                c.id === id
                  ? {
                      ...c,
                      start,
                      duration,
                      ...(mediaStart !== undefined ? { params: { ...c.params, mediaStart } } : {}),
                    }
                  : c
              ),
            }
          : {
              ...cur,
              audio: cur.audio.map((a) =>
                a.id === id
                  ? {
                      ...a,
                      start,
                      duration,
                      ...(mediaStart !== undefined ? { params: { ...a.params, mediaStart } } : {}),
                    }
                  : a
              ),
            };
      setParams(next);
      postToStage({ type: "ml:apply-params", params: next });
      if (commit) {
        persistPatch(
          kind,
          id,
          {
            start,
            duration,
            ...(mediaStart !== undefined ? { params: { mediaStart } } : {}),
          },
          true
        );
      }
    },
    [postToStage, persistPatch]
  );

  const handleUploadImage = useCallback(
    async (file: File, target: "bg" | "comp", paramKey: string) => {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const { data: res } = await api<{ ok?: boolean; path?: string }>("upload", {
        filename: file.name,
        dataUrl,
      });
      if (!res.ok || !res.path || !paramsRef.current) return;
      const uploadedPath = res.path;

      if (target === "bg") {
        const background = paramsRef.current.background;
        if (!background) return;
        commitPatch(
          {
            ...paramsRef.current,
            background: {
              ...background,
              params: {
                ...background.params,
                mode: "image",
                [paramKey]: uploadedPath,
              },
            },
          },
          "background",
          background.id,
          { params: { mode: "image", [paramKey]: uploadedPath } },
          true
        );
      } else if (selectedIdRef.current) {
        const compId = selectedIdRef.current;
        commitPatch(
          {
            ...paramsRef.current,
            components: paramsRef.current.components.map((c) =>
              c.id === compId ? { ...c, params: { ...c.params, [paramKey]: uploadedPath } } : c
            ),
          },
          "component",
          compId,
          { params: { [paramKey]: uploadedPath } },
          true
        );
      }
    },
    [commitPatch, api]
  );

  const handleResetSelected = useCallback(async () => {
    if (!selectedId || !(await flushPendingPatches())) return;
    try {
      const result = await api("reset-item", { itemId: selectedId });
      if (!result.ok) flashNotice(result.data.error || "重置失败");
    } catch {
      flashNotice("重置失败，请检查工程文件");
    }
  }, [selectedId, api, flushPendingPatches, flashNotice]);

  const handleAlignCenter = useCallback(
    (axis: "x" | "y") => {
      if (!selectedId || selectedKind !== "component") return;
      postToStage({ type: "ml:align-center", id: selectedId, axis });
    },
    [selectedId, selectedKind, postToStage]
  );

  const handleCopyContext = useCallback(async (): Promise<boolean> => {
    syncSelectionFile(selectedIdRef.current, selectedKindRef.current, timeRef.current);
    const id = selectedIdRef.current || "";
    const t = timeRef.current.toFixed(2);
    const text = selectionPath
      ? `请读取 ${selectionPath}（当前选中 ${id}，时间 ${t}s）`
      : `当前选中 ${id}，时间 ${t}s`;
    try {
      if (desktop?.copyText) {
        const res = await desktop.copyText(text);
        return Boolean(res?.ok);
      }
      if (!navigator.clipboard?.writeText) return false;
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }, [syncSelectionFile, selectionPath, desktop]);

  const handleUndo = useCallback(async () => {
    if (!(await flushPendingPatches())) return;
    try {
      const { status, data: res } = await api<Record<string, any>>("undo");
      if (res.rev) revRef.current = res.rev;
      if (res.params) {
        setParams(res.params);
        setIndex(res.index);
        postToStage({ type: "ml:apply-params", params: res.params });
      }
      if (typeof res.canUndo === "boolean") setCanUndo(res.canUndo);
      if (typeof res.canRedo === "boolean") setCanRedo(res.canRedo);
      if (status === 409 || res.conflict) {
        flashNotice(res.error || "撤销已阻止：该字段已被外部修改");
      } else if (status >= 400 && status !== 400) {
        flashNotice(res.error || "撤销失败");
      } else if (res.params) {
        pushLog("已撤销上一步修改", "info");
      }
    } catch {
      flashNotice("撤销失败");
    }
  }, [flushPendingPatches, api, postToStage, flashNotice, pushLog]);

  const handleRedo = useCallback(async () => {
    if (!(await flushPendingPatches())) return;
    try {
      const { status, data: res } = await api<Record<string, any>>("redo");
      if (res.rev) revRef.current = res.rev;
      if (res.params) {
        setParams(res.params);
        setIndex(res.index);
        postToStage({ type: "ml:apply-params", params: res.params });
      }
      if (typeof res.canUndo === "boolean") setCanUndo(res.canUndo);
      if (typeof res.canRedo === "boolean") setCanRedo(res.canRedo);
      if (status === 409 || res.conflict) {
        flashNotice(res.error || "重做已阻止：该字段已被外部修改");
      } else if (status >= 400 && status !== 400) {
        flashNotice(res.error || "重做失败");
      } else if (res.params) {
        pushLog("已重做修改", "info");
      }
    } catch {
      flashNotice("重做失败");
    }
  }, [flushPendingPatches, api, postToStage, flashNotice, pushLog]);

  undoRef.current = handleUndo;
  redoRef.current = handleRedo;

  const handleExport = useCallback(async () => {
    let outputPath: string | undefined;
    if (desktop) {
      const base = (paramsRef.current?.project.name || "motion-lab").replace(/[\\/:*?"<>|]+/g, "_");
      const chosen = await desktop.pickSaveMp4(`${base}.mp4`);
      if (!chosen) return;
      outputPath = chosen;
    }
    if (!(await flushPendingPatches())) return;
    const res = await api<{ error?: string }>("render:start", outputPath ? { outputPath } : {});
    if (!res.ok) {
      flashNotice(res.data?.error || "导出启动失败");
    }
  }, [desktop, api, flashNotice, flushPendingPatches]);

  const handleCancelRender = useCallback(() => {
    api("render:cancel").catch(() => {});
  }, [api]);

  const handleRevealRender = useCallback(
    (filePath: string) => {
      desktop?.revealInFolder(filePath).catch(() => {});
    },
    [desktop]
  );

  const enterEditor = useCallback(() => {
    setSaveNotice(null);
    setHasEnteredEditor(true);
    setViewMode("editor");
  }, []);

  const handleGoHome = useCallback(async () => {
    if (!(await flushPendingPatches())) return;
    setPlaying(false);
    setSwitcherOpen(false);
    setStageLoaded(false);
    setSaveNotice(null);
    setViewMode("home");
    void loadProjectsList();
  }, [flushPendingPatches, loadProjectsList]);

  const handleOpenLocal = useCallback(async (path?: string) => {
    if (!(await flushPendingPatches())) return;

    const res = await api<{ ok?: boolean; unchanged?: boolean; error?: string }>(
      "local-source",
      path ? { path } : { useDefault: true }
    );
    if (!res.ok) throw new Error(res.data?.error || "无法读取本地文件");
    setLocalOpen(false);
    setSwitcherOpen(false);
    if (!res.data?.unchanged) {
      await loadWorkspaceState(true);
    }
    void loadProjectsList();
    enterEditor();
  }, [api, flushPendingPatches, loadWorkspaceState, loadProjectsList, enterEditor]);

  const handleQuickCreateProject = useCallback(async () => {
    if (!(await flushPendingPatches())) return;
    const res = await api<{ ok?: boolean; error?: string }>("new-project", {});
    if (!res.ok) throw new Error(res.data?.error || "新建项目失败");
    setLocalOpen(false);
    setSwitcherOpen(false);
    await loadWorkspaceState(true);
    void loadProjectsList();
    enterEditor();
  }, [api, flushPendingPatches, loadWorkspaceState, loadProjectsList, enterEditor]);

  const handleNewProject = useCallback(async (customDirectory?: string) => {
    if (!(await flushPendingPatches())) return;
    let directory: string | undefined = customDirectory?.trim() || undefined;
    let createInParent = Boolean(directory);
    if (!directory && desktop) {
      const picker = desktop.pickNewProjectFolder || desktop.pickFolder;
      const picked = await picker();
      if (!picked) return;
      directory = picked;
      createInParent = true;
    }
    const res = await api<{ ok?: boolean; error?: string }>(
      "new-project",
      directory ? { directory, createInParent } : {}
    );
    if (!res.ok) throw new Error(res.data?.error || "新建工程失败");
    setLocalOpen(false);
    setSwitcherOpen(false);
    await loadWorkspaceState(true);
    void loadProjectsList();
    enterEditor();
  }, [desktop, api, flushPendingPatches, loadWorkspaceState, loadProjectsList, enterEditor]);

  const handleSelectProjectSummary = useCallback(
    async (project: ProjectSummary) => {
      if (project.missing) {
        flashNotice("该项目文件已移动或缺失");
        return;
      }
      if (project.isCurrent) {
        setSwitcherOpen(false);
        enterEditor();
        return;
      }
      if (project.isDefault) {
        await handleOpenLocal(undefined);
      } else {
        await handleOpenLocal(project.entryPath);
      }
    },
    [enterEditor, handleOpenLocal, flashNotice]
  );

  const handleRenameProject = useCallback(
    async (entryPath: string, name: string): Promise<boolean> => {
      const res = await api<{
        ok?: boolean;
        projects?: ProjectSummary[];
        recentProjects?: RecentProject[];
        error?: string;
      }>("projects:rename", { entryPath, name });
      if (res.ok && res.data?.ok) {
        if (Array.isArray(res.data.projects)) setProjects(res.data.projects);
        if (Array.isArray(res.data.recentProjects)) setRecentProjects(res.data.recentProjects);
        flashNotice(`已重命名为「${name}」`);
        return true;
      }
      flashNotice(res.data?.error || "重命名失败");
      return false;
    },
    [api, flashNotice]
  );

  const handleRemoveProject = useCallback(
    async (entryPath: string) => {
      const res = await api<{
        ok?: boolean;
        removedCurrent?: boolean;
        projects?: ProjectSummary[];
        recentProjects?: RecentProject[];
        error?: string;
      }>("projects:remove", { entryPath });
      if (res.ok && res.data?.ok) {
        if (Array.isArray(res.data.projects)) setProjects(res.data.projects);
        if (Array.isArray(res.data.recentProjects)) setRecentProjects(res.data.recentProjects);
        if (res.data.removedCurrent) {
          setHasEnteredEditor(false);
          void loadWorkspaceState(true);
        }
        flashNotice("已从列表移除（原文件保留在磁盘）");
      } else {
        flashNotice(res.data?.error || "移除失败");
      }
    },
    [api, flashNotice, loadWorkspaceState]
  );

  const handleRevealDirectory = useCallback(
    (directory: string) => {
      if (directory) desktop?.openPath?.(directory).catch(() => {});
    },
    [desktop]
  );

  const handleImportSubmit = useCallback(async () => {
    if (!importCode.trim() || importing) return;
    setImporting(true);
    try {
      if (!(await flushPendingPatches())) return;
      const res = await api<{ ok?: boolean; error?: string }>("import-html", { html: importCode });
      if (res.ok && res.data?.ok) {
        setImportOpen(false);
        setImportCode("");
        await loadWorkspaceState(true);
        void loadProjectsList();
        enterEditor();
      } else {
        flashNotice(res.data?.error || "加载代码失败");
      }
    } finally {
      setImporting(false);
    }
  }, [importCode, importing, api, flushPendingPatches, flashNotice, loadWorkspaceState, loadProjectsList, enterEditor]);

  const handleImportHtmlFile = useCallback(async (file: File) => {
    try {
      if (!(await flushPendingPatches())) return;
      const html = await file.text();
      if (!html.trim()) {
        flashNotice("所选 HTML 文件为空");
        return;
      }
      const title = file.name.replace(/\.(?:html|htm)$/i, "").trim() || "导入动效";
      const res = await api<{ ok?: boolean; error?: string }>("import-html", { html, name: title });
      if (res.ok && res.data?.ok) {
        setLocalOpen(false);
        setSwitcherOpen(false);
        await loadWorkspaceState(true);
        void loadProjectsList();
        enterEditor();
      } else {
        flashNotice(res.data?.error || "导入 HTML 失败");
      }
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : "无法读取所选 HTML 文件");
    }
  }, [api, flushPendingPatches, flashNotice, loadWorkspaceState, loadProjectsList, enterEditor]);

  // Drag-and-drop local folder / HTML / MP4 directly onto Motion Lab window (Desktop & Web parity)
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        e.preventDefault();
        setDragOverFile(true);
      }
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragOverFile(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      setDragOverFile(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const droppedPath = desktop?.getPathForFile
        ? desktop.getPathForFile(file)
        : (file as File & { path?: string }).path;
      if (droppedPath) {
        handleOpenLocal(droppedPath).catch((err) => {
          flashNotice(err instanceof Error ? err.message : "无法打开拖入的文件");
        });
      } else if (/\.(?:html|htm)$/i.test(file.name)) {
        void handleImportHtmlFile(file);
      } else {
        setLocalOpen(true);
        flashNotice("浏览器安全限制无法读取目录路径，请在此粘贴本地路径");
      }
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [desktop, handleOpenLocal, handleImportHtmlFile, flashNotice]);

  const handleStepFrame = useCallback(
    (delta: number) => {
      const fps = paramsRef.current?.project.fps || 30;
      seek(timeRef.current + delta / fps);
    },
    [seek]
  );

  const handlePickFolderDirect = useCallback(async () => {
    if (!desktop) {
      setLocalOpen(true);
      return;
    }
    const chosen = await desktop.pickFolder();
    if (!chosen) return;
    handleOpenLocal(chosen).catch((err) => {
      flashNotice(err instanceof Error ? err.message : "无法读取所选目录");
    });
  }, [desktop, handleOpenLocal, flashNotice]);

  const handlePickFileDirect = useCallback(async () => {
    if (!desktop) {
      webHtmlInputRef.current?.click();
      return;
    }
    const chosen = await desktop.pickFile();
    if (!chosen) return;
    handleOpenLocal(chosen).catch((err) => {
      flashNotice(err instanceof Error ? err.message : "无法读取所选文件");
    });
  }, [desktop, handleOpenLocal, flashNotice]);

  const handleSwitchProjectFromMenu = useCallback(
    (targetPath?: string) => {
      handleOpenLocal(targetPath).catch((err) => {
        flashNotice(err instanceof Error ? err.message : "无法切换工程");
      });
    },
    [handleOpenLocal, flashNotice]
  );

  const handleResetLayout = useCallback(() => {
    setLeftW(DEFAULT_LEFT);
    setRightW(DEFAULT_RIGHT);
    setBottomH(DEFAULT_BOTTOM);
    api("settings:patch", {
      layout: { leftW: DEFAULT_LEFT, rightW: DEFAULT_RIGHT, bottomH: DEFAULT_BOTTOM },
    }).catch(() => {});
    flashNotice("已重置面板布局");
  }, [api, flashNotice]);

  const handleOpenProjectFolder = useCallback(() => {
    if (projectDir) desktop?.openPath?.(projectDir).catch(() => {});
  }, [desktop, projectDir]);

  const handleOpenRendersFolder = useCallback(() => {
    const dir = exportDir || rendersDir;
    if (dir) desktop?.openPath?.(dir).catch(() => {});
  }, [desktop, exportDir, rendersDir]);

  const handleRefreshStage = useCallback(async () => {
    if (!(await flushPendingPatches())) return;
    try {
      const res = await api<Record<string, any>>("refresh");
      if (!res.ok || !res.data?.params) throw new Error(res.data?.error || "无法读取工程");
      const { params, index, rev } = res.data;
      setParams(params);
      setIndex(index);
      revRef.current = rev;
      setCurrentTime(t => Math.min(t, params.project.duration));
      audioEngineRef.current?.clearCache();
      setStageLoaded(false);
      setIframeKey(k => k + 1);
      flashNotice("已重新读取工程");
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : "刷新失败");
    }
  }, [api, flushPendingPatches, flashNotice]);

  const handleLintProject = useCallback(async () => {
    if (!(await flushPendingPatches())) return;
    flashNotice("正在体检工程规范…");
    const res = await api<{
      ok?: boolean;
      filesScanned?: number;
      errorCount?: number;
      warningCount?: number;
      targetFile?: string;
      findings?: Array<{ message?: string }>;
      error?: string;
    }>("lint");
    if (!res.ok) {
      flashNotice(res.data?.error || "体检执行失败");
      return;
    }
    const scanned = Number(res.data?.filesScanned ?? 0);
    const errs = Number(res.data?.errorCount ?? 0);
    const warns = Number(res.data?.warningCount ?? 0);
    if (res.data?.ok === true && scanned > 0 && errs === 0) {
      const suffix = res.data.targetFile ? ` (${res.data.targetFile})` : "";
      flashNotice(
        warns === 0
          ? `规范体检通过${suffix} · 0 错误 0 警告`
          : `规范体检通过${suffix} · 0 错误 ${warns} 警告`
      );
    } else if (errs > 0) {
      const firstMsg = res.data?.findings?.[0]?.message || "";
      flashNotice(`发现 ${errs} 处规范错误${firstMsg ? `：${firstMsg.slice(0, 28)}` : ""}`);
    } else {
      flashNotice(res.data?.error || "体检未通过：未扫描到有效 HTML 文件");
    }
  }, [api, flushPendingPatches, flashNotice]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && helpOpen) {
        e.preventDefault();
        setHelpOpen(false);
        return;
      }
      if (e.key === "Escape" && importOpen) {
        e.preventDefault();
        setImportOpen(false);
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const lower = e.key.toLowerCase();
      const tag = (e.target as HTMLElement | null)?.tagName;
      const editing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if ((e.key === "?" || (e.shiftKey && e.code === "Slash")) && !mod && !e.altKey && !editing) {
        e.preventDefault();
        setHelpOpen((v) => !v);
        return;
      }
      if (mod && lower === "o" && !editing) {
        e.preventDefault();
        void handlePickFolderDirect();
        return;
      }
      if (mod && lower === "n" && !editing) {
        e.preventDefault();
        handleQuickCreateProject().catch((err) =>
          flashNotice(err instanceof Error ? err.message : "新建项目失败")
        );
        return;
      }
      if (mod && e.shiftKey && lower === "v" && !editing) {
        e.preventDefault();
        setImportOpen(true);
        return;
      }
      if (viewMode !== "editor") return;
      if (mod && lower === "s") {
        e.preventDefault();
        void flushPendingPatches();
        return;
      }
      if (mod && lower === "e") {
        e.preventDefault();
        void handleExport();
        return;
      }
      if (mod && lower === "r") {
        e.preventDefault();
        void handleRefreshStage();
        return;
      }
      if (mod && e.shiftKey && lower === "c" && !editing) {
        e.preventDefault();
        handleCopyContext().then((ok) => {
          flashNotice(ok ? "已复制 Agent 协同指令" : "复制失败，请检查剪贴板权限");
        });
        return;
      }
      if (tag === "TEXTAREA") return;
      if (mod && lower === "z") {
        if (tag === "INPUT" && (e.target as HTMLInputElement).type === "text") return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && lower === "y") {
        if (tag === "INPUT" && (e.target as HTMLInputElement).type === "text") return;
        e.preventDefault();
        handleRedo();
        return;
      }
      if (editing) return;
      if (lower === "h" && !mod && !e.altKey) {
        e.preventDefault();
        setHideOverlay((v) => !v);
      } else if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleStepFrame(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleStepFrame(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    handleStepFrame,
    flushPendingPatches,
    handlePickFolderDirect,
    handleExport,
    handleQuickCreateProject,
    handleRefreshStage,
    handleCopyContext,
    flashNotice,
    importOpen,
    helpOpen,
    viewMode,
  ]);

  const selectedBg =
    selectedKind === "background" && params?.background ? params.background : null;
  const selectedComp =
    selectedKind === "component"
      ? params?.components.find((c) => c.id === selectedId) || null
      : null;
  const selectedAudio =
    selectedKind === "audio"
      ? params?.audio.find((a) => a.id === selectedId) || null
      : null;

  const sourceLine =
    selectedBg
      ? index?.background?.line || selectedBg.line
      : selectedComp
        ? index?.components.find((c) => c.id === selectedComp.id)?.line || selectedComp.line
        : 1;

  const sharedOverlays = (
    <>
      <input
        ref={webHtmlInputRef}
        type="file"
        accept=".html,.htm,text/html"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleImportHtmlFile(file);
        }}
      />
      {dragOverFile && (
        <div className="ml-drop-overlay">
          <div className="ml-drop-card">
            {desktop ? "松开打开工程目录 / HTML / MP4" : "松开导入 HTML 动效文件"}
          </div>
        </div>
      )}

      {localOpen && (
        <LocalSourceDialog
          currentPath={localPath}
          recentProjects={recentProjects}
          onSwitch={handleOpenLocal}
          onNewProject={handleNewProject}
          onPickHtmlFile={() => webHtmlInputRef.current?.click()}
          onClose={() => setLocalOpen(false)}
        />
      )}

      {helpOpen && (
        <HelpDialog
          isDesktop={Boolean(desktop)}
          onClose={() => setHelpOpen(false)}
        />
      )}

      {importOpen && (
        <div
          className="ml-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="粘贴 HTML / GSAP 代码"
          onClick={() => setImportOpen(false)}
        >
          <div className="ml-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ml-modal-head">
              <span className="ml-modal-title">粘贴 HTML / GSAP 代码</span>
              <button
                type="button"
                className="ml-icon-btn"
                title="关闭 (Esc)"
                onClick={() => setImportOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="ml-modal-note">
              将自动在工作区新建独立临时工程加载，不会覆盖或破坏当前正在编辑的工程。
            </div>
            <textarea
              className="ml-code-area"
              spellCheck={false}
              placeholder="粘贴任意完整 HTML 或片段代码，加载后将自动识别图层并支持点选、拖拽与精修…"
              value={importCode}
              onChange={(e) => setImportCode(e.target.value)}
            />
            <div className="ml-modal-foot">
              <div />
              <div className="ml-modal-foot-right">
                <button
                  type="button"
                  className="ml-text-action"
                  disabled={importing}
                  onClick={() => setImportOpen(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ml-export-btn"
                  disabled={importing || !importCode.trim()}
                  onClick={handleImportSubmit}
                >
                  {importing ? "加载中…" : "新建并加载"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (viewMode === "home") {
    return (
      <>
        <ProjectHome
          theme={theme}
          isDesktop={Boolean(desktop)}
          projects={projects}
          loading={projectsLoading}
          hasActiveSession={hasEnteredEditor && Boolean(params)}
          activeProjectName={params?.project.name}
          renderState={renderState}
          notice={saveNotice}
          onToggleTheme={handleToggleTheme}
          onOpenHelp={() => setHelpOpen(true)}
          onResumeCurrent={enterEditor}
          onCancelRender={handleCancelRender}
          onRevealRender={handleRevealRender}
          onCreateProject={async () => {
            try {
              await handleQuickCreateProject();
            } catch (err) {
              flashNotice(err instanceof Error ? err.message : "新建项目失败");
            }
          }}
          onCreateProjectInFolder={async () => {
            try {
              await handleNewProject();
            } catch (err) {
              flashNotice(err instanceof Error ? err.message : "新建项目失败");
            }
          }}
          onOpenFolder={handlePickFolderDirect}
          onOpenFile={handlePickFileDirect}
          onOpenLocalDialog={() => setLocalOpen(true)}
          onOpenImport={() => setImportOpen(true)}
          onSelectProject={async (project) => {
            try {
              await handleSelectProjectSummary(project);
            } catch (err) {
              flashNotice(err instanceof Error ? err.message : "无法打开项目");
            }
          }}
          onRenameProject={handleRenameProject}
          onRemoveProject={handleRemoveProject}
          onRevealDirectory={handleRevealDirectory}
          onRefreshList={loadProjectsList}
        />
        {sharedOverlays}
      </>
    );
  }

  return (
    <div
      className="ml-shell"
      style={{ gridTemplateRows: `42px minmax(0, 1fr) 1px ${effectiveBottomH}px 26px` }}
    >
      <TopBar
        theme={theme}
        canUndo={canUndo}
        canRedo={canRedo}
        hasSelection={Boolean(selectedId)}
        hideOverlay={hideOverlay}
        renderState={renderState}
        saveStatus={saveStatus}
        saveNotice={saveNotice}
        isDesktop={Boolean(desktop)}
        localPath={localPath}
        recentProjects={recentProjects}
        onPickFolder={() => void handlePickFolderDirect()}
        onPickFile={() => void handlePickFileDirect()}
        onOpenLocalDialog={() => setLocalOpen(true)}
        onSwitchProject={handleSwitchProjectFromMenu}
        onQuickCreateProject={() => {
          handleQuickCreateProject().catch((err) =>
            flashNotice(err instanceof Error ? err.message : "新建项目失败")
          );
        }}
        onNewProject={() => {
          handleNewProject().catch((err) =>
            flashNotice(err instanceof Error ? err.message : "新建工程失败")
          );
        }}
        onOpenImport={() => setImportOpen(true)}
        onGoHome={() => void handleGoHome()}
        onOpenProjectFolder={handleOpenProjectFolder}
        onOpenRendersFolder={handleOpenRendersFolder}
        onLintProject={() => void handleLintProject()}
        onRefreshStage={() => void handleRefreshStage()}
        onToggleOverlay={() => setHideOverlay((v) => !v)}
        onCopyContext={() => {
          handleCopyContext().then((ok) => {
            flashNotice(ok ? "已复制 Agent 协同指令" : "复制失败，请检查剪贴板权限");
          });
        }}
        onResetLayout={handleResetLayout}
        onOpenHelp={() => setHelpOpen(true)}
        onToggleTheme={handleToggleTheme}
        onUndo={() => void handleUndo()}
        onRedo={() => void handleRedo()}
        onExport={handleExport}
        onCancelRender={handleCancelRender}
        onRevealRender={handleRevealRender}
      />

      <div
        className="ml-main"
        style={{ gridTemplateColumns: `${effectiveLeftW}px 1px minmax(0, 1fr) 1px ${effectiveRightW}px` }}
      >
        <ComponentTree
          background={params?.background || null}
          scenes={params?.scenes || []}
          components={params?.components || []}
          audio={params?.audio || []}
          activeSceneId={activeSceneId}
          selectedId={selectedId}
          onSelect={selectItem}
          onJumpScene={jumpScene}
        />

        <div
          className={`ml-splitter-v${resizingAxis === "left" ? " dragging" : ""}`}
          title="拖拽调宽，双击复位"
          onPointerDown={(e) => startResize("left", e)}
          onDoubleClick={() => setLeftW(DEFAULT_LEFT)}
        />

        <StageViewport
          ready={Boolean(params)}
          stageLoaded={stageLoaded}
          isDesktop={Boolean(desktop)}
          projectName={params?.project.name || "Motion Lab"}
          localPath={localPath}
          projects={projects}
          switcherOpen={switcherOpen}
          hideOverlay={hideOverlay}
          width={params?.project.width || 1920}
          height={params?.project.height || 1080}
          iframeRef={iframeRef}
          iframeKey={iframeKey}
          stageKey={`${projectEpoch}-${iframeKey}`}
          stageSrc={stageSrc}
          selectionRect={selectionRect}
          snapGuides={snapGuides}
          selectedLabel={selectedComp?.label || null}
          isResizingLayout={resizingAxis !== null}
          videoSrc={filmSrc}
          videoRef={videoRef}
          onToggleSwitcher={() => {
            setSwitcherOpen((open) => {
              if (!open) void loadProjectsList();
              return !open;
            });
          }}
          onCloseSwitcher={() => setSwitcherOpen(false)}
          onSelectProject={(project) => {
            handleSelectProjectSummary(project).catch((err) =>
              flashNotice(err instanceof Error ? err.message : "无法切换项目")
            );
          }}
          onCreateProject={() => {
            handleQuickCreateProject().catch((err) =>
              flashNotice(err instanceof Error ? err.message : "新建项目失败")
            );
          }}
          onPickFolder={() => void handlePickFolderDirect()}
          onPickFile={() => void handlePickFileDirect()}
          onOpenLocalDialog={() => setLocalOpen(true)}
          onGoHome={() => void handleGoHome()}
          onToggleOverlay={() => setHideOverlay((v) => !v)}
          onVideoReady={() => setStageLoaded(true)}
          onMediaTime={setCurrentTime}
          onMediaPause={() => setPlaying(false)}
          onMediaClick={() => {
            if (film) selectItem(film.id, "component");
          }}
          onScaleChange={setStageScale}
        />

        <div
          className={`ml-splitter-v${resizingAxis === "right" ? " dragging" : ""}`}
          title="拖拽调宽，双击复位"
          onPointerDown={(e) => startResize("right", e)}
          onDoubleClick={() => setRightW(DEFAULT_RIGHT)}
        />

        <Inspector
          background={selectedBg}
          component={selectedComp}
          audio={selectedAudio}
          scenes={params?.scenes || []}
          projectDuration={params?.project.duration || 10}
          sourceLine={sourceLine}
          selectionPath={selectionPath}
          onChangeBgParam={handleChangeBgParam}
          onChangeCompParam={handleChangeCompParam}
          onChangeCompTiming={handleChangeCompTiming}
          onChangeAudio={handleChangeAudio}
          onUploadImage={handleUploadImage}
          onAlignCenter={handleAlignCenter}
          onCopyContext={handleCopyContext}
          onResetSelected={handleResetSelected}
        />
      </div>

      <div
        className={`ml-splitter-h${resizingAxis === "bottom" ? " dragging" : ""}`}
        title="拖拽调高，双击复位"
        onPointerDown={(e) => startResize("bottom", e)}
        onDoubleClick={() => setBottomH(DEFAULT_BOTTOM)}
      />

      <Timeline
        leftWidth={effectiveLeftW}
        currentTime={currentTime}
        duration={params?.project.duration || 8}
        playing={playing}
        loopScene={loopScene}
        scenes={params?.scenes || []}
        activeSceneId={activeSceneId}
        components={params?.components || []}
        audio={params?.audio || []}
        selectedId={selectedId}
        onTogglePlay={() => setPlaying((p) => !p)}
        onToggleLoopScene={() => setLoopScene((v) => !v)}
        onSeek={seek}
        onStepFrame={handleStepFrame}
        onSelect={selectItem}
        onJumpScene={jumpScene}
        onMoveClip={handleMoveTimelineClip}
      />

      <StatusBar
        scale={stageScale}
        width={params?.project.width || 1920}
        height={params?.project.height || 1080}
        fps={params?.project.fps || 30}
        currentTime={currentTime}
        duration={params?.project.duration || 8}
        activeSceneLabel={params?.scenes.find((s) => s.id === activeSceneId)?.label}
        saveStatus={saveStatus}
        logs={logs}
        onClearLogs={() => setLogs([])}
      />

      {sharedOverlays}
    </div>
  );
}
