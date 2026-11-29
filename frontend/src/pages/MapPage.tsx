import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import L from "leaflet";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { api, qs, type Facets } from "../api";
import { useViewer } from "../components/MediaViewer";
import { thumbUrl } from "../util";
import { useAppConfig, useParamObject } from "../ui";
import { EMPTY_FILTERS, FilterBar, type BrowseFilters } from "../components/FilterBar";

const MAP_FILTERS: BrowseFilters = { ...EMPTY_FILTERS, sort: "" };

export default function MapPage() {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.MarkerClusterGroup | null>(null);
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

  useEffect(() => {
    if (!el.current || map.current || !cfg.map_tile_url) return;
    const m = L.map(el.current, { worldCopyJump: true }).setView([30, 0], 2);
    L.tileLayer(cfg.map_tile_url, { maxZoom: 19, attribution: cfg.map_attribution }).addTo(m);
    m.on("popupopen", (e) => {
      e.popup.getElement()?.querySelectorAll<HTMLElement>("[data-item]").forEach((node) =>
        node.addEventListener("click", () => {
          m.closePopup();
          viewer.open([{ item: Number(node.dataset.item), file: Number(node.dataset.file) }]);
        }),
      );
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, [cfg.map_tile_url, cfg.map_attribution]);

  useEffect(() => {
    const m = map.current;
    if (!m || !points.data) return;
    layer.current?.remove();
    const cluster = L.markerClusterGroup({ chunkedLoading: true, showCoverageOnHover: false, maxClusterRadius: 50 });
    // Tens of thousands of points: draw dots on one canvas (not one SVG element each), one dot per item
    // (copies share a spot), and build each popup only when it is opened.
    const renderer = L.canvas({ padding: 0.5 });
    const seen = new Set<number>();
    const markers: L.Layer[] = [];
    for (const [fileId, itemId, lat, lon] of points.data.points) {
      if (seen.has(itemId)) continue;
      seen.add(itemId);
      markers.push(
        L.circleMarker([lat, lon], { renderer, radius: 6, color: "#fff", weight: 1.5, fillColor: "#4f6bed", fillOpacity: 0.9 }).bindPopup(
          () => `<img src="${thumbUrl(fileId)}" data-item="${itemId}" data-file="${fileId}" alt="" /><a href="#" data-item="${itemId}" data-file="${fileId}" onclick="return false">View</a>`,
        ),
      );
    }
    cluster.addLayers(markers);
    cluster.addTo(m);
    layer.current = cluster;
    if (markers.length) m.fitBounds(cluster.getBounds(), { padding: [30, 30], maxZoom: 14 });
  }, [points.data, cfg.map_tile_url]);

  return (
    <>
      <div className="page-head">
        <h1>Map</h1>
        <span className="muted">{points.data ? `${new Set(points.data.points.map((p) => p[1])).size.toLocaleString()} geotagged items` : "Loading…"}</span>
      </div>
      <FilterBar value={filters} onChange={setFilters} facets={facets.data} compact />
      <div ref={el} className="map" />
    </>
  );
}
