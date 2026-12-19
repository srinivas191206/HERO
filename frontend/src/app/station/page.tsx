'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  Archive,
  ArrowLeft,
  Building2,
  ClipboardList,
  FileCheck2,
  LogOut,
  MessageSquare,
  RefreshCw,
  Settings,
  ShieldAlert,
  Users
} from 'lucide-react';
import { clientCommunicationEngine } from '../../services/communication/CommunicationEngine';
import { SocketTransportProvider } from '../../services/communication/SocketTransportProvider';
import { clientEventBus } from '../../services/events/EventBus';
import { SyncClient } from '../../services/sync/SyncClient';
import { SyncStatusBanner } from '../../components/shared/SyncStatusBanner';
import { useI18n } from '../../context/I18nContext';
import {
  StationAssignmentRow,
  StationAuditLogRow,
  StationEvidenceRow,
  StationFacilityRow,
  StationIncidentRow,
  StationOfficerRow,
  StationOverviewData,
  StationSectionTab,
  StationTeamRow,
  StationUserRow
} from '../../components/station/stationTypes';
import { StationDashboardSection } from '../../components/station/StationDashboardSection';
import { StationIncidentsSection } from '../../components/station/StationIncidentsSection';
import { StationAssignmentsSection } from '../../components/station/StationAssignmentsSection';
import { StationPersonnelSection } from '../../components/station/StationPersonnelSection';
import {
  StationCommsSection,
  StationEvidenceSection,
  StationMessageRow
} from '../../components/station/StationCommsAndEvidenceSections';
import {
  StationAdminSection,
  StationHistorySection
} from '../../components/station/StationHistoryAndAdminSections';
import { StationIncidentDossierModal } from '../../components/station/StationIncidentDossierModal';

function getApiBase(): string {
  if (typeof window === 'undefined') return 'http://localhost:5001';
  const savedIp = localStorage.getItem('tactical_server_ip');
  if (savedIp && savedIp.trim()) return `http://${savedIp.trim()}:5001`;
  return `http://${window.location.hostname || 'localhost'}:5001`;
}

export default function PoliceStationWorkspacePage() {
  const { t: i18n } = useI18n();
  const st = i18n.portals.station;
  const [authUser, setAuthUser] = useState<any>(null);
  const [token, setToken] = useState<string | null>(null);
  const [stationId, setStationId] = useState<string | null>(null);
  const [availableStations, setAvailableStations] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<StationSectionTab>('dashboard');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [overview, setOverview] = useState<StationOverviewData | null>(null);
  const [incidents, setIncidents] = useState<StationIncidentRow[]>([]);
  const [historyIncidents, setHistoryIncidents] = useState<StationIncidentRow[]>([]);
  const [assignments, setAssignments] = useState<StationAssignmentRow[]>([]);
  const [officers, setOfficers] = useState<StationOfficerRow[]>([]);
  const [teams, setTeams] = useState<StationTeamRow[]>([]);
  const [facilities, setFacilities] = useState<StationFacilityRow[]>([]);
  const [messages, setMessages] = useState<StationMessageRow[]>([]);
  const [evidence, setEvidence] = useState<StationEvidenceRow[]>([]);
  const [stationUsers, setStationUsers] = useState<StationUserRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<StationAuditLogRow[]>([]);

  // Filter states
  const [incidentView, setIncidentView] = useState<'active' | 'responding' | 'on_scene' | 'all'>('active');
  const [incidentUrgency, setIncidentUrgency] = useState('');
  const [incidentSearch, setIncidentSearch] = useState('');
  const [historyView, setHistoryView] = useState<'resolved' | 'closed' | 'merged' | 'all'>('resolved');
  const [preselectedIncidentId, setPreselectedIncidentId] = useState<string | null>(null);

  // Dossier modal state
  const [dossier, setDossier] = useState<any>(null);
  const [dossierLoading, setDossierLoading] = useState(false);

  // Offline resilience & sync telemetry state
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [isCachedSnapshot, setIsCachedSnapshot] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);
  const [failedOutboxCount, setFailedOutboxCount] = useState(0);
  const [conflictOutboxCount, setConflictOutboxCount] = useState(0);

  const authFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!token) throw new Error('Missing authentication token.');
      const res = await fetch(`${getApiBase()}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init?.headers || {})
        }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Request failed (${res.status})`);
      }
      return data;
    },
    [token]
  );

  // Bootstrap authentication + station scope
  useEffect(() => {
    const rawUser = localStorage.getItem('tactical_user');
    const rawToken = localStorage.getItem('tactical_token');
    if (!rawUser || !rawToken) {
      setAuthError('Please log in with a Station Commander or authorized supervisory account.');
      setLoading(false);
      return;
    }

    try {
      if (SyncClient.isLocalJwtExpired(rawToken)) {
        localStorage.removeItem('tactical_token');
        localStorage.removeItem('tactical_user');
        void SyncClient.clearAllLocalOperationalCaches();
        setAuthError('Your session token has expired. Please log in again.');
        setLoading(false);
        return;
      }
      const parsed = JSON.parse(rawUser);
      const allowedRoles = ['station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'];
      if (!allowedRoles.includes(parsed.role)) {
        setAuthError('Role Forbidden: Field Officers must use the Field Patrol Console.');
        setLoading(false);
        return;
      }
      setAuthUser(parsed);
      setToken(rawToken);

      const urlParams = new URLSearchParams(window.location.search);
      const requested = urlParams.get('stationId') || urlParams.get('policeStationId');
      if (parsed.role === 'station_commander') {
        if (!parsed.policeStationId) {
          setAuthError('Your Station Commander account has no assigned Police Station.');
          setLoading(false);
          return;
        }
        setStationId(parsed.policeStationId);
      } else if (requested) {
        setStationId(requested);
      } else if (parsed.policeStationId) {
        setStationId(parsed.policeStationId);
      }
    } catch {
      setAuthError('Invalid session payload. Please log in again.');
      setLoading(false);
    }
  }, []);

  // Load accessible station list for higher-level supervisors inspecting /station
  useEffect(() => {
    if (!token || !authUser || authUser.role === 'station_commander') return;
    authFetch('/api/police-stations')
      .then((rows: any) => {
        const list = Array.isArray(rows) ? rows : [];
        setAvailableStations(list.map(s => ({ id: s.id, name: s.name, code: s.code })));
        if (!stationId && list.length > 0) {
          setStationId(list[0].id);
        }
      })
      .catch(() => { });
  }, [authFetch, authUser, stationId, token]);

  const workspaceInFlightRef = useRef(false);
  const workspaceRefreshQueuedRef = useRef(false);
  const realtimeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadStationWorkspace = useCallback(async () => {
    if (!token || !stationId) return;
    if (workspaceInFlightRef.current) {
      workspaceRefreshQueuedRef.current = true;
      return;
    }
    workspaceInFlightRef.current = true;
    setLoading(true);
    const refreshOutboxCounts = () => {
      if (!authUser?.id) return;
      const items = SyncClient.loadOutbox(authUser.id);
      setPendingOutboxCount(items.filter(o => o.syncStatus === 'pending_sync' || o.syncStatus === 'outcome_unknown').length);
      setFailedOutboxCount(items.filter(o => o.syncStatus === 'failed').length);
      setConflictOutboxCount(items.filter(o => o.syncStatus === 'conflict_detected').length);
    };
    refreshOutboxCounts();

    try {
      if (authUser?.id) {
        const flushRes = await SyncClient.flushOutbox(authUser.id, getApiBase(), token).catch(() => null);
        if (flushRes && flushRes.conflicts > 0) {
          setNotice({
            kind: 'err',
            text: `${flushRes.conflicts} offline station update(s) conflicted with newer command decisions.`
          });
        }
        refreshOutboxCounts();
      }

      const qs = `policeStationId=${encodeURIComponent(stationId)}`;
      const incQs = new URLSearchParams({
        policeStationId: stationId,
        view: incidentView,
        pageSize: '60'
      });
      if (incidentUrgency) incQs.set('urgency', incidentUrgency);
      if (incidentSearch.trim()) incQs.set('search', incidentSearch.trim());

      const histQs = new URLSearchParams({
        policeStationId: stationId,
        view: historyView,
        pageSize: '60'
      });

      const [ovRes, incRes, histRes, asnRes, perRes, msgRes, evRes] = await Promise.all([
        authFetch(`/api/station/overview?${qs}`),
        authFetch(`/api/station/incidents?${incQs.toString()}`),
        authFetch(`/api/station/incidents?${histQs.toString()}`),
        authFetch(`/api/station/assignments?${qs}&limit=150`),
        authFetch(`/api/station/personnel?${qs}`),
        authFetch(`/api/messages?policeStationId=${encodeURIComponent(stationId)}`),
        authFetch(`/api/station/evidence?${qs}`)
      ]);

      const nextIncidents = Array.isArray(incRes?.items) ? incRes.items : [];
      const nextHistory = Array.isArray(histRes?.items) ? histRes.items : [];
      const nextAssignments = Array.isArray(asnRes?.assignments) ? asnRes.assignments : [];
      const nextOfficers = Array.isArray(perRes?.officers) ? perRes.officers : [];
      const nextTeams = Array.isArray(perRes?.teams) ? perRes.teams : [];
      const nextFacilities = Array.isArray(perRes?.facilities) ? perRes.facilities : [];
      const nextMessages = Array.isArray(msgRes) ? msgRes : [];
      const nextEvidence = Array.isArray(evRes?.items) ? evRes.items : [];

      setOverview(ovRes);
      setIncidents(nextIncidents);
      setHistoryIncidents(nextHistory);
      setAssignments(nextAssignments);
      setOfficers(nextOfficers);
      setTeams(nextTeams);
      setFacilities(nextFacilities);
      setMessages(nextMessages);
      setEvidence(nextEvidence);

      setIsOnline(true);
      setIsCachedSnapshot(false);
      setLastSyncedAt(Date.now());

      if (authUser?.id) {
        SyncClient.savePortalSnapshot('station_workspace', authUser.id, stationId, {
          overview: ovRes,
          incidents: nextIncidents,
          historyIncidents: nextHistory,
          assignments: nextAssignments,
          officers: nextOfficers,
          teams: nextTeams,
          facilities: nextFacilities,
          messages: nextMessages,
          evidence: nextEvidence
        });
        void SyncClient.fetchDeltaChanges(
          getApiBase(),
          token,
          `station:${stationId}`,
          `policeStationId=${encodeURIComponent(stationId)}`
        ).catch(() => null);
      }

      if (authUser?.role !== 'city_dispatcher') {
        const [usersRes, auditRes] = await Promise.all([
          authFetch(`/api/station/users?${qs}`),
          authFetch(`/api/station/audit-logs?${qs}&limit=80`)
        ]);
        setStationUsers(Array.isArray(usersRes?.users) ? usersRes.users : []);
        setAuditLogs(Array.isArray(auditRes?.items) ? auditRes.items : []);
      }
    } catch (err: any) {
      setIsOnline(typeof window !== 'undefined' ? window.navigator.onLine : false);
      if (authUser?.id) {
        const cached = SyncClient.loadPortalSnapshot<any>('station_workspace', authUser.id, stationId);
        if (cached?.data) {
          setOverview(cached.data.overview || null);
          setIncidents(cached.data.incidents || []);
          setHistoryIncidents(cached.data.historyIncidents || []);
          setAssignments(cached.data.assignments || []);
          setOfficers(cached.data.officers || []);
          setTeams(cached.data.teams || []);
          setFacilities(cached.data.facilities || []);
          setMessages(cached.data.messages || []);
          setEvidence(cached.data.evidence || []);
          setLastSyncedAt(cached.cachedAt);
          setIsCachedSnapshot(true);
        }
      }
      setNotice({ kind: 'err', text: err?.message || 'Offline/unreachable — displaying latest cached station snapshot.' });
    } finally {
      workspaceInFlightRef.current = false;
      setLoading(false);
      if (workspaceRefreshQueuedRef.current) {
        workspaceRefreshQueuedRef.current = false;
        void loadStationWorkspace();
      }
    }
  }, [
    authFetch,
    authUser?.id,
    authUser?.role,
    historyView,
    incidentSearch,
    incidentUrgency,
    incidentView,
    stationId,
    token
  ]);

  useEffect(() => {
    if (token && stationId) {
      loadStationWorkspace();
    }
  }, [loadStationWorkspace, stationId, token]);

  // Real-time Socket.IO subscription: reuse AuthContext transport when present to avoid duplicate connections
  useEffect(() => {
    if (!authUser || !token || !stationId) return;
    let ownedProvider: SocketTransportProvider | null = null;
    if (!clientCommunicationEngine.getTransport()) {
      ownedProvider = new SocketTransportProvider(getApiBase());
      ownedProvider.connect(authUser.id, authUser.role, authUser.teamId || null, token);
    }

    const scheduleWorkspaceRefresh = () => {
      if (realtimeDebounceRef.current) clearTimeout(realtimeDebounceRef.current);
      realtimeDebounceRef.current = setTimeout(() => {
        void loadStationWorkspace();
      }, 750);
    };

    const onTelemetry = (data: any) => {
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
                lastLat: data.location ? data.location.lat : off.lastLat,
                lastLng: data.location ? data.location.lng : off.lastLng
              }
            : off
        )
      );
    };

    const unsubs = [
      clientEventBus.subscribe('sos:received', () => {
        void loadStationWorkspace();
      }),
      clientEventBus.subscribe('incident:updated', scheduleWorkspaceRefresh),
      clientEventBus.subscribe('assignment:created', scheduleWorkspaceRefresh),
      clientEventBus.subscribe('assignment:updated', scheduleWorkspaceRefresh),
      clientEventBus.subscribe('officer:telemetry', onTelemetry),
      clientEventBus.subscribe('officer:status_change', scheduleWorkspaceRefresh),
      clientEventBus.subscribe('message:received', scheduleWorkspaceRefresh),
      clientEventBus.subscribe('network:online', () => {
        setIsOnline(true);
        scheduleWorkspaceRefresh();
      }),
      clientEventBus.subscribe('socket:reconnected', () => {
        setIsOnline(true);
        scheduleWorkspaceRefresh();
      }),
      clientEventBus.subscribe('network:offline', () => {
        setIsOnline(false);
      })
    ];

    return () => {
      if (realtimeDebounceRef.current) {
        clearTimeout(realtimeDebounceRef.current);
        realtimeDebounceRef.current = null;
      }
      unsubs.forEach(u => u());
      if (ownedProvider) {
        ownedProvider.disconnect();
      }
    };
  }, [authUser, loadStationWorkspace, stationId, token]);

  const openDossier = async (incidentId: string) => {
    setDossierLoading(true);
    setDossier(null);
    try {
      const data = await authFetch(`/api/incidents/${encodeURIComponent(incidentId)}`);
      setDossier(data);
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Failed to load incident dossier.' });
    } finally {
      setDossierLoading(false);
    }
  };

  const handleAssignmentStatus = async (assignmentId: string, status: string, notes?: string) => {
    try {
      await authFetch(`/api/assignments/${encodeURIComponent(assignmentId)}/status`, {
        method: 'POST',
        body: JSON.stringify({ status, notes })
      });
      setNotice({ kind: 'ok', text: `Assignment updated to '${status}'.` });
      await loadStationWorkspace();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Failed to update assignment status.' });
    }
  };

  const handleReassign = async (
    assignmentId: string,
    assigneeType: 'officer' | 'team' | 'unit',
    assigneeId: string,
    reason?: string
  ) => {
    try {
      await authFetch(`/api/assignments/${encodeURIComponent(assignmentId)}/reassign`, {
        method: 'POST',
        body: JSON.stringify({ assigneeType, assigneeId, reason })
      });
      setNotice({ kind: 'ok', text: 'Assignment reassigned cleanly within station scope.' });
      await loadStationWorkspace();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Reassignment failed.' });
    }
  };

  const handleCreateAssignment = async (
    incidentId: string,
    assigneeType: 'officer' | 'team' | 'unit',
    assigneeId: string,
    notes?: string
  ) => {
    try {
      await authFetch(`/api/incidents/${encodeURIComponent(incidentId)}/assignments`, {
        method: 'POST',
        body: JSON.stringify({ assigneeType, assigneeId, notes })
      });
      setNotice({ kind: 'ok', text: 'Station resource assigned explicitly.' });
      setPreselectedIncidentId(null);
      await loadStationWorkspace();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Dispatch creation failed.' });
    }
  };

  const handleCreateOfficer = async (payload: {
    badgeNumber: string;
    name: string;
    pin: string;
    teamId?: string | null;
  }) => {
    if (!stationId) return;
    try {
      await authFetch(`/api/station/users?policeStationId=${encodeURIComponent(stationId)}`, {
        method: 'POST',
        body: JSON.stringify({ ...payload, role: 'officer' })
      });
      setNotice({ kind: 'ok', text: `Officer ${payload.badgeNumber} provisioned for station.` });
      await loadStationWorkspace();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Failed to provision officer.' });
    }
  };

  const handleToggleUserActive = async (userId: string, active: boolean) => {
    if (!stationId) return;
    try {
      await authFetch(
        `/api/station/users/${encodeURIComponent(userId)}?policeStationId=${encodeURIComponent(stationId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ accountActive: active })
        }
      );
      setNotice({ kind: 'ok', text: `Officer account ${active ? 'activated' : 'deactivated'}.` });
      await loadStationWorkspace();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Failed to update officer account.' });
    }
  };

  const handleSendMessage = async (content: string, recipientId?: string | null, isBroadcast?: boolean) => {
    if (!stationId) return;
    try {
      await authFetch('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          body: content,
          recipientId: recipientId || null,
          isBroadcast: Boolean(isBroadcast),
          policeStationId: stationId
        })
      });
      await loadStationWorkspace();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Failed to send station message.' });
    }
  };

  const handleSubmitNote = async (incidentId: string, note: string) => {
    if (!stationId) return;
    try {
      if (typeof window !== 'undefined' && !window.navigator.onLine) {
        throw new Error('offline');
      }
      await authFetch(
        `/api/station/incidents/${encodeURIComponent(incidentId)}/notes?policeStationId=${encodeURIComponent(stationId)}`,
        {
          method: 'POST',
          body: JSON.stringify({ note })
        }
      );
      setNotice({ kind: 'ok', text: 'Station operational report note recorded.' });
      await loadStationWorkspace();
      if (dossier?.incident?.id === incidentId) {
        await openDossier(incidentId);
      }
    } catch (err: any) {
      if (authUser?.id) {
        const queued = SyncClient.enqueueOperation(authUser.id, {
          entityId: incidentId,
          entityType: 'station_note',
          operationType: 'note',
          sourceApp: 'station_portal',
          districtId: authUser.districtId || 'd_eluru',
          cityId: authUser.cityId || null,
          policeStationId: stationId,
          payload: { note, policeStationId: stationId }
        });
        setPendingOutboxCount(queued.filter(o => o.syncStatus === 'pending_sync' || o.syncStatus === 'outcome_unknown').length);
        setNotice({
          kind: 'ok',
          text: 'Offline: Station note queued locally (pending server acknowledgement on reconnect).'
        });
      } else {
        setNotice({ kind: 'err', text: err?.message || 'Failed to add operational note.' });
      }
    }
  };

  const handleSaveSettings = async (patch: any) => {
    if (!stationId) return;
    try {
      await authFetch(`/api/station/settings?policeStationId=${encodeURIComponent(stationId)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
      });
      setNotice({ kind: 'ok', text: 'Station operational settings saved.' });
      await loadStationWorkspace();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Failed to save station settings.' });
    }
  };

  const handleLogout = async () => {
    localStorage.removeItem('tactical_token');
    localStorage.removeItem('tactical_user');
    localStorage.removeItem('hero_auth_mode');
    await SyncClient.clearAllLocalOperationalCaches();
    window.location.href = '/';
  };

  if (authError) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-red-200 bg-white shadow-sm p-6 space-y-4 text-center">
          <ShieldAlert className="w-10 h-10 text-red-600 mx-auto" />
          <h1 className="text-lg font-bold text-[#0B1C3D]">Station Workspace Access Restricted</h1>
          <p className="text-xs text-slate-600">{authError}</p>
          <Link
            href="/"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0E5AD6] hover:bg-[#0B49B0] text-xs font-semibold text-white"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Return to Login
          </Link>
        </div>
      </div>
    );
  }

  const isUnmappedLegacyStation = Boolean(
    overview?.station && !overview.station.cityId && !overview.station.isCampusHackathonWorkspace
  );

  const tabs: Array<{ id: StationSectionTab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: st.nav.dashboard, icon: <Activity className="w-4 h-4" /> },
    { id: 'incidents', label: st.nav.incidents, icon: <ShieldAlert className="w-4 h-4" /> },
    { id: 'assignments', label: st.nav.assignments, icon: <ClipboardList className="w-4 h-4" /> },
    { id: 'personnel', label: st.nav.personnel, icon: <Users className="w-4 h-4" /> },
    { id: 'comms', label: st.nav.comms, icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'evidence', label: st.nav.evidence, icon: <FileCheck2 className="w-4 h-4" /> },
    { id: 'history', label: st.nav.history, icon: <Archive className="w-4 h-4" /> },
    { id: 'admin', label: st.nav.admin, icon: <Settings className="w-4 h-4" /> }
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6FA] text-slate-900">
      <header className="bg-[#0B1C3D] text-white border-b border-slate-800 sticky top-0 z-30 shadow-sm">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {authUser?.role !== 'station_commander' && (
              <Link
                href={
                  authUser?.role === 'state_admin'
                    ? '/admin'
                    : authUser?.role === 'dispatcher'
                      ? '/command'
                      : '/city'
                }
                aria-label="Return to Supervisory Command Portal"
                title="Return to Supervisory Command Portal"
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
              >
                <ArrowLeft className="w-4 h-4" />
              </Link>
            )}
            <img src="/hero-logo.png" alt="HERO Crest" className="w-9 h-9 rounded-lg object-contain bg-white/10 p-0.5" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm sm:text-base font-extrabold tracking-wide uppercase">
                  {overview?.station?.name || 'Police Station Operational Workspace'}
                </h1>
                <span className="text-[10px] px-2 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/30 font-bold uppercase">
                  {st.workspaceBadge}
                </span>
                {overview?.station?.isCampusHackathonWorkspace && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/40 font-semibold">
                    Campus Test / Hackathon Workspace
                  </span>
                )}
                {isUnmappedLegacyStation && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/40 font-semibold">
                    Unmapped Legacy APSAC Station
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-300">
                Station-Level Field Execution · Commander: <span className="font-semibold text-white">{authUser?.name || 'Authorized Duty Officer'}</span> ({authUser?.role})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {availableStations.length > 0 && authUser?.role !== 'station_commander' && (
              <select
                aria-label="Select police station"
                value={stationId || ''}
                onChange={e => setStationId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 text-xs text-white"
              >
                {availableStations.map(s => (
                  <option key={s.id} value={s.id} className="text-slate-900 bg-white">
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={loadStationWorkspace}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white border border-white/15 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {st.sync}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-xs font-semibold text-red-100 border border-red-400/30 flex items-center gap-1.5 cursor-pointer transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              {st.exit}
            </button>
          </div>
        </div>

        {/* Mobile horizontal tabs */}
        <nav className="lg:hidden max-w-[1600px] mx-auto px-4 flex overflow-x-auto gap-1.5 pb-2.5">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition cursor-pointer ${activeTab === t.id
                ? 'bg-[#0E5AD6] text-white border-blue-400'
                : 'bg-white/10 text-slate-200 border-white/10 hover:bg-white/20'
                }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="flex-1 max-w-[1600px] w-full mx-auto flex">
        {/* Desktop Left Sidebar matching State/District/City portals */}
        <aside className="hidden lg:flex flex-col w-64 shrink-0 bg-white border-r border-slate-200 p-4 gap-1">
          <div className="px-2 pb-2 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            {st.executionTitle}
          </div>
          {tabs.map(t => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-left transition cursor-pointer ${active
                  ? 'bg-[#EAF2FC] text-[#0E5AD6] border-l-4 border-l-[#0E5AD6]'
                  : 'text-slate-700 hover:bg-slate-50 border-l-4 border-l-transparent'
                  }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
          {overview?.station && (
            <div className="mt-auto pt-4 border-t border-slate-200 px-2 space-y-1 text-[11px] text-slate-500">
              <div className="font-bold text-slate-700 truncate">{overview.station.name}</div>
              <div>District: {overview.station.districtName || overview.station.districtId}</div>
              <div>
                Jurisdiction:{' '}
                <span className={isUnmappedLegacyStation ? 'text-amber-700 font-semibold' : 'text-slate-700'}>
                  {overview.station.cityName || (overview.station.isCampusHackathonWorkspace ? 'Aditya University' : 'Unmapped Legacy APSAC Station')}
                </span>
              </div>
            </div>
          )}
        </aside>

        <main className="flex-1 min-w-0 px-4 sm:px-6 py-5 space-y-4">
          <SyncStatusBanner
            isOnline={isOnline}
            isCachedData={isCachedSnapshot}
            lastSyncedAt={lastSyncedAt}
            pendingCount={pendingOutboxCount}
            failedCount={failedOutboxCount}
            conflictCount={conflictOutboxCount}
            isSyncing={loading}
            onSyncNow={() => void loadStationWorkspace()}
          />

          {notice && (
            <div
              className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between ${notice.kind === 'err'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="underline text-[11px] font-semibold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {!overview && loading ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-xs text-slate-500 shadow-xs">
              Loading Station Operational Workspace…
            </div>
          ) : overview ? (
          <>
            {activeTab === 'dashboard' && (
              <StationDashboardSection
                overview={overview}
                onSelectTab={setActiveTab}
                onOpenIncident={openDossier}
                onAcknowledgeAssignment={id => handleAssignmentStatus(id, 'acknowledged')}
              />
            )}

            {activeTab === 'incidents' && (
              <StationIncidentsSection
                incidents={incidents}
                viewFilter={incidentView}
                urgencyFilter={incidentUrgency}
                search={incidentSearch}
                onChangeViewFilter={setIncidentView}
                onChangeUrgencyFilter={setIncidentUrgency}
                onChangeSearch={setIncidentSearch}
                onOpenDossier={openDossier}
                onCreateAssignmentForIncident={inc => {
                  setPreselectedIncidentId(inc.id);
                  setActiveTab('assignments');
                }}
              />
            )}

            {activeTab === 'assignments' && (
              <StationAssignmentsSection
                assignments={assignments}
                incidents={incidents}
                officers={officers}
                teams={teams}
                facilities={facilities}
                preselectedIncidentId={preselectedIncidentId}
                onUpdateStatus={handleAssignmentStatus}
                onReassign={handleReassign}
                onCreateAssignment={handleCreateAssignment}
              />
            )}

            {activeTab === 'personnel' && (
              <StationPersonnelSection
                officers={officers}
                teams={teams}
                facilities={facilities}
                onCreateOfficer={handleCreateOfficer}
                onToggleOfficerActive={handleToggleUserActive}
              />
            )}

            {activeTab === 'comms' && (
              <StationCommsSection
                station={overview.station}
                messages={messages}
                officers={officers}
                incidents={incidents}
                onSendMessage={handleSendMessage}
              />
            )}

            {activeTab === 'evidence' && (
              <StationEvidenceSection
                evidence={evidence}
                incidents={incidents}
                onSubmitOperationalNote={handleSubmitNote}
              />
            )}

            {activeTab === 'history' && (
              <StationHistorySection
                incidents={historyIncidents}
                assignments={assignments}
                historyView={historyView}
                onChangeHistoryView={setHistoryView}
                onOpenDossier={openDossier}
              />
            )}

            {activeTab === 'admin' && (
              <StationAdminSection
                station={overview.station}
                settings={overview.settings}
                users={stationUsers}
                auditLogs={auditLogs}
                onSaveSettings={handleSaveSettings}
                onToggleUserActive={handleToggleUserActive}
              />
            )}
          </>
        ) : null}
        </main>
      </div>

      <StationIncidentDossierModal
        dossier={dossier}
        isLoading={dossierLoading}
        onClose={() => setDossier(null)}
        onAddOperationalNote={handleSubmitNote}
      />
    </div>
  );
}
