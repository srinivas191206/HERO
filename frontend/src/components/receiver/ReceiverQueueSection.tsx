import React, { useState } from 'react';
import { ArrowRightLeft, Info } from 'lucide-react';
import {
  classifyDeliveryStage,
  formatTimestamp,
  inferCaptureSource,
  NativeSmsAlertRow,
  ReceiverDeliveryStage,
  redactDiagnosticText,
  stageBadgeStyle
} from './receiverTypes';

interface Props {
  alerts: NativeSmsAlertRow[];
  onRetryAlert?: (alertId: string) => void;
}

const STAGES: ReceiverDeliveryStage[] = [
  'Captured',
  'Queued',
  'Forwarding attempted',
  'Backend received',
  'Acknowledged',
  'Failed',
  'Unknown'
];

export const ReceiverQueueSection: React.FC<Props> = ({ alerts, onRetryAlert }) => {
  const [stageFilter, setStageFilter] = useState<'all' | ReceiverDeliveryStage>('all');

  const rows = alerts
    .map(item => ({ item, stage: classifyDeliveryStage(item) }))
    .filter(({ stage }) => stageFilter === 'all' || stage === stageFilter);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3 text-xs text-slate-700 flex items-start gap-2">
        <Info className="w-4 h-4 text-[#0E5AD6] shrink-0 mt-0.5" />
        <div>
          Delivery stages track transport reliability only (<strong>Captured → Queued → Forwarding attempted → Backend received → Acknowledged</strong>).
          Backend acknowledgement confirms server persistence, not incident verification.
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setStageFilter('all')}
          className={`px-2.5 py-1 rounded-lg text-xs border ${
            stageFilter === 'all'
              ? 'bg-[#0E5AD6] text-white border-sky-500'
              : 'bg-white shadow-xs text-slate-700 border-slate-200 hover:bg-slate-100'
          }`}
        >
          All ({alerts.length})
        </button>
        {STAGES.map(stage => {
          const count = alerts.filter(a => classifyDeliveryStage(a) === stage).length;
          return (
            <button
              key={stage}
              type="button"
              onClick={() => setStageFilter(stage)}
              className={`px-2.5 py-1 rounded-lg text-xs border ${
                stageFilter === stage
                  ? 'bg-[#0E5AD6] text-white border-sky-500'
                  : 'bg-white shadow-xs text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {stage} ({count})
            </button>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-8 text-center text-xs text-slate-500">
          No delivery queue records match this filter.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5">Local Queue / Alert ID</th>
                <th className="px-3 py-2.5">Source</th>
                <th className="px-3 py-2.5">Delivery Stage</th>
                <th className="px-3 py-2.5">Attempts</th>
                <th className="px-3 py-2.5">Created / Updated</th>
                <th className="px-3 py-2.5">Backend Ack ID</th>
                <th className="px-3 py-2.5">Last Error</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rows.map(({ item, stage }) => (
                <tr key={item.alertId} className="hover:bg-slate-100">
                  <td className="px-3 py-2.5 font-mono text-slate-900">{item.alertId}</td>
                  <td className="px-3 py-2.5 text-slate-700">{inferCaptureSource(item.trigger)}</td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] ${stageBadgeStyle(stage)}`}>
                      <ArrowRightLeft className="w-3 h-3" />
                      {stage}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-800">
                    {item.forwardingAttempts ?? (item.relayedCount > 0 ? 1 : 0)}
                  </td>
                  <td className="px-3 py-2.5 text-slate-500">
                    <div>{formatTimestamp(item.firstSeenAt)}</div>
                    <div className="text-[10px] text-slate-500">Upd: {formatTimestamp(item.lastUpdatedAt)}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-emerald-700">
                    {item.backendIncidentId || (stage === 'Backend received' ? 'Received (ID pending)' : '—')}
                  </td>
                  <td className="px-3 py-2.5 max-w-[200px] truncate text-red-700 font-mono text-[11px]">
                    {item.lastRelayError ? redactDiagnosticText(item.lastRelayError, 90) : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {onRetryAlert && (stage === 'Failed' || stage === 'Queued' || stage === 'Forwarding attempted') ? (
                      <button
                        type="button"
                        onClick={() => onRetryAlert(item.alertId)}
                        className="px-2 py-1 rounded bg-[#0E5AD6]/25 hover:bg-[#0E5AD6]/40 text-sky-200 border border-sky-500/40 text-[11px]"
                      >
                        Retry
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">Synced</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
