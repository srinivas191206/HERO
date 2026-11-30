'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { TacticalMap } from '../../components/shared/TacticalMap';
import { clientEventBus } from '../../services/events/EventBus';
import {
  AuditLog,
  FacilitiesSummary,
  Facility,
  FacilityCategory,
  Incident,
  Message,
  PoliceStation,
  User
} from '../../types';
import { extractReporterPhone, extractSosBreadcrumbs } from '../../utils/sosTrailUtils';
import {
  buildIncidentNavigationTarget,
  CredentialsDirectoryPayload,
  resolveIncidentCredentials
} from '../../utils/dispatchNavigation';
import {
  Activity,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  HeartPulse,
  History,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  Phone,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  Siren,
  UserCheck,
  Users,
  Wifi,
  WifiOff
} from 'lucide-react';

const getBackendUrl = () => {
  if (typeof window !== 'undefined') {
    const savedIp = localStorage.getItem('tactical_server_ip');
    if (savedIp) return `http://${savedIp}:5001`;
    return `http://${window.location.hostname}:5001`;
  }
  return 'http://localhost:5001';
};

type StationTab = 'overview' | 'sos' | 'comms' | 'map' | 'resources' | 'history';

export default function PoliceStationPortalPage() {
  const router = useRouter();
  const { user, token, isAuthenticated, isLoading, logout } = useAuth();
  const { isOnline } = useApp();

  const [activeTab, setActiveTab] = useState<StationTab>('overview');
  const [districtIdParam, setDistrictIdParam] = useState<string>('');
  const [stationIdParam, setStationIdParam] = useState<string>('');

  const [stations, setStations] = useState<PoliceStation[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [officers, setOfficers] = useState<User[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilitySummary, setFacilitySummary] = useState<FacilitiesSummary | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [commsBody, setCommsBody] = useState('');
  const [commsTarget, setCommsTarget] = useState<'station' | 'hq' | 'other_station'>('station');
  const [commsOtherStationId, setCommsOtherStationId] = useState('');
  const [transferTargetStationId, setTransferTargetStationId] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [syncStatus, setSyncStatus] = useState<{
    districtName: string;
    districtCode: string;
    linkOnline?: boolean;
    pendingCount?: number;
  } | null>(null);

  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);
  const [credentialsDir, setCredentialsDir] = useState<CredentialsDirectoryPayload | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [loading, setLoading] = useState<boolean>(false);
  const [banner, setBanner] = useState<string | null>(null);

  // Add Facility modal/form in Station Portal
  const [showAddFacility, setShowAddFacility] = useState(false);
  const [facCat, setFacCat] = useState<FacilityCategory>('police');
  const [facName, setFacName] = useState('');
  const [facSubType, setFacSubType] = useState('Station Patrol Unit');
  const [facCap, setFacCap] = useState('4');
  const [facAvail, setFacAvail] = useState('4');
  const [facPers, setFacPers] = useState('8');

  // Add Officer in Station Portal
  const [newOffBadge, setNewOffBadge] = useState('');
  const [newOffName, setNewOffName] = useState('');
  const [newOffPin, setNewOffPin] = useState('police');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      const qDist = p.get('districtId');
      const qSt = p.get('stationId');
      if (qDist) setDistrictIdParam(qDist);
      if (qSt) setStationIdParam(qSt);
    }
  }, []);

  useEffect(() => {
    if (!isLoading) {
      if (!isAuthenticated) {
        router.replace('/login');
      } else if (user?.role === 'officer') {
        router.replace('/officer');
      }
    }
  }, [isLoading, isAuthenticated, user, router]);

  const effectiveDistrictId =
    user?.role === 'station_commander'
      ? user.districtId || 'd_eluru'
      : districtIdParam || user?.districtId || 'd_eluru';

  const effectiveStationId =
    user?.role === 'station_commander'
      ? user.policeStationId || stationIdParam || ''
      : stationIdParam || stations[0]?.id || '';

  const activeStation = useMemo(
    () => stations.find(s => s.id === effectiveStationId) || stations[0] || null,
    [stations, effectiveStationId]
  );

  const fetchStationData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const base = getBackendUrl();
      const headers = { Authorization: `Bearer ${token}` };
      const distQs = `districtId=${encodeURIComponent(effectiveDistrictId)}`;

      const [stRes, syncRes] = await Promise.all([
        fetch(`${base}/api/police-stations?${distQs}`, { headers }),
        fetch(`${base}/api/sync/status?${distQs}`, { headers }).catch(() => null)
      ]);

      let loadedStations: PoliceStation[] = [];
      if (stRes.ok) {
        loadedStations = await stRes.json();
        setStations(loadedStations);
      }
      if (syncRes && syncRes.ok) {
        setSyncStatus(await syncRes.json());
      }

      const targetStId =
        user?.role === 'station_commander'
          ? user.policeStationId || loadedStations[0]?.id || ''
          : stationIdParam || loadedStations[0]?.id || '';

      if (!targetStId) {
        setLoading(false);
        return;
      }

      const stQs = `${distQs}&policeStationId=${encodeURIComponent(targetStId)}`;
      const [incRes, offRes, facRes, msgRes, audRes, credsRes] = await Promise.all([
        fetch(`${base}/api/incidents?${stQs}`, { headers }),
        fetch(`${base}/api/officers?${stQs}`, { headers }),
        fetch(`${base}/api/facilities?${stQs}`, { headers }),
        fetch(`${base}/api/messages?${stQs}`, { headers }).catch(() => null),
        fetch(`${base}/api/audit-logs?${distQs}`, { headers }).catch(() => null),
        fetch(`${base}/api/credentials/directory?${distQs}`, { headers }).catch(() => null)
      ]);

      if (incRes.ok) {
        const incs: Incident[] = await incRes.json();
        setIncidents(incs);
        setSelectedIncident(prev => (prev ? incs.find(i => i.id === prev.id) || incs[0] || null : incs[0] || null));
      }
      if (offRes.ok) setOfficers(await offRes.json());
      if (facRes.ok) {
        const facData = await facRes.json();
        setFacilities(facData.facilities || []);
        setFacilitySummary(facData.summary || null);
      }
      if (msgRes && msgRes.ok) {
        setMessages(await msgRes.json());
      }
      if (audRes && audRes.ok) {
        setAuditLogs(await audRes.json());
      }
      if (credsRes && credsRes.ok) {
        setCredentialsDir(await credsRes.json());
      }
    } catch (err) {
      console.error('[StationPortal] Offline/network fetch notice:', err);
    } finally {
      setLoading(false);
    }
  }, [token, effectiveDistrictId, stationIdParam, user?.role, user?.policeStationId]);

  useEffect(() => {
    if (!token) return;
    void fetchStationData();
    const t = setInterval(() => void fetchStationData(), 15000);
    const unsubMsg = clientEventBus.subscribe('message:received', (msg: Message) => {
      if (!activeStation || !msg.policeStationId || msg.policeStationId === activeStation.id || msg.isBroadcast) {
        setMessages(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
      }
    });
    const unsubInc = clientEventBus.subscribe('incident:updated', () => void fetchStationData());
    const unsubSos = clientEventBus.subscribe('sos:received', () => void fetchStationData());
    return () => {
      clearInterval(t);
      unsubMsg();
      unsubInc();
      unsubSos();
    };
  }, [token, fetchStationData, activeStation?.id]);

  const handleDispatchOfficer = async (officerId: string, incidentId: string) => {
    if (!token) return;
    const res = await fetch(`${getBackendUrl()}/api/incidents/${incidentId}/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ assigneeId: officerId })
    });
    if (res.ok) {
      setBanner('Unit dispatched from Police Station Portal.');
      void fetchStationData();
    }
  };

  const handleUpdateIncidentStatus = async (incidentId: string, status: 'Resolved' | 'Closed') => {
    if (!token) return;
    const res = await fetch(`${getBackendUrl()}/api/incidents/${incidentId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status })
    });
    if (res.ok) {
      setBanner(`Case marked ${status}.`);
      void fetchStationData();
    }
  };

  const handleSendStationMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !commsBody.trim()) return;
    const targetSt =
      commsTarget === 'other_station'
        ? commsOtherStationId || stations.find(s => s.id !== activeStation?.id)?.id || activeStation?.id
        : commsTarget === 'station'
          ? activeStation?.id
          : null;

    const res = await fetch(`${getBackendUrl()}/api/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        districtId: effectiveDistrictId,
        policeStationId: targetSt,
        recipientId: commsTarget === 'hq' ? 'hq' : null,
        body: commsTarget === 'hq' && activeStation ? `[FROM ${activeStation.name.toUpperCase()} PS] ${commsBody.trim()}` : commsBody.trim(),
        isBroadcast: false,
        priority: commsTarget === 'hq' ? 2 : 3
      })
    });
    if (res.ok) {
      const sent = await res.json();
      setMessages(prev => (prev.some(m => m.id === sent.id) ? prev : [...prev, sent]));
      setCommsBody('');
      setBanner(commsTarget === 'hq' ? 'Message sent to District Command HQ.' : 'Station communication dispatched.');
    }
  };

  const handleTransferIncidentToOtherStation = async (incidentId: string, targetStationId: string) => {
    if (!token || !targetStationId) return;
    const res = await fetch(`${getBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}/transfer-station`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        policeStationId: targetStationId,
        note: `Transferred from ${activeStation?.name || 'Station'} PS`
      })
    });
    const data = await res.json();
    if (res.ok) {
      setBanner(`Transferred SOS & communications to ${data.station?.name || 'Target'} Police Station.`);
      void fetchStationData();
    } else {
      setBanner(data.error || 'Transfer failed.');
    }
  };

  const handleCreateFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !activeStation || !facName.trim()) return;
    const res = await fetch(`${getBackendUrl()}/api/facilities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        districtId: effectiveDistrictId,
        policeStationId: activeStation.id,
        category: facCat,
        subType: facSubType,
        name: facName.trim(),
        totalCapacity: Number(facCap) || 0,
        availableCount: Number(facAvail) || 0,
        personnelCount: Number(facPers) || 0,
        lat: activeStation.lat,
        lng: activeStation.lng
      })
    });
    if (res.ok) {
      setFacName('');
      setShowAddFacility(false);
      setBanner(`Saved ${facCat.toUpperCase()} resource offline to ${activeStation.name} PS.`);
      void fetchStationData();
    }
  };

  const handleUpdateFacility = async (id: string, availableCount: number) => {
    if (!token) return;
    const res = await fetch(`${getBackendUrl()}/api/facilities/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ availableCount: Math.max(0, availableCount) })
    });
    if (res.ok) void fetchStationData();
  };

  const handleAddStationOfficer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !activeStation || !newOffBadge.trim() || !newOffName.trim()) return;
    const res = await fetch(`${getBackendUrl()}/api/officers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        districtId: effectiveDistrictId,
        policeStationId: activeStation.id,
        badgeNumber: newOffBadge.trim(),
        name: newOffName.trim(),
        pin: newOffPin.trim() || 'police'
      })
    });
    const data = await res.json();
    if (res.ok) {
      setBanner(`Officer ${data.badgeNumber} assigned to ${activeStation.name} PS (PIN: ${data.pin}).`);
      setNewOffBadge('');
      setNewOffName('');
      void fetchStationData();
    } else {
      setBanner(data.error || 'Failed to add officer.');
    }
  };

  const activeIncidents = incidents.filter(i => i.status !== 'Closed' && i.status !== 'Resolved');
  const p1Incidents = activeIncidents.filter(i => i.priority === 'P1');
  const onlineOfficers = officers.filter(o => o.status !== 'Offline' && o.status !== 'Lost Connection');
  const resolvedHistory = incidents.filter(i => i.status === 'Resolved' || i.status === 'Closed');

  const filteredQueue = useMemo(() => {
    return activeIncidents.filter(i => priorityFilter === 'all' || i.priority === priorityFilter);
  }, [activeIncidents, priorityFilter]);

  if (isLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F8FD] text-[#0B2348] text-xs font-bold uppercase tracking-widest">
        Loading Offline Police Station Command...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F8FD] text-[#0B2348] flex flex-col">
      {/* Top Operational Bar */}
      <header className="bg-[#0B2348] text-white px-4 md:px-6 py-3 shadow-md">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#1557A6] border border-sky-400/40 flex items-center justify-center flex-shrink-0">
              <Building2 className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm md:text-base font-black tracking-tight truncate">
                  {activeStation ? `${activeStation.name} Police Station` : 'HERO Police Station Portal'}
                </h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 uppercase">
                  Offline-Ready Police Node
                </span>
              </div>
              <p className="text-[11px] text-sky-200 truncate">
                {syncStatus?.districtName || effectiveDistrictId}
                {activeStation?.circleName ? ` • Circle: ${activeStation.circleName}` : ''}
                {activeStation?.subdivisionName ? ` • Sub-Div: ${activeStation.subdivisionName}` : ''}
                {activeStation?.phoneNo ? ` • Station Tel: ${activeStation.phoneNo}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Station switcher for District Dispatchers / State Admins */}
            {user.role !== 'station_commander' && stations.length > 0 && (
              <select
                value={activeStation?.id || ''}
                onChange={e => setStationIdParam(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-[#15315B] border border-sky-400/30 text-white text-xs font-bold cursor-pointer max-w-[210px]"
              >
                {stations.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name} PS ({s.activeIncidentCount || 0})
                  </option>
                ))}
              </select>
            )}

            {/* Active Station Login Credentials Quick Reference */}
            {activeStation && (() => {
              const stCred = credentialsDir?.stationCommanders?.find(c => c.policeStationId === activeStation.id);
              const shoBadge =
                stCred?.badgeNumber ||
                activeStation.commanderBadgeNumber ||
                (activeStation.id === 'ps_kkd_aditya_hackathon' ? 'sho_aditya' : `sho_${activeStation.id.replace(/^ps_/, '')}`);
              const shoPin = stCred?.defaultPin || credentialsDir?.defaultPin || 'police';
              return (
                <div className="px-2.5 py-1.5 rounded-xl bg-white/10 border border-white/20 text-[10px] font-mono text-slate-100">
                  SHO Login: <strong className="text-amber-300">{shoBadge}</strong> / PIN: <strong className="text-emerald-300">{shoPin}</strong>
                </div>
              );
            })()}

            {/* District -> State Online-Only Uplink indicator */}
            <div
              className={`px-2.5 py-1.5 rounded-xl border text-[10px] font-bold flex items-center gap-1.5 ${
                syncStatus?.linkOnline && isOnline
                  ? 'bg-emerald-950/60 border-emerald-400/50 text-emerald-300'
                  : 'bg-amber-950/60 border-amber-400/40 text-amber-200'
              }`}
              title="District-to-State connectivity is online-only; Police Station dashboard runs locally offline."
            >
              {syncStatus?.linkOnline && isOnline ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              <span>
                State Link: {syncStatus?.linkOnline && isOnline ? 'ONLINE' : `OFFLINE (${syncStatus?.pendingCount || 0} queued)`}
              </span>
            </div>

            {user.role !== 'station_commander' && (
              <button
                type="button"
                onClick={() => router.push('/command')}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>District HQ</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void fetchStationData()}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer transition"
              title="Refresh Station Data"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={async () => {
                await logout();
                router.push('/login');
              }}
              className="px-3 py-1.5 rounded-xl bg-red-600/85 hover:bg-red-600 text-xs font-bold flex items-center gap-1 cursor-pointer transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* Primary Station Portal Navigation (HERO Blueprint §2 adapted for Police Stations) */}
      <nav className="bg-white border-b border-[#DCE3ED] px-4 md:px-6">
        <div className="max-w-7xl mx-auto flex flex-wrap gap-1.5 py-2">
          {[
            { id: 'overview', label: 'Station Dashboard', icon: <Activity className="w-4 h-4" /> },
            { id: 'sos', label: `Live SOS Monitoring (${activeIncidents.length})`, icon: <Siren className="w-4 h-4" /> },
            { id: 'comms', label: `Comms & Transfer (${messages.length})`, icon: <MessageSquare className="w-4 h-4" /> },
            { id: 'map', label: 'Live Station Map', icon: <MapIcon className="w-4 h-4" /> },
            { id: 'resources', label: `Units & Facilities (${officers.length + facilities.length})`, icon: <Shield className="w-4 h-4" /> },
            { id: 'history', label: 'History & Audit', icon: <History className="w-4 h-4" /> }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as StationTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition ${
                activeTab === tab.id
                  ? 'bg-[#0B2348] text-white shadow-xs'
                  : 'text-[#53627A] hover:bg-[#F4F8FD] hover:text-[#0B2348]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </nav>

      <main className="max-w-7xl w-full mx-auto px-4 md:px-6 py-5 space-y-5 flex-1">
        {banner && (
          <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-between">
            <span>{banner}</span>
            <button type="button" onClick={() => setBanner(null)} className="text-emerald-700 font-black cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {/* TAB 1: STATION DASHBOARD OVERVIEW */}
        {activeTab === 'overview' && (
          <div className="space-y-5">
            {/* Clickable Operational Metric Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => setActiveTab('sos')}
                className="text-left bg-white border border-[#DCE3ED] hover:border-red-300 rounded-2xl p-4 shadow-xs cursor-pointer transition"
              >
                <div className="flex items-center justify-between text-red-600">
                  <span className="text-[11px] font-black uppercase">Critical P1 SOS</span>
                  <Siren className="w-4 h-4" />
                </div>
                <div className="mt-2 text-2xl font-black text-[#0B2348] tabular-nums">{p1Incidents.length}</div>
                <div className="text-[11px] text-[#53627A] mt-0.5">{activeIncidents.length} Total Active Station Cases</div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('resources')}
                className="text-left bg-white border border-[#DCE3ED] hover:border-sky-300 rounded-2xl p-4 shadow-xs cursor-pointer transition"
              >
                <div className="flex items-center justify-between text-[#1557A6]">
                  <span className="text-[11px] font-black uppercase">Station Officers</span>
                  <Users className="w-4 h-4" />
                </div>
                <div className="mt-2 text-2xl font-black text-[#0B2348] tabular-nums">
                  {onlineOfficers.length}/{officers.length}
                </div>
                <div className="text-[11px] text-[#53627A] mt-0.5">Online Patrol Units in Jurisdiction</div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('resources')}
                className="text-left bg-white border border-[#DCE3ED] hover:border-purple-300 rounded-2xl p-4 shadow-xs cursor-pointer transition"
              >
                <div className="flex items-center justify-between text-purple-700">
                  <span className="text-[11px] font-black uppercase">CRPF &amp; Rescue</span>
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div className="mt-2 text-2xl font-black text-[#0B2348] tabular-nums">
                  {(facilitySummary?.crpf.availableCount || 0) + (facilitySummary?.rescue.availableCount || 0)}
                </div>
                <div className="text-[11px] text-[#53627A] mt-0.5">
                  CRPF ({facilitySummary?.crpf.availableCount || 0}) • Rescue ({facilitySummary?.rescue.availableCount || 0})
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('resources')}
                className="text-left bg-white border border-[#DCE3ED] hover:border-emerald-300 rounded-2xl p-4 shadow-xs cursor-pointer transition"
              >
                <div className="flex items-center justify-between text-emerald-700">
                  <span className="text-[11px] font-black uppercase">Medical Availability</span>
                  <HeartPulse className="w-4 h-4" />
                </div>
                <div className="mt-2 text-2xl font-black text-[#0B2348] tabular-nums">
                  {facilitySummary?.medical.availableCount || 0}
                </div>
                <div className="text-[11px] text-[#53627A] mt-0.5">
                  Available Beds ({facilitySummary?.medical.units || 0} Facilities)
                </div>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Priority Attention Panel */}
              <div className="lg:col-span-5 bg-white border border-[#DCE3ED] rounded-2xl p-4 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-black uppercase tracking-tight">Priority Attention Queue</h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('sos')}
                    className="text-xs font-bold text-[#1557A6] hover:underline cursor-pointer"
                  >
                    Open Full Intake →
                  </button>
                </div>

                {activeIncidents.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#53627A] border border-dashed border-[#DCE3ED] rounded-xl">
                    No active incidents currently assigned to {activeStation?.name || 'this station'}.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[340px] overflow-y-auto">
                    {activeIncidents.slice(0, 6).map(inc => (
                      <div
                        key={inc.id}
                        onClick={() => {
                          setSelectedIncident(inc);
                          setActiveTab('sos');
                        }}
                        className="p-3 rounded-xl border border-[#DCE3ED] hover:border-red-300 bg-[#F9FBFF] cursor-pointer transition space-y-1"
                      >
                        <div className="flex items-center justify-between text-[10px] font-black">
                          <span className={inc.priority === 'P1' ? 'text-red-600' : 'text-amber-600'}>
                            {inc.priority} • {inc.status.toUpperCase()}
                          </span>
                          <span className="text-slate-400 font-mono">
                            {new Date(inc.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-[#0B2348] truncate">{inc.title}</div>
                        <div className="text-[11px] text-[#53627A] line-clamp-1">{inc.description}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Station Situation Map Preview */}
              <div className="lg:col-span-7 bg-white border border-[#DCE3ED] rounded-2xl p-4 shadow-xs space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-black uppercase tracking-tight">Station Jurisdiction Picture</h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('map')}
                    className="text-xs font-bold text-[#1557A6] hover:underline cursor-pointer"
                  >
                    Expand Offline Map →
                  </button>
                </div>
                <div className="h-[340px] rounded-xl overflow-hidden border border-[#DCE3ED]">
                  <TacticalMap
                    officers={officers}
                    incidents={activeIncidents}
                    policeStations={activeStation ? [activeStation] : stations}
                    facilities={facilities}
                    selectedStationId={activeStation?.id}
                    stationFilterDistrictId={effectiveDistrictId}
                    showPoliceStationBoundaries
                    showOfflineDownload
                    selectedIncidentId={selectedIncident?.id}
                    onSelectIncident={id => setSelectedIncident(incidents.find(x => x.id === id) || null)}
                    navigationTarget={buildIncidentNavigationTarget(
                      selectedIncident ||
                        activeIncidents.find(i => i.assigneeId) ||
                        activeIncidents[0] ||
                        null,
                      officers,
                      activeStation ? [activeStation] : stations,
                      activeStation ? { lat: activeStation.lat, lng: activeStation.lng, label: `${activeStation.name} PS` } : null
                    )}
                    districtCenter={activeStation ? { lat: activeStation.lat, lng: activeStation.lng } : null}
                    isCommandCenter
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: LIVE SOS MONITORING & INCIDENT WORKSPACE */}
        {activeTab === 'sos' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 bg-white border border-[#DCE3ED] rounded-2xl p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-black uppercase tracking-tight">Live SOS Intake Queue</h2>
                <select
                  value={priorityFilter}
                  onChange={e => setPriorityFilter(e.target.value)}
                  className="px-2.5 py-1 rounded-lg border border-[#DCE3ED] text-xs font-bold"
                >
                  <option value="all">All Urgencies</option>
                  <option value="P1">P1 Critical</option>
                  <option value="P2">P2 Urgent</option>
                  <option value="P3">P3 Standard</option>
                  <option value="P4">P4 Low</option>
                </select>
              </div>

              <div className="space-y-2.5 max-h-[560px] overflow-y-auto">
                {filteredQueue.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    No active incidents match this filter for {activeStation?.name || 'Station'}.
                  </div>
                ) : (
                  filteredQueue.map(inc => (
                    <div
                      key={inc.id}
                      onClick={() => setSelectedIncident(inc)}
                      className={`p-3.5 rounded-xl border cursor-pointer transition space-y-1.5 ${
                        selectedIncident?.id === inc.id
                          ? 'border-[#1557A6] bg-[#EAF2FC]/60'
                          : 'border-[#DCE3ED] bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-black">
                        <span className={`px-2 py-0.5 rounded-full ${inc.priority === 'P1' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
                          {inc.priority} • {inc.verificationStatus || 'pending_call'}
                        </span>
                        <span className="font-mono text-slate-500">
                          {new Date(inc.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="text-xs font-black text-[#0B2348]">{inc.title}</div>
                      <div className="text-[11px] text-[#53627A] line-clamp-2">{inc.description}</div>
                      <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 pt-1">
                        <span>Caller: {extractReporterPhone(inc)}</span>
                        <span>{inc.assigneeId ? `Assigned: ${inc.assigneeId}` : 'Unassigned'}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Individual Incident Workspace */}
            <div className="lg:col-span-7 bg-white border border-[#DCE3ED] rounded-2xl p-5 shadow-xs">
              {!selectedIncident ? (
                <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-xs text-slate-400">
                  Select an SOS incident from the queue to inspect breadcrumbs and dispatch station units.
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#DCE3ED]">
                    <div>
                      <span className="text-[10px] font-black uppercase text-[#1557A6]">
                        Case Workspace • {activeStation?.name} PS
                      </span>
                      <h3 className="text-base font-black text-[#0B2348]">{selectedIncident.title}</h3>
                      <p className="text-xs text-[#53627A] mt-0.5">{selectedIncident.description}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleUpdateIncidentStatus(selectedIncident.id, 'Resolved')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Mark Resolved
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateIncidentStatus(selectedIncident.id, 'Closed')}
                        className="px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  {/* Breadcrumbs */}
                  <div>
                    <h4 className="text-xs font-black uppercase text-slate-700 mb-2">
                      Chronological SOS Path ({extractSosBreadcrumbs(selectedIncident).length} Points)
                    </h4>
                    <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                      {extractSosBreadcrumbs(selectedIncident).map((pt, idx) => (
                        <div key={`${pt.timestamp}-${idx}`} className="px-3 py-2 rounded-lg bg-[#F4F8FD] border border-[#DCE3ED] text-[11px] flex items-center justify-between">
                          <span className="font-bold text-[#0B2348]">
                            Point {String.fromCharCode(65 + (idx % 26))}: {pt.lat.toFixed(5)}, {pt.lng.toFixed(5)}
                          </span>
                          <span className="font-mono text-slate-500">
                            {new Date(pt.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Transfer SOS & Communication to Another Station */}
                  {stations.length > 1 && (
                    <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 space-y-2">
                      <div className="text-[10px] font-black uppercase text-[#0B2348]">
                        Transfer Case &amp; Communication to Another Police Station
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <select
                          value={transferTargetStationId || stations.find(s => s.id !== activeStation?.id)?.id || ''}
                          onChange={e => setTransferTargetStationId(e.target.value)}
                          className="flex-1 min-w-[180px] px-2.5 py-1.5 bg-white border border-sky-200 rounded-lg text-xs font-bold"
                        >
                          {stations
                            .filter(s => s.id !== activeStation?.id)
                            .map(s => (
                              <option key={s.id} value={s.id}>
                                {s.name} PS ({s.circleName || 'Circle'})
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            void handleTransferIncidentToOtherStation(
                              selectedIncident.id,
                              transferTargetStationId || stations.find(s => s.id !== activeStation?.id)?.id || ''
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#0B2348] hover:bg-[#1557A6] text-white text-xs font-bold cursor-pointer"
                        >
                          Transfer to Station
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Assigned Officer + Navigation Route & Portal Login IDs */}
                  {(() => {
                    const creds = resolveIncidentCredentials(selectedIncident, credentialsDir, [], officers);
                    const navTarget = buildIncidentNavigationTarget(
                      selectedIncident,
                      officers,
                      activeStation ? [activeStation] : stations,
                      activeStation ? { lat: activeStation.lat, lng: activeStation.lng, label: `${activeStation.name} PS` } : null
                    );
                    return (
                      <div className="space-y-2">
                        <div className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[10.5px] font-mono flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-x-4 gap-y-1">
                            {creds.district && (
                              <span>
                                <strong className="text-sky-300">District:</strong> {creds.district.badgeNumber} / <span className="text-emerald-300">{creds.district.pin}</span>
                              </span>
                            )}
                            {creds.station && (
                              <span>
                                <strong className="text-amber-300">PS SHO:</strong> {creds.station.badgeNumber} / <span className="text-emerald-300">{creds.station.pin}</span>
                              </span>
                            )}
                            {creds.officer && (
                              <span>
                                <strong className="text-emerald-300">Assigned Officer ({creds.officer.status || 'Assigned'}):</strong> {creds.officer.badgeNumber} / <span className="text-emerald-300">{creds.officer.pin}</span>
                              </span>
                            )}
                          </div>
                          {navTarget && (
                            <button
                              type="button"
                              onClick={() => setActiveTab('map')}
                              className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-sans font-bold text-[10px] uppercase cursor-pointer"
                            >
                              Map Officer Route {navTarget.distanceLabel ? `(${navTarget.distanceLabel} · ~${navTarget.etaMinutes}m)` : ''}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Dispatch Station Units */}
                  <div className="pt-2 border-t border-[#DCE3ED]">
                    <h4 className="text-xs font-black uppercase text-slate-700 mb-2">
                      Dispatch Station Patrol Unit ({officers.length} Assigned to Station)
                    </h4>
                    {officers.length === 0 ? (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                        No officers assigned to {activeStation?.name} PS yet. Go to <strong>Units &amp; Facilities</strong> to add station officers offline.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {officers.map(off => {
                          const isAssignedHere = selectedIncident.assigneeId === off.id;
                          const pin = credentialsDir?.defaultPin || 'police';
                          return (
                            <div
                              key={off.id}
                              className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                                isAssignedHere ? 'border-sky-500 bg-sky-50/70' : 'border-[#DCE3ED]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold truncate">
                                  {off.name} {isAssignedHere && <span className="text-sky-700">(ASSIGNED)</span>}
                                </div>
                                <div className="text-[10px] font-mono text-slate-600">
                                  ID: <strong>{off.badgeNumber}</strong> · PIN: <strong>{pin}</strong> · {off.status}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleDispatchOfficer(off.id, selectedIncident.id)}
                                className="px-2.5 py-1 rounded-lg bg-[#1557A6] hover:bg-[#0B2348] text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <UserCheck className="w-3 h-3" />
                                <span>{isAssignedHere ? 'Dispatched' : 'Dispatch'}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2B: STATION COMMUNICATIONS & INTER-STATION / DISTRICT DISPATCH */}
        {activeTab === 'comms' && (
          <div className="bg-white border border-[#DCE3ED] rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-black uppercase">
                  Station Communications Desk — {activeStation?.name || 'Police Station'} PS
                </h2>
                <p className="text-[11px] text-[#53627A]">
                  Receives transferred SOS briefings, District Command directives, and inter-station handoffs offline over local node.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-black uppercase">
                Channel Active: {activeStation?.id || 'station'}
              </span>
            </div>

            <div className="border border-[#DCE3ED] rounded-xl bg-[#F9FBFF] p-4 h-[380px] overflow-y-auto space-y-3">
              {messages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">
                  No messages or SOS transfers for {activeStation?.name || 'this station'} yet.
                </div>
              ) : (
                messages.map(m => (
                  <div key={m.id} className="bg-white border border-[#DCE3ED] rounded-xl p-3 space-y-1 shadow-2xs">
                    <div className="flex items-center justify-between text-[10px] font-bold text-[#53627A]">
                      <span>
                        {m.senderName || m.senderId} •{' '}
                        <span className="text-[#1557A6]">
                          {m.policeStationName ? `Station: ${m.policeStationName} PS` : m.isBroadcast ? 'District Broadcast' : 'Direct HQ'}
                        </span>
                      </span>
                      <span className="font-mono text-slate-400">
                        {new Date(m.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-[#0B2348]">{m.body}</div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendStationMessage} className="flex flex-wrap items-center gap-2.5">
              <select
                value={commsTarget}
                onChange={e => setCommsTarget(e.target.value as any)}
                className="px-3 py-2.5 bg-[#F4F8FD] border border-[#DCE3ED] rounded-xl text-xs font-bold"
              >
                <option value="station">To: {activeStation?.name || 'This Station'} Units</option>
                <option value="hq">To: District Command HQ</option>
                {stations.length > 1 && <option value="other_station">Transfer / Message Another Station</option>}
              </select>

              {commsTarget === 'other_station' && (
                <select
                  value={commsOtherStationId || stations.find(s => s.id !== activeStation?.id)?.id || ''}
                  onChange={e => setCommsOtherStationId(e.target.value)}
                  className="px-3 py-2.5 bg-[#F4F8FD] border border-[#DCE3ED] rounded-xl text-xs font-bold max-w-[200px]"
                >
                  {stations
                    .filter(s => s.id !== activeStation?.id)
                    .map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name} PS
                      </option>
                    ))}
                </select>
              )}

              <input
                type="text"
                required
                placeholder="Type station order, status report, or inter-station handoff..."
                value={commsBody}
                onChange={e => setCommsBody(e.target.value)}
                className="flex-1 min-w-[200px] px-3.5 py-2.5 bg-white border border-[#DCE3ED] rounded-xl text-xs font-medium"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-[#0B2348] hover:bg-[#1557A6] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </form>
          </div>
        )}

        {/* TAB 3: LIVE STATION MAP (OFFLINE-FIRST BOUNDARIES + FACILITIES) */}
        {activeTab === 'map' && (
          <div className="bg-white border border-[#DCE3ED] rounded-2xl p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-black uppercase">
                  Offline Police Station Map — {activeStation?.name || 'Station'} Jurisdiction
                </h2>
                <p className="text-[11px] text-[#53627A]">
                  Renders APSAC jurisdiction boundary, SOS breadcrumb trails, Patrol officers, and Police/CRPF/Rescue/Medical markers completely offline.
                </p>
              </div>
              <button
                type="button"
                onClick={() => router.push('/explorer-3d')}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>3D GIS View</span>
              </button>
            </div>
            <div className="h-[580px] rounded-xl overflow-hidden border border-[#DCE3ED]">
              <TacticalMap
                officers={officers}
                incidents={activeIncidents}
                policeStations={activeStation ? [activeStation] : stations}
                facilities={facilities}
                selectedStationId={activeStation?.id}
                stationFilterDistrictId={effectiveDistrictId}
                showPoliceStationBoundaries
                showOfflineDownload
                selectedIncidentId={selectedIncident?.id}
                onSelectIncident={id => setSelectedIncident(incidents.find(x => x.id === id) || null)}
                navigationTarget={buildIncidentNavigationTarget(
                  selectedIncident ||
                    activeIncidents.find(i => i.assigneeId) ||
                    activeIncidents[0] ||
                    null,
                  officers,
                  activeStation ? [activeStation] : stations,
                  activeStation ? { lat: activeStation.lat, lng: activeStation.lng, label: `${activeStation.name} PS` } : null
                )}
                districtCenter={activeStation ? { lat: activeStation.lat, lng: activeStation.lng } : null}
                onDispatchOfficer={handleDispatchOfficer}
                isCommandCenter
              />
            </div>
          </div>
        )}

        {/* TAB 4: UNITS & EMERGENCY FACILITIES (OFFLINE CRUD) */}
        {activeTab === 'resources' && (
          <div className="space-y-5">
            {/* Assign Officers to Station */}
            <div className="bg-white border border-[#DCE3ED] rounded-2xl p-4 shadow-xs space-y-3">
              <h2 className="text-sm font-black uppercase">Assign Police Officers to {activeStation?.name || 'Station'} (Offline)</h2>
              <form onSubmit={handleAddStationOfficer} className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
                <input
                  type="text"
                  required
                  placeholder="Badge PID (e.g., elr_p10)"
                  value={newOffBadge}
                  onChange={e => setNewOffBadge(e.target.value)}
                  className="px-3 py-2 bg-[#F4F8FD] border border-[#DCE3ED] rounded-xl font-mono font-bold"
                />
                <input
                  type="text"
                  required
                  placeholder="Officer Name"
                  value={newOffName}
                  onChange={e => setNewOffName(e.target.value)}
                  className="px-3 py-2 bg-[#F4F8FD] border border-[#DCE3ED] rounded-xl font-semibold"
                />
                <input
                  type="text"
                  placeholder="PIN (default: police)"
                  value={newOffPin}
                  onChange={e => setNewOffPin(e.target.value)}
                  className="px-3 py-2 bg-[#F4F8FD] border border-[#DCE3ED] rounded-xl font-mono"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#0B2348] hover:bg-[#1557A6] text-white font-bold uppercase rounded-xl cursor-pointer"
                >
                  + Add Station Officer
                </button>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2">
                {officers.map(off => (
                  <div key={off.id} className="p-3 rounded-xl border border-[#DCE3ED] bg-[#F9FBFF] flex items-center justify-between">
                    <div>
                      <div className="text-xs font-black">{off.name}</div>
                      <div className="text-[10px] font-mono text-slate-600">
                        ID: <strong>{off.badgeNumber}</strong> · PIN: <strong>{credentialsDir?.defaultPin || 'police'}</strong> • {off.teamName || 'Station Unit'}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                      off.status === 'Offline' ? 'bg-slate-200 text-slate-600' : 'bg-emerald-100 text-emerald-700'
                    }`}>
                      {off.status}
                    </span>
                  </div>
                ))}
                {officers.length === 0 && (
                  <div className="md:col-span-3 text-xs text-slate-400 py-3">
                    No officers assigned directly to this Police Station yet.
                  </div>
                )}
              </div>
            </div>

            {/* Station Facilities (Police / CRPF / Rescue / Medical) */}
            <div className="bg-white border border-[#DCE3ED] rounded-2xl p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black uppercase">Station Emergency Facilities &amp; Readiness</h2>
                <button
                  type="button"
                  onClick={() => setShowAddFacility(prev => !prev)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Local Facility</span>
                </button>
              </div>

              {showAddFacility && (
                <form onSubmit={handleCreateFacility} className="p-3.5 bg-[#F4F8FD] border border-[#DCE3ED] rounded-xl grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                  <select
                    value={facCat}
                    onChange={e => setFacCat(e.target.value as FacilityCategory)}
                    className="px-3 py-2 bg-white border border-[#DCE3ED] rounded-lg font-bold"
                  >
                    <option value="police">Police Patrol / Outpost</option>
                    <option value="crpf">CRPF / Armed Squad</option>
                    <option value="rescue">Rescue / Fire / SDRF</option>
                    <option value="medical">Medical / PHC / Hospital</option>
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Facility Name"
                    value={facName}
                    onChange={e => setFacName(e.target.value)}
                    className="px-3 py-2 bg-white border border-[#DCE3ED] rounded-lg font-semibold"
                  />
                  <input
                    type="text"
                    placeholder="Sub-type"
                    value={facSubType}
                    onChange={e => setFacSubType(e.target.value)}
                    className="px-3 py-2 bg-white border border-[#DCE3ED] rounded-lg"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="Total Capacity"
                    value={facCap}
                    onChange={e => setFacCap(e.target.value)}
                    className="px-3 py-2 bg-white border border-[#DCE3ED] rounded-lg"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="Available Now"
                    value={facAvail}
                    onChange={e => setFacAvail(e.target.value)}
                    className="px-3 py-2 bg-white border border-[#DCE3ED] rounded-lg"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="Personnel Count"
                    value={facPers}
                    onChange={e => setFacPers(e.target.value)}
                    className="px-3 py-2 bg-white border border-[#DCE3ED] rounded-lg"
                  />
                  <button type="submit" className="md:col-span-3 py-2 bg-emerald-600 text-white font-bold uppercase rounded-lg cursor-pointer">
                    Save Station Facility Offline
                  </button>
                </form>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {facilities.map(f => (
                  <div key={f.id} className="p-3.5 rounded-xl border border-[#DCE3ED] bg-[#F9FBFF] flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-black uppercase text-[#1557A6]">{f.category} • {f.subType}</div>
                      <div className="text-xs font-black text-[#0B2348]">{f.name}</div>
                      <div className="text-[11px] text-[#53627A]">
                        Available: {f.availableCount}/{f.totalCapacity} • Personnel: {f.personnelCount}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleUpdateFacility(f.id, f.availableCount - 1)}
                        className="px-2.5 py-1 bg-white border border-[#DCE3ED] rounded-lg text-xs font-bold cursor-pointer"
                      >
                        -1
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateFacility(f.id, f.availableCount + 1)}
                        className="px-2.5 py-1 bg-white border border-[#DCE3ED] rounded-lg text-xs font-bold cursor-pointer"
                      >
                        +1
                      </button>
                    </div>
                  </div>
                ))}
                {facilities.length === 0 && (
                  <div className="md:col-span-2 text-xs text-slate-400 py-4 text-center">
                    No station-level CRPF, Rescue, or Medical facilities recorded yet. Click &ldquo;Add Local Facility&rdquo; above.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: HISTORY & AUDIT LOG */}
        {activeTab === 'history' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-[#DCE3ED] rounded-2xl p-4 shadow-xs space-y-3">
              <h2 className="text-sm font-black uppercase">Resolved / Closed Station Cases ({resolvedHistory.length})</h2>
              <div className="space-y-2 max-h-[480px] overflow-y-auto">
                {resolvedHistory.map(inc => (
                  <div key={inc.id} className="p-3 rounded-xl border border-[#DCE3ED] bg-[#F9FBFF] text-xs space-y-1">
                    <div className="flex justify-between font-bold">
                      <span>{inc.title}</span>
                      <span className="text-emerald-700 uppercase">{inc.status}</span>
                    </div>
                    <div className="text-[11px] text-[#53627A]">{inc.description}</div>
                  </div>
                ))}
                {resolvedHistory.length === 0 && (
                  <div className="text-xs text-slate-400 py-8 text-center">No closed station incidents yet.</div>
                )}
              </div>
            </div>

            <div className="bg-white border border-[#DCE3ED] rounded-2xl p-4 shadow-xs space-y-3">
              <h2 className="text-sm font-black uppercase">Audit Trail ({auditLogs.length})</h2>
              <div className="space-y-2 max-h-[480px] overflow-y-auto">
                {auditLogs.map(log => (
                  <div key={log.id} className="p-2.5 rounded-xl border border-[#DCE3ED] text-[11px] flex justify-between gap-2">
                    <span className="font-semibold text-[#0B2348]">{log.action}</span>
                    <span className="font-mono text-slate-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
