import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Stream } from '../lib/stream';
import type { Range } from './ActivityChart';
import { MAP_STYLES, type MapStyle } from '../lib/mapStyles';
import { useMapStyle } from '../settings';
import { PALETTE } from '../lib/theme';

export interface MapHandle {
  setHover(idx: number | null): void;
}

interface Props {
  stream: Stream;
  selection: Range | null;
  /** Tasto "aggiungi foto" sopra i tasti dello zoom. */
  onAddPhoto?: () => void;
}

/** I livelli di base, in ordine: il predefinito (dalle impostazioni) è quello acceso all'apertura. */
const BASE_LAYERS = () => {
  const out: Record<string, L.TileLayer> = {};
  const byId: Partial<Record<MapStyle, L.TileLayer>> = {};
  for (const m of MAP_STYLES) {
    const layer = L.tileLayer(m.leaflet, { maxZoom: m.maxZoom, attribution: m.attribution });
    out[m.label] = layer;
    byId[m.id] = layer;
  }
  return { out, byId };
};

const PHOTO_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 8h3l2-2.5h6L17 8h3v11H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M19.5 2.5v4M17.5 4.5h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

export const ActivityMap = forwardRef<MapHandle, Props>(function ActivityMap({ stream, selection, onAddPhoto }, ref) {
  const addRef = useRef(onAddPhoto);
  addRef.current = onAddPhoto;
  const style = useMapStyle();
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const selRef = useRef<L.Polyline | null>(null);
  const latlngs = useRef<L.LatLngTuple[]>([]);

  useEffect(() => {
    const { lat, lng } = stream;
    if (!lat || !lng) return;
    const pts: L.LatLngTuple[] = [];
    for (let i = 0; i < stream.n; i++) pts.push([lat[i], lng[i]]);
    latlngs.current = pts;

    const layers = BASE_LAYERS();
    const initial = layers.byId[style] ?? layers.out[MAP_STYLES[0].label];
    const map = L.map(elRef.current!, { zoomControl: false, attributionControl: true, layers: [initial] });
    // in alto a sinistra c'è il tasto Indietro
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    // in basso i controlli si impilano verso l'alto: questo finisce sopra lo zoom
    if (addRef.current) {
      const Photo = L.Control.extend({
        onAdd() {
          const bar = L.DomUtil.create('div', 'leaflet-bar map-photo-ctl');
          const a = L.DomUtil.create('a', '', bar);
          a.href = '#';
          a.title = 'Aggiungi foto';
          a.setAttribute('role', 'button');
          a.setAttribute('aria-label', 'Aggiungi foto');
          a.innerHTML = PHOTO_ICON;
          L.DomEvent.disableClickPropagation(bar);
          L.DomEvent.on(a, 'click', (e) => {
            L.DomEvent.preventDefault(e);
            addRef.current?.();
          });
          return bar;
        },
      });
      new Photo({ position: 'bottomright' }).addTo(map);
    }
    L.control.layers(layers.out, undefined, { position: 'topright' }).addTo(map);
    L.polyline(pts, { color: '#0b0d12', weight: 6, opacity: 0.55 }).addTo(map);
    const line = L.polyline(pts, { color: PALETTE.track, weight: 3.5, opacity: 0.95 }).addTo(map);
    L.circleMarker(pts[0], { radius: 6, color: '#fff', weight: 2, fillColor: '#2ecc71', fillOpacity: 1 }).addTo(map);
    L.circleMarker(pts[pts.length - 1], { radius: 6, color: '#fff', weight: 2, fillColor: '#e74c3c', fillOpacity: 1 }).addTo(map);
    selRef.current = L.polyline([], { color: PALETTE.accent2, weight: 6, opacity: 1 }).addTo(map);
    markerRef.current = L.circleMarker(pts[0], {
      radius: 7,
      color: '#fff',
      weight: 2.5,
      fillColor: '#111',
      fillOpacity: 1,
      interactive: false,
    });
    map.fitBounds(line.getBounds(), { padding: [16, 16] });
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(elRef.current!);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, [stream, style]);

  useEffect(() => {
    const map = mapRef.current;
    const sel = selRef.current;
    if (!map || !sel) return;
    if (!selection) {
      sel.setLatLngs([]);
      return;
    }
    const pts = latlngs.current.slice(selection.a, selection.b + 1);
    sel.setLatLngs(pts);
    sel.bringToFront();
  }, [selection]);

  useImperativeHandle(ref, () => ({
    setHover(idx) {
      const map = mapRef.current;
      const m = markerRef.current;
      if (!map || !m) return;
      if (idx == null || !latlngs.current[idx]) {
        m.remove();
        return;
      }
      m.setLatLng(latlngs.current[idx]);
      if (!map.hasLayer(m)) m.addTo(map);
    },
  }));

  if (!stream.lat) return <div className="map map-empty">Nessun dato GPS</div>;
  return <div ref={elRef} className="map" />;
});
