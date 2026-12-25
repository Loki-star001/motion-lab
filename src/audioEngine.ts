import { getStageAssetUrl } from "./desktop";
import type { AudioDef } from "./types";

interface ActiveWebVoice {
  clipId: string;
  url: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  startedAtCtx: number;
  startedAtMedia: number;
  speed: number;
  clipStart: number;
  clipDuration: number;
  mediaStart: number;
}

interface FallbackEntry {
  url: string;
  el: HTMLAudioElement;
  lastSeekAt: number;
  playPending: boolean;
}

const MAX_WEB_AUDIO_BYTES = 80 * 1024 * 1024;
const WARM_CONCURRENCY = 3;

/**
 * Low-latency, zero-stutter multi-track audio engine for Motion Lab.
 *
 * - Decodes local project audio clips (BGM, VO, SFX) into Web Audio API
 *   AudioBuffers in the background (prioritized by proximity to currentTime).
 * - Plays back sample-accurately on Chromium's real-time audio thread with
 *   zero 60Hz re-seek storms, zero disk Range I/O during playback, and smooth
 *   anti-click gain ramps.
 * - Falls back gracefully to a seeking-guarded HTMLAudioElement if a file is
 *   huge (>80 MB) or cannot be decoded by Web Audio.
 */
export class MotionAudioEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  private failedWebAudio = new Set<string>();
  private voices = new Map<string, ActiveWebVoice>();
  private fallbacks = new Map<string, FallbackEntry>();
  private generation = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private resolveUrl(clip: AudioDef): string {
    return clip.params.src ? getStageAssetUrl(String(clip.params.src)) : "";
  }

  private loadBuffer(url: string): Promise<AudioBuffer | null> {
    if (!url || this.failedWebAudio.has(url)) return Promise.resolve(null);
    const cached = this.buffers.get(url);
    if (cached) return Promise.resolve(cached);
    const inflight = this.loading.get(url);
    if (inflight) return inflight;

    const gen = this.generation;
    let task: Promise<AudioBuffer | null> | null = null;
    task = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentLen = Number(res.headers.get("content-length") || 0);
        if (contentLen > MAX_WEB_AUDIO_BYTES) {
          this.failedWebAudio.add(url);
          return null;
        }
        const arr = await res.arrayBuffer();
        if (gen !== this.generation) return null;
        if (arr.byteLength > MAX_WEB_AUDIO_BYTES) {
          this.failedWebAudio.add(url);
          return null;
        }
        const ctx = this.ensureContext();
        if (!ctx) return null;
        const decoded = await ctx.decodeAudioData(arr);
        if (gen !== this.generation) return null;
        this.buffers.set(url, decoded);
        return decoded;
      } catch {
        if (gen === this.generation) {
          this.failedWebAudio.add(url);
        }
        return null;
      } finally {
        if (this.loading.get(url) === task) {
          this.loading.delete(url);
        }
      }
    })();

    this.loading.set(url, task);
    return task;
  }

  /**
   * Quietly pre-fetches & decodes project audio clips into memory, ordered by
   * distance to `focusTime` so immediate playback has zero latency.
   */
  public warm(clips: AudioDef[], focusTime = 0): void {
    if (!clips.length) return;
    const seen = new Set<string>();
    const ordered: string[] = [];

    const ranked = [...clips]
      .filter((c) => Boolean(c.params.src))
      .sort((a, b) => {
        const aIn = focusTime >= a.start && focusTime < a.start + a.duration ? 0 : 1;
        const bIn = focusTime >= b.start && focusTime < b.start + b.duration ? 0 : 1;
        if (aIn !== bIn) return aIn - bIn;
        const da = Math.abs(a.start - focusTime);
        const db = Math.abs(b.start - focusTime);
        return da - db;
      });

    for (const clip of ranked) {
      const url = this.resolveUrl(clip);
      if (!url || seen.has(url) || this.buffers.has(url) || this.failedWebAudio.has(url)) continue;
      seen.add(url);
      ordered.push(url);
    }

    if (ordered.length === 0) return;
    const gen = this.generation;
    let cursor = 0;

    const worker = async () => {
      while (cursor < ordered.length && gen === this.generation) {
        const url = ordered[cursor++];
        await this.loadBuffer(url);
      }
    };

    const count = Math.min(WARM_CONCURRENCY, ordered.length);
    for (let i = 0; i < count; i += 1) {
      void worker();
    }
  }

  private stopVoice(clipId: string): void {
    const voice = this.voices.get(clipId);
    if (!voice) return;
    this.voices.delete(clipId);
    try {
      const ctx = this.ctx;
      if (ctx) {
        const now = ctx.currentTime;
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
        voice.gain.gain.linearRampToValueAtTime(0, now + 0.008);
        voice.source.stop(now + 0.01);
      } else {
        voice.source.stop();
      }
    } catch {
      try {
        voice.source.stop();
      } catch {
        // already stopped
      }
    }
  }

  private startWebVoice(
    clip: AudioDef,
    url: string,
    buffer: AudioBuffer,
    t: number
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const speed = Math.max(0.5, Math.min(2, Number(clip.params.speed) || 1));
    const vol = Math.max(0, Math.min(1, Number(clip.params.volume ?? 1)));
    const mediaStart = Math.max(0, Number(clip.params.mediaStart ?? 0));
    const offset = mediaStart + (t - clip.start) * speed;
    if (offset >= buffer.duration - 0.01) return;

    const remainingTimeline = Math.max(0.01, clip.start + clip.duration - t);
    const remainingMedia = Math.min(buffer.duration - offset, remainingTimeline * speed);
    if (remainingMedia <= 0.005) return;

    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.value = speed;

    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.006);

    source.connect(gain);
    gain.connect(ctx.destination);

    const voice: ActiveWebVoice = {
      clipId: clip.id,
      url,
      source,
      gain,
      startedAtCtx: now,
      startedAtMedia: offset,
      speed,
      clipStart: clip.start,
      clipDuration: clip.duration,
      mediaStart,
    };

    source.onended = () => {
      if (this.voices.get(clip.id) === voice) {
        this.voices.delete(clip.id);
      }
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };

    this.voices.set(clip.id, voice);
    try {
      source.start(now, Math.max(0, offset), remainingMedia);
    } catch {
      this.voices.delete(clip.id);
    }
  }

  private syncFallbackClip(clip: AudioDef, url: string, t: number, inRange: boolean): void {
    let entry = this.fallbacks.get(clip.id);
    if (!entry) {
      const el = new Audio(url);
      el.preload = "auto";
      entry = { url, el, lastSeekAt: 0, playPending: false };
      this.fallbacks.set(clip.id, entry);
    } else if (entry.url !== url) {
      entry.url = url;
      entry.el.src = url;
      entry.lastSeekAt = 0;
      entry.playPending = false;
    }

    const el = entry.el;
    if (!inRange) {
      if (!el.paused) el.pause();
      return;
    }

    const speed = Math.max(0.5, Math.min(2, Number(clip.params.speed) || 1));
    const vol = Math.max(0, Math.min(1, Number(clip.params.volume ?? 1)));
    const mediaStart = Math.max(0, Number(clip.params.mediaStart ?? 0));
    const desired = mediaStart + (t - clip.start) * speed;

    if (Math.abs(el.playbackRate - speed) > 0.005) el.playbackRate = speed;
    if (Math.abs(el.volume - vol) > 0.005) el.volume = vol;

    const nowMs = performance.now();
    // Guard against re-seeking while an async Range seek is already in flight!
    if (
      !el.seeking &&
      el.readyState >= 1 &&
      Math.abs(el.currentTime - desired) > 0.3 &&
      nowMs - entry.lastSeekAt > 450
    ) {
      entry.lastSeekAt = nowMs;
      try {
        el.currentTime = desired;
      } catch {
        // ignore before metadata loaded
      }
    }

    if (el.paused && !entry.playPending) {
      entry.playPending = true;
      el.play()
        .catch(() => {})
        .finally(() => {
          if (entry) entry.playPending = false;
        });
    }
  }

  /**
   * Synchronize all active clips for timeline timestamp `t` during playback.
   */
  public sync(t: number, clips: AudioDef[]): void {
    const ctx = this.ensureContext();
    const activeIds = new Set<string>();

    for (const clip of clips) {
      const url = this.resolveUrl(clip);
      if (!url) continue;
      activeIds.add(clip.id);

      const inRange = !clip.params.muted && t >= clip.start && t < clip.start + clip.duration;

      if (this.failedWebAudio.has(url) || !ctx) {
        this.stopVoice(clip.id);
        this.syncFallbackClip(clip, url, t, inRange);
        continue;
      }

      if (!inRange) {
        this.stopVoice(clip.id);
        continue;
      }

      const buffer = this.buffers.get(url);
      if (!buffer) {
        // Kick off immediate decode if not already in flight
        void this.loadBuffer(url);
        continue;
      }

      const speed = Math.max(0.5, Math.min(2, Number(clip.params.speed) || 1));
      const vol = Math.max(0, Math.min(1, Number(clip.params.volume ?? 1)));
      const mediaStart = Math.max(0, Number(clip.params.mediaStart ?? 0));
      const desiredMedia = mediaStart + (t - clip.start) * speed;

      const existing = this.voices.get(clip.id);
      if (existing) {
        const expectedMedia =
          existing.startedAtMedia + (ctx.currentTime - existing.startedAtCtx) * existing.speed;
        const drift = Math.abs(expectedMedia - desiredMedia);
        const structureChanged =
          existing.url !== url ||
          Math.abs(existing.clipStart - clip.start) > 0.02 ||
          Math.abs(existing.clipDuration - clip.duration) > 0.02 ||
          Math.abs(existing.mediaStart - mediaStart) > 0.02;

        if (structureChanged || drift > 0.35) {
          this.stopVoice(clip.id);
          this.startWebVoice(clip, url, buffer, t);
        } else {
          // Smooth real-time volume & speed adjustment without restarting the voice
          const now = ctx.currentTime;
          existing.gain.gain.setTargetAtTime(vol, now, 0.015);
          if (Math.abs(existing.speed - speed) > 0.005) {
            existing.startedAtMedia = expectedMedia;
            existing.startedAtCtx = now;
            existing.speed = speed;
            existing.source.playbackRate.setValueAtTime(speed, now);
          }
        }
      } else {
        this.startWebVoice(clip, url, buffer, t);
      }
    }

    for (const id of [...this.voices.keys()]) {
      if (!activeIds.has(id)) this.stopVoice(id);
    }
    for (const [id, entry] of this.fallbacks.entries()) {
      if (!activeIds.has(id) && !entry.el.paused) entry.el.pause();
    }
  }

  public stopAll(): void {
    for (const id of [...this.voices.keys()]) {
      this.stopVoice(id);
    }
    for (const entry of this.fallbacks.values()) {
      if (!entry.el.paused) entry.el.pause();
    }
  }

  /**
   * Drop all decoded buffers (called on project switch, source change, or manual refresh).
   */
  public clearCache(): void {
    this.generation += 1;
    this.stopAll();
    this.buffers.clear();
    this.loading.clear();
    this.failedWebAudio.clear();
    this.fallbacks.clear();
  }

  public getStats(): { decoded: number; loading: number; activeVoices: number; fallbacks: number } {
    return {
      decoded: this.buffers.size,
      loading: this.loading.size,
      activeVoices: this.voices.size,
      fallbacks: this.fallbacks.size,
    };
  }
}
