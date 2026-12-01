import { describe, it, expect } from 'vitest';
import {
  buildSosIdempotencyKey,
  formatHeroSosPayload,
  formatHeroStopPayload,
  hasUsableParsedCoords,
  parseHeroSmsPayload
} from '../utils/heroProtocol';

describe('HERO SMS SOS Protocol Formatting & Parsing', () => {
  it('formats a compact single-segment HERO-SOS payload <= 160 chars', () => {
    const alertId = '123e4567-e89b-12d3-a456-426614174000';
    const msg = formatHeroSosPayload({
      alertId,
      lat: 16.7106123,
      lng: 81.0952345,
      trigger: 'manual',
      userPhone: '+91 98765 43210',
      unixTimestamp: 1795885000
    });

    expect(msg.length).toBeLessThanOrEqual(160);
    expect(msg).toBe(
      `HERO-SOS|${alertId}|16.71061|81.09523|manual|+919876543210|1795885000`
    );
  });

  it('clamps oversized userPhone safely so SMS remains <= 160 characters', () => {
    const msg = formatHeroSosPayload({
      alertId: 'a'.repeat(40),
      lat: 17.6868,
      lng: 83.2185,
      trigger: 'accident',
      userPhone: '9'.repeat(120),
      unixTimestamp: 1795885000
    });

    expect(msg.length).toBeLessThanOrEqual(160);
    const parsed = parseHeroSmsPayload(msg);
    expect(parsed).not.toBeNull();
    expect(parsed?.type).toBe('ping');
  });

  it('formats and parses HERO-STOP payloads accurately', () => {
    const stopMsg = formatHeroStopPayload({
      alertId: 'alert-stop-99',
      unixTimestamp: 1795885120
    });

    expect(stopMsg).toBe('HERO-STOP|alert-stop-99|1795885120');
    const parsed = parseHeroSmsPayload(stopMsg);
    expect(parsed).toEqual({
      type: 'stop',
      alertId: 'alert-stop-99',
      unixTimestamp: 1795885120,
      timestampMs: 1795885120000
    });
  });

  it('parses HERO-SOS payloads and ignores normal personal SMS messages', () => {
    const sosParsed = parseHeroSmsPayload(
      'HERO-SOS|uuid-555|16.71060|81.09520|voice|+919848012345|1795885000'
    );
    expect(sosParsed).toEqual({
      type: 'ping',
      alertId: 'uuid-555',
      lat: 16.7106,
      lng: 81.0952,
      trigger: 'voice',
      userPhone: '+919848012345',
      unixTimestamp: 1795885000,
      timestampMs: 1795885000000
    });

    expect(parseHeroSmsPayload('Hi Mom, reached college safely')).toBeNull();
    expect(parseHeroSmsPayload('HERO-SOS|bad|lat|lng|manual|+91|123')).toBeNull();
    expect(parseHeroSmsPayload('OTP is 482910 for bank login')).toBeNull();
  });

  it('preserves deterministic idempotency keys and flags missing GPS frames safely', () => {
    const k1 = buildSosIdempotencyKey('sw-uuid-1', 'ping', 1795885000, 'init');
    const k2 = buildSosIdempotencyKey('sw-uuid-1', 'ping', 1795885000000, 'init');
    expect(k1).toBe(k2);
    expect(buildSosIdempotencyKey('sw-uuid-2', 'ping', 1795885000, 'init')).not.toBe(k1);

    const noGpsFrame = formatHeroSosPayload({
      alertId: 'sw-uuid-nogps',
      lat: null,
      lng: null,
      trigger: 'manual',
      userPhone: '+919876543210',
      unixTimestamp: 1795885000
    });
    const parsed = parseHeroSmsPayload(noGpsFrame);
    expect(parsed?.type).toBe('ping');
    if (parsed?.type === 'ping') {
      expect(hasUsableParsedCoords(parsed.lat, parsed.lng)).toBe(false);
    }
  });
});
