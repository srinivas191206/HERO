'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Building2,
  Compass,
  Crosshair,
  ExternalLink,
  MapPinOff,
  Mountain,
  Navigation,
  Radio,
  Shield,
  ShieldAlert,
  Truck,
  Users
} from 'lucide-react';
import {
  CityGisIntelligenceResponse,
  CityMapEvent,
  CityMapIncident,
  CityMapResponse,
  CityMapStation
} from '../../../services/city/CityPortalService';
import { CityMapSelection } from './CityOperationalMap';
import {
  confidenceBadgeClass,
  deliveryBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatDeliveryLabel,
  formatLifecycleLabel,
  formatRelativeAge,
  formatSourceLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../cityStatusFormatters';
import { formatLocationPrecisionLabel, isValidGeoCoordinate } from '../../../utils/mapGeoUtils';
import {
  formatExposureStatusLabel,
  formatStraightLineDistance
} from '../../../utils/gisAnalysisUtils';
import { extractSosBreadcrumbs } from '../../../utils/sosTrailUtils';
import {
  TerrainSample,
  sampleTerrainAndSlope
} from '../../../services/intelligence/TerrariumElevationService';
import {
  PointWeatherTelemetry,
  fetchPointWeather
} from '../../../services/intelligence/OpenMeteoService';

interface CityMapInspectorDrawerProps {
  mapData: CityMapResponse;
  gisData?: CityGisIntelligenceResponse | null;
  selection: CityMapSelection | null;
  onSelect: (sel: CityMapSelection | null) => void;
  onFocusCoords: (lat: number, lng: number, zoom?: number) => void;
  onPreviewRoute: (incident: CityMapIncident) => void;
  onClearRoute: () => void;
  hasActiveRoute: boolean;
  routeError: string | null;
  areaSelectActive?: boolean;
  onToggleAreaSelect?: () => void;
  selectRadiusMeters?: number;
  onChangeSelectRadius?: (radius: number) => void;
  selectedArea?: { lat: number; lng: number; radiusMeters: number } | null;
  onClearSelectedArea?: () => void;
  isOffline?: boolean;
}

export default function CityMapInspectorDrawer({
  mapData,
  gisData,
  selection,
  onSelect,
  onFocusCoords,
  onPreviewRoute,
  onClearRoute,
  hasActiveRoute,
  routeError,
  areaSelectActive = false,
  onToggleAreaSelect,
  selectRadiusMeters = 1500,
  onChangeSelectRadius,
  selectedArea,
  onClearSelectedArea,
  isOffline = false
}: CityMapInspectorDrawerProps) {
  const [tab, setTab] = useState<'inspector' | 'gis_intel' | 'unmapped'>('inspector');
  const [envLoading, setEnvLoading] = useState(false);
  const [terrainSample, setTerrainSample] = useState<TerrainSample | null>(null);
  const [weatherSample, setWeatherSample] = useState<PointWeatherTelemetry | null>(null);
  const [envNote, setEnvNote] = useState<string | null>(null);

  const unmappedIncidents = mapData.incidents.filter((i) => !i.hasValidCoordinates);
  const unmappedEvents = mapData.events.filter((e) => !e.hasValidCoordinates);
  const unmappedStations = mapData.stations.filter((s) => !s.hasValidCoordinates);
  const totalUnmapped =
    mapData.meta.unmappedIncidentsCount +
    mapData.meta.unmappedEventsCount +
    mapData.meta.unmappedStationsCount;

  const activeMappedIncidents = mapData.incidents.slice(0, 6);

  const renderIncidentInspector = (inc: CityMapIncident) => {
    const breadcrumbs = extractSosBreadcrumbs(inc);
    return (
      <div className="space-y-3 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-mono text-[11px] font-bold text-slate-500">
              {inc.referenceNumber || inc.id}
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-0.5">{inc.title}</h3>
          </div>
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100"
          >
            Clear
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] ${urgencyBadgeClass(inc.urgency)}`}
          >
            Urgency: {(inc.urgency || 'medium').toUpperCase()}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] ${confidenceBadgeClass(
              inc.confidence,
              inc.lifecycleState
            )}`}
          >
            {formatConfidenceLabel(inc.confidence)}
          </span>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 font-medium">
            {formatLifecycleLabel(inc.lifecycleState || inc.status)}
          </span>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Coordinates:</span>
            <span className="font-mono font-medium text-slate-800">
              {formatCoordsOrUnavailable(inc.locationLat, inc.locationLng)}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Location Precision:</span>
            <span className="font-medium text-slate-800">
              {formatLocationPrecisionLabel(inc.locationStatus, inc.locationAccuracy)}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Linked Events:</span>
            <span className="font-semibold text-slate-800">{inc.linkedEventCount ?? 1}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Active Dispatches:</span>
            <span className="font-semibold text-slate-800">
              {inc.activeAssignmentCount ?? 0}
              {inc.latestAssignmentStatus ? ` (${inc.latestAssignmentStatus})` : ''}
            </span>
          </div>
          {inc.primaryStationName && (
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Primary Station:</span>
              <span className="font-medium text-slate-800">{inc.primaryStationName}</span>
            </div>
          )}
          {breadcrumbs.length > 0 && (
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">SOS Trail Points:</span>
              <span className="font-medium text-blue-700">{breadcrumbs.length} plotted on map</span>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Reported:</span>
            <span className="text-slate-700">
              {formatTimestamp(inc.timestamp)} ({formatRelativeAge(inc.timestamp)})
            </span>
          </div>
        </div>

        {inc.description && (
          <p className="text-slate-700 leading-relaxed bg-white rounded border border-slate-200 p-2">
            {inc.description}
          </p>
        )}

        {routeError && (
          <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-900">
            {routeError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 pt-1">
          <Link
            href={`/city/incidents/${encodeURIComponent(inc.id)}`}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white hover:bg-slate-800"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Open Incident Workspace
            <ExternalLink className="w-3 h-3" />
          </Link>

          <Link
            href="/city/dispatch"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 font-semibold text-blue-900 hover:bg-blue-100"
          >
            <Truck className="w-3.5 h-3.5" />
            Open Dispatch Console
          </Link>

          {inc.hasValidCoordinates && inc.locationLat != null && inc.locationLng != null && (
            <>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onPreviewRoute(inc)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 font-semibold text-sky-900 hover:bg-sky-100"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Indicative Route
                </button>
                {hasActiveRoute && (
                  <button
                    type="button"
                    onClick={onClearRoute}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Clear Route
                  </button>
                )}
              </div>

              <Link
                href={`/explorer-3d?district=${encodeURIComponent(
                  mapData.city.name
                )}&lat=${inc.locationLat}&lng=${inc.locationLng}&select=${encodeURIComponent(
                  inc.referenceNumber || inc.title
                )}`}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
              >
                <Compass className="w-3.5 h-3.5" />
                Inspect in 3D GIS Explorer
              </Link>
            </>
          )}
        </div>
      </div>
    );
  };

  const renderEventInspector = (ev: CityMapEvent) => (
    <div className="space-y-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-mono text-[11px] font-bold text-orange-700">
            RAW EVENT SIGNAL · {ev.id}
          </div>
          <h3 className="text-sm font-bold text-slate-900 mt-0.5">
            {formatSourceLabel(ev.sourceType)}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => onSelect(null)}
          className="rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100"
        >
          Clear
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <span
          className={`rounded-full border px-2 py-0.5 text-[11px] ${deliveryBadgeClass(
            ev.deliveryStatus
          )}`}
        >
          {formatDeliveryLabel(ev.deliveryStatus)}
        </span>
        {ev.incidentId ? (
          <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-800">
            Linked to {ev.incidentReferenceNumber || ev.incidentId}
          </span>
        ) : (
          <span className="rounded-full border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-900">
            Unlinked / Unverified Event
          </span>
        )}
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Coordinates:</span>
          <span className="font-mono font-medium text-slate-800">
            {formatCoordsOrUnavailable(ev.lat, ev.lng)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Precision:</span>
          <span className="font-medium text-slate-800">
            {formatLocationPrecisionLabel(ev.locationStatus, ev.locationAccuracy)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Received:</span>
          <span className="text-slate-700">{formatTimestamp(ev.occurredAt || ev.receivedAt)}</span>
        </div>
      </div>

      {ev.incidentId ? (
        <Link
          href={`/city/incidents/${encodeURIComponent(ev.incidentId)}`}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white hover:bg-slate-800"
        >
          Open Parent Incident
          <ExternalLink className="w-3 h-3" />
        </Link>
      ) : (
        <Link
          href="/city/sos"
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50 px-3 py-2 font-semibold text-orange-900 hover:bg-orange-100"
        >
          Triage in SOS / Event Intake
        </Link>
      )}
    </div>
  );

  const renderStationInspector = (st: CityMapStation) => {
    const isCampus = Boolean(st.isCampusDemoWorkspace || st.id === 'ps_kkd_aditya_hackathon');
    return (
      <div className="space-y-3 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-mono text-[11px] font-bold text-slate-500">
              {st.code || st.id}
            </div>
            <h3 className="text-sm font-bold text-slate-900 mt-0.5">{st.name}</h3>
          </div>
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100"
          >
            Clear
          </button>
        </div>

        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
            isCampus
              ? 'border-purple-300 bg-purple-50 text-purple-900'
              : 'border-blue-300 bg-blue-50 text-blue-900'
          }`}
        >
          <Shield className="w-3 h-3" />
          {isCampus
            ? 'Campus Test / Hackathon Workspace (Non-APSAC)'
            : 'Official APSAC Police Station'}
        </span>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Commander:</span>
            <span className="font-medium text-slate-800">{st.commanderName || 'Unassigned'}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Active / Available Officers:</span>
            <span className="font-semibold text-slate-800">
              {st.activeOfficerCount ?? 0} active · {st.availableOfficerCount ?? 0} available
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Active Assignments:</span>
            <span className="font-semibold text-slate-800">{st.activeAssignmentCount ?? 0}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Coordinates:</span>
            <span className="font-mono text-slate-800">
              {formatCoordsOrUnavailable(st.lat, st.lng)}
            </span>
          </div>
        </div>

        <Link
          href={`/station?policeStationId=${encodeURIComponent(st.id)}`}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-50"
        >
          <Building2 className="w-3.5 h-3.5" />
          Open Station Operational Workspace
        </Link>
      </div>
    );
  };

  const activeFocusPoint: { lat: number; lng: number; label: string } | null =
    selectedArea && isValidGeoCoordinate(selectedArea.lat, selectedArea.lng)
      ? { lat: selectedArea.lat, lng: selectedArea.lng, label: 'Selected Inspection Area' }
      : selection?.kind === 'incident' &&
          selection.item.hasValidCoordinates &&
          selection.item.locationLat != null &&
          selection.item.locationLng != null
        ? {
            lat: selection.item.locationLat,
            lng: selection.item.locationLng,
            label: selection.item.referenceNumber || selection.item.title
          }
        : isValidGeoCoordinate(mapData.city.centerLat, mapData.city.centerLng)
          ? {
              lat: mapData.city.centerLat!,
              lng: mapData.city.centerLng!,
              label: `${mapData.city.name} Center`
            }
          : null;

  const handleSampleEnvironment = async () => {
    if (!activeFocusPoint) return;
    setEnvLoading(true);
    setEnvNote(null);
    if (isOffline) {
      setEnvLoading(false);
      setEnvNote('Offline: AWS Terrarium elevation & Open-Meteo feeds unavailable offline.');
      return;
    }
    try {
      const [terr, wx] = await Promise.allSettled([
        sampleTerrainAndSlope(activeFocusPoint.lat, activeFocusPoint.lng),
        fetchPointWeather(activeFocusPoint.lat, activeFocusPoint.lng)
      ]);
      if (terr.status === 'fulfilled') {
        setTerrainSample(terr.value);
      }
      if (wx.status === 'fulfilled') {
        setWeatherSample(wx.value);
      } else {
        setEnvNote('Weather point query unreachable (terrain/core map unaffected).');
      }
    } catch {
      setEnvNote('Optional environmental feeds unreachable.');
    } finally {
      setEnvLoading(false);
    }
  };

  return (
    <aside className="flex h-full flex-col rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex border-b border-slate-200 bg-slate-50 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setTab('inspector')}
          className={`flex-1 px-2.5 py-2.5 border-b-2 transition-colors ${
            tab === 'inspector'
              ? 'border-blue-600 bg-white text-blue-900'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Inspector
        </button>
        <button
          type="button"
          onClick={() => setTab('gis_intel')}
          className={`flex-1 px-2.5 py-2.5 border-b-2 transition-colors flex items-center justify-center gap-1 ${
            tab === 'gis_intel'
              ? 'border-teal-600 bg-white text-teal-900'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          GIS Intel
        </button>
        <button
          type="button"
          onClick={() => setTab('unmapped')}
          className={`flex-1 px-2.5 py-2.5 border-b-2 transition-colors flex items-center justify-center gap-1 ${
            tab === 'unmapped'
              ? 'border-amber-600 bg-white text-amber-900'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <MapPinOff className="w-3.5 h-3.5" />
          Unmapped ({totalUnmapped})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5">
        {tab === 'gis_intel' ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-950">
              Decision-support GIS only: Straight-line distances are NOT road travel times; static
              reference envelopes are NOT official alerts or automated risk scores.
            </div>

            {/* 1. Interactive Area Selection Tool */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900 flex items-center gap-1">
                  <Crosshair className="w-3.5 h-3.5 text-teal-700" />
                  Geographic Area Inspection
                </span>
                {onToggleAreaSelect && (
                  <button
                    type="button"
                    onClick={onToggleAreaSelect}
                    className={`rounded border px-2 py-0.5 font-semibold ${
                      areaSelectActive
                        ? 'border-teal-600 bg-teal-600 text-white'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    {areaSelectActive ? 'Click Map Active' : 'Select Area'}
                  </button>
                )}
              </div>

              {onChangeSelectRadius && (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-600">Inspection Radius:</span>
                  <select
                    aria-label="Geographic selection radius"
                    value={selectRadiusMeters}
                    onChange={(e) => onChangeSelectRadius(Number(e.target.value))}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-slate-800"
                  >
                    <option value={500}>500 m (Campus / Block)</option>
                    <option value={1500}>1.5 km (Sector)</option>
                    <option value={3000}>3.0 km (Zone)</option>
                    <option value={5000}>5.0 km (Municipal)</option>
                  </select>
                </div>
              )}

              {gisData?.analysis?.areaSelection ? (
                <div className="rounded border border-teal-200 bg-white p-2 space-y-1 text-[11px]">
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-teal-900">
                      Area ({gisData.analysis.areaSelection.radiusMeters}m straight-line)
                    </span>
                    {onClearSelectedArea && (
                      <button
                        type="button"
                        onClick={onClearSelectedArea}
                        className="text-[10px] text-slate-600 underline"
                      >
                        Clear Area
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1 text-slate-700">
                    <span>Incidents: {gisData.analysis.areaSelection.incidents.length}</span>
                    <span>Raw Events: {gisData.analysis.areaSelection.eventsCount}</span>
                    <span>Stations: {gisData.analysis.areaSelection.stationsCount}</span>
                    <span>Medical: {gisData.analysis.areaSelection.hospitalsCount}</span>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">
                  Enable Select Area and click any map point to query scoped records within radius
                  (read-only, zero duplicates).
                </div>
              )}
            </div>

            {/* 2. On-Demand Terrain & Point Weather + 3D Explorer */}
            {activeFocusPoint && (
              <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 flex items-center gap-1">
                    <Mountain className="w-3.5 h-3.5 text-slate-700" />
                    Terrain & Conditions
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSampleEnvironment()}
                    disabled={envLoading}
                    className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {envLoading ? 'Sampling...' : 'Sample Elevation/Rain'}
                  </button>
                </div>
                <div className="text-[11px] text-slate-600 truncate">
                  Target: {activeFocusPoint.label} ({activeFocusPoint.lat.toFixed(4)},{' '}
                  {activeFocusPoint.lng.toFixed(4)})
                </div>
                {envNote && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                    {envNote}
                  </div>
                )}
                {terrainSample && (
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-slate-50 rounded border border-slate-200 p-1.5">
                    <div>
                      <span className="text-slate-500">Elevation:</span>{' '}
                      <span className="font-semibold">{terrainSample.elevationMeters} m</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Slope:</span>{' '}
                      <span className="font-semibold">{terrainSample.slopeDegrees} deg</span>
                    </div>
                    <div className="col-span-2 text-[10px] text-slate-500">
                      Source: {terrainSample.source === 'aws-terrarium' ? 'AWS Terrarium z11 DEM (~75m)' : 'Offline fallback'}
                    </div>
                  </div>
                )}
                {weatherSample && (
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-sky-50/70 rounded border border-sky-200 p-1.5">
                    <div>Rain Now: {weatherSample.precipitationMm} mm</div>
                    <div>24h Forecast: {weatherSample.next24hRainMm} mm</div>
                    <div>Wind: {weatherSample.windSpeedKmh} km/h</div>
                    <div>Temp: {weatherSample.temperatureC} C</div>
                  </div>
                )}
                <Link
                  href={`/explorer-3d?district=${encodeURIComponent(
                    mapData.city.name
                  )}&lat=${activeFocusPoint.lat}&lng=${activeFocusPoint.lng}&select=${encodeURIComponent(
                    activeFocusPoint.label
                  )}`}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <Compass className="w-3.5 h-3.5" />
                  Inspect Point in 3D Cesium Terrain
                </Link>
              </div>
            )}

            {/* 3. Nearby Facilities (Straight-Line) */}
            {gisData && (
              <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
                <div className="font-bold text-slate-900">
                  Nearby Stations & Medical (Straight-Line)
                </div>
                <div className="space-y-1">
                  {gisData.analysis.nearbyFacilities.stations.slice(0, 3).map((st) => (
                    <div
                      key={st.id}
                      className="flex justify-between gap-2 rounded bg-slate-50 px-2 py-1 text-[11px]"
                    >
                      <span className="font-medium text-slate-800 truncate">{st.name}</span>
                      <span className="font-mono text-slate-600 shrink-0">
                        {formatStraightLineDistance(st.straightLineMeters)}
                      </span>
                    </div>
                  ))}
                  {gisData.analysis.nearbyFacilities.medicalAndFacilities.slice(0, 3).map((m) => (
                    <div
                      key={m.id}
                      className="flex justify-between gap-2 rounded bg-pink-50/60 border border-pink-100 px-2 py-1 text-[11px]"
                    >
                      <span className="font-medium text-slate-800 truncate">{m.name}</span>
                      <span className="font-mono text-slate-600 shrink-0">
                        {formatStraightLineDistance(m.straightLineMeters)}
                      </span>
                    </div>
                  ))}
                  {gisData.analysis.nearbyFacilities.stations.length === 0 &&
                    gisData.analysis.nearbyFacilities.medicalAndFacilities.length === 0 && (
                      <p className="text-[11px] text-slate-500">
                        No mapped facilities within search radius.
                      </p>
                    )}
                </div>
              </div>
            )}

            {/* 4. Hazard Reference Exposure & Uncertainty */}
            {gisData && (
              <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                <div className="font-bold text-slate-900">
                  Static Hazard Envelope Check ({gisData.analysis.hazardExposure.referenceEnvelopesChecked}{' '}
                  ref)
                </div>
                {gisData.analysis.hazardExposure.referenceEnvelopesChecked === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    No local hazard reference envelopes cover {mapData.city.name}. Missing hazard
                    datasets must NOT be interpreted as zero risk.
                  </p>
                ) : gisData.analysis.hazardExposure.incidentMatches.length === 0 ? (
                  <p className="text-[11px] text-slate-600">
                    0 mapped incidents fall inside or near the static Salt Creek reference polygon.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {gisData.analysis.hazardExposure.incidentMatches.slice(0, 5).map((m) => {
                      const badge = formatExposureStatusLabel(m.exposureStatus);
                      return (
                        <div
                          key={`${m.incidentId}-${m.hazardId}`}
                          className="rounded border border-slate-200 p-1.5 text-[11px] space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono font-bold text-slate-700">
                              {m.referenceNumber}
                            </span>
                            <span className={`rounded-full border px-1.5 py-0.5 text-[9px] ${badge.toneClass}`}>
                              {badge.label}
                            </span>
                          </div>
                          <div className="text-slate-600">{m.note}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* 5. Coverage Proximity & Concentration Guard */}
            {gisData && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1 text-[11px]">
                <div className="font-bold text-slate-900">Coverage & Concentration Summary</div>
                <div className="text-slate-700">
                  Avg nearest station:{' '}
                  <span className="font-semibold">
                    {gisData.analysis.coverageAnalysis.averageNearestStationMeters != null
                      ? formatStraightLineDistance(
                          gisData.analysis.coverageAnalysis.averageNearestStationMeters
                        )
                      : 'Insufficient mapped incidents'}
                  </span>
                </div>
                <div className="text-slate-700">
                  Beyond {gisData.analysis.coverageAnalysis.gapThresholdMeters}m proximity threshold:{' '}
                  <span className="font-semibold">
                    {gisData.analysis.coverageAnalysis.incidentsBeyondThresholdCount} incidents
                  </span>
                </div>
                <div className="text-slate-600 pt-1 border-t border-slate-200">
                  {gisData.analysis.incidentConcentration.limitationNote}
                </div>
              </div>
            )}
          </div>
        ) : tab === 'unmapped' ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-950">
              Records below lack verified WGS84 coordinates and are intentionally excluded from map
              markers rather than fabricated.
            </div>

            <div>
              <h4 className="font-bold text-slate-800 mb-1.5">
                Incidents Without GPS ({mapData.meta.unmappedIncidentsCount})
              </h4>
              {unmappedIncidents.length === 0 ? (
                <p className="text-slate-500">All visible incidents have mapped coordinates.</p>
              ) : (
                <div className="space-y-1.5">
                  {unmappedIncidents.map((inc) => (
                    <Link
                      key={inc.id}
                      href={`/city/incidents/${encodeURIComponent(inc.id)}`}
                      className="block rounded-lg border border-slate-200 p-2 hover:bg-slate-50"
                    >
                      <div className="font-mono text-[10px] text-slate-500">
                        {inc.referenceNumber || inc.id}
                      </div>
                      <div className="font-semibold text-slate-900">{inc.title}</div>
                      <div className="text-[11px] text-slate-600">
                        {formatLifecycleLabel(inc.lifecycleState)} · No verified GPS
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="font-bold text-slate-800 mb-1.5">
                Events Without GPS ({mapData.meta.unmappedEventsCount})
              </h4>
              {unmappedEvents.length === 0 ? (
                <p className="text-slate-500">All visible events have mapped coordinates.</p>
              ) : (
                <div className="space-y-1.5">
                  {unmappedEvents.slice(0, 10).map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-slate-200 p-2 bg-slate-50"
                    >
                      <div className="font-semibold text-slate-800">
                        {formatSourceLabel(ev.sourceType)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatTimestamp(ev.occurredAt || ev.receivedAt)} · No coordinates
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="font-bold text-slate-800 mb-1.5">
                Unmapped Legacy Stations ({mapData.meta.unmappedStationsCount})
              </h4>
              {unmappedStations.length === 0 ? (
                <p className="text-slate-500">All stations have coordinates.</p>
              ) : (
                <ul className="space-y-1 text-slate-700">
                  {unmappedStations.map((st) => (
                    <li key={st.id} className="rounded border border-slate-200 px-2 py-1">
                      {st.name} ({st.code})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : selection ? (
          selection.kind === 'incident' ? (
            renderIncidentInspector(selection.item)
          ) : selection.kind === 'event' ? (
            renderEventInspector(selection.item)
          ) : selection.kind === 'station' ? (
            renderStationInspector(selection.item)
          ) : selection.kind === 'officer' ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-mono text-[11px] text-slate-500">
                    FIELD OFFICER · {selection.item.badgeNumber || selection.item.id}
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{selection.item.name}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => onSelect(null)}
                  className="rounded border border-slate-200 px-2 py-0.5 text-[11px]"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    selection.item.telemetryFreshness === 'live'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-amber-300 bg-amber-50 text-amber-900'
                  }`}
                >
                  <Radio className="inline w-3 h-3 mr-1" />
                  {selection.item.telemetryFreshness === 'live'
                    ? 'LIVE TELEMETRY'
                    : 'STALE TELEMETRY (>2m)'}
                </span>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5">
                  {selection.item.status}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Station / Team:</span>
                  <span className="font-medium">
                    {selection.item.stationName || 'City Pool'}
                    {selection.item.teamName ? ` · ${selection.item.teamName}` : ''}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Last Telemetry:</span>
                  <span>{formatRelativeAge(selection.item.lastTelemetryAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Active Assignments:</span>
                  <span className="font-semibold">{selection.item.activeAssignmentCount ?? 0}</span>
                </div>
              </div>
              <Link
                href="/city/dispatch/resources"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Users className="w-3.5 h-3.5" />
                Manage Officers & Resources
              </Link>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-mono text-[11px] uppercase text-slate-500">
                    {selection.kind}
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{selection.item.name}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => onSelect(null)}
                  className="rounded border border-slate-200 px-2 py-0.5 text-[11px]"
                >
                  Clear
                </button>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Status:</span>
                  <span className="font-semibold">{selection.item.status || 'Active'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Coordinates:</span>
                  <span className="font-mono">
                    {formatCoordsOrUnavailable(selection.item.lat, selection.item.lng)}
                  </span>
                </div>
              </div>
              <Link
                href="/city/dispatch/resources"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-50"
              >
                View Resource Directory
              </Link>
            </div>
          )
        ) : (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="font-bold text-slate-900 mb-1">
                {mapData.city.name} Operational Snapshot
              </div>
              <p className="text-slate-600 leading-relaxed">
                Select any marker on the map to inspect verified vs unverified intelligence, unit
                telemetry freshness, or station coverage.
              </p>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <div className="rounded border border-slate-200 bg-white p-2">
                  <div className="text-[10px] text-slate-500 uppercase">Incidents</div>
                  <div className="text-base font-bold text-slate-900">
                    {mapData.incidents.length}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white p-2">
                  <div className="text-[10px] text-slate-500 uppercase">Live Units</div>
                  <div className="text-base font-bold text-emerald-700">
                    {mapData.meta.liveOfficersCount}
                  </div>
                </div>
              </div>
            </div>

            {mapData.city.jurisdictionType === 'campus' && (
              <div className="rounded-lg border border-purple-200 bg-purple-50 p-2.5 text-purple-950 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-purple-700 mt-0.5" />
                <div>
                  <span className="font-bold">Campus Test Workspace:</span> Displaying Aditya
                  Campus geofence and local hackathon station overlay (not an official municipal
                  police boundary).
                </div>
              </div>
            )}

            <div>
              <h4 className="font-bold text-slate-800 mb-1.5">Recent Priority Incidents</h4>
              {activeMappedIncidents.length === 0 ? (
                <p className="text-slate-500">No incidents match the active map filters.</p>
              ) : (
                <div className="space-y-1.5">
                  {activeMappedIncidents.map((inc) => (
                    <button
                      key={inc.id}
                      type="button"
                      onClick={() => {
                        onSelect({ kind: 'incident', item: inc });
                        if (
                          inc.hasValidCoordinates &&
                          inc.locationLat != null &&
                          inc.locationLng != null
                        ) {
                          onFocusCoords(inc.locationLat, inc.locationLng, 16);
                        }
                      }}
                      className="w-full text-left rounded-lg border border-slate-200 p-2 hover:bg-slate-50 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[10px] text-slate-500">
                          {inc.referenceNumber || inc.id}
                        </span>
                        <span
                          className={`rounded-full border px-1.5 py-0.5 text-[10px] ${urgencyBadgeClass(
                            inc.urgency
                          )}`}
                        >
                          {(inc.urgency || 'medium').toUpperCase()}
                        </span>
                      </div>
                      <div className="font-semibold text-slate-900 truncate mt-0.5">
                        {inc.title}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatLifecycleLabel(inc.lifecycleState)} ·{' '}
                        {inc.hasValidCoordinates ? 'Click to center map' : 'No GPS coordinates'}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
