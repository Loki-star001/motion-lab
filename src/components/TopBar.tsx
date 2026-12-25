import { Download, HelpCircle, Home, Moon, Redo2, Sun, Undo2 } from "lucide-react";
import type { MouseEvent } from "react";
import type { RecentProject, RenderState, ThemeMode } from "../types";
import { BrandLogo } from "./BrandLogo";
import { MenuBar } from "./MenuBar";
import type { AppMenuEntry, AppMenuGroup } from "./MenuBar";

interface TopBarProps {
  theme: ThemeMode;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  hideOverlay: boolean;
  renderState: RenderState;
  saveStatus: "idle" | "saving" | "saved" | "error" | "watch-error";
  saveNotice?: string | null;
  localPath?: string;
  recentProjects: RecentProject[];
  isDesktop?: boolean;
  onPickFolder: () => void;
  onPickFile: () => void;
  onOpenLocalDialog: () => void;
  onSwitchProject: (path?: string) => void;
  onQuickCreateProject: () => void;
  onNewProject: () => void;
  onOpenImport: () => void;
  onGoHome: () => void;
  onOpenProjectFolder: () => void;
  onOpenRendersFolder: () => void;
  onLintProject: () => void;
  onRefreshStage: () => void;
  onToggleOverlay: () => void;
  onCopyContext: () => void;
  onResetLayout: () => void;
  onOpenHelp: () => void;
  onToggleTheme: (e?: MouseEvent<HTMLButtonElement>) => void;
  onUndo: () => void;
  onRedo: () => void;
  onExport: () => void;
  onCancelRender: () => void;
  onRevealRender?: (filePath: string) => void;
}

export function TopBar({
  theme,
  canUndo,
  canRedo,
  hasSelection,
  hideOverlay,
  renderState,
  saveStatus,
  saveNotice,
  localPath,
  recentProjects,
  isDesktop,
  onPickFolder,
  onPickFile,
  onOpenLocalDialog,
  onSwitchProject,
  onQuickCreateProject,
  onNewProject,
  onOpenImport,
  onGoHome,
  onOpenProjectFolder,
  onOpenRendersFolder,
  onLintProject,
  onRefreshStage,
  onToggleOverlay,
  onCopyContext,
  onResetLayout,
  onOpenHelp,
  onToggleTheme,
  onUndo,
  onRedo,
  onExport,
  onCancelRender,
  onRevealRender,
}: TopBarProps) {
  const fileItems: AppMenuEntry[] = [
    { kind: "item", label: "返回项目首页", onSelect: onGoHome },
    { kind: "separator" },
    ...(isDesktop
      ? [
          { kind: "item" as const, label: "打开工程目录…", shortcut: "Ctrl+O", onSelect: onPickFolder },
          { kind: "item" as const, label: "打开 HTML / MP4…", onSelect: onPickFile },
        ]
      : [
          { kind: "item" as const, label: "打开本地路径…", shortcut: "Ctrl+O", onSelect: onOpenLocalDialog },
          { kind: "item" as const, label: "导入 HTML 文件…", onSelect: onPickFile },
        ]),
    { kind: "separator" },
    { kind: "item", label: "新建项目", shortcut: "Ctrl+N", onSelect: onQuickCreateProject },
    ...(isDesktop ? [{ kind: "item" as const, label: "在指定目录新建…", onSelect: onNewProject }] : []),
    { kind: "item", label: "粘贴 HTML / GSAP 代码…", shortcut: "Ctrl+Shift+V", onSelect: onOpenImport },
  ];

  if (recentProjects.length > 0 || localPath) {
    fileItems.push({ kind: "separator" });
    if (recentProjects.length > 0) {
      fileItems.push({ kind: "label", label: "最近打开" });
      for (const item of recentProjects.slice(0, 5)) {
        fileItems.push({
          kind: "item",
          label: item.name,
          title: item.path,
          checked: item.path === localPath,
          onSelect: () => onSwitchProject(item.path),
        });
      }
    }
    if (localPath) {
      fileItems.push({
        kind: "item",
        label: "切回示例工程",
        onSelect: () => onSwitchProject(undefined),
      });
    }
  }

  if (isDesktop) {
    fileItems.push(
      { kind: "separator" },
      { kind: "item", label: "在资源管理器中打开工程目录", onSelect: onOpenProjectFolder },
      { kind: "item", label: "打开导出目录", onSelect: onOpenRendersFolder }
    );
  }

  fileItems.push(
    { kind: "separator" },
    {
      kind: "item",
      label: "导出 MP4…",
      shortcut: "Ctrl+E",
      disabled: renderState.status === "rendering",
      onSelect: onExport,
    }
  );

  const menus: AppMenuGroup[] = [
    { id: "file", label: "文件", items: fileItems },
    {
      id: "project",
      label: "工程",
      items: [
        { kind: "item", label: "规范体检 (HyperFrames Lint)", onSelect: onLintProject },
        { kind: "item", label: "强刷舞台画布", shortcut: "Ctrl+R", onSelect: onRefreshStage },
        { kind: "item", label: "隐藏画布选框", shortcut: "H", checked: hideOverlay, onSelect: onToggleOverlay },
        { kind: "separator" },
        {
          kind: "item",
          label: "复制 Agent 协同指令",
          shortcut: "Ctrl+Shift+C",
          disabled: !hasSelection,
          onSelect: onCopyContext,
        },
        { kind: "item", label: "重置面板布局", onSelect: onResetLayout },
        { kind: "separator" },
        { kind: "item", label: "使用方式与快捷键", shortcut: "?", onSelect: onOpenHelp },
      ],
    },
  ];

  return (
    <header className={`ml-topbar${isDesktop ? " desktop" : ""}`}>
      <div className="ml-topbar-left">
        <button
          type="button"
          className="ml-brand-home-btn"
          title="返回项目首页"
          aria-label="返回项目首页"
          onClick={onGoHome}
        >
          <span className="ml-brand-home-logo" aria-hidden="true">
            <BrandLogo size={20} />
          </span>
          <span className="ml-brand-home-house" aria-hidden="true">
            <Home size={15} strokeWidth={1.9} />
          </span>
        </button>
        <MenuBar menus={menus} />
      </div>

      <div className="ml-topbar-actions">
        {saveNotice ? (
          <span className="ml-save-notice">{saveNotice}</span>
        ) : saveStatus !== "idle" ? (
          <span
            className={`ml-save-state${saveStatus === "error" || saveStatus === "watch-error" ? " error" : ""}`}
          >
            {saveStatus === "saving"
              ? "保存中…"
              : saveStatus === "saved"
                ? "已保存"
                : saveStatus === "watch-error"
                  ? "外部文件格式有误"
                  : "保存失败 · Ctrl+S 重试"}
          </span>
        ) : null}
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
        {renderState.status === "done" && (
          isDesktop && renderState.filePath && onRevealRender ? (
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
          ) : null
        )}
        {renderState.status === "error" && (
          <span className="ml-render-status" title={renderState.error || "导出失败"}>
            {renderState.error ? `导出失败: ${renderState.error.slice(0, 32)}` : "导出失败"}
          </span>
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

        <button
          type="button"
          className="ml-icon-btn"
          title="撤销 (Ctrl+Z)"
          disabled={!canUndo}
          onClick={onUndo}
        >
          <Undo2 size={15} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          className="ml-icon-btn"
          title="重做 (Ctrl+Shift+Z)"
          disabled={!canRedo}
          onClick={onRedo}
        >
          <Redo2 size={15} strokeWidth={1.7} />
        </button>

        <button
          type="button"
          className="ml-export-btn"
          disabled={renderState.status === "rendering"}
          onClick={onExport}
        >
          <Download size={14} strokeWidth={1.9} />
          <span>导出</span>
        </button>
      </div>
    </header>
  );
}
