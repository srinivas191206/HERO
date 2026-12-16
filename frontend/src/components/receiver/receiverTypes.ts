import type { DeliveryStatus, HeroAppProfile, HeroGatewayStatus, NativeSmsAlertRow } from '../../plugins/HeroSmsGatewayPlugin';

export type ReceiverDeliveryStage =
  | 'Captured'
  | 'Queued'
  | 'Forwarding attempted'
  | 'Backend received'
  | 'Acknowledged'
  | 'Failed'
  | 'Unknown';

export interface ReceiverHealthCheckResult {
  reachable: boolean;
  gatewayAuthorized: boolean;
  ingestionReady: boolean;
  serverTime: number | null;
  checkedAt: number;
  statusCode: number | null;
  error: string | null;
}

export interface ReceiverDiagnosticLogEntry {
  id: string;
  deviceId: string;
  level: 'info' | 'warn' | 'error';
  category: string;
  stage: string | null;
  message: string;
  metadata?: Record<string, unknown> | null;
  createdAt: number;
}

export interface ReceiverBackendDevice {
  deviceId: string;
  deviceLabel: string | null;
  platform: string | null;
  appVersion: string | null;
  smsCaptureEnabled: boolean;
  notifCaptureEnabled: boolean;
  backgroundRelayEnabled: boolean;
  gatewayAuthValid: boolean;
  lastHeartbeatAt: number | null;
  lastCaptureAt: number | null;
  lastForwardAttemptAt: number | null;
  lastAckAt: number | null;
  queueDepth: number;
  pendingCount: number;
  failedCount: number;
  lastErrorSummary: string | null;
}

export type ReceiverConsoleTab =
  | 'overview'
  | 'captures'
  | 'queue'
  | 'retries'
  | 'health'
  | 'diagnostics';

export type { DeliveryStatus, HeroAppProfile, HeroGatewayStatus, NativeSmsAlertRow };

/**
 * Redacts tokens, gateway keys, PINs, passwords, and long phone numbers from diagnostic text.
 */
export function redactDiagnosticText(raw: string | null | undefined, maxLen = 220): string {
  if (!raw) return '';
  let out = String(raw).trim();
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, '[REDACTED_TOKEN]');
  out = out.replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED_JWT]');
  out = out.replace(
    /(x-hero-gateway-key|apikey|api_key|gateway_key|pin|password|secret|token)\s*[:=]\s*[^\s,;]+/gi,
    '$1=[REDACTED]'
  );
  if (out.length > maxLen) {
    out = `${out.slice(0, maxLen)}…`;
  }
  return out;
}

export function maskPhoneNumber(phone: string | null | undefined): string {
  if (!phone) return 'Unknown sender';
  const clean = phone.trim();
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, Math.min(3, clean.length - 4))}••••${clean.slice(-4)}`;
}

export function classifyDeliveryStage(row: Partial<NativeSmsAlertRow>): ReceiverDeliveryStage {
  const ds = row.deliveryStatus;
  if (ds === 'FAILED') return 'Failed';
  if (ds === 'FORWARDED') {
    return row.backendIncidentId ? 'Acknowledged' : 'Backend received';
  }
  if (ds === 'FORWARDING' || ds === 'RETRY_PENDING') return 'Forwarding attempted';
  if (ds === 'QUEUED') return 'Queued';
  if (ds === 'CAPTURED') return 'Captured';

  if (row.pendingRelayCount && row.pendingRelayCount > 0) {
    return row.forwardingAttempts && row.forwardingAttempts > 0 ? 'Forwarding attempted' : 'Queued';
  }
  if (row.relayedCount && row.relayedCount > 0) {
    return row.backendIncidentId ? 'Acknowledged' : 'Backend received';
  }
  if (row.lastRelayError) return 'Failed';
  return 'Unknown';
}

export function stageBadgeStyle(stage: ReceiverDeliveryStage): string {
  switch (stage) {
    case 'Acknowledged':
      return 'bg-emerald-500/15 text-emerald-700 border-emerald-500/40';
    case 'Backend received':
      return 'bg-teal-500/15 text-teal-300 border-teal-500/40';
    case 'Forwarding attempted':
      return 'bg-amber-500/15 text-amber-700 border-amber-500/40';
    case 'Queued':
      return 'bg-sky-500/15 text-[#0E5AD6] border-sky-500/40';
    case 'Captured':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40';
    case 'Failed':
      return 'bg-rose-500/20 text-red-700 border-rose-500/50';
    default:
      return 'bg-slate-700/40 text-slate-700 border-slate-600/50';
  }
}

export function inferCaptureSource(trigger?: string | null): 'SMS' | 'Notification' | 'Simulation' | 'Unknown' {
  const t = (trigger || '').toLowerCase();
  if (!t) return 'Unknown';
  if (t.includes('notif')) return 'Notification';
  if (t.includes('sim') || t.includes('test')) return 'Simulation';
  if (t.includes('sms') || t.includes('inbox') || t.includes('manual') || t.includes('safewalk')) return 'SMS';
  return 'Unknown';
}

export function formatTimestamp(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return 'Never';
  return new Date(ts).toLocaleString();
}
