import React from 'react';
import { AlertOctagon, RefreshCw, RotateCcw } from 'lucide-react';
import {
  classifyDeliveryStage,
  formatTimestamp,
  HeroGatewayStatus,
  NativeSmsAlertRow,
  redactDiagnosticText,
  stageBadgeStyle
} from './receiverTypes';

interface Props {
  alerts: NativeSmsAlertRow[];
  gatewayStatus: HeroGatewayStatus;
  isFlushing: boolean;
  onRetryAllFailed: () => void;
  onRetrySingleAlert: (alertId: string) => void;
  onFlushQueue: () => void;
}

export const ReceiverRetrySection: React.FC<Props> = ({
  alerts,
  gatewayStatus,
  isFlushing,
  onRetryAllFailed,
  onRetrySingleAlert,
  onFlushQueue
}) => {
  const attentionItems = alerts.filter(item => {
    const stage = classifyDeliveryStage(item);
    return (
      stage === 'Failed' ||
      stage === 'Forwarding attempted' ||
      stage === 'Queued' ||
      stage === 'Captured' ||
      Boolean(item.lastRelayError)
    );
  });

  const failedCount = attentionItems.filter(a => classifyDeliveryStage(a) === 'Failed').length;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 text-amber-600" />
            Retry &amp; Failure Management
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Failed items, backoff retries, and stalled relay packets. Retries use idempotency keys to avoid duplicate backend incidents.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onFlushQueue}
            disabled={isFlushing}
            className="px-3 py-1.5 rounded-lg bg-[#0E5AD6] hover:bg-[#0B49B0] text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFlushing ? 'animate-spin' : ''}`} />
            Drain Queue ({gatewayStatus.pendingCount})
          </button>
          <button
            type="button"
            onClick={onRetryAllFailed}
            disabled={isFlushing || failedCount === 0}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Requeue All Failed ({failedCount})
          </button>
        </div>
      </div>

      {attentionItems.length === 0 ? (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/15 p-8 text-center text-xs text-emerald-700">
          All captured packets have been forwarded and acknowledged by the backend. No pending retries or failures.
        </div>
      ) : (
        <div className="space-y-2.5">
          {attentionItems.map(item => {
            const stage = classifyDeliveryStage(item);
            return (
              <div
                key={item.alertId}
                className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-[240px] flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900">{item.alertId}</span>
                    <span className={`px-2 py-0.5 rounded border text-[11px] ${stageBadgeStyle(stage)}`}>
                      {stage}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Attempts: {item.forwardingAttempts ?? item.pendingRelayCount ?? 0}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Last updated: {formatTimestamp(item.lastUpdatedAt)} · Pending packets: {item.pendingRelayCount}
                  </div>
                  <div className="text-[11px] font-mono text-red-700">
                    {item.lastRelayError
                      ? `Last error: ${redactDiagnosticText(item.lastRelayError, 180)}`
                      : 'Awaiting network connectivity or WorkManager scheduled backoff window'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onRetrySingleAlert(item.alertId)}
                  disabled={isFlushing}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-sky-200 border border-slate-300 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry Packet
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
