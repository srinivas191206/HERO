'use client';

import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { User, Incident, DistrictSummary, PoliceStation, Facility } from '../../types';
import { matchApDistrict } from '../../utils/apDistricts';
import { extractReporterPhone, extractSosBreadcrumbs, hasCitizenStopSignal } from '../../utils/sosTrailUtils';
import {
  ComputedRouteResult,
  computeRescueRoute,
  createCachedTileLayer,
  getOfflineCachedTileCount,
  precacheDistrictAreaTiles
} from '../../utils/offlineMapUtils';
import { isValidWgs84Coordinate, clusterMapPoints, formatStraightLineDistance } from '../../utils/unifiedGeoUtils';
import { Download, MapPin, Maximize2, Minimize2, Navigation, PhoneCall, RadioTower, X } from 'lucide-react';

type BasemapKind = 'osm' | 'street' | 'satellite' | 'topo';
type OfficerWithCoords = User & { lat?: number; lng?: number };

interface LandmarkItem {
  id?: string;
  name: string;
  lat: number;
  lng: number;
  type?: string;
  kind?: 'station' | 'incident' | 'shelter' | 'landmark' | 'officer';
  desc?: string;
  levels?: number;
}

type SelectedEntityState =
  | { type: 'district'; data: DistrictSummary }
  | { type: 'officer'; data: OfficerWithCoords & { lat?: number; lng?: number } }
  | { type: 'incident'; data: Incident & { lat: number; lng: number } }
  | { type: 'landmark'; data: LandmarkItem };

const BASEMAP_URLS: Record<BasemapKind, { label: string; url: string }> = {
  osm: {
    label: 'OSM',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  },
  street: {
    label: 'Streets',
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
  },
  satellite: {
    label: 'Satellite',
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
  },
  topo: {
    label: 'Terrain',
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'
  }
};

interface RealLeafletMapProps {
  officers?: OfficerWithCoords[];
  incidents?: Incident[];
  districts?: DistrictSummary[];
  policeStations?: PoliceStation[];
  facilities?: Facility[];
  selectedStationId?: string | null;
  onSelectStation?: (stationId: string) => void;
  showPoliceStationBoundaries?: boolean;
  stationFilterDistrictId?: string | null;
  currentOfficerLocation?: { lat: number; lng: number; heading: number; isReal?: boolean } | null;
  districtCenter?: { lat: number; lng: number } | null;
  onDispatchOfficer?: (officerId: string, incidentId: string) => void;
  selectedIncidentId?: string | null;
  onSelectIncident?: (incidentId: string | null) => void;
  onOpenDistrictHub?: (districtId: string) => void;
  onOpenIncident?: (incident: Incident) => void;
  onInspectIn3D?: (target: {
    id?: string;
    name: string;
    lat: number;
    lng: number;
    kind: 'station' | 'incident' | 'shelter' | 'landmark' | 'officer';
    description?: string;
    levels?: number;
  }) => void;
  isCommandCenter?: boolean;
  strictRealCoordinates?: boolean;
  showApDistrictGeoJson?: boolean;
  defaultBasemap?: BasemapKind;
  isExpandable?: boolean;
  showOfflineDownload?: boolean;
  navigationTarget?: {
    id?: string;
    lat: number;
    lng: number;
    label: string;
    phone?: string | null;
    originLat?: number | null;
    originLng?: number | null;
    originLabel?: string | null;
  } | null;
  // 2D/3D Camera synchronization
  onCameraChange?: (camera: { lat: number; lng: number; zoom: number; heading?: number; pitch?: number }) => void;
  cameraFrom2D?: { lat: number; lng: number; zoom: number; heading?: number; pitch?: number } | null;
}

export default function RealLeafletMap({
  officers = [],
  incidents = [],
  districts = [],
  policeStations = [],
  facilities = [],
  selectedStationId = null,
  onSelectStation,
  showPoliceStationBoundaries = false,
  stationFilterDistrictId = null,
  currentOfficerLocation = null,
  districtCenter = null,
  onDispatchOfficer,
  selectedIncidentId = null,
  onSelectIncident,
  onOpenDistrictHub,
  onOpenIncident,
  onInspectIn3D,
  isCommandCenter = false,
  // Default strict: never invent a position for an officer or incident
  // without GPS. Demo/seed views must opt out explicitly.
  strictRealCoordinates = true,
  showApDistrictGeoJson = false,
  defaultBasemap = 'osm',
  isExpandable = false,
  showOfflineDownload = false,
  navigationTarget = null,
  // 2D/3D Camera synchronization
  onCameraChange,
  cameraFrom2D
}: RealLeafletMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const geojsonLayerRef = useRef<L.LayerGroup | null>(null);
  const offlineRoadLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);
  const hasCenteredRef = useRef<boolean>(false);

  // Camera sync debouncing for 2D/3D synchronization
  const lastCameraSyncRef = useRef<number>(0);
  const CAMERA_SYNC_DEBOUNCE_MS = 300;

  const [basemap, setBasemap] = useState<BasemapKind>(defaultBasemap);
  const [apGeoJson, setApGeoJson] = useState<GeoJSON.GeoJsonObject | null>(null);
  const [stationGeoJson, setStationGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [bundledRoadsGeoJson, setBundledRoadsGeoJson] = useState<GeoJSON.GeoJsonObject | null>(null);
  const stationBoundaryLayerRef = useRef<L.LayerGroup | null>(null);
  const [cachedTileCount, setCachedTileCount] = useState<number>(0);
  const [downloadProgress, setDownloadProgress] = useState<string | null>(null);
  const [activeRoute, setActiveRoute] = useState<ComputedRouteResult | null>(null);
  const [dismissedRouteKey, setDismissedRouteKey] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [selectedEntity, setSelectedEntity] = useState<SelectedEntityState | null>(null);

  const landmarks: LandmarkItem[] = [
    { name: 'Visakhapatnam Railway Station', lat: 17.7289, lng: 83.2980, type: 'transit', desc: 'Central Transit Hub' },
    { name: 'Command HQ', lat: 17.8167, lng: 83.3426, type: 'hq', desc: 'HQ Base Operations' },
    { name: 'District Police Office', lat: 17.8170, lng: 83.3430, type: 'police', desc: 'Superintendent Office' },
    { name: 'Government General Hospital', lat: 17.7770, lng: 83.3220, type: 'medical', desc: 'Critical Trauma Care Center' },
    { name: 'Coastal Outpost', lat: 17.8200, lng: 83.3500, type: 'hq', desc: 'Coastal Landmark Outpost' },
  ];

  // Fetch local AP 28-district boundary & bundled road GeoJSON for offline spatial fallback
  useEffect(() => {
    if ((!showApDistrictGeoJson && !showOfflineDownload) || apGeoJson) return;
    let active = true;
    fetch('/gis-3d/data/ap_districts.geojson')
      .then(r => (r.ok ? r.json() : null))
      .then((gj: GeoJSON.GeoJsonObject | null) => {
        if (active && gj) setApGeoJson(gj);
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [showApDistrictGeoJson, showOfflineDownload, apGeoJson]);

  useEffect(() => {
    if (!showOfflineDownload || bundledRoadsGeoJson) return;
    let active = true;
    fetch('/gis-3d/data/unified_roads.geojson')
      .then(r => (r.ok ? r.json() : null))
      .then((gj: GeoJSON.GeoJsonObject | null) => {
        if (active && gj) setBundledRoadsGeoJson(gj);
      })
      .catch(() => { });
    getOfflineCachedTileCount().then(cnt => {
      if (active) setCachedTileCount(cnt);
    });
    return () => {
      active = false;
    };
  }, [showOfflineDownload, bundledRoadsGeoJson]);

  useEffect(() => {
    if (!showPoliceStationBoundaries || stationGeoJson) return;
    let active = true;
    fetch('/gis-3d/data/ap_police_stations.geojson')
      .then(r => (r.ok ? r.json() : null))
      .then((gj: GeoJSON.FeatureCollection | null) => {
        if (active && gj) setStationGeoJson(gj);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [showPoliceStationBoundaries, stationGeoJson]);

  // Initialize Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = districtCenter
      ? [districtCenter.lat, districtCenter.lng]
      : districts.length > 0 || showApDistrictGeoJson
        ? [15.95, 80.35]
        : [17.6868, 83.2185];
    const initialZoom = districtCenter ? 13 : districts.length > 0 || showApDistrictGeoJson ? 6 : 14;

    const map = L.map(mapContainerRef.current, {
      zoomControl: true,
      attributionControl: false
    }).setView(initialCenter, initialZoom);

    // Offline tactical grid layer underneath online tiles so map remains legible without internet
    const OfflineGridLayer = L.GridLayer.extend({
      createTile: function (coords: L.Coords) {
        const tile = document.createElement('canvas');
        const size = this.getTileSize();
        tile.width = size.x;
        tile.height = size.y;
        const ctx = tile.getContext('2d');
        if (ctx) {
          ctx.fillStyle = defaultBasemap === 'satellite' ? '#0B1930' : '#F1F5F9';
          ctx.fillRect(0, 0, size.x, size.y);
          ctx.strokeStyle = defaultBasemap === 'satellite' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(2, 132, 199, 0.12)';
          ctx.lineWidth = 1;
          ctx.strokeRect(0, 0, size.x, size.y);
          ctx.fillStyle = defaultBasemap === 'satellite' ? 'rgba(148, 163, 184, 0.35)' : 'rgba(100, 116, 139, 0.35)';
          ctx.font = '10px monospace';
          ctx.fillText(`Z${coords.z} (${coords.x},${coords.y})`, 8, 16);
        }
        return tile;
      }
    }) as unknown as new (opts: L.GridLayerOptions) => L.GridLayer;
    new OfflineGridLayer({ zIndex: 0 }).addTo(map);

    baseLayerRef.current = createCachedTileLayer(L, BASEMAP_URLS[defaultBasemap].url, {
      maxZoom: 19,
      zIndex: 1
    }).addTo(map);

    geojsonLayerRef.current = L.layerGroup().addTo(map);
    stationBoundaryLayerRef.current = L.layerGroup().addTo(map);
    offlineRoadLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    markerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    // Set up camera sync handlers for 2D/3D synchronization
    const handleMapMoveOrZoom = () => {
      const currentMap = mapRef.current;
      if (!currentMap) return;
      const center = currentMap.getCenter();
      const currentZoom = currentMap.getZoom();
      const now = Date.now();
      if (now - lastCameraSyncRef.current >= CAMERA_SYNC_DEBOUNCE_MS) {
        lastCameraSyncRef.current = now;
        onCameraChange?.({
          lat: center.lat,
          lng: center.lng,
          zoom: currentZoom,
          heading: 0,
          pitch: -58
        });
      }
    };

    map.on('moveend', handleMapMoveOrZoom);
    map.on('zoomend', handleMapMoveOrZoom);

    if (!strictRealCoordinates) {
      landmarks.forEach(lm => {
        const hqIcon = L.divIcon({
          className: 'custom-div-icon',
          html: `
            <div class="relative flex items-center justify-center">
              <span class="absolute inline-flex h-10 w-10 rounded-full bg-sky-400 opacity-20 animate-ping"></span>
              <div class="w-6 h-6 rounded-lg bg-sky-600 border border-white text-white flex items-center justify-center shadow-md">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5"><path d="M4.75 9.75h14.5m-14.5 4.5h14.5M12 4.75v14.5"/></svg>
              </div>
            </div>
          `,
          iconSize: [24, 24],
          iconAnchor: [12, 12]
        });

        const genericIcon = L.divIcon({
          className: 'custom-div-icon',
          html: `
            <div class="relative flex items-center justify-center">
              <div class="w-4 h-4 rounded-full bg-slate-650 border border-slate-300 shadow-md"></div>
            </div>
          `,
          iconSize: [16, 16],
          iconAnchor: [8, 8]
        });

        const marker = L.marker([lm.lat, lm.lng], {
          icon: lm.type === 'hq' ? hqIcon : genericIcon
        }).addTo(map);

        marker.on('click', () => {
          setSelectedEntity({ type: 'landmark', data: lm });
        });
      });
    }

    return () => {
      if (mapRef.current) {
        mapRef.current.off('moveend', handleMapMoveOrZoom);
        mapRef.current.off('zoomend', handleMapMoveOrZoom);
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Receive camera updates from 3D viewer and sync 2D map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraFrom2D) return;

    const { lat, lng, zoom, heading = 0, pitch = -58 } = cameraFrom2D;
    if (isValidWgs84Coordinate(lat, lng)) {
      map.setView([lat, lng], zoom, { animate: true, duration: 1.0 });
    }
  }, [cameraFrom2D]);

  // Swap basemap when user selects a different layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
    }
    baseLayerRef.current = createCachedTileLayer(L, BASEMAP_URLS[basemap].url, {
      maxZoom: 19,
      zIndex: 1
    }).addTo(map);
  }, [basemap]);

  // Draw bundled offline road GeoJSON underlay
  useEffect(() => {
    const group = offlineRoadLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!bundledRoadsGeoJson) return;

    L.geoJSON(bundledRoadsGeoJson, {
      style: {
        color: '#64748b',
        weight: 1.5,
        opacity: 0.55
      }
    }).addTo(group);
  }, [bundledRoadsGeoJson]);

  // Draw rescue route directions polyline + metrics (online OSRM or offline compass/vector)
  useEffect(() => {
    const group = routeLayerRef.current;
    const map = mapRef.current;
    if (!group) return;
    group.clearLayers();

    if (!navigationTarget) {
      setActiveRoute(null);
      return;
    }

    const originLat = navigationTarget.originLat ?? currentOfficerLocation?.lat ?? districtCenter?.lat ?? 16.7106;
    const originLng = navigationTarget.originLng ?? currentOfficerLocation?.lng ?? districtCenter?.lng ?? 81.0952;
    let active = true;

    computeRescueRoute(
      originLat,
      originLng,
      navigationTarget.lat,
      navigationTarget.lng,
      navigationTarget.id || 'sos'
    ).then(result => {
      if (!active || !routeLayerRef.current) return;
      setActiveRoute(result);

      const originMarker = L.circleMarker([originLat, originLng], {
        radius: 8,
        color: '#ffffff',
        weight: 2,
        fillColor: '#0284c7',
        fillOpacity: 0.95
      }).addTo(routeLayerRef.current);
      originMarker.bindTooltip(`PATROL START: ${navigationTarget.originLabel || 'Assigned Unit'}`, { permanent: false });

      const routeLine = L.polyline(result.points, {
        color: result.source === 'offline-vector' ? '#f59e0b' : '#0284c7',
        weight: 5,
        opacity: 0.9,
        dashArray: result.source === 'offline-vector' ? '8, 8' : undefined
      }).addTo(routeLayerRef.current);

      const destMarker = L.circleMarker([navigationTarget.lat, navigationTarget.lng], {
        radius: 10,
        color: '#ffffff',
        weight: 2,
        fillColor: '#dc2626',
        fillOpacity: 0.95
      }).addTo(routeLayerRef.current);
      destMarker.bindTooltip(`RESCUE TARGET: ${navigationTarget.label}`, { permanent: false });

      if (map && result.points.length >= 2) {
        map.fitBounds(routeLine.getBounds(), { padding: [45, 45], maxZoom: 16 });
      }
    });

    return () => {
      active = false;
    };
  }, [
    navigationTarget?.id,
    navigationTarget?.lat,
    navigationTarget?.lng,
    navigationTarget?.label,
    navigationTarget?.originLat,
    navigationTarget?.originLng,
    navigationTarget?.originLabel,
    currentOfficerLocation?.lat,
    currentOfficerLocation?.lng,
    districtCenter?.lat,
    districtCenter?.lng
  ]);

  // Trigger Leaflet resize calculation after fullscreen expand/collapse
  useEffect(() => {
    const timer = setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 120);
    return () => clearTimeout(timer);
  }, [isExpanded]);

  // Draw real Andhra Pradesh GeoJSON district boundaries
  useEffect(() => {
    const group = geojsonLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!apGeoJson) return;

    const layer = L.geoJSON(apGeoJson, {
      style: feature => {
        const props = feature?.properties as { district?: string } | undefined;
        const gjName = props?.district;
        const matchedProv = districts.find(
          d => matchApDistrict(d.name)?.district === gjName || matchApDistrict(d.code)?.district === gjName
        );
        if (matchedProv) {
          const isOnline = matchedProv.status === 'online';
          const hasSos = matchedProv.sosCount > 0 || matchedProv.p1Count > 0;
          return {
            color: hasSos ? '#ef4444' : isOnline ? '#34d399' : '#fbbf24',
            weight: 1.8,
            fillColor: hasSos ? '#ef4444' : isOnline ? '#0ea5e9' : '#f59e0b',
            fillOpacity: basemap === 'satellite' ? 0.34 : 0.24
          };
        }
        return {
          color: basemap === 'satellite' ? '#7dd3fc' : '#0284c7',
          weight: 1.1,
          fillColor: basemap === 'satellite' ? '#1e3a8a' : '#38bdf8',
          fillOpacity: basemap === 'satellite' ? 0.22 : 0.1
        };
      },
      onEachFeature: (feature, polyLayer) => {
        const props = feature?.properties as { district?: string } | undefined;
        const gjName = props?.district;
        if (!gjName) return;
        const matchedProv = districts.find(
          d => matchApDistrict(d.name)?.district === gjName || matchApDistrict(d.code)?.district === gjName
        );
        const label = matchedProv
          ? `${matchedProv.name} (${matchedProv.code}) • ${matchedProv.status === 'online'
            ? 'Cloud Synced'
            : matchedProv.status === 'provisioning'
              ? 'Provisioning'
              : 'Local / Offline'
          }`
          : `${gjName} • Unprovisioned District`;
        polyLayer.bindTooltip(label, { sticky: true });
        if (matchedProv) {
          polyLayer.on('click', () => {
            setSelectedEntity({ type: 'district', data: matchedProv });
          });
        }
      }
    });
    layer.addTo(group);
  }, [apGeoJson, districts, basemap]);

  // Draw offline APSAC Police Station Jurisdiction Boundaries
  useEffect(() => {
    const group = stationBoundaryLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showPoliceStationBoundaries || !stationGeoJson) return;

    const filteredFeatures = stationGeoJson.features.filter(f => {
      const p = (f.properties || {}) as { id?: string; districtId?: string };
      if (selectedStationId && stationFilterDistrictId) {
        return p.districtId === stationFilterDistrictId || p.id === selectedStationId;
      }
      if (selectedStationId) return p.id === selectedStationId;
      if (stationFilterDistrictId) return p.districtId === stationFilterDistrictId;
      return false;
    });

    if (filteredFeatures.length === 0) return;

    L.geoJSON(
      { type: 'FeatureCollection', features: filteredFeatures } as GeoJSON.GeoJsonObject,
      {
        style: f => {
          const p = (f?.properties || {}) as { id?: string };
          const isSelected = Boolean(selectedStationId && p.id === selectedStationId);
          return {
            color: isSelected ? '#0B2348' : '#1d4ed8',
            weight: isSelected ? 2.8 : 1.2,
            dashArray: isSelected ? undefined : '4, 4',
            fillColor: isSelected ? '#0ea5e9' : '#3b82f6',
            fillOpacity: isSelected ? 0.22 : 0.08
          };
        },
        onEachFeature: (f, polyLayer) => {
          const p = (f.properties || {}) as { id?: string; name?: string; circleName?: string };
          if (p.name) {
            polyLayer.bindTooltip(`${p.name} PS${p.circleName ? ` (${p.circleName})` : ''}`, { sticky: true });
          }
          if (p.id && onSelectStation) {
            polyLayer.on('click', () => onSelectStation(p.id!));
          }
        }
      }
    ).addTo(group);
  }, [showPoliceStationBoundaries, stationGeoJson, stationFilterDistrictId, selectedStationId, onSelectStation]);

  // Fly to district center when switching single-district view
  const distLatVal = districtCenter?.lat;
  const distLngVal = districtCenter?.lng;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || distLatVal == null || distLngVal == null) return;
    map.setView([distLatVal, distLngVal], 13);
    hasCenteredRef.current = false;
  }, [distLatVal, distLngVal]);

  // Focus map when an incident is selected
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedIncidentId) return;
    const inc = incidents.find(i => i.id === selectedIncidentId);
    if (inc?.locationLat != null && inc?.locationLng != null) {
      map.flyTo([inc.locationLat, inc.locationLng], 15, { duration: 0.6 });
    }
  }, [selectedIncidentId, incidents]);

  // Auto-fit bounds across real entities once
  useEffect(() => {
    const map = mapRef.current;
    if (!map || hasCenteredRef.current) return;

    const points: L.LatLngExpression[] = [];

    if (districts.length > 0) {
      districts.forEach(d => {
        if (d.centerLat != null && d.centerLng != null) {
          points.push([d.centerLat, d.centerLng]);
        }
      });
    }

    officers.forEach(off => {
      if (off.status !== 'Offline') {
        const offLat = off.location?.latitude ?? off.lat;
        const offLng = off.location?.longitude ?? off.lng;
        if (offLat != null && offLng != null) {
          points.push([offLat, offLng]);
        }
      }
    });

    incidents.forEach(inc => {
      if (inc.locationLat != null && inc.locationLng != null) {
        points.push([inc.locationLat, inc.locationLng]);
      }
    });

    if (currentOfficerLocation && currentOfficerLocation.isReal) {
      points.push([currentOfficerLocation.lat, currentOfficerLocation.lng]);
    }

    if (points.length > 0) {
      try {
        if (points.length === 1) {
          map.setView(points[0], districts.length > 0 ? 8 : 14);
        } else {
          const bounds = L.latLngBounds(points);
          map.fitBounds(bounds, {
            padding: [42, 42],
            maxZoom: districts.length > 0 ? 8 : 15
          });
        }
        hasCenteredRef.current = true;
      } catch (err) {
        console.warn('Failed to center map bounds:', err);
      }
    }
  }, [districts, officers, incidents, currentOfficerLocation]);

  // Update dynamic markers (districts, real incidents, real officers, self location)
  useEffect(() => {
    const map = mapRef.current;
    const markerGroup = markerGroupRef.current;
    if (!map || !markerGroup) return;

    markerGroup.clearLayers();

    const fallbackLat = districtCenter?.lat ?? 17.6868;
    const fallbackLng = districtCenter?.lng ?? 83.2185;

    districts.forEach(dist => {
      if (dist.centerLat == null || dist.centerLng == null) return;
      const isSynced = dist.status === 'online';
      const hasAlert = dist.sosCount > 0 || dist.p1Count > 0;
      const isProvisioning = dist.status === 'provisioning';
      const dotColor = isSynced ? '#10b981' : isProvisioning ? '#f59e0b' : '#f97316';
      const ringColor = hasAlert ? '#ef4444' : dotColor;

      const distIcon = L.divIcon({
        className: 'custom-div-icon',
        html: `
          <div class="relative flex flex-col items-center justify-center">
            ${hasAlert || isSynced ? `<span class="absolute inline-flex h-8 w-8 rounded-full opacity-35 animate-ping" style="background:${ringColor}"></span>` : ''}
            <div class="w-6 h-6 rounded-full border-2 border-white shadow-lg flex items-center justify-center text-[8px] font-black text-white" style="background:${dotColor}">
              ${dist.code.slice(0, 3)}
            </div>
            <div class="mt-0.5 px-1.5 py-0.5 bg-slate-950/85 border border-slate-700 rounded text-[8px] font-bold text-white whitespace-nowrap shadow">
              ${dist.code}
            </div>
          </div>
        `,
        iconSize: [38, 38],
        iconAnchor: [19, 19]
      });

      const marker = L.marker([dist.centerLat, dist.centerLng], { icon: distIcon }).addTo(markerGroup);
      marker.on('click', () => {
        setSelectedEntity({ type: 'district', data: dist });
      });
    });

    incidents.forEach(inc => {
      const hasValidCoords = isValidWgs84Coordinate(inc.locationLat, inc.locationLng);
      if (strictRealCoordinates && !hasValidCoords) {
        return;
      }
      const indexSeed = parseInt(inc.id.replace(/\D/g, ''), 10) || 0;
      // Only use fallback if NOT in strict mode and coords are invalid
      const incLat = hasValidCoords ? inc.locationLat! : (fallbackLat + (indexSeed % 5) * 0.004 - 0.008);
      const incLng = hasValidCoords ? inc.locationLng! : (fallbackLng + (indexSeed % 7) * 0.004 - 0.01);

      const isP1 = inc.priority === 'P1';

      const icon = L.divIcon({
        className: 'custom-div-icon',
        html: `
          <div class="relative flex items-center justify-center">
            ${isP1 ? '<span class="absolute inline-flex h-12 w-12 rounded-full bg-red-500 opacity-40 animate-ping"></span>' : ''}
            <div class="flex items-center justify-center w-6 h-6 rounded-lg ${isP1 ? 'bg-red-600' : 'bg-amber-500'} text-white shadow-lg border-2 border-white">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
            </div>
          </div>
        `,
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });

      const marker = L.marker([incLat, incLng], { icon }).addTo(markerGroup);
      marker.on('click', () => {
        setSelectedEntity({ type: 'incident', data: { ...inc, lat: incLat, lng: incLng } });
        if (onSelectIncident) {
          onSelectIncident(inc.id);
        }
      });

      // Render live 30-second SOS GPS breadcrumb trail polyline & historical waypoints
      // Render chronological SOS GPS breadcrumb trail polyline & labeled waypoints (A -> B -> C)
      const breadcrumbs = extractSosBreadcrumbs(inc);
      if (breadcrumbs.length >= 2) {
        const trailCoords: L.LatLngExpression[] = breadcrumbs.map(p => [p.lat, p.lng]);
        L.polyline(trailCoords, {
          color: inc.id === selectedIncidentId ? '#0284c7' : '#dc2626',
          weight: inc.id === selectedIncidentId ? 4 : 2.5,
          opacity: 0.85,
          dashArray: '6 5'
        }).addTo(markerGroup);

        breadcrumbs.forEach((pt, idx) => {
          const isLatest = idx === breadcrumbs.length - 1;
          const label = idx < 26 ? String.fromCharCode(65 + idx) : `${idx + 1}`;
          const waypointIcon = L.divIcon({
            className: 'hero-sos-waypoint',
            html: `<div style="width:${isLatest ? 20 : 17}px;height:${isLatest ? 20 : 17}px;border-radius:9999px;background:${isLatest ? '#dc2626' : idx === 0 ? '#0284c7' : '#ef4444'};color:#fff;font-size:10px;font-weight:900;display:flex;align-items:center;justify-content:center;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.4);">${label}</div>`,
            iconSize: [isLatest ? 20 : 17, isLatest ? 20 : 17],
            iconAnchor: [isLatest ? 10 : 8, isLatest ? 10 : 8]
          });
          L.marker([pt.lat, pt.lng], { icon: waypointIcon })
            .bindTooltip(
              `${inc.title} • Point ${label} (${new Date(pt.timestamp).toLocaleTimeString()})`,
              { sticky: true }
            )
            .addTo(markerGroup);
        });
      }
    });

    officers.forEach(off => {
      const locLat = off.location?.latitude ?? off.lat;
      const locLng = off.location?.longitude ?? off.lng;
      const hasValidCoords = isValidWgs84Coordinate(locLat, locLng);
      if (strictRealCoordinates && !hasValidCoords) {
        return;
      }

      const seed = parseInt(off.badgeNumber.replace(/\D/g, ''), 10) || 1;
      // Only use fallback if NOT in strict mode and coords are invalid
      const offLat = hasValidCoords ? locLat! : (fallbackLat + (seed % 4) * 0.004 - 0.006);
      const offLng = hasValidCoords ? locLng! : (fallbackLng + (seed % 6) * 0.004 - 0.008);

      const isOnline = off.status !== 'Offline';
      const isEmergency = off.status === 'Emergency';

      const icon = L.divIcon({
        className: 'custom-div-icon',
        html: `
          <div class="relative flex flex-col items-center justify-center">
            ${isEmergency ? '<span class="absolute inline-flex h-10 w-10 rounded-full bg-red-400 opacity-60 animate-ping"></span>' : ''}
            <div class="w-4 h-4 rounded-full ${isEmergency ? 'bg-red-500' : isOnline ? 'bg-emerald-500' : 'bg-slate-400'} border-2 border-white shadow-md flex items-center justify-center">
              <div class="w-1.5 h-1.5 rounded-full bg-white"></div>
            </div>
            <div class="mt-0.5 px-1 bg-slate-950/80 rounded border border-slate-800 text-[8px] text-white font-bold font-sans tracking-tight whitespace-nowrap shadow">
              ${off.badgeNumber || off.name}
            </div>
          </div>
        `,
        iconSize: [36, 36],
        iconAnchor: [18, 18]
      });

      const marker = L.marker([offLat, offLng], { icon }).addTo(markerGroup);
      marker.on('click', () => {
        setSelectedEntity({ type: 'officer', data: { ...off, lat: offLat, lng: offLng } });
      });
    });

    if (!strictRealCoordinates && districtCenter?.lat != null && districtCenter?.lng != null) {
      const tacticalSites: LandmarkItem[] = [
        { id: 'dpo-hq', name: 'District Police Office (DPO)', lat: districtCenter.lat, lng: districtCenter.lng, kind: 'station', desc: 'Superintendent HQ & 3D Command Post', levels: 4 },
        { id: 'town-ps', name: 'Town Quick-Response Station', lat: districtCenter.lat + 0.0042, lng: districtCenter.lng - 0.0038, kind: 'station', desc: 'Sector Tactical Police Station', levels: 3 },
        { id: 'relief-shelter', name: 'Central Disaster Relief Shelter', lat: districtCenter.lat - 0.0035, lng: districtCenter.lng + 0.0048, kind: 'shelter', desc: 'APSDMA Evacuation & Relief Building', levels: 3 }
      ];
      tacticalSites.forEach(site => {
        const badgeBg = site.kind === 'station' ? 'bg-indigo-600' : 'bg-emerald-600';
        const siteIcon = L.divIcon({
          className: 'custom-div-icon',
          html: `
            <div class="relative flex flex-col items-center justify-center">
              <div class="w-6 h-6 rounded-lg ${badgeBg} border-2 border-white shadow-md flex items-center justify-center text-white text-[9px] font-black">
                ${site.kind === 'station' ? 'PS' : 'SH'}
              </div>
            </div>
          `,
          iconSize: [24, 24],
          iconAnchor: [12, 12]
        });
        const m = L.marker([site.lat, site.lng], { icon: siteIcon }).addTo(markerGroup);
        m.on('click', () => {
          setSelectedEntity({ type: 'landmark', data: site });
        });
      });
    }

    // The device's own position is explicitly supplied, not invented,
    // so it shows even in strict mode.
    if (currentOfficerLocation) {
      const icon = L.divIcon({
        className: 'custom-div-icon',
        html: `
          <div class="relative flex items-center justify-center">
            <span class="absolute inline-flex h-10 w-10 rounded-full bg-sky-400 opacity-50 animate-ping"></span>
            <div class="w-5 h-5 rounded-full bg-sky-600 border-2 border-white shadow-md flex items-center justify-center">
              <svg class="w-2.5 h-2.5 text-white" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>
            </div>
          </div>
        `,
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });

      const marker = L.marker([currentOfficerLocation.lat, currentOfficerLocation.lng], { icon }).addTo(markerGroup);
      marker.on('click', () => {
        setSelectedEntity({
          type: 'officer',
          data: {
            id: 'local-client',
            name: 'YOU (Patrol Node)',
            badgeNumber: 'Local Client',
            role: 'officer',
            status: 'Available',
            battery: 100,
            teamId: null,
            lat: currentOfficerLocation.lat,
            lng: currentOfficerLocation.lng
          }
        });
      });
    }

    // Police Station markers (from offline APSAC + District-created directory)
    policeStations.forEach(st => {
      if (!Number.isFinite(st.lat) || !Number.isFinite(st.lng)) return;
      const isSelected = selectedStationId === st.id;
      const hasAlerts = (st.activeIncidentCount || 0) > 0;
      const stIcon = L.divIcon({
        className: 'custom-div-icon',
        html: `
          <div class="relative flex flex-col items-center">
            <div class="w-5 h-5 rounded-md ${isSelected ? 'bg-[#0B2348] scale-110 ring-2 ring-sky-400' : hasAlerts ? 'bg-red-600' : 'bg-[#1557A6]'} border border-white text-white flex items-center justify-center shadow text-[8px] font-black">
              PS
            </div>
          </div>
        `,
        iconSize: [20, 20],
        iconAnchor: [10, 10]
      });
      const marker = L.marker([st.lat, st.lng], { icon: stIcon }).addTo(markerGroup);
      marker.bindTooltip(`${st.name} PS • ${st.circleName || 'Circle'}`, { direction: 'top' });
      marker.on('click', () => {
        setSelectedEntity({
          type: 'landmark',
          data: {
            id: st.id,
            name: `${st.name} Police Station`,
            lat: st.lat,
            lng: st.lng,
            kind: 'station',
            desc: `${st.circleName ? `Circle: ${st.circleName} • ` : ''}${st.phoneNo ? `Tel: ${st.phoneNo}` : 'Jurisdiction Node'}`
          }
        });
        if (onSelectStation) onSelectStation(st.id);
      });
    });

    // Facility markers (Police / CRPF / Rescue / Medical)
    facilities.forEach(fac => {
      if (fac.lat == null || fac.lng == null || !Number.isFinite(fac.lat) || !Number.isFinite(fac.lng)) return;
      const badgeColors: Record<Facility['category'], { bg: string; tag: string }> = {
        police: { bg: '#1e3a8a', tag: 'POL' },
        crpf: { bg: '#6d28d9', tag: 'CRPF' },
        rescue: { bg: '#ea580c', tag: 'RES' },
        medical: { bg: '#059669', tag: 'MED' }
      };
      const cfg = badgeColors[fac.category] || { bg: '#334155', tag: 'FAC' };
      const facIcon = L.divIcon({
        className: 'custom-div-icon',
        html: `<div class="px-1 py-0.5 rounded text-[8px] font-black text-white border border-white shadow" style="background:${cfg.bg}">${cfg.tag}</div>`,
        iconSize: [26, 16],
        iconAnchor: [13, 8]
      });
      const marker = L.marker([fac.lat, fac.lng], { icon: facIcon }).addTo(markerGroup);
      marker.bindTooltip(`${fac.name} (${fac.availableCount}/${fac.totalCapacity || fac.personnelCount})`, { direction: 'top' });
      marker.on('click', () => {
        setSelectedEntity({
          type: 'landmark',
          data: {
            id: fac.id,
            name: fac.name,
            lat: fac.lat!,
            lng: fac.lng!,
            kind: fac.category === 'medical' ? 'shelter' : 'station',
            desc: `${fac.category.toUpperCase()} (${fac.subType}) • Avail: ${fac.availableCount}/${fac.totalCapacity} • Personnel: ${fac.personnelCount}`
          }
        });
      });
    });
  }, [districts, officers, incidents, policeStations, facilities, selectedStationId, onSelectStation, currentOfficerLocation, districtCenter, strictRealCoordinates, onSelectIncident, selectedIncidentId]);

  const syncedCount = districts.filter(d => d.status === 'online').length;
  const offlineCount = districts.filter(d => d.status !== 'online').length;
  const activeIncidentsWithCoords = incidents.filter(
    i => i.status !== 'Closed' && i.status !== 'Resolved' && i.locationLat != null && i.locationLng != null
  ).length;
  const totalActiveIncidents = incidents.filter(i => i.status !== 'Closed' && i.status !== 'Resolved').length;
  // In strict mode these get no pin; surface the count so a missing
  // marker reads as "no GPS", not "nothing there".
  const unmappedCount = strictRealCoordinates
    ? incidents.filter(i => i.locationLat == null || i.locationLng == null).length +
      officers.filter(
        o => !((o.location?.latitude != null && o.location?.longitude != null) || (o.lat != null && o.lng != null))
      ).length
    : 0;

  const wrapperClass = isExpanded
    ? 'fixed inset-4 z-[9999] bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col'
    : 'relative w-full h-full bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col';

  return (
    <div className={wrapperClass}>
      {selectedEntity && (
        <div className="absolute bottom-4 left-4 z-[1000] bg-white/95 border border-slate-200 text-slate-800 rounded-2xl shadow-2xl p-4 w-72 max-w-[calc(100%-32px)] font-mono text-xs flex flex-col justify-between gap-2.5 backdrop-blur-md">
          <div className="flex justify-between items-start border-b border-slate-200 pb-2 gap-2">
            <div className="min-w-0">
              <span className="text-[9px] text-slate-500 font-extrabold uppercase tracking-wider block">
                {selectedEntity.type} Information
              </span>
              <h4 className="text-sm font-black text-slate-800 uppercase tracking-tight truncate mt-0.5 font-sans">
                {selectedEntity.type === 'district' && `${selectedEntity.data.name} (${selectedEntity.data.code})`}
                {selectedEntity.type === 'officer' && selectedEntity.data.name}
                {selectedEntity.type === 'incident' && selectedEntity.data.title}
                {selectedEntity.type === 'landmark' && selectedEntity.data.name}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setSelectedEntity(null)}
              aria-label="Close map entity popover"
              className="text-slate-400 hover:text-slate-800 p-1 hover:bg-slate-100 rounded transition font-sans font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>

          <div className="space-y-1.5 text-slate-600 text-[11px]">
            {selectedEntity.type === 'district' && (
              <>
                <div className="flex justify-between">
                  <span>STATUS:</span>
                  <span
                    className={`font-bold uppercase ${selectedEntity.data.status === 'online' ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                  >
                    {selectedEntity.data.status === 'online'
                      ? 'Cloud Synced'
                      : selectedEntity.data.status === 'provisioning'
                        ? 'Provisioning'
                        : 'Local / Offline'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>OFFICERS:</span>
                  <span className="font-bold text-slate-800">
                    {selectedEntity.data.onlineOfficers}/{selectedEntity.data.totalOfficers}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>INCIDENTS / SOS:</span>
                  <span className="font-bold text-red-600">
                    {selectedEntity.data.activeIncidents} ({selectedEntity.data.sosCount} SOS)
                  </span>
                </div>
                <div className="flex justify-between text-[10px] text-slate-400 border-t border-slate-200 pt-1.5">
                  <span>LAST SYNC:</span>
                  <span>
                    {selectedEntity.data.lastSyncAt
                      ? new Date(selectedEntity.data.lastSyncAt).toLocaleTimeString()
                      : 'Never Synced'}
                  </span>
                </div>
              </>
            )}

            {selectedEntity.type === 'officer' && (
              <>
                <div className="flex justify-between">
                  <span>BADGE ID:</span>
                  <span className="text-sky-600 font-bold">{selectedEntity.data.badgeNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span>STATUS:</span>
                  <span
                    className={`font-bold ${selectedEntity.data.status === 'Emergency'
                      ? 'text-red-600'
                      : selectedEntity.data.status === 'Offline'
                        ? 'text-slate-500'
                        : 'text-emerald-600'
                      }`}
                  >
                    {selectedEntity.data.status}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span>BATTERY:</span>
                  <span className="font-bold font-mono">{selectedEntity.data.battery}%</span>
                </div>
                <div className="flex justify-between text-[10px] text-slate-400 border-t border-slate-200 pt-1.5">
                  <span>GPS:</span>
                  <span>
                    {selectedEntity.data.lat?.toFixed(4)}, {selectedEntity.data.lng?.toFixed(4)}
                  </span>
                </div>
              </>
            )}

            {selectedEntity.type === 'incident' && (() => {
              const callerPhone = extractReporterPhone(selectedEntity.data);
              const breadcrumbs = extractSosBreadcrumbs(selectedEntity.data);
              const hasStop = hasCitizenStopSignal(selectedEntity.data);
              return (
                <>
                  <div className="flex justify-between">
                    <span>ALERT ID:</span>
                    <span className="font-bold text-slate-800">{selectedEntity.data.id.slice(0, 14)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>PRIORITY:</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-sm font-bold text-[10px] ${selectedEntity.data.priority === 'P1'
                        ? 'bg-red-50 text-red-600 border border-red-200'
                        : 'bg-amber-50 text-amber-600 border border-amber-200'
                        }`}
                    >
                      {selectedEntity.data.priority}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>STATE:</span>
                    <span className="text-sky-600 font-bold uppercase">{selectedEntity.data.status}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>REPORTER / PINGS:</span>
                    <span className="font-bold text-slate-800">
                      {callerPhone || selectedEntity.data.reporterId} ({breadcrumbs.length})
                    </span>
                  </div>
                  {hasStop && (
                    <div className="px-2 py-1 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                      Reporter sent HERO-STOP — Call before closing
                    </div>
                  )}
                  {selectedEntity.data.description && (
                    <p className="text-[10px] text-slate-500 leading-relaxed bg-slate-50 p-2 rounded border border-slate-200 font-sans">
                      {selectedEntity.data.description}
                    </p>
                  )}
                  {callerPhone && (
                    <a
                      href={`tel:${callerPhone}`}
                      className="mt-1 w-full py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-sans font-black text-[10px] uppercase flex items-center justify-center gap-1.5 transition"
                    >
                      <PhoneCall className="w-3 h-3" />
                      Call Reporter ({callerPhone})
                    </a>
                  )}
                </>
              );
            })()}

            {selectedEntity.type === 'landmark' && (
              <>
                <p className="text-[11px] leading-relaxed text-slate-500 font-sans">
                  {selectedEntity.data.desc}
                </p>
                <div className="flex justify-between text-[10px] text-slate-400 border-t border-slate-200 pt-1.5">
                  <span>GPS POSITION:</span>
                  <span>
                    {selectedEntity.data.lat.toFixed(4)} N, {selectedEntity.data.lng.toFixed(4)} E
                  </span>
                </div>
              </>
            )}
          </div>

          <div className="border-t border-slate-200 pt-2.5 flex flex-wrap gap-2 font-sans font-bold">
            {selectedEntity.type === 'district' && onOpenDistrictHub && (
              <button
                type="button"
                onClick={() => onOpenDistrictHub(selectedEntity.data.id)}
                className="flex-1 py-1.5 px-2 bg-[#0E5AD6] hover:bg-[#0B47AD] text-[10px] text-white font-black uppercase rounded-lg cursor-pointer transition"
              >
                Open Hub
              </button>
            )}
            {selectedEntity.type === 'incident' && onOpenIncident && (
              <button
                type="button"
                onClick={() => onOpenIncident(selectedEntity.data)}
                className="flex-1 py-1.5 px-2 bg-[#0E5AD6] hover:bg-[#0B47AD] text-[10px] text-white font-black uppercase rounded-lg cursor-pointer transition"
              >
                Open Incident
              </button>
            )}
            {onInspectIn3D && (
              <button
                type="button"
                onClick={() => {
                  if (selectedEntity.type === 'district') {
                    onInspectIn3D({
                      id: selectedEntity.data.id,
                      name: selectedEntity.data.name,
                      lat: selectedEntity.data.centerLat,
                      lng: selectedEntity.data.centerLng,
                      kind: 'station',
                      levels: 4,
                      description: `${selectedEntity.data.name} (${selectedEntity.data.code})`
                    });
                  } else if (selectedEntity.type === 'incident') {
                    onInspectIn3D({
                      id: selectedEntity.data.id,
                      name: selectedEntity.data.title,
                      lat: selectedEntity.data.lat,
                      lng: selectedEntity.data.lng,
                      kind: 'incident',
                      levels: 4,
                      description: selectedEntity.data.description
                    });
                  } else if (selectedEntity.type === 'officer') {
                    onInspectIn3D({
                      id: selectedEntity.data.id,
                      name: selectedEntity.data.name,
                      lat: selectedEntity.data.lat ?? districtCenter?.lat ?? 17.08799,
                      lng: selectedEntity.data.lng ?? districtCenter?.lng ?? 82.06686,
                      kind: 'officer',
                      levels: 4,
                      description: selectedEntity.data.badgeNumber
                    });
                  } else {
                    const lm = selectedEntity.data;
                    const resolvedKind =
                      lm.kind || (lm.type === 'police' || lm.type === 'hq' ? 'station' : 'landmark');
                    onInspectIn3D({
                      id: lm.id,
                      name: lm.name,
                      lat: lm.lat,
                      lng: lm.lng,
                      kind: resolvedKind,
                      levels: lm.levels || 4,
                      description: lm.desc || ''
                    });
                  }
                }}
                className="flex-1 py-1.5 px-2 bg-indigo-600 hover:bg-indigo-700 text-[10px] text-white font-black uppercase rounded-lg cursor-pointer transition"
              >
                3D Map
              </button>
            )}
            {selectedEntity.type === 'officer' && isCommandCenter && selectedIncidentId && onDispatchOfficer && (
              <button
                type="button"
                onClick={() => {
                  onDispatchOfficer(selectedEntity.data.id, selectedIncidentId);
                  setSelectedEntity(null);
                }}
                className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-[10px] text-white font-bold rounded-lg cursor-pointer transition"
              >
                DISPATCH
              </button>
            )}
          </div>
        </div>
      )}

      <div ref={mapContainerRef} className="flex-1 w-full h-full bg-slate-900/10 z-0" />

      <div className="absolute top-3 right-3 z-[500] flex flex-wrap items-center gap-1.5">
        {unmappedCount > 0 && (
          <div
            className="px-2.5 py-1.5 bg-amber-50/95 border border-amber-300 text-amber-800 rounded-xl shadow-sm text-[10px] font-bold"
            title="Officers/incidents without GPS coordinates are not pinned at an invented position"
          >
            {unmappedCount} unmapped (no GPS)
          </div>
        )}
        <div className="hidden sm:flex items-center gap-0.5 bg-white/95 backdrop-blur-md p-0.5 rounded-xl border border-slate-200 shadow-sm">
          {(Object.keys(BASEMAP_URLS) as BasemapKind[]).map(key => (
            <button
              key={key}
              type="button"
              onClick={() => setBasemap(key)}
              className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${basemap === key ? 'bg-[#0E5AD6] text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
            >
              {BASEMAP_URLS[key].label}
            </button>
          ))}
        </div>

        {(isCommandCenter || districts.length > 0) && (
          <button
            type="button"
            onClick={() => {
              const map = mapRef.current;
              if (!map) return;
              const pts: L.LatLngExpression[] = [];
              districts.forEach(d => {
                if (d.centerLat != null && d.centerLng != null) pts.push([d.centerLat, d.centerLng]);
              });
              officers.forEach(off => {
                if (off.location?.latitude != null && off.location?.longitude != null) {
                  pts.push([off.location.latitude, off.location.longitude]);
                }
              });
              incidents.forEach(inc => {
                if (inc.locationLat != null && inc.locationLng != null) {
                  pts.push([inc.locationLat, inc.locationLng]);
                }
              });
              if (pts.length === 1) map.setView(pts[0], 13);
              else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [42, 42], maxZoom: districts.length > 0 ? 8 : 15 });
              else if (districtCenter) map.setView([districtCenter.lat, districtCenter.lng], 13);
              else map.setView([15.95, 80.35], 6);
            }}
            className="px-2.5 py-1.5 bg-white/95 hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-sm transition cursor-pointer flex items-center gap-1 text-[10px] font-bold"
            title="Fit All Nodes & Active Units"
          >
            <RadioTower className="w-3.5 h-3.5 text-emerald-600" />
            <span>{districts.length > 0 ? 'Fit AP' : 'Fit Units'}</span>
          </button>
        )}

        {currentOfficerLocation && (
          <button
            type="button"
            onClick={() => {
              if (mapRef.current) {
                mapRef.current.setView([currentOfficerLocation.lat, currentOfficerLocation.lng], 15);
              }
            }}
            className="px-2.5 py-1.5 bg-white/95 hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-sm transition cursor-pointer flex items-center gap-1 text-[10px] font-bold"
            title="Recenter Map on My Location"
          >
            <MapPin className="w-3.5 h-3.5 text-sky-600" />
            <span>My Location</span>
          </button>
        )}

        {showOfflineDownload && (
          <button
            type="button"
            disabled={downloadProgress !== null}
            onClick={async () => {
              const cLat =
                navigationTarget?.lat ?? currentOfficerLocation?.lat ?? districtCenter?.lat ?? 16.7106;
              const cLng =
                navigationTarget?.lng ?? currentOfficerLocation?.lng ?? districtCenter?.lng ?? 81.0952;
              setDownloadProgress('0%');
              try {
                const res = await precacheDistrictAreaTiles(
                  cLat,
                  cLng,
                  BASEMAP_URLS[basemap].url,
                  (done, total) => setDownloadProgress(`${Math.round((done / Math.max(1, total)) * 100)}%`)
                );
                const cnt = await getOfflineCachedTileCount();
                setCachedTileCount(cnt);
                setDownloadProgress(`Saved ${res.cached}`);
                setTimeout(() => setDownloadProgress(null), 2500);
              } catch {
                setDownloadProgress(null);
              }
            }}
            className="px-2.5 py-1.5 bg-white/95 hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-sm transition cursor-pointer flex items-center gap-1 text-[10px] font-bold"
            title="Download street map tiles onto phone for 100% offline rescue navigation"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600" />
            <span>
              {downloadProgress
                ? `Caching ${downloadProgress}`
                : cachedTileCount > 0
                  ? `Offline Map (${cachedTileCount})`
                  : 'Download Offline Map'}
            </span>
          </button>
        )}

        {isExpandable && (
          <button
            type="button"
            onClick={() => setIsExpanded(prev => !prev)}
            aria-label={isExpanded ? 'Collapse operational map' : 'Expand operational map'}
            title={isExpanded ? 'Collapse Map' : 'Expand Map'}
            className="p-1.5 bg-white/95 hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl shadow-sm transition cursor-pointer"
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {navigationTarget &&
        activeRoute &&
        dismissedRouteKey !== `${navigationTarget.lat},${navigationTarget.lng},${navigationTarget.label}` && (
        <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-sm z-[500] bg-slate-950/92 backdrop-blur-md border border-sky-500/40 text-white rounded-2xl p-3 shadow-xl space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-black uppercase text-sky-400">
              <Navigation className="w-3.5 h-3.5" />
              <span>Rescue Directions ({activeRoute.source === 'offline-vector' ? 'Offline GPS' : activeRoute.source === 'osrm-cached' ? 'Cached Route' : 'Live Road'})</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-2 py-0.5 rounded-full bg-red-600 text-[10px] font-black">
                {activeRoute.vector.distanceLabel} • {activeRoute.vector.etaMinutes}m
              </span>
              <button
                type="button"
                aria-label="Close rescue directions"
                title="Close"
                onClick={() =>
                  setDismissedRouteKey(`${navigationTarget.lat},${navigationTarget.lng},${navigationTarget.label}`)
                }
                className="p-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {navigationTarget.originLabel && (
            <div className="text-[10px] font-bold text-sky-300 truncate">
              From: {navigationTarget.originLabel}
            </div>
          )}
          <div className="text-[11px] font-bold text-slate-100 truncate">
            To: {navigationTarget.label} ({navigationTarget.lat.toFixed(5)}, {navigationTarget.lng.toFixed(5)})
          </div>
          <div className="text-[10px] font-mono text-amber-300 space-y-0.5 max-h-16 overflow-y-auto">
            {activeRoute.steps.slice(0, 2).map((step, i) => (
              <div key={i}>• {step}</div>
            ))}
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                if (mapRef.current && activeRoute.points.length > 0) {
                  mapRef.current.fitBounds(L.latLngBounds(activeRoute.points), {
                    padding: [40, 40],
                    maxZoom: 16
                  });
                }
              }}
              className="flex-1 py-1.5 px-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-black uppercase text-center cursor-pointer"
            >
              Focus Route on HERO Map
            </button>
            {navigationTarget.phone && (
              <a
                href={`tel:${navigationTarget.phone}`}
                className="py-1.5 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black uppercase flex items-center gap-1"
              >
                <PhoneCall className="w-3 h-3" />
                Call
              </a>
            )}
          </div>
        </div>
      )}

      {(districts.length > 0 || showApDistrictGeoJson) && !selectedEntity && (
        <div className="absolute bottom-3 right-3 z-[500] bg-slate-950/85 backdrop-blur-md border border-slate-700/80 text-white rounded-xl px-3 py-2 text-[11px] space-y-1 shadow-lg">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-emerald-400/30" />
            <span className="font-medium">Cloud Synced ({syncedCount})</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-amber-400/30" />
            <span className="font-medium">Local / Offline ({offlineCount})</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 ring-2 ring-red-500/40" />
            <span className="font-medium">
              Active Incident ({totalActiveIncidents}
              {activeIncidentsWithCoords < totalActiveIncidents ? `, ${activeIncidentsWithCoords} Geo` : ''})
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
