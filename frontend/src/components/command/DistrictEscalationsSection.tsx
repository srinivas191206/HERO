'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert
} from 'lucide-react';
import type { EscalationCategory, IncidentEscalationRecord } from '../../types';
import type { EscalationDetailResponse } from '../../services/state/StatePortalService';
import { DistrictPortalService } from '../../services/district/DistrictPortalService';
import {
  escalationBadgeClass,
  formatEscalationCategoryLabel,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../city/cityStatusFormatters';

interface DistrictEscalationsSectionProps {
  token: string | null;
  districtId?: string | null;
  activeIncidents: Array<any>;
  initialTab?: 'incoming' | 'state';
  initialEscalationId?: string | null;
  initialStateIncidentId?: string | null;
  refreshKey?: number;
  onChanged?: () => void;
}

const CITY_RESPONSE_ACTIONS = [
  { id: 'acknowledge', label: 'Acknowledge Escalation', tone: 'bg-sky-700 hover:bg-sky-800 text-white' },
  { id: 'under_review', label: 'Begin District Review', tone: 'bg-indigo-700 hover:bg-indigo-800 text-white' },
  { id: 'request_info', label: 'Request Additional Info', tone: 'bg-amber-700 hover:bg-amber-800 text-white' },
  { id: 'approve_assistance', label: 'Approve Assistance', tone: 'bg-emerald-700 hover:bg-emerald-800 text-white' },
  { id: 'decline_assistance', label: 'Decline Assistance', tone: 'bg-red-700 hover:bg-red-800 text-white' },
  { id: 'provide_assistance', label: 'Mark Assistance Provided', tone: 'bg-teal-700 hover:bg-teal-800 text-white' },
  { id: 'resolve', label: 'Resolve Escalation', tone: 'bg-slate-800 hover:bg-slate-900 text-white' },
  { id: 'close', label: 'Close Escalation', tone: 'bg-slate-600 hover:bg-slate-700 text-white' }
] as const;

type ResponseActionId = (typeof CITY_RESPONSE_ACTIONS)[number]['id'];

const CATEGORIES: Array<{ value: EscalationCategory; label: string }> = [
  { value: 'major_disaster', label: 'Major Disaster / Multi-District Event' },
  { value: 'capacity_exceeded', label: 'District Capacity Exceeded' },
  { value: 'cross_jurisdiction', label: 'Inter-District / Cross-Jurisdiction Aid' },
  { value: 'critical_oversight', label: 'Critical Oversight / State Intervention' },
  { value: 'multi_location', label: 'Multi-Location Coordinated Emergency' },
  { value: 'unresponsive_resources', label: 'Unresponsive Resources' },
  { value: 'acknowledgement_delay', label: 'Acknowledgement Delay' },
  { value: 'other', label: 'Other' }
];

export function DistrictEscalationsSection({
  token,
  districtId,
  activeIncidents,
  initialTab = 'incoming',
  initialEscalationId = null,
  initialStateIncidentId = null,
  refreshKey = 0,
  onChanged
}: DistrictEscalationsSectionProps) {
  const [subTab, setSubTab] = useState<'incoming' | 'state'>(initialTab);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [items, setItems] = useState<Array<IncidentEscalationRecord & any>>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(initialEscalationId);
  const [detail, setDetail] = useState<EscalationDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);

  // District response to City escalation
  const [pendingAction, setPendingAction] = useState<ResponseActionId | null>(null);
  const [actionNotes, setActionNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // District reply to State "additional_info_requested"
  const [stateInfoReply, setStateInfoReply] = useState<string>('');
  const [submittingStateInfo, setSubmittingStateInfo] = useState<boolean>(false);

  // Submit new District -> State escalation form
  const [escIncId, setEscIncId] = useState<string>(initialStateIncidentId || '');
  const [escCategory, setEscCategory] = useState<EscalationCategory>('major_disaster');
  const [escReason, setEscReason] = useState<string>('');
  const [escNotes, setEscNotes] = useState<string>('');
  const [submittingStateEsc, setSubmittingStateEsc] = useState<boolean>(false);

  useEffect(() => {
    setSubTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialEscalationId) setSelectedId(initialEscalationId);
  }, [initialEscalationId]);

  useEffect(() => {
    if (initialStateIncidentId) {
      setSubTab('state');
      setEscIncId(initialStateIncidentId);
    }
  }, [initialStateIncidentId]);

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      try {
        const res = await DistrictPortalService.fetchEscalations(
          token,
          { authorityLevel: 'all', districtId, status: statusFilter },
          signal
        );
        if (signal?.aborted) return;
        setItems(res.items || []);
        setErrorMsg(null);
      } catch (err: any) {
        if (!signal?.aborted) setErrorMsg(err?.message || 'Failed to load district escalations.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, districtId, statusFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadList(controller.signal);
    return () => controller.abort();
  }, [loadList, refreshKey]);

  const loadDetail = useCallback(
    async (escId: string, signal?: AbortSignal) => {
      if (!token) return;
      setLoadingDetail(true);
      try {
        const res = await DistrictPortalService.fetchEscalationDetail(token, escId, signal);
        if (!signal?.aborted) setDetail(res);
      } catch {
        if (!signal?.aborted) setDetail(null);
      } finally {
        if (!signal?.aborted) setLoadingDetail(false);
      }
    },
    [token]
  );

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    loadDetail(selectedId, controller.signal);
    return () => controller.abort();
  }, [selectedId, loadDetail, refreshKey]);

  const incomingCity = useMemo(() => items.filter(i => i.authorityLevel === 'district'), [items]);
  const outgoingState = useMemo(() => items.filter(i => i.authorityLevel === 'state'), [items]);
  const visibleList = subTab === 'incoming' ? incomingCity : outgoingState;

  const handleCityResponse = async () => {
    if (!token || !selectedId || !pendingAction) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await DistrictPortalService.respondToEscalation(token, selectedId, {
        action: pendingAction,
        ...(pendingAction === 'request_info'
          ? { infoRequest: actionNotes.trim() }
          : { responseText: actionNotes.trim() })
      });
      setActionNotes('');
      setPendingAction(null);
      setFeedback('District escalation response recorded (City incident ownership preserved).');
      await loadList();
      await loadDetail(selectedId);
      onChanged?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to update escalation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitStateInfo = async () => {
    if (!token || !selectedId || !stateInfoReply.trim()) return;
    setSubmittingStateInfo(true);
    setFeedback(null);
    try {
      await DistrictPortalService.provideEscalationInfo(token, selectedId, stateInfoReply.trim());
      setStateInfoReply('');
      setFeedback('Requested supporting details submitted to State Command HQ.');
      await loadList();
      await loadDetail(selectedId);
      onChanged?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to submit additional information.');
    } finally {
      setSubmittingStateInfo(false);
    }
  };

  const handleSubmitStateEscalation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !escIncId || !escReason.trim()) return;
    setSubmittingStateEsc(true);
    setFeedback(null);
    try {
      const res = await DistrictPortalService.submitStateEscalation(
        token,
        {
          incidentId: escIncId,
          category: escCategory,
          reason: escReason.trim(),
          supportingNotes: escNotes.trim() || undefined
        },
        districtId
      );
      setEscReason('');
      setEscNotes('');
      setFeedback('Submitted District-to-State escalation cleanly. Incident ownership and assignments preserved.');
      setSelectedId(res.escalation.id);
      await loadList();
      onChanged?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to submit escalation to State Command HQ.');
    } finally {
      setSubmittingStateEsc(false);
    }
  };

  const unackCount = incomingCity.filter(e => !e.acknowledgedAt && ['submitted', 'received'].includes(e.status)).length;
  const stateReplyNeededCount = outgoingState.filter(e =>
    ['additional_info_requested', 'assistance_approved', 'assistance_declined', 'assistance_provided'].includes(
      e.status
    )
  ).length;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600" />
            District Escalation Command
          </h2>
          <p className="text-xs text-slate-500">
            Acknowledge and coordinate City escalations or escalate critical District-wide emergencies to State Command HQ. Ownership and active dispatch assignments remain preserved.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setSubTab('incoming');
                setSelectedId(null);
              }}
              className={`px-3 py-1.5 rounded-lg cursor-pointer transition ${
                subTab === 'incoming' ? 'bg-[#0B2348] text-white' : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              City → District ({incomingCity.length})
              {unackCount > 0 && <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-red-500 text-white text-[10px]">{unackCount}</span>}
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('state');
                setSelectedId(null);
              }}
              className={`px-3 py-1.5 rounded-lg cursor-pointer transition ${
                subTab === 'state' ? 'bg-indigo-800 text-white' : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              District → State ({outgoingState.length})
              {stateReplyNeededCount > 0 && (
                <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px]">
                  {stateReplyNeededCount}
                </span>
              )}
            </button>
          </div>

          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold"
          >
            <option value="all">All Statuses</option>
            <option value="submitted">Submitted (Unack)</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="under_review">Under Review</option>
            <option value="additional_info_requested">Info Requested</option>
            <option value="assistance_approved">Assistance Approved</option>
            <option value="assistance_declined">Assistance Declined</option>
            <option value="assistance_provided">Assistance Provided</option>
            <option value="resolved">Resolved</option>
          </select>

          <button
            type="button"
            onClick={() => loadList()}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">{errorMsg}</div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-sky-700" />
          {feedback}
        </div>
      )}

      {/* District -> State Submission Card when viewing 'state' tab */}
      {subTab === 'state' && (
        <div className="bg-indigo-50/50 border border-indigo-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs">
          <div className="font-black text-indigo-950 flex items-center gap-1.5">
            <ArrowUpRight className="w-4 h-4 text-indigo-700" />
            Submit Escalation to State Command HQ
          </div>
          <form onSubmit={handleSubmitStateEscalation} className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
            <select
              required
              value={escIncId}
              onChange={e => setEscIncId(e.target.value)}
              className="px-3 py-2 bg-white border border-indigo-200 rounded-xl font-semibold"
            >
              <option value="">Select incident to escalate to State...</option>
              {activeIncidents.map((inc: any) => (
                <option key={inc.id} value={inc.id}>
                  {inc.referenceNumber || inc.id.slice(0, 10)} — {inc.title} ({inc.cityName || 'Rural'})
                </option>
              ))}
            </select>
            <select
              value={escCategory}
              onChange={e => setEscCategory(e.target.value as EscalationCategory)}
              className="px-3 py-2 bg-white border border-indigo-200 rounded-xl font-semibold"
            >
              {CATEGORIES.map(c => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Explicit State escalation justification..."
              value={escReason}
              onChange={e => setEscReason(e.target.value)}
              className="md:col-span-2 px-3 py-2 bg-white border border-indigo-200 rounded-xl"
            />
            <input
              type="text"
              placeholder="Supporting operational notes / required inter-district resources (optional)..."
              value={escNotes}
              onChange={e => setEscNotes(e.target.value)}
              className="md:col-span-3 px-3 py-2 bg-white border border-indigo-200 rounded-xl"
            />
            <button
              type="submit"
              disabled={submittingStateEsc || !escIncId || !escReason.trim()}
              className="px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {submittingStateEsc ? 'Escalating...' : 'Escalate to State HQ'}
            </button>
          </form>
        </div>
      )}

      {/* List + Detail Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2 max-h-[600px] overflow-y-auto">
          {loading && visibleList.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading escalations...
            </div>
          ) : visibleList.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No escalations matching this view and filter.
            </div>
          ) : (
            visibleList.map(esc => {
              const selected = esc.id === selectedId;
              const isUnack = !esc.acknowledgedAt && ['submitted', 'received'].includes(esc.status);
              return (
                <button
                  key={esc.id}
                  type="button"
                  onClick={() => setSelectedId(esc.id)}
                  className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                    selected
                      ? 'border-sky-500 bg-sky-50/70'
                      : isUnack
                        ? 'border-amber-300 bg-amber-50/40 hover:bg-white'
                        : 'border-slate-200 bg-slate-50/40 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-[#0B2348]">
                      {esc.incidentReferenceNumber || esc.incidentId}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full border text-[10px] ${escalationBadgeClass(esc.status)}`}>
                      {formatEscalationStatusLabel(esc.status)}
                    </span>
                  </div>
                  <div className="font-bold text-xs text-slate-900 mt-1">
                    {esc.cityName || 'District Rural'} • {formatEscalationCategoryLabel(esc.category)}
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5">{esc.reason}</p>
                  <div className="text-[10px] font-mono text-slate-400 mt-1 flex justify-between">
                    <span>{esc.submittedByName || esc.submittedBy}</span>
                    <span>{formatTimestamp(esc.submittedAt)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Escalation Detail Panel */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4 text-xs">
          {!selectedId ? (
            <div className="py-16 text-center text-slate-400">
              Select an escalation on the left to inspect timeline details or record an official response.
            </div>
          ) : loadingDetail && !detail ? (
            <div className="py-12 text-center text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading escalation record...
            </div>
          ) : detail ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full border text-[10px] ${escalationBadgeClass(detail.escalation.status)}`}>
                      {formatEscalationStatusLabel(detail.escalation.status)}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-bold uppercase">
                      Authority: {detail.escalation.authorityLevel}
                    </span>
                  </div>
                  <h3 className="text-sm font-black text-slate-900 mt-1.5">
                    {detail.incident?.referenceNumber || detail.escalation.incidentId} —{' '}
                    {detail.incident?.title || 'Incident'}
                  </h3>
                  <div className="text-[11px] text-slate-500">
                    Originating Jurisdiction: <strong>{detail.escalation.cityName || 'District Rural'}</strong> •
                    Incident State: <strong>{formatLifecycleLabel(detail.incident?.lifecycleState)}</strong>
                  </div>
                </div>
                {detail.incident?.urgency && (
                  <span className={`px-2.5 py-0.5 rounded-full border text-[10px] ${urgencyBadgeClass(detail.incident.urgency)}`}>
                    {detail.incident.urgency.toUpperCase()}
                  </span>
                )}
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-slate-400">
                  Escalation Reason &amp; Supporting Context ({formatEscalationCategoryLabel(detail.escalation.category)})
                </div>
                <p className="text-slate-800 font-semibold">{detail.escalation.reason}</p>
                {detail.escalation.supportingNotes && (
                  <p className="text-slate-600">Notes: {detail.escalation.supportingNotes}</p>
                )}
                {detail.escalation.additionalInfoRequest && (
                  <p className="text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2">
                    <strong>Requested Info:</strong> {detail.escalation.additionalInfoRequest}
                  </p>
                )}
                {detail.escalation.additionalInfoProvided && (
                  <p className="text-sky-900 bg-sky-50 border border-sky-200 rounded-lg p-2">
                    <strong>Provided Info:</strong> {detail.escalation.additionalInfoProvided}
                  </p>
                )}
                {detail.escalation.districtResponse && (
                  <p className="text-emerald-950 bg-emerald-50 border border-emerald-200 rounded-lg p-2">
                    <strong>{detail.escalation.authorityLevel === 'state' ? 'State Command Response:' : 'District Response:'}</strong>{' '}
                    {detail.escalation.districtResponse}
                  </p>
                )}
              </div>

              {/* Actions when viewing Incoming City -> District escalation */}
              {detail.escalation.authorityLevel === 'district' &&
                !['closed', 'dismissed'].includes(detail.escalation.status) && (
                  <div className="space-y-2.5 border-t border-slate-200 pt-3">
                    <div className="font-bold text-slate-800">
                      District Escalation Actions (Preserves Originating City Ownership)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {CITY_RESPONSE_ACTIONS.map(act => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => setPendingAction(act.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${act.tone} ${
                            pendingAction === act.id ? 'ring-2 ring-offset-1 ring-slate-900' : ''
                          }`}
                        >
                          {act.label}
                        </button>
                      ))}
                    </div>

                    {pendingAction && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                        <div className="font-bold text-slate-800">
                          Confirm Action: {CITY_RESPONSE_ACTIONS.find(a => a.id === pendingAction)?.label}
                        </div>
                        <textarea
                          rows={2}
                          placeholder={
                            pendingAction === 'request_info'
                              ? 'Specify exact supporting information required from the City Portal...'
                              : pendingAction === 'decline_assistance'
                                ? 'Mandatory rationale for declining assistance...'
                                : 'Response notes / guidance visible to the originating City Portal...'
                          }
                          value={actionNotes}
                          onChange={e => setActionNotes(e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={
                              submitting ||
                              ((pendingAction === 'request_info' || pendingAction === 'decline_assistance') &&
                                !actionNotes.trim())
                            }
                            onClick={handleCityResponse}
                            className="px-3 py-1.5 rounded-lg bg-[#0B2348] text-white font-bold disabled:opacity-50 cursor-pointer"
                          >
                            {submitting ? 'Submitting...' : 'Confirm & Notify City'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPendingAction(null);
                              setActionNotes('');
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

              {/* District response when State requests additional information */}
              {detail.escalation.authorityLevel === 'state' &&
                detail.escalation.status === 'additional_info_requested' && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                    <div className="font-bold text-amber-950 flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4" />
                      State Command HQ Requested Additional Information
                    </div>
                    <textarea
                      rows={2}
                      placeholder="Provide requested operational clarification for State Command HQ..."
                      value={stateInfoReply}
                      onChange={e => setStateInfoReply(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-amber-300 rounded-xl"
                    />
                    <button
                      type="button"
                      disabled={submittingStateInfo || !stateInfoReply.trim()}
                      onClick={handleSubmitStateInfo}
                      className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-bold disabled:opacity-50 cursor-pointer"
                    >
                      {submittingStateInfo ? 'Sending...' : 'Submit Supporting Details to State'}
                    </button>
                  </div>
                )}

              {/* Full Escalation Timeline */}
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="font-black text-slate-800">
                  Complete Escalation Timeline ({detail.timeline?.length || 0})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {(detail.timeline || []).map(tl => (
                    <div key={tl.id} className="flex justify-between gap-2 py-1 border-b border-slate-100 last:border-0">
                      <div>
                        <span className="font-mono text-[10px] text-slate-400 mr-1.5">[{tl.eventType}]</span>
                        <span className="text-slate-700">{tl.summary}</span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 whitespace-nowrap">
                        {formatTimestamp(tl.occurredAt)}
                      </span>
                    </div>
                  ))}
                  {(detail.timeline || []).length === 0 && (
                    <div className="text-slate-400">No escalation timeline events found.</div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-red-600">Failed to load escalation record.</div>
          )}
        </div>
      </div>
    </div>
  );
}
