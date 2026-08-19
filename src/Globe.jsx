import React, { useEffect, useRef, useState } from "react";
import { COASTLINES, LAND_DOTS } from "./geo";

// ---------------------------------------------------------------------------
// ThreatGlobe — a glowing HUD-style globe drawn to canvas.
//
// No Three.js, no WebGL, no textures. Points are defined in real lat/lng,
// rotated about a tilted axis, and projected orthographically; anything with
// a negative Z sits on the far side of the sphere and is hidden or dimmed,
// which is what produces the sense of depth.
//
// Coastlines and the interior dot matrix come from Natural Earth 110m data
// (see geo.js) rather than hand-typed polygons — that is what makes the
// landmasses read as real continents instead of blobs.
// ---------------------------------------------------------------------------

// HUD palette. Deliberately independent of the site's gold/red tokens: this
// element is a display, and displays in this idiom are cyan.
const C = {
  // Bright-Earth palette for the light theme: land reads green, oceans are
  // bright blue (set on the sphere body below), so the globe looks like a real
  // lit planet rather than a dark HUD wireframe.
  coast: [ 34, 120,  60],   // deep green coastline
  dot:   [ 74, 168,  92],   // green land dots
  grid:  [120, 165, 205],   // soft blue graticule, low-contrast on the ocean
  arc:   [ 40, 110, 190],   // connection arcs in a deeper blue
  high:  [214,  40,  55],   // threat red (deepened for light ground)
  med:   [220, 140,  30],   // threat amber
  low:   [ 40, 130, 210],   // low markers in blue
};

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

// Watch nodes at true coordinates. `sev` drives colour and size.
const NODES = [
  { lat: 14.6,  lng: 120.9, sev: "high", label: "Manila" },
  { lat: 6.5,   lng: 3.4,   sev: "med",  label: "Lagos" },
  { lat: 45.8,  lng: 4.8,   sev: "low",  label: "Lyon" },
  { lat: -23.5, lng: -46.6, sev: "high", label: "Sao Paulo" },
  { lat: -6.2,  lng: 106.8, sev: "med",  label: "Jakarta" },
  { lat: 30.3,  lng: -97.7, sev: "low",  label: "Austin" },
  { lat: -1.3,  lng: 36.8,  sev: "high", label: "Nairobi" },
  { lat: 15.9,  lng: 74.5,  sev: "med",  label: "Belagavi" },
  { lat: 51.5,  lng: -0.1,  sev: "low",  label: "London" },
  { lat: 35.7,  lng: 139.7, sev: "med",  label: "Tokyo" },
  { lat: 40.7,  lng: -74.0, sev: "low",  label: "New York" },
  { lat: 25.2,  lng: 55.3,  sev: "med",  label: "Dubai" },
  { lat: 1.35,  lng: 103.8, sev: "low",  label: "Singapore" },
];

const HOME = { lat: 15.9, lng: 74.5 };
const ARCS = [
  { to: { lat: 14.6,  lng: 120.9 } },
  { to: { lat: -23.5, lng: -46.6 } },
  { to: { lat: -1.3,  lng: 36.8  } },
  { to: { lat: 51.5,  lng: -0.1  } },
  { to: { lat: 40.7,  lng: -74.0 } },
  { to: { lat: 35.7,  lng: 139.7 } },
];

const SEV = { high: C.high, med: C.med, low: C.low };

const DEFAULT_TILT = -0.38;
// Pitch is clamped short of the poles. An orthographic projection has no
// notion of "upside down", so without this the globe can be dragged inside out.
const TILT_LIMIT = 1.15;

function project(lat, lng, spin, tilt = DEFAULT_TILT) {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180) + spin;
  // Negated so longitude increases eastward on the visible face; without this
  // the continents render mirror-flipped (east/west swapped).
  const x = -Math.sin(phi) * Math.cos(theta);
  const y = Math.cos(phi);
  const z = Math.sin(phi) * Math.sin(theta);
  return {
    x,
    y: y * Math.cos(tilt) - z * Math.sin(tilt),
    z: y * Math.sin(tilt) + z * Math.cos(tilt),
  };
}

// Great-circle interpolation, lifted off the surface so the arc bows outward.
function arcPoints(a, b, spin, tilt, steps = 54) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lat = a.lat + (b.lat - a.lat) * t;
    let d = b.lng - a.lng;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    const p = project(lat, a.lng + d * t, spin, tilt);
    const lift = 1 + Math.sin(t * Math.PI) * 0.26;
    pts.push({ x: p.x * lift, y: p.y * lift, z: p.z * lift });
  }
  return pts;
}

// Maps a risk tier to the globe's severity key.
function riskToSev(risk) {
  if (risk === "HIGH") return "high";
  if (risk === "MEDIUM") return "med";
  return "low";
}

export default function ThreatGlobe({ interactive = true, events = null, onMarkerClick = null, focusTarget = null, selectedEvent = null }) {
  const canvasRef = useRef(null);
  // Live marker screen positions, refreshed each frame, for click hit-testing.
  const markerHits = useRef([]);
  // Current selection, kept in a ref so the draw loop (set up once) always sees
  // the latest value without needing to restart the animation.
  const selectedRef = useRef(null);
  useEffect(() => { selectedRef.current = selectedEvent; }, [selectedEvent]);
  const state = useRef({
    active: false, lastX: 0, lastY: 0,
    velocity: -0.0016, spin: 0, tilt: DEFAULT_TILT,
    hover: 0,        // eased 0 -> 1 while the pointer is over the globe
    hoverTarget: 0,
  });
  const [grabbing, setGrabbing] = useState(false);

  // When focusTarget (a lat/lng) is set from the list, rotate the globe so that
  // point faces the viewer. A point is front-facing when theta === PI/2, and
  // theta = (lng+180)*PI/180 + spin, so the target spin solves to the value
  // below; tilt is set to bring the latitude toward centre. The draw loop eases
  // spin/tilt toward these targets (see state.focus*).
  useEffect(() => {
    if (!focusTarget || !Number.isFinite(focusTarget.lat) || !Number.isFinite(focusTarget.lng)) return;
    const st = state.current;
    const targetSpin = Math.PI / 2 - (focusTarget.lng + 180) * (Math.PI / 180);
    // clamp latitude tilt so we don't roll past the poles
    const targetTilt = Math.max(-0.9, Math.min(0.9, focusTarget.lat * (Math.PI / 180)));
    // choose the nearest equivalent spin angle (avoid spinning the long way)
    let cur = st.spin % (Math.PI * 2);
    let tgt = targetSpin % (Math.PI * 2);
    let delta = tgt - cur;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    st.focusSpin = st.spin + delta;
    st.focusTilt = targetTilt;
    st.focusing = true;
    st.velocity = 0; // stop idle drift while flying
  }, [focusTarget]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Map live events (if provided) to the marker shape once per prop change.
    // Only events with real coordinates become markers; the rest are ignored
    // here (the list beside the globe still shows them).
    const liveNodes = Array.isArray(events)
      ? events
          .filter((e) => e && e.location && Number.isFinite(Number(e.location.lat)) && Number.isFinite(Number(e.location.lng)))
          .map((e) => ({
            lat: Number(e.location.lat),
            lng: Number(e.location.lng),
            sev: riskToSev(e.risk),
            label: e.location.name || "",
            event: e,
          }))
      : null;

    let raf, W = 0, H = 0, R0 = 0, cx = 0, cy = 0;
    // Reused scratch buffer for projected coastline points (x, y, z per point),
    // so the hot loop allocates nothing per frame.
    let proj = new Float32Array(3 * 512);

    function resize() {
      const rect = canvas.getBoundingClientRect();
      W = rect.width; H = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // headroom so the hover swell and glow never clip at the edge
      R0 = Math.min(W, H) * 0.375;
      cx = W / 2; cy = H / 2;
    }

    function draw(time) {
      const st = state.current;
      // While focusing (a list item was clicked), ease spin/tilt toward the
      // target so the chosen location rotates to the front. Dragging cancels it.
      if (st.focusing && !st.active) {
        st.spin += (st.focusSpin - st.spin) * 0.09;
        st.tilt += (st.focusTilt - st.tilt) * 0.09;
        if (Math.abs(st.focusSpin - st.spin) < 0.002 && Math.abs(st.focusTilt - st.tilt) < 0.002) {
          st.focusing = false;         // arrived — resume gentle idle drift
          st.velocity = -0.0016;
        }
      } else if (!st.active && !reduced) {
        st.spin += st.velocity;
      }

      // Ease the hover factor rather than snapping. This is the whole feel of
      // the interaction: a ~6% swell plus a lift in glow, settling over ~250ms.
      st.hover += (st.hoverTarget - st.hover) * 0.12;
      const h = st.hover;
      const R = R0 * (1 + h * 0.06);
      const glow = 1 + h * 0.85;

      const toScreen = (p) => ({ x: cx + p.x * R, y: cy - p.y * R, z: p.z });
      const t = time * 0.001;

      ctx.clearRect(0, 0, W, H);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      // --- atmosphere ------------------------------------------------------
      const halo = ctx.createRadialGradient(cx, cy, R * 0.82, cx, cy, R * 1.5);
      halo.addColorStop(0, `rgba(90,170,235,${0.28 * glow})`);
      halo.addColorStop(0.45, `rgba(120,185,240,${0.12 * glow})`);
      halo.addColorStop(1, "rgba(150,200,245,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.5, 0, Math.PI * 2);
      ctx.fill();

      // --- sphere body -----------------------------------------------------
      const body = ctx.createRadialGradient(
        cx - R * 0.3, cy - R * 0.35, R * 0.05, cx, cy, R
      );
      // Bright ocean: lit blue at the sunlit edge, deepening slightly toward
      // the limb so the sphere still reads as a 3D ball, not a flat disc.
      body.addColorStop(0, "#5AA9E6");
      body.addColorStop(0.55, "#3E8FD0");
      body.addColorStop(1, "#2C6FA8");
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = body;
      ctx.fill();

      // Everything below is clipped to the sphere so glow never bleeds past it.
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();

      // --- graticule -------------------------------------------------------
      ctx.lineWidth = 0.55;
      ctx.strokeStyle = rgba(C.grid, 0.16 + h * 0.06);
      for (let lat = -60; lat <= 60; lat += 30) {
        ctx.beginPath();
        let started = false;
        for (let lng = -180; lng <= 180; lng += 4) {
          const p = project(lat, lng, st.spin, st.tilt);
          if (p.z < 0) { started = false; continue; }
          const s = toScreen(p);
          if (started) ctx.lineTo(s.x, s.y);
          else { ctx.moveTo(s.x, s.y); started = true; }
        }
        ctx.stroke();
      }
      for (let lng = -180; lng < 180; lng += 30) {
        ctx.beginPath();
        let started = false;
        for (let lat = -88; lat <= 88; lat += 4) {
          const p = project(lat, lng, st.spin, st.tilt);
          if (p.z < 0) { started = false; continue; }
          const s = toScreen(p);
          if (started) ctx.lineTo(s.x, s.y);
          else { ctx.moveTo(s.x, s.y); started = true; }
        }
        ctx.stroke();
      }

      // --- interior dot matrix ---------------------------------------------
      // Additive blending lets overlapping dots build into brighter regions,
      // which is what gives the landmasses their internal texture.
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < LAND_DOTS.length; i++) {
        const p = project(LAND_DOTS[i][0], LAND_DOTS[i][1], st.spin, st.tilt);
        if (p.z < 0.02) continue;
        const s = toScreen(p);
        // fade toward the limb so the sphere edge stays soft
        ctx.fillStyle = rgba(C.dot, (0.4 + p.z * 0.5) * glow);
        ctx.fillRect(s.x - 0.9, s.y - 0.9, 1.8, 1.8);
      }

      // --- coastlines ------------------------------------------------------
      // Two passes: a wide low-alpha pass for bloom, then a crisp thin pass.
      // The projection is computed once per point per frame and reused across
      // both passes — projecting twice would double the per-frame math for a
      // result that is identical.
      for (const ring of COASTLINES) {
        const n = ring.length;
        if (proj.length < n * 3) proj = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          const p = project(ring[i][0], ring[i][1], st.spin, st.tilt);
          proj[i * 3]     = cx + p.x * R;
          proj[i * 3 + 1] = cy - p.y * R;
          proj[i * 3 + 2] = p.z;
        }
        for (let pass = 0; pass < 2; pass++) {
          ctx.lineWidth = pass === 0 ? 2.6 : 0.85;
          const baseA = pass === 0 ? 0.10 * glow : 0.62 * glow;
          let started = false;
          for (let i = 0; i < n; i++) {
            const z = proj[i * 3 + 2];
            if (z < 0.015) {
              if (started) { ctx.stroke(); started = false; }
              continue;
            }
            if (!started) {
              ctx.beginPath();
              ctx.strokeStyle = rgba(C.coast, Math.min(1, baseA * (0.45 + z)));
              ctx.moveTo(proj[i * 3], proj[i * 3 + 1]);
              started = true;
            } else {
              ctx.lineTo(proj[i * 3], proj[i * 3 + 1]);
            }
          }
          if (started) ctx.stroke();
        }
      }

      // --- arcs ------------------------------------------------------------
      ARCS.forEach((arc, i) => {
        const pts = arcPoints(HOME, arc.to, st.spin, st.tilt);
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = rgba(C.arc, 0.30 * glow);
        let started = false;
        for (const p of pts) {
          if (p.z < 0) { if (started) { ctx.stroke(); started = false; } continue; }
          const s = toScreen(p);
          if (!started) { ctx.beginPath(); ctx.moveTo(s.x, s.y); started = true; }
          else ctx.lineTo(s.x, s.y);
        }
        if (started) ctx.stroke();

        // travelling pulse
        const head = (t * 0.4 + i * 0.17) % 1;
        const idx = Math.floor(head * (pts.length - 1));
        for (let k = 0; k < 11; k++) {
          const j = idx - k;
          if (j < 0) break;
          const p = pts[j];
          if (p.z < 0) continue;
          const s = toScreen(p);
          ctx.beginPath();
          ctx.arc(s.x, s.y, (2 - k * 0.14) * (1 + h * 0.2), 0, Math.PI * 2);
          ctx.fillStyle = `rgba(190,240,255,${(0.9 - k * 0.08) * glow})`;
          ctx.fill();
        }
      });

      // --- nodes -------------------------------------------------------------
      // Use live events when supplied (Live Dashboard), else the demo NODES
      // (hero). Events are mapped to the same {lat,lng,sev} shape. Marker
      // screen positions are recorded each frame for click hit-testing.
      const activeNodes = liveNodes || NODES;
      markerHits.current = [];
      for (const n of activeNodes) {
        const p = project(n.lat, n.lng, st.spin, st.tilt);
        const s = toScreen(p);
        const col = SEV[n.sev];
        if (p.z < 0) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, 1.1, 0, Math.PI * 2);
          ctx.fillStyle = rgba(col, 0.10);
          ctx.fill();
          continue;
        }
        // record for click detection (only front-facing markers)
        if (n.event) markerHits.current.push({ x: s.x, y: s.y, r: 12, event: n.event });
        const big = n.sev === "high";
        const phase = (t * 0.55 + n.lng / 360 + n.lat / 720) % 1;

        // Is THIS the currently-selected event? If so, draw a bold white
        // highlight ring around it so it's unmistakable among nearby markers.
        const sel = selectedRef.current;
        const isSelected = n.event && sel &&
          (n.event.url || n.event.id) === (sel.url || sel.id);

        // expanding ring
        ctx.beginPath();
        ctx.arc(s.x, s.y, (3 + phase * (big ? 20 : 13)) * (1 + h * 0.1), 0, Math.PI * 2);
        ctx.strokeStyle = rgba(col, (1 - phase) * (big ? 0.5 : 0.32) * glow);
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // soft halo
        const hr = (big ? 11 : 7) * (1 + h * 0.15) * (isSelected ? 1.6 : 1);
        const hg = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, hr);
        hg.addColorStop(0, rgba(col, (isSelected ? 0.85 : 0.55) * glow));
        hg.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.arc(s.x, s.y, hr, 0, Math.PI * 2);
        ctx.fill();

        if (isSelected) {
          // steady bright white outline ring — the "you clicked this" marker
          const rr = 9 + Math.sin(t * 4) * 1.6; // gentle throb
          ctx.beginPath();
          ctx.arc(s.x, s.y, rr, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255,255,255,${0.95 * Math.min(1, glow)})`;
          ctx.lineWidth = 2.2;
          ctx.stroke();
          // a second coloured ring just outside for contrast
          ctx.beginPath();
          ctx.arc(s.x, s.y, rr + 3.5, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(col, 0.9 * glow);
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }

        // white-hot core, as in the reference (larger when selected)
        ctx.beginPath();
        ctx.arc(s.x, s.y, (big ? 2.4 : 1.8) * (isSelected ? 1.8 : 1), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,255,255,${0.9 * Math.min(1, glow)})`;
        ctx.fill();
      }

      ctx.globalCompositeOperation = "source-over";
      ctx.restore();

      // --- limb shading + rim light -----------------------------------------
      const limb = ctx.createRadialGradient(cx, cy, R * 0.62, cx, cy, R);
      limb.addColorStop(0, "rgba(0,0,0,0)");
      limb.addColorStop(1, "rgba(20,60,100,0.28)");
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = limb;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(90,190,255,${0.30 + h * 0.35})`;
      ctx.lineWidth = 1 + h * 0.6;
      ctx.stroke();

      raf = requestAnimationFrame(draw);
    }

    // --- interaction --------------------------------------------------------
    const pt = (e) => (e.touches ? e.touches[0] : e);

    function onDown(e) {
      if (!interactive) return;
      const st = state.current;
      st.active = true;
      st.focusing = false;   // grabbing cancels any fly-to
      st.dragged = false;
      st.downX = pt(e).clientX;
      st.downY = pt(e).clientY;
      st.lastX = pt(e).clientX;
      st.lastY = pt(e).clientY;
      setGrabbing(true);
    }
    function onMove(e) {
      const st = state.current;
      if (!st.active) return;
      const x = pt(e).clientX, y = pt(e).clientY;
      // mark as a drag once the pointer moves more than a few px
      if (Math.hypot(x - st.downX, y - st.downY) > 4) st.dragged = true;
      const dx = x - st.lastX, dy = y - st.lastY;
      st.lastX = x; st.lastY = y;
      // Horizontal is negated so the surface tracks the cursor. Vertical is
      // not, because the screen Y axis already points down while the globe's
      // Y axis points up — the two cancel out.
      st.spin += dx * 0.005;
      st.tilt = Math.max(-TILT_LIMIT, Math.min(TILT_LIMIT, st.tilt + dy * 0.005));
      // Only horizontal carries momentum; pitch stays where you put it.
      if (dx) st.velocity = dx * 0.0004;
    }
    function onUp() {
      const st = state.current;
      if (!st.active) return;
      st.active = false;
      setGrabbing(false);
      st.velocity = Math.max(-0.006, Math.min(0.006, st.velocity)) || -0.0016;
    }
    function onEnter() { if (interactive) state.current.hoverTarget = 1; }
    function onLeave() { state.current.hoverTarget = 0; }

    // Click a marker → fire onMarkerClick. Distinguished from a drag by the
    // small movement between mousedown and mouseup (tracked in state).
    function onClickCanvas(e) {
      if (!onMarkerClick) return;
      const st = state.current;
      if (st.dragged) return; // it was a drag, not a click
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      // nearest marker within its radius
      let best = null, bestD = Infinity;
      for (const m of markerHits.current) {
        const d = Math.hypot(mx - m.x, my - m.y);
        if (d < m.r && d < bestD) { best = m; bestD = d; }
      }
      if (best) onMarkerClick(best.event);
    }

    resize();
    raf = requestAnimationFrame(draw);
    window.addEventListener("resize", resize);
    canvas.addEventListener("mousedown", onDown);
    canvas.addEventListener("mouseenter", onEnter);
    canvas.addEventListener("mouseleave", onLeave);
    canvas.addEventListener("click", onClickCanvas);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    canvas.addEventListener("touchstart", onDown, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onUp);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("mousedown", onDown);
      canvas.removeEventListener("mouseenter", onEnter);
      canvas.removeEventListener("mouseleave", onLeave);
      canvas.removeEventListener("click", onClickCanvas);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      canvas.removeEventListener("touchstart", onDown);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
    };
  }, [interactive, events, onMarkerClick]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        cursor: interactive ? (grabbing ? "grabbing" : "grab") : "default",
        touchAction: interactive ? "none" : "auto",
      }}
      aria-label="Rotating globe showing active threat monitoring locations"
      role="img"
    />
  );
}