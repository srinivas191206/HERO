import React from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  MessageSquare,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff
} from 'lucide-react';
import {
  classifyDeliveryStage,
  formatTimestamp,
  HeroGatewayStatus,
  NativeSmsAlertRow,
  ReceiverHealthCheckResult
} from './receiverTypes';

interface Props {
  deviceId: string;
  isNativeAndroid: boolean;
  gatewayStatus: HeroGatewayStatus;
  healthCheck: ReceiverHealthCheckResult;
  alerts: NativeSmsAlertRow[];
  isCheckingHealth: boolean;
  isFlushing: boolean;
  onRefreshHealth: () => void;
  onFlushQueue: () => void;
  onOpenTab: (tab: 'captures' | 'queue' | 'retries' | 'health' | 'diagnostics') => void;
}

export const ReceiverOverviewSection: React.FC<Props> = ({
  deviceId,
  isNativeAndroid,
  gatewayStatus,
  healthCheck,
  alerts,
  isCheckingHealth,
  isFlushing,
  onRefreshHealth,
  onFlushQueue,
  onOpenTab
}) => {
  const stageCounts = alerts.reduce(
    (acc, item) => {
      const stage = classifyDeliveryStage(item);
      acc[stage] = (acc[stage] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>
  );

  const lastCaptureAt = alerts.reduce<number | null>((max, a) => {
    const ts = a.lastUpdatedAt || a.firstSeenAt;
    return !max || ts > max ? ts : max;
  }, null);

  const lastAckAt = alerts.reduce<number | null>((max, a) => {
    if (!a.forwardedAt) return max;
    return !max || a.forwardedAt > max ? a.forwardedAt : max;
  }, null);

  const pendingOrRetry =
    (stageCounts['Captured'] || 0) +
    (stageCounts['Queued'] || 0) +
    (stageCounts['Forwarding attempted'] || 0);
  const ackedCount = (stageCounts['Acknowledged'] || 0) + (stageCounts['Backend received'] || 0);
  const failedCount = stageCounts['Failed'] || 0;

  return (
    <div className="space-y-4">
      {/* Separation-of-concerns technical disclaimer */}
      <div className="rounded-xl border border-sky-500/30 bg-sky-950/30 px-4 py-3 text-xs text-sky-200 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#0E5AD6] shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-sky-100">Technical Capture &amp; Relay Gateway Only:</span>{' '}
          This Receiver console monitors SMS/Notification capture, local queueing, forwarding retries, and backend acknowledgement.
          Human incident verification, dispatch, and closure occur strictly inside authorized City, District, and Station portals.
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Backend Link</span>
            {healthCheck.reachable && healthCheck.gatewayAuthorized ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-red-600" />
            )}
          </div>
          <div className="mt-1.5 text-base font-bold text-slate-900">
            {healthCheck.reachable && healthCheck.gatewayAuthorized
              ? 'Reachable & Authorized'
              : healthCheck.reachable
                ? 'Auth Check Failed'
                : 'Backend Unreachable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 truncate">
            Last verified: {formatTimestamp(healthCheck.checkedAt)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Queue Depth</span>
            <Activity className="w-3.5 h-3.5 text-[#0E5AD6]" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">{alerts.length}</div>
          <div className="mt-1 text-[11px] text-slate-500">
            {pendingOrRetry} pending/forwarding · {gatewayStatus.pendingCount} native queue
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Backend Acked</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-emerald-700">{ackedCount}</div>
          <div className="mt-1 text-[11px] text-slate-500">
            Today forwarded: {gatewayStatus.forwardedTodayCount ?? gatewayStatus.relayedCount ?? ackedCount}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Failed / Attention</span>
            <AlertTriangle className={`w-3.5 h-3.5 ${failedCount > 0 ? 'text-red-600' : 'text-slate-500'}`} />
          </div>
          <div className={`mt-1.5 text-2xl font-bold ${failedCount > 0 ? 'text-red-700' : 'text-slate-800'}`}>
            {failedCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Retry-pending: {stageCounts['Forwarding attempted'] || 0}
          </div>
        </div>
      </div>

      {/* Receiver Subsystem Health Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Server className="w-4 h-4 text-[#0E5AD6]" />
              Capture &amp; Relay Pipeline Status
            </h3>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-300">
              {deviceId}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex items-center justify-between">
              <span className="text-slate-500 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-[#0E5AD6]" /> SMS Capture
              </span>
              <span className={gatewayStatus.smsPermissionGranted ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                {isNativeAndroid
                  ? gatewayStatus.smsPermissionGranted
                    ? 'Permitted'
                    : 'Permission Missing'
                  : 'Web Monitor Mode'}
              </span>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex items-center justify-between">
              <span className="text-slate-500 flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-indigo-400" /> Notification Listener
              </span>
              <span className={gatewayStatus.listenerBound ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                {isNativeAndroid
                  ? gatewayStatus.listenerBound
                    ? 'Bound'
                    : gatewayStatus.notificationScraperEnabled
                      ? 'Rebinding'
                      : 'Disabled'
                  : 'N/A (Web)'}
              </span>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex items-center justify-between">
              <span className="text-slate-500 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-emerald-600" /> Relay Foreground Service
              </span>
              <span className={gatewayStatus.serviceRunning ? 'text-emerald-700 font-semibold' : gatewayStatus.enabled ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
                {isNativeAndroid
                  ? gatewayStatus.serviceRunning
                    ? 'Running'
                    : gatewayStatus.enabled
                      ? 'Standby'
                      : 'Paused'
                  : 'Browser Sync'}
              </span>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex items-center justify-between">
              <span className="text-slate-500 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-500" /> Last Capture
              </span>
              <span className="text-slate-800 truncate max-w-[140px]">{formatTimestamp(lastCaptureAt)}</span>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200">
            <span>Last backend ack: {formatTimestamp(lastAckAt)}</span>
            <span>Endpoint: {gatewayStatus.backendUrl}</span>
          </div>
        </div>

        {/* 7-Stage Pipeline Breakdown */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">7-Stage Delivery Telemetry</h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onRefreshHealth}
                disabled={isCheckingHealth}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs flex items-center gap-1.5 border border-slate-300 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isCheckingHealth ? 'animate-spin' : ''}`} />
                Verify Health
              </button>
              <button
                type="button"
                onClick={onFlushQueue}
                disabled={isFlushing}
                className="px-2.5 py-1 rounded-lg bg-[#0E5AD6] hover:bg-[#0B49B0] text-white text-xs font-medium disabled:opacity-50"
              >
                {isFlushing ? 'Flushing…' : 'Flush Queue'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {(
              [
                'Captured',
                'Queued',
                'Forwarding attempted',
                'Backend received',
                'Acknowledged',
                'Failed',
                'Unknown'
              ] as const
            ).map(stage => (
              <div
                key={stage}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between"
              >
                <span className="text-slate-700 truncate">{stage}</span>
                <span className="font-mono font-bold text-slate-900">{stageCounts[stage] || 0}</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => onOpenTab('captures')}
              className="text-xs px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800"
            >
              Inspect Captures
            </button>
            <button
              type="button"
              onClick={() => onOpenTab('queue')}
              className="text-xs px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800"
            >
              View Delivery Queue
            </button>
            {failedCount > 0 && (
              <button
                type="button"
                onClick={() => onOpenTab('retries')}
                className="text-xs px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-200"
              >
                Manage {failedCount} Failed Item(s)
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
