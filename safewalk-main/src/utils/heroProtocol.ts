export interface HeroSosPayloadInput {
  alertId: string;
  lat: number | null;
  lng: number | null;
  trigger: string;
  userPhone: string;
  unixTimestamp?: number;
}

export interface HeroStopPayloadInput {
  alertId: string;
  unixTimestamp?: number;
}

export type ParsedHeroSmsPayload =
  | {
      type: 'ping';
      alertId: string;
      lat: number;
      lng: number;
      trigger: string;
      userPhone: string;
      unixTimestamp: number;
      timestampMs: number;
    }
  | {
      type: 'stop';
      alertId: string;
      unixTimestamp: number;
      timestampMs: number;
    };

function sanitizeSegment(value: string, fallback: string, maxLen: number): string {
  const cleaned = value.replace(/[|\r\n]/g, '').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

/**
 * Formats a compact single-segment (<= 160 chars) machine-parseable SOS SMS:
 * HERO-SOS|<alertId>|<lat>|<lng>|<trigger>|<userPhone>|<unixTimestamp>
 */
export function formatHeroSosPayload(input: HeroSosPayloadInput): string {
  const unixTs =
    typeof input.unixTimestamp === 'number' && Number.isFinite(input.unixTimestamp)
      ? Math.floor(input.unixTimestamp)
      : Math.floor(Date.now() / 1000);

  const alertId = sanitizeSegment(input.alertId, 'unknown-alert', 40);
  const latStr = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat.toFixed(5) : '0.00000';
  const lngStr = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng.toFixed(5) : '0.00000';
  const trigger = sanitizeSegment(input.trigger, 'manual', 16);
  const rawPhone = sanitizeSegment(input.userPhone.replace(/\s+/g, ''), 'anonymous', 20);
  const tsStr = String(unixTs);

  const fixedPrefix = `HERO-SOS|${alertId}|${latStr}|${lngStr}|${trigger}|`;
  const maxPhoneLen = Math.max(4, 160 - fixedPrefix.length - 1 - tsStr.length);
  const userPhone = rawPhone.slice(0, maxPhoneLen);

  return `${fixedPrefix}${userPhone}|${tsStr}`;
}

/**
 * Formats a compact single-segment SOS termination SMS:
 * HERO-STOP|<alertId>|<unixTimestamp>
 */
export function formatHeroStopPayload(input: HeroStopPayloadInput): string {
  const unixTs =
    typeof input.unixTimestamp === 'number' && Number.isFinite(input.unixTimestamp)
      ? Math.floor(input.unixTimestamp)
      : Math.floor(Date.now() / 1000);
  const alertId = sanitizeSegment(input.alertId, 'unknown-alert', 64);
  return `HERO-STOP|${alertId}|${unixTs}`;
}

/**
 * Parses incoming HERO-SOS or HERO-STOP payloads. Returns null for unrelated SMS.
 */
export function parseHeroSmsPayload(message: string): ParsedHeroSmsPayload | null {
  if (!message || typeof message !== 'string') return null;
  const trimmed = message.trim();

  if (trimmed.startsWith('HERO-SOS|')) {
    const parts = trimmed.split('|');
    if (parts.length !== 7) return null;
    const [, alertId, latRaw, lngRaw, trigger, userPhone, tsRaw] = parts;
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    const unixTimestamp = Number(tsRaw);
    if (
      !alertId.trim() ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      !Number.isFinite(unixTimestamp)
    ) {
      return null;
    }
    return {
      type: 'ping',
      alertId: alertId.trim(),
      lat,
      lng,
      trigger: trigger.trim() || 'manual',
      userPhone: userPhone.trim() || 'anonymous',
      unixTimestamp,
      timestampMs: unixTimestamp < 1e11 ? Math.round(unixTimestamp * 1000) : Math.round(unixTimestamp)
    };
  }

  if (trimmed.startsWith('HERO-STOP|')) {
    const parts = trimmed.split('|');
    if (parts.length !== 3) return null;
    const [, alertId, tsRaw] = parts;
    const unixTimestamp = Number(tsRaw);
    if (!alertId.trim() || !Number.isFinite(unixTimestamp)) {
      return null;
    }
    return {
      type: 'stop',
      alertId: alertId.trim(),
      unixTimestamp,
      timestampMs: unixTimestamp < 1e11 ? Math.round(unixTimestamp * 1000) : Math.round(unixTimestamp)
    };
  }

  return null;
}
