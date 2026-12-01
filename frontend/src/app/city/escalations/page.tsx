'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  WifiOff,
  X
} from 'lucide-react';
import type { EscalationCategory, IncidentEscalationRecord } from '../../../types';
import { useAuth } from '../../../context/AuthContext';
import { hasPermission } from '../../../auth/permissions';
import { useCityPortal } from '../../../components/city/CityPortalContext';
import {
  AttentionCandidate,
  CityEscalationsOverviewResponse,
  CityPortalApiError,
  CityPortalService,
  EnrichedIncidentRecord
} from '../../../services/city/CityPortalService';
import {
  confidenceBadgeClass,
  escalationBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatDurationMs,
  formatEscalationCategoryLabel,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatRelativeAge,
  formatTimestamp,
  urgencyBadgeClass
} from '../../../components/city/cityStatusFormatters';

const ESCALATION_CATEGORIES: EscalationCategory[] = [
  'capacity_exceeded',
  'unresponsive_resources',
  'critical_oversight',
  'multi_location',
  'major_disaster',
  'cross_jurisdiction',
  'acknowledgement_delay',
  'other'
];

type EscalationStatusTab =
  | 'all'
  | 'awaiting_district'
  | 'info_requested'
  | 'acknowledged_active'
  | 'closed_resolved';

export default function CityEscalationsPage() {
  const { token, logout } = useAuth();
  const { authoritativeUser, city, socketState, subscribeCityEvent } = useCityPortal();

  const canManageEscalations =
    hasPermission(authoritativeUser?.role, 'incidents:manage_status') &&
    authoritativeUser?.role !== 'officer';

  const [data, setData] = useState<CityEscalationsOverviewResponse | null>(null);
  const [activeIncidents, setActiveIncidents] = useState<EnrichedIncidentRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [statusTab, setStatusTab] = useState<EscalationStatusTab>('all');

  // Escalation Submission Modal state
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [targetIncidentId, setTargetIncidentId] = useState<string>('');
  const [category, setCategory] = useState<EscalationCategory>('capacity_exceeded');
  const [reason, setReason] = useState<string>('');
  const [supportingNotes, setSupportingNotes] = useState<string>('');
  const [relatedIncidentIds, setRelatedIncidentIds] = useState<string[]>([]);
  const [confirmSubmit, setConfirmSubmit] = useState<boolean>(false);
  const [submittingEsc, setSubmittingEsc] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Attention Decision state (dismiss / defer)
  const [decisionCandidate, setDecisionCandidate] = useState<{
    incidentId: string;
    referenceNumber: string;
    indicatorCode: string;
    decision: 'dismissed' | 'deferred';
  } | null>(null);
  const [decisionReason, setDecisionReason] = useState<string>('');
  const [deferMinutes, setDeferMinutes] = useState<number>(60);
  const [submittingDecision, setSubmittingDecision] = useState<boolean>(false);

  // Additional info reply state
  const [infoTarget, setInfoTarget] = useState<IncidentEscalationRecord | null>(null);
  const [infoText, setInfoText] = useState<string>('');
  const [submittingInfo, setSubmittingInfo] = useState<boolean>(false);

  const prevSocketRef = useRef(socketState);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryAppliedRef = useRef(false);

  const loadData = useCallback(
    async (opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!token) return;
      if (!opts?.silent) setRefreshing(true);
      try {
        const [escRes, incRes] = await Promise.all([
          CityPortalService.fetchCityEscalations(token, {}, opts?.signal),
          CityPortalService.fetchCityIncidentsPaginated(
            token,
            { view: 'active', sort: 'urgency', page: 1, pageSize: 50 },
            opts?.signal
          )
        ]);
        if (opts?.signal?.aborted) return;
        setData(escRes);
        setActiveIncidents(incRes.items || []);
        setLoadError(null);
      } catch (err) {
        if (opts?.signal?.aborted) return;
        if (err instanceof CityPortalApiError && err.isAuthError) {
          logout();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Failed to load escalation management workspace.');
      } finally {
        if (!opts?.signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token, logout]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadData({ signal: ctrl.signal });
    return () => ctrl.abort();
  }, [loadData]);

  // Honor optional ?incidentId= query parameter from Incident Workspace
  useEffect(() => {
    if (queryAppliedRef.current || loading || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const incId = params.get('incidentId');
    if (incId && canManageEscalations) {
      queryAppliedRef.current = true;
      setTargetIncidentId(incId);
      setModalOpen(true);
    }
  }, [loading, canManageEscalations]);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      loadData({ silent: true });
    }, 300);
  }, [loadData]);

  useEffect(() => {
    const events = [
      'escalation:created',
      'escalation:updated',
      'incident:updated',
      'incident:acknowledged',
      'assignment:created',
      'assignment:updated',
      'timeline:updated',
      'city:settings_updated'
    ];
    const unsubs = events.map(ev => subscribeCityEvent(ev, () => scheduleRefresh()));
    return () => {
      unsubs.forEach(fn => fn());
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [subscribeCityEvent, scheduleRefresh]);

  useEffect(() => {
    if (prevSocketRef.current !== 'connected' && socketState === 'connected') {
      loadData({ silent: true });
    }
    prevSocketRef.current = socketState;
  }, [socketState, loadData]);

  const escalations = data?.escalations || [];
  const candidates = data?.attentionCandidates || [];

  const tabCounts = useMemo(() => {
    const awaiting = escalations.filter(e =>
      ['created', 'submitted', 'received'].includes(e.status)
    ).length;
    const infoReq = escalations.filter(e => e.status === 'additional_info_requested').length;
    const ackActive = escalations.filter(e =>
      ['acknowledged', 'under_review', 'assistance_approved', 'assistance_provided'].includes(e.status)
    ).length;
    const closedResolved = escalations.filter(e =>
      ['resolved', 'closed', 'dismissed'].includes(e.status)
    ).length;
    return {
      all: escalations.length,
      awaiting,
      infoReq,
      ackActive,
      closedResolved
    };
  }, [escalations]);

  const filteredEscalations = useMemo(() => {
    switch (statusTab) {
      case 'awaiting_district':
        return escalations.filter(e => ['created', 'submitted', 'received'].includes(e.status));
      case 'info_requested':
        return escalations.filter(e => e.status === 'additional_info_requested');
      case 'acknowledged_active':
        return escalations.filter(e =>
          ['acknowledged', 'under_review', 'assistance_approved', 'assistance_provided'].includes(e.status)
        );
      case 'closed_resolved':
        return escalations.filter(e => ['resolved', 'closed', 'dismissed'].includes(e.status));
      default:
        return escalations;
    }
  }, [escalations, statusTab]);

  const selectedReviewIncident = useMemo(
    () => activeIncidents.find(i => i.id === targetIncidentId) || null,
    [activeIncidents, targetIncidentId]
  );

  const openReviewModalForCandidate = (candidate?: AttentionCandidate) => {
    setTargetIncidentId(candidate?.incidentId || activeIncidents[0]?.id || '');
    if (candidate?.indicators.some(ind => ind.code === 'unassigned_active' || ind.code === 'all_responders_unavailable')) {
      setCategory('capacity_exceeded');
    } else if (candidate?.indicators.some(ind => ind.code === 'critical_unacknowledged')) {
      setCategory('critical_oversight');
    } else if (candidate?.indicators.some(ind => ind.code === 'ack_delay_exceeded')) {
      setCategory('acknowledgement_delay');
    } else {
      setCategory('capacity_exceeded');
    }
    setReason(
      candidate
        ? candidate.indicators.map(i => `${i.label}: ${i.detail}`).join('; ')
        : ''
    );
    setSupportingNotes('');
    setRelatedIncidentIds([]);
    setConfirmSubmit(false);
    setModalError(null);
    setModalOpen(true);
  };

  const handleConfirmEscalationSubmit = async () => {
    if (!token || !targetIncidentId) return;
    setSubmittingEsc(true);
    setModalError(null);
    try {
      await CityPortalService.submitCityEscalation(token, {
        incidentId: targetIncidentId,
        category,
        reason: reason.trim(),
        supportingNotes: supportingNotes.trim() || undefined,
        relatedIncidentIds
      });
      setModalOpen(false);
      await loadData({ silent: true });
    } catch (err) {
      setModalError(err instanceof CityPortalApiError ? err.message : 'Failed to submit escalation.');
      setConfirmSubmit(false);
    } finally {
      setSubmittingEsc(false);
    }
  };

  const handleSubmitDecision = async () => {
    if (!token || !decisionCandidate || !decisionReason.trim()) return;
    setSubmittingDecision(true);
    try {
      await CityPortalService.recordAttentionDecision(token, {
        incidentId: decisionCandidate.incidentId,
        indicatorCode: decisionCandidate.indicatorCode,
        decision: decisionCandidate.decision,
        reason: decisionReason.trim(),
        deferMinutes: decisionCandidate.decision === 'deferred' ? deferMinutes : undefined
      });
      setDecisionCandidate(null);
      setDecisionReason('');
      await loadData({ silent: true });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to record attention decision.');
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleProvideInfoSubmit = async () => {
    if (!token || !infoTarget || !infoText.trim()) return;
    setSubmittingInfo(true);
    try {
      await CityPortalService.provideEscalationInfo(token, infoTarget.id, infoText.trim());
      setInfoTarget(null);
      setInfoText('');
      await loadData({ silent: true });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to send additional information.');
    } finally {
      setSubmittingInfo(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700" />
            <h1 className="text-base font-bold text-slate-900">City Escalation Management</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Parent Authority: <span className="font-semibold text-slate-700">{data?.parentAuthority.districtName || city?.districtName || city?.districtId}</span>{' '}
            — Escalations preserve City ownership and active assignments without closing the incident
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadData()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canManageEscalations && (
            <button
              type="button"
              onClick={() => openReviewModalForCandidate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-amber-700 text-xs font-semibold text-white hover:bg-amber-800 shadow-sm"
            >
              <Send className="w-3.5 h-3.5" />
              Initiate City-to-District Escalation
            </button>
          )}
        </div>
      </div>

      {/* Banners */}
      {socketState !== 'connected' && (
        <div className="px-4 py-2.5 rounded border border-amber-300 bg-amber-50 text-xs text-amber-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
            <span>Socket transport is {socketState}. Escalation statuses will resync on reconnect.</span>
          </div>
          <button
            type="button"
            onClick={() => loadData()}
            className="px-2.5 py-1 rounded border border-amber-400 bg-white text-[11px] font-semibold"
          >
            Sync REST
          </button>
        </div>
      )}

      {loadError && (
        <div className="px-4 py-3 rounded border border-red-200 bg-red-50 text-xs text-red-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button type="button" onClick={() => loadData()} className="underline font-semibold">
            Retry
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Attention Flags
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{candidates.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Grounded flags requiring operator review (not auto-escalated)
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Awaiting District Ack
          </div>
          <div className="mt-1 text-2xl font-bold text-amber-800">{tabCounts.awaiting}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Submitted to {data?.parentAuthority.districtId || 'Parent District'} without District ack yet
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Info Requested / Active Assist
          </div>
          <div className="mt-1 text-2xl font-bold text-sky-800">
            {tabCounts.infoReq + tabCounts.ackActive}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {tabCounts.infoReq} awaiting City clarification • {tabCounts.ackActive} acknowledged
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Threshold Policy
          </div>
          <div className="mt-1 text-xs font-semibold text-slate-800">
            {data?.thresholdPolicy.thresholdsConfigured
              ? [
                  data.thresholdPolicy.ackDelayThresholdMin
                    ? `Ack: ${data.thresholdPolicy.ackDelayThresholdMin}m`
                    : null,
                  data.thresholdPolicy.verificationDelayThresholdMin
                    ? `Verify: ${data.thresholdPolicy.verificationDelayThresholdMin}m`
                    : null,
                  data.thresholdPolicy.assignmentAckThresholdMin
                    ? `Unit Ack: ${data.thresholdPolicy.assignmentAckThresholdMin}m`
                    : null
                ]
                  .filter(Boolean)
                  .join(' • ')
              : 'No delay thresholds configured'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Configurable in{' '}
            <Link href="/city/settings" className="text-sky-700 hover:underline font-medium">
              City Settings
            </Link>
          </div>
        </div>
      </div>

      {/* Section 1: Grounded Operational Attention Queue */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              Incidents Flagged for Operational Attention
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Flags reflect live assignment, acknowledgement, and configured threshold state — never auto-escalated without explicit human review
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Evaluating operational indicators...</div>
        ) : candidates.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 space-y-1">
            <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
            <div className="font-semibold text-slate-800">No active incidents currently trigger attention flags</div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {candidates.map(cand => (
              <div key={cand.incidentId} className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Link
                      href={`/city/incidents/${cand.incidentId}`}
                      className="font-mono text-xs font-bold text-sky-800 hover:underline"
                    >
                      {cand.referenceNumber}
                    </Link>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] uppercase ${urgencyBadgeClass(cand.urgency)}`}>
                      {cand.urgency}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] ${confidenceBadgeClass(cand.confidence, cand.lifecycleState)}`}>
                      {formatConfidenceLabel(cand.confidence)}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Age: {formatDurationMs(cand.ageMs)} • {formatLifecycleLabel(cand.lifecycleState)}
                    </span>
                  </div>

                  <div className="text-xs font-semibold text-slate-900">{cand.title}</div>

                  <div className="flex flex-wrap gap-1.5">
                    {cand.indicators.map(ind => (
                      <span
                        key={ind.code}
                        title={ind.detail}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-[11px] text-amber-900"
                      >
                        <Info className="w-3 h-3 text-amber-700 shrink-0" />
                        <span>{ind.label}</span>
                      </span>
                    ))}
                  </div>

                  {cand.recentDecision && (
                    <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-1 inline-block">
                      Operator {cand.recentDecision.decision} by {cand.recentDecision.decidedByName || 'Supervisor'}:{' '}
                      &ldquo;{cand.recentDecision.reason}&rdquo; ({formatRelativeAge(cand.recentDecision.decidedAt)})
                    </div>
                  )}
                </div>

                {canManageEscalations && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!cand.hasActiveEscalation && (
                      <button
                        type="button"
                        onClick={() => openReviewModalForCandidate(cand)}
                        className="px-3 py-1.5 rounded bg-amber-700 text-xs font-semibold text-white hover:bg-amber-800"
                      >
                        Review &amp; Escalate
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setDecisionCandidate({
                          incidentId: cand.incidentId,
                          referenceNumber: cand.referenceNumber,
                          indicatorCode: cand.indicators[0]?.code || 'general',
                          decision: 'deferred'
                        });
                        setDecisionReason('');
                      }}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Defer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDecisionCandidate({
                          incidentId: cand.incidentId,
                          referenceNumber: cand.referenceNumber,
                          indicatorCode: cand.indicators[0]?.code || 'general',
                          decision: 'dismissed'
                        });
                        setDecisionReason('');
                      }}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Dismiss Flag
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Submitted & Tracked City Escalations */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-sky-700" />
              Submitted City-to-District Escalations
            </h2>
            <span className="text-[11px] text-slate-500">
              District acknowledgement is recorded strictly from parent authority responses
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: `All (${tabCounts.all})` },
                { id: 'awaiting_district', label: `Awaiting District Ack (${tabCounts.awaiting})` },
                { id: 'info_requested', label: `Info Requested (${tabCounts.infoReq})` },
                { id: 'acknowledged_active', label: `Acknowledged / Assisting (${tabCounts.ackActive})` },
                { id: 'closed_resolved', label: `Resolved / Closed (${tabCounts.closedResolved})` }
              ] as Array<{ id: EscalationStatusTab; label: string }>
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusTab(tab.id)}
                className={`px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors ${
                  statusTab === tab.id
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Loading escalations...</div>
        ) : filteredEscalations.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No escalations match this status view yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredEscalations.map(esc => (
              <div key={esc.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`px-2 py-0.5 rounded border text-[10px] ${escalationBadgeClass(esc.status)}`}>
                        {formatEscalationStatusLabel(esc.status)}
                      </span>
                      <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-700">
                        {formatEscalationCategoryLabel(esc.category)}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">{esc.id}</span>
                    </div>
                    <div className="font-semibold text-slate-900">
                      <Link
                        href={`/city/incidents/${esc.incidentId}`}
                        className="font-mono text-sky-800 hover:underline inline-flex items-center gap-1"
                      >
                        {esc.incidentReferenceNumber || esc.incidentId}
                        <ArrowUpRight className="w-3 h-3" />
                      </Link>{' '}
                      — {esc.incidentTitle || 'Linked Incident'}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 text-left sm:text-right shrink-0">
                    <div>Submitted {formatTimestamp(esc.submittedAt)}</div>
                    <div>
                      Target Authority: <span className="font-mono font-semibold">{esc.districtId}</span>
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded border border-slate-200 bg-slate-50 space-y-1">
                  <div>
                    <span className="font-semibold text-slate-700">Escalation Reason:</span> {esc.reason}
                  </div>
                  {esc.supportingNotes && (
                    <div className="text-slate-600">
                      <span className="font-semibold text-slate-700">Supporting Context:</span> {esc.supportingNotes}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-500 pt-1 flex flex-wrap gap-4">
                    <span>Submitted by: {esc.submittedByName || esc.submittedBy}</span>
                    <span>
                      Acknowledgement:{' '}
                      {esc.acknowledgedAt
                        ? `${formatTimestamp(esc.acknowledgedAt)} by ${esc.acknowledgedByName || esc.acknowledgedBy}`
                        : 'Pending District response'}
                    </span>
                    <span>
                      Incident State (Preserved): {formatLifecycleLabel(esc.incidentLifecycleState)}
                    </span>
                  </div>
                </div>

                {esc.additionalInfoRequest && (
                  <div className="p-3 rounded border border-red-200 bg-red-50 text-red-900 space-y-1.5">
                    <div className="font-semibold">
                      District Requested Additional Info: {esc.additionalInfoRequest}
                    </div>
                    {esc.additionalInfoProvided ? (
                      <div className="text-xs text-slate-800 bg-white border border-red-100 rounded p-2">
                        <span className="font-semibold">City Reply:</span> {esc.additionalInfoProvided}
                      </div>
                    ) : (
                      canManageEscalations &&
                      esc.status === 'additional_info_requested' && (
                        <button
                          type="button"
                          onClick={() => {
                            setInfoTarget(esc);
                            setInfoText('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-red-700 text-white text-[11px] font-semibold hover:bg-red-800"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                          Provide Clarification to District
                        </button>
                      )
                    )}
                  </div>
                )}

                {esc.districtResponse && (
                  <div className="p-2.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-950 text-xs">
                    <span className="font-semibold">District Response:</span> {esc.districtResponse}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modal 1: Escalation Review & Explicit Confirmation */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Submit City Escalation"
        >
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Escalation Review &amp; District Submission
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Receiving Authority: {data?.parentAuthority.districtName || city?.districtId} (Authoritative Parent District)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded text-slate-500 hover:bg-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {modalError && (
                <div className="p-3 rounded border border-red-200 bg-red-50 text-red-800">
                  {modalError}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                  1. Select Active Incident
                </label>
                <select
                  value={targetIncidentId}
                  onChange={e => {
                    setTargetIncidentId(e.target.value);
                    setConfirmSubmit(false);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white text-slate-900"
                >
                  {activeIncidents.length === 0 ? (
                    <option value="">No active incidents available</option>
                  ) : (
                    activeIncidents.map(inc => (
                      <option key={inc.id} value={inc.id}>
                        {inc.referenceNumber || inc.id} — {inc.title} [{formatLifecycleLabel(inc.lifecycleState)}]
                      </option>
                    ))
                  )}
                </select>
              </div>

              {selectedReviewIncident && (
                <div className="p-3 rounded border border-slate-200 bg-slate-50 grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-500">Reference:</span>{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      {selectedReviewIncident.referenceNumber}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Category / Urgency:</span>{' '}
                    <span className="font-semibold text-slate-900">
                      {selectedReviewIncident.category || 'Uncategorized'} • {selectedReviewIncident.urgency}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Verification:</span>{' '}
                    <span>{formatConfidenceLabel(selectedReviewIncident.confidence)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Station / Jurisdiction:</span>{' '}
                    <span>{selectedReviewIncident.policeStationName || city?.name}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Location:</span>{' '}
                    <span>
                      {formatCoordsOrUnavailable(selectedReviewIncident.locationLat, selectedReviewIncident.locationLng)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Active Assignments:</span>{' '}
                    <span>
                      {selectedReviewIncident.activeAssignmentCount} active ({selectedReviewIncident.assignmentCount} total)
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                  2. Escalation Category
                </label>
                <select
                  value={category}
                  onChange={e => setCategory(e.target.value as EscalationCategory)}
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  {ESCALATION_CATEGORIES.map(cat => (
                    <option key={cat} value={cat}>
                      {formatEscalationCategoryLabel(cat)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                  3. Escalation Reason (Required)
                </label>
                <textarea
                  rows={2}
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder="Describe why this incident requires District intervention, reserve forces, or cross-jurisdiction support..."
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                  Supporting Notes / Context
                </label>
                <textarea
                  rows={2}
                  value={supportingNotes}
                  onChange={e => setSupportingNotes(e.target.value)}
                  placeholder="Optional responder capacity details, roadblocks, or resource requests..."
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                />
              </div>

              {activeIncidents.filter(i => i.id !== targetIncidentId).length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                    Attach Related Incident References (Optional)
                  </label>
                  <div className="max-h-28 overflow-y-auto border border-slate-200 rounded p-2 space-y-1">
                    {activeIncidents
                      .filter(i => i.id !== targetIncidentId)
                      .slice(0, 12)
                      .map(rel => {
                        const checked = relatedIncidentIds.includes(rel.id);
                        return (
                          <label key={rel.id} className="flex items-center gap-2 text-[11px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={e => {
                                setRelatedIncidentIds(prev =>
                                  e.target.checked ? [...prev, rel.id] : prev.filter(x => x !== rel.id)
                                );
                              }}
                            />
                            <span className="font-mono font-semibold">{rel.referenceNumber}</span>
                            <span className="truncate text-slate-600">{rel.title}</span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}

              {confirmSubmit && selectedReviewIncident && (
                <div className="p-3.5 rounded border-2 border-amber-600 bg-amber-50 space-y-1">
                  <div className="font-bold text-amber-950">
                    Confirm City-to-District Escalation
                  </div>
                  <div className="text-slate-800">
                    Incident <span className="font-mono font-semibold">{selectedReviewIncident.referenceNumber}</span> stays active in{' '}
                    <span className="font-semibold">{city?.name}</span> with all current assignments preserved. Parent District{' '}
                    <span className="font-mono font-semibold">{data?.parentAuthority.districtId}</span> will receive this escalation request immediately.
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              {!confirmSubmit ? (
                <button
                  type="button"
                  disabled={!targetIncidentId || !reason.trim()}
                  onClick={() => setConfirmSubmit(true)}
                  className="px-4 py-2 rounded bg-amber-700 text-xs font-semibold text-white hover:bg-amber-800 disabled:bg-slate-300"
                >
                  Review &amp; Confirm
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submittingEsc}
                  onClick={handleConfirmEscalationSubmit}
                  className="px-4 py-2 rounded bg-emerald-700 text-xs font-semibold text-white hover:bg-emerald-800 inline-flex items-center gap-1.5"
                >
                  {submittingEsc ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Submit Escalation Now
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Dismiss / Defer Attention Decision */}
      {decisionCandidate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              {decisionCandidate.decision === 'deferred' ? 'Defer Operational Flag' : 'Dismiss Operational Flag'}
            </h3>
            <p className="text-slate-600">
              Recording oversight decision for <span className="font-mono font-semibold">{decisionCandidate.referenceNumber}</span>. This action is audited in the incident timeline.
            </p>
            {decisionCandidate.decision === 'deferred' && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Defer Duration (Minutes)</label>
                <select
                  value={deferMinutes}
                  onChange={e => setDeferMinutes(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value={15}>15 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={60}>60 minutes</option>
                  <option value={180}>3 hours</option>
                </select>
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Operator Justification (Required)</label>
              <textarea
                rows={2}
                value={decisionReason}
                onChange={e => setDecisionReason(e.target.value)}
                placeholder="e.g., Station patrol already verbally confirmed arrival en route"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDecisionCandidate(null)}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingDecision || !decisionReason.trim()}
                onClick={handleSubmitDecision}
                className="px-3.5 py-1.5 rounded bg-slate-900 text-white font-semibold disabled:bg-slate-300"
              >
                {submittingDecision ? 'Recording...' : 'Record Decision'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Provide Additional Info */}
      {infoTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900">Respond to District Information Request</h3>
            <p className="text-slate-700 bg-red-50 border border-red-200 rounded p-2.5">
              Requested: {infoTarget.additionalInfoRequest}
            </p>
            <textarea
              rows={3}
              value={infoText}
              onChange={e => setInfoText(e.target.value)}
              placeholder="Provide updated situation report, unit counts, or verification evidence summary..."
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInfoTarget(null)}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingInfo || !infoText.trim()}
                onClick={handleProvideInfoSubmit}
                className="px-3.5 py-1.5 rounded bg-sky-700 text-white font-semibold disabled:bg-slate-300"
              >
                {submittingInfo ? 'Sending...' : 'Send Clarification'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
