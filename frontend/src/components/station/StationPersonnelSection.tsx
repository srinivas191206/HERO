import React, { useState } from 'react';
import { Battery, Building, Radio, UserCheck, UserPlus, Users } from 'lucide-react';
import {
  availabilityBadgeClass,
  formatTimeAgo,
  StationFacilityRow,
  StationOfficerRow,
  StationTeamRow
} from './stationTypes';

interface Props {
  officers: StationOfficerRow[];
  teams: StationTeamRow[];
  facilities: StationFacilityRow[];
  onCreateOfficer: (payload: {
    badgeNumber: string;
    name: string;
    pin: string;
    teamId?: string | null;
  }) => Promise<void>;
  onToggleOfficerActive: (userId: string, active: boolean) => Promise<void>;
}

export const StationPersonnelSection: React.FC<Props> = ({
  officers,
  teams,
  facilities,
  onCreateOfficer,
  onToggleOfficerActive
}) => {
  const [availabilityFilter, setAvailabilityFilter] = useState<string>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [badgeNumber, setBadgeNumber] = useState('');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [teamId, setTeamId] = useState(teams[0]?.id || '');
  const [submitting, setSubmitting] = useState(false);

  const filteredOfficers = officers.filter(
    o => availabilityFilter === 'all' || o.availability === availabilityFilter
  );

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!badgeNumber.trim() || !name.trim() || !pin.trim()) return;
    setSubmitting(true);
    try {
      await onCreateOfficer({
        badgeNumber: badgeNumber.trim(),
        name: name.trim(),
        pin: pin.trim(),
        teamId: teamId || null
      });
      setBadgeNumber('');
      setName('');
      setPin('');
      setShowAddForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'available', 'busy', 'unavailable', 'unknown'] as const).map(state => (
            <button
              key={state}
              type="button"
              onClick={() => setAvailabilityFilter(state)}
              className={`px-2.5 py-1 rounded-lg text-xs border capitalize ${
                availabilityFilter === state
                  ? 'bg-[#0E5AD6] text-white border-sky-500'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {state}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm(v => !v)}
          className="px-3 py-1.5 rounded-lg bg-[#0E5AD6] hover:bg-[#0B49B0] text-white text-xs font-medium flex items-center gap-1.5"
        >
          <UserPlus className="w-3.5 h-3.5" />
          Provision Station Officer
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-sky-500/30 bg-white shadow-xs p-4 space-y-3"
        >
          <div className="text-xs font-semibold text-sky-200">
            Provision New Field Officer (Strictly Bounded to Own Station)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
            <input
              type="text"
              value={badgeNumber}
              onChange={e => setBadgeNumber(e.target.value)}
              placeholder="Badge Number (e.g., sho_p10)"
              required
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900"
            />
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Officer Full Name"
              required
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900"
            />
            <input
              type="password"
              value={pin}
              onChange={e => setPin(e.target.value)}
              placeholder="Initial PIN (min 4 chars)"
              required
              minLength={4}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900"
            />
            <select
              value={teamId}
              onChange={e => setTeamId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900"
            >
              <option value="">Default Station Team</option>
              {teams.map(t => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3 py-1 rounded bg-slate-100 text-xs text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-3 py-1 rounded bg-[#0E5AD6] hover:bg-[#0B49B0] text-xs font-medium text-white disabled:opacity-50"
            >
              {submitting ? 'Creating…' : 'Create Field Officer'}
            </button>
          </div>
        </form>
      )}

      {/* Officers Grid */}
      <div className="space-y-2.5">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-[#0E5AD6]" />
          Station Field Officers ({filteredOfficers.length})
        </h3>

        {filteredOfficers.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-6 text-center text-xs text-slate-500">
            No officers match this availability filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredOfficers.map(off => (
              <div
                key={off.id}
                className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{off.name}</div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {off.badgeNumber} · {off.teamName || 'Unassigned Team'}
                    </div>
                  </div>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded border uppercase font-semibold ${availabilityBadgeClass(
                      off.availability
                    )}`}
                  >
                    {off.availability}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2">
                  <div className="flex items-center gap-1">
                    <Radio className="w-3 h-3 text-[#0E5AD6]" />
                    <span>Heartbeat: {formatTimeAgo(off.lastHeartbeat)}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Battery className="w-3 h-3 text-emerald-600" />
                    <span>Battery: {off.battery != null ? `${off.battery}%` : 'Unknown'}</span>
                  </div>
                  <div className="col-span-2 text-slate-500">
                    Active Assignments: <strong className="text-slate-800">{off.activeAssignmentCount}</strong>
                    {off.currentIncidentId && ` (${off.currentIncidentId} · ${off.currentAssignmentStatus})`}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-slate-200 text-[11px]">
                  <span className={off.accountActive ? 'text-emerald-700' : 'text-red-700'}>
                    {off.accountActive ? 'Account Active' : 'Account Deactivated'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleOfficerActive(off.id, !off.accountActive)}
                    className={`px-2 py-0.5 rounded border ${
                      off.accountActive
                        ? 'bg-rose-600/20 border-rose-500/40 text-rose-200 hover:bg-rose-600/30'
                        : 'bg-emerald-600/20 border-emerald-500/40 text-emerald-200 hover:bg-emerald-600/30'
                    }`}
                  >
                    {off.accountActive ? 'Deactivate' : 'Reactivate'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Station Teams & Units */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-400" />
            Station Teams ({teams.length})
          </h3>
          {teams.length === 0 ? (
            <div className="text-xs text-slate-500">No teams mapped to this station yet.</div>
          ) : (
            <div className="space-y-2">
              {teams.map(t => (
                <div
                  key={t.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{t.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {t.availableCount} available · {t.busyCount} busy · {t.memberCount} total
                    </div>
                  </div>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded border uppercase ${availabilityBadgeClass(
                      t.availability
                    )}`}
                  >
                    {t.availability}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Building className="w-4 h-4 text-teal-400" />
            Station Facilities &amp; Response Units ({facilities.length})
          </h3>
          {facilities.length === 0 ? (
            <div className="text-xs text-slate-500">No dedicated facilities registered for this station.</div>
          ) : (
            <div className="space-y-2">
              {facilities.map(f => (
                <div
                  key={f.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">{f.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {f.category} {f.subType ? `(${f.subType})` : ''} · Personnel: {f.personnelCount ?? 'N/A'}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-300 text-[10px]">
                    {f.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
