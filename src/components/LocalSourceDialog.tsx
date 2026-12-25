import { useState } from "react";
import type { FormEvent } from "react";
import { FileCode2, FolderOpen, Plus, X } from "lucide-react";
import { getDesktop } from "../desktop";
import type { RecentProject } from "../types";

interface LocalSourceDialogProps {
  currentPath?: string;
  recentProjects: RecentProject[];
  onSwitch: (path?: string) => Promise<void>;
  onNewProject: (directory?: string) => Promise<void>;
  onPickHtmlFile?: () => void;
  onClose: () => void;
}

export function LocalSourceDialog({
  currentPath,
  recentProjects,
  onSwitch,
  onNewProject,
  onPickHtmlFile,
  onClose,
}: LocalSourceDialogProps) {
  const desktop = getDesktop();
  const [path, setPath] = useState(currentPath || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法读取本地文件");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (path.trim()) void run(() => onSwitch(path));
  }

  async function pickFolder() {
    if (!desktop) return;
    const chosen = await desktop.pickFolder();
    if (chosen) {
      setPath(chosen);
      await run(() => onSwitch(chosen));
    }
  }

  async function pickFile() {
    if (!desktop) return;
    const chosen = await desktop.pickFile();
    if (chosen) {
      setPath(chosen);
      await run(() => onSwitch(chosen));
    }
  }

  return (
    <div className="ml-modal-backdrop" onClick={() => { if (!busy) onClose(); }}>
      <form
        className="ml-modal ml-local-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ml-local-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={submit}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape" && !busy) onClose();
        }}
      >
        <div className="ml-modal-head">
          <span id="ml-local-title" className="ml-modal-title">打开工程</span>
          <button type="button" className="ml-icon-btn" aria-label="关闭" onClick={onClose} disabled={busy}>
            <X size={15} />
          </button>
        </div>

        <div className="ml-local-body">
          <div className="ml-picker-row">
            {desktop ? (
              <>
                <button type="button" className="ml-picker-btn" disabled={busy} onClick={() => void pickFolder()}>
                  <FolderOpen size={14} strokeWidth={1.7} />
                  <span>选择目录</span>
                </button>
                <button type="button" className="ml-picker-btn" disabled={busy} onClick={() => void pickFile()}>
                  <FileCode2 size={14} strokeWidth={1.7} />
                  <span>选择 HTML / MP4</span>
                </button>
              </>
            ) : onPickHtmlFile ? (
              <button type="button" className="ml-picker-btn" disabled={busy} onClick={onPickHtmlFile}>
                <FileCode2 size={14} strokeWidth={1.7} />
                <span>选择 HTML 文件</span>
              </button>
            ) : null}
            <button
              type="button"
              className="ml-picker-btn"
              disabled={busy}
              onClick={() => void run(() => onNewProject(!desktop && path.trim() ? path.trim() : undefined))}
            >
              <Plus size={14} strokeWidth={1.7} />
              <span>{!desktop && path.trim() ? "在此目录新建" : "新建工程"}</span>
            </button>
          </div>

          <label htmlFor="ml-local-path">本机路径（也支持直接拖入窗口）</label>
          <input
            id="ml-local-path"
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder={"D:\\项目\\index.html"}
            autoFocus={!desktop}
            spellCheck={false}
            disabled={busy}
          />
          {error && <p className="ml-local-error" role="alert">{error}</p>}

          {recentProjects.length > 0 && (
            <div className="ml-recent-list">
              <div className="ml-recent-kicker">最近打开</div>
              {recentProjects.slice(0, 6).map((item) => (
                <button
                  key={item.path}
                  type="button"
                  className="ml-recent-item"
                  disabled={busy}
                  title={item.path}
                  onClick={() => void run(() => onSwitch(item.path))}
                >
                  <span>{item.name}</span>
                  <span className="ml-recent-path">{item.path}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="ml-modal-foot">
          <button
            type="button"
            className="ml-text-action"
            onClick={() => void run(() => onSwitch())}
            disabled={busy || !currentPath}
          >
            切回示例工程
          </button>
          <div className="ml-modal-foot-right">
            <button type="button" className="ml-text-action" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button className="ml-export-btn" type="submit" disabled={busy || !path.trim()}>
              {busy ? "处理中…" : "打开"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
