'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  CityGisIntelligenceResponse,
  CityMapEvent,
  CityMapFacility,
  CityMapIncident,
  CityMapOfficer,
  CityMapResponse,
  CityMapStation,
  CityMapUnit
} from '../../../services/city/CityPortalService';
import {
  ComputedRouteResult,
  createCachedTileLayer,
  getOfflineCachedTileCount,
  precacheDistrictAreaTiles
} from '../../../utils/offlineMapUtils';
import { clusterMapPoints, isValidGeoCoordinate } from '../../../utils/mapGeoUtils';
import { formatStraightLineDistance } from '../../../utils/gisAnalysisUtils';
import { extractSosBreadcrumbs } from '../../../utils/sosTrailUtils';
import { buildRadarTileUrl, fetchRainViewerRadar } from '../../../services/intelligence/RainViewerService';

export type BasemapMode = 'osm' | 'streets' | 'satellite' | 'terrain';

export interface CityMapLayerToggles {
  boundaries: boolean;
  incidents: boolean;
  events: boolean;
  stations: boolean;
  officers: boolean;
  facilities: boolean;
}

export interface CityGisLayerToggles {
  water: boolean;
  roads: boolean;
  hospitals: boolean;
  hazards: boolean;
  concentration: boolean;
  coverageGaps: boolean;
  weatherRadar: boolean;
}

export type CityMapSelection =
  | { kind: 'incident'; item: CityMapIncident }
  | { kind: 'event'; item: CityMapEvent }
  | { kind: 'station'; item: CityMapStation }
  | { kind: 'officer'; item: CityMapOfficer }
  | { kind: 'facility'; item: CityMapFacility }
  | { kind: 'unit'; item: CityMapUnit };

interface CityOperationalMapCanvasProps {
  mapData: CityMapResponse;
  layers: CityMapLayerToggles;
  gisData?: CityGisIntelligenceResponse | null;
  gisLayers?: CityGisLayerToggles;
  areaSelectActive?: boolean;
  selectedArea?: { lat: number; lng: number; radiusMeters: number } | null;
  onMapClickForArea?: (lat: number, lng: number) => void;
  selection: CityMapSelection | null;
  onSelect: (sel: CityMapSelection | null) => void;
  activeRoute: {
    label: string;
    result: ComputedRouteResult;
    from: [number, number];
    to: [number, number];
  } | null;
  onViewportChange?: (viewport: { bbox: string; zoom: number }) => void;
  focusRequest?: { lat: number; lng: number; zoom?: number; key: number } | null;
  isOffline?: boolean;
}

const BASEMAP_URLS: Record<BasemapMode, { url: string; label: string; attribution: string }> = {
  osm: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    label: 'OSM Standard',
    attribution: '&copy; OpenStreetMap contributors'
  },
  streets: {
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    label: 'Crisp Streets',
    attribution: '&copy; OpenStreetMap &copy; CARTO'
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    label: 'Satellite',
    attribution: 'Tiles &copy; Esri'
  },
  terrain: {
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    label: 'Terrain',
    attribution: '&copy; OpenTopoMap'
  }
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getUrgencyColors(urgency?: string | null, lifecycle?: string | null): {
  bg: string;
  border: string;
  text: string;
  abbr: string;
} {
  if (lifecycle === 'resolved' || lifecycle === 'closed') {
    return { bg: '#f1f5f9', border: '#64748b', text: '#334155', abbr: 'RES' };
  }
  if (lifecycle === 'accidental_cancelled') {
    return { bg: '#f8fafc', border: '#94a3b8', text: '#475569', abbr: 'CXL' };
  }
  switch (urgency) {
    case 'critical':
      return { bg: '#fee2e2', border: '#b91c1c', text: '#7f1d1d', abbr: 'CRIT' };
    case 'high':
      return { bg: '#fef3c7', border: '#b45309', text: '#78350f', abbr: 'HIGH' };
    case 'medium':
      return { bg: '#e0f2fe', border: '#0369a1', text: '#0c4a6e', abbr: 'MED' };
    default:
      return { bg: '#f1f5f9', border: '#475569', text: '#1e293b', abbr: 'LOW' };
  }
}

export default function CityOperationalMapCanvas({
  mapData,
  layers,
  gisData,
  gisLayers,
  areaSelectActive = false,
  selectedArea,
  onMapClickForArea,
  selection,
  onSelect,
  activeRoute,
  onViewportChange,
  focusRequest,
  isOffline = false
}: CityOperationalMapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);

  const boundariesLayerRef = useRef<L.LayerGroup | null>(null);
  const waterLayerRef = useRef<L.LayerGroup | null>(null);
  const roadsLayerRef = useRef<L.LayerGroup | null>(null);
  const hazardRefLayerRef = useRef<L.LayerGroup | null>(null);
  const concentrationLayerRef = useRef<L.LayerGroup | null>(null);
  const coverageGapLayerRef = useRef<L.LayerGroup | null>(null);
  const hospitalsRefLayerRef = useRef<L.LayerGroup | null>(null);
  const areaSelectLayerRef = useRef<L.LayerGroup | null>(null);
  const radarTileLayerRef = useRef<L.TileLayer | null>(null);
  const incidentsLayerRef = useRef<L.LayerGroup | null>(null);
  const eventsLayerRef = useRef<L.LayerGroup | null>(null);
  const stationsLayerRef = useRef<L.LayerGroup | null>(null);
  const officersLayerRef = useRef<L.LayerGroup | null>(null);
  const facilitiesLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);

  const initialFittedCityRef = useRef<string | null>(null);
  const viewportTimerRef = useRef<number | null>(null);
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  const areaSelectActiveRef = useRef(areaSelectActive);
  areaSelectActiveRef.current = areaSelectActive;
  const onMapClickForAreaRef = useRef(onMapClickForArea);
  onMapClickForAreaRef.current = onMapClickForArea;

  const [basemap, setBasemap] = useState<BasemapMode>('osm');
  const [zoomLevel, setZoomLevel] = useState<number>(13);
  const [cachedTiles, setCachedTiles] = useState<number>(0);
  const [cachingProgress, setCachingProgress] = useState<string | null>(null);
  const [radarStatus, setRadarStatus] = useState<string | null>(null);

  const refreshCachedCount = useCallback(async () => {
    const count = await getOfflineCachedTileCount();
    setCachedTiles(count);
  }, []);

  useEffect(() => {
    void refreshCachedCount();
  }, [refreshCachedCount]);

  // Initialize Leaflet ONCE
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initLat = isValidGeoCoordinate(mapData.city.centerLat, mapData.city.centerLng)
      ? mapData.city.centerLat!
      : 16.9891;
    const initLng = isValidGeoCoordinate(mapData.city.centerLat, mapData.city.centerLng)
      ? mapData.city.centerLng!
      : 82.2475;

    const map = L.map(containerRef.current, {
      center: [initLat, initLng],
      zoom: 13,
      minZoom: 5,
      maxZoom: 19,
      zoomControl: true
    });
    mapRef.current = map;

    // Light-first tactical coordinate grid underneath tile layer for offline resilience
    const OfflineGrid = L.GridLayer.extend({
      createTile: function (coords: L.Coords) {
        const tile = document.createElement('canvas');
        const size = this.getTileSize();
        tile.width = size.x;
        tile.height = size.y;
        const ctx = tile.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(0, 0, size.x, size.y);
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 1;
          ctx.strokeRect(0, 0, size.x, size.y);
          ctx.beginPath();
          ctx.moveTo(size.x / 2, 0);
          ctx.lineTo(size.x / 2, size.y);
          ctx.moveTo(0, size.y / 2);
          ctx.lineTo(size.x, size.y / 2);
          ctx.stroke();
          ctx.fillStyle = '#94a3b8';
          ctx.font = '10px monospace';
          ctx.fillText(`Z${coords.z} ${coords.x}:${coords.y}`, 8, 16);
        }
        return tile;
      }
    }) as unknown as new (opts?: L.GridLayerOptions) => L.GridLayer;
    new OfflineGrid({ zIndex: 0 }).addTo(map);

    const layerCfg = BASEMAP_URLS.osm;
    const tileLayer = createCachedTileLayer(L, layerCfg.url, {
      maxZoom: 19,
      zIndex: 1,
      attribution: layerCfg.attribution
    });
    tileLayer.addTo(map);
    tileLayerRef.current = tileLayer;

    boundariesLayerRef.current = L.layerGroup().addTo(map);
    waterLayerRef.current = L.layerGroup().addTo(map);
    roadsLayerRef.current = L.layerGroup().addTo(map);
    hazardRefLayerRef.current = L.layerGroup().addTo(map);
    concentrationLayerRef.current = L.layerGroup().addTo(map);
    coverageGapLayerRef.current = L.layerGroup().addTo(map);
    areaSelectLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    hospitalsRefLayerRef.current = L.layerGroup().addTo(map);
    stationsLayerRef.current = L.layerGroup().addTo(map);
    facilitiesLayerRef.current = L.layerGroup().addTo(map);
    eventsLayerRef.current = L.layerGroup().addTo(map);
    incidentsLayerRef.current = L.layerGroup().addTo(map);
    officersLayerRef.current = L.layerGroup().addTo(map);

    const handleMapClick = (ev: L.LeafletMouseEvent) => {
      if (areaSelectActiveRef.current && onMapClickForAreaRef.current) {
        onMapClickForAreaRef.current(ev.latlng.lat, ev.latlng.lng);
      }
    };
    map.on('click', handleMapClick);

    const handleMoveOrZoom = () => {
      const currentZoom = map.getZoom();
      setZoomLevel(currentZoom);
      if (viewportTimerRef.current) {
        window.clearTimeout(viewportTimerRef.current);
      }
      viewportTimerRef.current = window.setTimeout(() => {
        const b = map.getBounds();
        const bbox = [
          b.getSouth().toFixed(5),
          b.getWest().toFixed(5),
          b.getNorth().toFixed(5),
          b.getEast().toFixed(5)
        ].join(',');
        onViewportChangeRef.current?.({ bbox, zoom: currentZoom });
      }, 350);
    };

    map.on('moveend', handleMoveOrZoom);
    map.on('zoomend', handleMoveOrZoom);

    return () => {
      if (viewportTimerRef.current) window.clearTimeout(viewportTimerRef.current);
      map.off('moveend', handleMoveOrZoom);
      map.off('zoomend', handleMoveOrZoom);
      map.off('click');
      if (radarTileLayerRef.current) {
        map.removeLayer(radarTileLayerRef.current);
        radarTileLayerRef.current = null;
      }
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      boundariesLayerRef.current = null;
      waterLayerRef.current = null;
      roadsLayerRef.current = null;
      hazardRefLayerRef.current = null;
      concentrationLayerRef.current = null;
      coverageGapLayerRef.current = null;
      hospitalsRefLayerRef.current = null;
      areaSelectLayerRef.current = null;
      incidentsLayerRef.current = null;
      eventsLayerRef.current = null;
      stationsLayerRef.current = null;
      officersLayerRef.current = null;
      facilitiesLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  // Basemap switcher without recreating map instance
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = BASEMAP_URLS[basemap];
    const nextLayer = createCachedTileLayer(L, cfg.url, {
      maxZoom: 19,
      zIndex: 1,
      attribution: cfg.attribution
    });
    nextLayer.addTo(map);
    tileLayerRef.current = nextLayer;
  }, [basemap]);

  const fitToJurisdiction = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const { city, stationBoundaries } = mapData;
    if (stationBoundaries.features.length > 0 && boundariesLayerRef.current) {
      const bounds = L.geoJSON(stationBoundaries as unknown as GeoJSON.GeoJsonObject).getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [24, 24], maxZoom: 15 });
        return;
      }
    }
    if (
      isValidGeoCoordinate(city.minLat, city.minLng) &&
      isValidGeoCoordinate(city.maxLat, city.maxLng)
    ) {
      map.fitBounds(
        [
          [city.minLat!, city.minLng!],
          [city.maxLat!, city.maxLng!]
        ],
        { padding: [24, 24], maxZoom: 16 }
      );
      return;
    }
    if (isValidGeoCoordinate(city.centerLat, city.centerLng)) {
      map.setView([city.centerLat!, city.centerLng!], city.jurisdictionType === 'campus' ? 16 : 13);
    }
  }, [mapData]);

  // Fit bounds ONCE per city switch (never reset camera during periodic sync)
  useEffect(() => {
    if (initialFittedCityRef.current === mapData.city.id) return;
    initialFittedCityRef.current = mapData.city.id;
    fitToJurisdiction();
  }, [mapData.city.id, fitToJurisdiction]);

  // External focus requests (e.g. clicking an item or centering on active route)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusRequest) return;
    if (isValidGeoCoordinate(focusRequest.lat, focusRequest.lng)) {
      map.setView([focusRequest.lat, focusRequest.lng], focusRequest.zoom ?? Math.max(map.getZoom(), 15), {
        animate: true
      });
    }
  }, [focusRequest]);

  // Lookup map of incident coordinates for linking events -> incident lines
  const incidentCoordById = useMemo(() => {
    const map = new Map<string, [number, number]>();
    for (const inc of mapData.incidents) {
      if (inc.hasValidCoordinates && isValidGeoCoordinate(inc.locationLat, inc.locationLng)) {
        map.set(inc.id, [inc.locationLat!, inc.locationLng!]);
      }
    }
    return map;
  }, [mapData.incidents]);

  // 1. Render Boundaries Layer
  useEffect(() => {
    const layer = boundariesLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!layers.boundaries) return;

    const { city, stationBoundaries } = mapData;
    if (stationBoundaries.features.length > 0) {
      const geo = L.geoJSON(stationBoundaries as unknown as GeoJSON.GeoJsonObject, {
        style: () => ({
          color: '#1d4ed8',
          weight: 2,
          opacity: 0.75,
          fillColor: '#3b82f6',
          fillOpacity: 0.06,
          dashArray: '4 4'
        }),
        onEachFeature: (feature, fLayer) => {
          const props = feature.properties || {};
          fLayer.bindTooltip(
            `<div style="font-size:11px"><strong>${escapeHtml(String(props.name || 'Station Boundary'))}</strong><br/>APSAC Official Zone${props.circleName ? ` · ${escapeHtml(String(props.circleName))}` : ''}</div>`,
            { sticky: true }
          );
        }
      });
      geo.addTo(layer);
    }

    if (
      city.jurisdictionType === 'campus' &&
      isValidGeoCoordinate(city.minLat, city.minLng) &&
      isValidGeoCoordinate(city.maxLat, city.maxLng)
    ) {
      const rect = L.rectangle(
        [
          [city.minLat!, city.minLng!],
          [city.maxLat!, city.maxLng!]
        ],
        {
          color: '#7c3aed',
          weight: 2,
          dashArray: '6 4',
          fillColor: '#8b5cf6',
          fillOpacity: 0.08
        }
      );
      rect.bindTooltip(
        `<div style="font-size:11px"><strong>${escapeHtml(city.name)}</strong><br/>Campus Operational Geofence (not municipal boundary)</div>`,
        { sticky: true }
      );
      rect.addTo(layer);
    }
  }, [mapData, layers.boundaries]);

  // 2. Render Incidents Layer (with deterministic spatial clustering + breadcrumbs)
  useEffect(() => {
    const layer = incidentsLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    if (!layers.incidents) return;

    const clusters = clusterMapPoints(
      mapData.incidents.map((inc) => ({
        id: inc.id,
        lat: inc.locationLat,
        lng: inc.locationLng,
        data: inc
      })),
      zoomLevel
    );

    for (const entry of clusters) {
      if (entry.kind === 'cluster') {
        const hasCritical = entry.items.some((i) => i.data.urgency === 'critical');
        const hasHigh = entry.items.some((i) => i.data.urgency === 'high');
        const border = hasCritical ? '#b91c1c' : hasHigh ? '#b45309' : '#0369a1';
        const bg = hasCritical ? '#fee2e2' : hasHigh ? '#fef3c7' : '#e0f2fe';
        const icon = L.divIcon({
          className: 'hero-incident-cluster',
          iconSize: [34, 34],
          iconAnchor: [17, 17],
          html: `<div style="width:34px;height:34px;border-radius:9999px;background:${bg};border:2.5px solid ${border};color:#0f172a;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 2px 6px rgba(15,23,42,0.18)">I:${entry.count}</div>`
        });
        const marker = L.marker([entry.lat, entry.lng], { icon });
        marker.bindTooltip(`${entry.count} Incidents in area — click to zoom in`, { direction: 'top' });
        marker.on('click', () => {
          map.setView([entry.lat, entry.lng], Math.min(18, map.getZoom() + 2), { animate: true });
        });
        marker.addTo(layer);
        continue;
      }

      const inc = entry.items[0].data;
      const isSelected = selection?.kind === 'incident' && selection.item.id === inc.id;
      const style = getUrgencyColors(inc.urgency, inc.lifecycleState);
      const isVerified = inc.confidence === 'verified' || inc.lifecycleState === 'confirmed';

      if (inc.locationStatus === 'approximate' || isSelected) {
        const radius =
          typeof inc.locationAccuracy === 'number' && inc.locationAccuracy > 0
            ? Math.min(inc.locationAccuracy, 2000)
            : 120;
        L.circle([entry.lat, entry.lng], {
          radius,
          color: style.border,
          weight: isSelected ? 2 : 1,
          dashArray: inc.locationStatus === 'approximate' ? '4 4' : undefined,
          fillColor: style.border,
          fillOpacity: isSelected ? 0.14 : 0.06
        }).addTo(layer);
      }

      if (isSelected) {
        const trail = extractSosBreadcrumbs(inc);
        if (trail.length >= 2) {
          L.polyline(
            trail.map((pt) => [pt.lat, pt.lng] as [number, number]),
            { color: '#2563eb', weight: 3, dashArray: '5 4' }
          ).addTo(layer);
        }
      }

      const icon = L.divIcon({
        className: 'hero-incident-marker',
        iconSize: [52, 26],
        iconAnchor: [26, 13],
        html: `<div style="padding:2px 6px;border-radius:6px;background:${style.bg};border:${isSelected ? '3px' : '2px'} ${isVerified ? 'solid' : 'dashed'} ${style.border};color:${style.text};font-size:10px;font-weight:700;white-space:nowrap;text-align:center;box-shadow:0 2px 6px rgba(15,23,42,0.2)">${style.abbr}${isVerified ? ' ✓' : ' ?'}</div>`
      });

      const marker = L.marker([entry.lat, entry.lng], { icon, zIndexOffset: isSelected ? 600 : 200 });
      marker.bindTooltip(
        `<div style="font-size:11px"><strong>${escapeHtml(inc.referenceNumber || inc.id)}</strong> · ${escapeHtml(inc.title)}<br/>State: ${escapeHtml(String(inc.lifecycleState || inc.status))} · ${isVerified ? 'Verified' : 'Unverified'}</div>`,
        { direction: 'top' }
      );
      marker.on('click', () => onSelect({ kind: 'incident', item: inc }));
      marker.addTo(layer);
    }
  }, [mapData.incidents, layers.incidents, zoomLevel, selection, onSelect]);

  // 3. Render Events Layer (kept strictly separate from Incident clusters)
  useEffect(() => {
    const layer = eventsLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    if (!layers.events) return;

    const clusters = clusterMapPoints(
      mapData.events.map((ev) => ({
        id: ev.id,
        lat: ev.lat,
        lng: ev.lng,
        data: ev
      })),
      zoomLevel
    );

    for (const entry of clusters) {
      if (entry.kind === 'cluster') {
        const icon = L.divIcon({
          className: 'hero-event-cluster',
          iconSize: [28, 28],
          iconAnchor: [14, 14],
          html: `<div style="width:28px;height:28px;border-radius:9999px;background:#fff7ed;border:2px dashed #ea580c;color:#9a3412;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px">E:${entry.count}</div>`
        });
        const m = L.marker([entry.lat, entry.lng], { icon });
        m.bindTooltip(`${entry.count} Raw Events — click to zoom in`, { direction: 'top' });
        m.on('click', () => map.setView([entry.lat, entry.lng], Math.min(18, map.getZoom() + 2), { animate: true }));
        m.addTo(layer);
        continue;
      }

      const ev = entry.items[0].data;
      const isSelected = selection?.kind === 'event' && selection.item.id === ev.id;
      const linked = Boolean(ev.incidentId);

      if (ev.incidentId && incidentCoordById.has(ev.incidentId)) {
        const target = incidentCoordById.get(ev.incidentId)!;
        L.polyline([[entry.lat, entry.lng], target], {
          color: '#64748b',
          weight: isSelected ? 2 : 1,
          dashArray: '3 4',
          opacity: 0.7
        }).addTo(layer);
      }

      const icon = L.divIcon({
        className: 'hero-event-marker',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
        html: `<div style="width:20px;height:20px;border-radius:9999px;background:${linked ? '#f1f5f9' : '#fff7ed'};border:${isSelected ? '3px' : '2px'} ${linked ? 'solid #475569' : 'dashed #ea580c'};color:${linked ? '#334155' : '#9a3412'};font-size:9px;font-weight:800;display:flex;align-items:center;justify-content:center">E</div>`
      });
      const marker = L.marker([entry.lat, entry.lng], { icon, zIndexOffset: isSelected ? 550 : 120 });
      marker.bindTooltip(
        `<div style="font-size:11px"><strong>Event (${escapeHtml(String(ev.sourceType))})</strong><br/>${linked ? `Linked to ${escapeHtml(String(ev.incidentReferenceNumber || ev.incidentId))}` : 'Unlinked / Unverified Event'}</div>`,
        { direction: 'top' }
      );
      marker.on('click', () => onSelect({ kind: 'event', item: ev }));
      marker.addTo(layer);
    }
  }, [mapData.events, layers.events, zoomLevel, selection, incidentCoordById, onSelect]);

  // 4. Render Police Stations Layer
  useEffect(() => {
    const layer = stationsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!layers.stations) return;

    for (const st of mapData.stations) {
      if (!st.hasValidCoordinates || !isValidGeoCoordinate(st.lat, st.lng)) continue;
      const isCampus = Boolean(st.isCampusDemoWorkspace || st.id === 'ps_kkd_aditya_hackathon');
      const isSelected = selection?.kind === 'station' && selection.item.id === st.id;
      const badgeBg = isCampus ? '#f3e8ff' : '#eff6ff';
      const badgeBorder = isCampus ? '#7e22ce' : '#1d4ed8';
      const badgeText = isCampus ? '#581c87' : '#1e3a8a';

      const icon = L.divIcon({
        className: 'hero-station-marker',
        iconSize: [isCampus ? 56 : 30, 24],
        iconAnchor: [isCampus ? 28 : 15, 12],
        html: `<div style="padding:2px 6px;border-radius:5px;background:${badgeBg};border:${isSelected ? '3px' : '2px'} solid ${badgeBorder};color:${badgeText};font-size:10px;font-weight:800;white-space:nowrap;text-align:center;box-shadow:0 1px 4px rgba(15,23,42,0.18)">${isCampus ? 'CAMPUS' : 'PS'}</div>`
      });
      const marker = L.marker([st.lat!, st.lng!], { icon, zIndexOffset: isSelected ? 520 : 160 });
      marker.bindTooltip(
        `<div style="font-size:11px"><strong>${escapeHtml(st.name)}</strong><br/>${isCampus ? 'Campus Test / Hackathon Workspace' : 'Official APSAC Police Station'} · Active Ops: ${st.activeAssignmentCount ?? 0}</div>`,
        { direction: 'top' }
      );
      marker.on('click', () => onSelect({ kind: 'station', item: st }));
      marker.addTo(layer);
    }
  }, [mapData.stations, layers.stations, selection, onSelect]);

  // 5. Render Officers / Units Telemetry Layer
  useEffect(() => {
    const layer = officersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!layers.officers) return;

    for (const off of mapData.officers) {
      if (!off.hasValidCoordinates || !off.location) continue;
      if (!isValidGeoCoordinate(off.location.latitude, off.location.longitude)) continue;

      const isSelected = selection?.kind === 'officer' && selection.item.id === off.id;
      const isLive = off.telemetryFreshness === 'live';
      const border = isLive ? '#047857' : '#b45309';
      const bg = isLive ? '#ecfdf5' : '#fffbeb';

      const icon = L.divIcon({
        className: 'hero-officer-marker',
        iconSize: [44, 22],
        iconAnchor: [22, 11],
        html: `<div style="padding:2px 5px;border-radius:9999px;background:${bg};border:${isSelected ? '3px' : '2px'} ${isLive ? 'solid' : 'dashed'} ${border};color:#0f172a;font-size:9px;font-weight:700;white-space:nowrap;text-align:center">${isLive ? 'LIVE' : 'STALE'}</div>`
      });
      const marker = L.marker([off.location.latitude, off.location.longitude], {
        icon,
        zIndexOffset: isSelected ? 580 : 180
      });
      marker.bindTooltip(
        `<div style="font-size:11px"><strong>${escapeHtml(off.name)}</strong> (${escapeHtml(off.badgeNumber || off.status)})<br/>Telemetry: ${isLive ? 'LIVE' : 'STALE'}</div>`,
        { direction: 'top' }
      );
      marker.on('click', () => onSelect({ kind: 'officer', item: off }));
      marker.addTo(layer);
    }
  }, [mapData.officers, layers.officers, selection, onSelect]);

  // 6. Render Facilities & Dispatch Units Layer
  useEffect(() => {
    const layer = facilitiesLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!layers.facilities) return;

    for (const fac of mapData.facilities) {
      if (!fac.hasValidCoordinates || !isValidGeoCoordinate(fac.lat, fac.lng)) continue;
      const isSelected = selection?.kind === 'facility' && selection.item.id === fac.id;
      const abbr =
        fac.type?.toLowerCase().includes('hospital') || fac.category?.toLowerCase().includes('medical')
          ? 'H'
          : 'FAC';
      const icon = L.divIcon({
        className: 'hero-facility-marker',
        iconSize: [28, 22],
        iconAnchor: [14, 11],
        html: `<div style="padding:1px 4px;border-radius:4px;background:#ffffff;border:${isSelected ? '3px' : '2px'} solid #0f766e;color:#115e59;font-size:10px;font-weight:800;text-align:center">${abbr}</div>`
      });
      const marker = L.marker([fac.lat!, fac.lng!], { icon });
      marker.bindTooltip(
        `<div style="font-size:11px"><strong>${escapeHtml(fac.name)}</strong><br/>${escapeHtml(String(fac.type || 'Facility'))} · ${escapeHtml(String(fac.status || 'Unknown'))}</div>`,
        { direction: 'top' }
      );
      marker.on('click', () => onSelect({ kind: 'facility', item: fac }));
      marker.addTo(layer);
    }

    for (const unit of mapData.units) {
      if (!unit.hasValidCoordinates || !isValidGeoCoordinate(unit.lat, unit.lng)) continue;
      const isSelected = selection?.kind === 'unit' && selection.item.id === unit.id;
      const available = unit.status === 'Available';
      const icon = L.divIcon({
        className: 'hero-unit-marker',
        iconSize: [34, 20],
        iconAnchor: [17, 10],
        html: `<div style="padding:1px 4px;border-radius:4px;background:${available ? '#ecfeff' : '#fef2f2'};border:${isSelected ? '3px' : '1.5px'} solid ${available ? '#0e7490' : '#991b1b'};color:#0f172a;font-size:9px;font-weight:700;text-align:center">UNIT</div>`
      });
      const marker = L.marker([unit.lat!, unit.lng!], { icon });
      marker.bindTooltip(
        `<div style="font-size:11px"><strong>${escapeHtml(unit.name)}</strong><br/>Status: ${escapeHtml(unit.status)}</div>`,
        { direction: 'top' }
      );
      marker.on('click', () => onSelect({ kind: 'unit', item: unit }));
      marker.addTo(layer);
    }
  }, [mapData.facilities, mapData.units, layers.facilities, selection, onSelect]);

  // 7. Render Indicative Rescue / Response Route
  useEffect(() => {
    const layer = routeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!activeRoute) return;

    const { result, from, to, label } = activeRoute;
    L.polyline(result.points, {
      color: result.source === 'offline-vector' ? '#d97706' : '#0284c7',
      weight: 4,
      dashArray: result.source === 'offline-vector' ? '7 6' : undefined,
      opacity: 0.9
    }).addTo(layer);

    L.circleMarker(from, {
      radius: 6,
      color: '#0369a1',
      fillColor: '#ffffff',
      fillOpacity: 1,
      weight: 2.5
    })
      .bindTooltip('Dispatch origin')
      .addTo(layer);

    L.circleMarker(to, {
      radius: 7,
      color: '#b91c1c',
      fillColor: '#fee2e2',
      fillOpacity: 1,
      weight: 2.5
    })
      .bindTooltip(escapeHtml(label))
      .addTo(layer);
  }, [activeRoute]);

  // 8. GIS Environmental Layers: Water Bodies & Canals
  useEffect(() => {
    const layer = waterLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!gisLayers?.water || !gisData?.geojsonOverlays?.waterBodies?.features?.length) return;

    L.geoJSON(gisData.geojsonOverlays.waterBodies as unknown as GeoJSON.GeoJsonObject, {
      style: (feat) => {
        const gType = feat?.geometry?.type;
        if (gType === 'LineString' || gType === 'MultiLineString') {
          return { color: '#0284c7', weight: 3.5, opacity: 0.85 };
        }
        return {
          color: '#0369a1',
          weight: 1.5,
          fillColor: '#0ea5e9',
          fillOpacity: 0.28
        };
      },
      onEachFeature: (feat, fLayer) => {
        const p = (feat.properties || {}) as Record<string, unknown>;
        fLayer.bindTooltip(
          `<div style="font-size:11px"><strong>${escapeHtml(
            String(p.name || 'Water Body / Canal')
          )}</strong><br/>Static Reference (${escapeHtml(
            String(p.type || 'hydrology')
          )}) · Not live water level</div>`,
          { sticky: true }
        );
      }
    }).addTo(layer);
  }, [gisData?.geojsonOverlays?.waterBodies, gisLayers?.water]);

  // 9. GIS Transport & Road Corridors Layer (Zoom-gated detail / capped geometry)
  useEffect(() => {
    const layer = roadsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!gisLayers?.roads || !gisData?.geojsonOverlays) return;

    if (gisData.geojsonOverlays.roads?.features?.length) {
      L.geoJSON(gisData.geojsonOverlays.roads as unknown as GeoJSON.GeoJsonObject, {
        style: () => ({
          color: '#475569',
          weight: 2,
          opacity: 0.55
        }),
        onEachFeature: (feat, fLayer) => {
          const p = (feat.properties || {}) as Record<string, unknown>;
          fLayer.bindTooltip(
            `<div style="font-size:11px"><strong>${escapeHtml(
              String(p.name || 'Road Segment')
            )}</strong> (${escapeHtml(String(p.highway || 'road'))})<br/>Static OSM Reference (excludes live closures)</div>`,
            { sticky: true }
          );
        }
      }).addTo(layer);
    }

    for (const hub of gisData.geojsonOverlays.transitHubs?.features || []) {
      const coords = hub?.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const lat = coords[1];
      const lng = coords[0];
      if (!isValidGeoCoordinate(lat, lng)) continue;
      const label = String(hub?.properties?.name || 'Transit Hub');
      const kind = hub?.nodeKind === 'railway_station' ? 'RAIL' : 'BUS';
      const icon = L.divIcon({
        className: 'hero-transit-marker',
        iconSize: [34, 18],
        iconAnchor: [17, 9],
        html: `<div style="padding:1px 4px;border-radius:4px;background:#f8fafc;border:1.5px solid #475569;color:#1e293b;font-size:9px;font-weight:700;text-align:center">${kind}</div>`
      });
      L.marker([lat, lng], { icon })
        .bindTooltip(`${escapeHtml(label)} (Static Transit Reference)`)
        .addTo(layer);
    }
  }, [gisData?.geojsonOverlays, gisLayers?.roads]);

  // 10. GIS Reference Hospitals Layer
  useEffect(() => {
    const layer = hospitalsRefLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!gisLayers?.hospitals || !gisData?.geojsonOverlays?.hospitals?.features?.length) return;

    for (const feat of gisData.geojsonOverlays.hospitals.features) {
      const p = (feat?.properties || {}) as Record<string, unknown>;
      const lat = Number(p.lat);
      const lng = Number(p.lng);
      if (!isValidGeoCoordinate(lat, lng)) continue;
      const icon = L.divIcon({
        className: 'hero-gis-hospital-marker',
        iconSize: [32, 20],
        iconAnchor: [16, 10],
        html: `<div style="padding:1px 4px;border-radius:4px;background:#fdf2f8;border:2px solid #be185d;color:#831843;font-size:9px;font-weight:800;text-align:center">MED</div>`
      });
      L.marker([lat, lng], { icon, zIndexOffset: 170 })
        .bindTooltip(
          `<div style="font-size:11px"><strong>${escapeHtml(
            String(p.name || 'Hospital')
          )}</strong><br/>${escapeHtml(String(p.type || 'Medical Care'))}${
            p.beds ? ` · ~${String(p.beds)} baseline beds` : ''
          }<br/>Static Healthcare Reference</div>`
        )
        .addTo(layer);
    }
  }, [gisData?.geojsonOverlays?.hospitals, gisLayers?.hospitals]);

  // 11. GIS Derived Hazard Reference Envelope Layer (Never presented as live disaster)
  useEffect(() => {
    const layer = hazardRefLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (
      !gisLayers?.hazards ||
      !gisData?.geojsonOverlays?.hazardReferenceEnvelopes?.features?.length
    ) {
      return;
    }

    L.geoJSON(
      gisData.geojsonOverlays.hazardReferenceEnvelopes as unknown as GeoJSON.GeoJsonObject,
      {
        style: () => ({
          color: '#b45309',
          weight: 2.5,
          dashArray: '8 5',
          fillColor: '#f59e0b',
          fillOpacity: 0.16
        }),
        onEachFeature: (feat, fLayer) => {
          const p = (feat.properties || {}) as Record<string, unknown>;
          fLayer.bindTooltip(
            `<div style="font-size:11px"><strong>${escapeHtml(
              String(p.name || 'Static Hazard Reference Envelope')
            )}</strong><br/>DERIVED STATIC REFERENCE ONLY (Not an official AP WRD / IMD warning)</div>`,
            { sticky: true }
          );
        }
      }
    ).addTo(layer);
  }, [gisData?.geojsonOverlays?.hazardReferenceEnvelopes, gisLayers?.hazards]);

  // 12. Historical / Selected-Window Incident Concentration Grid (Honors min sample guard)
  useEffect(() => {
    const layer = concentrationLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const conc = gisData?.analysis?.incidentConcentration;
    if (!gisLayers?.concentration || !conc?.sufficientData || !conc.bins.length) return;

    for (const bin of conc.bins) {
      if (!isValidGeoCoordinate(bin.centerLat, bin.centerLng)) continue;
      const radiusMeters = Math.min(600, 140 + bin.count * 55);
      L.circle([bin.centerLat, bin.centerLng], {
        radius: radiusMeters,
        color: bin.criticalCount > 0 ? '#991b1b' : '#b45309',
        weight: 1.5,
        fillColor: bin.criticalCount > 0 ? '#ef4444' : '#f59e0b',
        fillOpacity: 0.22
      })
        .bindTooltip(
          `<div style="font-size:11px"><strong>Concentration Cell (${bin.count} incidents)</strong><br/>${bin.criticalCount} critical/P1 · Selected window only (not future risk)</div>`
        )
        .addTo(layer);
    }
  }, [gisData?.analysis?.incidentConcentration, gisLayers?.concentration]);

  // 13. Geographic Coverage Gap Indicators (Straight-Line Proximity Check Only)
  useEffect(() => {
    const layer = coverageGapLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const cov = gisData?.analysis?.coverageAnalysis;
    if (!gisLayers?.coverageGaps || !cov?.limitedCoverageAreas?.length) return;

    for (const gap of cov.limitedCoverageAreas) {
      if (!isValidGeoCoordinate(gap.lat, gap.lng)) continue;
      L.circle([gap.lat, gap.lng], {
        radius: 320,
        color: '#6d28d9',
        weight: 2,
        dashArray: '4 4',
        fillColor: '#8b5cf6',
        fillOpacity: 0.14
      })
        .bindTooltip(
          `<div style="font-size:11px"><strong>Coverage Proximity Flag: ${escapeHtml(
            gap.referenceNumber
          )}</strong><br/>Nearest Station: ${formatStraightLineDistance(
            gap.nearestStationMeters
          )}<br/>Nearest Medical: ${formatStraightLineDistance(
            gap.nearestMedicalMeters
          )}</div>`
        )
        .addTo(layer);
    }
  }, [gisData?.analysis?.coverageAnalysis, gisLayers?.coverageGaps]);

  // 14. Area Selection Ring
  useEffect(() => {
    const layer = areaSelectLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!selectedArea || !isValidGeoCoordinate(selectedArea.lat, selectedArea.lng)) return;

    L.circle([selectedArea.lat, selectedArea.lng], {
      radius: selectedArea.radiusMeters,
      color: '#0f766e',
      weight: 2,
      dashArray: '6 4',
      fillColor: '#14b8a6',
      fillOpacity: 0.12
    })
      .bindTooltip(`Inspection radius: ${selectedArea.radiusMeters}m`)
      .addTo(layer);
  }, [selectedArea]);

  // 15. Optional Live Precipitation Radar (RainViewer, non-blocking offline degradation)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (radarTileLayerRef.current) {
      map.removeLayer(radarTileLayerRef.current);
      radarTileLayerRef.current = null;
    }

    if (!gisLayers?.weatherRadar) {
      setRadarStatus(null);
      return;
    }
    if (isOffline) {
      setRadarStatus('Radar unavailable offline');
      return;
    }

    let cancelled = false;
    setRadarStatus('Loading radar feed...');
    fetchRainViewerRadar()
      .then((feed) => {
        if (cancelled || !mapRef.current) return;
        const latest = feed.past[feed.past.length - 1];
        if (!latest?.path) {
          setRadarStatus('No recent radar frame');
          return;
        }
        const tileUrl = buildRadarTileUrl(feed.host, latest.path);
        const layer = L.tileLayer(tileUrl, { opacity: 0.45, zIndex: 5, maxZoom: 18 });
        layer.addTo(mapRef.current);
        radarTileLayerRef.current = layer;
        setRadarStatus(
          `Radar ${new Date(latest.time * 1000).toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
          })}`
        );
      })
      .catch(() => {
        if (!cancelled) setRadarStatus('Radar feed unreachable (non-blocking)');
      });

    return () => {
      cancelled = true;
    };
  }, [gisLayers?.weatherRadar, isOffline]);

  const handlePrecacheTiles = async () => {
    const centerLat = isValidGeoCoordinate(mapData.city.centerLat, mapData.city.centerLng)
      ? mapData.city.centerLat!
      : 16.9891;
    const centerLng = isValidGeoCoordinate(mapData.city.centerLat, mapData.city.centerLng)
      ? mapData.city.centerLng!
      : 82.2475;
    setCachingProgress('Caching...');
    const res = await precacheDistrictAreaTiles(
      centerLat,
      centerLng,
      BASEMAP_URLS[basemap].url,
      (done, total) => setCachingProgress(`${done}/${total}`)
    );
    setCachingProgress(`Cached ${res.cached}/${res.total}`);
    await refreshCachedCount();
    window.setTimeout(() => setCachingProgress(null), 3500);
  };

  return (
    <div
      className={`relative h-full w-full min-h-[540px] rounded-xl border border-slate-200 bg-slate-50 overflow-hidden ${
        areaSelectActive ? 'ring-2 ring-teal-500' : ''
      }`}
    >
      <div
        ref={containerRef}
        className={`h-full w-full min-h-[540px] z-0 ${
          areaSelectActive ? 'cursor-crosshair' : ''
        }`}
      />
      {areaSelectActive && (
        <div className="absolute top-3 left-14 z-[450] rounded-lg border border-teal-300 bg-teal-50/95 px-2.5 py-1 text-[11px] font-semibold text-teal-900 shadow-sm">
          Click anywhere on map to inspect area & nearby straight-line facilities
        </div>
      )}
      {radarStatus && (
        <div className="absolute top-12 right-3 z-[450] rounded border border-slate-300 bg-white/95 px-2 py-1 text-[11px] font-medium text-slate-700 shadow-sm">
          {radarStatus}
        </div>
      )}

      {/* Top-right Map Basemap & Offline Cache Controls */}
      <div className="absolute top-3 right-3 z-[450] flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-300 bg-white/95 px-2.5 py-1.5 shadow-sm text-xs">
        <label className="sr-only" htmlFor="city-map-basemap">
          Basemap layer
        </label>
        <select
          id="city-map-basemap"
          value={basemap}
          onChange={(e) => setBasemap(e.target.value as BasemapMode)}
          className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
        >
          {(Object.keys(BASEMAP_URLS) as BasemapMode[]).map((key) => (
            <option key={key} value={key}>
              {BASEMAP_URLS[key].label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={fitToJurisdiction}
          className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100"
        >
          Fit Jurisdiction
        </button>

        <button
          type="button"
          onClick={() => void handlePrecacheTiles()}
          disabled={isOffline || Boolean(cachingProgress)}
          className="rounded border border-blue-200 bg-blue-50 px-2 py-1 font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50"
          title="Download local map tiles into browser CacheStorage for offline use"
        >
          {cachingProgress || `Cache Tiles (${cachedTiles})`}
        </button>
      </div>

      {/* Bottom-left Legend & Status Pills */}
      <div className="absolute bottom-3 left-3 z-[450] max-w-md rounded-lg border border-slate-300 bg-white/95 px-3 py-2 shadow-sm text-[11px] text-slate-700 space-y-1">
        <div className="flex flex-wrap items-center gap-2 font-medium">
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded border border-red-700 bg-red-100 text-red-900 font-bold text-[10px]">
              CRIT ✓
            </span>
            Incident (Solid=Verified)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-dashed border-orange-600 bg-orange-50 text-orange-900 font-bold text-[9px]">
              E
            </span>
            Event (Raw Signal)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded border border-blue-700 bg-blue-50 text-blue-900 font-bold text-[10px]">
              PS
            </span>
            APSAC Station
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="px-1 rounded-full border border-emerald-700 bg-emerald-50 text-emerald-900 font-bold text-[9px]">
              LIVE
            </span>
            Field Unit
          </span>
        </div>
        <div className="text-[10px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>{mapData.city.boundaryNotice}</span>
          {isOffline && (
            <span className="font-semibold text-amber-700">
              Offline Map Mode ({cachedTiles} cached tiles + vector grid)
            </span>
          )}
        </div>
      </div>

      {/* Route Preview Banner if active */}
      {activeRoute && (
        <div className="absolute bottom-3 right-3 z-[450] max-w-xs rounded-lg border border-sky-300 bg-white/95 px-3 py-2 shadow-sm text-xs">
          <div className="font-semibold text-slate-900">
            Indicative Route: {activeRoute.result.vector.distanceLabel} (~
            {activeRoute.result.vector.etaMinutes} min)
          </div>
          <div className="text-[11px] text-slate-600">
            {activeRoute.result.source === 'offline-vector'
              ? `Offline straight-line bearing (${activeRoute.result.vector.compass}, ${activeRoute.result.vector.bearingDegrees} deg) — not street navigation`
              : activeRoute.result.source === 'osrm-cached'
                ? 'Cached road route preview (indicative only)'
                : 'OSRM road geometry preview (indicative only)'}
          </div>
        </div>
      )}
    </div>
  );
}
