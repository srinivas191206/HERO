import React, { useState } from 'react';
import { Eye, EyeOff, Inbox, MessageSquareText, Radio, Search } from 'lucide-react';
import {
  classifyDeliveryStage,
  formatTimestamp,
  inferCaptureSource,
  maskPhoneNumber,
  NativeSmsAlertRow,
  redactDiagnosticText,
  stageBadgeStyle
} from './receiverTypes';

interface Props {
  isNativeAndroid: boolean;
  alerts: NativeSmsAlertRow[];
  isScanningInbox: boolean;
  onScanDeviceSms: () => void;
  onSimulateCapture: (body: string, sender: string) => Promise<void>;
}

export const ReceiverCaptureSection: React.FC<Props> = ({
  isNativeAndroid,
  alerts,
  isScanningInbox,
  onScanDeviceSms,
  onSimulateCapture
}) => {
  const [revealMaskedSender, setRevealMaskedSender] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [showSimPanel, setShowSimPanel] = useState(false);
  const [simSender, setSimSender] = useState('+919876500112');
  const [simBody, setSimBody] = useState(
    'HERO-SOS|safewalk_test|16.9891|82.2475|1700000000|emergency'
  );
  const [simSubmitting, setSimSubmitting] = useState(false);

  const filtered = alerts.filter(a => {
    const src = inferCaptureSource(a.trigger);
    if (sourceFilter !== 'all' && src !== sourceFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        a.alertId.toLowerCase().includes(q) ||
        (a.userPhone || '').toLowerCase().includes(q) ||
        src.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleSimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simBody.trim()) return;
    setSimSubmitting(true);
    try {
      await onSimulateCapture(simBody.trim(), simSender.trim());
    } finally {
      setSimSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white shadow-xs p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search local ID or capture source…"
              className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-500"
            />
          </div>
          <select
            value={sourceFilter}
            onChange={e => setSourceFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800"
          >
            <option value="all">All Sources</option>
            <option value="SMS">SMS Capture</option>
            <option value="Notification">Notification Capture</option>
            <option value="Simulation">Controlled Simulation</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRevealMaskedSender(v => !v)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-800 flex items-center gap-1.5 border border-slate-300"
          >
            {revealMaskedSender ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {revealMaskedSender ? 'Mask Senders' : 'Reveal Masked Sender'}
          </button>
          {isNativeAndroid && (
            <button
              type="button"
              onClick={onScanDeviceSms}
              disabled={isScanningInbox}
              className="px-2.5 py-1.5 rounded-lg bg-[#0E5AD6] hover:bg-[#0B49B0] text-xs text-white flex items-center gap-1.5 disabled:opacity-50"
            >
              <Inbox className="w-3.5 h-3.5" />
              {isScanningInbox ? 'Scanning SMS…' : 'Scan Device SMS'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSimPanel(v => !v)}
            className="px-2.5 py-1.5 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 text-xs text-indigo-200 border border-indigo-500/40 flex items-center gap-1.5"
          >
            <Radio className="w-3.5 h-3.5" />
            Test Capture
          </button>
        </div>
      </div>

      {showSimPanel && (
        <form
          onSubmit={handleSimSubmit}
          className="rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-4 space-y-2.5"
        >
          <div className="text-xs font-semibold text-indigo-200">
            Controlled Pipeline Test Capture (validates HERO-SOS| parsing &amp; forwarding)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <input
              type="text"
              value={simSender}
              onChange={e => setSimSender(e.target.value)}
              placeholder="Sender phone"
              className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900"
            />
            <input
              type="text"
              value={simBody}
              onChange={e => setSimBody(e.target.value)}
              placeholder="HERO-SOS|id|lat|lng|ts|trigger"
              className="md:col-span-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSimPanel(false)}
              className="px-3 py-1 rounded text-xs text-slate-700 bg-slate-100"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={simSubmitting}
              className="px-3 py-1 rounded text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50"
            >
              {simSubmitting ? 'Capturing…' : 'Inject Test Packet'}
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-8 text-center text-xs text-slate-500">
          No captured emergency messages recorded on this Receiver yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map(item => {
            const source = inferCaptureSource(item.trigger);
            const stage = classifyDeliveryStage(item);
            const senderDisplay = revealMaskedSender
              ? item.userPhone || item.sender || 'Unknown'
              : maskPhoneNumber(item.userPhone || item.sender);
            const isQueued = item.pendingRelayCount > 0 || stage === 'Queued' || stage === 'Captured';
            return (
              <div
                key={item.alertId}
                className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MessageSquareText className="w-4 h-4 text-[#0E5AD6]" />
                    <span className="font-mono text-xs font-semibold text-slate-900">{item.alertId}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-300">
                      {source}
                    </span>
                    <span className={`text-[11px] px-2 py-0.5 rounded border ${stageBadgeStyle(stage)}`}>
                      {stage}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Captured: {formatTimestamp(item.firstSeenAt)}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-700">
                  <div>
                    <span className="text-slate-500 block">Sender (Redacted)</span>
                    <span className="font-mono">{senderDisplay}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Signal Type</span>
                    <span>{item.isStop ? 'HERO-STOP (Safe Signal)' : 'HERO-SOS Packet'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Queued Locally</span>
                    <span>{isQueued ? `Yes (${item.pendingRelayCount} pending)` : 'Cleared / Forwarded'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Packets Captured</span>
                    <span>{item.pingCount} frame(s)</span>
                  </div>
                </div>

                {item.lastRelayError && (
                  <div className="rounded bg-rose-950/40 border border-rose-500/30 px-2.5 py-1.5 text-[11px] text-rose-200 font-mono">
                    Capture/Relay Note: {redactDiagnosticText(item.lastRelayError)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
