import React, { useState } from 'react';
import { FileText, MapPin, ShieldCheck, X } from 'lucide-react';
import { assignmentBadgeClass, formatTimeAgo } from './stationTypes';

interface DossierPayload {
  incident: any;
  events: any[];
  assignments: any[];
  verifications: any[];
  timeline: any[];
  evidence: any[];
}

interface Props {
  dossier: DossierPayload | null;
  isLoading: boolean;
  onClose: () => void;
  onAddOperationalNote: (incidentId: string, note: string) => Promise<void>;
}

export const StationIncidentDossierModal: React.FC<Props> = ({
  dossier,
  isLoading,
  onClose,
  onAddOperationalNote
}) => {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!dossier && !isLoading) return null;

  const handleNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dossier?.incident?.id || !note.trim()) return;
    setSubmitting(true);
    try {
      await onAddOperationalNote(dossier.incident.id, note.trim());
      setNote('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="max-w-3xl w-full max-h-[88vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-400" />
              <h3 className="text-base font-bold text-slate-100">
                {dossier?.incident?.referenceNumber || dossier?.incident?.id || 'Loading Dossier…'}
              </h3>
              {dossier?.incident?.lifecycleState && (
                <span className="text-[11px] px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-200 border border-indigo-500/40">
                  {dossier.incident.lifecycleState}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-1">{dossier?.incident?.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isLoading || !dossier ? (
          <div className="py-12 text-center text-xs text-slate-400">Loading unified station incident dossier…</div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-2.5">
                <span className="text-slate-500 block">Urgency / Priority</span>
                <span className="text-slate-100 font-semibold">
                  {dossier.incident.urgency || dossier.incident.priority}
                </span>
              </div>
              <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-2.5">
                <span className="text-slate-500 block">Verification</span>
                <span className="text-slate-100">{dossier.incident.confidence || 'unknown'}</span>
              </div>
              <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-2.5">
                <span className="text-slate-500 block">Coordinates</span>
                <span className="text-slate-100 flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-sky-400" />
                  {Number(dossier.incident.lat || 0).toFixed(4)}, {Number(dossier.incident.lng || 0).toFixed(4)}
                </span>
              </div>
              <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-2.5">
                <span className="text-slate-500 block">Linked Events</span>
                <span className="text-slate-100">{dossier.events?.length || 0}</span>
              </div>
            </div>

            {dossier.incident.description && (
              <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-3 text-xs text-slate-200">
                {dossier.incident.description}
              </div>
            )}

            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Assignments ({dossier.assignments?.length || 0})
              </h4>
              {dossier.assignments?.length ? (
                <div className="space-y-1.5">
                  {dossier.assignments.map((a: any) => (
                    <div
                      key={a.id}
                      className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 flex items-center justify-between text-xs"
                    >
                      <span className="text-slate-200">
                        {a.assigneeType}: <strong>{a.assigneeName || a.assigneeId}</strong>
                      </span>
                      <span className={`text-[10px] px-2 py-0.5 rounded border ${assignmentBadgeClass(a.status)}`}>
                        {a.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500">No assignments linked.</div>
              )}
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Evidence ({dossier.evidence?.length || 0})
              </h4>
              {dossier.evidence?.length ? (
                <div className="flex flex-wrap gap-2">
                  {dossier.evidence.map((ev: any) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-xs flex items-center gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-slate-200">{ev.fileName || ev.fileType}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500">No evidence uploaded yet.</div>
              )}
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Incident Timeline ({dossier.timeline?.length || 0})
              </h4>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-800/70 rounded-lg border border-slate-800 bg-slate-950/50 px-3">
                {(dossier.timeline || []).map((t: any) => (
                  <div key={t.id} className="py-2 text-xs flex items-center justify-between gap-2">
                    <span className="text-slate-200">{t.summary}</span>
                    <span className="text-[11px] text-slate-500 shrink-0">{formatTimeAgo(t.createdAt)}</span>
                  </div>
                ))}
              </div>
            </div>

            <form onSubmit={handleNoteSubmit} className="flex gap-2 pt-2 border-t border-slate-800">
              <input
                type="text"
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="Add audited station operational note…"
                className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
              />
              <button
                type="submit"
                disabled={submitting || !note.trim()}
                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium disabled:opacity-50"
              >
                {submitting ? 'Adding…' : 'Add Note'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
