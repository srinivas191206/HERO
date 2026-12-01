'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Users
} from 'lucide-react';
import type { City, UserRole } from '../../types';
import {
  DistrictAuditLogItem,
  DistrictOperationalSettings,
  DistrictPortalService,
  DistrictResourceDirectoryResponse,
  DistrictSettingsResponse
} from '../../services/district/DistrictPortalService';
import type { CityManagedUser } from '../../services/city/CityPortalService';
import {
  CAMPUS_TEST_WORKSPACE_LABEL,
  formatJurisdictionTypeLabel,
  formatTimestamp,
  isCampusTestWorkspace
} from '../city/cityStatusFormatters';

interface DistrictAdminSectionProps {
  token: string | null;
  districtId?: string | null;
  currentUserId: string;
  cities: City[];
  resourcesData: DistrictResourceDirectoryResponse | null;
  refreshKey?: number;
  onChanged?: () => void;
}

export function DistrictAdminSection({
  token,
  districtId,
  currentUserId,
  cities,
  resourcesData,
  refreshKey = 0,
  onChanged
}: DistrictAdminSectionProps) {
  const [subTab, setSubTab] = useState<'profile' | 'users' | 'stations' | 'settings' | 'audits'>('users');
  const [settingsData, setSettingsData] = useState<DistrictSettingsResponse | null>(null);
  const [users, setUsers] = useState<Array<CityManagedUser & { cityName?: string | null }>>([]);
  const [manageableRoles, setManageableRoles] = useState<UserRole[]>([]);
  const [audits, setAudits] = useState<DistrictAuditLogItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create user form
  const [newBadge, setNewBadge] = useState('');
  const [newName, setNewName] = useState('');
  const [newPin, setNewPin] = useState('police123');
  const [newRole, setNewRole] = useState<UserRole>('officer');
  const [newCityId, setNewCityId] = useState<string>('');
  const [newStationId, setNewStationId] = useState<string>('');
  const [creatingUser, setCreatingUser] = useState(false);

  // Settings edit form
  const [settingsPatch, setSettingsPatch] = useState<Partial<DistrictOperationalSettings>>({});
  const [savingSettings, setSavingSettings] = useState(false);

  // Audit filters
  const [auditCat, setAuditCat] = useState('all');
  const [auditSearch, setAuditSearch] = useState('');

  const stations = resourcesData?.stations || [];

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      try {
        const [setRes, usrRes, audRes] = await Promise.all([
          DistrictPortalService.fetchSettings(token, districtId, signal),
          DistrictPortalService.fetchUsers(token, { districtId }, signal),
          DistrictPortalService.fetchAuditLogs(
            token,
            { districtId, category: auditCat, search: auditSearch, limit: 150 },
            signal
          )
        ]);
        if (signal?.aborted) return;
        setSettingsData(setRes);
        setSettingsPatch(setRes.settings);
        setUsers(usrRes.users || []);
        setManageableRoles(usrRes.manageableRoles || []);
        setAudits(audRes.items || []);
        setErrorMsg(null);
      } catch (err: any) {
        if (!signal?.aborted) setErrorMsg(err?.message || 'Failed to load district administration data.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, districtId, auditCat, auditSearch]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll, refreshKey]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !newBadge.trim() || !newName.trim()) return;
    setCreatingUser(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      await DistrictPortalService.createUser(
        token,
        {
          badgeNumber: newBadge.trim(),
          name: newName.trim(),
          pin: newPin.trim() || 'police123',
          role: newRole,
          cityId: newCityId || null,
          policeStationId: newStationId || null
        },
        districtId
      );
      setNewBadge('');
      setNewName('');
      setFeedback(`Provisioned role-bounded user account (${newRole}).`);
      await loadAll();
      onChanged?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create user.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleToggleActive = async (u: CityManagedUser) => {
    if (!token) return;
    setFeedback(null);
    setErrorMsg(null);
    try {
      await DistrictPortalService.updateUser(token, u.id, { accountActive: !u.accountActive }, districtId);
      setFeedback(`${u.name} (${u.badgeNumber}) marked ${u.accountActive ? 'Inactive' : 'Active'}.`);
      await loadAll();
      onChanged?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update user activation status.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingSettings(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      await DistrictPortalService.updateSettings(token, settingsPatch, districtId);
      setFeedback('District operational settings saved.');
      await loadAll();
      onChanged?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update district settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Settings className="w-4 h-4 text-[#1557A6]" />
            District Administration &amp; Governance
          </h2>
          <p className="text-xs text-slate-500">
            Role-bounded personnel management, mapped vs unmapped station directory, District operational settings, and immutable audit logs. State configuration and immutable IDs remain protected.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1 text-xs font-bold">
          {[
            { id: 'users', label: `Users (${users.length})` },
            { id: 'stations', label: `Stations (${stations.length})` },
            { id: 'profile', label: 'District Profile' },
            { id: 'settings', label: 'Operational Settings' },
            { id: 'audits', label: `Audit Logs (${audits.length})` }
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as any)}
              className={`px-3 py-1.5 rounded-lg cursor-pointer transition ${
                subTab === t.id ? 'bg-[#0B2348] text-white' : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">{errorMsg}</div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {feedback}
        </div>
      )}

      {/* Users Management */}
      {subTab === 'users' && (
        <div className="space-y-4 text-xs">
          <form onSubmit={handleCreateUser} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="font-black text-slate-900 flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-[#1557A6]" />
              Provision District / City / Station / Officer User (Role-Bounded)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <input
                type="text"
                required
                placeholder="Badge / Login ID"
                value={newBadge}
                onChange={e => setNewBadge(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
              />
              <input
                type="text"
                required
                placeholder="Full Name"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              />
              <input
                type="text"
                placeholder="PIN (min 4 chars)"
                value={newPin}
                onChange={e => setNewPin(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
              />
              <select
                value={newRole}
                onChange={e => setNewRole(e.target.value as UserRole)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
              >
                {manageableRoles.map(r => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <select
                value={newCityId}
                onChange={e => {
                  setNewCityId(e.target.value);
                  setNewStationId('');
                }}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
              >
                <option value="">Jurisdiction (optional for officer)</option>
                {cities.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.jurisdictionType})
                  </option>
                ))}
              </select>
              <select
                value={newStationId}
                onChange={e => setNewStationId(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
              >
                <option value="">Police Station (optional)</option>
                {stations
                  .filter(s => !newCityId || s.cityId === newCityId)
                  .map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.isMapped ? `(${s.cityName})` : '(Unmapped)'}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-500">
                Server RBAC prevents creating State Admin or unauthorized higher roles.
              </span>
              <button
                type="submit"
                disabled={creatingUser}
                className="px-4 py-2 rounded-xl bg-[#0B2348] hover:bg-[#1557A6] text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {creatingUser ? 'Provisioning...' : 'Provision User'}
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 font-black">
                <tr>
                  <th className="py-2.5 px-3">Badge / User</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Jurisdiction &amp; Station</th>
                  <th className="py-2.5 px-3">Account Status</th>
                  <th className="py-2.5 px-3 text-right">Governance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map(u => {
                  const canManage = u.id !== currentUserId && manageableRoles.includes(u.role);
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">{u.name}</div>
                        <div className="font-mono text-[10px] text-sky-700">{u.badgeNumber}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-700">{u.role}</td>
                      <td className="py-2.5 px-3">
                        <div>{u.cityName || 'District HQ / Unmapped'}</div>
                        <div className="text-[10px] text-slate-500">{u.policeStationName || '—'}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                            u.accountActive
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-red-50 border-red-200 text-red-700'
                          }`}
                        >
                          {u.accountActive ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {canManage ? (
                          <button
                            type="button"
                            onClick={() => handleToggleActive(u)}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              u.accountActive
                                ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                            }`}
                          >
                            {u.accountActive ? 'Deactivate' : 'Activate'}
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                            <Lock className="w-3 h-3" /> Protected
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Station Directory */}
      {subTab === 'stations' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs">
          <div className="font-black text-slate-900">
            Station Directory (Mapped &amp; Unmapped Legacy Preserved)
          </div>
          <div className="overflow-x-auto max-h-[480px]">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 font-black">
                <tr>
                  <th className="py-2 px-3">Station Name</th>
                  <th className="py-2 px-3">Immutable ID / Source</th>
                  <th className="py-2 px-3">Mapped Jurisdiction</th>
                  <th className="py-2 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stations.map(st => (
                  <tr key={st.id}>
                    <td className="py-2 px-3 font-bold text-slate-900">
                      {st.name}
                      {isCampusTestWorkspace(st.id) && (
                        <span className="ml-2 px-2 py-0.5 rounded bg-violet-100 border border-violet-300 text-violet-900 text-[9px] font-black uppercase">
                          {CAMPUS_TEST_WORKSPACE_LABEL}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-slate-500">
                      {st.id} ({st.source})
                    </td>
                    <td className="py-2 px-3">
                      {st.isMapped ? (
                        <span className="text-sky-800 font-semibold">{st.cityName}</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                          Unmapped Legacy APSAC Station
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 uppercase font-bold text-[10px]">{st.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Read-Only District Profile */}
      {subTab === 'profile' && settingsData && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4 text-xs">
          <div className="font-black text-slate-900 flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#1557A6]" />
            Authoritative District Profile (Read-Only Hierarchy)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] uppercase font-bold text-slate-400">District Identity</div>
              <div className="font-black text-slate-900 text-sm mt-0.5">{settingsData.district.name}</div>
              <div className="font-mono text-[11px] text-slate-500">
                ID: {settingsData.district.id} • Code: {settingsData.district.code}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] uppercase font-bold text-slate-400">State Authority</div>
              <div className="font-black text-slate-900 text-sm mt-0.5">{settingsData.district.stateName}</div>
              <div className="text-[11px] text-slate-500">Hierarchy changes restricted to State Admin.</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] uppercase font-bold text-slate-400">Station Coverage</div>
              <div className="font-black text-slate-900 text-sm mt-0.5">
                {settingsData.stationSummary.total} Stations
              </div>
              <div className="text-[11px] text-slate-500">
                {settingsData.stationSummary.mapped} mapped • {settingsData.stationSummary.unmapped} unmapped legacy
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="font-bold text-slate-800">Assigned Jurisdictions ({settingsData.cities.length})</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {settingsData.cities.map(c => (
                <div key={c.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900">{c.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {formatJurisdictionTypeLabel(c.jurisdictionType)} • ID: <span className="font-mono">{c.id}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Operational Settings */}
      {subTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4 text-xs">
          <div className="font-black text-slate-900">District Operational Configuration</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Control Room Label</label>
              <input
                type="text"
                value={settingsPatch.controlRoomLabel || ''}
                onChange={e => setSettingsPatch(p => ({ ...p, controlRoomLabel: e.target.value }))}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Contact Phone</label>
              <input
                type="text"
                value={settingsPatch.contactPhone || ''}
                onChange={e => setSettingsPatch(p => ({ ...p, contactPhone: e.target.value }))}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Contact Email</label>
              <input
                type="email"
                value={settingsPatch.contactEmail || ''}
                onChange={e => setSettingsPatch(p => ({ ...p, contactEmail: e.target.value }))}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
                Escalation Ack Alert Threshold (min)
              </label>
              <input
                type="number"
                min={1}
                max={1440}
                value={settingsPatch.escalationAckThresholdMin ?? ''}
                onChange={e =>
                  setSettingsPatch(p => ({
                    ...p,
                    escalationAckThresholdMin: e.target.value ? Number(e.target.value) : null
                  }))
                }
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
                Default History Window (Days)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={settingsPatch.defaultHistoryWindowDays ?? 30}
                onChange={e =>
                  setSettingsPatch(p => ({ ...p, defaultHistoryWindowDays: Number(e.target.value) || 30 }))
                }
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
              Inter-Jurisdiction Coordination Guidance
            </label>
            <textarea
              rows={2}
              value={settingsPatch.coordinationGuidance || ''}
              onChange={e => setSettingsPatch(p => ({ ...p, coordinationGuidance: e.target.value }))}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              placeholder="Standing orders for City escalations and mutual-aid coordination..."
            />
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={Boolean(settingsPatch.notifyCriticalSos)}
                onChange={e => setSettingsPatch(p => ({ ...p, notifyCriticalSos: e.target.checked }))}
              />
              Notify Critical SOS Incidents
            </label>
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={Boolean(settingsPatch.notifyCityEscalations)}
                onChange={e => setSettingsPatch(p => ({ ...p, notifyCityEscalations: e.target.checked }))}
              />
              Notify City Escalation Submissions
            </label>
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={Boolean(settingsPatch.notifyStateUpdates)}
                onChange={e => setSettingsPatch(p => ({ ...p, notifyStateUpdates: e.target.checked }))}
              />
              Notify State Command HQ Responses
            </label>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="px-4 py-2 rounded-xl bg-[#0B2348] hover:bg-[#1557A6] text-white font-bold cursor-pointer disabled:opacity-50"
          >
            {savingSettings ? 'Saving...' : 'Save District Settings'}
          </button>
        </form>
      )}

      {/* Immutable Audit Logs */}
      {subTab === 'audits' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-black text-slate-900 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-[#1557A6]" />
              Immutable District Audit Log ({audits.length})
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={auditCat}
                onChange={e => setAuditCat(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
              >
                <option value="all">All Categories</option>
                <option value="escalation">Escalations</option>
                <option value="coordination">Coordination</option>
                <option value="user_admin">User Admin</option>
                <option value="settings">Settings</option>
                <option value="export">Exports</option>
              </select>
              <input
                type="text"
                placeholder="Search action or actor..."
                value={auditSearch}
                onChange={e => setAuditSearch(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl"
              />
              <button
                type="button"
                onClick={() => loadAll()}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-bold flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[480px]">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 font-black">
                <tr>
                  <th className="py-2 px-3">Timestamp</th>
                  <th className="py-2 px-3">Actor</th>
                  <th className="py-2 px-3">Category / Scope</th>
                  <th className="py-2 px-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {audits.map(a => (
                  <tr key={a.id}>
                    <td className="py-2 px-3 font-mono text-[10.5px] text-slate-500 whitespace-nowrap">
                      {formatTimestamp(a.timestamp)}
                    </td>
                    <td className="py-2 px-3 font-bold text-slate-800">{a.actorName || a.userId || 'System'}</td>
                    <td className="py-2 px-3">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                        {a.category || 'general'}
                      </span>
                      {a.cityName && <span className="ml-1.5 text-[10px] text-slate-500">{a.cityName}</span>}
                    </td>
                    <td className="py-2 px-3 text-slate-700">{a.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
