import React, { useState } from 'react';
import { BatteryCharging, BellRing, CheckCircle2, KeyRound, Play, RefreshCw, ShieldAlert, Square, Wifi } from 'lucide-react';
import { formatTimestamp, HeroGatewayStatus, ReceiverHealthCheckResult } from './receiverTypes';

interface Props {
  deviceId: string;
  isNativeAndroid: boolean;
  gatewayStatus: HeroGatewayStatus;
  healthCheck: ReceiverHealthCheckResult;
  gatewayKeyConfigured: boolean;
  isCheckingHealth: boolean;
  onRefreshHealth: () => void;
  onStartGateway: () => void;
  onStopGateway: () => void;
  onOpenNotificationSettings: () => void;
  onSaveEndpointConfig: (backendUrl: string, newGatewayKey?: string) => Promise<void>;
}

export const ReceiverHealthSection: React.FC<Props> = ({
  deviceId,
  isNativeAndroid,
  gatewayStatus,
  healthCheck,
  gatewayKeyConfigured,
  isCheckingHealth,
  onRefreshHealth,
  onStartGateway,
  onStopGateway,
  onOpenNotificationSettings,
  onSaveEndpointConfig
}) => {
  const [backendUrlInput, setBackendUrlInput] = useState(gatewayStatus.backendUrl || 'http://localhost:5001');
  const [gatewayKeyInput, setGatewayKeyInput] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveEndpointConfig(backendUrlInput.trim(), gatewayKeyInput.trim() || undefined);
      setGatewayKeyInput('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Live Reachability & Device Registration */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Wifi className="w-4 h-4 text-sky-400" />
              Backend Connectivity &amp; Gateway Auth
            </h3>
            <button
              type="button"
              onClick={onRefreshHealth}
              disabled={isCheckingHealth}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700 flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isCheckingHealth ? 'animate-spin' : ''}`} />
              Run Probe
            </button>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
              <span className="text-slate-400">Device Identity</span>
              <span className="font-mono text-slate-100">{deviceId}</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
              <span className="text-slate-400">Backend Reachability (`/api/receiver/health`)</span>
              <span className={healthCheck.reachable ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                {healthCheck.reachable ? `Online (HTTP ${healthCheck.statusCode ?? 200})` : 'Unreachable'}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
              <span className="text-slate-400">Gateway Key Configured &amp; Validated</span>
              <span className={healthCheck.gatewayAuthorized && gatewayKeyConfigured ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
                {healthCheck.gatewayAuthorized ? 'Authorized (Key Redacted)' : 'Unverified / Invalid Key'}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-400">Server Clock / Check Time</span>
              <span className="text-slate-300">{formatTimestamp(healthCheck.serverTime || healthCheck.checkedAt)}</span>
            </div>
          </div>

          {healthCheck.error && (
            <div className="rounded-lg bg-rose-950/35 border border-rose-500/30 p-2.5 text-[11px] font-mono text-rose-200">
              Probe Error: {healthCheck.error}
            </div>
          )}
        </div>

        {/* Android Device Permissions & Service Health */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <BellRing className="w-4 h-4 text-indigo-400" />
              Android Device Permissions &amp; Services
            </h3>
            {isNativeAndroid && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onStartGateway}
                  className="px-2.5 py-1 rounded bg-emerald-600/25 hover:bg-emerald-600/40 text-emerald-200 border border-emerald-500/40 text-xs flex items-center gap-1"
                >
                  <Play className="w-3 h-3" /> Start
                </button>
                <button
                  type="button"
                  onClick={onStopGateway}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs flex items-center gap-1"
                >
                  <Square className="w-3 h-3" /> Pause
                </button>
              </div>
            )}
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
              <span className="text-slate-400">SMS Permissions (`RECEIVE_SMS` / `READ_SMS`)</span>
              <span className={gatewayStatus.smsPermissionGranted ? 'text-emerald-300' : 'text-amber-300'}>
                {isNativeAndroid ? (gatewayStatus.smsPermissionGranted ? 'Granted' : 'Missing') : 'Native Android Only'}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
              <span className="text-slate-400">Notification Listener Access</span>
              <div className="flex items-center gap-2">
                <span className={gatewayStatus.listenerBound ? 'text-emerald-300' : 'text-amber-300'}>
                  {isNativeAndroid
                    ? gatewayStatus.listenerBound
                      ? 'Bound'
                      : gatewayStatus.notificationScraperEnabled
                        ? 'Enabled (Rebinding)'
                        : 'Disabled'
                    : 'Native Android Only'}
                </span>
                {isNativeAndroid && (
                  <button
                    type="button"
                    onClick={onOpenNotificationSettings}
                    className="px-2 py-0.5 rounded bg-indigo-600/30 text-indigo-200 border border-indigo-500/40 text-[11px]"
                  >
                    Open Settings
                  </button>
                )}
              </div>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
              <span className="text-slate-400">Foreground Relay &amp; WorkManager</span>
              <span className={gatewayStatus.serviceRunning ? 'text-emerald-300' : 'text-slate-300'}>
                {isNativeAndroid
                  ? gatewayStatus.serviceRunning
                    ? 'Active + WorkManager Armed'
                    : 'Idle / WorkManager Armed'
                  : 'Web Telemetry Mode'}
              </span>
            </div>
            <div className="rounded-lg bg-amber-950/20 border border-amber-500/30 p-2.5 text-[11px] text-amber-200 flex items-start gap-2">
              <BatteryCharging className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Keep Android Battery Optimization set to <strong>Unrestricted</strong> for HERO Receiver so OEM Doze policies do not delay WorkManager retries.
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Technical Endpoint & Gateway Key Update (Never displays secret values in plain text) */}
      <form onSubmit={handleSave} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-400" />
            Relay Endpoint Configuration
          </h3>
          <span className="text-[11px] text-slate-400 flex items-center gap-1">
            {gatewayKeyConfigured ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Gateway key stored securely (never echoed)
              </>
            ) : (
              <>
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400" /> Using development gateway key
              </>
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Backend API Base URL</label>
            <input
              type="text"
              value={backendUrlInput}
              onChange={e => setBackendUrlInput(e.target.value)}
              placeholder="http://192.168.1.10:5001"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              Rotate Gateway Key (leave blank to retain current)
            </label>
            <input
              type="password"
              value={gatewayKeyInput}
              onChange={e => setGatewayKeyInput(e.target.value)}
              placeholder="••••••••••••••••"
              autoComplete="off"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white disabled:opacity-50"
          >
            {saving ? 'Applying…' : 'Update Relay Configuration'}
          </button>
        </div>
      </form>
    </div>
  );
};
