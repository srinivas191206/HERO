'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Cloud, RefreshCw, WifiOff } from 'lucide-react';

interface SyncStatusBannerProps {
  isOnline: boolean;
  isCachedData?: boolean;
  lastSyncedAt: number | null;
  pendingCount?: number;
  failedCount?: number;
  conflictCount?: number;
  cloudConfigured?: boolean;
  cloudReachable?: boolean;
  cloudPendingCount?: number;
  isSyncing?: boolean;
  onSyncNow?: () => void;
}

export const SyncStatusBanner: React.FC<SyncStatusBannerProps> = ({
  isOnline,
  isCachedData = false,
  lastSyncedAt,
  pendingCount = 0,
  failedCount = 0,
  conflictCount = 0,
  cloudConfigured,
  cloudReachable,
  cloudPendingCount = 0,
  isSyncing = false,
  onSyncNow
}) => {
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const ageSec = lastSyncedAt ? Math.max(0, Math.round((nowTick - lastSyncedAt) / 1000)) : null;
  const ageLabel =
    ageSec == null
      ? 'Not synced'
      : ageSec < 60
        ? `${ageSec}s ago`
        : ageSec < 3600
          ? `${Math.floor(ageSec / 60)}m ago`
          : `${Math.floor(ageSec / 3600)}h ago`;

  const isStale = Boolean(isCachedData || !isOnline || (ageSec != null && ageSec > 180));

  return (
    <div
      className={`rounded-xl border px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
        conflictCount > 0 || failedCount > 0
          ? 'bg-rose-50 border-rose-200 text-rose-900'
          : !isOnline || isStale
            ? 'bg-amber-50 border-amber-200 text-amber-950'
            : 'bg-white border-slate-200 text-slate-700'
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1.5 font-bold">
          {!isOnline ? (
            <>
              <WifiOff className="w-3.5 h-3.5 text-amber-700" />
              <span>OFFLINE (CACHED SNAPSHOT)</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>ONLINE</span>
            </>
          )}
        </span>

        <span className="text-[11px] font-mono">
          Last Sync:{' '}
          <strong>
            {lastSyncedAt ? `${new Date(lastSyncedAt).toLocaleTimeString()} (${ageLabel})` : 'Never'}
          </strong>
        </span>

        {pendingCount > 0 && (
          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-black text-[10px]">
            {pendingCount} PENDING SYNC
          </span>
        )}

        {failedCount > 0 && (
          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-900 border border-rose-300 font-black text-[10px]">
            {failedCount} FAILED
          </span>
        )}

        {conflictCount > 0 && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white font-black text-[10px]">
            <AlertTriangle className="w-3 h-3" />
            {conflictCount} CONFLICT{conflictCount > 1 ? 'S' : ''}
          </span>
        )}

        {typeof cloudConfigured === 'boolean' && (
          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600">
            <Cloud className="w-3.5 h-3.5 text-sky-600" />
            {!cloudConfigured
              ? 'Local Mode (No Cloud)'
              : cloudReachable
                ? cloudPendingCount > 0
                  ? `Cloud Sync Pending (${cloudPendingCount})`
                  : 'Cloud Synced'
                : `Cloud Unreachable (${cloudPendingCount} pending)`}
          </span>
        )}
      </div>

      {onSyncNow && (
        <button
          type="button"
          onClick={onSyncNow}
          disabled={isSyncing}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-bold disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
          {isSyncing ? 'Syncing...' : 'Sync Now'}
        </button>
      )}
    </div>
  );
};
