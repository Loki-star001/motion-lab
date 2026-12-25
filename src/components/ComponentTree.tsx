import {
  Image as ImageIcon,
  Layers,
  MessageSquare,
  Subtitles,
  Type,
  Video,
  Volume2,
} from "lucide-react";
import type { AudioDef, BackgroundDef, ComponentDef, SceneDef, SelectedItemKind } from "../types";

interface ComponentTreeProps {
  background: BackgroundDef | null;
  scenes: SceneDef[];
  components: ComponentDef[];
  audio: AudioDef[];
  activeSceneId: string;
  selectedId: string | null;
  onSelect: (id: string, kind: SelectedItemKind) => void;
  onJumpScene: (scene: SceneDef) => void;
}

function kindIcon(kind: string) {
  switch (kind) {
    case "text":
      return <Type size={13} strokeWidth={1.6} className="ml-tree-icon" />;
    case "image":
      return <ImageIcon size={13} strokeWidth={1.6} className="ml-tree-icon" />;
    case "subtitle":
      return <Subtitles size={13} strokeWidth={1.6} className="ml-tree-icon" />;
    case "interactive":
      return <MessageSquare size={13} strokeWidth={1.6} className="ml-tree-icon" />;
    case "audio":
      return <Volume2 size={13} strokeWidth={1.6} className="ml-tree-icon" />;
    case "video":
      return <Video size={13} strokeWidth={1.6} className="ml-tree-icon" />;
    default:
      return <Layers size={13} strokeWidth={1.6} className="ml-tree-icon" />;
  }
}

export function ComponentTree({
  background,
  scenes,
  components,
  audio,
  activeSceneId,
  selectedId,
  onSelect,
  onJumpScene,
}: ComponentTreeProps) {
  return (
    <aside className="ml-rail ml-rail-left">
      <div className="ml-left-head">
        <span className="ml-left-brand">Motion Lab</span>
      </div>
      <div className="ml-rail-left-body">
      {components.some((comp) => !comp.sceneId) && (
        <div className="ml-tree-section">
          <div className="ml-tree-kicker">视频</div>
          {components.filter((comp) => !comp.sceneId).map((comp) => (
            <button
              key={comp.id}
              type="button"
              className={`ml-tree-row top-level${selectedId === comp.id ? " active" : ""}`}
              onClick={() => onSelect(comp.id, "component")}
            >
              <span className="ml-tree-label">{kindIcon(comp.kind)}<span>{comp.label}</span></span>
              <span className="ml-tree-dur tabular">{comp.duration.toFixed(1)}s</span>
            </button>
          ))}
        </div>
      )}
      {background && (
        <div className="ml-tree-section">
          <div className="ml-tree-kicker">全局</div>
          <button
            type="button"
            className={`ml-tree-row top-level${selectedId === background.id ? " active" : ""}`}
            onClick={() => onSelect(background.id, "background")}
          >
            <span className="ml-tree-label">
              {kindIcon("background")}
              <span>{background.label}</span>
            </span>
            <span className="ml-tree-dur">
              {background.params.mode === "image" ? "图片" : "微光"}
            </span>
          </button>
        </div>
      )}

      <div className="ml-tree-section">
        <div className="ml-tree-kicker">分镜</div>
        {scenes.map((scene) => {
          const items = components.filter((c) => c.sceneId === scene.id);
          const isCurrent = scene.id === activeSceneId;
          const hasChildren = items.length > 0;
          const end = scene.start + scene.duration;
          return (
            <div key={scene.id} className={`ml-scene-block${hasChildren ? " has-children" : ""}`}>
              <button
                type="button"
                className={`ml-scene-header${isCurrent ? " current" : ""}${!hasChildren ? " leaf" : ""}`}
                onClick={() => onJumpScene(scene)}
              >
                <span>{scene.label}</span>
                <span className="ml-scene-time tabular">
                  {scene.start.toFixed(1)}–{end.toFixed(1)}s
                </span>
              </button>
              {items.map((comp) => {
                const active = comp.id === selectedId;
                return (
                  <button
                    key={comp.id}
                    type="button"
                    className={`ml-tree-row${active ? " active" : ""}`}
                    onClick={() => onSelect(comp.id, "component")}
                  >
                    <span className="ml-tree-label">
                      {kindIcon(comp.kind)}
                      <span>{comp.label}</span>
                    </span>
                    <span className="ml-tree-dur tabular">{comp.duration.toFixed(1)}s</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      {audio.length > 0 && (
        <div className="ml-tree-section">
          <div className="ml-tree-kicker">音轨</div>
          {audio.map((clip) => {
            const active = clip.id === selectedId;
            return (
              <button
                key={clip.id}
                type="button"
                className={`ml-tree-row top-level${active ? " active" : ""}`}
                onClick={() => onSelect(clip.id, "audio")}
              >
                <span className="ml-tree-label">
                  {kindIcon("audio")}
                  <span>{clip.label}</span>
                </span>
                <span className="ml-tree-dur tabular">{clip.locked ? "随片" : `${clip.params.speed.toFixed(2)}x`}</span>
              </button>
            );
          })}
        </div>
      )}
      </div>
    </aside>
  );
}
