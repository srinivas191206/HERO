import React, { useState } from 'react';
import {
  CheckCheck,
  Eye,
  FileCheck2,
  MapPin,
  MessageSquare,
  Send,
  ShieldCheck
} from 'lucide-react';
import { TacticalMap } from '../shared/TacticalMap';
import {
  formatTimeAgo,
  StationEvidenceRow,
  StationIncidentRow,
  StationOfficerRow,
  StationProfile
} from './stationTypes';

export interface StationMessageRow {
  id: string;
  senderId: string;
  senderName?: string;
  senderRole?: string;
  recipientId?: string | null;
  policeStationId?: string | null;
  content: string;
  isBroadcast?: boolean;
  timestamp: number;
  deliveryState?: 'sent' | 'delivered';
}

interface CommsProps {
  station: StationProfile;
  messages: StationMessageRow[];
  officers: StationOfficerRow[];
  incidents: StationIncidentRow[];
  onSendMessage: (content: string, recipientId?: string | null, isBroadcast?: boolean) => Promise<void>;
}

export const StationCommsSection: React.FC<CommsProps> = ({
  station,
  messages,
  officers,
  incidents,
  onSendMessage
}) => {
  const [draft, setDraft] = useState('');
  const [recipientId, setRecipientId] = useState<string>('station_broadcast');
  const [sending, setSending] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    setSending(true);
    try {
      const isBroadcast = recipientId === 'station_broadcast';
      await onSendMessage(draft.trim(), isBroadcast ? null : recipientId, isBroadcast);
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col h-[520px]">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              Station Operational Comms ({station.name})
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">Station Room Isolated</span>
        </div>

        <div className="flex-1 overflow-y-auto py-3 space-y-2.5">
          {messages.length === 0 ? (
            <div className="text-xs text-slate-400 text-center py-8">
              No station messages in this shift window yet.
            </div>
          ) : (
            messages.map(m => (
              <div
                key={m.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs space-y-1"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-semibold text-slate-200">
                    {m.senderName || m.senderId} ({m.senderRole || 'station'})
                  </span>
                  <span className="flex items-center gap-1">
                    <CheckCheck className="w-3 h-3 text-emerald-400" />
                    {m.deliveryState === 'sent' ? 'Sent' : 'Delivered'} · {formatTimeAgo(m.timestamp)}
                  </span>
                </div>
                <div className="text-slate-100">{m.content}</div>
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleSubmit} className="pt-3 border-t border-slate-800 space-y-2">
          <select
            value={recipientId}
            onChange={e => setRecipientId(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
          >
            <option value="station_broadcast">Broadcast to Own Station Officers</option>
            {officers.map(o => (
              <option key={o.id} value={o.id}>
                Direct Officer: {o.name} ({o.badgeNumber})
              </option>
            ))}
          </select>

          <div className="flex gap-2">
            <input
              type="text"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              placeholder="Send operational update within station…"
              className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </div>
        </form>
      </div>

      {/* Station Tactical Map Preview */}
      {(() => {
        const mappedIncidents = incidents.filter(
          i =>
            typeof i.lat === 'number' &&
            typeof i.lng === 'number' &&
            Number.isFinite(i.lat) &&
            Number.isFinite(i.lng) &&
            (Math.abs(i.lat) >= 0.0001 || Math.abs(i.lng) >= 0.0001)
        );
        const unmappedCount = incidents.length - mappedIncidents.length;
        const hasValidStationCoords =
          typeof station.lat === 'number' &&
          typeof station.lng === 'number' &&
          (Math.abs(station.lat) >= 0.0001 || Math.abs(station.lng) >= 0.0001);

        return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col h-[520px] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <MapPin className="w-4 h-4 text-sky-400" />
            Station Sector Map
            {unmappedCount > 0 && (
              <span className="text-[10px] font-normal px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-200">
                {unmappedCount} unmapped (no GPS) excluded
              </span>
            )}
          </div>
          {hasValidStationCoords && (
            <a
              href={`/explorer-3d?lat=${station.lat}&lng=${station.lng}&select=${encodeURIComponent(station.name)}`}
              className="text-xs text-sky-400 hover:text-sky-300"
            >
              Open 3D GIS Twin →
            </a>
          )}
        </div>
        <div className="flex-1 rounded-xl overflow-hidden border border-slate-800">
          <TacticalMap
            districtCenter={
              hasValidStationCoords ? { lat: station.lat!, lng: station.lng! } : undefined
            }
            incidents={mappedIncidents.map(i => ({
              id: i.id,
              title: i.title,
              description: i.description || '',
              priority: (i.priority || 'P2') as any,
              status: (i.status || 'Open') as any,
              lat: Number(i.lat),
              lng: Number(i.lng),
              locationLat: Number(i.lat),
              locationLng: Number(i.lng),
              reporterId: 'station_view',
              assigneeId: null,
              timeline: [],
              timestamp: i.timestamp,
              districtId: i.districtId,
              policeStationId: i.policeStationId || station.id
            }))}
            officers={officers.map(o => ({
              id: o.id,
              badgeNumber: o.badgeNumber,
              name: o.name,
              role: 'officer',
              status: o.status as any,
              battery: o.battery ?? 100,
              teamId: o.teamId,
              districtId: o.districtId,
              policeStationId: o.policeStationId,
              lastLat: o.lastLat,
              lastLng: o.lastLng,
              lastHeartbeat: o.lastHeartbeat ?? undefined
            }))}
            selectedStationId={station.id}
            isCommandCenter={false}
          />
        </div>
      </div>
        );
      })()}
    </div>
  );
};

interface EvidenceProps {
  evidence: StationEvidenceRow[];
  incidents: StationIncidentRow[];
  onSubmitOperationalNote: (incidentId: string, note: string) => Promise<void>;
}

export const StationEvidenceSection: React.FC<EvidenceProps> = ({
  evidence,
  incidents,
  onSubmitOperationalNote
}) => {
  const [selectedIncidentId, setSelectedIncidentId] = useState(incidents[0]?.id || '');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [previewItem, setPreviewItem] = useState<StationEvidenceRow | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIncidentId || !note.trim()) return;
    setSubmitting(true);
    try {
      await onSubmitOperationalNote(selectedIncidentId, note.trim());
      setNote('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5"
      >
        <div className="text-xs font-semibold text-slate-100 flex items-center gap-2">
          <FileCheck2 className="w-4 h-4 text-sky-400" />
          Submit Station Operational Report / Field Note
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          <select
            value={selectedIncidentId}
            onChange={e => setSelectedIncidentId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-100"
          >
            <option value="">Select Station Incident…</option>
            {incidents.map(inc => (
              <option key={inc.id} value={inc.id}>
                {inc.referenceNumber || inc.id} — {inc.title}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="Station operational observation, custody handoff, or report note…"
            className="md:col-span-2 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-100"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting || !selectedIncidentId || !note.trim()}
            className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium disabled:opacity-50"
          >
            {submitting ? 'Recording…' : 'Append Audited Report Note'}
          </button>
        </div>
      </form>

      {evidence.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-xs text-slate-400">
          No evidence items attached to this police station&apos;s incidents yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/70">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/70 text-[11px] uppercase text-slate-400 border-b border-slate-800">
              <tr>
                <th className="px-3 py-2.5">Incident</th>
                <th className="px-3 py-2.5">File / Type</th>
                <th className="px-3 py-2.5">Uploader</th>
                <th className="px-3 py-2.5">SHA-256 Custody Hash</th>
                <th className="px-3 py-2.5">Custody Status</th>
                <th className="px-3 py-2.5">Captured</th>
                <th className="px-3 py-2.5 text-right">Preview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {evidence.map(ev => (
                <tr key={ev.id} className="hover:bg-slate-800/30">
                  <td className="px-3 py-2.5">
                    <div className="font-mono text-sky-300">{ev.incidentReferenceNumber}</div>
                    <div className="text-[11px] text-slate-400 truncate max-w-[180px]">{ev.incidentTitle}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="text-slate-200 font-medium">{ev.fileName}</div>
                    <div className="text-[11px] text-slate-400">{ev.fileType} · {ev.mimeType}</div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-300">{ev.uploaderName}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400 max-w-[140px] truncate">
                    {ev.sha256 || 'Not hashed'}
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] ${
                        ev.verified
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-800 text-slate-300 border-slate-700'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      {ev.verified ? 'Custody Verified' : 'Recorded'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-400">{formatTimeAgo(ev.createdAt)}</td>
                  <td className="px-3 py-2.5 text-right">
                    {ev.previewDataUri ? (
                      <button
                        type="button"
                        onClick={() => setPreviewItem(ev)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-200 text-[11px] inline-flex items-center gap-1"
                      >
                        <Eye className="w-3 h-3" /> Inspect
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">Metadata Only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {previewItem && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-100">{previewItem.fileName}</div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="text-xs px-2.5 py-1 rounded bg-slate-800 text-slate-300"
              >
                Close
              </button>
            </div>
            {previewItem.previewDataUri?.startsWith('data:image/') ? (
              <img
                src={previewItem.previewDataUri}
                alt={previewItem.fileName}
                className="max-h-80 w-full object-contain rounded-lg border border-slate-800 bg-black"
              />
            ) : previewItem.previewDataUri?.startsWith('data:audio/') ? (
              <audio controls src={previewItem.previewDataUri} className="w-full" />
            ) : null}
            <div className="text-[11px] font-mono text-slate-400 break-all">
              SHA-256: {previewItem.sha256 || 'N/A'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
