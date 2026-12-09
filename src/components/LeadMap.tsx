"use client";
// Map of ranked homes. OpenStreetMap tiles, one dot per home, colored by score.
import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import { scoreColor } from "@/lib/labels";

export type Pin = { id: number; lat: number; lng: number; total: number | null; label: string; sub: string };

export default function LeadMap({ pins }: { pins: Pin[] }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let map: import("leaflet").Map | undefined;
    (async () => {
      const L = await import("leaflet");
      if (!el.current) return;
      map = L.map(el.current, { preferCanvas: true });
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19, attribution: "&copy; OpenStreetMap contributors",
      }).addTo(map);
      const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
      const layer = L.featureGroup();
      for (const p of pins) {
        L.circleMarker([p.lat, p.lng], { radius: 6, color: "#222", weight: 1, fillColor: scoreColor(p.total), fillOpacity: 0.9 })
          .bindPopup(`<b>${esc(p.label)}</b><br>${esc(p.sub)}<br>Score ${p.total ?? "–"} · <a href="/properties/${p.id}">Open</a>`)
          .addTo(layer);
      }
      layer.addTo(map);
      if (pins.length) map.fitBounds(layer.getBounds().pad(0.1));
      else map.setView([36.6, -121.7], 9); // Monterey County
    })();
    return () => { map?.remove(); };
  }, [pins]);
  return <div id="map" ref={el} />;
}
