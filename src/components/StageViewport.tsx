import { ChevronDown, Eye, EyeOff } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { ProjectSummary, SelectionRect } from "../types";
import { ProjectSwitcherPopover } from "./ProjectSwitcherPopover";

interface StageViewportProps {
  ready: boolean;
  stageLoaded: boolean;
  isDesktop: boolean;
  projectName: string;
  localPath?: string;
  projects: ProjectSummary[];
  switcherOpen: boolean;
  hideOverlay: boolean;
  width: number;
  height: number;
  iframeRef: React.RefObject<HTMLIFrameElement | null>;
  iframeKey: number;
  stageKey: string;
  stageSrc: string;
  selectionRect: SelectionRect | null;
  snapGuides?: { x: boolean; y: boolean } | null;
  selectedLabel: string | null;
  isResizingLayout: boolean;
  videoSrc?: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onToggleSwitcher: () => void;
  onCloseSwitcher: () => void;
  onSelectProject: (project: ProjectSummary) => void;
  onCreateProject: () => void;
  onPickFolder: () => void;
  onPickFile: () => void;
  onOpenLocalDialog: () => void;
  onGoHome: () => void;
  onToggleOverlay: () => void;
  onVideoReady?: () => void;
  onMediaTime: (time: number) => void;
  onMediaPause: () => void;
  onMediaClick: () => void;
  onScaleChange?: (scale: number) => void;
}

export function StageViewport({
  ready,
  stageLoaded,
  isDesktop,
  projectName,
  localPath,
  projects,
  switcherOpen,
  hideOverlay,
  width,
  height,
  iframeRef,
  iframeKey,
  stageKey,
  stageSrc,
  selectionRect,
  snapGuides,
  selectedLabel,
  isResizingLayout,
  videoSrc,
  videoRef,
  onToggleSwitcher,
  onCloseSwitcher,
  onSelectProject,
  onCreateProject,
  onPickFolder,
  onPickFile,
  onOpenLocalDialog,
  onGoHome,
  onToggleOverlay,
  onVideoReady,
  onMediaTime,
  onMediaPause,
  onMediaClick,
  onScaleChange,
}: StageViewportProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const onScaleChangeRef = useRef(onScaleChange);
  onScaleChangeRef.current = onScaleChange;
  const [scale, setScale] = useState(0.5);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const style = window.getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const availW = Math.max(80, el.clientWidth - padX);
      const availH = Math.max(45, el.clientHeight - padY);
      const next = Math.min(availW / width, availH / height);
      setScale((prev) => (Math.abs(prev - next) < 0.0005 ? prev : next));
      onScaleChangeRef.current?.(next);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [width, height]);

  const frameW = Math.round(width * scale);
  const frameH = Math.round(height * scale);

  return (
    <section className="ml-stage-col">
      <div className="ml-stage-bar">
        <div className="ml-stage-project-anchor">
          <button
            type="button"
            className={`ml-stage-project-btn${switcherOpen ? " open" : ""}`}
            aria-expanded={switcherOpen}
            title={localPath ? `${localPath}（点击切换项目）` : "点击快速切换项目"}
            onClick={onToggleSwitcher}
          >
            <span className="ml-stage-project-name">{projectName}</span>
            <ChevronDown size={13} strokeWidth={1.8} className="ml-stage-project-chevron" />
          </button>

          <ProjectSwitcherPopover
            open={switcherOpen}
            isDesktop={isDesktop}
            projects={projects}
            onSelectProject={onSelectProject}
            onCreateProject={onCreateProject}
            onPickFolder={onPickFolder}
            onPickFile={onPickFile}
            onOpenLocalDialog={onOpenLocalDialog}
            onGoHome={onGoHome}
            onClose={onCloseSwitcher}
          />
        </div>

        <div className="ml-stage-bar-actions">
          <button
            type="button"
            className={`ml-icon-btn ml-stage-icon-btn${hideOverlay ? " active" : ""}`}
            title={hideOverlay ? "显示画布选框 (H)" : "隐藏画布选框 (H)"}
            onClick={onToggleOverlay}
          >
            {hideOverlay ? <EyeOff size={14} strokeWidth={1.7} /> : <Eye size={14} strokeWidth={1.7} />}
          </button>
        </div>
      </div>

      <main ref={wrapRef} className="ml-stage-wrap">
        <div className={`ml-stage-frame${stageLoaded ? " ready" : ""}`} style={{ width: frameW, height: frameH }}>
          {!ready ? null : videoSrc ? (
            <video
              key={stageKey}
              ref={videoRef}
              src={videoSrc}
              aria-label="本地成片预览"
              playsInline
              preload="auto"
              className="ml-stage-video"
              style={{ display: "block", width: "100%", height: "100%" }}
              onLoadedData={onVideoReady}
              onTimeUpdate={(event) => onMediaTime(event.currentTarget.currentTime)}
              onPause={onMediaPause}
              onEnded={onMediaPause}
              onClick={onMediaClick}
            />
          ) : (
            <iframe
              key={`${stageKey}-${iframeKey}`}
              ref={iframeRef}
              src={stageSrc}
              title="Motion Lab Stage"
              className={`ml-stage-iframe${isResizingLayout ? " inert" : ""}${stageLoaded ? " ready" : ""}`}
              style={{ width, height, transform: `scale(${scale})` }}
            />
          )}

          {!hideOverlay && snapGuides?.x && <div className="ml-snap-guide-v" />}
          {!hideOverlay && snapGuides?.y && <div className="ml-snap-guide-h" />}

          {!hideOverlay && selectionRect && (
            <div
              className="ml-selection-box"
              style={{
                left: (selectionRect.x / width) * frameW,
                top: (selectionRect.y / height) * frameH,
                width: (selectionRect.width / width) * frameW,
                height: (selectionRect.height / height) * frameH,
              }}
            >
              {selectedLabel && <span className="ml-selection-tag">{selectedLabel}</span>}
            </div>
          )}
        </div>
      </main>
    </section>
  );
}
