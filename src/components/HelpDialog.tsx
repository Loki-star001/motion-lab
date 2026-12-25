import { Check, Copy, X } from "lucide-react";
import { useEffect, useState } from "react";

interface HelpDialogProps {
  isDesktop: boolean;
  onClose: () => void;
}

const AGENT_PROMPT =
  "请读取当前工程的 .motion-lab/selection.json 与 .motion-lab/index.json，按 MOTION_LAB_PROTOCOL.md 规范仅修改当前选中组件源码（不要修改 motion-lab-runtime.js，不要给动画元素添加 CSS transition），完成后执行 hyperframes lint 校验。";

const STEPS = [
  {
    index: "01",
    title: "导入或新建工程",
    detail: "拖入目录、HTML 或 MP4，或粘贴任意 HTML / GSAP 代码自动识别图层。",
  },
  {
    index: "02",
    title: "画布与时间轴精修",
    detail: "画布拖拽定位并居中吸附；时间轴刻度跳帧、裁切时长，右侧细调参数。",
  },
  {
    index: "03",
    title: "协同 AI 与导出成片",
    detail: "按 Ctrl+Shift+C 复制上下文交由 AI 局部改码，热刷新后按 Ctrl+E 导出。",
  },
];

const SHORTCUTS: Array<{ keys: string; label: string }> = [
  { keys: "Space", label: "播放 / 暂停" },
  { keys: "← / →", label: "逐帧前进或后退" },
  { keys: "Ctrl / Alt + 滚轮", label: "缩放时间轴刻度" },
  { keys: "滚轮", label: "横向滚动时间轴" },
  { keys: "H", label: "隐藏 / 显示画布选框" },
  { keys: "Ctrl+Z / Ctrl+Shift+Z", label: "撤销 / 重做" },
  { keys: "Ctrl+Shift+C", label: "复制 Agent 协同指令" },
  { keys: "Ctrl+E", label: "导出 MP4 成片" },
  { keys: "Ctrl+O / Ctrl+N", label: "打开工程 / 新建项目" },
  { keys: "Ctrl+Shift+V", label: "粘贴 HTML / GSAP 代码" },
  { keys: "双击面板分割线", label: "复位左右或底部尺寸" },
  { keys: "悬浮左上角图标", label: "一键返回项目首页" },
];

export function HelpDialog({ isDesktop, onClose }: HelpDialogProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(AGENT_PROMPT);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = AGENT_PROMPT;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  return (
    <div
      className="ml-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ml-help-title"
      onClick={onClose}
    >
      <div className="ml-modal ml-help-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="ml-modal-head">
          <span id="ml-help-title" className="ml-modal-title">使用方式</span>
          <button
            type="button"
            className="ml-icon-btn"
            aria-label="关闭"
            title="关闭 (Esc)"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="ml-help-body">
          <section className="ml-help-section" aria-label="三步上手">
            <div className="ml-help-kicker">三步上手</div>
            <div className="ml-help-steps">
              {STEPS.map((step) => (
                <div key={step.index} className="ml-help-step">
                  <div className="ml-help-step-head">
                    <span className="ml-help-step-num tabular">{step.index}</span>
                    <span className="ml-help-step-title">{step.title}</span>
                  </div>
                  <p className="ml-help-step-desc">{step.detail}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="ml-help-section" aria-label="常用操作与快捷键">
            <div className="ml-help-kicker">常用操作与快捷键</div>
            <div className="ml-help-shortcuts">
              {SHORTCUTS.map((item) => (
                <div key={item.keys} className="ml-help-shortcut-row">
                  <span className="ml-help-shortcut-label">{item.label}</span>
                  <kbd className="ml-help-kbd tabular">{item.keys}</kbd>
                </div>
              ))}
            </div>
          </section>

          <section className="ml-help-section" aria-label="与外部 AI Agent 协同">
            <div className="ml-help-section-row">
              <div className="ml-help-kicker">与外部 AI Agent 协同</div>
              <button
                type="button"
                className="ml-help-copy-btn"
                onClick={() => void handleCopyPrompt()}
              >
                {copied ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.8} />}
                <span>{copied ? "已复制提示词" : "复制接入提示词"}</span>
              </button>
            </div>
            <p className="ml-help-prompt-box">{AGENT_PROMPT}</p>
          </section>
        </div>

        <div className="ml-modal-foot">
          <span className="ml-help-edition">
            {isDesktop ? "桌面便携版 · 离线 IPC 运行" : "网页版 · 本地服务运行"}
          </span>
          <div className="ml-modal-foot-right">
            <button type="button" className="ml-export-btn" onClick={onClose}>
              开始使用
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
