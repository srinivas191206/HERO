'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import { getDefaultRouteForRole } from '../../auth/permissions';
import { useApp } from '../../context/AppContext';
import { useI18n } from '../../context/I18nContext';
import { HUDPanel } from '../../components/ui/HUDPanel';
import { FlyTo3DTarget } from '../../components/shared/Hero3DGisView';
import { matchApDistrict } from '../../utils/apDistricts';
import { clientEventBus } from '../../services/events/EventBus';
import { SyncClient } from '../../services/sync/SyncClient';
import { SyncStatusBanner } from '../../components/shared/SyncStatusBanner';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  BarChart3,
  BellOff,
  Building2,
  Camera,
  CheckCircle2,
  Clock,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  Radio,
  RadioTower,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  Users
} from 'lucide-react';
import type {
  City,
  FacilitiesSummary,
  Facility,
  FacilityCategory,
  Incident,
  Message,
  PoliceStation,
  User
} from '../../types';
import { clientCommunicationEngine } from '../../services/communication/CommunicationEngine';
import { SupabaseStateClient } from '../../services/cloud/SupabaseStateClient';
import {
  DistrictOverviewResponse,
  DistrictPortalService,
  DistrictResourceDirectoryResponse
} from '../../services/district/DistrictPortalService';
import { DistrictDashboardSection } from '../../components/command/DistrictDashboardSection';
import { DistrictLiveOperationsSection } from '../../components/command/DistrictLiveOperationsSection';
import { DistrictJurisdictionsSection } from '../../components/command/DistrictJurisdictionsSection';
import { DistrictCoordinationSection } from '../../components/command/DistrictCoordinationSection';
import { DistrictEscalationsSection } from '../../components/command/DistrictEscalationsSection';
import { DistrictResourcesSection } from '../../components/command/DistrictResourcesSection';
import { DistrictMapSection } from '../../components/command/DistrictMapSection';
import { DistrictAnalyticsSection } from '../../components/command/DistrictAnalyticsSection';
import { DistrictAdminSection } from '../../components/command/DistrictAdminSection';

export default function CommandCenterDashboard() {
  const router = useRouter();
  const { user, logout, token, authMode, isAuthenticated, isLoading, isForcedOffline, simulateOfflineToggle } =
    useAuth();
  const { isOnline, activeAlerts, clearAlerts, queueSize } = useApp();
  const { t } = useI18n();
  const dt = t.portals.command;

  // State Admin may pass ?districtId=... when inspecting; Dispatchers are strictly locked to user.districtId
  const [stateAdminDistrictOverride, setStateAdminDistrictOverride] = useState<string | null>(null);
  const [initialIncidentId, setInitialIncidentId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const qDist = params.get('districtId');
      const qInc = params.get('incidentId');
      if (qDist && user?.role === 'state_admin') setStateAdminDistrictOverride(qDist);
      if (qInc) setInitialIncidentId(qInc);
    }
  }, [user?.role]);

  const effectiveDistrictId =
    user?.role === 'state_admin' ? stateAdminDistrictOverride || user?.districtId || 'd_eluru' : user?.districtId || 'd_eluru';
  const districtQuery =
    user?.role === 'state_admin' && stateAdminDistrictOverride
      ? `?districtId=${encodeURIComponent(stateAdminDistrictOverride)}`
      : '';

  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [refreshKey, setRefreshKey] = useState<number>(0);

  // Core District Overview & Directory state
  const [overviewData, setOverviewData] = useState<DistrictOverviewResponse | null>(null);
  const [resourcesData, setResourcesData] = useState<DistrictResourceDirectoryResponse | null>(null);
  const [cities, setCities] = useState<City[]>([]);
  const [policeStations, setPoliceStations] = useState<PoliceStation[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilitySummary, setFacilitySummary] = useState<FacilitiesSummary | null>(null);
  const [officers, setOfficers] = useState<User[]>([]);
  const officersRef = useRef<User[]>([]);
  useEffect(() => {
    officersRef.current = officers;
  }, [officers]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loadingOverview, setLoadingOverview] = useState<boolean>(true);

  const [syncStatus, setSyncStatus] = useState<{
    districtName: string;
    districtCode: string;
    districtStatus: string;
    pendingCount: number;
    lastSyncAt: number | null;
    cloudConfigured: boolean;
    linkOnline?: boolean;
    availableDistricts?: Array<{
      id: string;
      code: string;
      name: string;
      status: string;
      center_lat?: number;
      center_lng?: number;
    }>;
  } | null>(null);
  const [lanIPs, setLanIPs] = useState<string[]>([]);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [lastLocalSyncAt, setLastLocalSyncAt] = useState<number | null>(null);
  const [isCachedDistrictData, setIsCachedDistrictData] = useState<boolean>(false);

  // Cross-section navigation / inspection targets
  const [selectedJurisdictionId, setSelectedJurisdictionId] = useState<string | null>(null);
  const [liveDossierIncidentId, setLiveDossierIncidentId] = useState<string | null>(null);
  const [coordFocusIncidentId, setCoordFocusIncidentId] = useState<string | null>(null);
  const [escalationSubTab, setEscalationSubTab] = useState<'incoming' | 'state'>('incoming');
  const [escalationFocusId, setEscalationFocusId] = useState<string | null>(null);
  const [escalationStateIncId, setEscalationStateIncId] = useState<string | null>(null);

  // Map & 3D GIS state (Section G)
  const [mapMode, setMapMode] = useState<'2d' | '3d'>('2d');
  const [selectedStationId, setSelectedStationId] = useState<string>('all');
  const [selectedMapIncidentId, setSelectedMapIncidentId] = useState<string | null>(null);
  const [pending3dFlyTo, setPending3dFlyTo] = useState<FlyTo3DTarget | null>(null);

  // Preserved Mesh Comms, PTT & Cryptographic Evidence state
  const [chatMessages, setChatMessages] = useState<Message[]>([]);
  const [evidenceLogs, setEvidenceLogs] = useState<any[]>([]);
  const [chatTargetStationId, setChatTargetStationId] = useState<string>('broadcast');
  const [chatMessage, setChatMessage] = useState<string>('');
  const [commsFeedback, setCommsFeedback] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [isPttActive, setIsPttActive] = useState<boolean>(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const pttStreamRef = useRef<MediaStream | null>(null);

  // Emergency Siren Alert State
  const alarmAudioCtxRef = useRef<AudioContext | null>(null);
  const [isAlarmRinging, setIsAlarmRinging] = useState<boolean>(false);
  const alarmManuallyMutedRef = useRef<boolean>(false);

  useEffect(() => {
    if (initialIncidentId) {
      setLiveDossierIncidentId(initialIncidentId);
      setActiveTab('operations');
      setInitialIncidentId(null);
    }
  }, [initialIncidentId]);

  useEffect(() => {
    if (activeTab === 'comms') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, activeTab]);

  useEffect(() => {
    if (!isLoading) {
      if (!isAuthenticated) {
        router.replace('/login');
      } else if (user?.role !== 'dispatcher' && user?.role !== 'state_admin') {
        router.replace(getDefaultRouteForRole(user?.role));
      }
    }
  }, [isAuthenticated, user, isLoading, router]);

  const getBackendUrl = () => {
    if (typeof window !== 'undefined') {
      const savedIp = localStorage.getItem('tactical_server_ip');
      if (savedIp) return `http://${savedIp}:5001`;
      return `http://${window.location.hostname}:5001`;
    }
    return 'http://localhost:5001';
  };

  const playLoopingSiren = () => {
    if (typeof window === 'undefined' || alarmAudioCtxRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const audioCtx = new AudioCtx();
      alarmAudioCtxRef.current = audioCtx;
      const osc = audioCtx.createOscillator();
      const lfo = audioCtx.createOscillator();
      const lfoGain = audioCtx.createGain();
      const mainGain = audioCtx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = 650;
      lfo.frequency.value = 1.5;
      lfoGain.gain.value = 180;
      mainGain.gain.value = 0.05;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      osc.connect(mainGain);
      mainGain.connect(audioCtx.destination);
      lfo.start();
      osc.start();
      setIsAlarmRinging(true);
    } catch {
      // ignore autoplay block
    }
  };

  const stopSiren = () => {
    try {
      if (alarmAudioCtxRef.current) {
        alarmAudioCtxRef.current.close();
        alarmAudioCtxRef.current = null;
      }
    } catch {}
    setIsAlarmRinging(false);
  };

  const muteAlarm = () => {
    stopSiren();
    alarmManuallyMutedRef.current = true;
  };

  useEffect(() => {
    return () => {
      try {
        alarmAudioCtxRef.current?.close();
      } catch {}
      if (pttStreamRef.current) {
        try {
          pttStreamRef.current.getTracks().forEach(t => t.stop());
        } catch {}
      }
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'comms') {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        navigator.mediaDevices
          .getUserMedia({ audio: true })
          .then(stream => {
            pttStreamRef.current = stream;
          })
          .catch(() => {});
      }
    } else if (pttStreamRef.current) {
      try {
        pttStreamRef.current.getTracks().forEach(t => t.stop());
      } catch {}
      pttStreamRef.current = null;
    }
  }, [activeTab]);

  const districtInFlightRef = useRef(false);
  const districtRefreshQueuedRef = useRef(false);
  const districtRealtimeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchDistrictState = useCallback(async () => {
    if (!token) return;
    if (districtInFlightRef.current) {
      districtRefreshQueuedRef.current = true;
      return;
    }
    districtInFlightRef.current = true;
    try {
      if (authMode === 'cloud') {
        const snap = await SupabaseStateClient.fetchDistrictSnapshot(token, effectiveDistrictId);
        setOfficers(snap.officers);
        setIncidents(snap.incidents);
        setChatMessages(snap.messages);
        setEvidenceLogs(snap.evidence);
        setSyncStatus({
          districtName: snap.district?.name || effectiveDistrictId,
          districtCode: snap.district?.code || 'CLOUD',
          districtStatus: snap.district?.status || 'offline',
          pendingCount: 0,
          lastSyncAt: snap.district?.last_sync_at || null,
          cloudConfigured: true
        });
        setLoadingOverview(false);
        return;
      }

      const [
        ovRes,
        resDir,
        citiesRes,
        offRes,
        incRes,
        stRes,
        facRes,
        msgRes,
        evRes,
        syncRes,
        healthRes
      ] = await Promise.all([
        DistrictPortalService.fetchOverview(token, user?.role === 'state_admin' ? stateAdminDistrictOverride : null).catch(
          () => null
        ),
        DistrictPortalService.fetchResources(token, {
          districtId: user?.role === 'state_admin' ? stateAdminDistrictOverride : null
        }).catch(() => null),
        fetch(`${getBackendUrl()}/api/cities?includeInactive=true${districtQuery ? `&districtId=${encodeURIComponent(stateAdminDistrictOverride!)}` : ''}`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch(`${getBackendUrl()}/api/officers${districtQuery}`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${getBackendUrl()}/api/incidents${districtQuery}`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${getBackendUrl()}/api/police-stations${districtQuery}`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch(`${getBackendUrl()}/api/facilities${districtQuery}`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch(`${getBackendUrl()}/api/messages${districtQuery}`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${getBackendUrl()}/api/evidence${districtQuery}`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${getBackendUrl()}/api/sync/status${districtQuery}`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${getBackendUrl()}/health`).catch(() => null)
      ]);

      if (ovRes) setOverviewData(ovRes);
      if (resDir) setResourcesData(resDir);
      if (citiesRes.ok) setCities(await citiesRes.json());
      if (offRes.ok) {
        const offList = await offRes.json();
        setOfficers(offList);
        const sosCnt = offList.filter((o: any) => o.status === 'Emergency').length;
        if (sosCnt > 0) {
          if (!alarmManuallyMutedRef.current) playLoopingSiren();
        } else {
          stopSiren();
          alarmManuallyMutedRef.current = false;
        }
      }
      if (incRes.ok) setIncidents(await incRes.json());
      if (stRes.ok) setPoliceStations(await stRes.json());
      if (facRes.ok) {
        const fData = await facRes.json();
        setFacilities(fData.facilities || []);
        setFacilitySummary(fData.summary || null);
      }
      if (msgRes.ok) setChatMessages(await msgRes.json());
      if (evRes.ok) setEvidenceLogs(await evRes.json());
      if (syncRes.ok) setSyncStatus(await syncRes.json());
      if (healthRes && healthRes.ok) {
        const hd = await healthRes.json();
        setLanIPs(hd.lanIPs || []);
      }

      if (ovRes || incRes.ok) {
        const now = Date.now();
        setLastLocalSyncAt(now);
        setIsCachedDistrictData(false);
        if (user?.id) {
          SyncClient.savePortalSnapshot('district_overview', user.id, effectiveDistrictId, {
            overviewData: ovRes || overviewData,
            resourcesData: resDir || resourcesData
          });
          void SyncClient.fetchDeltaChanges(getBackendUrl(), token, `district:${effectiveDistrictId}`).catch(() => null);
        }
      } else if (user?.id) {
        const cached = SyncClient.loadPortalSnapshot<any>('district_overview', user.id, effectiveDistrictId);
        if (cached) {
          if (cached.data?.overviewData) setOverviewData(cached.data.overviewData);
          if (cached.data?.resourcesData) setResourcesData(cached.data.resourcesData);
          setLastLocalSyncAt(cached.cachedAt);
          setIsCachedDistrictData(true);
        }
      }
    } catch (err) {
      console.error('Failed to sync District Command data:', err);
      if (user?.id) {
        const cached = SyncClient.loadPortalSnapshot<any>('district_overview', user.id, effectiveDistrictId);
        if (cached) {
          if (cached.data?.overviewData) setOverviewData(cached.data.overviewData);
          if (cached.data?.resourcesData) setResourcesData(cached.data.resourcesData);
          setLastLocalSyncAt(cached.cachedAt);
          setIsCachedDistrictData(true);
        }
      }
    } finally {
      districtInFlightRef.current = false;
      setLoadingOverview(false);
      if (districtRefreshQueuedRef.current) {
        districtRefreshQueuedRef.current = false;
        void fetchDistrictState();
      }
    }
  }, [token, authMode, effectiveDistrictId, districtQuery, user?.role, user?.id, stateAdminDistrictOverride]);

  // Socket room switch strictly for State Admin inspecting a district
  useEffect(() => {
    if (user?.role !== 'state_admin' || !stateAdminDistrictOverride || authMode !== 'local') return;
    const transport = clientCommunicationEngine.getTransport() as any;
    if (transport?.switchDistrict) {
      transport.switchDistrict(stateAdminDistrictOverride);
    }
  }, [stateAdminDistrictOverride, authMode, user?.role]);

  useEffect(() => {
    if (!token) return;
    fetchDistrictState();
    const interval = setInterval(fetchDistrictState, 10000);
    const unsubReconn = clientEventBus.subscribe('socket:reconnected', () => {
      void fetchDistrictState();
    });
    const unsubNet = clientEventBus.subscribe('network:online', () => {
      void fetchDistrictState();
    });
    return () => {
      clearInterval(interval);
      unsubReconn();
      unsubNet();
    };
  }, [token, fetchDistrictState]);

  // Subscribe to authorized Socket.IO EventBus updates (with clean REST fallback on event receipt)
  useEffect(() => {
    const triggerRefresh = () => {
      if (districtRealtimeDebounceRef.current) clearTimeout(districtRealtimeDebounceRef.current);
      districtRealtimeDebounceRef.current = setTimeout(() => {
        setRefreshKey(k => k + 1);
        void fetchDistrictState();
      }, 750);
    };

    const unsubs = [
      clientEventBus.subscribe('officer:status_change', triggerRefresh),
      clientEventBus.subscribe('officer:telemetry', (data: any) => {
        if (!data?.userId) return;
        const now = data.lastHeartbeat || Date.now();
        setOfficers(prev =>
          prev.map(off =>
            off.id === data.userId
              ? {
                  ...off,
                  battery: data.battery ?? off.battery,
                  status: data.status ?? off.status,
                  lastHeartbeat: now,
                  location: data.location
                    ? {
                        latitude: data.location.lat,
                        longitude: data.location.lng,
                        heading: data.location.heading ?? null,
                        speed: data.location.speed ?? null,
                        accuracy: data.location.accuracy ?? null,
                        networkQuality: data.networkQuality ?? null,
                        timestamp: now
                      }
                    : off.location
                }
              : off
          )
        );
      }),
      clientEventBus.subscribe('sos:received', () => {
        alarmManuallyMutedRef.current = false;
        playLoopingSiren();
        setRefreshKey(k => k + 1);
        void fetchDistrictState();
      }),
      clientEventBus.subscribe('incident:updated', triggerRefresh),
      clientEventBus.subscribe('incident:acknowledged', triggerRefresh),
      clientEventBus.subscribe('assignment:created', triggerRefresh),
      clientEventBus.subscribe('assignment:updated', triggerRefresh),
      clientEventBus.subscribe('escalation:created', triggerRefresh),
      clientEventBus.subscribe('escalation:updated', triggerRefresh),
      clientEventBus.subscribe('timeline:updated', triggerRefresh),
      clientEventBus.subscribe('city:users_updated', triggerRefresh),
      clientEventBus.subscribe('message:received', (msg: Message) => {
        setChatMessages(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
      }),
      clientEventBus.subscribe('evidence:received', (ev: any) => {
        setEvidenceLogs(prev => {
          if (prev.some(e => e.id === ev.id)) return prev;
          const off = officersRef.current.find(o => o.id === ev.officerId);
          return [{ ...ev, officerName: off ? off.name : `Officer ${ev.officerId}` }, ...prev];
        });
      }),
      clientEventBus.subscribe('voice:stream_received', (data: any) => {
        if (user && data.senderId === user.id) return;
        if (data.audioData?.startsWith('MOCK_SPEECH:')) {
          const text = data.audioData.replace('MOCK_SPEECH:', '');
          if (typeof window !== 'undefined' && window.speechSynthesis) {
            const u = new SpeechSynthesisUtterance(text);
            const savedLang = window.localStorage.getItem('hero_language');
            u.lang = savedLang === 'te' ? 'te-IN' : savedLang === 'hi' ? 'hi-IN' : 'en-IN';
            u.rate = 0.95;
            window.speechSynthesis.speak(u);
          }
        } else if (data.audioData) {
          new Audio(data.audioData).play().catch(() => {});
        }
      })
    ];

    return () => {
      if (districtRealtimeDebounceRef.current) {
        clearTimeout(districtRealtimeDebounceRef.current);
        districtRealtimeDebounceRef.current = null;
      }
      unsubs.forEach(fn => fn());
    };
  }, [user?.id, fetchDistrictState]);

  if (isLoading || !user || (user.role !== 'dispatcher' && user.role !== 'state_admin')) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-slate-50 font-sans text-xs uppercase tracking-widest text-slate-400 min-h-screen gap-3">
        <RefreshCw className="w-6 h-6 animate-spin text-sky-600" />
        <span>Authorizing District Command Portal...</span>
        <button
          type="button"
          onClick={() => router.replace('/login')}
          className="mt-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 text-[11px] font-bold normal-case tracking-normal cursor-pointer"
        >
          Return to Login
        </button>
      </div>
    );
  }

  const activeDistrictMeta = (() => {
    const d = overviewData?.district || syncStatus?.availableDistricts?.find(x => x.id === effectiveDistrictId);
    const ap = matchApDistrict(d?.name || syncStatus?.districtName || d?.code || syncStatus?.districtCode);
    const lat = (d as any)?.centerLat ?? (d as any)?.center_lat ?? ap?.centerLat ?? 17.0146;
    const lng = (d as any)?.centerLng ?? (d as any)?.center_lng ?? ap?.centerLng ?? 81.1826;
    const name = overviewData?.district?.name || ap?.district || syncStatus?.districtName || 'District Command';
    const code = overviewData?.district?.code || d?.code || syncStatus?.districtCode || ap?.code || 'DIST';
    return { name, code, lat, lng };
  })();

  const handleResolveOfficerSos = async (officerId: string) => {
    if (!token) return;
    await fetch(`${getBackendUrl()}/api/officers/${officerId}/resolve-sos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    });
    fetchDistrictState();
  };

  const handleTriggerCloudSync = async () => {
    if (!token) return;
    setSyncMessage('Syncing district queue to State Cloud...');
    try {
      const res = await fetch(`${getBackendUrl()}/api/sync/trigger${districtQuery}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      setSyncMessage(data.success ? `Synced ${data.pushedCount} items to State Cloud.` : data.error || 'Offline: queued locally.');
      fetchDistrictState();
    } catch {
      setSyncMessage('Offline: buffered locally in SQLite.');
    } finally {
      setTimeout(() => setSyncMessage(null), 4000);
    }
  };

  const handleCreateStation = async (input: any) => {
    if (!token) return;
    const res = await fetch(`${getBackendUrl()}/api/police-stations${districtQuery}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...input, districtId: effectiveDistrictId })
    });
    if (res.ok) {
      fetchDistrictState();
      setRefreshKey(k => k + 1);
    }
  };

  const handleCreateStationCommander = async (stationId: string) => {
    if (!token) return null;
    const res = await fetch(`${getBackendUrl()}/api/police-stations/${encodeURIComponent(stationId)}/commander`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({})
    });
    return res.ok ? res.json() : null;
  };

  const handleCreateFacility = async (input: {
    category: FacilityCategory;
    subType: string;
    name: string;
    policeStationId?: string | null;
    totalCapacity: number;
    availableCount: number;
    personnelCount: number;
    contactNo?: string;
    address?: string;
    notes?: string;
  }) => {
    if (!token) return;
    const res = await fetch(`${getBackendUrl()}/api/facilities${districtQuery}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...input, districtId: effectiveDistrictId })
    });
    if (res.ok) {
      fetchDistrictState();
      setRefreshKey(k => k + 1);
    }
  };

  const handleUpdateFacility = async (facilityId: string, patch: any) => {
    if (!token) return;
    const res = await fetch(`${getBackendUrl()}/api/facilities/${encodeURIComponent(facilityId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(patch)
    });
    if (res.ok) {
      fetchDistrictState();
      setRefreshKey(k => k + 1);
    }
  };

  const handleVerifyEvidence = async (evidenceId: string) => {
    if (!token) return;
    const res = await fetch(`${getBackendUrl()}/api/evidence/${evidenceId}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.ok) {
      const result = await res.json();
      setCommsFeedback(
        result.verified
          ? `SHA-256 Integrity Verified (${result.computedHash.slice(0, 12)}...)`
          : 'INTEGRITY MISMATCH DETECTED!'
      );
      fetchDistrictState();
      setTimeout(() => setCommsFeedback(null), 4000);
    }
  };

  const handleBroadcast = async () => {
    if (!chatMessage.trim() || !user) return;
    if (chatTargetStationId !== 'broadcast' && token) {
      const res = await fetch(`${getBackendUrl()}/api/messages${districtQuery}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          districtId: effectiveDistrictId,
          policeStationId: chatTargetStationId,
          body: chatMessage.trim(),
          isBroadcast: false,
          priority: 2
        })
      });
      if (res.ok) {
        const sentMsg = await res.json();
        setChatMessages(prev => (prev.some(m => m.id === sentMsg.id) ? prev : [...prev, sentMsg]));
        setChatMessage('');
        return;
      }
    }

    const sent = await clientCommunicationEngine.sendMessage({
      senderId: user.id,
      recipientId: null,
      teamId: null,
      body: chatMessage.trim(),
      isBroadcast: true
    });
    setChatMessages(prev => [...prev, sent]);
    setChatMessage('');
  };

  const handlePttStart = async () => {
    if (!user) return;
    setIsPttActive(true);
    audioChunksRef.current = [];
    if (pttStreamRef.current) {
      try {
        const mediaRecorder = new MediaRecorder(pttStreamRef.current);
        mediaRecorderRef.current = mediaRecorder;
        mediaRecorder.ondataavailable = e => {
          if (e.data.size > 0) audioChunksRef.current.push(e.data);
        };
        mediaRecorder.onstop = () => {
          if (audioChunksRef.current.length > 0) {
            const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
            const reader = new FileReader();
            reader.readAsDataURL(blob);
            reader.onloadend = () => {
              clientCommunicationEngine.sendVoiceChunk(user.id, reader.result as string);
            };
          }
        };
        mediaRecorder.start();
      } catch {
        mediaRecorderRef.current = null;
      }
    }
  };

  const handlePttEnd = () => {
    if (!user) return;
    setIsPttActive(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
    } else {
      clientCommunicationEngine.sendVoiceChunk(user.id, `MOCK_SPEECH:District Command transmitting broadcast`);
    }
  };

  const inspectTargetIn3D = (target: FlyTo3DTarget) => {
    setPending3dFlyTo({ ...target, districtName: target.districtName || activeDistrictMeta.name });
    setMapMode('3d');
    setActiveTab('map');
  };

  const pendingEscalationBadge =
    (overviewData?.overview.pendingCityEscalations || 0) +
    (overviewData?.overview.stateResponsesAwaitingDistrictAction || 0);

  const navItems = [
    { id: 'dashboard', label: dt.nav.dashboard, icon: Activity },
    { id: 'operations', label: dt.nav.operations, icon: ShieldAlert },
    { id: 'jurisdictions', label: dt.nav.jurisdictions, icon: Building2 },
    { id: 'coordination', label: dt.nav.coordination, icon: ArrowRightLeft },
    {
      id: 'escalations',
      label: `${dt.nav.escalations}${pendingEscalationBadge > 0 ? ` (${pendingEscalationBadge})` : ''}`,
      icon: AlertTriangle
    },
    { id: 'resources', label: dt.nav.resources, icon: Users },
    { id: 'map', label: dt.nav.map, icon: MapIcon },
    { id: 'analytics', label: dt.nav.analytics, icon: BarChart3 },
    { id: 'admin', label: dt.nav.admin, icon: Settings },
    { id: 'comms', label: dt.nav.comms, icon: Radio }
  ];

  return (
    <div className="flex-1 flex flex-col bg-slate-50 min-h-screen text-slate-800 font-sans relative">
      {/* Top District Link & Sync Bar */}
      <div className="bg-white border-b border-slate-200/80 px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-[11px] font-bold tracking-wider z-20">
        <div className="flex flex-wrap items-center gap-4">
          {user.role === 'state_admin' && (
            <button
              onClick={() => router.push('/admin')}
              className="text-sky-700 hover:text-sky-900 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-full text-[10px] font-black flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3" />
              STATE PORTAL
            </button>
          )}

          {/* Authoritative District Identity — Read-Only for Dispatchers */}
          <div className="flex items-center gap-2">
            <span className="text-slate-400 font-black uppercase text-[10px]">{dt.activeDistrict}:</span>
            {user.role === 'state_admin' && syncStatus?.availableDistricts?.length ? (
              <select
                aria-label="Select active district"
                value={effectiveDistrictId}
                onChange={async e => {
                  const nextDist = e.target.value;
                  setStateAdminDistrictOverride(nextDist);
                  if (authMode === 'local' && token) {
                    await fetch(`${getBackendUrl()}/api/sync/set-active-district`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                      body: JSON.stringify({ districtId: nextDist })
                    }).catch(() => {});
                  }
                }}
                className="bg-slate-100 border border-slate-200 text-slate-800 px-2.5 py-0.5 rounded-full text-[10px] font-black cursor-pointer"
              >
                {syncStatus.availableDistricts.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            ) : (
              <span className="bg-slate-100 border border-slate-200 text-slate-900 px-3 py-0.5 rounded-full text-[10px] font-black">
                {activeDistrictMeta.name} ({activeDistrictMeta.code})
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 font-black uppercase text-[10px]">{dt.link}:</span>
            <span className={`font-black text-[10px] uppercase ${isOnline ? 'text-emerald-600' : 'text-red-600'}`}>
              {isOnline ? dt.connected : dt.offline}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="bg-sky-100 text-sky-700 px-2.5 py-0.5 rounded-full font-black text-[10px]">
              {(syncStatus?.pendingCount ?? 0) + queueSize} {dt.queued}
            </span>
            <button
              onClick={handleTriggerCloudSync}
              className="px-2.5 py-0.5 rounded-full bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-[10px] font-black flex items-center gap-1 cursor-pointer"
            >
              <UploadCloud className="w-3 h-3" />
              {dt.syncToState}
            </button>
          </div>

          {lanIPs.length > 0 && (
            <div className="text-[10px] font-mono text-slate-600">
              LAN: <span className="bg-slate-100 px-2 py-0.5 rounded font-bold">{lanIPs[0]}:5001</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono text-slate-500">
            {isCachedDistrictData ? 'CACHED ' : ''}
            {lastLocalSyncAt ? new Date(lastLocalSyncAt).toLocaleTimeString() : 'Not synced'}
          </span>
          {syncMessage && (
            <span className="text-[10px] font-mono text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-200">
              {syncMessage}
            </span>
          )}
          <button
            onClick={() => simulateOfflineToggle(!isForcedOffline)}
            className={`px-3 py-1 rounded-full text-[10px] font-extrabold cursor-pointer flex items-center gap-1.5 border ${
              isForcedOffline
                ? 'bg-red-600 text-white border-red-600'
                : 'text-red-500 bg-red-50 hover:bg-red-100 border-red-200'
            }`}
          >
            <RadioTower className="w-3 h-3" />
            {isForcedOffline ? dt.restoreLink : dt.goOffline}
          </button>
        </div>
      </div>

      {/* Secure Header */}
      <header className="border-b border-slate-200 bg-white px-6 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs z-10">
        <div className="flex items-center gap-3.5">
          <div className="bg-white p-1.5 rounded-xl border border-slate-200 shadow-xs flex-shrink-0">
            <img src="/ap-police-logo.png" className="w-9 h-9 object-contain" alt="AP Police Logo" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg font-black tracking-tight text-slate-900 uppercase leading-none">
                {activeDistrictMeta.name} — {dt.headerTitle}
              </h1>
              <span className="text-[9px] px-2.5 py-0.5 border border-sky-200 bg-sky-50 text-sky-700 font-black uppercase tracking-wider rounded-full">
                {activeDistrictMeta.code} HQ
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1 font-semibold">
              HERO Organisational Layer: District Command &amp; Coordination • Operator: {user.name} ({user.role})
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isAlarmRinging && (
            <button
              onClick={muteAlarm}
              className="px-3 py-1.5 text-[10px] font-extrabold bg-red-500 hover:bg-red-600 text-white rounded-xl flex items-center gap-1.5 cursor-pointer animate-bounce"
            >
              <BellOff className="w-3.5 h-3.5" />
              MUTE ALARM
            </button>
          )}
          {activeAlerts.length > 0 && (
            <button
              onClick={() => {
                clearAlerts();
                muteAlarm();
              }}
              className="px-3 py-1.5 text-[10px] font-extrabold border border-red-200 bg-red-50 text-red-600 rounded-xl flex items-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              DISMISS ({activeAlerts.length}) ALERTS
            </button>
          )}
          <button
            onClick={() => {
              fetchDistrictState();
              setRefreshKey(k => k + 1);
            }}
            className="p-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 rounded-xl cursor-pointer"
            title="Refresh District Telemetry"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            onClick={async () => {
              await logout();
              router.push('/login');
            }}
            className="p-2 border border-slate-200 bg-white hover:bg-red-50 text-slate-400 hover:text-red-500 rounded-xl cursor-pointer"
            title="Disconnect dispatcher terminal"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Split Layout */}
      <section className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        <aside className="w-full lg:w-64 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white/80 flex flex-col justify-between p-4 z-10">
          <div className="space-y-1">
            <span className="text-[9px] text-slate-400 uppercase tracking-widest px-3 mb-2 block font-black">
              {dt.workspacesTitle}
            </span>
            {navItems.map(item => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-[11px] font-bold text-left transition cursor-pointer ${
                    isActive
                      ? 'bg-sky-50 text-sky-800 border-l-4 border-sky-600 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Icon className={`w-4 h-4 flex-shrink-0 ${isActive ? 'text-sky-700' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="hidden lg:block pt-3 border-t border-slate-200 text-[10px] text-slate-500 space-y-1 px-1">
            <div className="font-bold text-slate-700">{user.name}</div>
            <div>Role: {user.role}</div>
            <div className="font-mono">Scope: {effectiveDistrictId}</div>
          </div>
        </aside>

        <main className="flex-1 p-4 md:p-6 overflow-y-auto space-y-5 bg-slate-50/60">
          {/* Active Officer Distress Banner */}
          {officers.some(o => o.status === 'Emergency') && (
            <div className="border border-red-300 bg-red-50 p-4 rounded-2xl space-y-2 shadow-xs">
              <div className="text-xs font-black text-red-700 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 animate-bounce" />
                FIELD PERSONNEL IN EMERGENCY DISTRESS
              </div>
              <div className="space-y-1.5">
                {officers
                  .filter(o => o.status === 'Emergency')
                  .map(off => (
                    <div
                      key={off.id}
                      className="flex items-center justify-between bg-white border border-red-200 p-2.5 rounded-xl text-xs"
                    >
                      <span className="font-bold text-slate-900">
                        {off.name} ({off.badgeNumber})
                      </span>
                      <button
                        onClick={() => handleResolveOfficerSos(off.id)}
                        className="px-3 py-1 rounded-lg bg-red-600 text-white text-[10px] font-black cursor-pointer"
                      >
                        CANCEL OFFICER SOS
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DistrictDashboardSection
              overviewData={overviewData}
              loading={loadingOverview}
              onNavigateTab={setActiveTab}
              onInspectJurisdiction={cityId => {
                setSelectedJurisdictionId(cityId);
                setActiveTab('jurisdictions');
              }}
              onInspectIncidentId={incId => {
                setLiveDossierIncidentId(incId);
                setActiveTab('operations');
              }}
              onOpenEscalationId={(escId, sub) => {
                setEscalationSubTab(sub || 'incoming');
                setEscalationFocusId(escId);
                setActiveTab('escalations');
              }}
            />
          )}

          {activeTab === 'operations' && (
            <DistrictLiveOperationsSection
              token={token}
              districtId={user.role === 'state_admin' ? stateAdminDistrictOverride : null}
              cities={cities}
              refreshKey={refreshKey}
              initialIncidentId={liveDossierIncidentId}
              onClearInitialIncidentId={() => setLiveDossierIncidentId(null)}
              onInspectIn3D={target =>
                inspectTargetIn3D({
                  id: target.id,
                  name: target.name,
                  lat: target.lat,
                  lng: target.lng,
                  kind: 'incident'
                })
              }
              onOpenCoordinate={incId => {
                setCoordFocusIncidentId(incId);
                setActiveTab('coordination');
              }}
              onOpenEscalateState={incId => {
                setEscalationSubTab('state');
                setEscalationStateIncId(incId);
                setActiveTab('escalations');
              }}
            />
          )}

          {activeTab === 'jurisdictions' && (
            <DistrictJurisdictionsSection
              token={token}
              districtId={user.role === 'state_admin' ? stateAdminDistrictOverride : null}
              overviewData={overviewData}
              resourcesData={resourcesData}
              selectedCityId={selectedJurisdictionId}
              onSelectCityId={setSelectedJurisdictionId}
            />
          )}

          {activeTab === 'coordination' && (
            <DistrictCoordinationSection
              token={token}
              districtId={user.role === 'state_admin' ? stateAdminDistrictOverride : null}
              cities={cities}
              resourcesData={resourcesData}
              initialIncidentId={coordFocusIncidentId}
              refreshKey={refreshKey}
              onChanged={() => {
                fetchDistrictState();
                setRefreshKey(k => k + 1);
              }}
            />
          )}

          {activeTab === 'escalations' && (
            <DistrictEscalationsSection
              token={token}
              districtId={user.role === 'state_admin' ? stateAdminDistrictOverride : null}
              activeIncidents={incidents}
              initialTab={escalationSubTab}
              initialEscalationId={escalationFocusId}
              initialStateIncidentId={escalationStateIncId}
              refreshKey={refreshKey}
              onChanged={() => {
                fetchDistrictState();
                setRefreshKey(k => k + 1);
              }}
            />
          )}

          {activeTab === 'resources' && (
            <DistrictResourcesSection
              districtId={effectiveDistrictId}
              districtName={activeDistrictMeta.name}
              cities={cities}
              resourcesData={resourcesData}
              policeStations={policeStations}
              facilities={facilities}
              facilitySummary={facilitySummary}
              onCreateStation={handleCreateStation}
              onCreateCommander={handleCreateStationCommander}
              onCreateFacility={handleCreateFacility}
              onUpdateFacility={handleUpdateFacility}
              onFocusStationOnMap={st => {
                setSelectedStationId(st.id);
                setMapMode('2d');
                setActiveTab('map');
              }}
              onGoToCoordination={() => setActiveTab('coordination')}
            />
          )}

          {activeTab === 'map' && (
            <DistrictMapSection
              districtId={effectiveDistrictId}
              districtName={activeDistrictMeta.name}
              districtCode={activeDistrictMeta.code}
              districtLat={activeDistrictMeta.lat}
              districtLng={activeDistrictMeta.lng}
              cities={cities}
              officers={officers}
              incidents={incidents}
              policeStations={policeStations}
              facilities={facilities}
              selectedStationId={selectedStationId}
              onSelectStation={setSelectedStationId}
              selectedIncidentId={selectedMapIncidentId}
              onSelectIncidentId={setSelectedMapIncidentId}
              onInspectIn3D={inspectTargetIn3D}
              mode={mapMode}
              onChangeMode={setMapMode}
              pending3dFlyTo={pending3dFlyTo}
            />
          )}

          {activeTab === 'analytics' && (
            <DistrictAnalyticsSection
              token={token}
              districtId={user.role === 'state_admin' ? stateAdminDistrictOverride : null}
              districtName={activeDistrictMeta.name}
              cities={cities}
              refreshKey={refreshKey}
            />
          )}

          {activeTab === 'admin' && (
            <DistrictAdminSection
              token={token}
              districtId={user.role === 'state_admin' ? stateAdminDistrictOverride : null}
              currentUserId={user.id}
              cities={cities}
              resourcesData={resourcesData}
              refreshKey={refreshKey}
              onChanged={() => {
                fetchDistrictState();
                setRefreshKey(k => k + 1);
              }}
            />
          )}

          {activeTab === 'comms' && (
            <div className="space-y-5">
              {commsFeedback && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4" />
                  {commsFeedback}
                </div>
              )}

              <HUDPanel
                title="MESH GROUP BROADCASTS & STATION CHANNELS"
                subtitle="District Emergency Communication Traffic Logs & PTT"
                headerAction={
                  <button
                    onClick={() => setChatMessages([])}
                    className="px-3 py-1.5 border border-slate-200 rounded-xl bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-600 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear View
                  </button>
                }
              >
                <div className="border border-slate-200 bg-white rounded-2xl p-4 flex flex-col justify-between h-[420px]">
                  <div className="flex-1 overflow-y-auto space-y-4 pr-2">
                    {chatMessages.length === 0 ? (
                      <div className="text-center py-12 text-slate-400 text-xs font-bold uppercase">
                        No communications recorded in this session.
                      </div>
                    ) : (
                      chatMessages.map(msg => {
                        const isMe = msg.senderId === user.id;
                        const sender = officers.find(o => o.id === msg.senderId);
                        const senderName = isMe
                          ? `${user.name} (${user.badgeNumber})`
                          : msg.senderName || (sender ? `${sender.name} (${sender.badgeNumber})` : msg.senderId);
                        return (
                          <div key={msg.id} className="text-xs space-y-1">
                            <div className="text-[10px] font-bold text-slate-500">
                              {senderName} • {new Date(msg.timestamp).toLocaleTimeString()} •{' '}
                              {msg.policeStationName ? `Station: ${msg.policeStationName}` : msg.isBroadcast ? 'District Broadcast' : 'Direct'}
                            </div>
                            <div className="inline-block bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-xl text-slate-800 font-semibold">
                              {msg.body}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2.5">
                    <select
                      value={chatTargetStationId}
                      onChange={e => setChatTargetStationId(e.target.value)}
                      className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                    >
                      <option value="broadcast">All District Nodes (Broadcast)</option>
                      {policeStations.map(st => (
                        <option key={st.id} value={st.id}>
                          Station: {st.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={chatMessage}
                      onChange={e => setChatMessage(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleBroadcast();
                      }}
                      placeholder="Broadcast message or direct station directive..."
                      className="flex-1 bg-white border border-slate-200 px-3.5 py-2.5 rounded-xl text-xs"
                    />
                    <button
                      onMouseDown={handlePttStart}
                      onMouseUp={handlePttEnd}
                      onTouchStart={handlePttStart}
                      onTouchEnd={handlePttEnd}
                      className={`p-3 rounded-xl text-white cursor-pointer ${
                        isPttActive ? 'bg-red-500 animate-pulse' : 'bg-amber-500 hover:bg-amber-600'
                      }`}
                      title="Hold to Talk (PTT)"
                    >
                      <Radio className="w-4 h-4" />
                    </button>
                    <button
                      onClick={handleBroadcast}
                      className="p-3 bg-sky-600 hover:bg-sky-700 text-white rounded-xl cursor-pointer"
                      title="Send Text Broadcast"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </HUDPanel>

              <HUDPanel title="CRYPTOGRAPHIC FIELD EVIDENCE DECK" subtitle="Synchronized Captures & SHA-256 Verification">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  {evidenceLogs.map(ev => {
                    const mediaSrc = ev.previewDataUri || ev.filePath || ev.imageData || ev.fileUrl || '';
                    const isAudio = ev.mediaType === 'audio' || mediaSrc.startsWith('data:audio/');
                    const isVideo = ev.mediaType === 'video' || mediaSrc.startsWith('data:video/');
                    return (
                    <div key={ev.id} className="border border-slate-200 bg-white rounded-2xl overflow-hidden">
                      {mediaSrc && (
                        <div className="bg-slate-950/5 border-b border-slate-100 flex items-center justify-center">
                          {isAudio ? (
                            <audio controls src={mediaSrc} className="w-full p-2" />
                          ) : isVideo ? (
                            <video controls src={mediaSrc} className="w-full max-h-48 object-contain" />
                          ) : (
                            <img
                              src={mediaSrc}
                              alt={ev.description || 'Field evidence capture'}
                              className="w-full max-h-48 object-contain bg-slate-50"
                            />
                          )}
                        </div>
                      )}
                      <div className="p-3.5 space-y-2">
                        <div className="font-bold text-slate-900">{ev.description}</div>
                        <div className="text-[10px] font-mono text-slate-500 flex items-center gap-1">
                          <Camera className="w-3.5 h-3.5 text-sky-600" />
                          SHA-256: {ev.hash ? ev.hash.substring(0, 12).toUpperCase() : 'N/A'}...
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          <span className="text-[10px] text-slate-400 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {new Date(ev.timestamp).toLocaleTimeString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleVerifyEvidence(ev.id)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer flex items-center gap-1 ${
                              ev.hashVerified === false
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            {ev.hashVerified === false ? 'Mismatch • Recheck' : 'Verify Hash'}
                          </button>
                        </div>
                      </div>
                    </div>
                    );
                  })}
                  {evidenceLogs.length === 0 && (
                    <div className="col-span-3 text-center py-8 text-slate-400">
                      No field evidence captures recorded for this District yet.
                    </div>
                  )}
                </div>
              </HUDPanel>
            </div>
          )}
        </main>
      </section>
    </div>
  );
}
