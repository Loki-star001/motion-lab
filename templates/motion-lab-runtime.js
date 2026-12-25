/* Motion Lab Universal Runtime Engine (v2 — Zero-Glue Declarative Core)
 *
 * Zero component-ID hardcoding. Works in two seamless modes:
 *  1. Managed Mode (`data-ml-managed="true"`): drives DOM & deterministic GSAP timeline
 *     purely from `params.json` + declarative `data-ml-*` attributes.
 *  2. Zero-Config / Arbitrary HTML Mode: drop ANY raw HTML/CSS/GSAP animation into
 *     `project/index.html` — preserves any existing `window.__timelines.main`, auto-discovers
 *     visible elements, and enables live click-selection, drag-offset (`dx/dy`), and basic editing.
 */

(function () {
  const state = {
    params: null,
    selectedId: null,
    currentTime: 0,
    timeline: null,
    externalTimeline: false,
    managed: false,
    typingNodes: [],
    discoveredSent: false,
  };

  function isManagedComposition() {
    const comp = document.querySelector("[data-composition-id]");
    return Boolean(comp && comp.getAttribute("data-ml-managed") === "true");
  }

  function findByMlId(id) {
    if (!id) return null;
    const all = document.querySelectorAll("[data-ml-id]");
    for (let i = 0; i < all.length; i += 1) {
      if (all[i].getAttribute("data-ml-id") === id) return all[i];
    }
    return null;
  }

  function getEntity(id) {
    if (!state.params || !id) return null;
    if (state.params.background && state.params.background.id === id) {
      return state.params.background;
    }
    return (state.params.components || []).find((c) => c.id === id) || null;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  /** Renders arbitrary inline 【emphasis】 spans anywhere in a line. */
  function renderMarkedText(raw, accentColor) {
    const text = String(raw ?? "");
    const re = /【([^】]+)】/g;
    let out = "";
    let last = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      if (match.index > last) {
        out += escapeHtml(text.slice(last, match.index));
      }
      out += `<span class="ml-accent" style="color:${accentColor || "#D15E0C"};font-weight:740">${escapeHtml(match[1])}</span>`;
      last = match.index + match[0].length;
    }
    if (last < text.length) {
      out += escapeHtml(text.slice(last));
    }
    return out;
  }

  function rgbToHex(rgb) {
    if (!rgb) return "#181C24";
    if (rgb.startsWith("#")) return rgb.toUpperCase();
    const m = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (!m) return "#181C24";
    const toHex = (n) => Number(n).toString(16).padStart(2, "0");
    return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`.toUpperCase();
  }

  function evalStyleExpr(expr, p) {
    // Supports "paramKey", "paramKey|px", "paramKey*0.8|px", "rgba(17,17,16,{imageDim})"
    if (expr.includes("{")) {
      return expr.replace(/\{([^}]+)\}/g, (_m, k) => String(p[k.trim()] ?? 0));
    }
    const parts = expr.split("|");
    const rawKey = parts[0].trim();
    const unit = parts[1] ? parts[1].trim() : "";
    const mulMatch = rawKey.match(/^([a-zA-Z0-9_]+)\*([0-9.]+)$/);
    let val;
    if (mulMatch) {
      const base = Number(p[mulMatch[1]]);
      if (!Number.isFinite(base)) return null;
      val = Math.round(base * Number(mulMatch[2]));
    } else {
      val = p[rawKey];
      if (val === undefined || val === null) return null;
    }
    return unit ? `${val}${unit}` : String(val);
  }

  /** Applies declarative data-ml-var, data-ml-style, data-ml-attr, data-ml-text, data-ml-show rules. */
  function applyDeclarativeBindings(rootEl, entity) {
    const p = entity.params || {};
    const accent = p.accentColor || "#D15E0C";

    // Universal direct box/text/transform properties on the component root itself
    if (typeof p.x === "number") rootEl.style.left = `${p.x}px`;
    if (typeof p.y === "number") rootEl.style.top = `${p.y}px`;
    if (typeof p.width === "number") rootEl.style.width = `${p.width}px`;
    if (typeof p.radius === "number") rootEl.style.borderRadius = `${p.radius}px`;
    if (typeof p.gap === "number") rootEl.style.gap = `${p.gap}px`;
    if (typeof p.strokeColor === "string") rootEl.style.setProperty("--sub-stroke", p.strokeColor);

    // Non-destructive drag/scale/opacity overrides (works even on external GSAP/flexbox HTML!)
    if (typeof p.dx === "number" || typeof p.dy === "number") {
      rootEl.style.translate = `${Number(p.dx) || 0}px ${Number(p.dy) || 0}px`;
    }
    if (!state.managed) {
      if (typeof p.scale === "number") {
        rootEl.style.scale = Math.abs(p.scale - 1) > 0.001 ? String(p.scale) : "";
      }
      if (typeof p.opacity === "number" && p.opacity < 0.995) {
        rootEl.style.opacity = String(p.opacity);
      }
      if (typeof p.fontSize === "number" && !rootEl.querySelector("[data-ml-style]")) {
        rootEl.style.fontSize = `${p.fontSize}px`;
      }
      if (typeof p.inkColor === "string" && !rootEl.querySelector("[data-ml-style]")) {
        rootEl.style.color = p.inkColor;
      }
      if (typeof p.text === "string" && !rootEl.hasAttribute("data-ml-text") && !rootEl.querySelector("[data-ml-text]")) {
        if (rootEl.children.length === 0) {
          rootEl.innerHTML = renderMarkedText(p.text, accent);
        }
      }
    }

    const targets = [rootEl, ...Array.from(rootEl.querySelectorAll("[data-ml-var],[data-ml-style],[data-ml-attr],[data-ml-text],[data-ml-show],[data-ml-blur]"))];

    for (let i = 0; i < targets.length; i += 1) {
      const node = targets[i];

      // 1. CSS Variables: data-ml-var="--bg-base:bgBase; --glow-color:glowColor"
      const varSpec = node.getAttribute("data-ml-var");
      if (varSpec) {
        const pairs = varSpec.split(";");
        for (let j = 0; j < pairs.length; j += 1) {
          const item = pairs[j].trim();
          if (!item) continue;
          const colon = item.indexOf(":");
          if (colon < 0) continue;
          const varName = item.slice(0, colon).trim();
          const expr = item.slice(colon + 1).trim();
          const v = evalStyleExpr(expr, p);
          if (v !== null) {
            document.documentElement.style.setProperty(varName, v);
            node.style.setProperty(varName, v);
          }
        }
      }

      // 2. Conditional visibility: data-ml-show="mode=image" or "mode!=image"
      const showSpec = node.getAttribute("data-ml-show");
      if (showSpec) {
        if (showSpec.includes("!=")) {
          const [k, expected] = showSpec.split("!=");
          const actual = String(p[k.trim()] ?? "");
          node.style.display = actual !== expected.trim() ? "block" : "none";
        } else if (showSpec.includes("=")) {
          const [k, expected] = showSpec.split("=");
          const actual = String(p[k.trim()] ?? "");
          const truthy = actual === expected.trim() && (expected.trim() !== "image" || Boolean(p.imageSrc));
          node.style.display = truthy ? "block" : "none";
        }
      }

      // 3. Optional blur shorthand: data-ml-blur="imageBlur"
      const blurKey = node.getAttribute("data-ml-blur");
      if (blurKey && p[blurKey] !== undefined) {
        const px = Number(p[blurKey]) || 0;
        node.style.filter = px > 0 ? `blur(${px}px)` : "none";
      }

      // 4. Inline Styles: data-ml-style="fontSize:fontSize|px; color:inkColor"
      const styleSpec = node.getAttribute("data-ml-style");
      if (styleSpec) {
        const pairs = styleSpec.split(";");
        for (let j = 0; j < pairs.length; j += 1) {
          const item = pairs[j].trim();
          if (!item) continue;
          const colon = item.indexOf(":");
          if (colon < 0) continue;
          const prop = item.slice(0, colon).trim();
          const expr = item.slice(colon + 1).trim();
          const v = evalStyleExpr(expr, p);
          if (v !== null) {
            node.style[prop] = v;
          }
        }
      }

      // 5. Attributes: data-ml-attr="src:src"
      const attrSpec = node.getAttribute("data-ml-attr");
      if (attrSpec) {
        const pairs = attrSpec.split(";");
        for (let j = 0; j < pairs.length; j += 1) {
          const item = pairs[j].trim();
          if (!item) continue;
          const colon = item.indexOf(":");
          if (colon < 0) continue;
          const attr = item.slice(0, colon).trim();
          const key = item.slice(colon + 1).trim();
          const val = p[key];
          if (val !== undefined && val !== null && String(val) !== "" && node.getAttribute(attr) !== String(val)) {
            node.setAttribute(attr, String(val));
          }
        }
      }

      // 6. Marked Text: data-ml-text="line1"
      const textKey = node.getAttribute("data-ml-text");
      if (textKey && p[textKey] !== undefined) {
        node.innerHTML = renderMarkedText(p[textKey], accent);
      }
    }

    // Sync any <video> timing attributes inside this component for HyperFrames render
    const vids = rootEl.querySelectorAll("video");
    const vidMediaStart = Math.max(0, Number(p.mediaStart ?? 0));
    for (let i = 0; i < vids.length; i += 1) {
      if (typeof entity.start === "number") vids[i].setAttribute("data-start", String(entity.start));
      if (typeof entity.duration === "number") vids[i].setAttribute("data-duration", String(entity.duration));
      if (vidMediaStart > 0.001) vids[i].setAttribute("data-media-start", String(Number(vidMediaStart.toFixed(2))));
      else vids[i].removeAttribute("data-media-start");
    }
  }

  function refreshTypingNodes() {
    state.typingNodes = [];
    const nodes = document.querySelectorAll("[data-ml-typing]");
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      const host = el.closest("[data-ml-id]");
      if (!host) continue;
      const id = host.getAttribute("data-ml-id");
      const comp = getEntity(id);
      if (!comp) continue;
      const key = el.getAttribute("data-ml-typing") || "question";
      const chars = Array.from(String(comp.params?.[key] ?? ""));
      state.typingNodes.push({
        id,
        textEl: el,
        caretEl: host.querySelector("[data-ml-caret]"),
        submitEl: host.querySelector("[data-ml-submit]"),
        chars,
      });
    }
  }

  function syncTypingAt(timeSec) {
    for (let i = 0; i < state.typingNodes.length; i += 1) {
      const item = state.typingNodes[i];
      const comp = getEntity(item.id);
      if (!comp) continue;
      const localT = timeSec - (Number(comp.start) || 0);
      const speed = Math.max(1, Number(comp.params?.typingSpeed) || 6.2);
      const count = Math.min(item.chars.length, Math.max(0, Math.floor((localT - 0.35) * speed)));
      item.textEl.textContent = item.chars.slice(0, count).join("");

      const finishT = 0.35 + item.chars.length / speed;
      if (item.caretEl) {
        const blinking = localT >= 0.15 && localT < finishT + 0.55 && Math.floor(localT * 3.6) % 2 === 0;
        item.caretEl.style.opacity = blinking ? "1" : "0";
      }
      if (item.submitEl) {
        const pressT = localT - (finishT + 0.65);
        const pressing = pressT >= 0 && pressT <= 0.24;
        item.submitEl.style.transform = pressing ? "scale(0.95)" : "scale(1)";
        item.submitEl.style.filter = pressing ? "brightness(0.88)" : "brightness(1)";
      }
    }
  }

  function applyDomParams(params) {
    state.params = params;
    const compRoot = document.querySelector("[data-composition-id]");
    if (compRoot && params.project && state.managed) {
      compRoot.setAttribute("data-duration", String(params.project.duration));
      compRoot.setAttribute("data-fps", String(params.project.fps));
    }

    if (params.background) {
      const bgEl = findByMlId(params.background.id);
      if (bgEl) applyDeclarativeBindings(bgEl, params.background);
    }

    const comps = params.components || [];
    for (let i = 0; i < comps.length; i += 1) {
      const el = findByMlId(comps[i].id);
      if (el) applyDeclarativeBindings(el, comps[i]);
    }

    refreshTypingNodes();

    if (Array.isArray(params.audio)) {
      const audioEls = Array.from(document.querySelectorAll("audio[data-ml-audio]"));
      for (let i = 0; i < params.audio.length; i += 1) {
        const a = params.audio[i];
        const el = audioEls.find((node) => node.getAttribute("data-ml-audio") === a.id);
        if (el) {
          el.setAttribute("data-start", String(a.start));
          el.setAttribute("data-duration", String(a.duration));
          el.setAttribute("data-volume", String(a.params?.muted ? 0 : a.params?.volume ?? 1));
          const spd = Number(a.params?.speed ?? 1);
          if (Math.abs(spd - 1) > 0.001) {
            el.setAttribute("data-playback-rate", String(spd));
          } else {
            el.removeAttribute("data-playback-rate");
          }
          const aMediaStart = Math.max(0, Number(a.params?.mediaStart ?? 0));
          if (aMediaStart > 0.001) {
            el.setAttribute("data-media-start", String(Number(aMediaStart.toFixed(2))));
          } else {
            el.removeAttribute("data-media-start");
          }
        }
      }
    }
  }

  function animateTargets(tl, targets, comp, baseScale) {
    const list = Array.isArray(targets) ? targets.filter(Boolean) : [targets].filter(Boolean);
    if (list.length === 0 || !comp) return;
    const start = Number(comp.start) || 0;
    const dur = Math.max(0.1, Number(comp.duration) || 1);
    const end = start + dur;
    const enter = comp.params?.enter || "fade";
    const exit = comp.params?.exit || "none";
    const enterDur = Math.min(dur * 0.6, Math.max(0.05, Number(comp.params?.enterDur) || 0.38));
    const exitDur = Math.min(dur * 0.4, Math.max(0.05, Number(comp.params?.exitDur) || 0.2));
    const stagger = Number(comp.params?.lineStagger) || 0;
    const ez = comp.params?.ease || "power3.out";
    const s = typeof baseScale === "number" ? baseScale : 1;

    list.forEach((el, idx) => {
      const itemStart = start + idx * stagger;
      if (itemStart > 0) {
        tl.set(el, { autoAlpha: 0, y: 0, scale: s }, 0);
      }
      if (enter === "none") {
        tl.fromTo(el, { autoAlpha: 1, y: 0, scale: s }, { autoAlpha: 1, y: 0, scale: s, duration: 0.01 }, itemStart);
      } else if (enter === "fade") {
        tl.fromTo(el, { autoAlpha: 0, y: 0, scale: s }, { autoAlpha: 1, y: 0, scale: s, duration: enterDur, ease: "power2.out" }, itemStart);
      } else if (enter === "scale-in") {
        tl.fromTo(el, { autoAlpha: 0, y: 0, scale: s * 0.94 }, { autoAlpha: 1, y: 0, scale: s, duration: enterDur, ease: ez }, itemStart);
      } else {
        tl.fromTo(el, { autoAlpha: 0, y: 24, scale: s }, { autoAlpha: 1, y: 0, scale: s, duration: enterDur, ease: ez }, itemStart);
      }

      const exitAt = Math.max(itemStart + enterDur, end - exitDur);
      if (exit === "fade") {
        tl.fromTo(el, { autoAlpha: 1, y: 0 }, { autoAlpha: 0, y: 0, duration: exitDur, ease: "power2.in" }, exitAt);
      } else if (exit === "slide-down") {
        tl.fromTo(el, { autoAlpha: 1, y: 0 }, { autoAlpha: 0, y: 18, duration: exitDur, ease: "power2.in" }, exitAt);
      } else if (end < state.params.project.duration - 0.01) {
        tl.set(el, { autoAlpha: 0 }, end);
      }
    });
  }

  function buildManagedTimeline() {
    if (!window.gsap || !state.params) return null;
    if (state.timeline) {
      state.timeline.kill();
    }

    const totalDur = state.params.project.duration;
    const tl = window.gsap.timeline({
      paused: true,
      onUpdate: () => {
        const cur = tl.time();
        state.currentTime = cur;
        syncTypingAt(cur);
      },
    });

    tl.to({}, { duration: totalDur }, 0);
    const orb = document.querySelector(".ml-glow-orb");
    if (orb) {
      tl.fromTo(orb, { x: -34, y: -22 }, { x: 52, y: 26, duration: totalDur, ease: "none" }, 0);
    }

    // Generic scene cross-visibility
    const scenes = state.params.scenes || [];
    scenes.forEach((scene, idx) => {
      const sceneEl = document.getElementById(scene.id);
      if (!sceneEl) return;
      const sStart = scene.start;
      const sEnd = scene.start + scene.duration;
      const fade = 0.2;
      if (idx > 0) {
        tl.set(sceneEl, { autoAlpha: 0 }, 0);
        tl.fromTo(sceneEl, { autoAlpha: 0 }, { autoAlpha: 1, duration: fade, ease: "power2.out" }, sStart);
      } else {
        tl.set(sceneEl, { autoAlpha: 1 }, 0);
      }
      if (idx < scenes.length - 1) {
        tl.fromTo(
          sceneEl,
          { autoAlpha: 1 },
          { autoAlpha: 0, duration: fade, ease: "power2.inOut" },
          Math.max(sStart, sEnd - fade)
        );
      }
    });

    // Generic component animations: animate [data-ml-stagger] children if present, otherwise root element
    const comps = state.params.components || [];
    for (let i = 0; i < comps.length; i += 1) {
      const comp = comps[i];
      const el = findByMlId(comp.id);
      if (!el) continue;
      const staggerChildren = Array.from(el.querySelectorAll("[data-ml-stagger]"));
      const baseScale = typeof comp.params?.scale === "number" ? comp.params.scale : 1;
      animateTargets(tl, staggerChildren.length > 0 ? staggerChildren : el, comp, baseScale);
    }

    // Custom Agent GSAP extensions coexist with declarative slider rebuilds
    const extList = [];
    if (typeof window.mlExtend === "function") extList.push(window.mlExtend);
    if (Array.isArray(window.mlExtensions)) {
      for (let i = 0; i < window.mlExtensions.length; i += 1) {
        if (typeof window.mlExtensions[i] === "function") extList.push(window.mlExtensions[i]);
      }
    }
    const helpers = { findByMlId, getEntity };
    for (let i = 0; i < extList.length; i += 1) {
      try {
        extList[i](tl, state.params, helpers);
      } catch (err) {
        console.error("[motion-lab-runtime] mlExtend error:", err);
      }
    }

    state.timeline = tl;
    window.__timelines = window.__timelines || {};
    window.__timelines[state.params.project.compositionId || "main"] = tl;

    tl.time(state.currentTime, false);
    syncTypingAt(state.currentTime);
    return tl;
  }

  window.mlRegisterExtension = function (fn) {
    if (typeof fn !== "function") return;
    window.mlExtensions = window.mlExtensions || [];
    if (!window.mlExtensions.includes(fn)) {
      window.mlExtensions.push(fn);
      if (state.managed && state.params) {
        buildManagedTimeline();
      }
    }
  };

  /** Zero-Config Auto-Discovery for arbitrary pasted HTML/GSAP files. */
  function discoverArbitraryComposition() {
    const compRoot =
      document.querySelector("[data-composition-id]") ||
      document.querySelector("main") ||
      document.body;

    let existingTl =
      (window.__timelines && (window.__timelines.main || Object.values(window.__timelines)[0])) ||
      null;
    if (
      !existingTl &&
      window.gsap &&
      window.gsap.globalTimeline &&
      window.gsap.globalTimeline.getChildren(false, true, true).length > 0 &&
      window.gsap.globalTimeline.duration() > 0.05
    ) {
      existingTl = window.gsap.globalTimeline;
    }
    if (existingTl && typeof existingTl.pause === "function") {
      existingTl.pause();
      state.timeline = existingTl;
      state.externalTimeline = true;
      // Sample resting styles at timeline end so gsap.from({ opacity: 0 }) doesn't pollute initial defaults
      const restT = existingTl.duration();
      if (restT > 0) existingTl.time(restT, false);
    }

    const attrDur = Number(compRoot.getAttribute?.("data-duration"));
    const tlDur = existingTl && typeof existingTl.duration === "function" ? existingTl.duration() : 0;
    const duration = Number(
      (attrDur > 0 ? attrDur : tlDur > 0.2 ? tlDur : 6).toFixed(2)
    );
    const fps = Number(compRoot.getAttribute?.("data-fps")) || 30;
    const title = (document.title || "导入动效工程").trim();

    // Find explicit [data-ml-id] nodes first; if none, auto-tag visible content elements
    let nodes = Array.from(compRoot.querySelectorAll("[data-ml-id]")).filter(
      (el) => el.getAttribute("data-ml-id") !== "global-bg"
    );
    const annotations = [];

    if (nodes.length === 0) {
      const candidates = Array.from(
        compRoot.querySelectorAll("h1,h2,h3,h4,p,img,video,svg,button,[data-start],section > div,main > div")
      );
      const picked = [];
      for (let i = 0; i < candidates.length; i += 1) {
        const el = candidates[i];
        if (el === compRoot || el.tagName === "SCRIPT" || el.tagName === "STYLE") continue;
        // Skip wrapper containers that wrap already-picked children or other headings/media
        const hasInnerMediaOrHeading =
          el.tagName === "DIV" &&
          Boolean(el.querySelector("h1,h2,h3,h4,p,img,video,svg,button"));
        if (hasInnerMediaOrHeading) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 12 || rect.height < 12) continue;
        if (picked.some((prev) => prev.contains(el) || el.contains(prev))) continue;
        picked.push(el);
        if (picked.length >= 64) break;
      }
      picked.forEach((el, idx) => {
        const id = el.id || `layer-${idx + 1}`;
        const tag = el.tagName.toLowerCase();
        const nthOfTag = Array.from(document.body.querySelectorAll(tag)).indexOf(el);
        el.setAttribute("data-ml-id", id);
        if (nthOfTag >= 0) {
          annotations.push({ id, tag, nthOfTag });
        }
      });
      nodes = picked;
    }

    // Build scenes from .ml-scene / [data-scene] or default single scene
    const sceneEls = Array.from(compRoot.querySelectorAll(".ml-scene,[data-scene]"));
    const scenes =
      sceneEls.length > 0
        ? sceneEls.map((el, idx) => {
            const id = el.id || `scene-${idx + 1}`;
            if (!el.id) el.id = id;
            const sStart = Number(el.getAttribute("data-start")) || 0;
            const sDur = Number(el.getAttribute("data-duration")) || duration;
            return {
              id,
              label: el.getAttribute("data-ml-label") || el.getAttribute("data-scene") || `分镜 ${idx + 1}`,
              start: sStart,
              duration: sDur,
            };
          })
        : [{ id: "scene-main", label: "主画面", start: 0, duration }];

    const components = nodes.map((el, idx) => {
      const id = el.getAttribute("data-ml-id") || `layer-${idx + 1}`;
      const tag = el.tagName.toLowerCase();
      const cs = window.getComputedStyle(el);
      const textContent = (el.textContent || "").trim().replace(/\s+/g, " ");
      const isTextLeaf = el.children.length === 0 && textContent.length > 0;
      const isImg = tag === "img";
      const isVid = tag === "video";
      const kind = isVid ? "video" : isImg ? "image" : isTextLeaf ? "text" : "interactive";

      const label =
        el.getAttribute("data-ml-label") ||
        (isTextLeaf ? textContent.slice(0, 14) : isImg ? el.getAttribute("alt") || `图片 ${idx + 1}` : isVid ? `视频 ${idx + 1}` : `图层 ${idx + 1}`);

      const parentScene = el.closest(".ml-scene,[data-scene]");
      const sceneId = parentScene?.id || scenes[0].id;
      const start = Number(el.getAttribute("data-start")) || 0;
      const compDur = Number(el.getAttribute("data-duration")) || Math.max(0.2, duration - start);

      const params = {
        dx: 0,
        dy: 0,
        scale: 1,
        opacity: 1,
      };
      const schema = [
        { key: "dx", label: "水平偏移 X", type: "number", group: "版式", half: true },
        { key: "dy", label: "垂直偏移 Y", type: "number", group: "版式", half: true },
        { key: "scale", label: "缩放", type: "range", group: "版式", min: 0.4, max: 2, step: 0.02 },
        { key: "opacity", label: "透明度", type: "range", group: "版式", min: 0, max: 1, step: 0.02 },
      ];

      if (isTextLeaf) {
        params.text = textContent;
        params.fontSize = Math.round(parseFloat(cs.fontSize) || 36);
        params.inkColor = rgbToHex(cs.color);
        schema.unshift(
          { key: "text", label: "文案（支持【高亮】）", type: "text", group: "文案" },
          { key: "fontSize", label: "字号 (px)", type: "range", group: "排版", min: 14, max: 180, step: 1 },
          { key: "inkColor", label: "文字颜色", type: "color", group: "配色" }
        );
      } else if (isVid) {
        params.src = el.getAttribute("src") || el.querySelector("source")?.getAttribute("src") || "";
        params.mediaStart = Number(el.getAttribute("data-media-start")) || 0;
      } else if (isImg) {
        params.src = el.getAttribute("src") || "";
        schema.unshift({ key: "src", label: "替换图片", type: "upload", group: "素材" });
      }

      el.style.cursor = "move";
      return {
        id,
        sceneId,
        label,
        kind,
        file: "project/index.html",
        line: 1,
        start,
        duration: compDur,
        timingLocked: true,
        params,
        schema,
      };
    });

    const audioEls = Array.from(document.querySelectorAll("audio"));
    const audio = audioEls.map((el, idx) => {
      const id = el.getAttribute("data-ml-audio") || el.id || `audio-${idx + 1}`;
      el.setAttribute("data-ml-audio", id);
      const dur = Number(el.getAttribute("data-duration")) || duration;
      return {
        id,
        sceneId: scenes[0].id,
        label: el.getAttribute("data-ml-label") || `音轨 ${idx + 1}`,
        kind: "audio",
        start: Number(el.getAttribute("data-start")) || 0,
        duration: dur,
        baseDuration: dur,
        params: {
          src: el.getAttribute("src") || "",
          speed: 1,
          volume: Number(el.getAttribute("data-volume") || 1),
        },
        schema: [
          { key: "speed", label: "倍速", type: "range", group: "音频", min: 0.7, max: 1.5, step: 0.05 },
          { key: "volume", label: "音量", type: "range", group: "音频", min: 0, max: 1, step: 0.05 },
        ],
      };
    });

    return {
      params: {
        version: 1,
        project: {
          name: title,
          compositionId: compRoot.getAttribute?.("data-composition-id") || "main",
          width: Number(compRoot.getAttribute?.("data-width")) || 1920,
          height: Number(compRoot.getAttribute?.("data-height")) || 1080,
          fps,
          duration,
          mediaPlayback: false,
        },
        background: null,
        scenes,
        components,
        audio,
      },
      annotations,
    };
  }

  function getStageSize() {
    const compRoot = document.querySelector("[data-composition-id]");
    const pw = Number(state.params?.project?.width);
    const ph = Number(state.params?.project?.height);
    const aw = Number(compRoot?.getAttribute?.("data-width"));
    const ah = Number(compRoot?.getAttribute?.("data-height"));
    return {
      width: Number.isFinite(pw) && pw > 0 ? pw : Number.isFinite(aw) && aw > 0 ? aw : 1920,
      height: Number.isFinite(ph) && ph > 0 ? ph : Number.isFinite(ah) && ah > 0 ? ah : 1080,
    };
  }

  function getSelectionBox(id) {
    if (!id || id === "global-bg") return null;
    const el = findByMlId(id);
    const stage =
      document.querySelector("[data-composition-id]") ||
      document.querySelector("main") ||
      document.body;
    if (!el || !stage) return null;
    const style = window.getComputedStyle(el);
    const parentScene = el.closest(".ml-scene");
    if (parentScene && parseFloat(window.getComputedStyle(parentScene).opacity) < 0.05) {
      return null;
    }
    if (parseFloat(style.opacity) < 0.05) return null;
    const r = el.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    if (s.width <= 0 || s.height <= 0) return null;
    const sz = getStageSize();
    return {
      id,
      x: ((r.left - s.left) / s.width) * sz.width,
      y: ((r.top - s.top) / s.height) * sz.height,
      width: (r.width / s.width) * sz.width,
      height: (r.height / s.height) * sz.height,
    };
  }

  function notifyRect() {
    if (window.parent === window) return;
    window.parent.postMessage(
      { type: "ml:rect", rect: getSelectionBox(state.selectedId), time: state.currentTime },
      "*"
    );
  }

  let drag = null;

  document.addEventListener("pointerdown", (ev) => {
    if (window.parent === window || ev.button !== 0) return;
    const target = ev.target?.closest?.("[data-ml-id]");
    const id = target ? target.getAttribute("data-ml-id") : "global-bg";
    state.selectedId = id;
    window.parent.postMessage({ type: "ml:clicked", id, rect: getSelectionBox(id) }, "*");

    if (!id || id === "global-bg") return;
    const comp = getEntity(id);
    if (!comp || !comp.params) return;

    const useOffset = typeof comp.params.dx === "number" || typeof comp.params.dy === "number";
    const hasX = useOffset ? typeof comp.params.dx === "number" : typeof comp.params.x === "number";
    const hasY = useOffset ? typeof comp.params.dy === "number" : typeof comp.params.y === "number";
    if (!hasX && !hasY) return;

    const box = getSelectionBox(id);
    const sz = getStageSize();
    drag = {
      id,
      useOffset,
      hasX,
      hasY,
      startClientX: ev.clientX,
      startClientY: ev.clientY,
      origX: Number(useOffset ? comp.params.dx || 0 : comp.params.x || 0),
      origY: Number(useOffset ? comp.params.dy || 0 : comp.params.y || 0),
      origCenterX: box ? box.x + box.width / 2 : sz.width / 2,
      origCenterY: box ? box.y + box.height / 2 : sz.height / 2,
      moved: false,
      lastX: Number(useOffset ? comp.params.dx || 0 : comp.params.x || 0),
      lastY: Number(useOffset ? comp.params.dy || 0 : comp.params.y || 0),
    };
    target.setPointerCapture?.(ev.pointerId);
  });

  document.addEventListener("pointermove", (ev) => {
    if (!drag || ev.buttons !== 1) return;
    const stage =
      document.querySelector("[data-composition-id]") ||
      document.querySelector("main") ||
      document.body;
    const s = stage.getBoundingClientRect();
    if (s.width <= 0 || s.height <= 0) return;

    const sz = getStageSize();
    const centerX = sz.width / 2;
    const centerY = sz.height / 2;
    const dx = ((ev.clientX - drag.startClientX) / s.width) * sz.width;
    const dy = ((ev.clientY - drag.startClientY) / s.height) * sz.height;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;

    const el = findByMlId(drag.id);
    let nextX = drag.hasX ? Math.round(drag.origX + dx) : drag.origX;
    let nextY = drag.hasY ? Math.round(drag.origY + dy) : drag.origY;
    let snapX = false;
    let snapY = false;

    const SNAP_THRESHOLD = Math.max(8, Math.round(Math.min(sz.width, sz.height) * 0.013));
    if (!ev.altKey) {
      if (drag.hasX) {
        const curCenterX = drag.origCenterX + (nextX - drag.origX);
        if (Math.abs(curCenterX - centerX) <= SNAP_THRESHOLD) {
          nextX = Math.round(drag.origX + (centerX - drag.origCenterX));
          snapX = true;
        }
      }
      if (drag.hasY) {
        const curCenterY = drag.origCenterY + (nextY - drag.origY);
        if (Math.abs(curCenterY - centerY) <= SNAP_THRESHOLD) {
          nextY = Math.round(drag.origY + (centerY - drag.origCenterY));
          snapY = true;
        }
      }
    }

    drag.lastX = nextX;
    drag.lastY = nextY;

    if (el) {
      if (drag.useOffset) {
        el.style.translate = `${nextX}px ${nextY}px`;
      } else {
        if (drag.hasX) el.style.left = `${nextX}px`;
        if (drag.hasY) el.style.top = `${nextY}px`;
      }
    }
    window.parent.postMessage(
      {
        type: "ml:drag-preview",
        id: drag.id,
        useOffset: drag.useOffset,
        x: drag.hasX ? nextX : undefined,
        y: drag.hasY ? nextY : undefined,
        snap: { x: snapX, y: snapY },
        rect: getSelectionBox(drag.id),
      },
      "*"
    );
  });

  document.addEventListener("pointerup", () => {
    if (!drag) return;
    const finished = drag;
    drag = null;
    if (finished.moved) {
      window.parent.postMessage(
        {
          type: "ml:drag-commit",
          id: finished.id,
          useOffset: finished.useOffset,
          x: finished.hasX ? finished.lastX : undefined,
          y: finished.hasY ? finished.lastY : undefined,
          snap: { x: false, y: false },
          rect: getSelectionBox(finished.id),
        },
        "*"
      );
    }
  });

  document.addEventListener("keydown", (ev) => {
    if (window.parent === window) return;
    const key = ev.key.toLowerCase();
    if ((ev.ctrlKey || ev.metaKey) && key === "z") {
      ev.preventDefault();
      window.parent.postMessage({ type: "ml:hotkey", action: ev.shiftKey ? "redo" : "undo" }, "*");
    } else if ((ev.ctrlKey || ev.metaKey) && key === "y") {
      ev.preventDefault();
      window.parent.postMessage({ type: "ml:hotkey", action: "redo" }, "*");
    } else if (ev.code === "Space") {
      ev.preventDefault();
      window.parent.postMessage({ type: "ml:hotkey", action: "toggle-play" }, "*");
    } else if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      window.parent.postMessage({ type: "ml:hotkey", action: "step-prev" }, "*");
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      window.parent.postMessage({ type: "ml:hotkey", action: "step-next" }, "*");
    }
  });

  window.addEventListener("message", (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "ml:apply-params" && msg.params) {
      applyDomParams(msg.params);
      if (state.managed) {
        buildManagedTimeline();
      }
      notifyRect();
    } else if (msg.type === "ml:seek" && typeof msg.time === "number") {
      state.currentTime = msg.time;
      if (state.timeline && typeof state.timeline.time === "function") {
        state.timeline.time(msg.time, false);
      }
      syncTypingAt(msg.time);
      notifyRect();
    } else if (msg.type === "ml:select") {
      state.selectedId = msg.id || null;
      notifyRect();
    } else if (msg.type === "ml:align-center" && msg.id && (msg.axis === "x" || msg.axis === "y")) {
      const comp = getEntity(msg.id);
      const el = findByMlId(msg.id);
      const box = getSelectionBox(msg.id);
      if (!comp || !comp.params || !el || !box) return;
      const useOffset = typeof comp.params.dx === "number" || typeof comp.params.dy === "number";
      const sz = getStageSize();
      if (msg.axis === "x") {
        const key = useOffset ? "dx" : "x";
        if (typeof comp.params[key] !== "number") return;
        const delta = Math.round(sz.width / 2 - (box.x + box.width / 2));
        const nextX = Math.round(Number(comp.params[key]) + delta);
        if (useOffset) el.style.translate = `${nextX}px ${Number(comp.params.dy || 0)}px`;
        else el.style.left = `${nextX}px`;
        window.parent.postMessage(
          { type: "ml:drag-commit", id: msg.id, useOffset, x: nextX, rect: getSelectionBox(msg.id) },
          "*"
        );
      } else {
        const key = useOffset ? "dy" : "y";
        if (typeof comp.params[key] !== "number") return;
        const delta = Math.round(sz.height / 2 - (box.y + box.height / 2));
        const nextY = Math.round(Number(comp.params[key]) + delta);
        if (useOffset) el.style.translate = `${Number(comp.params.dx || 0)}px ${nextY}px`;
        else el.style.top = `${nextY}px`;
        window.parent.postMessage(
          { type: "ml:drag-commit", id: msg.id, useOffset, y: nextY, rect: getSelectionBox(msg.id) },
          "*"
        );
      }
    }
  });

  function paramsMatchDom(params) {
    if (!params || !Array.isArray(params.components) || params.components.length === 0) {
      return false;
    }
    let hits = 0;
    for (let i = 0; i < params.components.length; i += 1) {
      if (findByMlId(params.components[i].id)) hits += 1;
    }
    return hits > 0;
  }

  function ensureFallbackTimeline() {
    const compEl = document.querySelector("[data-composition-id]");
    const compId =
      state.params?.project?.compositionId ||
      compEl?.getAttribute("data-composition-id") ||
      "main";
    const duration = Math.max(
      0.5,
      Number(state.params?.project?.duration || compEl?.getAttribute("data-duration")) || 6
    );
    window.__timelines = window.__timelines || {};
    if (window.__timelines[compId]) return window.__timelines[compId];
    if (state.timeline) {
      window.__timelines[compId] = state.timeline;
      return state.timeline;
    }
    if (window.gsap && typeof window.gsap.timeline === "function") {
      const tl = window.gsap.timeline({ paused: true });
      tl.to({}, { duration }, 0);
      tl.time(state.currentTime, false);
      state.timeline = tl;
      window.__timelines[compId] = tl;
      return tl;
    }
    return null;
  }

  async function boot() {
    try {
      state.managed = isManagedComposition();
      let params = window.__ML_PARAMS__;
      if (!params) {
        try {
          const res = await fetch("./params.json", { cache: "no-store" });
          if (res.ok) params = await res.json();
        } catch {
          params = null;
        }
      }

      if (!state.managed && !paramsMatchDom(params)) {
        // Zero-Config Mode: auto-discover elements from raw pasted HTML/GSAP!
        const result = discoverArbitraryComposition();
        applyDomParams(result.params);
        ensureFallbackTimeline();
        if (window.parent !== window && !state.discoveredSent) {
          state.discoveredSent = true;
          window.parent.postMessage(
            { type: "ml:discovered", params: result.params, annotations: result.annotations },
            "*"
          );
        }
      } else if (params) {
        // Attach existing external timeline if non-managed
        if (!state.managed) {
          let ext =
            (window.__timelines && (window.__timelines.main || Object.values(window.__timelines)[0])) ||
            null;
          if (
            !ext &&
            window.gsap &&
            window.gsap.globalTimeline &&
            window.gsap.globalTimeline.getChildren(false, true, true).length > 0 &&
            window.gsap.globalTimeline.duration() > 0.05
          ) {
            ext = window.gsap.globalTimeline;
          }
          if (ext && typeof ext.pause === "function") {
            ext.pause();
            state.timeline = ext;
            state.externalTimeline = true;
          }
        }
        applyDomParams(params);
        if (state.managed) {
          buildManagedTimeline();
        } else {
          ensureFallbackTimeline();
        }
      } else {
        ensureFallbackTimeline();
      }

      if (window.parent !== window) {
        window.parent.postMessage(
          { type: "ml:ready", duration: state.params?.project?.duration || 6 },
          "*"
        );
      }
    } catch (err) {
      console.error("[motion-lab-runtime] boot error:", err);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => queueMicrotask(boot));
  } else {
    queueMicrotask(boot);
  }
})();
