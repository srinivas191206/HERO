'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  ShieldAlert,
  UserCheck,
  X
} from 'lucide-react';
import type { AssignmentStatus, AssignmentType } from '../../../types';
import {
  CityPortalApiError,
  CityPortalService,
  CityResourceDirectory,
  EnrichedAssignmentRecord
} from '../../../services/city/CityPortalService';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  ASSIGNMENT_TRANSITIONS,
  assignmentBadgeClass,
  formatAssigneeTypeLabel,
  formatAssignmentStatusLabel,
  formatLifecycleLabel,
  formatResourceAvailabilityLabel,
  formatTimestamp
} from '../cityStatusFormatters';

interface AssignmentDetailDrawerProps {
  assignment: EnrichedAssignmentRecord | null;
  resources: CityResourceDirectory | null;
  token: string | null;
  canManageDispatch: boolean;
  canUpdateProgress: boolean;
  onClose: () => void;
  onUpdated: () => void;
}

export function AssignmentDetailDrawer({
  assignment,
  resources,
  token,
  canManageDispatch,
  canUpdateProgress,
  onClose,
  onUpdated
}: AssignmentDetailDrawerProps) {
  const [pendingStatus, setPendingStatus] = useState<AssignmentStatus | null>(null);
  const [statusNotes, setStatusNotes] = useState<string>('');
  const [submittingStatus, setSubmittingStatus] = useState<boolean>(false);

  const [showReassign, setShowReassign] = useState<boolean>(false);
  const [reassignType, setReassignType] = useState<AssignmentType>('officer');
  const [reassignId, setReassignId] = useState<string>('');
  const [reassignReason, setReassignReason] = useState<string>('');
  const [reassignNotes, setReassignNotes] = useState<string>('');
  const [submittingReassign, setSubmittingReassign] = useState<boolean>(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setPendingStatus(null);
    setStatusNotes('');
    setShowReassign(false);
    setReassignType(assignment?.assigneeType || 'officer');
    setReassignId('');
    setReassignReason('');
    setReassignNotes('');
    setErrorMsg(null);
  }, [assignment?.id, assignment?.assigneeType]);

  const parsedMetadata = useMemo(() => {
    if (!assignment?.metadata) return null;
    try {
      return JSON.parse(assignment.metadata) as Record<string, unknown>;
    } catch {
      return null;
    }
  }, [assignment?.metadata]);

  const eligibleReassignTargets = useMemo(() => {
    if (!resources || !assignment) return [];
    if (reassignType === 'officer') {
      return resources.officers
        .filter(o => o.availability === 'available' && !(assignment.assigneeType === 'officer' && assignment.assigneeId === o.id))
        .map(o => ({
          id: o.id,
          label: `${o.name} (${o.badgeNumber})${o.policeStationName ? ` — ${o.policeStationName}` : ''}`,
          status: formatResourceAvailabilityLabel(o.availability)
        }));
    }
    if (reassignType === 'team') {
      return resources.teams
        .filter(t => t.availability !== 'unavailable' && !(assignment.assigneeType === 'team' && assignment.assigneeId === t.id))
        .map(t => ({
          id: t.id,
          label: `${t.name} (${t.availableMemberCount}/${t.memberCount} avail.)`,
          status: formatResourceAvailabilityLabel(t.availability)
        }));
    }
    if (reassignType === 'station') {
      return resources.stations
        .filter(s => s.status === 'active' && !(assignment.assigneeType === 'station' && assignment.assigneeId === s.id))
        .map(s => ({
          id: s.id,
          label: `${s.name}${s.isCampusDemoWorkspace ? ' [Campus Demo]' : ''}`,
          status: s.status
        }));
    }
    return resources.units
      .filter(u => u.availability === 'available' && !(assignment.assigneeType === 'unit' && assignment.assigneeId === u.id))
      .map(u => ({
        id: u.id,
        label: `${u.name} (${u.category})`,
        status: formatResourceAvailabilityLabel(u.availability)
      }));
  }, [resources, assignment, reassignType]);

  if (!assignment) return null;

  const allowedTransitions = ASSIGNMENT_TRANSITIONS[assignment.status] || [];
  const isReassignable =
    ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status) || assignment.status === 'unable_to_locate';

  const handleConfirmStatusChange = async () => {
    if (!token || !pendingStatus) return;
    if ((pendingStatus === 'cancelled' || pendingStatus === 'unavailable') && !statusNotes.trim()) {
      setErrorMsg(`Please enter an operational reason before marking assignment as ${formatAssignmentStatusLabel(pendingStatus)}.`);
      return;
    }
    setSubmittingStatus(true);
    setErrorMsg(null);
    try {
      await CityPortalService.updateAssignmentStatus(
        token,
        assignment.id,
        pendingStatus,
        statusNotes.trim() || undefined
      );
      setPendingStatus(null);
      setStatusNotes('');
      onUpdated();
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof CityPortalApiError ? err.message : 'Failed to update assignment status.'
      );
    } finally {
      setSubmittingStatus(false);
    }
  };

  const handleConfirmReassign = async () => {
    if (!token || !reassignId) return;
    if (!reassignReason.trim()) {
      setErrorMsg('Please provide a clear operational reason for controlled reassignment.');
      return;
    }
    setSubmittingReassign(true);
    setErrorMsg(null);
    try {
      await CityPortalService.reassignAssignment(token, assignment.id, {
        assigneeType: reassignType,
        assigneeId: reassignId,
        reason: reassignReason.trim(),
        notes: reassignNotes.trim() || undefined
      });
      onUpdated();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof CityPortalApiError ? err.message : 'Failed to reassign dispatch assignment.');
    } finally {
      setSubmittingReassign(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      role="dialog"
      aria-modal="true"
      aria-label="Assignment Details"
    >
      <div className="w-full max-w-xl bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-slate-700">{assignment.id}</span>
              <span className={`px-2 py-0.5 rounded border text-[11px] ${assignmentBadgeClass(assignment.status)}`}>
                {formatAssignmentStatusLabel(assignment.status)}
              </span>
            </div>
            <h2 className="text-sm font-bold text-slate-900 mt-1 truncate">
              {assignment.assigneeName || assignment.assigneeId} ({formatAssigneeTypeLabel(assignment.assigneeType)})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 hover:bg-slate-200 hover:text-slate-900"
            aria-label="Close drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-5 text-xs">
          {errorMsg && (
            <div className="p-3 rounded border border-red-200 bg-red-50 text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Linked Incident */}
          <div className="p-3.5 rounded border border-slate-200 bg-slate-50 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Linked Incident
              </span>
              <Link
                href={`/city/incidents/${assignment.incidentId}`}
                className="inline-flex items-center gap-1 text-sky-700 font-semibold hover:underline"
              >
                Open Incident Workspace
                <ExternalLink className="w-3 h-3" />
              </Link>
            </div>
            <div className="font-semibold text-slate-900">
              {assignment.incidentReferenceNumber || assignment.incidentId} — {assignment.incidentTitle || 'Untitled Incident'}
            </div>
            <div className="text-[11px] text-slate-600 flex flex-wrap gap-3">
              <span>Lifecycle: {formatLifecycleLabel(assignment.incidentLifecycleState)}</span>
              <span>Station: {assignment.policeStationName || 'City HQ'}</span>
              <span>Priority: {assignment.priority}</span>
            </div>
          </div>

          {/* Operational Metadata & Timestamps */}
          <div className="grid grid-cols-2 gap-3 p-3.5 rounded border border-slate-200 bg-white">
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-400">Assigned By</div>
              <div className="font-medium text-slate-900 mt-0.5">
                {assignment.assignedByName || assignment.assignedBy}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-400">Assigned At</div>
              <div className="text-slate-700 mt-0.5">{formatTimestamp(assignment.assignedAt)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-400">Acknowledged</div>
              <div className="text-slate-700 mt-0.5">{assignment.acknowledgedAt ? formatTimestamp(assignment.acknowledgedAt) : '—'}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-400">En Route / On Scene</div>
              <div className="text-slate-700 mt-0.5">
                {assignment.onSceneAt
                  ? formatTimestamp(assignment.onSceneAt)
                  : assignment.enRouteAt
                    ? `En Route: ${formatTimestamp(assignment.enRouteAt)}`
                    : '—'}
              </div>
            </div>
            {assignment.completedAt && (
              <div className="col-span-2">
                <div className="text-[10px] uppercase font-semibold text-slate-400">Closed / Completed At</div>
                <div className="text-slate-700 mt-0.5">{formatTimestamp(assignment.completedAt)}</div>
              </div>
            )}
            {assignment.notes && (
              <div className="col-span-2 pt-2 border-t border-slate-100">
                <div className="text-[10px] uppercase font-semibold text-slate-400">Notes</div>
                <div className="text-slate-800 mt-0.5">{assignment.notes}</div>
              </div>
            )}
            {parsedMetadata?.replacesAssignmentId ? (
              <div className="col-span-2 pt-2 border-t border-slate-100 text-[11px] text-sky-800">
                Reassigned from previous assignment{' '}
                <span className="font-mono font-semibold">{String(parsedMetadata.replacesAssignmentId)}</span>
                {parsedMetadata.reassignmentReason ? ` (${String(parsedMetadata.reassignmentReason)})` : ''}
              </div>
            ) : null}
          </div>

          {/* Update Progress Status */}
          {canUpdateProgress && allowedTransitions.length > 0 && (
            <div className="space-y-3 border border-slate-200 rounded p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-sky-700" />
                  Update Responder Status
                </h3>
                <span className="text-[10px] text-slate-500">Independent of incident closure</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {allowedTransitions.map(nextStatus => {
                  const isNegative = nextStatus === 'cancelled' || nextStatus === 'unavailable';
                  const active = pendingStatus === nextStatus;
                  return (
                    <button
                      key={nextStatus}
                      type="button"
                      onClick={() => {
                        setPendingStatus(active ? null : nextStatus);
                        setErrorMsg(null);
                      }}
                      className={`px-2.5 py-1.5 rounded border text-xs font-semibold transition-colors ${
                        active
                          ? isNegative
                            ? 'bg-red-700 border-red-700 text-white'
                            : 'bg-sky-700 border-sky-700 text-white'
                          : isNegative
                            ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                            : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      Mark {formatAssignmentStatusLabel(nextStatus)}
                    </button>
                  );
                })}
              </div>

              {pendingStatus && (
                <div className="p-3 rounded border border-slate-300 bg-slate-50 space-y-2.5">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                    {pendingStatus === 'cancelled' || pendingStatus === 'unavailable' ? (
                      <ShieldAlert className="w-4 h-4 text-red-600" />
                    ) : (
                      <UserCheck className="w-4 h-4 text-sky-700" />
                    )}
                    Confirm transition to: {formatAssignmentStatusLabel(pendingStatus)}
                  </div>
                  <textarea
                    rows={2}
                    value={statusNotes}
                    onChange={e => setStatusNotes(e.target.value)}
                    placeholder={
                      pendingStatus === 'cancelled' || pendingStatus === 'unavailable'
                        ? 'Required: operational reason for cancelling or marking responder unavailable...'
                        : 'Optional status update remarks...'
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded text-slate-900"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingStatus(null)}
                      className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={submittingStatus}
                      onClick={handleConfirmStatusChange}
                      className={`px-3 py-1.5 rounded text-white font-semibold inline-flex items-center gap-1.5 ${
                        pendingStatus === 'cancelled' || pendingStatus === 'unavailable'
                          ? 'bg-red-700 hover:bg-red-800'
                          : 'bg-sky-700 hover:bg-sky-800'
                      }`}
                    >
                      {submittingStatus ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                      Confirm Update
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Controlled Reassignment */}
          {canManageDispatch && isReassignable && (
            <div className="border border-slate-200 rounded p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-700" />
                  Controlled Reassignment
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowReassign(!showReassign);
                    setErrorMsg(null);
                  }}
                  className="text-xs font-semibold text-indigo-700 hover:underline"
                >
                  {showReassign ? 'Hide Reassignment' : 'Reassign Responder'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Cancels the current assignment with audit lineage intact and dispatches a replacement responder in one transaction.
              </p>

              {showReassign && (
                <div className="space-y-3 pt-2 border-t border-slate-200">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                        New Resource Type
                      </label>
                      <select
                        value={reassignType}
                        onChange={e => {
                          setReassignType(e.target.value as AssignmentType);
                          setReassignId('');
                        }}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-xs"
                      >
                        <option value="officer">Field Officer</option>
                        <option value="team">Response Team</option>
                        <option value="station">Police Station</option>
                        <option value="unit">Response Unit</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                        Eligible Responder
                      </label>
                      <select
                        value={reassignId}
                        onChange={e => setReassignId(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-xs"
                      >
                        <option value="">Select eligible target...</option>
                        {eligibleReassignTargets.map(target => (
                          <option key={target.id} value={target.id}>
                            {target.label} ({target.status})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                      Reassignment Reason (Required)
                    </label>
                    <input
                      type="text"
                      value={reassignReason}
                      onChange={e => setReassignReason(e.target.value)}
                      placeholder="e.g., Primary unit delayed by traffic obstruction"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                      Instructions for Replacement Responder
                    </label>
                    <input
                      type="text"
                      value={reassignNotes}
                      onChange={e => setReassignNotes(e.target.value)}
                      placeholder="Optional handoff notes"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={submittingReassign || !reassignId}
                      onClick={handleConfirmReassign}
                      className="px-3.5 py-1.5 rounded bg-indigo-700 text-white font-semibold hover:bg-indigo-800 disabled:bg-slate-300 inline-flex items-center gap-1.5"
                    >
                      {submittingReassign && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Confirm Controlled Reassignment
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
