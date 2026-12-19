'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Map as MapIcon,
  RefreshCw,
  ShieldAlert
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useCityPortal } from '../../../components/city/CityPortalContext';
import { SyncStatusBanner } from '../../../components/shared/SyncStatusBanner';
import { SyncClient } from '../../../services/sync/SyncClient';
import {
  CityGisIntelligenceResponse,
  CityMapIncident,
  CityMapResponse,
  CityPortalApiError,
  CityPortalService
} from '../../../services/city/CityPortalService';
import CityOperationalMap, {
  CityGisLayerToggles,
  CityMapLayerToggles,
  CityMapSelection
} from '../../../components/city/map/CityOperationalMap';
import CityMapInspectorDrawer from '../../../components/city/map/CityMapInspectorDrawer';
import CityGisControlPanel from '../../../components/city/map/CityGisControlPanel';
import {
  ComputedRouteResult,
  computeRescueRoute
} from '../../../utils/offlineMapUtils';
import { isValidGeoCoordinate } from '../../../utils/mapGeoUtils';

export default function CityMapPage() {
  const { user, token, isForcedOffline } = useAuth();
  const { status: portalStatus, city, socketState, subscribeCityEvent } = useCityPortal();

  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const isOnline = browserOnline && !isForcedOffline;

  const [mapData, setMapData] = useState<CityMapResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [isCachedData, setIsCachedData] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Operational filter state
  const [timeRange, setTimeRange] = useState<'live' | 'recent_24h' | 'historical'>('live');
  const [lifecycleFilter, setLifecycleFilter] = useState<string>('all');
  const [urgencyFilter, setUrgencyFilter] = useState<string>('all');
  const [eventSourceFilter, setEventSourceFilter] = useState<string>('all');
  const [useViewportBbox, setUseViewportBbox] = useState<boolean>(false);
  const [viewportBbox, setViewportBbox] = useState<string | undefined>(undefined);

  // Layer toggles (Prompt 16 operational + Prompt 17 GIS reference/intel)
  const [layers, setLayers] = useState<CityMapLayerToggles>({
    boundaries: true,
    incidents: true,
    events: true,
    stations: true,
    officers: true,
    facilities: true
  });
  const [gisLayers, setGisLayers] = useState<CityGisLayerToggles>({
    water: true,
    roads: false,
    hospitals: true,
    hazards: true,
    concentration: false,
    coverageGaps: false,
    weatherRadar: false
  });
  const [gisData, setGisData] = useState<CityGisIntelligenceResponse | null>(null);
  const [areaSelectActive, setAreaSelectActive] = useState<boolean>(false);
  const [selectRadiusMeters, setSelectRadiusMeters] = useState<number>(1500);
  const [selectedArea, setSelectedArea] = useState<{
    lat: number;
    lng: number;
    radiusMeters: number;
  } | null>(null);

  const [selection, setSelection] = useState<CityMapSelection | null>(null);
  const [focusRequest, setFocusRequest] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    key: number;
  } | null>(null);

  const [activeRoute, setActiveRoute] = useState<{
    label: string;
    result: ComputedRouteResult;
    from: [number, number];
    to: [number, number];
  } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onOn = () => setBrowserOnline(true);
    const onOff = () => setBrowserOnline(false);
    window.addEventListener('online', onOn);
    window.addEventListener('offline', onOff);
    return () => {
      window.removeEventListener('online', onOn);
      window.removeEventListener('offline', onOff);
    };
  }, []);

  const authoritativeCityId = city?.id || user?.cityId || null;

  // Hydrate offline snapshots on initial mount
  useEffect(() => {
    if (!user?.id || !authoritativeCityId) return;
    const cached = SyncClient.loadPortalSnapshot<CityMapResponse>(
      'city_map',
      user.id,
      authoritativeCityId
    );
    if (cached && cached.data) {
      setMapData(cached.data);
      setLastSyncedAt(cached.cachedAt);
      setIsCachedData(true);
      setLoading(false);
    }
    const cachedGis = SyncClient.loadPortalSnapshot<CityGisIntelligenceResponse>(
      'city_gis',
      user.id,
      authoritativeCityId
    );
    if (cachedGis && cachedGis.data) {
      setGisData(cachedGis.data);
    }
  }, [user?.id, authoritativeCityId]);

  const loadGisIntelligence = useCallback(async () => {
    if (!token || !user?.id || !authoritativeCityId || !isOnline) return;
    const focusLat =
      selectedArea?.lat ??
      (selection?.kind === 'incident' && selection.item.hasValidCoordinates
        ? selection.item.locationLat
        : undefined);
    const focusLng =
      selectedArea?.lng ??
      (selection?.kind === 'incident' && selection.item.hasValidCoordinates
        ? selection.item.locationLng
        : undefined);

    try {
      const gisRes = await CityPortalService.fetchCityGisIntelligence(token, {
        timeRange,
        focusLat: focusLat ?? undefined,
        focusLng: focusLng ?? undefined,
        radiusMeters: 15_000,
        selectLat: selectedArea?.lat,
        selectLng: selectedArea?.lng,
        selectRadiusMeters: selectedArea ? selectedArea.radiusMeters : undefined,
        includeRoads: gisLayers.roads
      });
      setGisData(gisRes);
      SyncClient.savePortalSnapshot('city_gis', user.id, authoritativeCityId, gisRes);
    } catch {
      // Non-blocking: GIS intelligence failure never breaks core operational map
    }
  }, [
    token,
    user?.id,
    authoritativeCityId,
    isOnline,
    timeRange,
    selectedArea,
    selection,
    gisLayers.roads
  ]);

  useEffect(() => {
    void loadGisIntelligence();
  }, [loadGisIntelligence]);

  const loadMapData = useCallback(
    async (silent = false) => {
      if (!token || !user?.id || !authoritativeCityId) return;
      if (!isOnline) {
        setIsCachedData(true);
        setLoading(false);
        return;
      }

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      if (silent) {
        setRefreshing(true);
      } else {
        setLoading((prev) => prev && !mapData);
      }

      try {
        const res = await CityPortalService.fetchCityMap(
          token,
          {
            timeRange,
            lifecycleState: lifecycleFilter,
            urgency: urgencyFilter,
            eventSource: eventSourceFilter,
            bbox: useViewportBbox ? viewportBbox : undefined,
            limit: 200
          },
          ctrl.signal
        );

        if (ctrl.signal.aborted) return;
        setMapData(res);
        setIsCachedData(false);
        setErrorMsg(null);
        const now = Date.now();
        setLastSyncedAt(now);
        SyncClient.savePortalSnapshot('city_map', user.id, authoritativeCityId, res);

        // Keep selected drawer item fresh without closing inspector
        setSelection((prev) => {
          if (!prev) return null;
          if (prev.kind === 'incident') {
            const updated = res.incidents.find((i) => i.id === prev.item.id);
            return updated ? { kind: 'incident', item: updated } : prev;
          }
          if (prev.kind === 'event') {
            const updated = res.events.find((e) => e.id === prev.item.id);
            return updated ? { kind: 'event', item: updated } : prev;
          }
          if (prev.kind === 'station') {
            const updated = res.stations.find((s) => s.id === prev.item.id);
            return updated ? { kind: 'station', item: updated } : prev;
          }
          if (prev.kind === 'officer') {
            const updated = res.officers.find((o) => o.id === prev.item.id);
            return updated ? { kind: 'officer', item: updated } : prev;
          }
          return prev;
        });
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (err instanceof CityPortalApiError && err.status === 403) {
          setErrorMsg(err.message);
        } else {
          setIsCachedData(true);
          setErrorMsg(
            err instanceof Error
              ? `${err.message} (showing cached snapshot if available)`
              : 'Map sync failed.'
          );
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      token,
      user?.id,
      authoritativeCityId,
      isOnline,
      timeRange,
      lifecycleFilter,
      urgencyFilter,
      eventSourceFilter,
      useViewportBbox,
      viewportBbox
    ]
  );

  useEffect(() => {
    void loadMapData(false);
    return () => abortRef.current?.abort();
  }, [loadMapData]);

  // Burst-debounced real-time Socket.IO synchronization
  useEffect(() => {
    const scheduleRefresh = () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void loadMapData(true);
      }, 600);
    };

    // Throttle high-frequency officer:telemetry refreshes to 2.5s (stays within 3s SLA without starving API)
    let lastTelemetryRefresh = 0;
    let telemetryTimer: number | null = null;
    const scheduleTelemetryRefresh = () => {
      const elapsed = Date.now() - lastTelemetryRefresh;
      if (elapsed >= 2500) {
        lastTelemetryRefresh = Date.now();
        void loadMapData(true);
      } else if (telemetryTimer === null) {
        telemetryTimer = window.setTimeout(() => {
          telemetryTimer = null;
          lastTelemetryRefresh = Date.now();
          void loadMapData(true);
        }, 2500 - elapsed);
      }
    };

    const unsubs = [
      subscribeCityEvent('event:received', scheduleRefresh),
      subscribeCityEvent('event:updated', scheduleRefresh),
      subscribeCityEvent('incident:acknowledged', scheduleRefresh),
      subscribeCityEvent('verification:updated', scheduleRefresh),
      subscribeCityEvent('assignment:created', scheduleRefresh),
      subscribeCityEvent('assignment:updated', scheduleRefresh),
      subscribeCityEvent('officer:telemetry', scheduleTelemetryRefresh),
      subscribeCityEvent('officer:status_change', scheduleRefresh),
      subscribeCityEvent('sos:received', scheduleRefresh),
      subscribeCityEvent('socket:reconnected', scheduleRefresh)
    ];

    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      if (telemetryTimer !== null) window.clearTimeout(telemetryTimer);
      unsubs.forEach((unsub) => unsub());
    };
  }, [subscribeCityEvent, loadMapData]);

  const handleViewportChange = useCallback(
    ({ bbox }: { bbox: string; zoom: number }) => {
      if (useViewportBbox) {
        setViewportBbox(bbox);
      }
    },
    [useViewportBbox]
  );

  const handlePreviewRoute = async (inc: CityMapIncident) => {
    setRouteError(null);
    if (!mapData || !inc.hasValidCoordinates || inc.locationLat == null || inc.locationLng == null) {
      setRouteError('Target incident has no valid GPS coordinates for route preview.');
      return;
    }

    // Choose nearest mapped station or officer as origin, never fabricate missing origin
    let origin: [number, number] | null = null;
    const mappedOfficer = mapData.officers.find(
      (o) => o.hasValidCoordinates && o.location != null && o.telemetryFreshness === 'live'
    );
    if (mappedOfficer?.location) {
      origin = [mappedOfficer.location.latitude, mappedOfficer.location.longitude];
    } else {
      const station =
        mapData.stations.find((s) => s.id === inc.policeStationId && s.hasValidCoordinates) ||
        mapData.stations.find((s) => s.hasValidCoordinates);
      if (station && station.lat != null && station.lng != null) {
        origin = [station.lat, station.lng];
      } else if (isValidGeoCoordinate(mapData.city.centerLat, mapData.city.centerLng)) {
        origin = [mapData.city.centerLat!, mapData.city.centerLng!];
      }
    }

    if (!origin) {
      setRouteError('No mapped unit, station, or jurisdiction center available for route origin.');
      return;
    }

    const result = await computeRescueRoute(
      origin[0],
      origin[1],
      inc.locationLat,
      inc.locationLng,
      inc.id
    );
    setActiveRoute({
      label: inc.referenceNumber || inc.title,
      result,
      from: origin,
      to: [inc.locationLat, inc.locationLng]
    });
    setFocusRequest({
      lat: (origin[0] + inc.locationLat) / 2,
      lng: (origin[1] + inc.locationLng) / 2,
      zoom: 14,
      key: Date.now()
    });
  };

  if (portalStatus === 'initializing' || (loading && !mapData)) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        Loading authoritative City Operational Map...
      </div>
    );
  }

  if (!mapData) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900 space-y-2">
        <div className="flex items-center gap-2 font-bold">
          <ShieldAlert className="w-4 h-4" />
          City Operational Map Unavailable
        </div>
        <p>{errorMsg || 'Unable to load city GIS data and no offline snapshot is saved yet.'}</p>
        <button
          type="button"
          onClick={() => void loadMapData(false)}
          className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-semibold text-rose-900 hover:bg-rose-100"
        >
          Retry Sync
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Header & Operational Context Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <MapIcon className="w-4 h-4 text-blue-700" />
            <h1 className="text-base font-bold text-slate-900">
              {mapData.city.name} — Live Operational Map
            </h1>
            {mapData.city.jurisdictionType === 'campus' && (
              <span className="rounded-full border border-purple-300 bg-purple-50 px-2 py-0.5 text-[11px] font-semibold text-purple-900">
                Campus Operational Jurisdiction
              </span>
            )}
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                socketState === 'connected'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {socketState === 'connected' ? 'Real-Time Stream' : 'REST Polling / Offline Safe'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Mapping {mapData.incidents.length} incidents ({mapData.meta.unmappedIncidentsCount}{' '}
            unmapped), {mapData.events.length} raw events, {mapData.stations.length} stations, and{' '}
            {mapData.meta.liveOfficersCount} live units.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Link
            href="/city/incidents"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
          >
            Incidents Table
          </Link>
          <Link
            href="/city/dispatch"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
          >
            Dispatch Board
          </Link>
          <button
            type="button"
            onClick={() => void loadMapData(true)}
            disabled={refreshing || !isOnline}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Syncing...' : 'Refresh Map'}
          </button>
        </div>
      </div>

      <SyncStatusBanner
        isOnline={isOnline}
        isCachedData={isCachedData}
        lastSyncedAt={lastSyncedAt}
        isSyncing={refreshing}
        onSyncNow={() => void loadMapData(true)}
      />

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Filter & Layer Toggle Bar */}
      <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Time window"
            value={timeRange}
            onChange={(e) =>
              setTimeRange(e.target.value as 'live' | 'recent_24h' | 'historical')
            }
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-800"
          >
            <option value="live">Live Active Operations</option>
            <option value="recent_24h">Last 24 Hours</option>
            <option value="historical">Historical / All Records</option>
          </select>

          <select
            aria-label="Lifecycle state filter"
            value={lifecycleFilter}
            onChange={(e) => setLifecycleFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700"
          >
            <option value="all">All Lifecycles</option>
            <option value="pending_verification">Awaiting Verification</option>
            <option value="confirmed">Confirmed</option>
            <option value="dispatched">Dispatched</option>
            <option value="on_scene">On Scene</option>
            <option value="resolved">Resolved</option>
          </select>

          <select
            aria-label="Urgency filter"
            value={urgencyFilter}
            onChange={(e) => setUrgencyFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700"
          >
            <option value="all">All Urgencies</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            aria-label="Event source filter"
            value={eventSourceFilter}
            onChange={(e) => setEventSourceFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700"
          >
            <option value="all">All Event Sources</option>
            <option value="safewalk_app">SafeWalk App</option>
            <option value="sms_gateway">Receiver SMS</option>
            <option value="hero_receiver">Receiver Relay</option>
            <option value="lora_mesh">LoRa Mesh</option>
            <option value="operator_manual">Operator Entry</option>
          </select>

          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 cursor-pointer text-slate-700">
            <input
              type="checkbox"
              checked={useViewportBbox}
              onChange={(e) => {
                setUseViewportBbox(e.target.checked);
                if (!e.target.checked) setViewportBbox(undefined);
              }}
              className="rounded border-slate-300"
            />
            Viewport BBox Sync
          </label>
        </div>
      </div>

      {/* Prompt 17 Organized Layer Control & Data Governance Bar */}
      <CityGisControlPanel
        opLayers={layers}
        onToggleOpLayer={(key) => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
        gisLayers={gisLayers}
        onToggleGisLayer={(key) => setGisLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
        gisData={gisData}
        isOffline={!isOnline}
      />

      {/* Main Split Workspace: Interactive Leaflet Map + Contextual Inspector Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 min-h-[580px]">
        <div className="lg:col-span-8 xl:col-span-9 min-h-[560px]">
          <CityOperationalMap
            mapData={mapData}
            layers={layers}
            gisData={gisData}
            gisLayers={gisLayers}
            areaSelectActive={areaSelectActive}
            selectedArea={selectedArea}
            onMapClickForArea={(lat, lng) => {
              setSelectedArea({ lat, lng, radiusMeters: selectRadiusMeters });
              setAreaSelectActive(false);
            }}
            selection={selection}
            onSelect={setSelection}
            activeRoute={activeRoute}
            onViewportChange={handleViewportChange}
            focusRequest={focusRequest}
            isOffline={!isOnline}
          />
        </div>

        <div className="lg:col-span-4 xl:col-span-3 min-h-[560px]">
          <CityMapInspectorDrawer
            mapData={mapData}
            gisData={gisData}
            selection={selection}
            onSelect={setSelection}
            onFocusCoords={(lat, lng, zoom) =>
              setFocusRequest({ lat, lng, zoom, key: Date.now() })
            }
            onPreviewRoute={(inc) => void handlePreviewRoute(inc)}
            onClearRoute={() => {
              setActiveRoute(null);
              setRouteError(null);
            }}
            hasActiveRoute={Boolean(activeRoute)}
            routeError={routeError}
            areaSelectActive={areaSelectActive}
            onToggleAreaSelect={() => setAreaSelectActive((prev) => !prev)}
            selectRadiusMeters={selectRadiusMeters}
            onChangeSelectRadius={(radius) => {
              setSelectRadiusMeters(radius);
              setSelectedArea((prev) => (prev ? { ...prev, radiusMeters: radius } : prev));
            }}
            selectedArea={selectedArea}
            onClearSelectedArea={() => setSelectedArea(null)}
            isOffline={!isOnline}
          />
        </div>
      </div>
    </div>
  );
}
