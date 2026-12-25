import { ChevronLeft, ChevronRight, Minus, Pause, Play, Plus, Repeat } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AudioDef, ComponentDef, SceneDef, SelectedItemKind } from "../types";

const NICE_TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60];

type AudioRole = "vo" | "sfx" | "bgm" | "other";

interface AudioLane {
  key: string;
  role: AudioRole;
  label: string;
  clips: AudioDef[];
}

interface ActiveDragState {
  id: string;
  kind: "component" | "audio";
  mode: "move" | "trim-left" | "trim-right";
  sceneId: string | null;
}

const AUDIO_ROLE_ORDER: AudioRole[] = ["vo", "sfx", "bgm", "other"];
const AUDIO_ROLE_LABEL: Record<AudioRole, string> = {
  vo: "旁白",
  sfx: "音效",
  bgm: "配乐",
  other: "音轨",
};

function classifyAudioRole(clip: AudioDef): AudioRole {
  const trackHint = String(clip.track || "").trim().toLowerCase();
  if (trackHint) {
    if (/^(vo|voice|narration|speech)$|旁白|配音|解说|人声/.test(trackHint)) return "vo";
    if (/^(sfx|fx|foley|sound)$|音效/.test(trackHint)) return "sfx";
    if (/^(bgm|music|score|bed)$|配乐|音乐|背景乐/.test(trackHint)) return "bgm";
  }
  const id = clip.id || "";
  const label = clip.label || "";
  if (/^(vo|voice|narration|speech)([-_]|$)/i.test(id) || /旁白|配音|解说|人声/.test(label)) {
    return "vo";
  }
  if (/^(sfx|fx|foley|sound)([-_]|$)/i.test(id) || /音效|点击|打字|翻牌|拉链|重拍/.test(label)) {
    return "sfx";
  }
  if (/^(bgm|music|score|bed)([-_]|$)/i.test(id) || /配乐|音乐|背景乐|BGM/i.test(label)) {
    return "bgm";
  }
  return "other";
}

/**
 * Group audio clips by semantic role (旁白 / 音效 / 配乐 / 音轨) and greedy-pack
 * any overlapping time intervals inside the same role into separate sub-lanes
 * so no two audio clips can ever visually stack on top of each other.
 */
function packAudioLanes(audio: AudioDef[]): AudioLane[] {
  if (audio.length === 0) return [];
  const grouped: Record<AudioRole, AudioDef[]> = { vo: [], sfx: [], bgm: [], other: [] };
  for (const clip of audio) {
    grouped[classifyAudioRole(clip)].push(clip);
  }

  const lanes: AudioLane[] = [];
  for (const role of AUDIO_ROLE_ORDER) {
    const items = grouped[role];
    if (items.length === 0) continue;
    const sorted = [...items].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    const subLanes: { end: number; clips: AudioDef[] }[] = [];

    for (const clip of sorted) {
      const clipEnd = clip.start + Math.max(0.05, clip.duration);
      let placed = false;
      for (const lane of subLanes) {
        if (clip.start >= lane.end - 0.015) {
          lane.clips.push(clip);
          lane.end = clipEnd;
          placed = true;
          break;
        }
      }
      if (!placed) {
        subLanes.push({ end: clipEnd, clips: [clip] });
      }
    }

    const baseLabel = AUDIO_ROLE_LABEL[role];
    subLanes.forEach((lane, idx) => {
      lanes.push({
        key: `${role}-${idx}`,
        role,
        label: subLanes.length > 1 ? `${baseLabel} ${idx + 1}` : baseLabel,
        clips: lane.clips,
      });
    });
  }
  return lanes;
}

interface TimelineProps {
  leftWidth: number;
  currentTime: number;
  duration: number;
  playing: boolean;
  loopScene: boolean;
  scenes: SceneDef[];
  activeSceneId: string;
  components: ComponentDef[];
  audio: AudioDef[];
  selectedId: string | null;
  onTogglePlay: () => void;
  onToggleLoopScene: () => void;
  onSeek: (time: number) => void;
  onStepFrame: (delta: number) => void;
  onSelect: (id: string, kind: SelectedItemKind, opts?: { preserveTime?: boolean }) => void;
  onJumpScene: (scene: SceneDef) => void;
  onMoveClip: (
    id: string,
    kind: "component" | "audio",
    start: number,
    duration: number,
    commit: boolean,
    mediaStart?: number
  ) => void;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec - Math.floor(sec)) * 100);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function Timeline({
  leftWidth,
  currentTime,
  duration,
  playing,
  loopScene,
  scenes,
  activeSceneId,
  components,
  audio,
  selectedId,
  onTogglePlay,
  onToggleLoopScene,
  onSeek,
  onStepFrame,
  onSelect,
  onJumpScene,
  onMoveClip,
}: TimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [viewportW, setViewportW] = useState<number>(800);
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const [lockedSceneId, setLockedSceneId] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState<boolean>(false);

  const zoomRef = useRef<number>(1);
  const currentTimeRef = useRef<number>(currentTime);
  const pendingScrollRef = useRef<number | null>(null);
  const isScrubbingRef = useRef<boolean>(false);
  const syncingScrollRef = useRef<boolean>(false);
  const prevFollowTimeRef = useRef<number>(currentTime);
  const prevFollowPlayingRef = useRef<boolean>(playing);
  const frozenAudioLaneIdsRef = useRef<Array<{ key: string; role: AudioRole; label: string; ids: string[] }> | null>(null);

  zoomRef.current = zoom;
  currentTimeRef.current = currentTime;

  const maxZoom = Math.min(20, Math.max(8, Math.ceil(duration / 4)));

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewportW(Math.max(240, el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (pendingScrollRef.current !== null && scrollRef.current) {
      scrollRef.current.scrollLeft = Math.max(0, pendingScrollRef.current);
      pendingScrollRef.current = null;
    }
  }, [zoom]);

  const applyZoom = useCallback(
    (nextRaw: number, anchorClientX?: number) => {
      const prevZoom = zoomRef.current;
      const clamped = Math.min(maxZoom, Math.max(1, Number(nextRaw.toFixed(2))));
      if (Math.abs(clamped - prevZoom) < 0.005) return;

      const scrollEl = scrollRef.current;
      if (scrollEl && duration > 0) {
        const vw = scrollEl.clientWidth || viewportW;
        const oldW = Math.max(240, Math.round(vw * prevZoom));
        const newW = Math.max(240, Math.round(vw * clamped));

        let anchorOffsetInView: number;
        let anchorRatio: number;

        if (anchorClientX !== undefined) {
          const rect = scrollEl.getBoundingClientRect();
          anchorOffsetInView = Math.min(vw, Math.max(0, anchorClientX - rect.left));
          anchorRatio = (scrollEl.scrollLeft + anchorOffsetInView) / oldW;
        } else {
          const playheadX = (currentTimeRef.current / duration) * oldW;
          const playheadVisible =
            playheadX >= scrollEl.scrollLeft && playheadX <= scrollEl.scrollLeft + vw;
          if (playheadVisible) {
            anchorOffsetInView = playheadX - scrollEl.scrollLeft;
            anchorRatio = currentTimeRef.current / duration;
          } else {
            anchorOffsetInView = vw / 2;
            anchorRatio = (scrollEl.scrollLeft + anchorOffsetInView) / oldW;
          }
        }

        const nextScroll = anchorRatio * newW - anchorOffsetInView;
        pendingScrollRef.current = Math.round(Math.max(0, Math.min(newW - vw, nextScroll)));
      }

      setZoom(clamped);
    },
    [maxZoom, duration, viewportW]
  );

  useEffect(() => {
    const el = scrollRef.current;
    const labelsEl = labelsRef.current;
    if (!el) return;
    const onLanesWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const factor = Math.exp(-delta * 0.0028);
        applyZoom(zoomRef.current * factor, e.clientX);
        return;
      }
      if (e.shiftKey) {
        if (el.scrollHeight > el.clientHeight + 1) {
          e.preventDefault();
          el.scrollTop += e.deltaY;
        } else if (el.scrollWidth > el.clientWidth + 1) {
          e.preventDefault();
          el.scrollLeft += e.deltaY;
        }
        return;
      }
      // Plain mouse wheel scrolls the timeline horizontally when zoomed, or vertically if tracks overflow
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        return;
      }
      if (el.scrollWidth > el.clientWidth + 1) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    const onLabelsWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.0028);
        applyZoom(zoomRef.current * factor);
      } else if (el.scrollWidth > el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener("wheel", onLanesWheel, { passive: false });
    labelsEl?.addEventListener("wheel", onLabelsWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onLanesWheel);
      labelsEl?.removeEventListener("wheel", onLabelsWheel);
    };
  }, [applyZoom]);

  const sliderVal = maxZoom > 1 ? (Math.log(zoom) / Math.log(maxZoom)) * 100 : 0;

  // Lock displayed scene during clip drag so track rows never flip unexpectedly mid-drag
  const displayedSceneId = lockedSceneId ?? activeSceneId;
  const activeSceneComps = useMemo(
    () => components.filter((c) => !c.sceneId || c.sceneId === displayedSceneId),
    [components, displayedSceneId]
  );

  // Pack audio into non-overlapping semantic lanes; keep lane structure frozen while dragging an audio clip
  const audioLanes = useMemo<AudioLane[]>(() => {
    const frozen = frozenAudioLaneIdsRef.current;
    if (frozen && dragState?.kind === "audio") {
      const byId = new Map(audio.map((clip) => [clip.id, clip]));
      return frozen
        .map((lane) => ({
          key: lane.key,
          role: lane.role,
          label: lane.label,
          clips: lane.ids.map((id) => byId.get(id)).filter((c): c is AudioDef => Boolean(c)),
        }))
        .filter((lane) => lane.clips.length > 0);
    }
    return packAudioLanes(audio);
  }, [audio, dragState]);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const el = lanesRef.current;
      if (!el || duration <= 0) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      onSeek(Number((ratio * duration).toFixed(3)));
    },
    [duration, onSeek]
  );

  // Playhead scrubbing is strictly scoped to the top ruler & playhead cap so clip drags/trims never hijack the playhead
  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    isScrubbingRef.current = true;
    setScrubbing(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handleRulerPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) return;
    isScrubbingRef.current = false;
    setScrubbing(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const startClipDrag = (
    e: React.PointerEvent<HTMLElement>,
    id: string,
    kind: "component" | "audio",
    mode: "move" | "trim-left" | "trim-right",
    origStart: number,
    origDur: number
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    // Selecting/dragging a clip on the timeline must NOT yank the playhead or switch scenes
    onSelect(id, kind, { preserveTime: true });

    const item = (kind === "component" ? components : audio).find((clip) => clip.id === id);
    if (item?.locked || item?.timingLocked) return;
    const lanesEl = lanesRef.current;
    if (!lanesEl || duration <= 0) return;

    // Enforce parent scene bounds for components so bars stay within their scene without flipping scenes
    const scene =
      kind === "component" && item?.sceneId
        ? scenes.find((s) => s.id === item.sceneId) || null
        : null;
    const minStart = scene ? scene.start : 0;
    const maxEnd = scene ? Math.min(duration, scene.start + scene.duration) : duration;

    const startX = e.clientX;
    const totalW = lanesEl.getBoundingClientRect().width;
    if (totalW <= 0) return;

    const isMediaClip = kind === "audio" || (kind === "component" && item?.kind === "video");
    const clipSpeed =
      kind === "audio" ? Math.max(0.5, Math.min(2, Number(item?.params?.speed ?? 1))) : 1;
    const origMediaStart = isMediaClip ? Math.max(0, Number(item?.params?.mediaStart ?? 0)) : 0;
    let curStart = origStart;
    let curDur = origDur;
    let curMediaStart = origMediaStart;
    let moved = false;

    setLockedSceneId(displayedSceneId);
    if (kind === "audio") {
      frozenAudioLaneIdsRef.current = audioLanes.map((lane) => ({
        key: lane.key,
        role: lane.role,
        label: lane.label,
        ids: lane.clips.map((c) => c.id),
      }));
    }
    setDragState({
      id,
      kind,
      mode,
      sceneId: scene ? scene.id : null,
    });

    const onMove = (me: PointerEvent) => {
      const dt = ((me.clientX - startX) / totalW) * duration;
      if (!moved && Math.abs(me.clientX - startX) < 3) return;
      moved = true;

      if (mode === "move") {
        const clampedDur = Math.min(origDur, maxEnd - minStart);
        curStart = Math.max(minStart, Math.min(maxEnd - clampedDur, origStart + dt));
        curStart = Number(curStart.toFixed(2));
        curDur = Number(clampedDur.toFixed(2));
      } else if (mode === "trim-right") {
        curDur = Math.max(0.1, Math.min(maxEnd - origStart, origDur + dt));
        curDur = Number(curDur.toFixed(2));
      } else {
        const maxShift = origDur - 0.1;
        const rawMinShift = minStart - origStart;
        const minShift = isMediaClip ? Math.max(rawMinShift, -origMediaStart / clipSpeed) : rawMinShift;
        const shift = Math.max(minShift, Math.min(maxShift, dt));
        curStart = Number((origStart + shift).toFixed(2));
        curDur = Number((origDur - shift).toFixed(2));
        if (isMediaClip) {
          curMediaStart = Number(Math.max(0, origMediaStart + shift * clipSpeed).toFixed(2));
        }
      }
      onMoveClip(id, kind, curStart, curDur, false, isMediaClip && mode === "trim-left" ? curMediaStart : undefined);
    };

    const finishDrag = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
      window.removeEventListener("blur", finishDrag);
      frozenAudioLaneIdsRef.current = null;
      setDragState(null);
      setLockedSceneId(null);
      if (moved) {
        onMoveClip(id, kind, curStart, curDur, true, isMediaClip && mode === "trim-left" ? curMediaStart : undefined);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
    window.addEventListener("blur", finishDrag);
  };

  const syncVerticalScroll = (source: "lanes" | "labels") => {
    if (syncingScrollRef.current) return;
    syncingScrollRef.current = true;
    const lanesScroll = scrollRef.current;
    const labelsScroll = labelsRef.current;
    if (lanesScroll && labelsScroll) {
      if (source === "lanes") {
        labelsScroll.scrollTop = lanesScroll.scrollTop;
      } else {
        lanesScroll.scrollTop = labelsScroll.scrollTop;
      }
    }
    requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  };

  const ticks: number[] = [];
  const trackTotalPx = Math.max(240, Math.round(viewportW * zoom));
  const pxPerSec = duration > 0 ? trackTotalPx / duration : 40;
  const step = NICE_TICK_STEPS.find((s) => s * pxPerSec >= 68) ?? 60;
  const tickCount = Math.floor(duration / step + 1e-6);
  for (let i = 0; i <= tickCount; i += 1) {
    ticks.push(Number((i * step).toFixed(2)));
  }

  // Exact integer pixel position keeps playhead 100% razor-sharp with zero sub-pixel zoom flicker
  const playheadPx =
    duration > 0
      ? Math.round((Math.min(duration, Math.max(0, currentTime)) / duration) * trackTotalPx)
      : 0;

  // Premiere Pro-style Page Scroll: when playhead moves outside visible viewport, flip cleanly to its page
  useLayoutEffect(() => {
    const timeChanged = Math.abs(currentTime - prevFollowTimeRef.current) > 1e-4;
    const justStartedPlaying = !prevFollowPlayingRef.current && playing;
    prevFollowTimeRef.current = currentTime;
    prevFollowPlayingRef.current = playing;

    if (!timeChanged && !justStartedPlaying) return;
    if (isScrubbingRef.current) return;

    const scrollEl = scrollRef.current;
    if (!scrollEl || duration <= 0) return;
    const vw = scrollEl.clientWidth || viewportW;
    const maxScroll = Math.max(0, trackTotalPx - vw);
    if (maxScroll <= 2) return;

    const curScroll = scrollEl.scrollLeft;
    const rightEdge = curScroll + vw - (playing ? 10 : 16);
    const leftEdge = curScroll + (playing ? 2 : 12);

    if (playheadPx > rightEdge || playheadPx < leftEdge) {
      const leadMargin = playing
        ? Math.min(48, Math.round(vw * 0.08))
        : Math.min(120, Math.round(vw * 0.16));
      scrollEl.scrollLeft = Math.max(0, Math.min(maxScroll, playheadPx - leadMargin));
    }
  }, [currentTime, playing, duration, trackTotalPx, playheadPx, viewportW]);

  // Highlight active scene boundary band subtly while dragging a component clip so clamping feels intentional
  const dragBoundScene =
    dragState?.kind === "component" && dragState.sceneId
      ? scenes.find((s) => s.id === dragState.sceneId) || null
      : null;

  const timelineClassName = [
    "ml-timeline",
    dragState ? (dragState.mode === "move" ? "dragging-move" : "dragging-trim") : "",
    scrubbing ? "scrubbing" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={timelineClassName}>
      <div className="ml-transport">
        <div className="ml-transport-left">
          <button
            type="button"
            className="ml-icon-btn"
            title="播放 / 暂停 (Space)"
            onClick={onTogglePlay}
          >
            {playing ? <Pause size={14} strokeWidth={1.8} /> : <Play size={14} strokeWidth={1.8} />}
          </button>
          <button
            type="button"
            className="ml-icon-btn"
            title="上一帧"
            onClick={() => onStepFrame(-1)}
          >
            <ChevronLeft size={14} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className="ml-icon-btn"
            title="下一帧"
            onClick={() => onStepFrame(1)}
          >
            <ChevronRight size={14} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className={`ml-icon-btn${loopScene ? " active" : ""}`}
            title={loopScene ? "取消循环当前分镜" : "循环当前分镜"}
            onClick={onToggleLoopScene}
          >
            <Repeat size={13} strokeWidth={1.8} />
          </button>
          <span className="ml-timecode tabular">
            {formatTime(currentTime)}
            <span className="ml-timecode-total"> / {formatTime(duration)}</span>
          </span>
        </div>

        <div className="ml-transport-right">
          <div className="ml-zoom-group" title="Alt / Ctrl + 滚轮缩放，直接滚轮左右滚动">
            <button
              type="button"
              className="ml-zoom-icon-btn"
              title="缩小时间轴"
              disabled={zoom <= 1}
              onClick={() => applyZoom(zoom / 1.35)}
            >
              <Minus size={12} strokeWidth={1.9} />
            </button>
            <input
              type="range"
              className="ml-zoom-slider"
              aria-label="时间轴缩放"
              min={0}
              max={100}
              step={0.5}
              value={sliderVal}
              onChange={(e) => {
                const v = Number(e.target.value);
                applyZoom(Math.pow(maxZoom, v / 100));
              }}
            />
            <button
              type="button"
              className="ml-zoom-icon-btn"
              title="放大时间轴"
              disabled={zoom >= maxZoom}
              onClick={() => applyZoom(zoom * 1.35)}
            >
              <Plus size={12} strokeWidth={1.9} />
            </button>
            <button
              type="button"
              className={`ml-zoom-readout tabular${zoom > 1.01 ? " active" : ""}`}
              title="点击重置为适配 (1.0x)"
              onClick={() => applyZoom(1)}
            >
              {zoom.toFixed(1)}x
            </button>
          </div>
        </div>
      </div>

      <div className="ml-tracks-wrap" style={{ gridTemplateColumns: `${leftWidth}px minmax(0, 1fr)` }}>
        <div
          ref={labelsRef}
          className="ml-track-labels"
          onScroll={() => syncVerticalScroll("labels")}
        >
          <div className="ml-track-label-row ruler">刻度</div>
          <div className="ml-track-label-row scene-strip">分镜</div>
          {activeSceneComps.map((comp) => (
            <button
              key={comp.id}
              type="button"
              className={`ml-track-label-row clickable${comp.id === selectedId ? " active" : ""}`}
              title={comp.label}
              onClick={() => onSelect(comp.id, "component", { preserveTime: true })}
            >
              {comp.label}
            </button>
          ))}
          {audioLanes.map((lane) => {
            const laneActive = lane.clips.some((c) => c.id === selectedId);
            return (
              <div
                key={lane.key}
                className={`ml-track-label-row audio-lane ${lane.role}${laneActive ? " active" : ""}`}
                title={`${lane.label}（${lane.clips.length} 段）`}
              >
                <span className={`ml-audio-dot ${lane.role}`} aria-hidden="true" />
                <span className="ml-track-label-text">{lane.label}</span>
              </div>
            );
          })}
        </div>

        <div
          ref={scrollRef}
          className="ml-lanes-scroll"
          onScroll={() => syncVerticalScroll("lanes")}
        >
          <div
            ref={lanesRef}
            className="ml-track-lanes"
            style={{ width: `${trackTotalPx}px` }}
          >
            {/* Dedicated Playhead Scrubbing Ruler + Sticky Playhead Cap */}
            <div
              className="ml-ruler"
              title="点击或拖拽刻度条移动播放头"
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerEnd}
              onPointerCancel={handleRulerPointerEnd}
              onLostPointerCapture={handleRulerPointerEnd}
            >
              {ticks.map((sec) => (
                <span
                  key={sec}
                  className="ml-ruler-tick tabular"
                  style={{ left: `${(sec / duration) * 100}%` }}
                >
                  {step < 1 ? `${sec.toFixed(1)}s` : `${sec}s`}
                </span>
              ))}
              <div
                className="ml-playhead-head"
                style={{ transform: `translate3d(${playheadPx}px, 0, 0)` }}
                aria-hidden="true"
              />
            </div>

            {/* Scene Strip: Connected macro scenes */}
            <div className="ml-lane scene-strip">
              {scenes.map((scene) => {
                const leftPct = (scene.start / duration) * 100;
                const widthPct = (scene.duration / duration) * 100;
                const widthPx = (widthPct / 100) * trackTotalPx;
                const isCurrent = scene.id === displayedSceneId;
                return (
                  <div
                    key={scene.id}
                    className={`ml-scene-seg${isCurrent ? " current" : ""}${widthPx < 88 ? " compact" : ""}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`${scene.label} (${scene.start.toFixed(1)}–${(scene.start + scene.duration).toFixed(1)}s)`}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      onJumpScene(scene);
                    }}
                  >
                    <span className="ml-scene-seg-name">{scene.label}</span>
                    {widthPx >= 88 && (
                      <span className="ml-scene-time tabular">{scene.duration.toFixed(1)}s</span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Subtle active-scene boundary band while dragging/trimming a component clip */}
            {dragBoundScene && duration > 0 && (
              <div
                className="ml-scene-bound-band"
                style={{
                  left: `${(dragBoundScene.start / duration) * 100}%`,
                  width: `${(dragBoundScene.duration / duration) * 100}%`,
                }}
                aria-hidden="true"
              />
            )}

            {/* Active Scene Components Only (O(1) height) */}
            {activeSceneComps.map((comp) => {
              const leftPct = duration > 0 ? (comp.start / duration) * 100 : 0;
              const widthPct = duration > 0 ? (comp.duration / duration) * 100 : 0;
              const widthPx = (widthPct / 100) * trackTotalPx;
              const isNarrow = widthPx < 34;
              const isTiny = widthPx < 24;
              const isDraggingThis = dragState?.kind === "component" && dragState.id === comp.id;
              const readOnlyTiming = Boolean(comp.locked || comp.timingLocked);
              return (
                <div key={comp.id} className="ml-lane">
                  <div
                    data-clip-id={comp.id}
                    className={`ml-clip-bar${comp.id === selectedId ? " active" : ""}${readOnlyTiming ? " timing-locked" : ""}${isNarrow ? " narrow" : ""}${isTiny ? " tiny" : ""}${isDraggingThis ? " dragging" : ""}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`${comp.label} · ${comp.start.toFixed(2)}s – ${(comp.start + comp.duration).toFixed(2)}s (${comp.duration.toFixed(2)}s)`}
                    onPointerDown={(e) =>
                      startClipDrag(e, comp.id, "component", "move", comp.start, comp.duration)
                    }
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onSelect(comp.id, "component");
                    }}
                  >
                    {!readOnlyTiming && (
                      <span
                        className="ml-clip-trim left"
                        title="拖拽调整入点"
                        onPointerDown={(e) =>
                          startClipDrag(
                            e,
                            comp.id,
                            "component",
                            "trim-left",
                            comp.start,
                            comp.duration
                          )
                        }
                      />
                    )}
                    <span className="ml-clip-label">{comp.label}</span>
                    {!readOnlyTiming && (
                      <span
                        className="ml-clip-trim right"
                        title="拖拽调整时长"
                        onPointerDown={(e) =>
                          startClipDrag(
                            e,
                            comp.id,
                            "component",
                            "trim-right",
                            comp.start,
                            comp.duration
                          )
                        }
                      />
                    )}
                  </div>
                </div>
              );
            })}

            {/* Multi-lane non-overlapping Audio Tracks (旁白 / 音效 / 配乐) */}
            {audioLanes.map((lane) => (
              <div key={lane.key} className={`ml-lane audio-lane ${lane.role}`} data-audio-lane={lane.key}>
                {lane.clips.map((clip) => {
                  const audioLocked = Boolean(clip.locked || clip.timingLocked);
                  const leftPct = duration > 0 ? (clip.start / duration) * 100 : 0;
                  const widthPct = duration > 0 ? (clip.duration / duration) * 100 : 0;
                  const widthPx = (widthPct / 100) * trackTotalPx;
                  const isNarrow = widthPx < 34;
                  const isTiny = widthPx < 24;
                  const isDraggingThis = dragState?.kind === "audio" && dragState.id === clip.id;
                  return (
                    <div
                      key={clip.id}
                      data-clip-id={clip.id}
                      className={`ml-clip-bar audio ${lane.role}${clip.id === selectedId ? " active" : ""}${clip.params.muted ? " muted" : ""}${audioLocked ? " timing-locked" : ""}${isNarrow ? " narrow" : ""}${isTiny ? " tiny" : ""}${isDraggingThis ? " dragging" : ""}`}
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                      }}
                      title={`${clip.label} · ${clip.start.toFixed(2)}s – ${(clip.start + clip.duration).toFixed(2)}s (${clip.duration.toFixed(2)}s)`}
                      onPointerDown={(e) =>
                        startClipDrag(e, clip.id, "audio", "move", clip.start, clip.duration)
                      }
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        onSelect(clip.id, "audio");
                      }}
                    >
                      {!audioLocked && (
                        <span
                          className="ml-clip-trim left"
                          title="拖拽裁切入点"
                          onPointerDown={(e) =>
                            startClipDrag(e, clip.id, "audio", "trim-left", clip.start, clip.duration)
                          }
                        />
                      )}
                      <span className="ml-clip-label">{clip.label}</span>
                      {!audioLocked && (
                        <span
                          className="ml-clip-trim right"
                          title="拖拽调整时长"
                          onPointerDown={(e) =>
                            startClipDrag(e, clip.id, "audio", "trim-right", clip.start, clip.duration)
                          }
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ))}

            {/* Non-interactive vertical playhead hairline */}
            <div
              className="ml-playhead"
              style={{ transform: `translate3d(${playheadPx}px, 0, 0)` }}
              aria-hidden="true"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
