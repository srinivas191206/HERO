import React, { useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Info, PlusCircle, RefreshCw } from 'lucide-react';
import {
  assignmentBadgeClass,
  formatTimeAgo,
  StationAssignmentRow,
  StationFacilityRow,
  StationIncidentRow,
  StationOfficerRow,
  StationTeamRow
} from './stationTypes';

interface Props {
  assignments: StationAssignmentRow[];
  incidents: StationIncidentRow[];
  officers: StationOfficerRow[];
  teams: StationTeamRow[];
  facilities: StationFacilityRow[];
  preselectedIncidentId?: string | null;
  onUpdateStatus: (assignmentId: string, status: string, notes?: string) => Promise<void>;
  onReassign: (
    assignmentId: string,
    assigneeType: 'officer' | 'team' | 'unit',
    assigneeId: string,
    reason?: string
  ) => Promise<void>;
  onCreateAssignment: (
    incidentId: string,
    assigneeType: 'officer' | 'team' | 'unit',
    assigneeId: string,
    notes?: string
  ) => Promise<void>;
}

const NEXT_STATUS_ACTIONS: Record<string, Array<{ status: string; label: string }>> = {
  pending: [{ status: 'acknowledged', label: 'Acknowledge' }],
  assigned: [
    { status: 'acknowledged', label: 'Acknowledge' },
    { status: 'en_route', label: 'En Route' }
  ],
  acknowledged: [
    { status: 'en_route', label: 'Mark En Route' },
    { status: 'on_scene', label: 'On Scene' },
    { status: 'unavailable', label: 'Mark Unavailable' }
  ],
  en_route: [
    { status: 'on_scene', label: 'On Scene' },
    { status: 'unable_to_locate', label: 'Unable to Locate' }
  ],
  on_scene: [
    { status: 'assistance_provided', label: 'Assistance Provided' },
    { status: 'completed', label: 'Complete Assignment' },
    { status: 'unable_to_locate', label: 'Unable to Locate' }
  ],
  assistance_provided: [{ status: 'completed', label: 'Complete Assignment' }],
  unable_to_locate: [
    { status: 'en_route', label: 'Resume En Route' },
    { status: 'completed', label: 'Close Assignment' }
  ]
};

export const StationAssignmentsSection: React.FC<Props> = ({
  assignments,
  incidents,
  officers,
  teams,
  facilities,
  preselectedIncidentId,
  onUpdateStatus,
  onReassign,
  onCreateAssignment
}) => {
  const [viewFilter, setViewFilter] = useState<'all' | 'pending' | 'active' | 'history'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState<string | null>(null);
  const [reassignType, setReassignType] = useState<'officer' | 'team' | 'unit'>('officer');
  const [reassignAssigneeId, setReassignAssigneeId] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  const [showCreateForm, setShowCreateForm] = useState(Boolean(preselectedIncidentId));
  const [newIncidentId, setNewIncidentId] = useState(preselectedIncidentId || incidents[0]?.id || '');
  const [newAssigneeType, setNewAssigneeType] = useState<'officer' | 'team' | 'unit'>('officer');
  const [newAssigneeId, setNewAssigneeId] = useState(officers[0]?.id || '');
  const [newNotes, setNewNotes] = useState('');

  const filtered = assignments.filter(a => {
    if (viewFilter === 'pending') return a.status === 'pending' || a.status === 'assigned';
    if (viewFilter === 'active') {
      return ['pending', 'assigned', 'acknowledged', 'en_route', 'on_scene', 'assistance_provided'].includes(
        a.status
      );
    }
    if (viewFilter === 'history') {
      return ['completed', 'cancelled', 'unavailable', 'unable_to_locate'].includes(a.status);
    }
    return true;
  });

  const handleStatusClick = async (assignmentId: string, status: string) => {
    setBusyId(assignmentId);
    try {
      await onUpdateStatus(assignmentId, status);
    } finally {
      setBusyId(null);
    }
  };

  const handleReassignSubmit = async (e: React.FormEvent, assignmentId: string) => {
    e.preventDefault();
    if (!reassignAssigneeId) return;
    setBusyId(assignmentId);
    try {
      await onReassign(assignmentId, reassignType, reassignAssigneeId, reassignReason || undefined);
      setReassignTargetId(null);
      setReassignReason('');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIncidentId || !newAssigneeId) return;
    setBusyId('create');
    try {
      await onCreateAssignment(newIncidentId, newAssigneeType, newAssigneeId, newNotes || undefined);
      setShowCreateForm(false);
      setNewNotes('');
    } finally {
      setBusyId(null);
    }
  };

  const candidateList = (kind: 'officer' | 'team' | 'unit') => {
    if (kind === 'officer') {
      return officers.filter(o => o.accountActive).map(o => ({
        id: o.id,
        label: `${o.name} (${o.badgeNumber}) · ${o.availability}`
      }));
    }
    if (kind === 'team') {
      return teams.map(t => ({
        id: t.id,
        label: `${t.name} (${t.availableCount}/${t.memberCount} ready)`
      }));
    }
    return facilities.map(f => ({
      id: f.id,
      label: `${f.name} (${f.category})`
    }));
  };

  return (
    <div className="space-y-4">
      {/* Separation note */}
      <div className="rounded-xl border border-sky-500/30 bg-sky-950/25 px-4 py-2.5 text-xs text-sky-200 flex items-start gap-2">
        <Info className="w-4 h-4 text-[#0E5AD6] shrink-0 mt-0.5" />
        <span>
          <strong>Assignment Workflow:</strong> Updating an assignment to <code className="text-sky-100">completed</code> closes the responder task cleanly, while parent incident closure remains governed by City/District lifecycle verification. All dispatches here are explicit (no auto-dispatch).
        </span>
      </div>

      {/* Filter & Explicit Coordinate Bar */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All Station Assignments'],
              ['pending', 'Pending Ack'],
              ['active', 'Active Field'],
              ['history', 'Completed / Closed']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setViewFilter(id)}
              className={`px-2.5 py-1 rounded-lg text-xs border ${
                viewFilter === id
                  ? 'bg-[#0E5AD6] text-white border-sky-500'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm(v => !v)}
          className="px-3 py-1.5 rounded-lg bg-[#0E5AD6] hover:bg-[#0B49B0] text-white text-xs font-medium flex items-center gap-1.5"
        >
          <PlusCircle className="w-3.5 h-3.5" />
          Assign Station Officer / Team
        </button>
      </div>

      {showCreateForm && (
        <form
          onSubmit={handleCreateSubmit}
          className="rounded-xl border border-sky-500/30 bg-white shadow-xs p-4 space-y-3"
        >
          <div className="text-xs font-semibold text-sky-200">
            Explicit Station Assignment Creation (Within Own Station Scope)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
            <select
              value={newIncidentId}
              onChange={e => setNewIncidentId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900"
            >
              <option value="">Select Station Incident…</option>
              {incidents.map(inc => (
                <option key={inc.id} value={inc.id}>
                  {inc.referenceNumber || inc.id} — {inc.title}
                </option>
              ))}
            </select>

            <select
              value={newAssigneeType}
              onChange={e => {
                const nextType = e.target.value as 'officer' | 'team' | 'unit';
                setNewAssigneeType(nextType);
                const first = candidateList(nextType)[0]?.id || '';
                setNewAssigneeId(first);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900"
            >
              <option value="officer">Station Officer</option>
              <option value="team">Station Team</option>
              <option value="unit">Station Unit / Facility</option>
            </select>

            <select
              value={newAssigneeId}
              onChange={e => setNewAssigneeId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900"
            >
              <option value="">Select Resource…</option>
              {candidateList(newAssigneeType).map(c => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={newNotes}
              onChange={e => setNewNotes(e.target.value)}
              placeholder="Dispatch instructions (optional)"
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-1 rounded bg-slate-100 text-xs text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === 'create' || !newIncidentId || !newAssigneeId}
              className="px-3 py-1 rounded bg-[#0E5AD6] hover:bg-[#0B49B0] text-xs font-medium text-white disabled:opacity-50"
            >
              {busyId === 'create' ? 'Assigning…' : 'Create Assignment'}
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-8 text-center text-xs text-slate-500">
          No station assignments match this view.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(a => {
            const actions = NEXT_STATUS_ACTIONS[a.status] || [];
            const canReassign = !['completed', 'cancelled'].includes(a.status);
            return (
              <div key={a.id} className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-[#0E5AD6] font-bold">
                        {a.incidentReferenceNumber || a.incidentId}
                      </span>
                      <span className={`text-[10px] px-2 py-0.5 rounded border ${assignmentBadgeClass(a.status)}`}>
                        {a.status}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {a.assigneeType}: {a.assigneeName || a.assigneeId}
                      </span>
                      {a.incidentLifecycleState && (
                        <span className="text-[11px] text-slate-500">
                          Incident: {a.incidentLifecycleState}
                        </span>
                      )}
                    </div>

                    <div className="text-sm font-semibold text-slate-900">
                      {a.incidentTitle || 'Emergency Assignment'}
                    </div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                      <span>Assigned by {a.assignedByName || a.assignedBy} ({a.assignedByRole || 'command'})</span>
                      <span>Assigned {formatTimeAgo(a.assignedAt)}</span>
                      {a.acknowledgedAt && <span>Acked {formatTimeAgo(a.acknowledgedAt)}</span>}
                      {a.completedAt && <span>Completed {formatTimeAgo(a.completedAt)}</span>}
                    </div>
                    {a.notes && (
                      <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 mt-1">
                        {a.notes}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {actions.map(act => (
                      <button
                        key={act.status}
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => handleStatusClick(a.id, act.status)}
                        className="px-2.5 py-1 rounded bg-[#0E5AD6]/25 hover:bg-[#0E5AD6]/40 text-sky-200 border border-sky-500/40 text-xs flex items-center gap-1 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        {act.label}
                      </button>
                    ))}
                    {canReassign && (
                      <button
                        type="button"
                        onClick={() => {
                          if (reassignTargetId === a.id) {
                            setReassignTargetId(null);
                          } else {
                            setReassignTargetId(a.id);
                            setReassignType('officer');
                            setReassignAssigneeId(candidateList('officer')[0]?.id || '');
                          }
                        }}
                        className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs flex items-center gap-1"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        Reassign
                      </button>
                    )}
                  </div>
                </div>

                {reassignTargetId === a.id && (
                  <form
                    onSubmit={e => handleReassignSubmit(e, a.id)}
                    className="rounded-lg border border-amber-500/30 bg-slate-50 p-3 flex flex-wrap items-center gap-2 text-xs"
                  >
                    <select
                      value={reassignType}
                      onChange={e => {
                        const t = e.target.value as 'officer' | 'team' | 'unit';
                        setReassignType(t);
                        setReassignAssigneeId(candidateList(t)[0]?.id || '');
                      }}
                      className="px-2 py-1 rounded bg-white shadow-xs border border-slate-200 text-slate-800"
                    >
                      <option value="officer">Officer</option>
                      <option value="team">Team</option>
                      <option value="unit">Unit</option>
                    </select>
                    <select
                      value={reassignAssigneeId}
                      onChange={e => setReassignAssigneeId(e.target.value)}
                      className="px-2 py-1 rounded bg-white shadow-xs border border-slate-200 text-slate-800 flex-1 min-w-[180px]"
                    >
                      {candidateList(reassignType).map(c => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={reassignReason}
                      onChange={e => setReassignReason(e.target.value)}
                      placeholder="Reassignment reason"
                      className="px-2 py-1 rounded bg-white shadow-xs border border-slate-200 text-slate-800 flex-1 min-w-[160px]"
                    />
                    <button
                      type="submit"
                      disabled={busyId === a.id || !reassignAssigneeId}
                      className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Confirm Reassign
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
