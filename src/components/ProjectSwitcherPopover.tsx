import {
  Check,
  FileCode2,
  FolderOpen,
  LayoutGrid,
  Plus,
} from "lucide-react";
import { useEffect, useRef } from "react";
import type { ProjectSummary } from "../types";

interface ProjectSwitcherPopoverProps {
  open: boolean;
  isDesktop: boolean;
  projects: ProjectSummary[];
  onSelectProject: (project: ProjectSummary) => void;
  onCreateProject: () => void;
  onPickFolder: () => void;
  onPickFile: () => void;
  onOpenLocalDialog: () => void;
  onGoHome: () => void;
  onClose: () => void;
}

export function ProjectSwitcherPopover({
  open,
  isDesktop,
  projects,
  onSelectProject,
  onCreateProject,
  onPickFolder,
  onPickFile,
  onOpenLocalDialog,
  onGoHome,
  onClose,
}: ProjectSwitcherPopoverProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (ref.current?.contains(target)) return;
      if (target?.closest(".ml-stage-project-btn")) return;
      onClose();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const available = projects.filter((p) => !p.missing);

  return (
    <div
      ref={ref}
      className="ml-project-popover"
      role="menu"
      aria-label="切换项目"
    >
      <div className="ml-project-popover-list">
        {available.map((project) => (
          <button
            key={project.id}
            type="button"
            role="menuitem"
            className={`ml-project-popover-item${project.isCurrent ? " current" : ""}`}
            title={project.entryPath}
            onClick={() => {
              onClose();
              onSelectProject(project);
            }}
          >
            <span className="ml-project-action-icon" aria-hidden="true">
              {project.isCurrent ? <Check size={13} strokeWidth={2.2} /> : null}
            </span>
            <span className="ml-project-popover-name">{project.name}</span>
            <span className="ml-project-popover-meta tabular">
              {project.kind === "video"
                ? "MP4"
                : `${project.duration.toFixed(1)}s`}
            </span>
          </button>
        ))}
      </div>

      <div className="ml-popover-sep" role="separator" />

      <div className="ml-project-popover-actions">
        <button
          type="button"
          role="menuitem"
          className="ml-project-action-item"
          onClick={() => {
            onClose();
            onCreateProject();
          }}
        >
          <span className="ml-project-action-icon" aria-hidden="true">
            <Plus size={13} strokeWidth={2} />
          </span>
          <span>新建项目</span>
        </button>

        {isDesktop ? (
          <>
            <button
              type="button"
              role="menuitem"
              className="ml-project-action-item"
              onClick={() => {
                onClose();
                onPickFolder();
              }}
            >
              <span className="ml-project-action-icon" aria-hidden="true">
                <FolderOpen size={13} strokeWidth={1.8} />
              </span>
              <span>打开工程目录…</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ml-project-action-item"
              onClick={() => {
                onClose();
                onPickFile();
              }}
            >
              <span className="ml-project-action-icon" aria-hidden="true">
                <FileCode2 size={13} strokeWidth={1.8} />
              </span>
              <span>打开 HTML / MP4…</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              role="menuitem"
              className="ml-project-action-item"
              onClick={() => {
                onClose();
                onOpenLocalDialog();
              }}
            >
              <span className="ml-project-action-icon" aria-hidden="true">
                <FolderOpen size={13} strokeWidth={1.8} />
              </span>
              <span>打开本地路径…</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ml-project-action-item"
              onClick={() => {
                onClose();
                onPickFile();
              }}
            >
              <span className="ml-project-action-icon" aria-hidden="true">
                <FileCode2 size={13} strokeWidth={1.8} />
              </span>
              <span>导入 HTML 文件…</span>
            </button>
          </>
        )}

        <div className="ml-popover-sep" role="separator" />

        <button
          type="button"
          role="menuitem"
          className="ml-project-action-item"
          onClick={() => {
            onClose();
            onGoHome();
          }}
        >
          <span className="ml-project-action-icon" aria-hidden="true">
            <LayoutGrid size={13} strokeWidth={1.8} />
          </span>
          <span>返回项目首页</span>
        </button>
      </div>
    </div>
  );
}
