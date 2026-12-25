import {
  ArrowRight,
  Code2,
  FileCode2,
  Film,
  FolderOpen,
  HelpCircle,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sun,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import type { ProjectSummary, RenderState, ThemeMode } from "../types";
import { BrandLogo } from "./BrandLogo";

interface ProjectHomeProps {
  theme: ThemeMode;
  isDesktop: boolean;
  projects: ProjectSummary[];
  loading: boolean;
  hasActiveSession: boolean;
  activeProjectName?: string;
  renderState: RenderState;
  notice: string | null;
  onToggleTheme: (e?: MouseEvent<HTMLButtonElement>) => void;
  onOpenHelp: () => void;
  onResumeCurrent: () => void;
  onCancelRender: () => void;
  onRevealRender?: (filePath: string) => void;
  onCreateProject: () => Promise<void>;
  onCreateProjectInFolder: () => Promise<void>;
  onOpenFolder: () => Promise<void>;
  onOpenFile: () => Promise<void>;
  onOpenLocalDialog: () => void;
  onOpenImport: () => void;
  onSelectProject: (project: ProjectSummary) => Promise<void>;
  onRenameProject: (entryPath: string, name: string) => Promise<boolean>;
  onRemoveProject: (entryPath: string) => Promise<void>;
  onRevealDirectory: (directory: string) => void;
  onRefreshList: () => Promise<void>;
}

function formatDurationBadge(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function formatRelativeTime(iso: string): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return "刚刚";
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} 分钟前`;
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (sameDay) return `今天 ${hh}:${mm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return `昨天 ${hh}:${mm}`;
  }
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() === now.getFullYear()
    ? `${m}-${day}`
    : `${d.getFullYear()}-${m}-${day}`;
}

function isDarkColor(hex?: string): boolean {
  if (!hex || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex.trim())) return false;
  let clean = hex.trim().slice(1);
  if (clean.length === 3) clean = clean.split("").map((c) => c + c).join("");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}

function computeMiniFrameSize(w: number, h: number): { width: string; height: string; fullBleed: boolean } {
  const ratio = w > 0 && h > 0 ? w / h : 16 / 9;
  const boxRatio = 16 / 9;
  if (Math.abs(ratio - boxRatio) < 0.08) {
    return { width: "100%", height: "100%", fullBleed: true };
  }
  if (ratio < boxRatio) {
    const pctW = Math.max(28, Math.min(92, (ratio / boxRatio) * 100));
    return { width: `${pctW.toFixed(1)}%`, height: "100%", fullBleed: false };
  }
  const pctH = Math.max(36, Math.min(92, (boxRatio / ratio) * 100));
  return { width: "100%", height: `${pctH.toFixed(1)}%`, fullBleed: false };
}

export function ProjectHome({
  theme,
  isDesktop,
  projects,
  loading,
  hasActiveSession,
  activeProjectName,
  renderState,
  notice,
  onToggleTheme,
  onOpenHelp,
  onResumeCurrent,
  onCancelRender,
  onRevealRender,
  onCreateProject,
  onCreateProjectInFolder,
  onOpenFolder,
  onOpenFile,
  onOpenLocalDialog,
  onOpenImport,
  onSelectProject,
  onRenameProject,
  onRemoveProject,
  onRevealDirectory,
  onRefreshList,
}: ProjectHomeProps) {
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!menuId) return;
    const onPointerDown = (ev: globalThis.PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest(".ml-project-menu-anchor")) return;
      setMenuId(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setMenuId(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuId]);

  useEffect(() => {
    if (renamingId) {
      requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
    }
  }, [renamingId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.directory.toLowerCase().includes(q) ||
        (p.preview?.headline || "").toLowerCase().includes(q)
    );
  }, [projects, query]);

  const handleQuickCreate = async () => {
    if (creating) return;
    setCreating(true);
    try {
      await onCreateProject();
    } finally {
      setCreating(false);
    }
  };

  const handleOpenCard = async (project: ProjectSummary) => {
    if (busyId || renamingId === project.id || project.missing) return;
    setBusyId(project.id);
    try {
      await onSelectProject(project);
    } finally {
      setBusyId(null);
    }
  };

  const commitRename = async (project: ProjectSummary) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === project.name) return;
    await onRenameProject(project.entryPath, trimmed);
  };

  return (
    <div className="ml-home-shell">
      <header className={`ml-topbar ml-home-topbar${isDesktop ? " desktop" : ""}`}>
        <div className="ml-topbar-left">
          <div className="ml-home-brand">
            <BrandLogo size={20} />
            <span className="ml-home-brand-name">Motion Lab</span>
          </div>
        </div>

        <div className="ml-topbar-actions">
          {notice && <span className="ml-save-notice">{notice}</span>}

          {renderState.status === "rendering" && (
            <>
              <span className="ml-render-status tabular">
                <span className="ml-render-dot" aria-hidden="true" />
                {renderState.percent !== null ? `渲染 ${renderState.percent}%` : "渲染中…"}
              </span>
              <button
                type="button"
                className="ml-cancel-render-btn"
                title="取消导出"
                onClick={onCancelRender}
              >
                取消
              </button>
            </>
          )}

          {renderState.status === "done" &&
            (isDesktop && renderState.filePath && onRevealRender ? (
              <button
                type="button"
                className="ml-render-link tabular"
                title={renderState.filePath}
                onClick={() => onRevealRender(renderState.filePath!)}
              >
                打开位置 · {renderState.filename} ({renderState.sizeMb} MB)
              </button>
            ) : renderState.url ? (
              <a className="ml-render-link tabular" href={renderState.url} download={renderState.filename}>
                {renderState.filename} ({renderState.sizeMb} MB)
              </a>
            ) : null)}

          {renderState.status === "error" && (
            <span className="ml-render-status" title={renderState.error || "导出失败"}>
              {renderState.error ? `导出失败: ${renderState.error.slice(0, 32)}` : "导出失败"}
            </span>
          )}

          {hasActiveSession && (
            <button
              type="button"
              className="ml-home-resume-btn"
              title={activeProjectName ? `继续编辑「${activeProjectName}」` : "继续编辑当前项目"}
              onClick={onResumeCurrent}
            >
              <span>继续编辑</span>
              <ArrowRight size={13} strokeWidth={1.8} />
            </button>
          )}

          <button
            type="button"
            className="ml-icon-btn"
            title="使用方式与快捷键 (?)"
            aria-label="使用方式与快捷键"
            onClick={onOpenHelp}
          >
            <HelpCircle size={15} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            className="ml-icon-btn"
            title={theme === "light" ? "切换深色" : "切换浅色"}
            onClick={onToggleTheme}
          >
            {theme === "light" ? <Moon size={15} strokeWidth={1.7} /> : <Sun size={15} strokeWidth={1.7} />}
          </button>
        </div>
      </header>

      <main className="ml-home-scroll">
        <div className="ml-home-container">
          <section className="ml-home-actions" aria-label="创建与打开项目">
            <button
              type="button"
              className="ml-home-create-btn"
              disabled={creating}
              onClick={() => void handleQuickCreate()}
            >
              <Plus size={17} strokeWidth={2.2} />
              <span>{creating ? "创建中…" : "新建项目"}</span>
            </button>

            <div className="ml-home-secondary-actions">
              {isDesktop ? (
                <>
                  <button
                    type="button"
                    className="ml-home-action-btn"
                    onClick={() => void onOpenFolder()}
                  >
                    <FolderOpen size={15} strokeWidth={1.7} />
                    <span>打开目录</span>
                  </button>
                  <button
                    type="button"
                    className="ml-home-action-btn"
                    onClick={() => void onOpenFile()}
                  >
                    <FileCode2 size={15} strokeWidth={1.7} />
                    <span>打开 HTML / MP4</span>
                  </button>
                  <button
                    type="button"
                    className="ml-home-action-btn"
                    onClick={() => void onCreateProjectInFolder()}
                  >
                    <Plus size={15} strokeWidth={1.7} />
                    <span>新建到指定目录</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="ml-home-action-btn"
                    onClick={onOpenLocalDialog}
                  >
                    <FolderOpen size={15} strokeWidth={1.7} />
                    <span>打开本地路径</span>
                  </button>
                  <button
                    type="button"
                    className="ml-home-action-btn"
                    onClick={() => void onOpenFile()}
                  >
                    <FileCode2 size={15} strokeWidth={1.7} />
                    <span>导入 HTML 文件</span>
                  </button>
                </>
              )}

              <button
                type="button"
                className="ml-home-action-btn"
                onClick={onOpenImport}
              >
                <Code2 size={15} strokeWidth={1.7} />
                <span>粘贴代码</span>
              </button>
            </div>
          </section>

          <section className="ml-home-section" aria-label="项目列表">
            <div className="ml-home-section-head">
              <div className="ml-home-section-title">
                <span>项目</span>
                <span className="ml-home-count tabular">{filtered.length}</span>
              </div>

              <div className="ml-home-section-tools">
                {projects.length >= 2 && (
                  <label className="ml-home-search">
                    <Search size={13} strokeWidth={1.8} />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="筛选项目…"
                      aria-label="筛选项目"
                    />
                  </label>
                )}
                <button
                  type="button"
                  className="ml-icon-btn"
                  title="刷新项目列表"
                  onClick={() => void onRefreshList()}
                >
                  <RefreshCw size={14} strokeWidth={1.7} />
                </button>
              </div>
            </div>

            {loading && projects.length === 0 ? (
              <div className="ml-home-empty">正在读取项目列表…</div>
            ) : filtered.length === 0 ? (
              <div className="ml-home-empty">
                {query.trim() ? `未找到匹配「${query.trim()}」的项目` : "暂无项目，点击上方「新建项目」开始"}
              </div>
            ) : (
              <div className="ml-home-grid">
                {filtered.map((project) => {
                  const frameStyle = computeMiniFrameSize(project.width, project.height);
                  const miniBg = project.kind === "video" ? "#171614" : project.preview?.bgColor || "#f7f5f0";
                  const darkMini = isDarkColor(miniBg);
                  const durLabel = formatDurationBadge(project.duration);
                  const relTime = formatRelativeTime(project.openedAt || project.updatedAt);
                  const isRenaming = renamingId === project.id;
                  const isMenuOpen = menuId === project.id;
                  const isBusy = busyId === project.id;
                  const isActiveCard = hasActiveSession && project.isCurrent;
                  const metaLine = project.missing
                    ? "文件已移动或缺失"
                    : [
                        `${project.width}×${project.height}`,
                        project.kind === "video" ? "MP4" : null,
                        relTime || null,
                      ]
                        .filter(Boolean)
                        .join(" · ");

                  return (
                    <article
                      key={project.id}
                      className={`ml-project-card${isActiveCard ? " current" : ""}${project.missing ? " missing" : ""}${isBusy ? " busy" : ""}`}
                      title={project.entryPath}
                    >
                      <button
                        type="button"
                        className="ml-project-thumb-btn"
                        disabled={project.missing || isBusy}
                        onClick={() => void handleOpenCard(project)}
                      >
                        <div className={`ml-project-thumb${project.kind === "video" ? " is-video" : ""}${frameStyle.fullBleed ? " full-bleed" : ""}`}>
                          <div
                            className={`ml-project-mini-stage${darkMini ? " dark-bg" : ""}`}
                            style={{
                              width: frameStyle.width,
                              height: frameStyle.height,
                              background: miniBg,
                            }}
                          >
                            {project.kind === "video" ? (
                              <div className="ml-project-mini-video">
                                <Film size={22} strokeWidth={1.5} />
                                <span className="tabular">{project.width}×{project.height}</span>
                              </div>
                            ) : (
                              <>
                                {project.preview?.accentColor && (
                                  <span
                                    className="ml-project-mini-glow"
                                    style={{ background: project.preview.accentColor }}
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="ml-project-mini-headline">
                                  {project.preview?.headline || project.name}
                                </span>
                                {project.preview?.subline && (
                                  <span className="ml-project-mini-subline">
                                    {project.preview.subline}
                                  </span>
                                )}
                              </>
                            )}
                          </div>

                          {durLabel && (
                            <span className="ml-project-dur tabular">{durLabel}</span>
                          )}
                          {isActiveCard && (
                            <span className="ml-project-active-dot" title="当前打开的项目" />
                          )}
                        </div>
                      </button>

                      <div className="ml-project-meta">
                        <div className="ml-project-title-row">
                          {isRenaming ? (
                            <input
                              ref={renameInputRef}
                              type="text"
                              className="ml-project-rename-input"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onBlur={() => void commitRename(project)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void commitRename(project);
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  setRenamingId(null);
                                }
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              className="ml-project-name"
                              disabled={project.missing || isBusy}
                              onClick={() => void handleOpenCard(project)}
                            >
                              {project.name}
                            </button>
                          )}

                          <div className="ml-project-menu-anchor">
                            <button
                              type="button"
                              className={`ml-project-more-btn${isMenuOpen ? " open" : ""}`}
                              aria-label="项目操作"
                              aria-expanded={isMenuOpen}
                              onClick={(e) => {
                                e.stopPropagation();
                                setMenuId((prev) => (prev === project.id ? null : project.id));
                              }}
                            >
                              <MoreHorizontal size={15} strokeWidth={1.8} />
                            </button>

                            {isMenuOpen && (
                              <div className="ml-project-menu" role="menu">
                                {!project.missing && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="ml-project-action-item"
                                    onClick={() => {
                                      setMenuId(null);
                                      void handleOpenCard(project);
                                    }}
                                  >
                                    <span className="ml-project-action-icon" aria-hidden="true">
                                      <ArrowRight size={13} strokeWidth={1.8} />
                                    </span>
                                    <span>打开项目</span>
                                  </button>
                                )}
                                {!project.missing && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="ml-project-action-item"
                                    onClick={() => {
                                      setMenuId(null);
                                      setRenameDraft(project.name);
                                      setRenamingId(project.id);
                                    }}
                                  >
                                    <span className="ml-project-action-icon" aria-hidden="true">
                                      <Pencil size={13} strokeWidth={1.8} />
                                    </span>
                                    <span>重命名</span>
                                  </button>
                                )}
                                {isDesktop && !project.missing && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="ml-project-action-item"
                                    onClick={() => {
                                      setMenuId(null);
                                      onRevealDirectory(project.directory);
                                    }}
                                  >
                                    <span className="ml-project-action-icon" aria-hidden="true">
                                      <FolderOpen size={13} strokeWidth={1.8} />
                                    </span>
                                    <span>打开所在目录</span>
                                  </button>
                                )}
                                {!project.isDefault && (
                                  <>
                                    <div className="ml-popover-sep" role="separator" />
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="ml-project-action-item danger"
                                      onClick={() => {
                                        setMenuId(null);
                                        void onRemoveProject(project.entryPath);
                                      }}
                                    >
                                      <span className="ml-project-action-icon" aria-hidden="true">
                                        <Trash2 size={13} strokeWidth={1.8} />
                                      </span>
                                      <span>从列表移除</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="ml-project-sub tabular">{metaLine}</div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
