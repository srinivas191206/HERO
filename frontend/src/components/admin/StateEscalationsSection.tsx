'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  Shield,
  ShieldAlert,
  X
} from 'lucide-react';
import type { DistrictSummary, IncidentEscalationRecord } from '../../types';
import {
  EscalationDetailResponse,
  StatePortalService
} from '../../services/state/StatePortalService';
import {
  escalationBadgeClass,
  formatEscalationCategoryLabel,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../city/cityStatusFormatters';

interface StateEscalationsSectionProps {
  token: string | null;
  districts: DistrictSummary[];
  refreshKey?: number;
  onChanged?: () => void;
}

type AuthorityTab = 'state' | 'district';

const RESPONSE_ACTIONS = [
  { id: 'acknowledge', label: 'Acknowledge Receipt', tone: 'bg-sky-700 hover:bg-sky-800 text-white' },
  { id: 'under_review', label: 'Begin State Review', tone: 'bg-indigo-700 hover:bg-indigo-800 text-white' },
  { id: 'request_info', label: 'Request Additional Info', tone: 'bg-amber-700 hover:bg-amber-800 text-white' },
  { id: 'approve_assistance', label: 'Approve Assistance', tone: 'bg-emerald-700 hover:bg-emerald-800 text-white' },
  { id: 'decline_assistance', label: 'Decline Assistance', tone: 'bg-red-700 hover:bg-red-800 text-white' },
  { id: 'provide_assistance', label: 'Mark Assistance Provided', tone: 'bg-teal-700 hover:bg-teal-800 text-white' },
  { id: 'resolve', label: 'Resolve Escalation', tone: 'bg-slate-800 hover:bg-slate-900 text-white' },
  { id: 'close', label: 'Close Escalation', tone: 'bg-slate-600 hover:bg-slate-700 text-white' }
] as const;

type ResponseActionId = (typeof RESPONSE_ACTIONS)[number]['id'];

export function StateEscalationsSection({
  token,
  districts,
  refreshKey = 0,
  onChanged
}: StateEscalationsSectionProps) {
  const [authorityTab, setAuthorityTab] = useState<AuthorityTab>('state');
  const [districtFilter, setDistrictFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [items, setItems] = useState<
    Array<IncidentEscalationRecord & { districtName?: string | null; districtCode?: string | null }>
  >([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EscalationDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);

  const [pendingAction, setPendingAction] = useState<ResponseActionId | null>(null);
  const [actionNotes, setActionNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      try {
        const res = await StatePortalService.fetchStateEscalations(
          token,
          { authorityLevel: 'all', districtId: districtFilter, status: statusFilter },
          signal
        );
        if (signal?.aborted) return;
        setItems(res.items || []);
        setErrorMsg(null);
      } catch (err) {
        if (!signal?.aborted) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load state escalations.');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, districtFilter, statusFilter]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadList(ctrl.signal);
    return () => ctrl.abort();
  }, [loadList, refreshKey]);

  const loadDetail = useCallback(
    async (escId: string) => {
      if (!token) return;
      setLoadingDetail(true);
      try {
        const d = await StatePortalService.fetchEscalationDetail(token, escId);
        setDetail(d);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to inspect escalation history.');
      } finally {
        setLoadingDetail(false);
      }
    },
    [token]
  );

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadDetail]);

  const stateItems = useMemo(() => items.filter(i => i.authorityLevel === 'state'), [items]);
  const districtItems = useMemo(() => items.filter(i => i.authorityLevel === 'district'), [items]);
  const displayed = authorityTab === 'state' ? stateItems : districtItems;

  const handleConfirmResponse = async () => {
    if (!token || !detail || !pendingAction) return;
    if (
      (pendingAction === 'request_info' || pendingAction === 'decline_assistance') &&
      !actionNotes.trim()
    ) {
      setErrorMsg('Please enter clear justification or requested information details before submitting.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await StatePortalService.respondToEscalation(
        token,
        detail.escalation.id,
        pendingAction,
        pendingAction === 'request_info'
          ? { infoRequest: actionNotes.trim() }
          : { responseText: actionNotes.trim() || undefined }
      );
      setPendingAction(null);
      setActionNotes('');
      setActionFeedback(
        'State escalation response saved. Originating District visibility preserved; incident ownership and active assignments were NOT altered.'
      );
      await Promise.all([loadList(), loadDetail(detail.escalation.id)]);
      onChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit State escalation response.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
        <div>
          <h2 className="text-sm font-extrabold uppercase tracking-tight text-[#0B1C3D] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700" />
            State Escalation Management &amp; Oversight
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Responding to an escalation coordinates State support without transferring incident ownership or closing originating District/City incidents.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadList()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Escalations
        </button>
      </div>

      {actionFeedback && (
        <div className="px-4 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{actionFeedback}</span>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Authority Separation & Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3 shadow-xs text-xs">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setAuthorityTab('state');
              setSelectedId(null);
            }}
            className={`px-3 py-1.5 rounded-xl border font-bold cursor-pointer ${
              authorityTab === 'state'
                ? 'bg-[#0B1C3D] border-[#0B1C3D] text-white'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            District -&gt; State Escalations ({stateItems.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthorityTab('district');
              setSelectedId(null);
            }}
            className={`px-3 py-1.5 rounded-xl border font-bold cursor-pointer ${
              authorityTab === 'district'
                ? 'bg-[#0B1C3D] border-[#0B1C3D] text-white'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            City -&gt; District Oversight Read-Only ({districtItems.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={districtFilter}
            onChange={e => setDistrictFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
          >
            <option value="all">All Districts</option>
            {districts.map(d => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
          >
            <option value="all">All Statuses</option>
            <option value="submitted">Unacknowledged (Submitted)</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="under_review">Under Review</option>
            <option value="additional_info_requested">Additional Info Requested</option>
            <option value="assistance_approved">Assistance Approved</option>
            <option value="assistance_declined">Assistance Declined</option>
            <option value="assistance_provided">Assistance Provided</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
        </div>
      </div>

      {/* Main Split: Escalations List + Timeline/Response Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
            <span className="font-extrabold uppercase text-slate-700">
              {authorityTab === 'state'
                ? 'Actionable State Command Escalations'
                : 'City-to-District Escalations (Supervision Only)'}
            </span>
            <span className="font-mono text-slate-500">{displayed.length} records</span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading escalations...</div>
          ) : displayed.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-1">
              <Shield className="w-6 h-6 text-slate-300 mx-auto" />
              <div>
                {authorityTab === 'state'
                  ? 'No District-to-State escalations currently match these filters.'
                  : 'No City-to-District escalations currently match these filters.'}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
              {displayed.map(esc => {
                const isSelected = selectedId === esc.id;
                const isUnack = esc.status === 'submitted' || esc.status === 'received';
                return (
                  <button
                    key={esc.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(esc.id);
                      setPendingAction(null);
                      setActionNotes('');
                    }}
                    className={`w-full p-4 text-left space-y-1.5 transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#EAF2FC] border-l-4 border-l-[#0E5AD6]'
                        : isUnack
                          ? 'bg-amber-50/40 hover:bg-amber-50/80'
                          : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className={`px-2 py-0.5 rounded border text-[10px] ${escalationBadgeClass(esc.status)}`}>
                        {formatEscalationStatusLabel(esc.status)}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {esc.districtName || esc.districtId} • {formatTimestamp(esc.submittedAt)}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-slate-900">
                      {esc.incidentReferenceNumber || esc.incidentId} — {esc.incidentTitle || 'Escalated Incident'}
                    </div>
                    <div className="text-[11px] text-slate-700 line-clamp-2">{esc.reason}</div>
                    <div className="text-[10px] text-slate-500 flex flex-wrap gap-2">
                      <span>{formatEscalationCategoryLabel(esc.category)}</span>
                      <span>• Submitted by {esc.submittedByName || esc.submittedBy}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          {!selectedId ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Select an escalation record on the left to inspect its incident context, timeline history, and submit a State response.
            </div>
          ) : loadingDetail || !detail ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading escalation dossier...</div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-slate-700">{detail.escalation.id}</span>
                    <span className={`px-2 py-0.5 rounded border text-[10px] ${escalationBadgeClass(detail.escalation.status)}`}>
                      {formatEscalationStatusLabel(detail.escalation.status)}
                    </span>
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900 mt-1">
                    {detail.incident?.referenceNumber || detail.escalation.incidentReferenceNumber} — {detail.incident?.title}
                  </h3>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                    <span>District: {detail.escalation.districtName || detail.escalation.districtId}</span>
                    {detail.escalation.cityName && <span>• City: {detail.escalation.cityName}</span>}
                    {detail.incident?.urgency && (
                      <span className={`px-1.5 rounded border text-[10px] uppercase ${urgencyBadgeClass(detail.incident.urgency)}`}>
                        {detail.incident.urgency}
                      </span>
                    )}
                    <span>• Lifecycle (Preserved): {formatLifecycleLabel(detail.incident?.lifecycleState)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="p-1 rounded text-slate-400 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                <div>
                  <span className="font-bold text-slate-700">Category:</span>{' '}
                  {formatEscalationCategoryLabel(detail.escalation.category)}
                </div>
                <div>
                  <span className="font-bold text-slate-700">Reason:</span> {detail.escalation.reason}
                </div>
                {detail.escalation.supportingNotes && (
                  <div>
                    <span className="font-bold text-slate-700">Supporting Info:</span>{' '}
                    {detail.escalation.supportingNotes}
                  </div>
                )}
                {detail.relatedIncidents.length > 0 && (
                  <div>
                    <span className="font-bold text-slate-700">Related Incidents:</span>{' '}
                    {detail.relatedIncidents.map(r => r.referenceNumber || r.id).join(', ')}
                  </div>
                )}
                {detail.escalation.additionalInfoRequest && (
                  <div className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-950">
                    <strong>Info Requested:</strong> {detail.escalation.additionalInfoRequest}
                    {detail.escalation.additionalInfoProvided && (
                      <div className="mt-1 text-slate-800">
                        <strong>Originating Response:</strong> {detail.escalation.additionalInfoProvided}
                      </div>
                    )}
                  </div>
                )}
                {detail.escalation.districtResponse && (
                  <div className="p-2 rounded bg-emerald-50 border border-emerald-200 text-emerald-950">
                    <strong>Official Response:</strong> {detail.escalation.districtResponse}
                  </div>
                )}
              </div>

              {/* Action Controls ONLY for District->State Escalations */}
              {detail.escalation.authorityLevel === 'district' ? (
                <div className="p-3 rounded-xl border border-sky-200 bg-sky-50 text-sky-900 flex items-start gap-2 text-[11px]">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-sky-700" />
                  <span>
                    This is a City-to-District escalation under District Command authority. State Portal shows it read-only to avoid interfering with District escalation operations.
                  </span>
                </div>
              ) : detail.escalation.status !== 'closed' && detail.escalation.status !== 'dismissed' ? (
                <div className="space-y-3 border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                    State Command Escalation Actions
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {RESPONSE_ACTIONS.map(act => (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => {
                          setPendingAction(pendingAction === act.id ? null : act.id);
                          setErrorMsg(null);
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                          pendingAction === act.id
                            ? act.tone
                            : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>

                  {pendingAction && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-300 space-y-2.5">
                      <div className="font-bold text-slate-900">
                        Confirm Action: {RESPONSE_ACTIONS.find(a => a.id === pendingAction)?.label}
                      </div>
                      <textarea
                        rows={2}
                        value={actionNotes}
                        onChange={e => setActionNotes(e.target.value)}
                        placeholder={
                          pendingAction === 'request_info'
                            ? 'Required: Specify what additional district report or resource detail is needed...'
                            : pendingAction === 'decline_assistance'
                              ? 'Required: Operational rationale for declining state assistance...'
                              : 'State coordination response, reserve unit instructions, or remarks...'
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingAction(null)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleConfirmResponse}
                          className="px-3.5 py-1.5 rounded-lg bg-[#0B1C3D] text-white font-bold hover:bg-[#1557A6] inline-flex items-center gap-1.5"
                        >
                          {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Confirm &amp; Record
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Escalation History Timeline */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  Escalation Audit Timeline ({detail.timeline.length})
                </div>
                <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {detail.timeline.length === 0 ? (
                    <div className="p-3 text-slate-500">No escalation timeline entries recorded yet.</div>
                  ) : (
                    detail.timeline.map(t => (
                      <div key={t.id} className="p-2.5 text-[11px] space-y-0.5">
                        <div className="font-semibold text-slate-900">{t.summary}</div>
                        <div className="text-slate-500 font-mono">
                          {t.actorName || t.actorId || 'System'} • {formatTimestamp(t.occurredAt)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
