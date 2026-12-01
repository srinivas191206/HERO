'use client';

import React, { useState } from 'react';
import { Edit3, PhoneCall, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import {
  Incident,
  IncidentUrgency,
  IncidentVerificationAction,
  IncidentVerificationRecord
} from '../../../types';
import { CityPortalService } from '../../../services/city/CityPortalService';
import { formatTimestamp } from '../cityStatusFormatters';

interface IncidentVerificationPanelProps {
  token: string;
  incident: Incident;
  verifications: IncidentVerificationRecord[];
  canVerify: boolean;
  onRefreshNeeded: (notice: string) => void;
  onError: (msg: string) => void;
}

export const IncidentVerificationPanel: React.FC<IncidentVerificationPanelProps> = ({
  token,
  incident,
  verifications,
  canVerify,
  onRefreshNeeded,
  onError
}) => {
  const [busy, setBusy] = useState<boolean>(false);
  const [confirmState, setConfirmState] = useState<{
    action: IncidentVerificationAction;
    title: string;
    description: string;
    requireNotes: boolean;
  } | null>(null);
  const [notes, setNotes] = useState<string>('');

  const [showCorrection, setShowCorrection] = useState<boolean>(false);
  const [corrTitle, setCorrTitle] = useState<string>(incident.title || '');
  const [corrDesc, setCorrDesc] = useState<string>(incident.description || '');
  const [corrUrgency, setCorrUrgency] = useState<IncidentUrgency>(incident.urgency || 'medium');
  const [corrNotes, setCorrNotes] = useState<string>('');

  const handleCallAttempt = async () => {
    if (!canVerify) return;
    setBusy(true);
    try {
      await CityPortalService.verifyIncident(token, incident.id, {
        action: 'call_attempt',
        notes: 'Verification callback attempt initiated from Incident Workspace'
      });
      onRefreshNeeded('Verification call attempt recorded.');
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Failed to log verification call attempt.');
    } finally {
      setBusy(false);
    }
  };

  const submitConfirmedAction = async () => {
    if (!confirmState) return;
    if (confirmState.requireNotes && !notes.trim()) {
      onError('Please enter verification notes/reason before confirming.');
      return;
    }
    setBusy(true);
    try {
      await CityPortalService.verifyIncident(token, incident.id, {
        action: confirmState.action,
        notes: notes.trim() || undefined
      });
      const label = confirmState.action;
      setConfirmState(null);
      setNotes('');
      onRefreshNeeded(`Recorded operator verification: ${label}.`);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Verification update failed.');
    } finally {
      setBusy(false);
    }
  };

  const submitManualCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrNotes.trim()) {
      onError('Correction notes are required.');
      return;
    }
    setBusy(true);
    try {
      await CityPortalService.verifyIncident(token, incident.id, {
        action: 'manual_correction',
        notes: corrNotes.trim(),
        correctedTitle: corrTitle.trim() || undefined,
        correctedDescription: corrDesc.trim() || undefined,
        correctedUrgency: corrUrgency
      });
      setShowCorrection(false);
      setCorrNotes('');
      onRefreshNeeded('Operator correction recorded while preserving original events.');
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Manual correction failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-700" />
          <h2 className="text-sm font-semibold text-slate-900">
            Verification Management ({verifications.length})
          </h2>
        </div>
        <span className="text-[11px] font-mono text-slate-500">
          Call Attempts: {incident.callAttempts ?? 0}
        </span>
      </div>

      {canVerify ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCallAttempt()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <PhoneCall className="w-3.5 h-3.5 text-sky-700" />
            Record Call Attempt
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setNotes('');
              setConfirmState({
                action: 'mark_verified',
                title: 'Mark Incident Verified',
                description:
                  'Promote verification confidence to Verified without altering current lifecycle stage.',
                requireNotes: false
              });
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Mark Verified
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setNotes('');
              setConfirmState({
                action: 'mark_confirmed',
                title: 'Confirm Emergency Incident',
                description:
                  'Marks verification confidence Verified and advances pre-triage lifecycle to Confirmed.',
                requireNotes: false
              });
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-emerald-700 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Mark Confirmed
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setNotes('');
              setConfirmState({
                action: 'mark_unable_to_verify',
                title: 'Mark Unable to Verify',
                description: 'Requires notes explaining callback failures or unverified details.',
                requireNotes: true
              });
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Unable to Verify
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setNotes('');
              setConfirmState({
                action: 'mark_accidental_cancelled',
                title: 'Mark Accidental / Cancelled Safe',
                description: 'Marks incident Accidental/Cancelled after confirming reporter is safe.',
                requireNotes: true
              });
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            <XCircle className="w-3.5 h-3.5" />
            Accidental / Safe
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setCorrTitle(incident.title);
              setCorrDesc(incident.description);
              setCorrUrgency(incident.urgency || 'medium');
              setShowCorrection(prev => !prev);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Manual Correction
          </button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">Verification modifications require `incidents:verify` permission.</p>
      )}

      {showCorrection && (
        <form
          onSubmit={submitManualCorrection}
          className="p-3 rounded border border-slate-200 bg-slate-50 space-y-2 text-xs"
        >
          <div className="font-semibold text-slate-900">
            Operator Field Correction (Preserves Original Incoming Event Payloads)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={corrTitle}
              onChange={e => setCorrTitle(e.target.value)}
              placeholder="Title"
              className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5"
            />
            <select
              value={corrUrgency}
              onChange={e => setCorrUrgency(e.target.value as IncidentUrgency)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
          <textarea
            rows={2}
            value={corrDesc}
            onChange={e => setCorrDesc(e.target.value)}
            placeholder="Incident description"
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
          />
          <input
            type="text"
            required
            value={corrNotes}
            onChange={e => setCorrNotes(e.target.value)}
            placeholder="Reason notes for audit trail *"
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-1.5 rounded bg-sky-700 text-white font-semibold hover:bg-sky-800 cursor-pointer"
            >
              Save Correction
            </button>
            <button
              type="button"
              onClick={() => setShowCorrection(false)}
              className="px-3 py-1.5 rounded border border-slate-300 bg-white font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {verifications.length === 0 ? (
        <p className="text-xs text-slate-500">
          No human verification actions recorded yet. Automated pings never trigger verification.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {verifications.map(v => (
            <li
              key={v.id}
              className="border border-slate-200 rounded px-3 py-2 bg-slate-50/70 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
            >
              <div>
                <span className="font-mono font-semibold text-slate-900">{v.action}</span>{' '}
                <span className="text-slate-600">
                  by <strong>{v.verifiedByName || v.verifiedBy}</strong>
                  {v.newConfidence ? ` • confidence → ${v.newConfidence}` : ''}
                  {v.newLifecycleState ? ` • lifecycle → ${v.newLifecycleState}` : ''}
                </span>
                {v.notes && <p className="text-slate-600 mt-0.5">{v.notes}</p>}
              </div>
              <span className="font-mono text-[11px] text-slate-500 shrink-0">
                {formatTimestamp(v.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {confirmState && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 shadow-lg space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900">{confirmState.title}</h3>
            <p className="text-slate-600">{confirmState.description}</p>
            <textarea
              rows={3}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder={
                confirmState.requireNotes
                  ? 'Reason / callback outcome notes (required)...'
                  : 'Verification notes (optional)...'
              }
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmState(null)}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void submitConfirmedAction()}
                className="px-3.5 py-1.5 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Recording...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
