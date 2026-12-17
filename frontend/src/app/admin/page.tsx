'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  BarChart3,
  Bell,
  Building2,
  CheckCircle2,
  CloudLightning,
  CloudRain,
  Eye,
  Flame,
  Globe2,
  LogOut,
  Map as MapIcon,
  Menu,
  Mountain,
  RefreshCw,
  Route as RouteIcon,
  Shield,
  ShieldAlert,
  Truck,
  Waves,
  WifiOff,
  X
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getDefaultRouteForRole } from '../../auth/permissions';
import { useApp } from '../../context/AppContext';
import { HUDPanel } from '../../components/ui/HUDPanel';
import { TacticalMap } from '../../components/shared/TacticalMap';
import { Hero3DGisView, FlyTo3DTarget } from '../../components/shared/Hero3DGisView';
import { IntelligenceModuleRenderer } from '../../components/intelligence/IntelligenceModuleRenderer';
import { StateDashboardSection } from '../../components/admin/StateDashboardSection';
import { StateDistrictOversightSection } from '../../components/admin/StateDistrictOversightSection';
import { StateEscalationsSection } from '../../components/admin/StateEscalationsSection';
import { StateIntelligenceSection } from '../../components/admin/StateIntelligenceSection';
import { StateResourceOverviewSection } from '../../components/admin/StateResourceOverviewSection';
import { StateGovernanceSection } from '../../components/admin/StateGovernanceSection';
import {
  getEnabledIntelligenceModules,
  IntelligenceModuleId
} from '../../config/intelligenceModules';
import { AP_DISTRICTS, getTacticalFacilitiesForDistrict, matchApDistrict } from '../../utils/apDistricts';
import { fetchBatchWeather } from '../../services/intelligence/OpenMeteoService';
import { SupabaseStateClient, SupabaseSessionExpiredError } from '../../services/cloud/SupabaseStateClient';
import { clientEventBus } from '../../services/events/EventBus';
import {
  AuditLog,
  DistrictFacilitySummary,
  DistrictSummary,
  Incident,
  StateInfrastructureHealth,
  User
} from '../../types';
import { buildIncidentNavigationTarget } from '../../utils/dispatchNavigation';
import {
  StateCommandSummaryResponse,
  StateMajorIncidentItem,
  StatePortalService
} from '../../services/state/StatePortalService';
import {
  confidenceBadgeClass,
  escalationBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../../components/city/cityStatusFormatters';

const getErrMsg = (err: unknown, fallback: string): string =>
  err instanceof Error ? err.message : fallback;

const getBackendUrl = () => {
  if (typeof window !== 'undefined') {
    const savedIp = localStorage.getItem('tactical_server_ip');
    if (savedIp) return `http://${savedIp}:5001`;
    return `http://${window.location.hostname}:5001`;
  }
  return 'http://localhost:5001';
};

type StateTab =
  | 'overview'
  | 'districts'
  | 'escalations'
  | 'intelligence'
  | 'map'
  | 'map3d'
  | 'resources'
  | 'governance'
  | IntelligenceModuleId;

export default function StateAdminPortal() {
  const router = useRouter();
  const { user, token, authMode, logout, isAuthenticated, isLoading } = useAuth();
  const { isOnline, activeAlerts, clearAlerts } = useApp();

  const [activeTab, setActiveTab] = useState<StateTab>('overview');
  const [districtSubTab, setDistrictSubTab] = useState<'oversight' | 'intelligence'>('oversight');
  const [governanceSubTab, setGovernanceSubTab] = useState<'resources' | 'admin'>('resources');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [onlineOnlyBlocked, setOnlineOnlyBlocked] = useState<boolean>(false);

  const [commandSummary, setCommandSummary] = useState<StateCommandSummaryResponse | null>(null);
  const [districtFacilityRows, setDistrictFacilityRows] = useState<DistrictFacilitySummary[]>([]);
  const [selectedOversightDistrictId, setSelectedOversightDistrictId] = useState<string | null>(null);
  const [inspectedIncident, setInspectedIncident] = useState<StateMajorIncidentItem | null>(null);
  const [selectedStateIncidentId, setSelectedStateIncidentId] = useState<string | null>(null);

  const [selected3dDistrictName, setSelected3dDistrictName] = useState<string>('');
  const [pending3dFlyTo, setPending3dFlyTo] = useState<FlyTo3DTarget | null>(null);

  const [districts, setDistricts] = useState<DistrictSummary[]>([]);
  const [stateIncidents, setStateIncidents] = useState<Incident[]>([]);
  const [stateOfficers, setStateOfficers] = useState<User[]>([]);
  const [stateAuditLogs, setStateAuditLogs] = useState<AuditLog[]>([]);
  const [infraHealth, setInfraHealth] = useState<StateInfrastructureHealth | null>(null);
  const [liveTempsByDistrict, setLiveTempsByDistrict] = useState<Record<string, number>>({});
  const [snapshotTimestamp, setSnapshotTimestamp] = useState<number>(0);

  const [loadingData, setLoadingData] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [exportingDistrictId, setExportingDistrictId] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const refreshDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notificationPopoverRef = useRef<HTMLDivElement>(null);

  // Strict State Admin gate
  useEffect(() => {
    if (!isLoading) {
      if (!isAuthenticated) {
        router.replace('/login');
      } else if (user?.role !== 'state_admin') {
        router.replace(getDefaultRouteForRole(user?.role));
      }
    }
  }, [isLoading, isAuthenticated, user, router]);

  const fetchOverview = useCallback(
    async (silent = false) => {
      if (!token) return;
      if (!isOnline) {
        setOnlineOnlyBlocked(true);
        setFetchError('Offline: State Command HQ & District-to-State connectivity are online-only.');
        return;
      }
      if (!silent) setLoadingData(true);
      try {
        if (authMode === 'cloud') {
          const [snap, commandSum] = await Promise.all([
            SupabaseStateClient.fetchStateOperationsSnapshot(token),
            StatePortalService.fetchCommandSummary(token).catch(() => null)
          ]);
          setOnlineOnlyBlocked(false);
          setDistricts(snap.districts);
          setStateIncidents(snap.incidents);
          setStateOfficers(snap.officers);
          setStateAuditLogs(snap.auditLogs);
          setInfraHealth(snap.health);
          setSnapshotTimestamp(snap.health.timestamp);
          if (commandSum) {
            setCommandSummary(commandSum);
          }
          setFetchError(null);
          return;
        }

        const [overviewRes, commandSum, healthRes, facSummaryRes] = await Promise.all([
          fetch(`${getBackendUrl()}/api/state/overview`, {
            headers: { Authorization: `Bearer ${token}` }
          }),
          StatePortalService.fetchCommandSummary(token).catch(() => null),
          fetch(`${getBackendUrl()}/health`).catch(() => null),
          fetch(`${getBackendUrl()}/api/facilities/district-summary`, {
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => null)
        ]);

        if (commandSum) {
          setCommandSummary(commandSum);
        }

        if (!overviewRes.ok) {
          const errData = await overviewRes.json().catch(() => ({}));
          if (overviewRes.status === 503 || errData.onlineOnly) {
            setOnlineOnlyBlocked(true);
          }
          setFetchError(errData.error || `State overview failed (HTTP ${overviewRes.status}).`);
          setInfraHealth(prev => ({
            status: 'Offline',
            cloudConfigured: prev?.cloudConfigured ?? false,
            pendingSyncTotal: prev?.pendingSyncTotal ?? 0,
            failedSyncTotal: prev?.failedSyncTotal ?? 0,
            syncedTotal: prev?.syncedTotal ?? 0,
            timestamp: Date.now()
          }));
          return;
        }

        setOnlineOnlyBlocked(false);
        const data = await overviewRes.json();
        const healthBody = healthRes && healthRes.ok ? await healthRes.json().catch(() => null) : null;
        if (facSummaryRes && facSummaryRes.ok) {
          setDistrictFacilityRows(await facSummaryRes.json());
        }

        const list: DistrictSummary[] = data.districts || [];
        setDistricts(list);
        setStateIncidents(data.incidents || []);
        setStateOfficers(data.officers || []);
        setStateAuditLogs(data.auditLogs || []);

        const healthData: StateInfrastructureHealth = data.health || {
          status: healthBody?.status === 'Operational' ? 'Operational' : 'Degraded',
          cloudConfigured: Boolean(healthBody?.syncStatus?.cloudConfigured),
          pendingSyncTotal: 0,
          failedSyncTotal: 0,
          syncedTotal: list.filter(d => d.status === 'online').length,
          lanIPs: healthBody?.lanIPs || [],
          timestamp: Date.now()
        };
        setInfraHealth(healthData);
        setSnapshotTimestamp(healthData.timestamp);
        setFetchError(null);
      } catch (err: unknown) {
        if (err instanceof SupabaseSessionExpiredError) {
          await logout();
          router.replace('/login');
          return;
        }
        setFetchError(`${getErrMsg(err, 'Unable to load state operations data.')} Click Refresh to retry.`);
        setInfraHealth({
          status: 'Offline',
          cloudConfigured: authMode === 'cloud',
          pendingSyncTotal: 0,
          failedSyncTotal: 1,
          syncedTotal: 0,
          timestamp: Date.now()
        });
      } finally {
        if (!silent) setLoadingData(false);
      }
    },
    [token, authMode, isOnline, logout, router]
  );

  useEffect(() => {
    if (!token || user?.role !== 'state_admin') return;
    const initTimer = setTimeout(() => void fetchOverview(false), 0);
    const intervalMs = authMode === 'cloud' ? 30000 : 25000;
    const timer = setInterval(() => void fetchOverview(true), intervalMs);
    return () => {
      clearTimeout(initTimer);
      clearInterval(timer);
    };
  }, [token, user?.role, authMode, fetchOverview]);

  // Scoped statewide Socket.IO / Realtime subscriptions
  useEffect(() => {
    if (!token || user?.role !== 'state_admin') return;

    const scheduleSilentRefresh = () => {
      if (refreshDebounceRef.current) clearTimeout(refreshDebounceRef.current);
      refreshDebounceRef.current = setTimeout(() => {
        void fetchOverview(true);
        setRefreshTick(n => n + 1);
      }, 450);
    };

    if (authMode === 'cloud') {
      const unsubscribeRealtime = SupabaseStateClient.subscribeStateRealtime(token, scheduleSilentRefresh);
      return () => {
        unsubscribeRealtime();
        if (refreshDebounceRef.current) clearTimeout(refreshDebounceRef.current);
      };
    }

    const unsubs = [
      'sos:received',
      'sos:escalated',
      'incident:updated',
      'escalation:created',
      'escalation:updated',
      'assignment:created',
      'assignment:updated',
      'officer:status_changed',
      'officer:telemetry',
      'city:users_updated',
      'city:settings_updated',
      'network:online',
      'network:offline'
    ].map(ev => clientEventBus.subscribe(ev, scheduleSilentRefresh));

    return () => {
      unsubs.forEach(fn => fn());
      if (refreshDebounceRef.current) clearTimeout(refreshDebounceRef.current);
    };
  }, [token, user?.role, authMode, fetchOverview]);

  // Open-Meteo temperatures for AP 28-District Quick Bar
  useEffect(() => {
    if (!user || user.role !== 'state_admin' || !isOnline) return;
    let active = true;
    fetchBatchWeather(AP_DISTRICTS.map(d => ({ lat: d.centerLat, lng: d.centerLng })))
      .then(results => {
        if (!active || !Array.isArray(results)) return;
        const map: Record<string, number> = {};
        AP_DISTRICTS.forEach((d, idx) => {
          const temp = results[idx]?.temperatureC;
          if (typeof temp === 'number' && Number.isFinite(temp)) {
            map[d.district] = Number(temp.toFixed(1));
          }
        });
        setLiveTempsByDistrict(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, isOnline]);

  const handleExportBundle = async (district: DistrictSummary) => {
    if (!token) return;
    setExportingDistrictId(district.id);
    setFeedback(null);
    try {
      const bundle =
        authMode === 'cloud'
          ? await SupabaseStateClient.exportDistrictBundle(token, district.id)
          : await (async () => {
              const res = await fetch(`${getBackendUrl()}/api/state/districts/${district.id}/bundle`, {
                headers: { Authorization: `Bearer ${token}` }
              });
              if (!res.ok) throw new Error('Failed to export bundle.');
              return res.json();
            })();

      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hero-district-${district.code.toLowerCase()}-bundle.json`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback({
        type: 'ok',
        text: `Exported offline provisioning pack for ${district.name} (${district.code}).`
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: getErrMsg(err, `Failed to export provisioning bundle for ${district.name}.`)
      });
    } finally {
      setExportingDistrictId(null);
    }
  };

  const inspectDistrictInStatePortal = useCallback((distId: string) => {
    setSelectedOversightDistrictId(distId);
    setActiveTab('districts');
    setSidebarOpen(false);
  }, []);

  const urgentNotificationCount = useMemo(() => {
    const p1Active = stateIncidents.filter(
      i => i.priority === 'P1' && i.status !== 'Resolved' && i.status !== 'Closed'
    ).length;
    const unackEsc = commandSummary?.overview.unacknowledgedStateEscalations || 0;
    return activeAlerts.length + p1Active + unackEsc + (fetchError ? 1 : 0);
  }, [activeAlerts.length, stateIncidents, commandSummary, fetchError]);

  const stateLinkHealthy = Boolean(
    isOnline && !fetchError && infraHealth && infraHealth.status === 'Operational'
  );

  if (isLoading || !user || user.role !== 'state_admin') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[#F4F7FB] font-sans text-xs uppercase tracking-widest text-slate-500 min-h-screen">
        <RefreshCw className="w-6 h-6 animate-spin text-[#0E5AD6] mb-2" />
        <span>Verifying State Command Authority...</span>
      </div>
    );
  }

  if (!isOnline || onlineOnlyBlocked) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-white border border-red-200 rounded-2xl p-6 shadow-xl text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center mx-auto">
            <WifiOff className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-black uppercase">
              ONLINE-ONLY CONNECTIVITY REQUIRED
            </span>
            <h1 className="text-lg font-black text-[#0B1C3D]">
              State Command HQ &amp; District-to-State Link Offline
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              District-to-State connectivity and the State Admin Portal operate <strong>online-only</strong> and require an active internet link to State Cloud.
              Police Dashboards (<strong>City Portal, District Command, Station Portal, and Field Officer</strong>) remain operational offline inside their respective nodes.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => void fetchOverview(false)}
              className="px-4 py-2 rounded-xl bg-[#0B1C3D] hover:bg-[#1557A6] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Online Link</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await logout();
                router.push('/login');
              }}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#0B1C3D] text-xs font-bold cursor-pointer"
            >
              Switch to Offline Police Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-[#F4F7FB] min-h-screen text-[#0B1C3D] font-sans overflow-x-hidden">
      {/* 1. TOP STATE COMMAND HEADER */}
      <header className="bg-[#0B1C3D] text-white px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shadow-md relative z-30">
        <div className="absolute top-0 left-0 right-0 h-[3px] flex" aria-hidden="true">
          <div className="flex-1 bg-[#FF9933]" />
          <div className="flex-1 bg-white" />
          <div className="flex-1 bg-[#138808]" />
        </div>

        <div className="flex items-center gap-3 mt-0.5 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(prev => !prev)}
            aria-label="Toggle State Command sidebar"
            className="lg:hidden p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            {sidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <picture className="flex-shrink-0">
            <source srcSet="/hero-logo.webp" type="image/webp" />
            <img
              src="/hero-logo.png"
              width={284}
              height={254}
              decoding="async"
              className="w-10 h-10 object-contain"
              alt="HERO Crest"
            />
          </picture>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm sm:text-base font-extrabold uppercase tracking-wider truncate">
                HERO STATE OVERSIGHT &amp; GOVERNANCE PORTAL
              </h1>
              <span className="text-[10px] px-2.5 py-0.5 bg-[#1E3A6D] border border-sky-400/35 text-sky-200 rounded-md font-bold uppercase tracking-wide">
                STATE HQ
              </span>
            </div>
            <p className="text-[11px] text-slate-300 font-medium truncate mt-0.5">
              Statewide Command, Escalation Oversight &amp; Governance • Operator:{' '}
              <span className="text-white font-semibold">{user.name}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 mt-0.5">
          <span
            className={`px-3 py-1.5 rounded-full text-[10px] font-bold uppercase border flex items-center gap-1.5 ${
              stateLinkHealthy
                ? 'border-emerald-500/45 bg-emerald-950/60 text-emerald-300'
                : fetchError || infraHealth?.status === 'Offline'
                  ? 'border-red-500/50 bg-red-950/70 text-red-200'
                  : 'border-amber-500/50 bg-amber-950/60 text-amber-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                stateLinkHealthy
                  ? 'bg-emerald-400 animate-pulse'
                  : fetchError || infraHealth?.status === 'Offline'
                    ? 'bg-red-400'
                    : 'bg-amber-400'
              }`}
            />
            <span className="hidden sm:inline">
              {stateLinkHealthy
                ? 'STATE LINK ACTIVE'
                : fetchError || infraHealth?.status === 'Offline'
                  ? 'STATE LINK OFFLINE'
                  : 'SYNCING / DEGRADED'}
            </span>
          </span>

          <button
            type="button"
            onClick={() => {
              void fetchOverview(false);
              setRefreshTick(n => n + 1);
            }}
            aria-label="Refresh State Portal"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-white transition cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingData ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            popoverTarget="hero-state-notifications"
            aria-label={`Open notifications (${urgentNotificationCount} alerts)`}
            className="relative p-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-white transition cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {urgentNotificationCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#E5242A] text-white text-[9px] font-black flex items-center justify-center border border-[#0B1C3D]">
                {urgentNotificationCount}
              </span>
            )}
          </button>

          <div
            id="hero-state-notifications"
            ref={notificationPopoverRef}
            popover="auto"
            className="hero-notif-popover w-80 sm:w-96 rounded-2xl border border-slate-200 bg-white text-[#0B1C3D] shadow-2xl p-0"
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#0E5AD6]" />
                <span className="text-xs font-extrabold uppercase tracking-wide">
                  Statewide Alerts &amp; Escalations
                </span>
              </div>
              {activeAlerts.length > 0 && (
                <button
                  type="button"
                  onClick={clearAlerts}
                  className="text-[10px] font-bold text-[#0E5AD6] hover:underline cursor-pointer"
                >
                  Clear Alerts
                </button>
              )}
            </div>
            <div className="max-h-80 overflow-y-auto p-3 space-y-2 text-xs">
              {commandSummary && commandSummary.overview.unacknowledgedStateEscalations > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const pop = document.getElementById('hero-state-notifications') as (HTMLElement & { hidePopover?: () => void }) | null;
                    pop?.hidePopover?.();
                    setActiveTab('escalations');
                  }}
                  className="w-full text-left p-2.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 font-bold cursor-pointer"
                >
                  {commandSummary.overview.unacknowledgedStateEscalations} unacknowledged District-to-State escalation(s) — Open Queue
                </button>
              )}
              {activeAlerts.map(alert => (
                <div key={alert.id} className="p-2.5 rounded-xl border border-red-200 bg-red-50 text-red-800">
                  <div className="font-bold">{alert.title}</div>
                  <p className="text-[11px] mt-0.5">{alert.message}</p>
                </div>
              ))}
              {urgentNotificationCount === 0 && (
                <p className="py-6 text-center text-xs text-slate-400">
                  No urgent statewide escalations or alerts.
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={async () => {
              await logout();
              router.push('/login');
            }}
            aria-label="Logout"
            className="p-2 rounded-xl bg-white/10 hover:bg-red-500/35 border border-white/10 text-white transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* 2. MAIN WORKSPACE & NAVIGATION SIDEBAR */}
      <section className="flex-1 flex flex-col lg:flex-row p-4 sm:p-6 gap-5 overflow-hidden">
        <aside
          aria-label="State Command Sidebar"
          className={`${
            sidebarOpen ? 'flex' : 'hidden lg:flex'
          } w-full lg:w-64 xl:w-72 flex-shrink-0 bg-white border border-slate-200 rounded-2xl p-4 flex-col gap-4 shadow-xs max-h-[calc(100vh-115px)] lg:sticky lg:top-4 overflow-y-auto`}
        >
          <nav aria-label="State Command Channels" className="space-y-1">
            <span className="text-[10px] text-slate-400 uppercase tracking-widest px-2.5 mb-2 block font-extrabold">
              STATE OVERSIGHT &amp; COMMAND
            </span>
            {[
              { id: 'overview' as const, label: 'State Dashboard', icon: Building2 },
              { id: 'districts' as const, label: 'District & Intelligence', icon: Eye },
              {
                id: 'escalations' as const,
                label: 'State Escalations',
                icon: ShieldAlert,
                badge: commandSummary?.overview.unacknowledgedStateEscalations || 0
              },
              { id: 'map' as const, label: 'Statewide Map (2D)', icon: MapIcon },
              { id: 'governance' as const, label: 'Resources & Governance', icon: Shield }
            ].map(item => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    setActiveTab(item.id);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-bold text-left transition cursor-pointer ${
                    active
                      ? 'bg-[#EAF2FC] text-[#0E5AD6] border border-[#BFD8F8]'
                      : 'text-slate-600 hover:text-[#0B1C3D] hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`w-4 h-4 flex-shrink-0 ${active ? 'text-[#0E5AD6]' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && item.badge > 0 ? (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-black">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Standalone Disaster Intelligence Modules (Preserved) */}
          <nav aria-label="Disaster Intelligence Modules" className="border-t border-slate-100 pt-3 space-y-1">
            <span className="text-[10px] text-slate-400 uppercase tracking-widest px-2.5 mb-1.5 block font-extrabold">
              DISASTER INTELLIGENCE
            </span>
            {getEnabledIntelligenceModules()
              .filter(mod => mod.id !== 'dam_break' && mod.id !== 'flash_flood' && mod.id !== 'rainfall_ews' && mod.id !== 'urban_flood')
              .map(mod => {
              const Icon =
                mod.id === 'dam_break'
                  ? Waves
                  : mod.id === 'flash_flood'
                    ? CloudRain
                    : mod.id === 'heatwave'
                      ? Flame
                      : mod.id === 'rainfall_ews'
                        ? CloudLightning
                        : mod.id === 'urban_flood'
                          ? RouteIcon
                          : Mountain;
              const active = activeTab === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(mod.id);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-left transition cursor-pointer ${
                    active
                      ? 'bg-[#EAF2FC] text-[#0E5AD6] border border-[#BFD8F8]'
                      : 'text-slate-600 hover:text-[#0B1C3D] hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 flex-shrink-0 ${active ? 'text-[#0E5AD6]' : 'text-slate-400'}`} />
                  <span className="truncate">{mod.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Content Workspace */}
        <main className="flex-1 min-w-0 space-y-4">
          {feedback && (
            <div
              className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{feedback.text}</span>
              </div>
              <button type="button" onClick={() => setFeedback(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {activeTab === 'overview' && (
            <StateDashboardSection
              commandSummary={commandSummary}
              districts={districts}
              incidents={stateIncidents}
              officers={stateOfficers}
              auditLogs={stateAuditLogs}
              health={infraHealth}
              snapshotTimestamp={snapshotTimestamp}
              loading={loadingData}
              isOnline={isOnline}
              authMode={authMode}
              stateLinkHealthy={stateLinkHealthy}
              selectedIncidentId={selectedStateIncidentId}
              onSelectIncidentId={id => setSelectedStateIncidentId(id)}
              onInspectDistrict={inspectDistrictInStatePortal}
              onInspectIncident={inc => setInspectedIncident(inc)}
              onOpenEscalationsTab={() => setActiveTab('escalations')}
              onOpen3DForTarget={target => {
                const matched = matchApDistrict(target.name);
                setSelected3dDistrictName(matched?.district || target.name);
                setPending3dFlyTo({ ...target, districtName: matched?.district || target.name });
                setActiveTab('map3d');
              }}
            />
          )}

          {activeTab === 'districts' && (
            <div className="space-y-4">
              <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 shadow-xs">
                <button
                  type="button"
                  onClick={() => setDistrictSubTab('oversight')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    districtSubTab === 'oversight'
                      ? 'bg-[#EAF2FC] text-[#0E5AD6]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  District Oversight
                </button>
                <button
                  type="button"
                  onClick={() => setDistrictSubTab('intelligence')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    districtSubTab === 'intelligence'
                      ? 'bg-[#EAF2FC] text-[#0E5AD6]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Incident Intelligence
                </button>
              </div>
              {districtSubTab === 'oversight' ? (
                <StateDistrictOversightSection
                  token={token}
                  districts={districts}
                  districtSummaries={commandSummary?.districtSummaries || []}
                  selectedDistrictId={selectedOversightDistrictId}
                  onSelectDistrictId={id => setSelectedOversightDistrictId(id)}
                  onExportBundle={handleExportBundle}
                  exportingDistrictId={exportingDistrictId}
                />
              ) : (
                <StateIntelligenceSection
                  token={token}
                  districts={districts}
                  refreshKey={refreshTick}
                />
              )}
            </div>
          )}

          {activeTab === 'escalations' && (
            <StateEscalationsSection
              token={token}
              districts={districts}
              refreshKey={refreshTick}
              onChanged={() => void fetchOverview(true)}
            />
          )}

          {activeTab === 'governance' && (
            <div className="space-y-4">
              <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 shadow-xs">
                <button
                  type="button"
                  onClick={() => setGovernanceSubTab('resources')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    governanceSubTab === 'resources'
                      ? 'bg-[#EAF2FC] text-[#0E5AD6]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Resource Overview
                </button>
                <button
                  type="button"
                  onClick={() => setGovernanceSubTab('admin')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    governanceSubTab === 'admin'
                      ? 'bg-[#EAF2FC] text-[#0E5AD6]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Administration &amp; Governance
                </button>
              </div>
              {governanceSubTab === 'resources' ? (
                <StateResourceOverviewSection
                  token={token}
                  districtFacilityRows={districtFacilityRows}
                  refreshKey={refreshTick}
                />
              ) : (
                <StateGovernanceSection
                  token={token}
                  currentUserId={user.id}
                  authMode={authMode}
                  backendUrl={getBackendUrl()}
                  districts={districts}
                  cities={commandSummary?.cities || []}
                  officers={stateOfficers}
                  mappedStations={commandSummary?.overview.mappedStations || 0}
                  unmappedStations={commandSummary?.overview.unmappedStations || 0}
                  onRefreshState={() => fetchOverview(false)}
                  onInspectDistrict={inspectDistrictInStatePortal}
                  onExportBundle={handleExportBundle}
                  onReturnToDashboard={() => setActiveTab('overview')}
                />
              )}
            </div>
          )}

          {activeTab === 'map' && (
            <HUDPanel
              title="Statewide Situational Awareness Map (2D Radar)"
              subtitle="Live Andhra Pradesh Geospatial Overview (Districts, Jurisdictions, Incidents & Verified GPS Officers)"
              headerRight={
                <button
                  type="button"
                  onClick={() => {
                    setSelected3dDistrictName('');
                    setPending3dFlyTo(null);
                    setActiveTab('map3d');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B1C3D] hover:bg-[#142D5C] text-white text-xs font-bold transition cursor-pointer"
                >
                  <Globe2 className="w-3.5 h-3.5" />
                  View in 3D
                </button>
              }
              className="h-[calc(100vh-165px)] min-h-[560px]"
            >
              <TacticalMap
                districts={districts}
                incidents={stateIncidents.filter(i => i.status !== 'Closed' && i.status !== 'Resolved')}
                officers={stateOfficers}
                selectedIncidentId={selectedStateIncidentId}
                navigationTarget={(() => {
                  const targetInc =
                    stateIncidents.find(i => i.id === selectedStateIncidentId) ||
                    stateIncidents.find(i => i.status !== 'Closed' && i.status !== 'Resolved' && i.assigneeId) ||
                    null;
                  const distObj = targetInc ? districts.find(d => d.id === targetInc.districtId) : null;
                  return buildIncidentNavigationTarget(
                    targetInc,
                    stateOfficers,
                    [],
                    distObj ? { lat: distObj.centerLat, lng: distObj.centerLng, label: `${distObj.name} Command` } : null
                  );
                })()}
                strictRealCoordinates
                showApDistrictGeoJson
                defaultBasemap="satellite"
                isExpandable
                isCommandCenter
                onOpenDistrictHub={distId => inspectDistrictInStatePortal(distId)}
                onOpenIncident={inc => setSelectedStateIncidentId(inc.id)}
                onInspectIn3D={target => {
                  const matched = matchApDistrict(target.name);
                  setSelected3dDistrictName(matched?.district || target.name);
                  setPending3dFlyTo({ ...target, districtName: matched?.district || target.name });
                  setActiveTab('map3d');
                }}
              />
            </HUDPanel>
          )}

          {activeTab === 'map3d' &&
            (() => {
              const apMeta = matchApDistrict(selected3dDistrictName);
              const heroDist = districts.find(
                d => matchApDistrict(d.name)?.district === apMeta?.district || d.name === selected3dDistrictName
              );
              const activeLat = heroDist?.centerLat ?? apMeta?.centerLat;
              const activeLng = heroDist?.centerLng ?? apMeta?.centerLng;
              const activeDistName = apMeta?.district || heroDist?.name || selected3dDistrictName || undefined;
              const facilities = activeDistName
                ? getTacticalFacilitiesForDistrict(activeDistName, activeLat ?? 17.0146, activeLng ?? 81.1826)
                : [];
              const scopedIncidents = heroDist
                ? stateIncidents.filter(i => i.districtId === heroDist.id)
                : stateIncidents;

              return (
                <div className="h-[calc(100vh-150px)] min-h-[620px] flex flex-col gap-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#0B1C3D]">
                      3D Geospatial Explorer (Andhra Pradesh)
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('map')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-[#0B1C3D] text-xs font-bold transition cursor-pointer"
                    >
                      <MapIcon className="w-3.5 h-3.5" />
                      Back to 2D Map
                    </button>
                  </div>
                  <Hero3DGisView
                    mode={activeDistName ? 'district' : 'state'}
                    districtName={activeDistName}
                    districtCode={apMeta?.code || heroDist?.code}
                    centerLat={activeLat}
                    centerLng={activeLng}
                    districts={districts}
                    officers={stateOfficers}
                    incidents={scopedIncidents}
                    facilities={facilities}
                    pendingFlyTo={pending3dFlyTo}
                    selectedDistrictValue={selected3dDistrictName}
                    onDistrictSelectChange={nextDist => {
                      setSelected3dDistrictName(nextDist);
                      setPending3dFlyTo(null);
                    }}
                    liveTemperatures={liveTempsByDistrict}
                    isNetworkOnline={isOnline}
                    onEntitySelectedFrom3D={sel => {
                      if (sel.kind === 'district' && sel.name) {
                        setSelected3dDistrictName(sel.name);
                      }
                    }}
                    className="flex-1"
                  />
                </div>
              );
            })()}

          {(activeTab === 'dam_break' ||
            activeTab === 'flash_flood' ||
            activeTab === 'heatwave' ||
            activeTab === 'rainfall_ews' ||
            activeTab === 'urban_flood' ||
            activeTab === 'landslide') && (
            <IntelligenceModuleRenderer
              moduleId={activeTab}
              districts={districts}
              officers={stateOfficers}
              incidents={stateIncidents}
              onInspectIn3D={target => {
                const matched = matchApDistrict(target.districtName || target.name);
                setSelected3dDistrictName(matched?.district || target.districtName || '');
                setPending3dFlyTo({ ...target, districtName: matched?.district || target.districtName });
                setActiveTab('map3d');
              }}
            />
          )}
        </main>
      </section>

      {/* Read-Only Major Incident Inspection Modal (Does NOT transfer ownership or trigger dispatch from State Portal) */}
      {inspectedIncident && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="State Incident Oversight Dossier"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-xl w-full p-5 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`px-2 py-0.5 rounded border text-[10px] uppercase ${urgencyBadgeClass(inspectedIncident.urgency)}`}>
                    {inspectedIncident.urgency}
                  </span>
                  <span className="font-mono font-bold text-slate-800">{inspectedIncident.referenceNumber}</span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700">
                    Read-Only State Inspection
                  </span>
                </div>
                <h3 className="text-sm font-extrabold text-slate-900 mt-1">{inspectedIncident.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedIncident(null)}
                className="p-1 rounded text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inspectedIncident.description && (
              <p className="text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
                {inspectedIncident.description}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl border border-slate-200 bg-white">
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">District &amp; Jurisdiction</div>
                <div className="font-semibold text-slate-900">
                  {inspectedIncident.districtName || inspectedIncident.districtId}
                  {inspectedIncident.cityName ? ` • ${inspectedIncident.cityName}` : ''}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">Station</div>
                <div className="text-slate-800">{inspectedIncident.policeStationName || 'Unmapped / Command'}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">Lifecycle &amp; Verification</div>
                <div>
                  {formatLifecycleLabel(inspectedIncident.lifecycleState)} •{' '}
                  <span className={`px-1.5 rounded border text-[10px] ${confidenceBadgeClass(inspectedIncident.confidence, inspectedIncident.lifecycleState)}`}>
                    {formatConfidenceLabel(inspectedIncident.confidence)}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">Coordinates</div>
                <div>{formatCoordsOrUnavailable(inspectedIncident.locationLat, inspectedIncident.locationLng)}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">Active Responders</div>
                <div>{inspectedIncident.activeAssignmentCount} active assignment(s)</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400">Created At</div>
                <div>{formatTimestamp(inspectedIncident.timestamp)}</div>
              </div>
            </div>

            {inspectedIncident.openEscalationStatus && (
              <div className="p-2.5 rounded-xl border border-amber-200 bg-amber-50 flex items-center justify-between gap-2">
                <span className={`px-2 py-0.5 rounded border text-[10px] ${escalationBadgeClass(inspectedIncident.openEscalationStatus)}`}>
                  {formatEscalationStatusLabel(inspectedIncident.openEscalationStatus)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setInspectedIncident(null);
                    setActiveTab('escalations');
                  }}
                  className="font-bold text-amber-900 hover:underline cursor-pointer"
                >
                  Review in Escalations -&gt;
                </button>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  const dId = inspectedIncident.districtId;
                  setInspectedIncident(null);
                  inspectDistrictInStatePortal(dId);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-[#0E5AD6] hover:bg-sky-50"
              >
                Open District Oversight
              </button>
              <button
                type="button"
                onClick={() => setInspectedIncident(null)}
                className="px-4 py-1.5 rounded-lg bg-[#0B1C3D] text-white font-bold"
              >
                Close Dossier
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
