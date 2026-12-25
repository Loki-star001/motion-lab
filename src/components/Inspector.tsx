import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  ArrowLeftRight,
  Check,
  RotateCcw,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AudioDef, BackgroundDef, ComponentDef, SceneDef, SchemaField } from "../types";
import { SelectMenu } from "./SelectMenu";

interface InspectorProps {
  background: BackgroundDef | null;
  component: ComponentDef | null;
  audio: AudioDef | null;
  scenes: SceneDef[];
  projectDuration: number;
  sourceLine: number;
  selectionPath: string;
  onChangeBgParam: (key: string, value: string | number) => void;
  onChangeCompParam: (key: string, value: string | number) => void;
  onChangeCompTiming: (field: "start" | "duration", value: number) => void;
  onChangeAudio: (patch: { start?: number; duration?: number; speed?: number; volume?: number; muted?: boolean; mediaStart?: number }) => void;
  onUploadImage: (file: File, target: "bg" | "comp", paramKey: string) => Promise<void>;
  onAlignCenter: (axis: "x" | "y") => void;
  onCopyContext: () => Promise<boolean>;
  onResetSelected: () => void;
}

/**
 * Pure Schema-Driven "Dumb Shell" Inspector:
 * Renders whatever controls the active project's params.json schema declares.
 * Zero hardcoded animation presets or component-specific business logic.
 */
export function Inspector({
  background,
  component,
  audio,
  scenes,
  projectDuration,
  sourceLine,
  selectionPath,
  onChangeBgParam,
  onChangeCompParam,
  onChangeCompTiming,
  onChangeAudio,
  onUploadImage,
  onAlignCenter,
  onCopyContext,
  onResetSelected,
}: InspectorProps) {
  const [copied, setCopied] = useState(false);
  const [uploading, setUploading] = useState(false);
  const asideRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadCtxRef = useRef<{ target: "bg" | "comp"; key: string }>({ target: "bg", key: "src" });

  const entity = background || component || audio;

  // Reset Inspector scroll position whenever switching selected entity
  useEffect(() => {
    asideRef.current?.scrollTo({ top: 0 });
  }, [entity?.id]);

  if (!entity) {
    return <aside ref={asideRef} className="ml-rail ml-rail-right" />;
  }

  const isBg = Boolean(background);
  const isAudio = Boolean(audio);
  const isLocked = Boolean(component?.locked || audio?.locked);
  const isTimingLocked = Boolean(isLocked || component?.timingLocked || audio?.timingLocked);
  const params = entity.params as Record<string, string | number>;
  const schema: SchemaField[] = entity.schema || [];
  const canCenterX = Boolean(
    component && !isLocked && (typeof params.x === "number" || typeof params.dx === "number")
  );
  const canCenterY = Boolean(
    component && !isLocked && (typeof params.y === "number" || typeof params.dy === "number")
  );

  // Scene-bounded timing limits for Inspector inputs
  const parentScene = component?.sceneId
    ? scenes.find((s) => s.id === component.sceneId) || null
    : null;
  const minStart = parentScene ? parentScene.start : 0;
  const maxEnd = parentScene
    ? Math.min(projectDuration, parentScene.start + parentScene.duration)
    : projectDuration;
  const activeItem = component || audio;
  const maxStart = Math.max(minStart, Number((maxEnd - 0.1).toFixed(2)));
  const maxDuration = activeItem
    ? Math.max(0.1, Number((maxEnd - activeItem.start).toFixed(2)))
    : projectDuration;

  const sourceLabel = isAudio
    ? `params.json · ${entity.id}`
    : `${String((background || component)?.file || "index.html").replace(/^project\//, "")}:${sourceLine}`;

  const handleParamChange = (key: string, value: string | number) => {
    if (isBg) {
      onChangeBgParam(key, value);
    } else if (isAudio) {
      if (key === "speed") onChangeAudio({ speed: Number(value) });
      else if (key === "volume") onChangeAudio({ volume: Number(value) });
    } else {
      onChangeCompParam(key, value);
    }
  };

  const copyContextPath = async () => {
    const ok = await onCopyContext();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    }
  };

  const triggerUpload = (key: string) => {
    uploadCtxRef.current = { target: isBg ? "bg" : "comp", key };
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      await onUploadImage(file, uploadCtxRef.current.target, uploadCtxRef.current.key);
    } finally {
      setUploading(false);
    }
  };

  // Group visible schema fields while preserving declared order
  const groups: { name: string; fields: SchemaField[] }[] = [];
  for (const field of schema) {
    if (field.when && String(params[field.when.key] ?? "") !== field.when.equals) {
      continue;
    }
    let grp = groups.find((g) => g.name === field.group);
    if (!grp) {
      grp = { name: field.group, fields: [] };
      groups.push(grp);
    }
    grp.fields.push(field);
  }

  const renderField = (field: SchemaField) => {
    const val = params[field.key];
    const spanClass = field.half ? "ml-field-half" : "ml-field-full";

    if (field.type === "segment" && field.options) {
      return (
        <div key={field.key} className={spanClass}>
          <div className="ml-seg-row">
            {field.options.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`ml-seg-btn${String(val) === opt.value ? " active" : ""}`}
                onClick={() => handleParamChange(field.key, opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      );
    }

    if (field.type === "upload") {
      const currentFile = typeof val === "string" && val ? val.split(/[\\/]/).pop() : "";
      return (
        <div key={field.key} className={spanClass}>
          <button
            type="button"
            className="ml-upload-btn"
            disabled={uploading}
            title={currentFile || "尚未选择图片"}
            onClick={() => triggerUpload(field.key)}
          >
            <span>{uploading ? "上传中…" : field.label}</span>
            <span className="ml-upload-right">
              <span className="ml-upload-meta">{currentFile || "未选择"}</span>
              <Upload size={14} strokeWidth={1.7} />
            </span>
          </button>
        </div>
      );
    }

    if (field.type === "color") {
      const hex = String(val ?? "#000000");
      return (
        <div key={field.key} className={spanClass}>
          <label className="ml-field-label">{field.label}</label>
          <div className="ml-color-row">
            <input
              type="color"
              className="ml-color-swatch"
              value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#000000"}
              onChange={(e) => handleParamChange(field.key, e.target.value.toUpperCase())}
            />
            <input
              type="text"
              size={7}
              maxLength={7}
              className="ml-color-hex tabular"
              value={hex}
              onChange={(e) => handleParamChange(field.key, e.target.value)}
            />
          </div>
        </div>
      );
    }

    if (field.type === "range") {
      const num = Number(val ?? field.min ?? 0);
      const imageSliderDisabled =
        isBg &&
        (field.key === "imageBlur" || field.key === "imageDim") &&
        !String(params.imageSrc || "").trim();
      const displayVal =
        field.key === "speed"
          ? `${num.toFixed(2)}x`
          : field.key === "volume"
            ? `${Math.round(num * 100)}%`
            : String(num);
      return (
        <div key={field.key} className={spanClass} style={imageSliderDisabled ? { opacity: 0.42 } : undefined}>
          <div className="ml-field-label">
            <span>{field.label}</span>
            <span className="tabular">{displayVal}</span>
          </div>
          <input
            type="range"
            className="ml-range"
            disabled={imageSliderDisabled}
            min={field.min ?? 0}
            max={isAudio && field.key === "volume" ? Math.min(1, field.max ?? 1) : field.max ?? 100}
            step={field.step ?? 1}
            value={num}
            onChange={(e) => handleParamChange(field.key, Number(e.target.value))}
          />
        </div>
      );
    }

    if (field.type === "select" && field.options) {
      return (
        <div key={field.key} className={spanClass}>
          <label className="ml-field-label">{field.label}</label>
          <SelectMenu
            ariaLabel={field.label}
            value={String(val ?? "")}
            options={field.options}
            onChange={(nextVal) => handleParamChange(field.key, nextVal)}
          />
        </div>
      );
    }

    if (field.type === "number") {
      return (
        <div key={field.key} className={spanClass}>
          <label className="ml-field-label">{field.label}</label>
          <input
            type="number"
            min={field.min}
            max={field.max}
            step={field.step ?? 1}
            className="ml-text-input tabular"
            value={Number(val ?? 0)}
            onChange={(e) => handleParamChange(field.key, Number(e.target.value) || 0)}
          />
        </div>
      );
    }

    return (
      <div key={field.key} className={spanClass}>
        <label className="ml-field-label">{field.label}</label>
        <input
          type="text"
          className="ml-text-input"
          value={String(val ?? "")}
          onChange={(e) => handleParamChange(field.key, e.target.value)}
        />
      </div>
    );
  };

  return (
    <aside ref={asideRef} className="ml-rail ml-rail-right">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={handleFileChange}
      />

      <div className="ml-insp-head">
        <div className="ml-insp-head-top">
          <div className="ml-insp-title">{entity.label}</div>
          <div className="ml-insp-head-actions">
            {audio && !isLocked && (
              <button
                type="button"
                className={`ml-icon-btn${audio.params.muted ? " active" : ""}`}
                title={audio.params.muted ? "取消静音" : "静音此音轨"}
                onClick={() => onChangeAudio({ muted: !audio.params.muted })}
              >
                {audio.params.muted ? (
                  <VolumeX size={14} strokeWidth={1.7} />
                ) : (
                  <Volume2 size={14} strokeWidth={1.7} />
                )}
              </button>
            )}
            {!isLocked && (
              <button
                type="button"
                className="ml-icon-btn"
                title="重置当前项"
                onClick={onResetSelected}
              >
                <RotateCcw size={14} strokeWidth={1.7} />
              </button>
            )}
          </div>
        </div>
        {selectionPath && (
          <button
            type="button"
            className="ml-insp-source tabular"
            title={selectionPath}
            onClick={copyContextPath}
          >
            {copied ? <Check size={13} /> : <ArrowLeftRight size={13} />}
            <span>{sourceLabel}</span>
          </button>
        )}
      </div>

      <div key={entity.id} className="ml-insp-body">
      {groups.map((grp) => (
        <div key={grp.name} className="ml-insp-section">
          {grp.name === "版式" && (canCenterX || canCenterY) ? (
            <div className="ml-insp-section-head">
              <div className="ml-insp-section-title">{grp.name}</div>
              <div className="ml-align-group">
                {canCenterX && (
                  <button
                    type="button"
                    className="ml-align-btn"
                    title="水平居中"
                    onClick={() => onAlignCenter("x")}
                  >
                    <AlignCenterHorizontal size={14} strokeWidth={1.7} />
                  </button>
                )}
                {canCenterY && (
                  <button
                    type="button"
                    className="ml-align-btn"
                    title="垂直居中"
                    onClick={() => onAlignCenter("y")}
                  >
                    <AlignCenterVertical size={14} strokeWidth={1.7} />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="ml-insp-section-title">{grp.name}</div>
          )}
          <div className="ml-schema-grid">{grp.fields.map(renderField)}</div>
        </div>
      ))}

      {isLocked && (
        <div className="ml-insp-section">
          <div className="ml-insp-section-title">成片素材</div>
          <span className="ml-field-label">{component ? "画面含原字幕与动效" : "音轨含原旁白、配乐和音效"}</span>
          <div className="ml-schema-grid">
            <span className="ml-field-label tabular">时长 {(component || audio)!.duration.toFixed(1)} 秒</span>
          </div>
        </div>
      )}

      {(component || audio) && !isTimingLocked && (
        <div className="ml-insp-section">
          <div className="ml-insp-section-title">时间轴</div>
          <div className="ml-schema-grid">
            <div className="ml-field-half">
              <label className="ml-field-label">入点 (s)</label>
              <input
                type="number"
                step={0.05}
                min={minStart}
                max={maxStart}
                className="ml-text-input tabular"
                value={(component || audio)!.start}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  if (!Number.isFinite(raw)) return;
                  const v = Number(Math.max(minStart, Math.min(maxStart, raw)).toFixed(2));
                  if (component) onChangeCompTiming("start", v);
                  else onChangeAudio({ start: v });
                }}
              />
            </div>
            <div className="ml-field-half">
              <label className="ml-field-label">时长 (s)</label>
              <input
                type="number"
                step={0.05}
                min={0.1}
                max={maxDuration}
                className="ml-text-input tabular"
                value={(component || audio)!.duration}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  if (!Number.isFinite(raw)) return;
                  const v = Number(Math.max(0.1, Math.min(maxDuration, raw)).toFixed(2));
                  if (component) onChangeCompTiming("duration", v);
                  else onChangeAudio({ duration: v });
                }}
              />
            </div>
            {(component?.kind === "video" || Boolean(audio)) && (
              <div className="ml-field-full">
                <label className="ml-field-label">素材起始 (s)</label>
                <input
                  type="number"
                  step={0.05}
                  min={0}
                  className="ml-text-input tabular"
                  value={Number((component || audio)!.params.mediaStart ?? 0)}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    const v = Number(Math.max(0, raw).toFixed(2));
                    if (component) onChangeCompParam("mediaStart", v);
                    else onChangeAudio({ mediaStart: v });
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}
      </div>
    </aside>
  );
}
