'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  FileText,
  GraduationCap,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Settings as SettingsIcon,
  Shield,
  ShieldAlert,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import type { UserRole } from '../../../types';
import { useAuth } from '../../../context/AuthContext';
import { hasPermission } from '../../../auth/permissions';
import { useCityPortal } from '../../../components/city/CityPortalContext';
import {
  CityAuditLogItem,
  CityManagedUser,
  CityPortalApiError,
  CityPortalService,
  CitySettingsBundleResponse,
  CityUsersDirectoryResponse
} from '../../../services/city/CityPortalService';
import { formatTimestamp } from '../../../components/city/cityStatusFormatters';

type SettingsTab = 'profile_ops' | 'stations' | 'users' | 'audit';

export default function CitySettingsPage() {
  const { token, logout } = useAuth();
  const { authoritativeUser, city, subscribedCityRoom, socketState, subscribeCityEvent } = useCityPortal();

  const canViewAudit = hasPermission(authoritativeUser?.role, 'audit:view');

  const [tab, setTab] = useState<SettingsTab>('profile_ops');
  const [bundle, setBundle] = useState<CitySettingsBundleResponse | null>(null);
  const [usersDir, setUsersDir] = useState<CityUsersDirectoryResponse | null>(null);
  const [auditLogs, setAuditLogs] = useState<CityAuditLogItem[]>([]);
  const [auditDenied, setAuditDenied] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Operational settings form
  const [contactPhone, setContactPhone] = useState<string>('');
  const [contactEmail, setContactEmail] = useState<string>('');
  const [controlRoomLabel, setControlRoomLabel] = useState<string>('');
  const [notifyCriticalSos, setNotifyCriticalSos] = useState<boolean>(true);
  const [notifyEscalationUpdates, setNotifyEscalationUpdates] = useState<boolean>(true);
  const [ackThresh, setAckThresh] = useState<string>('');
  const [verifyThresh, setVerifyThresh] = useState<string>('');
  const [asnAckThresh, setAsnAckThresh] = useState<string>('');
  const [defaultWindowDays, setDefaultWindowDays] = useState<number>(30);
  const [savingSettings, setSavingSettings] = useState<boolean>(false);

  // Create user modal
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [newBadge, setNewBadge] = useState<string>('');
  const [newName, setNewName] = useState<string>('');
  const [newPin, setNewPin] = useState<string>('');
  const [newRole, setNewRole] = useState<UserRole>('officer');
  const [newStationId, setNewStationId] = useState<string>('');
  const [creatingUser, setCreatingUser] = useState<boolean>(false);
  const [userFormError, setUserFormError] = useState<string | null>(null);

  // Edit / deactivate confirmation user modal
  const [editingUser, setEditingUser] = useState<CityManagedUser | null>(null);
  const [editName, setEditName] = useState<string>('');
  const [editRole, setEditRole] = useState<UserRole>('officer');
  const [editStationId, setEditStationId] = useState<string>('');
  const [editActive, setEditActive] = useState<boolean>(true);
  const [savingEdit, setSavingEdit] = useState<boolean>(false);

  // Audit filter
  const [auditSearch, setAuditSearch] = useState<string>('');

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hydrateSettingsForm = useCallback((b: CitySettingsBundleResponse) => {
    setContactPhone(b.settings.contactPhone || '');
    setContactEmail(b.settings.contactEmail || '');
    setControlRoomLabel(b.settings.controlRoomLabel || '');
    setNotifyCriticalSos(Boolean(b.settings.notifyCriticalSos));
    setNotifyEscalationUpdates(Boolean(b.settings.notifyEscalationUpdates));
    setAckThresh(b.settings.ackDelayThresholdMin !== null ? String(b.settings.ackDelayThresholdMin) : '');
    setVerifyThresh(
      b.settings.verificationDelayThresholdMin !== null ? String(b.settings.verificationDelayThresholdMin) : ''
    );
    setAsnAckThresh(
      b.settings.assignmentAckThresholdMin !== null ? String(b.settings.assignmentAckThresholdMin) : ''
    );
    setDefaultWindowDays(b.settings.defaultHistoryWindowDays || 30);
  }, []);

  const loadAll = useCallback(
    async (opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!token) return;
      try {
        const [setRes, usrRes] = await Promise.all([
          CityPortalService.fetchCitySettings(token, opts?.signal),
          CityPortalService.fetchCityUsers(token, opts?.signal)
        ]);
        if (opts?.signal?.aborted) return;
        setBundle(setRes);
        hydrateSettingsForm(setRes);
        setUsersDir(usrRes);

        if (canViewAudit) {
          try {
            const audRes = await CityPortalService.fetchCityAuditLogs(
              token,
              { search: auditSearch },
              opts?.signal
            );
            if (!opts?.signal?.aborted) {
              setAuditLogs(audRes.items || []);
              setAuditDenied(false);
            }
          } catch (audErr) {
            if (audErr instanceof CityPortalApiError && audErr.status === 403) {
              setAuditDenied(true);
            }
          }
        } else {
          setAuditDenied(true);
        }
        setLoadError(null);
      } catch (err) {
        if (opts?.signal?.aborted) return;
        if (err instanceof CityPortalApiError && err.isAuthError) {
          logout();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Failed to load City administration settings.');
      } finally {
        if (!opts?.signal?.aborted) setLoading(false);
      }
    },
    [token, logout, hydrateSettingsForm, canViewAudit, auditSearch]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadAll({ signal: ctrl.signal });
    return () => ctrl.abort();
  }, [loadAll]);

  useEffect(() => {
    const schedule = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => loadAll({ silent: true }), 300);
    };
    const unsubs = [
      subscribeCityEvent('city:settings_updated', schedule),
      subscribeCityEvent('city:users_updated', schedule)
    ];
    return () => {
      unsubs.forEach(fn => fn());
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [subscribeCityEvent, loadAll]);

  const parseNullableThreshold = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !bundle?.canEditSettings) return;
    setSavingSettings(true);
    setActionMsg(null);
    setLoadError(null);
    try {
      const res = await CityPortalService.updateCitySettings(token, {
        contactPhone: contactPhone.trim() || null,
        contactEmail: contactEmail.trim() || null,
        controlRoomLabel: controlRoomLabel.trim() || null,
        notifyCriticalSos,
        notifyEscalationUpdates,
        ackDelayThresholdMin: parseNullableThreshold(ackThresh),
        verificationDelayThresholdMin: parseNullableThreshold(verifyThresh),
        assignmentAckThresholdMin: parseNullableThreshold(asnAckThresh),
        defaultHistoryWindowDays: defaultWindowDays
      });
      setBundle(prev => (prev ? { ...prev, settings: res.settings } : prev));
      setActionMsg('City operational settings saved and audited.');
    } catch (err) {
      setLoadError(err instanceof CityPortalApiError ? err.message : 'Failed to save city settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setCreatingUser(true);
    setUserFormError(null);
    try {
      await CityPortalService.createCityUser(token, {
        badgeNumber: newBadge.trim(),
        name: newName.trim(),
        pin: newPin.trim(),
        role: newRole,
        policeStationId: newStationId || null
      });
      setCreateOpen(false);
      setNewBadge('');
      setNewName('');
      setNewPin('');
      setActionMsg(`Provisioned user ${newName.trim()} (${newRole}) within jurisdiction.`);
      await loadAll({ silent: true });
    } catch (err) {
      setUserFormError(err instanceof CityPortalApiError ? err.message : 'Failed to create city user.');
    } finally {
      setCreatingUser(false);
    }
  };

  const openEditUser = (u: CityManagedUser) => {
    setEditingUser(u);
    setEditName(u.name);
    setEditRole(u.role);
    setEditStationId(u.policeStationId || '');
    setEditActive(u.accountActive);
    setUserFormError(null);
  };

  const handleSaveUserEdit = async () => {
    if (!token || !editingUser) return;
    setSavingEdit(true);
    setUserFormError(null);
    try {
      await CityPortalService.updateCityUser(token, editingUser.id, {
        name: editName.trim(),
        role: editRole,
        policeStationId: editStationId || null,
        accountActive: editActive
      });
      setEditingUser(null);
      setActionMsg(`Updated user ${editName.trim()} and recorded audit entry.`);
      await loadAll({ silent: true });
    } catch (err) {
      setUserFormError(err instanceof CityPortalApiError ? err.message : 'Failed to update city user.');
    } finally {
      setSavingEdit(false);
    }
  };

  const activeCity = bundle?.city || city;
  const stations = bundle?.stations || [];
  const isCampus = activeCity?.jurisdictionType === 'campus';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <SettingsIcon className="w-4 h-4 text-sky-700" />
            <h1 className="text-base font-bold text-slate-900">City Administration &amp; Configuration</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeCity?.name || 'Jurisdiction'} — Scoped settings, station directory, role-bounded personnel provisioning &amp; immutable audit logs
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadAll()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Admin View
        </button>
      </div>

      {actionMsg && (
        <div className="px-4 py-2.5 rounded border border-emerald-300 bg-emerald-50 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {loadError && (
        <div className="px-4 py-3 rounded border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg p-2.5 flex flex-wrap gap-1.5">
        {(
          [
            { id: 'profile_ops', label: 'Jurisdiction, Ops & Escalation Policy', icon: Shield },
            { id: 'stations', label: `Police Stations (${stations.length})`, icon: Building2 },
            { id: 'users', label: `City Users & Roles (${usersDir?.users.length ?? 0})`, icon: Users },
            { id: 'audit', label: 'Administrative Audit Log', icon: FileText }
          ] as const
        ).map(t => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-semibold ${
                active
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
          Loading jurisdiction configuration...
        </div>
      ) : tab === 'profile_ops' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Section A & E: Immutable Jurisdiction Profile & Inherited Escalation Rules */}
          <div className="lg:col-span-5 space-y-5">
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  A. Authoritative Jurisdiction Profile (Read-Only)
                </h2>
                {isCampus ? (
                  <GraduationCap className="w-4 h-4 text-indigo-600" />
                ) : (
                  <Building2 className="w-4 h-4 text-sky-700" />
                )}
              </div>
              <dl className="text-xs space-y-2">
                <div className="flex justify-between gap-2 py-1 border-b border-slate-100">
                  <dt className="text-slate-500">Jurisdiction Name</dt>
                  <dd className="font-semibold text-slate-900">{activeCity?.name}</dd>
                </div>
                <div className="flex justify-between gap-2 py-1 border-b border-slate-100">
                  <dt className="text-slate-500">Jurisdiction ID / Code</dt>
                  <dd className="font-mono text-slate-800">
                    {activeCity?.id} ({activeCity?.code})
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-1 border-b border-slate-100">
                  <dt className="text-slate-500">Jurisdiction Type</dt>
                  <dd className="font-mono text-slate-800">{activeCity?.jurisdictionType}</dd>
                </div>
                <div className="flex justify-between gap-2 py-1 border-b border-slate-100">
                  <dt className="text-slate-500">Parent District Authority</dt>
                  <dd className="font-mono text-slate-800">
                    {activeCity?.districtName || activeCity?.districtId} ({activeCity?.districtId})
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-1 border-b border-slate-100">
                  <dt className="text-slate-500">Jurisdiction Status</dt>
                  <dd className="font-mono uppercase text-emerald-800 font-semibold">{activeCity?.status}</dd>
                </div>
                <div className="flex justify-between gap-2 py-1">
                  <dt className="text-slate-500">Socket Room Scope</dt>
                  <dd className="font-mono text-slate-800">
                    {subscribedCityRoom || 'none'} ({socketState})
                  </dd>
                </div>
              </dl>
              <p className="text-[11px] text-slate-500">
                Parent District, Jurisdiction ID, and City vs Campus classification are locked to State/District hierarchy administration and cannot be modified here.
              </p>
            </section>

            {/* Section E: Inherited Escalation Policies */}
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                E. Escalation Hierarchy &amp; Inherited Rules
              </h2>
              <div className="space-y-2.5 text-xs">
                {(bundle?.inheritedEscalationPolicies || []).map(pol => (
                  <div key={pol.id} className="p-3 rounded border border-slate-200 bg-slate-50 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{pol.name}</span>
                      <span className="px-2 py-0.5 rounded border border-slate-300 bg-white text-[10px] font-semibold text-slate-600">
                        Inherited • Read-Only
                      </span>
                    </div>
                    <div className="text-slate-700">{pol.value}</div>
                    <div className="text-[10px] text-slate-500">{pol.source}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Section D: Supported City Operational Configuration */}
          <form
            onSubmit={handleSaveSettings}
            className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  D. City Operational Settings &amp; Attention Thresholds
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Persisted per City ID and audited via AuditService
                </p>
              </div>
              {!bundle?.canEditSettings && (
                <span className="px-2.5 py-1 rounded border border-slate-300 bg-slate-100 text-[11px] font-semibold text-slate-700">
                  View Only (City Commander Required)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                  Control Room Desk Label
                </label>
                <input
                  type="text"
                  disabled={!bundle?.canEditSettings}
                  value={controlRoomLabel}
                  onChange={e => setControlRoomLabel(e.target.value)}
                  placeholder="e.g., Kakinada City Operations Room"
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                  Default History Window (Days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  disabled={!bundle?.canEditSettings}
                  value={defaultWindowDays}
                  onChange={e => setDefaultWindowDays(Number(e.target.value) || 30)}
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                  Operations Contact Phone
                </label>
                <input
                  type="text"
                  disabled={!bundle?.canEditSettings}
                  value={contactPhone}
                  onChange={e => setContactPhone(e.target.value)}
                  placeholder="e.g., +91-884-2300100"
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                  Operations Contact Email
                </label>
                <input
                  type="email"
                  disabled={!bundle?.canEditSettings}
                  value={contactEmail}
                  onChange={e => setContactEmail(e.target.value)}
                  placeholder="e.g., citycmd-kkd@appolice.gov.in"
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="text-[11px] font-bold uppercase text-slate-600">
                City Notification Preferences
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!bundle?.canEditSettings}
                  checked={notifyCriticalSos}
                  onChange={e => setNotifyCriticalSos(e.target.checked)}
                />
                <span>Prioritize live audio/visual notifications for Critical SOS alerts</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!bundle?.canEditSettings}
                  checked={notifyEscalationUpdates}
                  onChange={e => setNotifyEscalationUpdates(e.target.checked)}
                />
                <span>Notify when Parent District acknowledges or updates a City escalation</span>
              </label>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div>
                <div className="text-[11px] font-bold uppercase text-slate-600">
                  Optional City Escalation Attention Thresholds (Minutes)
                </div>
                <p className="text-[11px] text-slate-500">
                  Leave blank to disable automated delay flags cleanly (the system never invents unconfigured delay limits).
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    SOS Ack Delay (min)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    disabled={!bundle?.canEditSettings}
                    value={ackThresh}
                    onChange={e => setAckThresh(e.target.value)}
                    placeholder="Not set"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Verification Delay (min)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    disabled={!bundle?.canEditSettings}
                    value={verifyThresh}
                    onChange={e => setVerifyThresh(e.target.value)}
                    placeholder="Not set"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Unit Ack Delay (min)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    disabled={!bundle?.canEditSettings}
                    value={asnAckThresh}
                    onChange={e => setAsnAckThresh(e.target.value)}
                    placeholder="Not set"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white disabled:bg-slate-50"
                  />
                </div>
              </div>
            </div>

            {bundle?.settings.updatedAt && (
              <div className="text-[11px] text-slate-500">
                Last updated {formatTimestamp(bundle.settings.updatedAt)} by {bundle.settings.updatedByName || bundle.settings.updatedBy}
              </div>
            )}

            {bundle?.canEditSettings && (
              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-sky-700 text-white font-semibold hover:bg-sky-800 disabled:bg-slate-400"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingSettings ? 'Saving Settings...' : 'Save Operational Settings'}
                </button>
              </div>
            )}
          </form>
        </div>
      ) : tab === 'stations' ? (
        /* Section B: Police Station Directory */
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                B. Linked Police Stations ({stations.length} mapped to {activeCity?.name})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                City administration views station mappings read-only. {bundle?.unmappedDistrictStationsCount || 0} district station(s) remain unmapped awaiting District/State classification.
              </p>
            </div>
          </div>

          {stations.length === 0 ? (
            <p className="text-xs text-slate-500">No police stations bound to this jurisdiction yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <tr>
                    <th className="py-2.5 px-3 font-bold">Station Name</th>
                    <th className="py-2.5 px-3 font-bold">Station ID / Code</th>
                    <th className="py-2.5 px-3 font-bold">District / Jurisdiction</th>
                    <th className="py-2.5 px-3 font-bold">Classification Source</th>
                    <th className="py-2.5 px-3 font-bold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stations.map(st => {
                    const isCampusDemo =
                      st.id === 'ps_kkd_aditya_hackathon' || st.source === 'district_created';
                    return (
                      <tr key={st.id}>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{st.name}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">
                          {st.id} ({st.code})
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {st.districtId} / {st.cityId}
                        </td>
                        <td className="py-2.5 px-3">
                          {isCampusDemo ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-semibold">
                              <ShieldAlert className="w-3 h-3" />
                              Campus Demo / Hackathon Workspace (Non-Statutory)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-700">
                              Official Seed ({st.source})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded border font-mono text-[11px] uppercase ${
                              st.status === 'active'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
                                : 'bg-slate-100 border-slate-200 text-slate-600'
                            }`}
                          >
                            {st.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : tab === 'users' ? (
        /* Section C: City Users & Roles */
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">C. City Users &amp; Role Directory</h2>
              <p className="text-[11px] text-slate-500">
                {usersDir?.canManageUsers
                  ? `Authorized to provision/manage: ${usersDir.manageableRoles.join(', ')}. Higher roles (state_admin, dispatcher, peer city_commander) are restricted.`
                  : 'Read-only personnel directory (user management requires City Commander authorization).'}
              </p>
            </div>
            {usersDir?.canManageUsers && (
              <button
                type="button"
                onClick={() => {
                  setNewRole(usersDir.manageableRoles[0] || 'officer');
                  setNewStationId(stations[0]?.id || '');
                  setUserFormError(null);
                  setCreateOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-700 text-xs font-semibold text-white hover:bg-sky-800"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Provision City User
              </button>
            )}
          </div>

          {!usersDir || usersDir.users.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No personnel registered within this jurisdiction yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">User / Badge</th>
                    <th className="px-4 py-2.5 font-bold">Role</th>
                    <th className="px-4 py-2.5 font-bold">Station / Team</th>
                    <th className="px-4 py-2.5 font-bold">Account Status</th>
                    <th className="px-4 py-2.5 font-bold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usersDir.users.map(u => {
                    const canModifyTarget =
                      usersDir.canManageUsers &&
                      u.id !== authoritativeUser?.id &&
                      usersDir.manageableRoles.includes(u.role);
                    return (
                      <tr key={u.id}>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{u.name}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {u.badgeNumber} • {u.id}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-800">{u.role}</td>
                        <td className="px-4 py-3 text-slate-600">
                          <div>{u.policeStationName || 'City HQ Scope'}</div>
                          {u.teamName && <div className="text-[11px] text-slate-400">{u.teamName}</div>}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${
                              u.accountActive
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                : 'bg-red-50 border-red-300 text-red-800'
                            }`}
                          >
                            {u.accountActive ? 'Active' : 'Deactivated'}
                          </span>
                          <span className="ml-2 text-[11px] text-slate-500">({u.status})</span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canModifyTarget ? (
                            <button
                              type="button"
                              onClick={() => openEditUser(u)}
                              className="px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Edit / Status
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {u.id === authoritativeUser?.id ? 'Current Session' : 'Protected Scope'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        /* Part H: Immutable City Administrative Audit View */
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                City Administrative &amp; Operational Audit Trail
              </h2>
              <p className="text-[11px] text-slate-500">
                Immutable append-only records scoped strictly to {activeCity?.name}. No edit or delete actions permitted.
              </p>
            </div>
            {!auditDenied && (
              <input
                type="text"
                value={auditSearch}
                onChange={e => setAuditSearch(e.target.value)}
                placeholder="Search audit actions or actor..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
              />
            )}
          </div>

          {auditDenied ? (
            <div className="p-8 text-center text-xs text-slate-600 space-y-1">
              <Lock className="w-6 h-6 text-slate-400 mx-auto" />
              <div className="font-semibold text-slate-800">Audit Log Access Restricted</div>
              <p>
                Viewing city audit history requires <span className="font-mono">audit:view</span> authorization (City Commander or higher).
              </p>
            </div>
          ) : auditLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No city-scoped audit entries match this filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">Timestamp</th>
                    <th className="px-4 py-2.5 font-bold">Actor</th>
                    <th className="px-4 py-2.5 font-bold">Category</th>
                    <th className="px-4 py-2.5 font-bold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map(log => (
                    <tr key={log.id}>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {formatTimestamp(log.timestamp)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">
                          {log.actorName || log.userId || 'SYSTEM'}
                        </div>
                        {log.actorRole && (
                          <div className="text-[10px] font-mono text-slate-500">{log.actorRole}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                        {log.category || 'operational'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-800">{log.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Modal: Provision City User */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateUser} className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-sky-700" />
                Provision City Personnel
              </h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            {userFormError && (
              <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-800">{userFormError}</div>
            )}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                required
                type="text"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Badge / Login ID</label>
                <input
                  required
                  type="text"
                  value={newBadge}
                  onChange={e => setNewBadge(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Initial PIN (4+ chars)</label>
                <input
                  required
                  minLength={4}
                  type="password"
                  value={newPin}
                  onChange={e => setNewPin(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Assigned Role</label>
              <select
                value={newRole}
                onChange={e => setNewRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {(usersDir?.manageableRoles || []).map(r => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Police Station {newRole === 'station_commander' ? '(Required)' : '(Optional)'}
              </label>
              <select
                value={newStationId}
                onChange={e => setNewStationId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="">City HQ Level (Unassigned to station)</option>
                {stations.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.status})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingUser}
                className="px-3.5 py-1.5 rounded bg-sky-700 text-white font-semibold hover:bg-sky-800"
              >
                {creatingUser ? 'Creating...' : 'Create Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit / Activate-Deactivate City User */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Manage Account: {editingUser.badgeNumber}
              </h3>
              <button type="button" onClick={() => setEditingUser(null)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            {userFormError && (
              <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-800">{userFormError}</div>
            )}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={editName}
                onChange={e => setEditName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Role</label>
              <select
                value={editRole}
                onChange={e => setEditRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {(usersDir?.manageableRoles || []).map(r => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Police Station</label>
              <select
                value={editStationId}
                onChange={e => setEditStationId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="">City HQ Level</option>
                {stations.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 p-2.5 rounded border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={editActive}
                onChange={e => setEditActive(e.target.checked)}
              />
              <span className="font-semibold text-slate-800">
                Account Active (Uncheck to deactivate login access immediately)
              </span>
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={handleSaveUserEdit}
                className="px-3.5 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800"
              >
                {savingEdit ? 'Saving...' : 'Confirm Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
