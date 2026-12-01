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

export function hasUsableParsedCoords(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  );
}

function sanitizeSegment(value: string, fallback: string, maxLen: number): string {
  const cleaned = value.replace(/[|\r\n]/g, '').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

/**
 * Generates a stable, transport-independent idempotency key tied to the originating SOS,
 * allowing backend deduplication across HTTPS retries and delayed SMS/Receiver forwarding.
 */
export function buildSosIdempotencyKey(
  alertId: string,
  status: 'ping' | 'stop',
  timestampSecOrMs: number,
  seqOrTag = 'init'
): string {
  const cleanId = sanitizeSegment(alertId, 'unknown-alert', 64);
  const unixSec = timestampSecOrMs > 1e11 ? Math.floor(timestampSecOrMs / 1000) : Math.floor(timestampSecOrMs);
  return `sw_${cleanId}_${status}_${unixSec}_${sanitizeSegment(seqOrTag, '0', 20)}`;
}

/**
 * Formats a compact single-segment (<= 160 chars) machine-parseable SOS SMS:
 * HERO-SOS|<alertId>|<lat>|<lng>|<trigger>|<userPhone>|<unixTimestamp>
 * Note: Missing GPS coordinates are encoded as 0.00000|0.00000 for Receiver fixed-width 7-field compatibility,
 * and decoded as missing coordinates on the Receiver & backend (never mapped to Gulf of Guinea).
 */
export function formatHeroSosPayload(input: HeroSosPayloadInput): string {
  const unixTs =
    typeof input.unixTimestamp === 'number' && Number.isFinite(input.unixTimestamp)
      ? Math.floor(input.unixTimestamp)
      : Math.floor(Date.now() / 1000);

  const alertId = sanitizeSegment(input.alertId, 'unknown-alert', 40);
  const hasCoords =
    typeof input.lat === 'number' &&
    typeof input.lng === 'number' &&
    Number.isFinite(input.lat) &&
    Number.isFinite(input.lng) &&
    !(Math.abs(input.lat) < 0.0001 && Math.abs(input.lng) < 0.0001);
  const latStr = hasCoords ? input.lat!.toFixed(5) : '0.00000';
  const lngStr = hasCoords ? input.lng!.toFixed(5) : '0.00000';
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
