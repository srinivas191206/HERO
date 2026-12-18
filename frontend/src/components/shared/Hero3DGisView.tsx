'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Building2, ExternalLink, Globe2, MapPin, Maximize2, Minimize2, RefreshCw, ShieldAlert, Siren, Warehouse
} from 'lucide-react';
import { Incident, User } from '../../types';
import { isTrustedSameOriginEvent } from '../../utils/originValidation';
import { AP_DISTRICTS, TacticalFacility3D, matchApDistrict } from '../../utils/apDistricts';

export interface FlyTo3DTarget {
  id?: string;
  name: string;
  query?: string;
  lat: number;
  lng: number;
  kind?: 'station' | 'incident' | 'shelter' | 'officer' | 'facility' | 'landmark';
  levels?: number;
  floor?: string;
  districtName?: string;
  description?: string;
  altitude?: number;
}

interface Hero3DGisViewProps {
  mode: 'state' | 'district';
  districtName?: string;
  districtCode?: string;
  centerLat?: number;
  centerLng?: number;
  districts?: Array<{
    id: string;
    name: string;
    code: string;
    centerLat: number;
    centerLng: number;
    sosCount?: number;
  }>;
  officers?: User[];
  incidents?: Incident[];
  facilities?: TacticalFacility3D[];
  pendingFlyTo?: FlyTo3DTarget | null;
  onEntitySelectedFrom3D?: (payload: {
    kind: string;
    name?: string;
    lat?: number;
    lng?: number;
    id?: string;
  }) => void;
  selectedDistrictValue?: string;
  onDistrictSelectChange?: (districtName: string) => void;
  liveTemperatures?: Record<string, number>;
  temperatureText?: string | null;
  isNetworkOnline?: boolean;
  className?: string;
  // 2D/3D Camera synchronization
  onCameraChange?: (camera: { lat: number; lng: number; zoom: number; heading?: number; pitch?: number }) => void;
  cameraFrom2D?: { lat: number; lng: number; zoom: number; heading?: number; pitch?: number } | null;
}

export const Hero3DGisView = ({
  mode,
  districtName,
  districtCode,
  centerLat,
  centerLng,
  districts = [],
  officers = [],
  incidents = [],
  facilities = [],
  pendingFlyTo = null,
  onEntitySelectedFrom3D,
  selectedDistrictValue,
  onDistrictSelectChange,
  liveTemperatures,
  temperatureText = null,
  isNetworkOnline = true,
  className = '',
  onCameraChange,
  cameraFrom2D
}: Hero3DGisViewProps) => {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [isReady, setIsReady] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [isBooting, setIsBooting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [slowLoad, setSlowLoad] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null);
  const [activeShortcutId, setActiveShortcutId] = useState<string>('root');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const handleRetryViewer = React.useCallback(() => {
    setIsReady(false);
    setIframeLoaded(false);
    setIsBooting(false);
    setLoadError(null);
    setSlowLoad(false);
    setReloadNonce(n => n + 1);
  }, []);

  const initialSrc = React.useMemo(() => {
    const params = new URLSearchParams();
    if (mode === 'state') {
      params.set('mode', 'state');
    } else if (districtName) {
      params.set('district', districtName);
      if (centerLat != null && centerLng != null) {
        params.set('lat', String(centerLat));
        params.set('lng', String(centerLng));
      }
    }
    return `/gis-3d/viewer.html?${params.toString()}`;
    // Keep initial iframe src stable so switching districts or shortcuts uses postMessage instead of full WebGL reload
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const postTo3DGis = React.useCallback((message: { type: string; payload?: unknown }) => {
    const win = iframeRef.current?.contentWindow;
    if (!win || typeof window === 'undefined' || window.location.origin === 'null') return;
    win.postMessage(message, window.location.origin);
  }, []);

  // Track native browser Fullscreen API state (single fullscreen mechanism shared across UI & viewer)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (typeof document === 'undefined') return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (workspaceRef.current?.requestFullscreen) {
        await workspaceRef.current.requestFullscreen();
      }
    } catch (err) {
      console.warn('Fullscreen toggle failed:', err);
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedSameOriginEvent(event)) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const { type, payload } = event.data || {};
      if (type === 'HERO_GIS_BOOTING') {
        setIsBooting(true);
        setLoadError(null);
      } else if (type === 'HERO_GIS_READY') {
        setIsReady(true);
        setIsBooting(false);
        setLoadError(null);
        setSlowLoad(false);
      } else if (type === 'HERO_GIS_ERROR') {
        setIsBooting(false);
        setLoadError(payload?.message || '3D Geospatial engine failed to initialize.');
      } else if (type === 'HERO_3D_ENTITY_SELECTED') {
        if (payload?.name) setSelectedLabel(payload.name);
        if (payload?.id) setActiveShortcutId(String(payload.id));
        onEntitySelectedFrom3D?.(payload);
      } else if (type === 'HERO_CAMERA_CHANGED') {
        // Receive camera changes from 3D viewer
        onCameraChange?.(payload);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onEntitySelectedFrom3D, onCameraChange]);

  // Handshake: ping the viewer until it answers READY, so a READY
  // posted before this listener registered is not lost forever.
  useEffect(() => {
    if (isReady || loadError) return;
    const ping = window.setInterval(() => postTo3DGis({ type: 'HERO_PING' }), 1000);
    postTo3DGis({ type: 'HERO_PING' });
    return () => window.clearInterval(ping);
  }, [isReady, loadError, reloadNonce, postTo3DGis]);

  useEffect(() => {
    if (isReady || loadError) return;
    const timer = window.setTimeout(() => {
      setSlowLoad(true);
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [isReady, loadError, reloadNonce]);

  // Sync districts, officers, incidents, stations, and shelters whenever data or readiness updates
  useEffect(() => {
    if (!isReady) return;
    const stations = facilities.filter(f => f.kind === 'station');
    const shelters = facilities.filter(f => f.kind === 'shelter');

    postTo3DGis({
      type: 'HERO_SYNC_ENTITIES',
      payload: {
        mode,
        district: districtName ? { name: districtName, code: districtCode, centerLat, centerLng } : undefined,
        districts,
        officers,
        incidents: incidents.map(i => ({ ...i, districtName })),
        stations: stations.map(s => ({ ...s, districtName })),
        shelters: shelters.map(sh => ({ ...sh, districtName }))
      }
    });
  }, [isReady, mode, districtName, districtCode, centerLat, centerLng, districts, officers, incidents, facilities, postTo3DGis]);

  // Fly camera on state/district change via postMessage without reloading the iframe
  useEffect(() => {
    if (!isReady) return;
    if (mode === 'state' && !districtName) {
      postTo3DGis({
        type: 'HERO_SHOW_STATE_AP',
        payload: { districts, fly: true }
      });
    } else if (districtName || (centerLat != null && centerLng != null)) {
      postTo3DGis({
        type: 'HERO_SELECT_DISTRICT',
        payload: {
          name: districtName,
          code: districtCode,
          lat: centerLat,
          lng: centerLng,
          altitude: 28000
        }
      });
    }
  }, [isReady, mode, districtName, districtCode, centerLat, centerLng, postTo3DGis, districts]);

  // Trigger camera fly-to + vertical inspection when external pendingFlyTo target updates
  useEffect(() => {
    if (!isReady || !pendingFlyTo) return;
    postTo3DGis({
      type: 'HERO_FLY_TO',
      payload: {
        ...pendingFlyTo,
        inspect: true
      }
    });
  }, [isReady, pendingFlyTo, postTo3DGis]);

  const handleFlyToTarget = (target: FlyTo3DTarget) => {
    setSelectedLabel(target.name);
    setActiveShortcutId(target.id || target.name);
    postTo3DGis({
      type: 'HERO_FLY_TO',
      payload: {
        ...target,
        districtName: target.districtName || districtName,
        inspect: true
      }
    });
  };

  // Sync camera from 2D map to 3D viewer
  useEffect(() => {
    if (!isReady || !cameraFrom2D) return;
    const { lat, lng, zoom, heading = 0, pitch = -58 } = cameraFrom2D;
    // Convert Leaflet zoom (0-19) to Cesium altitude
    // Rough approximation: altitude = 591657550 * 2^(-zoom)
    const altitude = Math.max(500, 591657550 * Math.pow(2, -zoom));
    postTo3DGis({
      type: 'HERO_FLY_TO',
      payload: {
        lat,
        lng,
        altitude,
        heading,
        pitch,
        duration: 1.0
      }
    });
  }, [isReady, cameraFrom2D, postTo3DGis]);

  const handleResetDistrictView = () => {
    setSelectedLabel(null);
    setActiveShortcutId('root');
    if (mode === 'state' && !districtName) {
      postTo3DGis({ type: 'HERO_SHOW_STATE_AP', payload: { districts, fly: true } });
    } else {
      postTo3DGis({
        type: 'HERO_SELECT_DISTRICT',
        payload: {
          name: districtName,
          code: districtCode,
          lat: centerLat,
          lng: centerLng,
          altitude: 28000
        }
      });
    }
  };

  // Only list incidents with genuine GPS coordinates (never fabricate coords)
  const activeIncidentsWithCoords = incidents.filter(
    i => i.status !== 'Closed' && i.status !== 'Resolved' && i.locationLat != null && i.locationLng != null
  );

  const matchedAp = matchApDistrict(districtName);
  const resolvedLat = centerLat ?? matchedAp?.centerLat;
  const resolvedLng = centerLng ?? matchedAp?.centerLng;
  const liveDistTemp = matchedAp && liveTemperatures ? liveTemperatures[matchedAp.district] : undefined;
  const effectiveTempDisplay =
    temperatureText ??
    (liveDistTemp != null
      ? `${liveDistTemp}°C Live`
      : matchedAp?.peakTmax != null
        ? `Peak ${matchedAp.peakTmax}°C (${matchedAp.peakMandal})`
        : null);

  const activeInspectionName = selectedLabel || pendingFlyTo?.name || null;

  return (
    <div
      ref={workspaceRef}
      className={`relative w-full h-full flex flex-col bg-white border border-slate-200 shadow-xs overflow-hidden ${
        isFullscreen ? 'rounded-none border-0 h-screen w-screen' : 'rounded-2xl'
      } ${className}`}
    >
      {/* Unified Light Context Header */}
      <div className="flex-shrink-0 bg-white border-b border-slate-100 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#EEF4FD] border border-[#DCE7F7] text-[#0788C9] flex items-center justify-center flex-shrink-0">
            <Box className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[#0B193D] tracking-tight truncate">
              HERO 3D GIS
            </h2>
            <p className="text-xs text-slate-500 font-medium truncate mt-0.5">
              {districtName ? (
                <>
                  <span>
                    {districtName} ({districtCode || matchedAp?.code || 'AP'})
                  </span>
                  {resolvedLat != null && resolvedLng != null && (
                    <span>
                      {' '}
                      • Lat {resolvedLat.toFixed(4)}° N, Long {resolvedLng.toFixed(4)}° E
                    </span>
                  )}
                  
                </>
              ) : (
                <span>
                  All 28 Andhra Pradesh Districts
                </span>
              )}
              {activeInspectionName && (
                <span className="text-[#0788C9] font-semibold">
                  {' '}
                  • Focus: {activeInspectionName}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Right Controls: Live Status, District Selector, Fullscreen Toggle */}
        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${
              loadError || !isNetworkOnline
                ? 'bg-red-50 border-red-200 text-[#D93636]'
                : isReady
                  ? 'bg-emerald-50 border-emerald-200 text-[#16A477]'
                  : 'bg-amber-50 border-amber-200 text-[#D99A28]'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                loadError || !isNetworkOnline
                  ? 'bg-[#D93636]'
                  : isReady
                    ? 'bg-[#16A477] animate-pulse'
                    : 'bg-[#D99A28]'
              }`}
            />
            <span>
              {!isNetworkOnline ? 'Offline' : loadError ? 'Error' : isReady ? 'Live' : 'Initializing...'}
            </span>
          </span>

          {onDistrictSelectChange && (
            <select
              aria-label="Select Andhra Pradesh District for 3D GIS"
              value={selectedDistrictValue ?? ''}
              onChange={(e) => {
                setSelectedLabel(null);
                setActiveShortcutId('root');
                onDistrictSelectChange(e.target.value);
              }}
              className="bg-[#F5F8FC] border border-slate-200 hover:border-[#0788C9] rounded-xl px-3 py-1.5 text-xs font-semibold text-[#0B193D] focus:outline-none focus:border-[#0788C9] cursor-pointer max-w-[230px]"
            >
              <option value="">All 28 AP Districts (State View)</option>
              {AP_DISTRICTS.map(d => {
                const temp = liveTemperatures?.[d.district];
                return (
                  <option key={d.district} value={d.district}>
                    {d.district} ({d.code})
                    
                  </option>
                );
              })}
            </select>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            title={isFullscreen ? 'Exit Fullscreen' : 'Expand 3D GIS Workspace'}
            className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-[#F5F8FC] text-[#0B193D] transition cursor-pointer inline-flex items-center gap-1.5 text-xs font-semibold"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-4 h-4 text-[#0788C9]" aria-hidden="true" />
                <span className="hidden sm:inline">Exit Fullscreen</span>
              </>
            ) : (
              <Maximize2 className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Cesium 3D viewer (single toolbar above; no shortcut chip bar) */}
      <div className="relative flex-1 w-full min-h-[540px] bg-slate-950 overflow-hidden">
        <iframe
          key={reloadNonce}
          ref={iframeRef}
          src={initialSrc}
          title="HERO 3D GIS"
          className="absolute inset-0 w-full h-full border-0 block bg-black"
          allow="fullscreen; geolocation"
          onLoad={() => {
            setIframeLoaded(true);
            try {
              const doc = iframeRef.current?.contentDocument;
              if (doc && !doc.getElementById('cesium-container')) {
                setLoadError('3D GIS viewer page (/gis-3d/viewer.html) failed to load.');
              }
            } catch {
              // Cross-context access guard
            }
          }}
          onError={() => {
            setLoadError('Failed to load the 3D GIS viewer frame.');
          }}
        />

        {(!isReady || loadError) && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center px-6 text-center bg-slate-950/90 backdrop-blur-[2px]">
            {loadError ? (
              <div className="max-w-md rounded-2xl border border-red-500/40 bg-slate-900/95 p-5 shadow-xl space-y-3">
                <p className="text-sm font-bold text-red-400">3D GIS Engine Could Not Start</p>
                <p className="text-xs text-slate-300 leading-relaxed">{loadError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleRetryViewer}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0788C9] hover:bg-[#0671A8] text-white text-xs font-bold cursor-pointer transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    Retry 3D Viewer
                  </button>
                  <a
                    href={initialSrc}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    Open Direct Viewer
                  </a>
                </div>
              </div>
            ) : (
              <div className="max-w-md space-y-3">
                <div className="w-10 h-10 mx-auto rounded-full border-2 border-sky-500/30 border-t-sky-400 animate-spin" />
                <div>
                  <p className="text-sm font-bold text-slate-100">
                    {isBooting || iframeLoaded
                      ? 'Initializing 3D Geospatial Engine...'
                      : 'Loading 3D GIS Engine & Terrain Assets...'}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    {isBooting || iframeLoaded
                      ? 'Setting up Cesium WebGL globe, satellite imagery & 28 AP districts'
                      : 'Streaming Cesium WebGL runtime & 3D district spatial layers'}
                  </p>
                </div>
                {slowLoad && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={handleRetryViewer}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      Retry 3D Viewer
                    </button>
                    <a
                      href={initialSrc}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-semibold transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      Open in New Tab
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
