import React, { useState } from 'react';
import { Archive, Building2, Lock, Save, ScrollText, Settings, Shield } from 'lucide-react';
import {
  assignmentBadgeClass,
  formatTimeAgo,
  StationAssignmentRow,
  StationAuditLogRow,
  StationIncidentRow,
  StationProfile,
  StationSettings,
  StationUserRow
} from './stationTypes';

interface HistoryProps {
  incidents: StationIncidentRow[];
  assignments: StationAssignmentRow[];
  historyView: 'resolved' | 'closed' | 'merged' | 'all';
  onChangeHistoryView: (v: 'resolved' | 'closed' | 'merged' | 'all') => void;
  onOpenDossier: (incidentId: string) => void;
}

export const StationHistorySection: React.FC<HistoryProps> = ({
  incidents,
  assignments,
  historyView,
  onChangeHistoryView,
  onOpenDossier
}) => {
  const closedAssignments = assignments.filter(a =>
    ['completed', 'cancelled', 'unavailable', 'unable_to_locate'].includes(a.status)
  );

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-700 flex items-center gap-2">
          <Archive className="w-4 h-4 text-[#0E5AD6]" />
          <span>Historical Station Incidents &amp; Completed Assignments (Strictly Station-Scoped)</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['resolved', 'Resolved Incidents'],
              ['closed', 'Closed Incidents'],
              ['merged', 'Merged Duplicates'],
              ['all', 'All Station History']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeHistoryView(id)}
              className={`px-2.5 py-1 rounded-lg text-xs border ${
                historyView === id
                  ? 'bg-[#0E5AD6] text-white border-sky-500'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Historical Incidents ({incidents.length})
          </h3>
          {incidents.length === 0 ? (
            <div className="text-xs text-slate-500 py-4">No historical incidents under this filter.</div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {incidents.map(inc => (
                <div
                  key={inc.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[#0E5AD6]">{inc.referenceNumber || inc.id}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px]">
                        {inc.lifecycleState || inc.status}
                      </span>
                      {inc.mergedIntoIncidentId && (
                        <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px]">
                          Merged Duplicate
                        </span>
                      )}
                    </div>
                    <div className="font-semibold text-slate-900 truncate">{inc.title}</div>
                    <div className="text-[11px] text-slate-500">{formatTimeAgo(inc.updatedAt || inc.timestamp)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenDossier(inc.id)}
                    className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 shrink-0"
                  >
                    Dossier
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Completed / Cancelled Station Assignments ({closedAssignments.length})
          </h3>
          {closedAssignments.length === 0 ? (
            <div className="text-xs text-slate-500 py-4">No completed or cancelled assignments yet.</div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {closedAssignments.map(a => (
                <div
                  key={a.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[#0E5AD6]">{a.incidentReferenceNumber || a.incidentId}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded border ${assignmentBadgeClass(a.status)}`}>
                      Assignment: {a.status}
                    </span>
                  </div>
                  <div className="text-slate-800">
                    {a.assigneeName || a.assigneeId} · Incident state: <strong>{a.incidentLifecycleState || 'open'}</strong>
                  </div>
                  <div className="text-[11px] text-slate-500">Closed {formatTimeAgo(a.completedAt || a.updatedAt)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface AdminProps {
  station: StationProfile;
  settings: StationSettings;
  users: StationUserRow[];
  auditLogs: StationAuditLogRow[];
  onSaveSettings: (patch: Partial<StationSettings>) => Promise<void>;
  onToggleUserActive: (userId: string, active: boolean) => Promise<void>;
}

export const StationAdminSection: React.FC<AdminProps> = ({
  station,
  settings,
  users,
  auditLogs,
  onSaveSettings,
  onToggleUserActive
}) => {
  const [label, setLabel] = useState(settings.controlRoomLabel || '');
  const [phone, setPhone] = useState(settings.contactPhone || '');
  const [email, setEmail] = useState(settings.contactEmail || '');
  const [ackMin, setAckMin] = useState(String(settings.assignmentAckThresholdMin ?? 5));
  const [guidance, setGuidance] = useState(settings.shiftGuidance || '');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings({
        controlRoomLabel: label || null,
        contactPhone: phone || null,
        contactEmail: email || null,
        assignmentAckThresholdMin: Number(ackMin) || 5,
        shiftGuidance: guidance || null
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Read-only Station Profile */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#0E5AD6]" />
              Station Identity &amp; Hierarchy (Read-Only)
            </h3>
            <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-500 flex items-center gap-1">
              <Lock className="w-3 h-3" /> Boundary Locked
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded bg-slate-50 border border-slate-200 p-2.5">
              <span className="text-slate-500 block">Station ID</span>
              <span className="font-mono text-slate-900">{station.id}</span>
            </div>
            <div className="rounded bg-slate-50 border border-slate-200 p-2.5">
              <span className="text-slate-500 block">District</span>
              <span className="text-slate-900">{station.districtName || station.districtId}</span>
            </div>
            <div className="rounded bg-slate-50 border border-slate-200 p-2.5">
              <span className="text-slate-500 block">City / Jurisdiction</span>
              <span className="text-slate-900">{station.cityName || 'Direct District'}</span>
            </div>
            <div className="rounded bg-slate-50 border border-slate-200 p-2.5">
              <span className="text-slate-500 block">Circle / Coordinates</span>
              <span className="text-slate-900">
                {station.circleName || 'N/A'} ({station.lat?.toFixed(3)}, {station.lng?.toFixed(3)})
              </span>
            </div>
          </div>
        </div>

        {/* Station Operational Settings */}
        <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Settings className="w-4 h-4 text-[#0E5AD6]" />
            Station Operational Settings
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <input
              type="text"
              value={label}
              onChange={e => setLabel(e.target.value)}
              placeholder="Duty Desk Label"
              className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 text-slate-900"
            />
            <input
              type="text"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              placeholder="Duty Desk Phone"
              className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 text-slate-900"
            />
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="Station Desk Email"
              className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 text-slate-900"
            />
            <input
              type="number"
              min={1}
              max={180}
              value={ackMin}
              onChange={e => setAckMin(e.target.value)}
              placeholder="Assignment Ack SLA (min)"
              className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 text-slate-900"
            />
            <input
              type="text"
              value={guidance}
              onChange={e => setGuidance(e.target.value)}
              placeholder="Shift Briefing / Operational Guidance"
              className="sm:col-span-2 px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 text-slate-900"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-3 py-1.5 rounded-lg bg-[#0E5AD6] hover:bg-[#0B49B0] text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving…' : 'Save Station Settings'}
            </button>
          </div>
        </form>
      </div>

      {/* Station Personnel Account Governance */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <Shield className="w-4 h-4 text-emerald-600" />
          Station Accounts ({users.length} — strictly inside this station)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2 pr-3">Badge</th>
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2 pr-3">Team</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {users.map(u => (
                <tr key={u.id}>
                  <td className="py-2 pr-3 font-mono text-slate-800">{u.badgeNumber}</td>
                  <td className="py-2 pr-3 text-slate-900">{u.name}</td>
                  <td className="py-2 pr-3 text-slate-700">{u.role}</td>
                  <td className="py-2 pr-3 text-slate-500">{u.teamName || '—'}</td>
                  <td className="py-2 pr-3">
                    <span className={u.accountActive ? 'text-emerald-700' : 'text-red-700'}>
                      {u.accountActive ? 'Active' : 'Deactivated'}
                    </span>
                  </td>
                  <td className="py-2 text-right">
                    {u.role === 'officer' ? (
                      <button
                        type="button"
                        onClick={() => onToggleUserActive(u.id, !u.accountActive)}
                        className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300"
                      >
                        {u.accountActive ? 'Deactivate' : 'Activate'}
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">Protected Role</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Station Shift Log & Immutable Audit Logs */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <ScrollText className="w-4 h-4 text-[#0E5AD6]" />
            Shift Log &amp; Immutable Audit Trail ({auditLogs.length})
          </h3>
          <span className="text-[11px] text-slate-500">All assignments &amp; status changes timestamped</span>
        </div>
        {auditLogs.length === 0 ? (
          <div className="text-xs text-slate-500">No station audit entries recorded yet.</div>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/70 text-xs">
            {auditLogs.map(log => (
              <div key={String(log.id)} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-slate-800">
                  <span className="font-mono text-[#0E5AD6] mr-2">{log.actorBadge || log.actorName || 'system'}</span>
                  {log.action}
                </div>
                <div className="text-[11px] text-slate-500">{formatTimeAgo(log.timestamp)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
