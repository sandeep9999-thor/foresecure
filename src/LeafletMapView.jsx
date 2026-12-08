import React, { useEffect, useRef, useState } from "react";
import { MapPinned } from "lucide-react";
import { T } from "./theme";

/* ===========================================================================
   LeafletMapView — real interactive map with multiple coloured event pins.
   Free, no API key, no billing account, no card on file — ever.

   Uses Leaflet (loaded from a CDN at runtime, no npm dependency, no build
   step) on free OpenStreetMap / CARTO tiles. This is the honest trade-off
   against Google Maps: no satellite imagery or Street View, but pin
   placement is exactly as accurate (same real lat/lng, same zoom-to-street-
   level), fully interactive, and costs nothing under any circumstance.

   Same prop interface as the Google Maps version it replaces, so nothing
   else in the app needs to change:
     events        - array of alerts with .location.{lat,lng}, .risk, .tag
     onMarkerClick - fn(event) when a marker is clicked
     focusTarget   - {lat,lng} to pan/zoom to (from clicking a list item)
     selectedEvent - the currently-selected alert, highlighted on the map
   =========================================================================== */

const LEAFLET_CSS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
const LEAFLET_JS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
// Standard OpenStreetMap tiles — no key needed. (CARTO's free "positron"
// basemap used here before now returns an "API KEY REQUIRED" watermark over
// every tile, which is what broke the dashboard map.) OSM's tile policy allows
// light use like this with the attribution below; if traffic ever grows,
// move to a keyed provider rather than leaning on OSM's volunteer servers.
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

let leafletPromise = null;
function loadLeaflet() {
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    if (window.L) return resolve(window.L);
    if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = LEAFLET_CSS;
      document.head.appendChild(link);
    }
    const script = document.createElement("script");
    script.src = LEAFLET_JS;
    script.async = true;
    script.onload = () => resolve(window.L);
    script.onerror = () => reject(new Error("Leaflet failed to load"));
    document.head.appendChild(script);
  });
  return leafletPromise;
}

function coord(v, limit) {
  if (typeof v === "number") return Number.isFinite(v) && Math.abs(v) <= limit ? v : null;
  if (typeof v === "string") {
    const t = v.trim();
    if (t === "") return null;
    const n = Number(t);
    return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
  }
  return null;
}

const RISK_COLOR = (risk) =>
  risk === "HIGH" ? T.riskHigh : risk === "MEDIUM" ? T.riskMed : T.riskLow;

// Same category glyphs used elsewhere, so a marker's icon still tells you
// what KIND of event it is at a glance.
function categoryGlyph(tag) {
  const t = (tag || "").toLowerCase();
  if (t.includes("earthquake"))
    return '<path d="M2 12h3l2-5 3 10 3-13 2 8h5" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
  if (t.includes("weather"))
    return '<path d="M6 15a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.5 3.5 0 0 1 15 15z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>';
  if (t.includes("security"))
    return '<path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>';
  if (t.includes("disruption"))
    return '<path d="M13 3L4 14h6l-1 7 9-11h-6z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>';
  if (t.includes("health"))
    return '<path d="M12 5v14M5 12h14" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>';
  return '<path d="M12 4l9 16H3z M12 10v4 M12 17v.5" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
}

// A pin: a coloured circle (colour = risk tier) holding a white category
// icon, with an extra bright ring when this is the selected marker — so a
// click from a cluster of nearby pins is still unambiguous which one it was.
function markerHtml(risk, tag, isSelected) {
  const color = RISK_COLOR(risk);
  const size = isSelected ? 42 : risk === "HIGH" ? 34 : risk === "MEDIUM" ? 30 : 26;
  const ping =
    risk === "HIGH" && !isSelected
      ? `<span style="position:absolute;inset:-4px;border-radius:50%;background:${color};opacity:.4;animation:fsm-ping 1.9s cubic-bezier(0,0,.2,1) infinite"></span>`
      : "";
  const selectedRing = isSelected
    ? `<span style="position:absolute;inset:-6px;border-radius:50%;border:2px solid ${color};"></span>`
    : "";
  return `
    <span style="position:relative;display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px">
      ${ping}${selectedRing}
      <span style="position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 2px 6px rgba(15,40,80,.4)">
        <svg viewBox="0 0 24 24" width="${Math.round(size * 0.56)}" height="${Math.round(size * 0.56)}">${categoryGlyph(tag)}</svg>
      </span>
    </span>`;
}

export default function LeafletMapView({ events = [], onMarkerClick = null, focusTarget = null, selectedEvent = null }) {
  const mountRef = useRef(null);
  const mapObjRef = useRef(null);
  const markersRef = useRef(new Map()); // key -> L.Marker
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState(null);

  // --- one-time map init ---------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    loadLeaflet()
      .then((L) => {
        if (cancelled || !mountRef.current || mapObjRef.current) return;
        const map = L.map(mountRef.current, {
          center: [20, 10],
          zoom: 2,
          minZoom: 2,
          maxZoom: 19, // full zoom to street level
          zoomControl: false,
          worldCopyJump: true,
          attributionControl: true,
        });
        L.control.zoom({ position: "bottomright" }).addTo(map);
        L.tileLayer(TILE_URL, { attribution: TILE_ATTR, maxZoom: 19 }).addTo(map);
        mapObjRef.current = map;
        setReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        setMapError("The map could not be loaded.");
      });
    return () => { cancelled = true; };
  }, []);

  // --- redraw markers whenever the visible events (or selection) change ----
  useEffect(() => {
    const L = window.L;
    if (!ready || !L || !mapObjRef.current) return;

    const nextKeys = new Set();
    events.forEach((ev) => {
      const loc = ev && ev.location;
      const lat = loc && coord(loc.lat, 90);
      const lng = loc && coord(loc.lng, 180);
      if (lat === null || lng === null) return;

      const key = ev.url || ev.id || `${lat},${lng},${ev.title}`;
      nextKeys.add(key);
      const isSelected = selectedEvent && (selectedEvent.url || selectedEvent.id) === (ev.url || ev.id);
      const size = isSelected ? 42 : ev.risk === "HIGH" ? 34 : ev.risk === "MEDIUM" ? 30 : 26;

      const icon = L.divIcon({
        html: markerHtml(ev.risk, ev.tag, isSelected),
        className: "fsm-marker",
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      let marker = markersRef.current.get(key);
      if (!marker) {
        marker = L.marker([lat, lng], { icon, riseOnHover: true })
          .addTo(mapObjRef.current)
          .on("click", () => onMarkerClick && onMarkerClick(ev));
        markersRef.current.set(key, marker);
      } else {
        marker.setIcon(icon);
        if (isSelected) marker.setZIndexOffset(1000);
      }
    });

    // remove markers for events no longer in the visible set
    for (const [key, marker] of markersRef.current.entries()) {
      if (!nextKeys.has(key)) {
        marker.remove();
        markersRef.current.delete(key);
      }
    }
  }, [ready, events, selectedEvent, onMarkerClick]);

  // --- fly to a location when focusTarget changes --------------------------
  useEffect(() => {
    const map = mapObjRef.current;
    if (!map || !focusTarget) return;
    const lat = coord(focusTarget.lat, 90);
    const lng = coord(focusTarget.lng, 180);
    if (lat === null || lng === null) return;
    const targetZoom = Math.max(map.getZoom() || 2, 6);
    map.flyTo([lat, lng], targetZoom, { duration: 0.8 });
  }, [focusTarget]);

  // --- cleanup all markers + map on unmount --------------------------------
  useEffect(() => {
    return () => {
      for (const marker of markersRef.current.values()) marker.remove();
      markersRef.current.clear();
      if (mapObjRef.current) {
        mapObjRef.current.remove();
        mapObjRef.current = null;
      }
    };
  }, []);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <style>{`
        @keyframes fsm-ping { 75%,100% { transform: scale(2.4); opacity: 0; } }
        .fsm-marker { background: none; border: none; }
        .leaflet-container { background: ${T.void} !important; font-family: 'Inter', sans-serif; }
        .leaflet-control-attribution {
          background: rgba(255,255,255,.85) !important; color: ${T.inkLow} !important;
          font-size: 10px !important; border: none !important;
        }
        .leaflet-control-attribution a { color: ${T.inkMid} !important; }
        .leaflet-bar a {
          background: ${T.panel} !important; color: ${T.ink} !important;
          border-color: ${T.ridge} !important;
        }
        .leaflet-bar a:hover { background: ${T.ridge} !important; }
      `}</style>

      {mapError ? (
        <div style={{
          height: "100%", display: "flex", flexDirection: "column",
          alignItems: "center", justifyContent: "center", padding: 40, textAlign: "center",
          background: T.hull,
        }}>
          <MapPinned size={26} color={T.inkLow} style={{ marginBottom: 12 }} />
          <p style={{ fontSize: 14.5, color: T.ink, fontWeight: 500 }}>{mapError}</p>
          <p style={{ fontSize: 13, color: T.inkMid, marginTop: 6, maxWidth: 320, lineHeight: 1.55 }}>
            The alert list beside this map still works. Check your connection and refresh.
          </p>
        </div>
      ) : (
        <div ref={mountRef} style={{ width: "100%", height: "100%" }} />
      )}

      {!ready && !mapError && (
        <div style={{
          position: "absolute", inset: 0, display: "flex", alignItems: "center",
          justifyContent: "center", background: T.hull, pointerEvents: "none",
        }}>
          <span className="fs-mono" style={{ fontSize: 11, color: T.inkLow, letterSpacing: ".14em", textTransform: "uppercase" }}>
            Loading map…
          </span>
        </div>
      )}
    </div>
  );
}