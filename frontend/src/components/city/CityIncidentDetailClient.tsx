'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  CheckCheck,
  CheckCircle2,
  Clock,
  GitMerge,
  Info,
  MapPin,
  RefreshCw,
  ShieldAlert,
  WifiOff
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hasPermission } from '../../auth/permissions';
import { useCityPortal } from './CityPortalContext';
import {
  CityPortalApiError,
  CityPortalService,
  IncidentDetailResponse
} from '../../services/city/CityPortalService';
import {
  confidenceBadgeClass,
  deliveryBadgeClass,
  escalationBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatDeliveryLabel,
  formatEscalationCategoryLabel,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatSourceLabel,
  formatTimestamp,
  urgencyBadgeClass
} from './cityStatusFormatters';
import { IncidentEventsPanel } from './workspace/IncidentEventsPanel';
import { IncidentVerificationPanel } from './workspace/IncidentVerificationPanel';
import { IncidentMergeModal } from './workspace/IncidentMergeModal';
import { IncidentDispatchAndEvidencePanel } from './workspace/IncidentDispatchAndEvidencePanel';

const HUMAN_ACTOR_ROLES = new Set([
  'state_admin',
  'dispatcher',
  'city_commander',
  'city_dispatcher',
  'station_commander',
  'officer'
]);

export const CityIncidentDetailClient: React.FC = () => {
  const params = useParams();
  const router = useRouter();
  const { token, logout } = useAuth();
  const { authoritativeUser, city, socketState, subscribeCityEvent } = useCityPortal();

  const rawParamId = typeof params?.id === 'string' ? decodeURIComponent(params.id) : '';
  const [resolvedId, setResolvedId] = useState<string>(() =>
    rawParamId && rawParamId !== 'placeholder' ? rawParamId : ''
  );

  useEffect(() => {
    if (rawParamId && rawParamId !== 'placeholder') {
      setResolvedId(rawParamId);
    } else if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('id');
      if (q) {
        setResolvedId(q);
      } else {
        const m = window.location.pathname.match(/^\/city\/incidents\/([^/?#]+)\/?$/);
        if (m?.[1]) {
          const seg = decodeURIComponent(m[1]);
          if (seg && seg !== 'placeholder') setResolvedId(seg);
        }
      }
    }
  }, [rawParamId]);

  const [detail, setDetail] = useState<IncidentDetailResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [concurrentNotice, setConcurrentNotice] = useState<string | null>(null);

  // Lifecycle modal state
  const [pendingLifecycleTarget, setPendingLifecycleTarget] = useState<string | null>(null);
  const [lifecycleNotes, setLifecycleNotes] = useState<string>('');
  const [busyLifecycle, setBusyLifecycle] = useState<boolean>(false);

  // Merge modal
  const [showMergeModal, setShowMergeModal] = useState<boolean>(false);

  // Timeline order + incremental slice
  const [timelineOrder, setTimelineOrder] = useState<'asc' | 'desc'>('desc');
  const [timelineLimit, setTimelineLimit] = useState<number>(30);

  const prevSocketRef = useRef(socketState);
  const lastLoadedUpdatedAtRef = useRef<number | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canManageStatus = hasPermission(authoritativeUser?.role, 'incidents:manage_status');
  const canVerify = hasPermission(authoritativeUser?.role, 'incidents:verify');
  const canCreateIncident = hasPermission(authoritativeUser?.role, 'incidents:create');
  const canVerifyEvidence = hasPermission(authoritativeUser?.role, 'evidence:verify');

  const loadWorkspace = useCallback(
    async (opts?: { isBackground?: boolean; fromSocket?: boolean }) => {
      if (!token || !resolvedId) {
        if (!resolvedId) {
          setLoading(false);
          setErrorMessage('No incident identifier was specified in the URL.');
        }
        return;
      }

      if (!opts?.isBackground && !detail) setLoading(true);
      else setRefreshing(true);

      setErrorMessage(null);
      setErrorStatus(null);

      try {
        const res = await CityPortalService.fetchIncidentDetails(token, resolvedId);
        if (
          opts?.fromSocket &&
          lastLoadedUpdatedAtRef.current &&
          res.incident.updatedAt &&
          res.incident.updatedAt > lastLoadedUpdatedAtRef.current
        ) {
          setConcurrentNotice(
            'Incident updated live by another operator or incoming report — workspace refreshed.'
          );
        }
        lastLoadedUpdatedAtRef.current = res.incident.updatedAt || res.incident.timestamp;
        setDetail(res);
      } catch (err: unknown) {
        if (err instanceof CityPortalApiError) {
          if (err.isAuthError) {
            await logout();
            return;
          }
          setErrorStatus(err.status);
          setErrorMessage(err.message);
        } else {
          setErrorMessage(err instanceof Error ? err.message : 'Unable to load incident workspace.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, resolvedId, detail, logout]
  );

  useEffect(() => {
    if (token && resolvedId) {
      void loadWorkspace({ isBackground: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, resolvedId]);

  useEffect(() => {
    const prev = prevSocketRef.current;
    prevSocketRef.current = socketState;
    if (prev !== 'connected' && socketState === 'connected' && resolvedId && token) {
      void loadWorkspace({ isBackground: true });
    }
  }, [socketState, resolvedId, token, loadWorkspace]);

  // Scoped Socket.IO listener filtered strictly to this incidentId & cityId
  useEffect(() => {
    if (!city?.id || !token || !resolvedId) return;

    const handleSocketUpdate = (payload: any) => {
      const targetIncId =
        payload?.incidentId ??
        payload?.incident?.id ??
        payload?.event?.incidentId ??
        payload?.assignment?.incidentId ??
        null;
      if (targetIncId && targetIncId !== resolvedId) return;

      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        void loadWorkspace({ isBackground: true, fromSocket: true });
      }, 200);
    };

    const unsubs = [
      'event:received',
      'event:updated',
      'incident:acknowledged',
      'verification:updated',
      'assignment:created',
      'assignment:updated',
      'timeline:updated',
      'incident:updated',
      'escalation:created',
      'escalation:updated'
    ].map(ev => subscribeCityEvent(ev, handleSocketUpdate));

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      unsubs.forEach(u => u());
    };
  }, [city?.id, token, resolvedId, subscribeCityEvent, loadWorkspace]);

  const handleAcknowledge = async () => {
    if (!token || !detail || !canManageStatus) return;
    setBusyLifecycle(true);
    try {
      await CityPortalService.acknowledgeIncident(
        token,
        detail.incident.id,
        'Acknowledged inside Unified Incident Workspace'
      );
      setToast('Operator acknowledgement recorded (incident remains unverified until verified).');
      await loadWorkspace({ isBackground: true });
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Acknowledgement failed.');
    } finally {
      setBusyLifecycle(false);
    }
  };

  const confirmLifecycleTransition = async () => {
    if (!token || !detail || !pendingLifecycleTarget) return;
    setBusyLifecycle(true);
    try {
      await CityPortalService.transitionIncidentLifecycle(token, detail.incident.id, {
        lifecycleState: pendingLifecycleTarget,
        notes: lifecycleNotes.trim() || undefined
      });
      setToast(`Lifecycle updated to ${formatLifecycleLabel(pendingLifecycleTarget)}.`);
      setPendingLifecycleTarget(null);
      setLifecycleNotes('');
      await loadWorkspace({ isBackground: true });
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Lifecycle transition rejected.');
    } finally {
      setBusyLifecycle(false);
    }
  };

  if (loading && !detail) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
        Loading unified incident workspace...
      </div>
    );
  }

  if (errorStatus === 404 || errorStatus === 403 || (!detail && errorMessage)) {
    return (
      <div className="bg-white border border-red-200 rounded-lg p-6 max-w-xl mx-auto space-y-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          <div>
            <h1 className="text-base font-bold text-slate-900">
              {errorStatus === 403
                ? 'Access Denied — Outside Authorised City Scope'
                : errorStatus === 404
                  ? 'Incident Not Found'
                  : 'Unable to Open Incident Workspace'}
            </h1>
            <p className="text-xs text-slate-600 mt-1">{errorMessage}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link
            href="/city/incidents"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 text-white text-xs font-semibold"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Incident Queue
          </Link>
          {errorStatus !== 403 && errorStatus !== 404 && (
            <button
              type="button"
              onClick={() => void loadWorkspace({ isBackground: false })}
              className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!detail || !token) return null;

  const { incident, events, assignments, verifications, timeline, mergedChildren, mergedIntoReferenceNumber, allowedTransitions, evidence, evidenceAuthorized } = detail;
  const effUrgency = incident.urgency || (incident.priority === 'P1' ? 'critical' : 'medium');
  const earliestEvent = events.length > 0 ? events[events.length - 1] : null;
  const isDisconnected = socketState === 'disconnected' || socketState === 'forced_offline';

  const sortedTimeline =
    timelineOrder === 'desc' ? [...timeline].reverse() : [...timeline];
  const visibleTimeline = sortedTimeline.slice(0, timelineLimit);

  return (
    <div className="space-y-5">
      {/* Top Breadcrumb & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/city/incidents"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Incident Queue
        </Link>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => {
              setConcurrentNotice(null);
              void loadWorkspace({ isBackground: true });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canManageStatus && !incident.mergedIntoIncidentId && incident.lifecycleState !== 'closed' && (
            <button
              type="button"
              onClick={() => setShowMergeModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-purple-300 bg-purple-50 text-xs font-semibold text-purple-900 hover:bg-purple-100 cursor-pointer"
            >
              <GitMerge className="w-3.5 h-3.5" />
              Merge Duplicate
            </button>
          )}
        </div>
      </div>

      {/* Status / Concurrent / Error Banners */}
      {isDisconnected && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-900">
          <span className="inline-flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
            Real-time connection interrupted. Refresh via REST before performing consequential changes.
          </span>
          <button
            type="button"
            onClick={() => void loadWorkspace({ isBackground: true })}
            className="px-2.5 py-1 rounded border border-amber-300 bg-white font-semibold cursor-pointer"
          >
            Sync Now
          </button>
        </div>
      )}

      {concurrentNotice && (
        <div className="bg-sky-50 border border-sky-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-sky-900">
          <span className="inline-flex items-center gap-2">
            <Info className="w-4 h-4 text-sky-700" />
            {concurrentNotice}
          </span>
          <button
            type="button"
            onClick={() => setConcurrentNotice(null)}
            className="font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {toast && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-emerald-900">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            {toast}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-red-900">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-700" />
            {errorMessage}
          </span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Merged-Out / Merged-In Traceability Banners */}
      {incident.mergedIntoIncidentId && (
        <div className="bg-purple-50 border border-purple-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-purple-950">
          <div>
            <strong>Merged Duplicate Record:</strong> This incident was consolidated into surviving incident{' '}
            <span className="font-mono font-bold">
              {mergedIntoReferenceNumber || incident.mergedIntoIncidentId}
            </span>
            . Historical timeline & verification records remain intact.
          </div>
          <Link
            href={`/city/incidents/${encodeURIComponent(incident.mergedIntoIncidentId)}`}
            className="px-3 py-1.5 rounded bg-purple-700 text-white font-semibold hover:bg-purple-800 shrink-0 self-start sm:self-auto"
          >
            Open Surviving Incident →
          </Link>
        </div>
      )}

      {mergedChildren.length > 0 && (
        <div className="bg-purple-50/70 border border-purple-200 rounded-lg px-4 py-2.5 text-xs text-purple-950 flex flex-wrap items-center gap-2">
          <span className="font-semibold">Merged-In Duplicate Records ({mergedChildren.length}):</span>
          {mergedChildren.map(child => (
            <Link
              key={child.id}
              href={`/city/incidents/${encodeURIComponent(child.id)}`}
              className="px-2 py-0.5 rounded bg-white border border-purple-200 font-mono hover:bg-purple-100"
            >
              {child.referenceNumber || child.id}
            </Link>
          ))}
        </div>
      )}

      {/* Part C.A: Incident Header */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`px-2 py-0.5 rounded border text-xs uppercase font-mono ${urgencyBadgeClass(effUrgency)}`}>
                {effUrgency}
              </span>
              <span className="font-mono text-sm font-bold text-slate-900">
                {incident.referenceNumber || incident.id}
              </span>
              {incident.category && (
                <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-xs font-mono text-slate-700">
                  {incident.category}
                </span>
              )}
              <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-900">
                {formatLifecycleLabel(incident.lifecycleState)}
              </span>
              <span
                className={`px-2 py-0.5 rounded border text-xs ${confidenceBadgeClass(
                  incident.confidence,
                  incident.lifecycleState
                )}`}
              >
                {formatConfidenceLabel(incident.confidence)}
              </span>
            </div>
            <h1 className="text-lg font-bold text-slate-900">{incident.title}</h1>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>
                Jurisdiction: <strong className="text-slate-800">{incident.cityName || city?.name || incident.districtId}</strong>
              </span>
              <span>
                Station:{' '}
                <strong className="text-slate-800">{incident.policeStationName || 'Unresolved'}</strong>
              </span>
              <span className="font-mono">Rx: {formatTimestamp(incident.timestamp)}</span>
              <span className="font-mono">Upd: {formatTimestamp(incident.updatedAt)}</span>
            </div>
          </div>

          {/* Authorised Header Quick Actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canManageStatus && (
              <button
                type="button"
                disabled={Boolean(incident.operatorAcknowledgedAt) || busyLifecycle}
                onClick={() => void handleAcknowledge()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer disabled:cursor-not-allowed"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                {incident.operatorAcknowledgedAt ? 'Receipt Acknowledged' : 'Acknowledge Receipt'}
              </button>
            )}
            {canManageStatus && !incident.mergedIntoIncidentId && (
              <Link
                href={`/city/escalations?incidentId=${encodeURIComponent(incident.id)}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                Escalate to District
              </Link>
            )}
          </div>
        </div>

        {/* Part C.C: 5 Independent Operational State Dimensions */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-3 border-t border-slate-100 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="text-[10px] font-semibold uppercase text-slate-500">1. Lifecycle State</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {formatLifecycleLabel(incident.lifecycleState)}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="text-[10px] font-semibold uppercase text-slate-500">2. Urgency</div>
            <div className="font-mono font-semibold uppercase text-slate-900 mt-0.5">{effUrgency}</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="text-[10px] font-semibold uppercase text-slate-500">3. Verification</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {formatConfidenceLabel(incident.confidence)}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="text-[10px] font-semibold uppercase text-slate-500">4. Delivery Status</div>
            <div className="mt-0.5">
              <span className={`px-1.5 py-0.5 rounded border text-[11px] ${deliveryBadgeClass(incident.deliveryStatus)}`}>
                {formatDeliveryLabel(incident.deliveryStatus)}
              </span>
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="text-[10px] font-semibold uppercase text-slate-500">5. Acknowledgement</div>
            <div className="font-mono text-[11px] text-slate-800 mt-0.5">
              {incident.operatorAcknowledgedAt
                ? formatTimestamp(incident.operatorAcknowledgedAt)
                : 'Unacknowledged'}
            </div>
          </div>
        </div>

        {(detail.escalations || []).length > 0 && (
          <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs">
            <div className="font-bold text-[11px] uppercase tracking-wider text-slate-600">
              Linked City-to-District Escalation History ({detail.escalations!.length})
            </div>
            <div className="space-y-1.5">
              {detail.escalations!.map(esc => (
                <div
                  key={esc.id}
                  className="p-2.5 rounded border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`px-2 py-0.5 rounded border text-[10px] ${escalationBadgeClass(esc.status)}`}>
                      {formatEscalationStatusLabel(esc.status)}
                    </span>
                    <span className="font-semibold text-slate-900">
                      {formatEscalationCategoryLabel(esc.category)}
                    </span>
                    <span className="text-slate-600">— {esc.reason}</span>
                  </div>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {esc.acknowledgedAt
                      ? `Ack ${formatTimestamp(esc.acknowledgedAt)}`
                      : `Submitted ${formatTimestamp(esc.submittedAt)}`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Part F: Lifecycle Transitions (Strictly backend-allowed transitions, Resolved & Closed separated) */}
        {canManageStatus && allowedTransitions.length > 0 && (
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Permitted Lifecycle Transitions
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allowedTransitions.map(targetState => (
                <button
                  key={targetState}
                  type="button"
                  disabled={busyLifecycle}
                  onClick={() => {
                    setLifecycleNotes('');
                    setPendingLifecycleTarget(targetState);
                  }}
                  className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer transition-colors ${
                    targetState === 'resolved'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                      : targetState === 'closed'
                        ? 'border-slate-400 bg-slate-100 text-slate-900 hover:bg-slate-200'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Move → {formatLifecycleLabel(targetState)}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Part C.B: Summary (Distinguishing Original Event Info vs Current Incident Record) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Current Incident Summary</h2>
          <p className="text-slate-700 whitespace-pre-wrap leading-relaxed bg-slate-50 border border-slate-200 rounded p-3">
            {incident.description || 'No narrative recorded.'}
          </p>
          <dl className="grid grid-cols-2 gap-2 text-xs pt-1">
            <div>
              <dt className="text-slate-500">Coordinates</dt>
              <dd className="font-mono text-slate-900 inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-slate-400" />
                {formatCoordsOrUnavailable(incident.locationLat, incident.locationLng)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">GPS Accuracy</dt>
              <dd className="font-mono text-slate-900">
                {incident.locationAccuracy != null ? `±${Math.round(incident.locationAccuracy)}m` : 'Unavailable'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Reporter / Citizen Ref</dt>
              <dd className="font-mono text-slate-900">{incident.reporterId || 'Unavailable'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Operational Owner</dt>
              <dd className="font-mono text-slate-900">
                {incident.assigneeId || incident.policeStationName || incident.cityName || 'City Command'}
              </dd>
            </div>
          </dl>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Original Source Payload (Immutable)</h2>
          {earliestEvent ? (
            <dl className="space-y-1.5">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Initial Source</dt>
                <dd className="font-semibold text-slate-900">{formatSourceLabel(earliestEvent.sourceType)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Initial Event ID</dt>
                <dd className="font-mono text-slate-800">{earliestEvent.id}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Initial Received At</dt>
                <dd className="font-mono text-slate-800">{formatTimestamp(earliestEvent.receivedAt)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Initial Location</dt>
                <dd className="font-mono text-slate-800">
                  {formatCoordsOrUnavailable(earliestEvent.lat, earliestEvent.lng)}
                </dd>
              </div>
              <div className="pt-1">
                <dt className="text-slate-500 mb-1">Original Description / Message</dt>
                <dd className="bg-slate-50 border border-slate-200 rounded p-2.5 text-slate-700 whitespace-pre-wrap">
                  {earliestEvent.description || earliestEvent.payloadJson || 'No raw text payload attached.'}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-slate-500 py-4">
              Source Classification: <span className="font-mono">{formatSourceLabel(incident.sourceClassification)}</span>. No separate raw `events` row was recorded for this legacy record.
            </p>
          )}
        </section>
      </div>

      {/* Main Workspace Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7 space-y-5">
          <IncidentEventsPanel
            token={token}
            incidentId={incident.id}
            events={events}
            canManageStatus={canManageStatus}
            canCreateIncident={canCreateIncident}
            onRefreshNeeded={msg => {
              setToast(msg);
              void loadWorkspace({ isBackground: true });
            }}
            onError={msg => setErrorMessage(msg)}
          />

          <IncidentVerificationPanel
            token={token}
            incident={incident}
            verifications={verifications}
            canVerify={canVerify}
            onRefreshNeeded={msg => {
              setToast(msg);
              void loadWorkspace({ isBackground: true });
            }}
            onError={msg => setErrorMessage(msg)}
          />
        </div>

        <div className="xl:col-span-5 space-y-5">
          <IncidentDispatchAndEvidencePanel
            token={token}
            assignments={assignments}
            evidence={evidence}
            evidenceAuthorized={evidenceAuthorized}
            canVerifyEvidence={canVerifyEvidence}
            onRefreshNeeded={msg => {
              setToast(msg);
              void loadWorkspace({ isBackground: true });
            }}
            onError={msg => setErrorMessage(msg)}
          />

          {/* Part H: Unified Chronological Timeline */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-slate-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Unified Timeline ({timeline.length})
                </h2>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTimelineOrder(o => (o === 'desc' ? 'asc' : 'desc'))}
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {timelineOrder === 'desc' ? 'Newest First' : 'Oldest First'}
                </button>
              </div>
            </div>

            {visibleTimeline.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">No timeline entries recorded yet.</p>
            ) : (
              <ul className="space-y-2.5 border-l-2 border-slate-200 pl-3 text-xs">
                {visibleTimeline.map(tl => {
                  const isHuman = Boolean(tl.actorRole && HUMAN_ACTOR_ROLES.has(tl.actorRole));
                  return (
                    <li key={tl.id} className="space-y-0.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-slate-900">
                            {tl.eventType}
                          </span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-medium border ${
                              isHuman
                                ? 'bg-sky-50 border-sky-200 text-sky-800'
                                : 'bg-slate-100 border-slate-200 text-slate-600'
                            }`}
                          >
                            {isHuman ? 'Operator' : 'System'}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatTimestamp(tl.occurredAt)}
                        </span>
                      </div>
                      <p className="text-slate-700 leading-snug">{tl.summary}</p>
                      <div className="text-[11px] font-mono text-slate-500 flex flex-wrap gap-2">
                        {tl.actorId && <span>actor: {tl.actorName || tl.actorId}</span>}
                        {tl.eventId && <span>event: {tl.eventId}</span>}
                        {tl.assignmentId && <span>asn: {tl.assignmentId}</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {timeline.length > timelineLimit && (
              <button
                type="button"
                onClick={() => setTimelineLimit(l => l + 30)}
                className="w-full py-1.5 rounded border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Load Older Entries ({timeline.length - timelineLimit} remaining)
              </button>
            )}
          </section>
        </div>
      </div>

      {/* Lifecycle Transition Confirmation Modal */}
      {pendingLifecycleTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 shadow-lg space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              Confirm Lifecycle Transition → {formatLifecycleLabel(pendingLifecycleTarget)}
            </h3>
            <p className="text-slate-600">
              Transitioning{' '}
              <span className="font-mono font-semibold">
                {incident.referenceNumber || incident.id}
              </span>{' '}
              from <strong>{formatLifecycleLabel(incident.lifecycleState)}</strong> to{' '}
              <strong>{formatLifecycleLabel(pendingLifecycleTarget)}</strong>.
              {pendingLifecycleTarget === 'resolved' &&
                ' Resolved incidents stay open for optional administrative closure.'}
              {pendingLifecycleTarget === 'closed' && ' Closed state is final.'}
            </p>
            <textarea
              rows={3}
              value={lifecycleNotes}
              onChange={e => setLifecycleNotes(e.target.value)}
              placeholder="Transition notes / resolution summary (optional)..."
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busyLifecycle}
                onClick={() => setPendingLifecycleTarget(null)}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyLifecycle}
                onClick={() => void confirmLifecycleTransition()}
                className="px-3.5 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {busyLifecycle ? 'Updating...' : 'Confirm Transition'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Incident Merge Modal */}
      {showMergeModal && (
        <IncidentMergeModal
          token={token}
          sourceDetail={detail}
          onClose={() => setShowMergeModal(false)}
          onMerged={(targetId, movedCount) => {
            setShowMergeModal(false);
            setToast(`Merged incident (${movedCount} event(s) moved to ${targetId}).`);
            if (targetId !== resolvedId) {
              router.replace(`/city/incidents/${encodeURIComponent(targetId)}`);
            } else {
              void loadWorkspace({ isBackground: true });
            }
          }}
          onError={msg => setErrorMessage(msg)}
        />
      )}
    </div>
  );
};
