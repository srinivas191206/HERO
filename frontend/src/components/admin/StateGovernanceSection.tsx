'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  FileText,
  Lock,
  Plus,
  Shield,
  Users,
  X
} from 'lucide-react';
import type { City, DistrictSummary, User, UserRole } from '../../types';
import { ROLE_PERMISSIONS } from '../../auth/permissions';
import { ProvisioningWorkspace } from './ProvisioningWorkspace';
import {
  StateAuditLogsResponse,
  StatePortalService,
  StateUsersResponse
} from '../../services/state/StatePortalService';
import { formatTimestamp } from '../city/cityStatusFormatters';

interface StateGovernanceSectionProps {
  token: string | null;
  currentUserId?: string;
  authMode: 'local' | 'cloud';
  backendUrl: string;
  districts: DistrictSummary[];
  cities: City[];
  officers: User[];
  mappedStations: number;
  unmappedStations: number;
  onRefreshState: () => Promise<void> | void;
  onInspectDistrict: (districtId: string) => void;
  onExportBundle: (district: DistrictSummary) => Promise<void> | void;
  onReturnToDashboard: () => void;
  forcedSection?: 'district_provisioning' | 'personnel_deployment' | 'user_access_governance' | 'statewide_audit';
}

type GovernanceTab = 'provisioning' | 'users' | 'hierarchy' | 'audit';

export function StateGovernanceSection({
  token,
  currentUserId,
  authMode,
  backendUrl,
  districts,
  cities,
  officers,
  mappedStations,
  unmappedStations,
  onRefreshState,
  onInspectDistrict,
  onExportBundle,
  onReturnToDashboard,
  forcedSection
}: StateGovernanceSectionProps) {
  const [subTab, setSubTab] = useState<GovernanceTab>('provisioning');

  const [usersData, setUsersData] = useState<StateUsersResponse | null>(null);
  const [userDistFilter, setUserDistFilter] = useState<string>('all');
  const [editingUser, setEditingUser] = useState<StateUsersResponse['users'][number] | null>(null);
  const [editName, setEditName] = useState<string>('');
  const [editRole, setEditRole] = useState<UserRole>('officer');
  const [editActive, setEditActive] = useState<boolean>(true);
  const [savingUser, setSavingUser] = useState<boolean>(false);

  const [auditData, setAuditData] = useState<StateAuditLogsResponse | null>(null);
  const [auditDistFilter, setAuditDistFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState<string>('');

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    if (!token) return;
    try {
      const res = await StatePortalService.fetchStateUsers(token, { districtId: userDistFilter });
      setUsersData(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load state users directory.');
    }
  }, [token, userDistFilter]);

  const loadAudits = useCallback(async () => {
    if (!token) return;
    try {
      const res = await StatePortalService.fetchStateAuditLogs(token, {
        districtId: auditDistFilter,
        search: auditSearch,
        limit: 120
      });
      setAuditData(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load statewide audit logs.');
    }
  }, [token, auditDistFilter, auditSearch]);

  useEffect(() => {
    if (forcedSection === 'user_access_governance' || (!forcedSection && subTab === 'users')) {
      void loadUsers();
    }
  }, [forcedSection, subTab, loadUsers]);

  useEffect(() => {
    if (forcedSection === 'statewide_audit' || (!forcedSection && subTab === 'audit')) {
      void loadAudits();
    }
  }, [forcedSection, subTab, loadAudits]);

  const handleSaveUserEdit = async () => {
    if (!token || !editingUser) return;
    setSavingUser(true);
    setErrorMsg(null);
    try {
      await StatePortalService.updateStateUser(token, editingUser.id, {
        name: editName.trim(),
        role: editRole,
        accountActive: editActive
      });
      setEditingUser(null);
      setFeedback(`Updated user ${editName.trim()} and logged audit action.`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update user.');
    } finally {
      setSavingUser(false);
    }
  };

  const showProvisioning = forcedSection === 'district_provisioning' || forcedSection === 'personnel_deployment' || (!forcedSection && subTab === 'provisioning');
  const showUsers = forcedSection === 'user_access_governance' || (!forcedSection && subTab === 'users');
  const showHierarchy = forcedSection === 'user_access_governance' || (!forcedSection && subTab === 'hierarchy');
  const showAudit = forcedSection === 'statewide_audit' || (!forcedSection && subTab === 'audit');

  return (
    <div className="space-y-4">
      {!forcedSection && (
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap gap-2 shadow-xs">
        {(
          [
            { id: 'provisioning', label: 'District & Role Provisioning', icon: Plus },
            { id: 'users', label: 'Statewide User Directory', icon: Users },
            { id: 'hierarchy', label: 'Hierarchy & Access Governance', icon: Shield },
            { id: 'audit', label: 'Immutable Statewide Audit Log', icon: FileText }
          ] as const
        ).map(t => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id);
                setFeedback(null);
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                active
                  ? 'bg-[#0B1C3D] border-[#0B1C3D] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>
      )}

      {feedback && (
        <div className="px-4 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {showProvisioning && (
        <ProvisioningWorkspace
          districts={districts}
          officers={officers}
          token={token}
          authMode={authMode}
          backendUrl={backendUrl}
          onRefreshState={onRefreshState}
          onOpenDistrictHub={onInspectDistrict}
          onExportBundle={onExportBundle}
          onReturnToHub={onReturnToDashboard}
          sectionMode={
            forcedSection === 'district_provisioning'
              ? 'district'
              : forcedSection === 'personnel_deployment'
                ? 'personnel'
                : 'both'
          }
        />
      )}
      {showUsers && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <h3 className="font-extrabold uppercase text-slate-800">
                Statewide Users &amp; Account Governance
              </h3>
              <p className="text-[11px] text-slate-500">
                Manage subordinate roles cleanly (cannot self-modify or promote accounts to state_admin).
              </p>
            </div>
            <select
              value={userDistFilter}
              onChange={e => setUserDistFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="all">All Districts</option>
              {districts.map(d => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          {!usersData ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading user directory...</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">User / Badge</th>
                    <th className="py-2.5 px-4">Role</th>
                    <th className="py-2.5 px-4">District / City / Station</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Governance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usersData.users.map(u => {
                    const editable = u.id !== currentUserId && u.role !== 'state_admin';
                    return (
                      <tr key={u.id}>
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-slate-900">{u.name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{u.badgeNumber}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-800">{u.role}</td>
                        <td className="py-2.5 px-4 text-slate-600">
                          <div>{u.districtName || u.districtId}</div>
                          <div className="text-[11px] text-slate-400">
                            {u.cityName || 'District HQ'}
                            {u.policeStationName ? ` • ${u.policeStationName}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                              u.accountActive
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-red-50 border-red-200 text-red-800'
                            }`}
                          >
                            {u.accountActive ? 'Active' : 'Deactivated'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {editable ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUser(u);
                                setEditName(u.name);
                                setEditRole(u.role);
                                setEditActive(u.accountActive);
                              }}
                              className="px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              Edit / Status
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">Protected Account</span>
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
      )}
      {showHierarchy && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 shadow-xs">
            <h3 className="font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-[#0E5AD6]" />
              Authoritative Organisational Hierarchy (Immutable IDs)
            </h3>
            <p className="text-slate-600">
              State -&gt; Districts ({districts.length}) -&gt; Cities/Campuses ({cities.length}) -&gt; Police Stations ({mappedStations} mapped, {unmappedStations} unmapped APSAC records preserved).
            </p>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {districts.map(d => {
                const dCities = cities.filter(c => c.districtId === d.id);
                return (
                  <div key={d.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1">
                    <div className="font-bold text-slate-900">
                      {d.name} <span className="font-mono text-slate-500">[{d.id}]</span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {dCities.length === 0
                        ? 'No city/campus layers assigned yet.'
                        : dCities.map(c => `${c.name} (${c.jurisdictionType})`).join(' • ')}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 shadow-xs">
            <h3 className="font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-slate-600" />
              Role &amp; Access Governance Matrix
            </h3>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {(Object.entries(ROLE_PERMISSIONS) as Array<[UserRole, readonly string[]]>).map(([role, perms]) => (
                <div key={role} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1">
                  <div className="font-mono font-bold text-slate-900">{role}</div>
                  <div className="flex flex-wrap gap-1">
                    {perms.map(p => (
                      <span
                        key={p}
                        className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px] text-slate-700"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
      {showAudit && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <h3 className="font-extrabold uppercase text-slate-800">
                Immutable Statewide Audit Trail
              </h3>
              <p className="text-[11px] text-slate-500">
                Append-only operational and governance actions across all districts.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={auditDistFilter}
                onChange={e => setAuditDistFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="all">All Districts</option>
                {districts.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={auditSearch}
                onChange={e => setAuditSearch(e.target.value)}
                placeholder="Search action or actor..."
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
              />
            </div>
          </div>

          {!auditData ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading statewide audit logs...</div>
          ) : auditData.items.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No audit entries match these filters.</div>
          ) : (
            <div className="overflow-x-auto max-h-[520px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 px-4">Timestamp</th>
                    <th className="py-2 px-4">District</th>
                    <th className="py-2 px-4">Actor</th>
                    <th className="py-2 px-4">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditData.items.map(log => (
                    <tr key={log.id}>
                      <td className="py-2 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {formatTimestamp(log.timestamp)}
                      </td>
                      <td className="py-2 px-4 font-mono text-[11px] text-slate-700">
                        {log.districtName || log.districtId}
                      </td>
                      <td className="py-2 px-4">
                        <div className="font-semibold text-slate-900">{log.actorName || log.userId || 'SYSTEM'}</div>
                        {log.actorRole && <div className="font-mono text-[10px] text-slate-400">{log.actorRole}</div>}
                      </td>
                      <td className="py-2 px-4 text-slate-800">{log.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* User Governance Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900">Manage Account: {editingUser.badgeNumber}</h3>
              <button type="button" onClick={() => setEditingUser(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={editName}
                onChange={e => setEditName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Role (Bounded)</label>
              <select
                value={editRole}
                onChange={e => setEditRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {(usersData?.manageableRoles || []).map(r => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={editActive}
                onChange={e => setEditActive(e.target.checked)}
              />
              <span className="font-semibold text-slate-800">Account Active</span>
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingUser}
                onClick={handleSaveUserEdit}
                className="px-3.5 py-1.5 rounded-lg bg-[#0B1C3D] text-white font-bold"
              >
                {savingUser ? 'Saving...' : 'Save Governance Change'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
