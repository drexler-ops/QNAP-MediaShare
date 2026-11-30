import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api, qs, type Facets } from "../api";
import { useViewer } from "../components/MediaViewer";
import { thumbUrl } from "../util";
import { useAppConfig, useParamObject } from "../ui";
import { EMPTY_FILTERS, FilterBar, type BrowseFilters } from "../components/FilterBar";

const MAP_FILTERS: BrowseFilters = { ...EMPTY_FILTERS, sort: "" };
const CELL = 64; // px: points closer than this on screen share one bubble
const SPLIT_ZOOM = 17; // from here on a bubble that can't split opens its photos in the viewer

/** One dot per item (copies share a spot), as flat arrays: tens of thousands of points stay cheap. */
type Pts = { lat: Float64Array; lon: Float64Array; file: Int32Array; item: Int32Array; n: number };

function toPts(raw: [number, number, number, number][]): Pts {
  const seen = new Set<number>();
  const keep = raw.filter(([, item]) => (seen.has(item) ? false : (seen.add(item), true)));
  const pts: Pts = {
    lat: new Float64Array(keep.length), lon: new Float64Array(keep.length),
    file: new Int32Array(keep.length), item: new Int32Array(keep.length), n: keep.length,
  };
  keep.forEach(([file, item, lat, lon], i) => {
    pts.lat[i] = lat; pts.lon[i] = lon; pts.file[i] = file; pts.item[i] = item;
  });
  return pts;
}

export default function MapPage() {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const viewer = useViewer();
  const cfg = useAppConfig();
  const [filters, setFilters] = useParamObject<BrowseFilters>(MAP_FILTERS);
  const facets = useQuery({ queryKey: ["facets"], queryFn: () => api<Facets>("/api/facets") });
  const points = useQuery({
    queryKey: ["map", filters.owner, filters.kind, filters.camera, filters.date_from, filters.date_to, filters.people],
    queryFn: () =>
      api<{ points: [number, number, number, number][] }>(
        `/api/map/points${qs({ owner: filters.owner, kind: filters.kind, camera: filters.camera, date_from: filters.date_from, date_to: filters.date_to, people: filters.people })}`,
      ),
  });
  const pts = useMemo(() => (points.data ? toPts(points.data.points) : null), [points.data]);
  const viewerRef = useRef(viewer);
  viewerRef.current = viewer;

  useEffect(() => {
    if (!el.current || map.current || !cfg.map_tile_url) return;
    const m = L.map(el.current, { worldCopyJump: true, preferCanvas: true }).setView([30, 0], 2);
    L.tileLayer(cfg.map_tile_url, { maxZoom: 19, attribution: cfg.map_attribution }).addTo(m);
    m.on("popupopen", (e) => {
      e.popup.getElement()?.querySelectorAll<HTMLElement>("[data-item]").forEach((node) =>
        node.addEventListener("click", () => {
          m.closePopup();
          viewerRef.current.open([{ item: Number(node.dataset.item), file: Number(node.dataset.file) }]);
        }),
      );
    });
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      layer.current = null;
    };
  }, [cfg.map_tile_url, cfg.map_attribution]);

  // Only what's on screen is drawn: points are bucketed into a grid of screen cells each time the map moves,
  // so a phone handles a whole library (a cluster plugin keeps an object per photo per zoom level).
  useEffect(() => {
    const m = map.current;
    const group = layer.current;
    if (!m || !group || !pts) return;
    const renderer = L.canvas({ padding: 0.5 });
    const draw = () => {
      group.clearLayers();
      const z = m.getZoom();
      const view = m.getPixelBounds().pad(0.25);
      const cells = new Map<string, number[]>();
      for (let i = 0; i < pts.n; i++) {
        const p = m.project([pts.lat[i], pts.lon[i]], z);
        if (p.x < view.min!.x || p.x > view.max!.x || p.y < view.min!.y || p.y > view.max!.y) continue;
        const key = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`;
        const cell = cells.get(key);
        if (cell) cell.push(i);
        else cells.set(key, [i]);
      }
      for (const idx of cells.values()) {
        if (idx.length === 1) {
          const i = idx[0];
          const file = pts.file[i], item = pts.item[i];
          L.circleMarker([pts.lat[i], pts.lon[i]], { renderer, radius: 6, color: "#fff", weight: 1.5, fillColor: "#4f6bed", fillOpacity: 0.9 })
            .bindPopup(() => `<img src="${thumbUrl(file)}" data-item="${item}" data-file="${file}" alt="" /><a href="#" data-item="${item}" data-file="${file}" onclick="return false">View</a>`)
            .addTo(group);
          continue;
        }
        let lat = 0, lon = 0;
        const bounds = L.latLngBounds([]);
        for (const i of idx) {
          lat += pts.lat[i]; lon += pts.lon[i];
          bounds.extend([pts.lat[i], pts.lon[i]]);
        }
        const n = idx.length;
        const size = n < 10 ? 30 : n < 100 ? 36 : n < 1000 ? 42 : 48;
        const label = n < 1000 ? String(n) : n < 10000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`;
        L.marker([lat / n, lon / n], {
          icon: L.divIcon({ className: "map-bubble", html: `<span>${label}</span>`, iconSize: [size, size] }),
          title: `${n.toLocaleString()} photos`,
        })
          .on("click", () => {
            // Zoom in to split it; a spot that won't split any further (same place) opens its photos.
            const tiny = m.project(bounds.getNorthEast(), m.getMaxZoom()).distanceTo(m.project(bounds.getSouthWest(), m.getMaxZoom())) < CELL;
            if (z >= SPLIT_ZOOM || tiny) {
              viewerRef.current.open(idx.map((i) => ({ item: pts.item[i], file: pts.file[i] })));
            } else {
              m.fitBounds(bounds, { padding: [40, 40], maxZoom: Math.max(z + 2, Math.min(SPLIT_ZOOM, m.getBoundsZoom(bounds))) });
            }
          })
          .addTo(group);
      }
    };
    if (pts.n) {
      let s = 90, w = 180, nn = -90, e = -180;
      for (let i = 0; i < pts.n; i++) {
        s = Math.min(s, pts.lat[i]); nn = Math.max(nn, pts.lat[i]); w = Math.min(w, pts.lon[i]); e = Math.max(e, pts.lon[i]);
      }
      m.fitBounds([[s, w], [nn, e]], { padding: [30, 30], maxZoom: 14 });
    }
    draw();
    m.on("moveend", draw);
    return () => {
      m.off("moveend", draw);
      group.clearLayers();
    };
  }, [pts, cfg.map_tile_url]);

  return (
    <>
      <div className="page-head">
        <h1>Map</h1>
        <span className="muted">{pts ? `${pts.n.toLocaleString()} geotagged items` : "Loading…"}</span>
      </div>
      <FilterBar value={filters} onChange={setFilters} facets={facets.data} compact />
      <div ref={el} className="map" />
    </>
  );
}
