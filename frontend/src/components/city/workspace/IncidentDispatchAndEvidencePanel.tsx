'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Paperclip,
  ShieldCheck,
  Truck,
  Video,
  Volume2
} from 'lucide-react';
import { DispatchAssignment } from '../../../types';
import {
  CityPortalService,
  IncidentEvidenceItem
} from '../../../services/city/CityPortalService';
import { formatCoordsOrUnavailable, formatTimestamp } from '../cityStatusFormatters';

interface IncidentDispatchAndEvidencePanelProps {
  token: string;
  assignments: DispatchAssignment[];
  evidence: IncidentEvidenceItem[];
  evidenceAuthorized: boolean;
  canVerifyEvidence: boolean;
  onRefreshNeeded: (notice: string) => void;
  onError: (msg: string) => void;
}

export const IncidentDispatchAndEvidencePanel: React.FC<IncidentDispatchAndEvidencePanelProps> = ({
  token,
  assignments,
  evidence,
  evidenceAuthorized,
  canVerifyEvidence,
  onRefreshNeeded,
  onError
}) => {
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const handleVerifyHash = async (evId: string) => {
    setVerifyingId(evId);
    try {
      const res = await CityPortalService.verifyEvidenceRecord(token, evId);
      onRefreshNeeded(
        res.verified
          ? `Evidence ${evId} SHA-256 checksum verified.`
          : `Evidence ${evId} hash verification mismatch detected.`
      );
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to verify evidence integrity.');
    } finally {
      setVerifyingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Part I: Dispatch Assignments Overview */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-sky-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Dispatch Assignments ({assignments.length})
            </h2>
          </div>
          <Link href="/city/dispatch" className="text-xs font-semibold text-sky-700 hover:underline">
            Resource & Dispatch →
          </Link>
        </div>

        <p className="text-[11px] text-slate-500">
          Completion or cancellation of unit assignments does not resolve or close the parent incident.
        </p>

        {assignments.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            No unit or patrol assignments have been created for this incident yet.
          </p>
        ) : (
          <div className="space-y-2">
            {assignments.map(asn => (
              <div
                key={asn.id}
                className="border border-slate-200 rounded-md p-3 bg-slate-50/70 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      {asn.assigneeName || asn.assigneeId}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px] uppercase text-slate-600">
                      {asn.assigneeType}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 font-mono text-[11px] uppercase font-semibold">
                    {asn.status.replace(/_/g, ' ')}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600 font-mono">
                  <span>Assigned: {formatTimestamp(asn.assignedAt)}</span>
                  <span>Ack: {asn.acknowledgedAt ? formatTimestamp(asn.acknowledgedAt) : 'Pending'}</span>
                  <span>En Route: {asn.enRouteAt ? formatTimestamp(asn.enRouteAt) : '—'}</span>
                  <span>On Scene: {asn.onSceneAt ? formatTimestamp(asn.onSceneAt) : '—'}</span>
                  <span>Completed: {asn.completedAt ? formatTimestamp(asn.completedAt) : '—'}</span>
                  {asn.policeStationName && <span className="font-sans">Stn: {asn.policeStationName}</span>}
                </div>
                {asn.notes && <p className="text-[11px] text-slate-600">{asn.notes}</p>}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Part J: Evidence & Attachments */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Paperclip className="w-4 h-4 text-slate-700" />
          <h2 className="text-sm font-semibold text-slate-900">
            Evidence & Attachments ({evidence.length})
          </h2>
        </div>

        {!evidenceAuthorized ? (
          <p className="text-xs text-slate-500">
            Evidence viewing requires `evidence:view` permission.
          </p>
        ) : evidence.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            No field evidence or media attachments recorded for this incident.
          </p>
        ) : (
          <div className="space-y-2.5">
            {evidence.map(ev => {
              const Icon =
                ev.mediaType === 'image'
                  ? ImageIcon
                  : ev.mediaType === 'audio'
                    ? Volume2
                    : ev.mediaType === 'video'
                      ? Video
                      : FileText;
              return (
                <div
                  key={ev.id}
                  className="border border-slate-200 rounded-md p-3 bg-slate-50/60 space-y-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className="w-4 h-4 text-slate-600 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {ev.description || `Attachment (${ev.mediaType})`}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 truncate">
                          {ev.id} • Officer: {ev.officerName || ev.officerId}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-mono shrink-0 ${
                        ev.hashVerified
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-amber-50 border-amber-200 text-amber-800'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      {ev.hashVerified ? 'Hash Verified' : 'Unverified Hash'}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600">
                    <span>Type: {ev.mediaType}</span>
                    <span>Captured: {formatTimestamp(ev.timestamp)}</span>
                    <span>GPS: {formatCoordsOrUnavailable(ev.locationLat, ev.locationLng)}</span>
                  </div>

                  <div className="text-[10px] font-mono text-slate-500 break-all">
                    SHA-256: {ev.hash}
                  </div>

                  {ev.retrievalAvailable && ev.previewDataUri ? (
                    ev.mediaType === 'image' ? (
                      <img
                        src={ev.previewDataUri}
                        alt={ev.description || 'Incident evidence attachment'}
                        className="max-h-44 rounded border border-slate-200 object-contain bg-white"
                      />
                    ) : ev.mediaType === 'audio' ? (
                      <audio controls src={ev.previewDataUri} className="w-full" />
                    ) : (
                      <video controls src={ev.previewDataUri} className="max-h-48 w-full rounded" />
                    )
                  ) : (
                    <div className="text-[11px] text-slate-500 italic bg-white border border-slate-200 rounded px-2.5 py-1.5">
                      Media binary stored externally; direct inline retrieval unavailable for this record.
                    </div>
                  )}

                  {canVerifyEvidence && (
                    <div>
                      <button
                        type="button"
                        disabled={verifyingId === ev.id}
                        onClick={() => void handleVerifyHash(ev.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <ShieldCheck className="w-3 h-3 text-emerald-700" />
                        {verifyingId === ev.id ? 'Checking...' : 'Re-Verify Integrity Hash'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
