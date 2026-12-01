import crypto from 'crypto';
import db, { getActiveDistrictId } from '../../config/db';

export interface ReceiverHeartbeatInput {
  deviceId: string;
  deviceLabel?: string;
  platform?: string;
  appVersion?: string;
  registeredDistrictId?: string;
  smsCaptureEnabled?: boolean;
  notifCaptureEnabled?: boolean;
  backgroundRelayEnabled?: boolean;
  lastCaptureAt?: number | null;
  lastForwardAttemptAt?: number | null;
  lastAckAt?: number | null;
  queueDepth?: number;
  pendingCount?: number;
  failedCount?: number;
  lastErrorSummary?: string | null;
  diagnosticEvents?: Array<{
    level?: 'info' | 'warn' | 'error';
    category?: string;
    stage?: string;
    message?: string;
    createdAt?: number;
    metadata?: Record<string, unknown>;
  }>;
}

const SECRET_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /(x-hero-gateway-key|apikey|api_key|gateway_key|pin|password|secret|token)\s*[:=]\s*[^\s,;]+/gi
];

/**
 * Redacts tokens, API keys, passwords, PINs, and long raw phone numbers before storing or emitting logs.
 */
export function redactSensitiveText(input: unknown, maxLen = 280): string {
  if (input === null || input === undefined) return '';
  let text = String(input).trim();
  for (const rx of SECRET_PATTERNS) {
    text = text.replace(rx, '[REDACTED]');
  }
  // Mask 10+ digit phone sequences while keeping last 4 digits for operational correlation
  text = text.replace(/(\+?\d[\d\s-]{5,})(\d{4})/g, (_m, _prefix, tail) => `******${tail}`);
  if (text.length > maxLen) {
    text = `${text.slice(0, maxLen)}…`;
  }
  return text;
}

export function sanitizeDiagnosticMetadata(meta?: Record<string, unknown> | null): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const blockedKeys = new Set([
    'token',
    'jwt',
    'secret',
    'pin',
    'password',
    'gatewaykey',
    'x-hero-gateway-key',
    'apikey',
    'rawbody',
    'rawmessage'
  ]);
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (blockedKeys.has(k.toLowerCase())) {
      clean[k] = '[REDACTED]';
      continue;
    }
    if (typeof v === 'string') {
      clean[k] = redactSensitiveText(v, 160);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      clean[k] = v;
    }
  }
  return Object.keys(clean).length > 0 ? JSON.stringify(clean) : null;
}

export class ReceiverTelemetryService {
  static touchHealthCheck(deviceId?: string | null) {
    const cleanId = deviceId?.trim() || null;
    if (!cleanId) return;
    const now = Date.now();
    db.prepare(
      `INSERT INTO receiver_devices (device_id, registered_district_id, gateway_auth_valid, last_heartbeat_at, updated_at)
       VALUES (?, ?, 1, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         gateway_auth_valid = 1,
         last_heartbeat_at = excluded.last_heartbeat_at,
         updated_at = excluded.updated_at`
    ).run(cleanId, getActiveDistrictId(), now, now);
  }

  static recordHeartbeat(input: ReceiverHeartbeatInput) {
    const deviceId = input.deviceId.trim();
    const now = Date.now();
    const districtId = input.registeredDistrictId?.trim() || getActiveDistrictId();
    const redactedError = input.lastErrorSummary ? redactSensitiveText(input.lastErrorSummary, 220) : null;

    db.prepare(
      `INSERT INTO receiver_devices (
         device_id, device_label, platform, app_version, registered_district_id,
         sms_capture_enabled, notif_capture_enabled, background_relay_enabled, gateway_auth_valid,
         last_heartbeat_at, last_capture_at, last_forward_attempt_at, last_ack_at,
         queue_depth, pending_count, failed_count, last_error_summary, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         device_label = COALESCE(excluded.device_label, receiver_devices.device_label),
         platform = COALESCE(excluded.platform, receiver_devices.platform),
         app_version = COALESCE(excluded.app_version, receiver_devices.app_version),
         registered_district_id = excluded.registered_district_id,
         sms_capture_enabled = excluded.sms_capture_enabled,
         notif_capture_enabled = excluded.notif_capture_enabled,
         background_relay_enabled = excluded.background_relay_enabled,
         gateway_auth_valid = 1,
         last_heartbeat_at = excluded.last_heartbeat_at,
         last_capture_at = COALESCE(excluded.last_capture_at, receiver_devices.last_capture_at),
         last_forward_attempt_at = COALESCE(excluded.last_forward_attempt_at, receiver_devices.last_forward_attempt_at),
         last_ack_at = COALESCE(excluded.last_ack_at, receiver_devices.last_ack_at),
         queue_depth = excluded.queue_depth,
         pending_count = excluded.pending_count,
         failed_count = excluded.failed_count,
         last_error_summary = excluded.last_error_summary,
         updated_at = excluded.updated_at`
    ).run(
      deviceId,
      input.deviceLabel ? redactSensitiveText(input.deviceLabel, 80) : null,
      input.platform ? redactSensitiveText(input.platform, 40) : null,
      input.appVersion ? redactSensitiveText(input.appVersion, 40) : null,
      districtId,
      input.smsCaptureEnabled === false ? 0 : 1,
      input.notifCaptureEnabled === false ? 0 : 1,
      input.backgroundRelayEnabled === false ? 0 : 1,
      now,
      input.lastCaptureAt ?? null,
      input.lastForwardAttemptAt ?? null,
      input.lastAckAt ?? null,
      Math.max(0, Math.round(input.queueDepth || 0)),
      Math.max(0, Math.round(input.pendingCount || 0)),
      Math.max(0, Math.round(input.failedCount || 0)),
      redactedError,
      now
    );

    if (Array.isArray(input.diagnosticEvents)) {
      const insertLog = db.prepare(
        `INSERT INTO receiver_diagnostic_logs (id, device_id, level, category, stage, message, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ev of input.diagnosticEvents.slice(0, 25)) {
        if (!ev?.message) continue;
        const level = ev.level === 'warn' || ev.level === 'error' ? ev.level : 'info';
        insertLog.run(
          `rlog_${crypto.randomUUID().slice(0, 12)}`,
          deviceId,
          level,
          redactSensitiveText(ev.category || 'relay', 40) || 'relay',
          ev.stage ? redactSensitiveText(ev.stage, 40) : null,
          redactSensitiveText(ev.message, 280),
          sanitizeDiagnosticMetadata(ev.metadata),
          typeof ev.createdAt === 'number' && Number.isFinite(ev.createdAt) ? ev.createdAt : now
        );
      }
    }

    return this.getDeviceRecord(deviceId);
  }

  static logDeliveryDiagnostic(
    deviceId: string,
    level: 'info' | 'warn' | 'error',
    category: string,
    stage: string | null,
    message: string,
    metadata?: Record<string, unknown>
  ) {
    const cleanDevice = deviceId?.trim() || 'gateway_default';
    db.prepare(
      `INSERT INTO receiver_diagnostic_logs (id, device_id, level, category, stage, message, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `rlog_${crypto.randomUUID().slice(0, 12)}`,
      cleanDevice,
      level,
      redactSensitiveText(category, 40) || 'delivery',
      stage ? redactSensitiveText(stage, 40) : null,
      redactSensitiveText(message, 280),
      sanitizeDiagnosticMetadata(metadata),
      Date.now()
    );
  }

  static getDeviceRecord(deviceId: string) {
    const row = db
      .prepare(
        `SELECT device_id as deviceId, device_label as deviceLabel, platform, app_version as appVersion,
                registered_district_id as registeredDistrictId,
                sms_capture_enabled as smsCaptureEnabled, notif_capture_enabled as notifCaptureEnabled,
                background_relay_enabled as backgroundRelayEnabled, gateway_auth_valid as gatewayAuthValid,
                last_heartbeat_at as lastHeartbeatAt, last_capture_at as lastCaptureAt,
                last_forward_attempt_at as lastForwardAttemptAt, last_ack_at as lastAckAt,
                queue_depth as queueDepth, pending_count as pendingCount, failed_count as failedCount,
                last_error_summary as lastErrorSummary, updated_at as updatedAt
         FROM receiver_devices WHERE device_id = ?`
      )
      .get(deviceId) as any;

    if (!row) return null;
    return {
      ...row,
      smsCaptureEnabled: Boolean(row.smsCaptureEnabled),
      notifCaptureEnabled: Boolean(row.notifCaptureEnabled),
      backgroundRelayEnabled: Boolean(row.backgroundRelayEnabled),
      gatewayAuthValid: Boolean(row.gatewayAuthValid)
    };
  }

  static getDiagnosticsForDevice(deviceId: string, limit = 80) {
    const device = this.getDeviceRecord(deviceId);
    const logs = db
      .prepare(
        `SELECT id, device_id as deviceId, level, category, stage, message, metadata_json as metadataJson, created_at as createdAt
         FROM receiver_diagnostic_logs
         WHERE device_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(deviceId, Math.min(Math.max(1, limit), 200)) as any[];

    return {
      device,
      logs: logs.map(l => ({
        ...l,
        message: redactSensitiveText(l.message, 280),
        metadata: l.metadataJson ? JSON.parse(l.metadataJson) : null
      }))
    };
  }

  static listFleetDiagnostics(limit = 50) {
    const devices = db
      .prepare(
        `SELECT device_id as deviceId, device_label as deviceLabel, platform, app_version as appVersion,
                registered_district_id as registeredDistrictId,
                sms_capture_enabled as smsCaptureEnabled, notif_capture_enabled as notifCaptureEnabled,
                background_relay_enabled as backgroundRelayEnabled, gateway_auth_valid as gatewayAuthValid,
                last_heartbeat_at as lastHeartbeatAt, last_capture_at as lastCaptureAt,
                last_forward_attempt_at as lastForwardAttemptAt, last_ack_at as lastAckAt,
                queue_depth as queueDepth, pending_count as pendingCount, failed_count as failedCount,
                last_error_summary as lastErrorSummary, updated_at as updatedAt
         FROM receiver_devices
         ORDER BY updated_at DESC
         LIMIT 50`
      )
      .all() as any[];

    const logs = db
      .prepare(
        `SELECT id, device_id as deviceId, level, category, stage, message, metadata_json as metadataJson, created_at as createdAt
         FROM receiver_diagnostic_logs
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(Math.min(Math.max(1, limit), 200)) as any[];

    return {
      devices: devices.map(d => ({
        ...d,
        smsCaptureEnabled: Boolean(d.smsCaptureEnabled),
        notifCaptureEnabled: Boolean(d.notifCaptureEnabled),
        backgroundRelayEnabled: Boolean(d.backgroundRelayEnabled),
        gatewayAuthValid: Boolean(d.gatewayAuthValid)
      })),
      logs: logs.map(l => ({
        ...l,
        message: redactSensitiveText(l.message, 280),
        metadata: l.metadataJson ? JSON.parse(l.metadataJson) : null
      }))
    };
  }
}
