import { getHeroBackendUrl, getHeroGatewayKey, normalizePhoneNumber } from '@/config/heroConfig';
import type { LocationStatus } from '@/hooks/useLocation';

export interface HeroPingRequest {
  alertId: string;
  lat: number | null;
  lng: number | null;
  trigger: string;
  userPhone: string;
  timestamp: number;
  capturedAt?: number;
  status: 'ping' | 'stop';
  idempotencyKey?: string;
  sourceApp?: 'safewalk';
  transport?: 'https_direct' | 'native_sms';
  locationAccuracy?: number | null;
  locationStatus?: LocationStatus;
  emergencyType?: string;
  citizenDeviceId?: string;
}

export interface HeroPingAckResponse {
  ok: boolean;
  acknowledged: boolean;
  outcomeUnknown?: boolean;
  statusCode?: number;
  incidentId?: string;
  eventId?: string;
  deduplicated?: boolean;
  conflict?: boolean;
  routingStatus?: string;
  receivedAt?: number;
  error?: string;
}

const CITIZEN_DEVICE_ID_KEY = 'safewalk_citizen_device_id';

export function getOrCreateCitizenDeviceId(): string {
  if (typeof window === 'undefined') return 'sw_device_ssr';
  const existing = window.localStorage.getItem(CITIZEN_DEVICE_ID_KEY);
  if (existing && existing.trim()) return existing.trim();
  const next = `sw_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : Date.now()}`;
  window.localStorage.setItem(CITIZEN_DEVICE_ID_KEY, next);
  return next;
}

export async function resolveCitizenPhone(sessionPhone?: string | null): Promise<string> {
  const isGatewayNumber = (val: string) => val.replace(/\D/g, '').endsWith('9704915150');
  if (sessionPhone && sessionPhone.trim()) {
    const norm = normalizePhoneNumber(sessionPhone);
    if (!isGatewayNumber(norm)) return norm;
  }
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem('guardian_user');
      if (saved) {
        const parsed = JSON.parse(saved) as { phone?: string };
        if (parsed.phone && parsed.phone.trim()) {
          const norm = normalizePhoneNumber(parsed.phone);
          if (!isGatewayNumber(norm)) return norm;
        }
      }
    } catch {
      return 'anonymous';
    }
  }
  return 'anonymous';
}

export async function sendHeroSosHttpPing(
  payload: HeroPingRequest,
  timeoutMs = 7000
): Promise<HeroPingAckResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const normalizedTsMs =
    payload.timestamp > 0 && payload.timestamp < 1e11
      ? Math.round(payload.timestamp * 1000)
      : Math.round(payload.timestamp);

  const wireBody: HeroPingRequest = {
    ...payload,
    timestamp: normalizedTsMs,
    capturedAt: payload.capturedAt ?? normalizedTsMs,
    sourceApp: payload.sourceApp ?? 'safewalk',
    transport: payload.transport ?? 'https_direct',
    emergencyType: payload.emergencyType ?? payload.trigger,
    citizenDeviceId: payload.citizenDeviceId ?? getOrCreateCitizenDeviceId()
  };

  try {
    const response = await fetch(`${getHeroBackendUrl()}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': getHeroGatewayKey(),
        'x-hero-device-id': wireBody.citizenDeviceId || ''
      },
      body: JSON.stringify(wireBody),
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        ok: false,
        acknowledged: false,
        statusCode: response.status,
        conflict: response.status === 409 || Boolean(data?.conflict),
        error: typeof data?.error === 'string' ? data.error : `HTTP ${response.status}`
      };
    }

    const ackConfirmed = Boolean(data?.ok && data?.acknowledged !== false);
    return {
      ok: ackConfirmed,
      acknowledged: ackConfirmed,
      statusCode: response.status,
      incidentId: typeof data?.incidentId === 'string' ? data.incidentId : undefined,
      eventId: typeof data?.eventId === 'string' ? data.eventId : undefined,
      deduplicated: Boolean(data?.deduplicated),
      routingStatus: typeof data?.routingStatus === 'string' ? data.routingStatus : undefined,
      receivedAt: typeof data?.receivedAt === 'number' ? data.receivedAt : undefined
    };
  } catch (err) {
    return {
      ok: false,
      acknowledged: false,
      outcomeUnknown: true,
      error: err instanceof Error ? err.message : 'Network error or timeout (outcome unknown)'
    };
  } finally {
    clearTimeout(timer);
  }
}
