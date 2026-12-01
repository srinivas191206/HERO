'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Clock,
  Edit3,
  Link2,
  MapPin,
  PhoneCall,
  PlusCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle
} from 'lucide-react';
import { hasPermission } from '../../auth/permissions';
import { Incident, IncidentUrgency, IncidentVerificationAction } from '../../types';
import { useCityPortal } from './CityPortalContext';
import {
  CityPortalService,
  EnrichedEventRecord,
  IncidentDetailResponse
} from '../../services/city/CityPortalService';
import {
  confidenceBadgeClass,
  deliveryBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatDeliveryLabel,
  formatLifecycleLabel,
  formatSourceLabel,
  formatTimestamp,
  urgencyBadgeClass
} from './cityStatusFormatters';

interface CitySosDetailDrawerProps {
  token: string;
  event: EnrichedEventRecord;
  existingIncidents: Incident[];
  onClose: () => void;
  onActionSuccess: (message: string) => void;
}

type ConfirmModalState =
  | {
      kind: 'verify';
      action: IncidentVerificationAction;
      title: string;
      description: string;
      requireNotes: boolean;
      tone: 'primary' | 'danger' | 'neutral';
    }
  | {
      kind: 'create_incident';
      title: string;
      description: string;
    };

export const CitySosDetailDrawer: React.FC<CitySosDetailDrawerProps> = ({
  token,
  event,
  existingIncidents,
  onClose,
  onActionSuccess
}) => {
  const { authoritativeUser } = useCityPortal();

  const [detail, setDetail] = useState<IncidentDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Explicit verification / creation confirmation modal state
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState | null>(null);
  const [modalNotes, setModalNotes] = useState<string>('');

  // Manual correction inline panel
  const [showCorrectionForm, setShowCorrectionForm] = useState<boolean>(false);
  const [corrTitle, setCorrTitle] = useState<string>('');
  const [corrDesc, setCorrDesc] = useState<string>('');
  const [corrUrgency, setCorrUrgency] = useState<IncidentUrgency>('high');
  const [corrLat, setCorrLat] = useState<string>('');
  const [corrLng, setCorrLng] = useState<string>('');
  const [corrNotes, setCorrNotes] = useState<string>('');

  // Explicit manual event-linking panel for unlinked events
  const [showLinkPanel, setShowLinkPanel] = useState<boolean>(false);
  const [linkTargetIncidentId, setLinkTargetIncidentId] = useState<string>('');
  const [linkReason, setLinkReason] = useState<string>('');

  const canVerify = hasPermission(authoritativeUser?.role, 'incidents:verify');
  const canManageStatus = hasPermission(authoritativeUser?.role, 'incidents:manage_status');
  const canCreateIncident = hasPermission(authoritativeUser?.role, 'incidents:create');

  const loadIncidentDetail = async (incId: string) => {
    setLoadingDetail(true);
    setDetailError(null);
    try {
      const res = await CityPortalService.fetchIncidentDetails(token, incId);
      setDetail(res);
      setCorrTitle(res.incident.title || '');
      setCorrDesc(res.incident.description || '');
      setCorrUrgency(res.incident.urgency || 'medium');
      setCorrLat(res.incident.locationLat != null ? String(res.incident.locationLat) : '');
      setCorrLng(res.incident.locationLng != null ? String(res.incident.locationLng) : '');
    } catch (err: unknown) {
      setDetailError(err instanceof Error ? err.message : 'Unable to load incident detail.');
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    setFeedback(null);
    setConfirmModal(null);
    setShowCorrectionForm(false);
    setShowLinkPanel(false);
    if (event.incidentId) {
      void loadIncidentDetail(event.incidentId);
    } else {
      setDetail(null);
      setDetailError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, event.incidentId, event.receivedAt]);

  const linkedIncident = detail?.incident || null;
  const effUrgency = linkedIncident?.urgency || event.incidentUrgency || event.urgencyHint || 'medium';
  const effConfidence = linkedIncident?.confidence || event.incidentConfidence || event.confidenceHint || 'unknown';
  const effLifecycle = linkedIncident?.lifecycleState || event.incidentLifecycleState || null;
  const effAcknowledgedAt =
    linkedIncident?.operatorAcknowledgedAt || event.operatorAcknowledgedAt || event.acknowledgedAt || null;

  const isAlreadyAcknowledged = Boolean(
    linkedIncident?.operatorAcknowledgedAt ||
      event.operatorAcknowledgedAt ||
      (!event.incidentId && event.deliveryStatus === 'acknowledged')
  );

  const handleAcknowledge = async () => {
    if (isAlreadyAcknowledged || !canManageStatus) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      if (event.incidentId) {
        await CityPortalService.acknowledgeIncident(
          token,
          event.incidentId,
          `Operator acknowledged event ${event.id} from Live SOS Monitoring`
        );
        await loadIncidentDetail(event.incidentId);
        onActionSuccess(`Acknowledged incident ${event.incidentReferenceNumber || event.incidentId}.`);
      } else {
        await CityPortalService.acknowledgeUnlinkedEvent(token, event.id);
        onActionSuccess(`Delivery acknowledged for unlinked event ${event.id}.`);
      }
      setFeedback({
        ok: true,
        text: 'Delivery acknowledgement recorded. Incident remains unverified until human verification.'
      });
    } catch (err: unknown) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Acknowledgement failed.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleCallAttempt = async () => {
    if (!event.incidentId || !canVerify) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      await CityPortalService.verifyIncident(token, event.incidentId, {
        action: 'call_attempt',
        notes: `Verification callback initiated from City SOS Monitoring for ${event.senderPhone || event.reporterId || 'reporter'}`
      });
      await loadIncidentDetail(event.incidentId);
      setFeedback({ ok: true, text: 'Verification call attempt recorded.' });
      onActionSuccess('Verification call attempt recorded.');
    } catch (err: unknown) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Failed to log call attempt.' });
    } finally {
      setActionBusy(false);
    }
  };

  const executeConfirmModal = async () => {
    if (!confirmModal) return;
    if (confirmModal.kind === 'verify') {
      if (confirmModal.requireNotes && !modalNotes.trim()) {
        setFeedback({ ok: false, text: 'Please enter notes/reason before confirming this action.' });
        return;
      }
      if (!event.incidentId) return;
      setActionBusy(true);
      setFeedback(null);
      try {
        await CityPortalService.verifyIncident(token, event.incidentId, {
          action: confirmModal.action,
          notes: modalNotes.trim() || undefined
        });
        await loadIncidentDetail(event.incidentId);
        setConfirmModal(null);
        setModalNotes('');
        onActionSuccess(`Verification action (${confirmModal.action}) recorded.`);
      } catch (err: unknown) {
        setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Verification failed.' });
      } finally {
        setActionBusy(false);
      }
    } else if (confirmModal.kind === 'create_incident') {
      setActionBusy(true);
      setFeedback(null);
      try {
        const created = await CityPortalService.createIncidentFromEvent(token, event.id, {
          title: event.title || `${formatSourceLabel(event.sourceType)} Emergency Report`,
          description: event.description || undefined,
          urgency: (event.urgencyHint as IncidentUrgency) || 'high',
          reason: modalNotes.trim() || 'Operator escalated unlinked event to standalone incident'
        });
        setConfirmModal(null);
        setModalNotes('');
        onActionSuccess(
          `Created incident ${created.newIncident.referenceNumber || created.newIncident.id} from event ${event.id}.`
        );
      } catch (err: unknown) {
        setFeedback({
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to create incident from event.'
        });
      } finally {
        setActionBusy(false);
      }
    }
  };

  const handleManualCorrectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event.incidentId || !canVerify) return;
    if (!corrNotes.trim()) {
      setFeedback({ ok: false, text: 'Correction reason notes are required.' });
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      const parsedLat = corrLat.trim() ? Number(corrLat.trim()) : undefined;
      const parsedLng = corrLng.trim() ? Number(corrLng.trim()) : undefined;
      await CityPortalService.verifyIncident(token, event.incidentId, {
        action: 'manual_correction',
        notes: corrNotes.trim(),
        correctedTitle: corrTitle.trim() || undefined,
        correctedDescription: corrDesc.trim() || undefined,
        correctedUrgency: corrUrgency,
        correctedLat: parsedLat !== undefined && Number.isFinite(parsedLat) ? parsedLat : undefined,
        correctedLng: parsedLng !== undefined && Number.isFinite(parsedLng) ? parsedLng : undefined
      });
      await loadIncidentDetail(event.incidentId);
      setShowCorrectionForm(false);
      setCorrNotes('');
      onActionSuccess('Manual correction recorded in verification audit trail.');
    } catch (err: unknown) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Manual correction failed.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleManualLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkTargetIncidentId) {
      setFeedback({ ok: false, text: 'Select a target incident to link.' });
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      await CityPortalService.linkEventToIncident(
        token,
        event.id,
        linkTargetIncidentId,
        linkReason.trim() || 'Manually linked in Live SOS Monitoring'
      );
      setShowLinkPanel(false);
      setLinkReason('');
      onActionSuccess(`Linked event ${event.id} to incident ${linkTargetIncidentId}.`);
    } catch (err: unknown) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Failed to link event.' });
    } finally {
      setActionBusy(false);
    }
  };

  const parsedPayload = (() => {
    if (!event.payloadJson) return {} as Record<string, any>;
    try {
      const parsed = JSON.parse(event.payloadJson);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {};
    } catch {
      return {} as Record<string, any>;
    }
  })();
  const latestVerificationAt = detail?.verifications?.[0]?.createdAt || null;
  const receiverCapturedAt =
    typeof parsedPayload.receiverCapturedAt === 'number' ? parsedPayload.receiverCapturedAt : null;
  const routingStatus = typeof parsedPayload.routingStatus === 'string' ? parsedPayload.routingStatus : null;
  const isCampusWorkspace =
    Boolean(parsedPayload.isCampusDemoWorkspace) || event.policeStationId === 'ps_kkd_aditya_hackathon';

  return (
    <aside
      aria-label="SOS Report Details"
      className="bg-white border border-slate-200 rounded-lg flex flex-col max-h-[calc(100vh-8rem)] sticky top-20"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`px-2 py-0.5 rounded border text-[10px] uppercase font-mono ${urgencyBadgeClass(effUrgency)}`}>
              {effUrgency}
            </span>
            <span className="text-xs font-semibold text-slate-900">{formatSourceLabel(event.sourceType)}</span>
            <span className="font-mono text-[11px] text-slate-500 truncate">{event.id}</span>
          </div>
          <p className="text-xs font-semibold text-slate-900 mt-1 truncate">
            {linkedIncident?.title || event.title || `Emergency Event (${event.eventType})`}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close report detail panel"
          className="p-1.5 rounded text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {feedback && (
          <div
            role="status"
            className={`px-3 py-2 rounded border text-xs ${
              feedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Distinct Concept Badges */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase text-slate-500">Delivery & Ack</div>
            <div>
              <span className={`inline-block px-1.5 py-0.5 rounded border text-[11px] ${deliveryBadgeClass(event.deliveryStatus)}`}>
                {formatDeliveryLabel(event.deliveryStatus)}
              </span>
            </div>
            <div className="text-[11px] text-slate-600">
              Attempts: <span className="font-mono font-semibold">{event.deliveryAttempts}</span>
            </div>
            <div className="text-[11px] text-slate-600">
              {effAcknowledgedAt ? `Ack: ${formatTimestamp(effAcknowledgedAt)}` : 'Not operator acknowledged'}
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase text-slate-500">Verification & Lifecycle</div>
            <div>
              <span
                className={`inline-block px-1.5 py-0.5 rounded border text-[11px] ${confidenceBadgeClass(
                  effConfidence,
                  effLifecycle
                )}`}
              >
                {formatConfidenceLabel(effConfidence)}
              </span>
            </div>
            <div className="text-[11px] text-slate-600">
              Lifecycle: <span className="font-semibold">{effLifecycle ? formatLifecycleLabel(effLifecycle) : 'Unlinked Event'}</span>
            </div>
            {linkedIncident && (
              <div className="text-[11px] text-slate-600">
                Calls logged: <span className="font-mono font-semibold">{linkedIncident.callAttempts ?? 0}</span>
              </div>
            )}
          </div>
        </div>

        {/* Event & Location Details */}
        <dl className="bg-white border border-slate-200 rounded p-3 space-y-1.5">
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Event Reference</dt>
            <dd className="font-mono text-slate-900 text-right break-all">{event.id}</dd>
          </div>
          {event.sourceEventId && (
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">SOS / Source ID</dt>
              <dd className="font-mono text-slate-800 text-right">{event.sourceEventId}</dd>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Source &amp; Transport</dt>
            <dd className="text-slate-800 text-right">
              {String(parsedPayload.sourceApp || formatSourceLabel(event.sourceType))} ·{' '}
              <span className="font-mono">{String(parsedPayload.transport || event.sourceType)}</span>
            </dd>
          </div>
          {event.senderDeviceId && (
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">Device Ref</dt>
              <dd className="font-mono text-slate-800 text-right">{event.senderDeviceId}</dd>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Related Incident</dt>
            <dd className="font-mono text-right">
              {event.incidentId ? (
                <span className="text-sky-800 font-semibold">
                  {linkedIncident?.referenceNumber || event.incidentReferenceNumber || event.incidentId}
                </span>
              ) : (
                <span className="text-amber-700 font-sans font-medium">Unlinked (No Incident Created)</span>
              )}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Original Capture</dt>
            <dd className="font-mono text-slate-800 text-right">{formatTimestamp(event.occurredAt)}</dd>
          </div>
          {receiverCapturedAt && (
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">Receiver Capture</dt>
              <dd className="font-mono text-slate-800 text-right">{formatTimestamp(receiverCapturedAt)}</dd>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Backend Receipt</dt>
            <dd className="font-mono text-slate-800 text-right">{formatTimestamp(event.receivedAt)}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Operator Ack</dt>
            <dd className="font-mono text-slate-800 text-right">
              {effAcknowledgedAt ? formatTimestamp(effAcknowledgedAt) : 'Pending operator ack'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Verification Time</dt>
            <dd className="font-mono text-slate-800 text-right">
              {latestVerificationAt ? formatTimestamp(latestVerificationAt) : 'Not verified'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Reporter / Phone</dt>
            <dd className="font-mono text-slate-900 text-right">
              {event.senderPhone || event.reporterId || 'Unavailable'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Coordinates</dt>
            <dd className="font-mono text-slate-900 text-right inline-flex items-center gap-1">
              <MapPin className="w-3 h-3 text-slate-400" />
              {formatCoordsOrUnavailable(
                linkedIncident?.locationLat ?? event.lat,
                linkedIncident?.locationLng ?? event.lng
              )}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">GPS Accuracy / Status</dt>
            <dd className="font-mono text-slate-800 text-right">
              {event.locationAccuracy != null ? `±${Math.round(event.locationAccuracy)}m` : 'Accuracy N/A'}
              {parsedPayload.locationStatus ? ` (${String(parsedPayload.locationStatus)})` : ''}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Jurisdiction Routing</dt>
            <dd className="text-slate-800 text-right">
              <div>
                {event.policeStationName || (
                  <span className="text-amber-700 italic">
                    {routingStatus ? routingStatus.replace(/_/g, ' ') : 'Station unresolved (review required)'}
                  </span>
                )}
              </div>
              {isCampusWorkspace && (
                <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-semibold">
                  Campus Test / Hackathon Workspace
                </span>
              )}
            </dd>
          </div>
        </dl>

        {/* Message / Details */}
        <div className="bg-slate-50 border border-slate-200 rounded p-3 space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Emergency Details / Content
          </div>
          <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">
            {linkedIncident?.description || event.description || 'No narrative text supplied by source.'}
          </p>
        </div>

        {/* Operator Acknowledgement Button */}
        <div className="border border-slate-200 rounded p-3 space-y-2 bg-white">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">1. Operator Acknowledgement</span>
            {isAlreadyAcknowledged && (
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Acknowledged
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            Records that an operator saw this incoming report. Does not verify or confirm the emergency.
          </p>
          <button
            type="button"
            disabled={isAlreadyAcknowledged || actionBusy || !canManageStatus}
            onClick={() => void handleAcknowledge()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer disabled:cursor-not-allowed"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            {isAlreadyAcknowledged ? 'Already Acknowledged' : 'Acknowledge SOS Receipt'}
          </button>
        </div>

        {/* Unlinked Event Handling (Section 9) */}
        {!event.incidentId && (
          <div className="border border-amber-200 bg-amber-50/70 rounded p-3 space-y-2.5">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-amber-950">Unlinked Emergency Event</div>
                <p className="text-[11px] text-amber-900 mt-0.5">
                  This event is not linked to an incident. Operators may explicitly open a new incident or link it manually to an existing active incident.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {canCreateIncident && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => {
                    setModalNotes('');
                    setConfirmModal({
                      kind: 'create_incident',
                      title: 'Create Standalone Incident from Event',
                      description: `Create a new operational incident inside ${event.cityName || 'this jurisdiction'} for event ${event.id}? This does not verify the incident automatically.`
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-700 text-white font-semibold hover:bg-sky-800 cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  Create Incident
                </button>
              )}
              {canManageStatus && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setShowLinkPanel(prev => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-amber-300 bg-white text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Link to Existing Incident
                </button>
              )}
            </div>

            {showLinkPanel && (
              <form onSubmit={handleManualLinkSubmit} className="pt-2 border-t border-amber-200 space-y-2">
                <select
                  value={linkTargetIncidentId}
                  onChange={e => setLinkTargetIncidentId(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="">Select target incident...</option>
                  {existingIncidents.map(inc => (
                    <option key={inc.id} value={inc.id}>
                      {(inc.referenceNumber || inc.id)} — {inc.title}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={linkReason}
                  onChange={e => setLinkReason(e.target.value)}
                  placeholder="Correlation reason (optional)"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer"
                >
                  Confirm Manual Link
                </button>
              </form>
            )}
          </div>
        )}

        {/* 2. Human Verification Workflow (Linked Incident Only) */}
        {event.incidentId && (
          <div className="border border-slate-200 rounded p-3 space-y-2.5 bg-white">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">2. Human Verification Actions</span>
              {loadingDetail && <RefreshCw className="w-3.5 h-3.5 text-slate-400 animate-spin" />}
            </div>

            {detailError && <p className="text-red-700 text-[11px]">{detailError}</p>}

            {!canVerify ? (
              <p className="text-[11px] text-slate-500">Your role does not permit incident verification.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleCallAttempt()}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  <PhoneCall className="w-3.5 h-3.5 text-sky-700" />
                  Log Call Attempt
                </button>

                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => {
                    setModalNotes('');
                    setConfirmModal({
                      kind: 'verify',
                      action: 'mark_confirmed',
                      title: 'Confirm & Verify Emergency Incident',
                      description: `Confirm ${linkedIncident?.referenceNumber || event.incidentId} as a human-verified genuine emergency?`,
                      requireNotes: false,
                      tone: 'primary'
                    });
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded bg-emerald-700 text-white font-semibold hover:bg-emerald-800 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Verify & Confirm
                </button>

                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => {
                    setModalNotes('');
                    setConfirmModal({
                      kind: 'verify',
                      action: 'mark_unable_to_verify',
                      title: 'Mark Unable to Verify',
                      description:
                        'Mark this incident Unable to Verify? Enter reason notes (e.g., unreachable callback / insufficient confirmation).',
                      requireNotes: true,
                      tone: 'danger'
                    });
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-amber-300 bg-amber-50 text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Unable to Verify
                </button>

                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => {
                    setModalNotes('');
                    setConfirmModal({
                      kind: 'verify',
                      action: 'mark_accidental_cancelled',
                      title: 'Mark Accidental / Cancelled Safe',
                      description:
                        'Confirm reporter is safe or alert was triggered accidentally? This closes the SOS as accidental/cancelled.',
                      requireNotes: true,
                      tone: 'neutral'
                    });
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-slate-50 text-slate-800 font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Accidental / Safe
                </button>

                <button
                  type="button"
                  disabled={actionBusy || !detail}
                  onClick={() => setShowCorrectionForm(prev => !prev)}
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  {showCorrectionForm ? 'Hide Manual Correction Form' : 'Record Manual Correction'}
                </button>
              </div>
            )}

            {showCorrectionForm && (
              <form onSubmit={handleManualCorrectionSubmit} className="pt-2 border-t border-slate-200 space-y-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Corrected Title</label>
                  <input
                    type="text"
                    value={corrTitle}
                    onChange={e => setCorrTitle(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Urgency</label>
                  <select
                    value={corrUrgency}
                    onChange={e => setCorrUrgency(e.target.value as IncidentUrgency)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Corrected Lat</label>
                    <input
                      type="text"
                      value={corrLat}
                      onChange={e => setCorrLat(e.target.value)}
                      placeholder="Optional"
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Corrected Lng</label>
                    <input
                      type="text"
                      value={corrLng}
                      onChange={e => setCorrLng(e.target.value)}
                      placeholder="Optional"
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Corrected Details</label>
                  <textarea
                    rows={2}
                    value={corrDesc}
                    onChange={e => setCorrDesc(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                    Correction Reason Notes *
                  </label>
                  <input
                    type="text"
                    required
                    value={corrNotes}
                    onChange={e => setCorrNotes(e.target.value)}
                    placeholder="Reason for manual correction"
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-3 py-1.5 rounded bg-sky-700 text-white font-semibold hover:bg-sky-800 cursor-pointer"
                >
                  Save Manual Correction
                </button>
              </form>
            )}
          </div>
        )}

        {/* Verification Audit History */}
        {detail && detail.verifications.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Verification Audit Trail ({detail.verifications.length})
            </h3>
            <ul className="space-y-1.5">
              {detail.verifications.map(v => (
                <li key={v.id} className="bg-slate-50 border border-slate-200 rounded p-2 text-[11px]">
                  <div className="flex justify-between font-mono text-slate-600">
                    <span className="font-semibold text-slate-900">{v.action}</span>
                    <span>{formatTimestamp(v.createdAt)}</span>
                  </div>
                  <div className="text-slate-700 mt-0.5">
                    By {v.verifiedByName || v.verifiedBy}
                    {v.newConfidence ? ` • Confidence → ${v.newConfidence}` : ''}
                  </div>
                  {v.notes && <div className="text-slate-500 mt-0.5">{v.notes}</div>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Chronological Timeline */}
        {detail && detail.timeline.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Event & Incident Timeline ({detail.timeline.length})
            </h3>
            <ul className="space-y-2 border-l-2 border-slate-200 pl-3">
              {detail.timeline.map(tl => (
                <li key={tl.id} className="text-[11px]">
                  <div className="flex items-center justify-between gap-2 text-slate-500 font-mono">
                    <span>{tl.eventType}</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatTimestamp(tl.occurredAt)}
                    </span>
                  </div>
                  <div className="text-slate-800 mt-0.5">{tl.summary}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Consequential Action Confirmation Modal */}
      {confirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 shadow-lg space-y-3">
            <h3 className="text-sm font-bold text-slate-900">{confirmModal.title}</h3>
            <p className="text-xs text-slate-600">{confirmModal.description}</p>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Operator Notes {confirmModal.kind === 'verify' && confirmModal.requireNotes ? '(Required)' : '(Optional)'}
              </label>
              <textarea
                rows={3}
                value={modalNotes}
                onChange={e => setModalNotes(e.target.value)}
                placeholder="Enter verification details, callback outcome, or operational reason..."
                className="w-full rounded border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmModal(null)}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void executeConfirmModal()}
                className={`px-3.5 py-1.5 rounded text-xs font-semibold text-white cursor-pointer disabled:opacity-50 ${
                  confirmModal.kind === 'verify' && confirmModal.tone === 'danger'
                    ? 'bg-amber-700 hover:bg-amber-800'
                    : confirmModal.kind === 'verify' && confirmModal.tone === 'primary'
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {actionBusy ? 'Saving...' : 'Confirm Action'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
