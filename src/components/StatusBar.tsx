import { ChevronUp, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface LogEntry {
  id: number;
  time: string;
  level: "info" | "ok" | "warn" | "error";
  text: string;
}

interface StatusBarProps {
  scale: number;
  width: number;
  height: number;
  fps: number;
  currentTime: number;
  duration: number;
  activeSceneLabel?: string;
  saveStatus: "idle" | "saving" | "saved" | "error" | "watch-error";
  logs: LogEntry[];
  onClearLogs: () => void;
}

export function StatusBar({
  scale,
  width,
  height,
  fps,
  currentTime,
  duration,
  activeSceneLabel,
  saveStatus,
  logs,
  onClearLogs,
}: StatusBarProps) {
  const [logOpen, setLogOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!logOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (anchorRef.current?.contains(ev.target as Node)) return;
      setLogOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setLogOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [logOpen]);

  const safeFps = fps > 0 ? fps : 30;
  const totalFrames = Math.max(1, Math.round(duration * safeFps));
  const curFrame = Math.min(totalFrames, Math.max(0, Math.round(currentTime * safeFps)));
  const scalePct = `${(Math.max(0.01, scale) * 100).toFixed(1)}%`;
  const latest = logs[logs.length - 1] || null;
  const hasError = saveStatus === "error" || saveStatus === "watch-error" || latest?.level === "error";
  const isBusy = saveStatus === "saving";

  return (
    <footer className="ml-statusbar" aria-label="状态栏">
      <div className="ml-statusbar-left">
        <span className="ml-statusbar-item strong tabular" title="当前画布预览缩放比例">
          {scalePct}
        </span>
        <span className="ml-statusbar-sep" aria-hidden="true" />
        <span className="ml-statusbar-item tabular" title="画布分辨率与帧率">
          {width} × {height} px ({Number(safeFps.toFixed(2))} fps)
        </span>
        <span className="ml-statusbar-sep" aria-hidden="true" />
        <span className="ml-statusbar-item tabular" title="当前帧 / 总帧数">
          帧 {curFrame} / {totalFrames}
        </span>
        {activeSceneLabel && (
          <>
            <span className="ml-statusbar-sep ml-statusbar-hide-sm" aria-hidden="true" />
            <span className="ml-statusbar-item ml-statusbar-scene ml-statusbar-hide-sm" title="当前分镜">
              {activeSceneLabel}
            </span>
          </>
        )}
      </div>

      <div ref={anchorRef} className="ml-statusbar-right">
        <button
          type="button"
          className={`ml-statusbar-log-btn${logOpen ? " open" : ""}${hasError ? " error" : ""}`}
          aria-expanded={logOpen}
          title="查看操作与运行日志"
          onClick={() => setLogOpen((v) => !v)}
        >
          <span
            className={`ml-statusbar-dot${hasError ? " error" : isBusy ? " busy" : latest?.level === "warn" ? " warn" : ""}`}
            aria-hidden="true"
          />
          <span className="ml-statusbar-log-preview">
            {latest ? latest.text : "就绪"}
          </span>
          {logs.length > 0 && (
            <span className="ml-statusbar-log-count tabular">{logs.length}</span>
          )}
          <ChevronUp
            size={12}
            strokeWidth={1.8}
            className={`ml-statusbar-chevron${logOpen ? " open" : ""}`}
          />
        </button>

        {logOpen && (
          <div className="ml-log-popover" role="region" aria-label="运行日志">
            <div className="ml-log-head">
              <span className="ml-log-title">运行日志</span>
              <button
                type="button"
                className="ml-log-clear-btn"
                disabled={logs.length === 0}
                onClick={onClearLogs}
              >
                <Trash2 size={12} strokeWidth={1.7} />
                <span>清空</span>
              </button>
            </div>
            <div className="ml-log-list">
              {logs.length === 0 ? (
                <div className="ml-log-empty">暂无日志记录</div>
              ) : (
                [...logs].reverse().map((entry) => (
                  <div key={entry.id} className={`ml-log-row level-${entry.level}`}>
                    <span className="ml-log-time tabular">{entry.time}</span>
                    <span className="ml-log-text">{entry.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </footer>
  );
}
