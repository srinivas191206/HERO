'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Loader2,
  Shield,
  Sparkles,
  Truck,
  UserCheck,
  Users,
  X
} from 'lucide-react';
import type { AssignmentType, DispatchAssignment, Incident } from '../../../types';
import {
  AdvisoryRecommendationsResponse,
  AdvisoryResourceRecommendation,
  CityPortalApiError,
  CityPortalService,
  CityResourceDirectory,
  EnrichedAssignmentRecord,
  EnrichedIncidentRecord
} from '../../../services/city/CityPortalService';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  availabilityBadgeClass,
  formatAssigneeTypeLabel,
  formatAssignmentStatusLabel,
  formatConfidenceLabel,
  formatLifecycleLabel,
  formatResourceAvailabilityLabel,
  urgencyBadgeClass
} from '../cityStatusFormatters';

interface CreateAssignmentModalProps {
  isOpen: boolean;
  token: string | null;
  incidents: EnrichedIncidentRecord[];
  initialIncidentId?: string | null;
  initialAssignee?: { type: AssignmentType; id: string } | null;
  resources: CityResourceDirectory | null;
  existingAssignments: EnrichedAssignmentRecord[];
  onClose: () => void;
  onSuccess: (created: { assignment: DispatchAssignment; incident: Incident }) => void;
}

export function CreateAssignmentModal({
  isOpen,
  token,
  incidents,
  initialIncidentId,
  initialAssignee,
  resources,
  existingAssignments,
  onClose,
  onSuccess
}: CreateAssignmentModalProps) {
  const [selectedIncidentId, setSelectedIncidentId] = useState<string>('');
  const [assigneeType, setAssigneeType] = useState<AssignmentType>('officer');
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [priority, setPriority] = useState<'P1' | 'P2' | 'P3' | 'P4'>('P2');
  const [notes, setNotes] = useState<string>('');
  const [confirmStep, setConfirmStep] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');

  const [advisory, setAdvisory] = useState<AdvisoryRecommendationsResponse | null>(null);
  const [loadingAdvisory, setLoadingAdvisory] = useState<boolean>(false);

  const selectableIncidents = useMemo(
    () =>
      incidents.filter(
        inc =>
          !inc.mergedIntoIncidentId &&
          !['resolved', 'closed', 'accidental_cancelled'].includes(inc.lifecycleState || '')
      ),
    [incidents]
  );

  useEffect(() => {
    if (!isOpen) return;
    const defaultIncId =
      initialIncidentId && selectableIncidents.some(i => i.id === initialIncidentId)
        ? initialIncidentId
        : selectableIncidents[0]?.id || '';
    setSelectedIncidentId(defaultIncId);
    setAssigneeType(initialAssignee?.type || 'officer');
    setAssigneeId(initialAssignee?.id || '');
    setNotes('');
    setConfirmStep(false);
    setErrorMsg(null);
    setIdempotencyKey(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `disp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    );
  }, [isOpen, initialIncidentId, initialAssignee, selectableIncidents]);

  const selectedIncident = useMemo(
    () => selectableIncidents.find(i => i.id === selectedIncidentId) || null,
    [selectableIncidents, selectedIncidentId]
  );

  useEffect(() => {
    if (selectedIncident) {
      setPriority(selectedIncident.priority || 'P2');
    }
  }, [selectedIncident]);

  useEffect(() => {
    if (!isOpen || !token || !selectedIncidentId) {
      setAdvisory(null);
      return;
    }
    const ctrl = new AbortController();
    setLoadingAdvisory(true);
    CityPortalService.fetchIncidentRecommendations(token, selectedIncidentId, ctrl.signal)
      .then(data => {
        if (!ctrl.signal.aborted) setAdvisory(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setAdvisory(null);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingAdvisory(false);
      });
    return () => ctrl.abort();
  }, [isOpen, token, selectedIncidentId]);

  const incidentActiveAssignments = useMemo(
    () =>
      existingAssignments.filter(
        a => a.incidentId === selectedIncidentId && ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)
      ),
    [existingAssignments, selectedIncidentId]
  );

  const alreadyAssignedKeys = useMemo(
    () => new Set(incidentActiveAssignments.map(a => `${a.assigneeType}:${a.assigneeId}`)),
    [incidentActiveAssignments]
  );

  const selectedResourceLabel = useMemo(() => {
    if (!resources || !assigneeId) return assigneeId;
    if (assigneeType === 'officer') {
      const o = resources.officers.find(item => item.id === assigneeId);
      return o ? `${o.name} (${o.badgeNumber})${o.policeStationName ? ` — ${o.policeStationName}` : ''}` : assigneeId;
    }
    if (assigneeType === 'team') {
      const t = resources.teams.find(item => item.id === assigneeId);
      return t ? `${t.name} (${t.availableMemberCount}/${t.memberCount} officers available)` : assigneeId;
    }
    if (assigneeType === 'station') {
      const s = resources.stations.find(item => item.id === assigneeId);
      return s ? `${s.name} (${s.status})` : assigneeId;
    }
    const u = resources.units.find(item => item.id === assigneeId);
    return u ? `${u.name} (${u.category})` : assigneeId;
  }, [resources, assigneeType, assigneeId]);

  if (!isOpen) return null;

  const applyAdvisoryPick = (rec: AdvisoryResourceRecommendation) => {
    setAssigneeType(rec.resourceType);
    setAssigneeId(rec.id);
    setConfirmStep(false);
    setErrorMsg(null);
  };

  const handleConfirmSubmit = async () => {
    if (!token || !selectedIncidentId || !assigneeId) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await CityPortalService.createAssignment(token, selectedIncidentId, {
        assigneeType,
        assigneeId,
        priority,
        notes: notes.trim() || undefined,
        idempotencyKey
      });
      onSuccess({ assignment: res.assignment, incident: res.incident });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof CityPortalApiError
          ? err.message
          : 'Failed to create dispatch assignment. Verify responder eligibility and try again.'
      );
      setConfirmStep(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Create Dispatch Assignment"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <Truck className="w-4 h-4 text-sky-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                Create Dispatch Assignment
              </h2>
              <p className="text-[11px] text-slate-500">
                Manual command authorization — recommendations are advisory only
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 hover:bg-slate-200 hover:text-slate-800"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Step 1: Select Target Incident */}
          <div className="space-y-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600">
              1. Target Incident
            </label>
            <select
              value={selectedIncidentId}
              onChange={e => {
                setSelectedIncidentId(e.target.value);
                setConfirmStep(false);
                setErrorMsg(null);
              }}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600"
            >
              {selectableIncidents.length === 0 ? (
                <option value="">No active dispatch-eligible incidents available</option>
              ) : (
                selectableIncidents.map(inc => (
                  <option key={inc.id} value={inc.id}>
                    {inc.referenceNumber || inc.id.slice(0, 8)} — {inc.title} [{formatLifecycleLabel(inc.lifecycleState)}]
                  </option>
                ))
              )}
            </select>

            {selectedIncident && (
              <div className="p-3 rounded border border-slate-200 bg-slate-50 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900">
                    {selectedIncident.referenceNumber || selectedIncident.id.slice(0, 8)} • {selectedIncident.title}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className={`px-2 py-0.5 rounded border text-[10px] uppercase ${urgencyBadgeClass(selectedIncident.urgency)}`}>
                      {selectedIncident.urgency || 'medium'}
                    </span>
                    <span className="px-2 py-0.5 rounded border border-slate-300 bg-white text-[10px] text-slate-700">
                      {formatLifecycleLabel(selectedIncident.lifecycleState)}
                    </span>
                  </div>
                </div>
                {['received', 'unverified', 'pending_verification'].includes(selectedIncident.lifecycleState || '') && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>
                      Incident confidence: {formatConfidenceLabel(selectedIncident.confidence)} (Awaiting full human verification — dispatch permitted for urgent triage)
                    </span>
                  </div>
                )}
                {incidentActiveAssignments.length > 0 && (
                  <div className="pt-1 border-t border-slate-200 text-[11px] text-slate-700">
                    <span className="font-semibold text-slate-800">
                      Active assignments on this incident ({incidentActiveAssignments.length}):
                    </span>{' '}
                    {incidentActiveAssignments
                      .map(a => `${a.assigneeName || a.assigneeId} [${formatAssignmentStatusLabel(a.status)}]`)
                      .join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Advisory Recommendations */}
          {selectedIncidentId && (
            <div className="rounded border border-sky-200 bg-sky-50/40 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-900">
                  <Sparkles className="w-3.5 h-3.5 text-sky-700" />
                  Advisory Recommendations (Operator Confirmation Required)
                </div>
                {loadingAdvisory && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-700" />}
              </div>
              {advisory && advisory.items.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {advisory.items.slice(0, 4).map(rec => {
                    const isAlreadyOnIncident = alreadyAssignedKeys.has(`${rec.resourceType}:${rec.id}`);
                    const isBusyOrUnavailable = rec.availability !== 'available';
                    return (
                      <div
                        key={`${rec.resourceType}:${rec.id}`}
                        className="p-2.5 rounded border border-sky-200 bg-white flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-900 truncate">{rec.name}</span>
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] ${availabilityBadgeClass(rec.availability)}`}>
                              {formatResourceAvailabilityLabel(rec.availability)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">{rec.subtitle}</div>
                          <div className="text-[10px] text-slate-500">
                            {rec.distanceKm !== null
                              ? `~${rec.distanceKm.toFixed(2)} km (Haversine GPS)`
                              : 'Distance unavailable (GPS not reported)'}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isAlreadyOnIncident || isBusyOrUnavailable}
                          onClick={() => applyAdvisoryPick(rec)}
                          className="px-2 py-1 rounded text-[11px] font-semibold bg-sky-700 text-white hover:bg-sky-800 disabled:bg-slate-200 disabled:text-slate-500 shrink-0"
                        >
                          {isAlreadyOnIncident ? 'Assigned' : 'Prefill'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : !loadingAdvisory ? (
                <p className="text-[11px] text-slate-600">
                  No advisory recommendations matched in current jurisdiction scope. Select an eligible resource manually below.
                </p>
              ) : null}
            </div>
          )}

          {/* Step 2: Select Response Resource */}
          <div className="space-y-2.5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600">
              2. Select Response Resource
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'officer', label: 'Officer', icon: UserCheck },
                  { id: 'team', label: 'Team', icon: Users },
                  { id: 'station', label: 'Station', icon: Building2 },
                  { id: 'unit', label: 'Unit', icon: Truck }
                ] as const
              ).map(tab => {
                const Icon = tab.icon;
                const active = assigneeType === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setAssigneeType(tab.id);
                      setAssigneeId('');
                      setConfirmStep(false);
                      setErrorMsg(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded border text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {assigneeType === 'officer' && (
              <div className="border border-slate-200 rounded max-h-48 overflow-y-auto divide-y divide-slate-100">
                {!resources || resources.officers.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500">No field officers registered in this jurisdiction.</div>
                ) : (
                  resources.officers.map(off => {
                    const onSameIncident = alreadyAssignedKeys.has(`officer:${off.id}`);
                    const ineligible = off.availability !== 'available' || onSameIncident;
                    const selected = assigneeId === off.id;
                    return (
                      <button
                        key={off.id}
                        type="button"
                        disabled={ineligible}
                        onClick={() => {
                          setAssigneeId(off.id);
                          setConfirmStep(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-sky-50 border-l-4 border-l-sky-700'
                            : ineligible
                              ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                              : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            {off.name} <span className="font-mono text-[11px] text-slate-500">({off.badgeNumber})</span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {off.policeStationName || 'Unmapped station'}
                            {off.teamName ? ` • ${off.teamName}` : ''}
                            {off.activeAssignmentCount > 0 ? ` • ${off.activeAssignmentCount} active assignment(s)` : ''}
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded border text-[10px] shrink-0 ${availabilityBadgeClass(off.availability)}`}>
                          {onSameIncident ? 'Already Assigned' : formatResourceAvailabilityLabel(off.availability)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {assigneeType === 'team' && (
              <div className="border border-slate-200 rounded max-h-48 overflow-y-auto divide-y divide-slate-100">
                {!resources || resources.teams.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500">No response teams available in this jurisdiction.</div>
                ) : (
                  resources.teams.map(tm => {
                    const onSameIncident = alreadyAssignedKeys.has(`team:${tm.id}`);
                    const ineligible = tm.availability === 'unavailable' || onSameIncident;
                    const selected = assigneeId === tm.id;
                    return (
                      <button
                        key={tm.id}
                        type="button"
                        disabled={ineligible}
                        onClick={() => {
                          setAssigneeId(tm.id);
                          setConfirmStep(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-sky-50 border-l-4 border-l-sky-700'
                            : ineligible
                              ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                              : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">{tm.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {tm.availableMemberCount}/{tm.memberCount} members available
                            {tm.activeAssignmentCount > 0 ? ` • ${tm.activeAssignmentCount} active assignment(s)` : ''}
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded border text-[10px] shrink-0 ${availabilityBadgeClass(tm.availability)}`}>
                          {onSameIncident ? 'Already Assigned' : formatResourceAvailabilityLabel(tm.availability)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {assigneeType === 'station' && (
              <div className="border border-slate-200 rounded max-h-48 overflow-y-auto divide-y divide-slate-100">
                {!resources || resources.stations.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500">No police stations registered in this jurisdiction.</div>
                ) : (
                  resources.stations.map(st => {
                    const onSameIncident = alreadyAssignedKeys.has(`station:${st.id}`);
                    const isStandbyOrOffline = st.status !== 'active';
                    const ineligible = isStandbyOrOffline || onSameIncident;
                    const selected = assigneeId === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        disabled={ineligible}
                        onClick={() => {
                          setAssigneeId(st.id);
                          setConfirmStep(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-sky-50 border-l-4 border-l-sky-700'
                            : ineligible
                              ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                              : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                            <span>{st.name}</span>
                            {st.isCampusDemoWorkspace && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[10px] text-indigo-800">
                                Campus / Demo Workspace
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {st.availableOfficerCount}/{st.officerCount} officers available • Status: {st.status}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] uppercase shrink-0 ${
                            st.status === 'active'
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                              : 'bg-slate-100 border-slate-300 text-slate-600'
                          }`}
                        >
                          {onSameIncident ? 'Assigned' : st.status}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {assigneeType === 'unit' && (
              <div className="border border-slate-200 rounded max-h-48 overflow-y-auto divide-y divide-slate-100">
                {!resources || !resources.unitDirectoryModeled || resources.units.length === 0 ? (
                  <div className="p-3.5 text-xs text-slate-600 bg-slate-50">
                    No independent patrol vehicle or response unit directory is configured in this jurisdiction. Select an Officer, Team, or Active Station instead. Supporting hospitals/medical facilities are informational only and cannot be dispatched.
                  </div>
                ) : (
                  resources.units.map(unit => {
                    const onSameIncident = alreadyAssignedKeys.has(`unit:${unit.id}`);
                    const ineligible = unit.availability !== 'available' || onSameIncident;
                    const selected = assigneeId === unit.id;
                    return (
                      <button
                        key={unit.id}
                        type="button"
                        disabled={ineligible}
                        onClick={() => {
                          setAssigneeId(unit.id);
                          setConfirmStep(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-sky-50 border-l-4 border-l-sky-700'
                            : ineligible
                              ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                              : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">{unit.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {unit.category.toUpperCase()} {unit.subType ? `• ${unit.subType}` : ''} • Available slots: {unit.availableCount}
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded border text-[10px] shrink-0 ${availabilityBadgeClass(unit.availability)}`}>
                          {onSameIncident ? 'Already Assigned' : formatResourceAvailabilityLabel(unit.availability)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Step 3: Priority & Dispatch Instructions */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Priority
              </label>
              <select
                value={priority}
                onChange={e => setPriority(e.target.value as 'P1' | 'P2' | 'P3' | 'P4')}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded text-slate-900"
              >
                <option value="P1">P1 — Critical / Immediate</option>
                <option value="P2">P2 — High Priority</option>
                <option value="P3">P3 — Standard</option>
                <option value="P4">P4 — Routine</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Dispatch Instructions / Notes
              </label>
              <input
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="e.g., Approach from Main Road entrance; verify caller safety on arrival"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded text-slate-900"
              />
            </div>
          </div>

          {confirmStep && selectedIncident && assigneeId && (
            <div className="p-3.5 rounded border-2 border-sky-600 bg-sky-50 text-xs space-y-2">
              <div className="flex items-center gap-2 font-bold text-sky-950">
                <Shield className="w-4 h-4 text-sky-700" />
                Explicit Dispatch Confirmation Required
              </div>
              <div className="text-slate-800 space-y-1">
                <div>
                  <span className="font-semibold">Incident:</span>{' '}
                  {selectedIncident.referenceNumber || selectedIncident.id.slice(0, 8)} — {selectedIncident.title}
                </div>
                <div>
                  <span className="font-semibold">Responder ({formatAssigneeTypeLabel(assigneeType)}):</span>{' '}
                  {selectedResourceLabel}
                </div>
                <div>
                  <span className="font-semibold">Priority:</span> {priority}
                  {notes.trim() ? ` • Notes: ${notes.trim()}` : ''}
                </div>
                {incidentActiveAssignments.length > 0 && (
                  <div className="text-amber-800 font-medium">
                    Note: This incident already has {incidentActiveAssignments.length} active assignment(s). Confirming will add a coordinated responder.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-3.5 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Cancel
          </button>
          {!confirmStep ? (
            <button
              type="button"
              disabled={!selectedIncidentId || !assigneeId}
              onClick={() => setConfirmStep(true)}
              className="px-4 py-2 rounded bg-sky-700 text-xs font-semibold text-white hover:bg-sky-800 disabled:bg-slate-300 disabled:cursor-not-allowed"
            >
              Review Dispatch Assignment
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirmSubmit}
              className="px-4 py-2 rounded bg-emerald-700 text-xs font-semibold text-white hover:bg-emerald-800 disabled:bg-slate-400 inline-flex items-center gap-1.5"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              Confirm & Dispatch Now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
