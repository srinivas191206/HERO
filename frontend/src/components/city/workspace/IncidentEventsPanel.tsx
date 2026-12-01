'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Clock, Layers, Link2, MapPin, PlusCircle, Scissors, Unlink } from 'lucide-react';
import { EventRecord } from '../../../types';
import { CityPortalService, EnrichedEventRecord } from '../../../services/city/CityPortalService';
import {
  deliveryBadgeClass,
  formatCoordsOrUnavailable,
  formatDeliveryLabel,
  formatSourceLabel,
  formatTimestamp
} from '../cityStatusFormatters';

interface IncidentEventsPanelProps {
  token: string;
  incidentId: string;
  events: EventRecord[];
  canManageStatus: boolean;
  canCreateIncident: boolean;
  onRefreshNeeded: (notice: string) => void;
  onError: (msg: string) => void;
}

export const IncidentEventsPanel: React.FC<IncidentEventsPanelProps> = ({
  token,
  incidentId,
  events,
  canManageStatus,
  canCreateIncident,
  onRefreshNeeded,
  onError
}) => {
  const [busy, setBusy] = useState<boolean>(false);
  const [showLinkPicker, setShowLinkPicker] = useState<boolean>(false);
  const [unlinkedOptions, setUnlinkedOptions] = useState<EnrichedEventRecord[]>([]);
  const [loadingUnlinked, setLoadingUnlinked] = useState<boolean>(false);
  const [selectedUnlinkedId, setSelectedUnlinkedId] = useState<string>('');
  const [linkReason, setLinkReason] = useState<string>('');

  const [pendingAction, setPendingAction] = useState<{
    type: 'unlink' | 'split';
    event: EventRecord;
  } | null>(null);
  const [actionReason, setActionReason] = useState<string>('');
  const [splitTitle, setSplitTitle] = useState<string>('');
  const [splitCreatedIncidentId, setSplitCreatedIncidentId] = useState<string | null>(null);

  const openLinkPicker = async () => {
    const next = !showLinkPicker;
    setShowLinkPicker(next);
    if (!next) return;
    setLoadingUnlinked(true);
    try {
      const res = await CityPortalService.fetchCityEvents(token, {
        linked: 'unlinked',
        page: 1,
        pageSize: 50
      });
      setUnlinkedOptions(res.items);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to load unlinked city events.');
    } finally {
      setLoadingUnlinked(false);
    }
  };

  const confirmManualLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUnlinkedId) return;
    setBusy(true);
    try {
      await CityPortalService.linkEventToIncident(
        token,
        selectedUnlinkedId,
        incidentId,
        linkReason.trim() || 'Linked manually in Incident Workspace'
      );
      setShowLinkPicker(false);
      setSelectedUnlinkedId('');
      setLinkReason('');
      onRefreshNeeded(`Event ${selectedUnlinkedId} linked to this incident.`);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Failed to link event.');
    } finally {
      setBusy(false);
    }
  };

  const executePendingEventAction = async () => {
    if (!pendingAction) return;
    if (!actionReason.trim()) {
      onError('Please enter a reason before confirming.');
      return;
    }
    setBusy(true);
    try {
      if (pendingAction.type === 'unlink') {
        await CityPortalService.unlinkEventFromIncident(
          token,
          pendingAction.event.id,
          actionReason.trim()
        );
        const evId = pendingAction.event.id;
        setPendingAction(null);
        setActionReason('');
        onRefreshNeeded(`Unlinked event ${evId} (original event preserved).`);
      } else {
        const res = await CityPortalService.createIncidentFromEvent(
          token,
          pendingAction.event.id,
          {
            title: splitTitle.trim() || undefined,
            reason: actionReason.trim()
          }
        );
        setSplitCreatedIncidentId(res.newIncident.id);
        setPendingAction(null);
        setActionReason('');
        setSplitTitle('');
        onRefreshNeeded(
          `Split event into new incident ${res.newIncident.referenceNumber || res.newIncident.id}.`
        );
      }
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Event operation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-sky-700" />
          <h2 className="text-sm font-semibold text-slate-900">
            Linked Event Reports ({events.length})
          </h2>
        </div>

        {canManageStatus && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void openLinkPicker()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5 text-sky-700" />
            Link Unlinked Event
          </button>
        )}
      </div>

      {splitCreatedIncidentId && (
        <div className="px-3 py-2 rounded border border-sky-200 bg-sky-50 text-xs text-sky-900 flex items-center justify-between gap-2">
          <span>New standalone incident created from split event.</span>
          <Link
            href={`/city/incidents/${encodeURIComponent(splitCreatedIncidentId)}`}
            className="font-semibold underline"
          >
            Open New Incident →
          </Link>
        </div>
      )}

      {showLinkPicker && (
        <form
          onSubmit={confirmManualLink}
          className="p-3 rounded border border-sky-200 bg-sky-50/50 space-y-2 text-xs"
        >
          <div className="font-semibold text-slate-800">
            Manually Link an Unlinked City Event
          </div>
          {loadingUnlinked ? (
            <p className="text-slate-500">Loading unlinked city events...</p>
          ) : unlinkedOptions.length === 0 ? (
            <p className="text-slate-600">No unlinked events currently exist in this jurisdiction.</p>
          ) : (
            <>
              <select
                value={selectedUnlinkedId}
                onChange={e => setSelectedUnlinkedId(e.target.value)}
                required
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Select unlinked event...</option>
                {unlinkedOptions.map(ev => (
                  <option key={ev.id} value={ev.id}>
                    {ev.id} • {formatSourceLabel(ev.sourceType)} • {ev.senderPhone || ev.reporterId || 'No phone'} •{' '}
                    {formatTimestamp(ev.receivedAt)}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={linkReason}
                onChange={e => setLinkReason(e.target.value)}
                placeholder="Reason for linking (e.g., matching eyewitness report)"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy || !selectedUnlinkedId}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Confirm Link
                </button>
                <button
                  type="button"
                  onClick={() => setShowLinkPicker(false)}
                  className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {events.length === 0 ? (
        <p className="text-xs text-slate-500 py-3">
          No linked event records are currently attached to this incident.
        </p>
      ) : (
        <div className="space-y-2.5">
          {events.map(ev => (
            <div
              key={ev.id}
              className="border border-slate-200 rounded-md p-3 bg-slate-50/50 space-y-2 text-xs"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-900">{formatSourceLabel(ev.sourceType)}</span>
                  <span className="font-mono text-[11px] text-slate-600">{ev.id}</span>
                  {ev.sourceEventId && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                      src: {ev.sourceEventId}
                    </span>
                  )}
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] ${deliveryBadgeClass(ev.deliveryStatus)}`}>
                    {formatDeliveryLabel(ev.deliveryStatus)} ({ev.deliveryAttempts}x)
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-mono text-slate-600">
                    {ev.correlationStatus}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {canCreateIncident && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setActionReason('');
                        setSplitTitle(ev.title || '');
                        setPendingAction({ type: 'split', event: ev });
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <Scissors className="w-3 h-3" />
                      Split
                    </button>
                  )}
                  {canManageStatus && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setActionReason('');
                        setPendingAction({ type: 'unlink', event: ev });
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <Unlink className="w-3 h-3" />
                      Unlink
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-4 flex-wrap text-[11px] text-slate-600">
                <span className="inline-flex items-center gap-1 font-mono">
                  <Clock className="w-3 h-3 text-slate-400" />
                  Rx: {formatTimestamp(ev.receivedAt)}
                </span>
                <span className="inline-flex items-center gap-1 font-mono">
                  <MapPin className="w-3 h-3 text-slate-400" />
                  {formatCoordsOrUnavailable(ev.lat, ev.lng)}
                </span>
                {(ev.senderPhone || ev.reporterId) && (
                  <span className="font-mono">Ref: {ev.senderPhone || ev.reporterId}</span>
                )}
              </div>

              {(ev.description || ev.payloadJson) && (
                <p className="text-slate-700 text-xs bg-white border border-slate-200 rounded px-2.5 py-1.5 whitespace-pre-wrap">
                  {ev.description || ev.payloadJson}
                </p>
              )}
              {ev.correlationReason && (
                <p className="text-[11px] text-slate-500 italic">Note: {ev.correlationReason}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {pendingAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 shadow-lg space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              {pendingAction.type === 'split'
                ? 'Split Event Into Standalone Incident'
                : 'Unlink Event From Incident'}
            </h3>
            <p className="text-slate-600">
              {pendingAction.type === 'split'
                ? `Detaches event ${pendingAction.event.id} from this incident and opens a separate incident preserving full lineage.`
                : `Removes incident linkage from event ${pendingAction.event.id} without deleting the original event record.`}
            </p>
            {pendingAction.type === 'split' && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">New Incident Title</label>
                <input
                  type="text"
                  value={splitTitle}
                  onChange={e => setSplitTitle(e.target.value)}
                  placeholder="Optional title override"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
            )}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Reason Notes *</label>
              <textarea
                rows={2}
                value={actionReason}
                onChange={e => setActionReason(e.target.value)}
                placeholder="Explain why this correlation change is being made..."
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingAction(null)}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void executePendingEventAction()}
                className="px-3.5 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Applying...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
