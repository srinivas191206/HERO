import { getHeroBackendUrl, getHeroGatewayKey, normalizePhoneNumber } from '@/config/heroConfig';

export interface HeroPingRequest {
  alertId: string;
  lat: number | null;
  lng: number | null;
  trigger: string;
  userPhone: string;
  timestamp: number;
  status: 'ping' | 'stop';
}

export async function resolveCitizenPhone(sessionPhone?: string | null): Promise<string> {
  if (sessionPhone && sessionPhone.trim()) {
    return normalizePhoneNumber(sessionPhone);
  }
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem('guardian_user');
      if (saved) {
        const parsed = JSON.parse(saved) as { phone?: string };
        if (parsed.phone && parsed.phone.trim()) {
          return normalizePhoneNumber(parsed.phone);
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
): Promise<{ ok: boolean; statusCode?: number; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${getHeroBackendUrl()}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': getHeroGatewayKey()
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      return {
        ok: false,
        statusCode: response.status,
        error: typeof data?.error === 'string' ? data.error : `HTTP ${response.status}`
      };
    }

    return { ok: true, statusCode: response.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error'
    };
  } finally {
    clearTimeout(timer);
  }
}
