export const DEFAULT_HERO_GATEWAY_NUMBER = '+919704915150';
export const DEFAULT_HERO_BACKEND_URL = 'http://localhost:5001';
export const DEFAULT_HERO_GATEWAY_KEY = 'hero-gateway-dev-key';

const GATEWAY_NUMBER_STORAGE_KEY = 'hero_gateway_number_override';
const BACKEND_URL_STORAGE_KEY = 'hero_backend_url_override';

export function normalizePhoneNumber(phone: string): string {
  return phone.replace(/[^\d+]/g, '').trim();
}

export function getHeroGatewayNumber(): string {
  if (typeof window !== 'undefined') {
    const override = window.localStorage.getItem(GATEWAY_NUMBER_STORAGE_KEY);
    if (override && override.trim()) {
      return normalizePhoneNumber(override);
    }
  }
  const envNum = import.meta.env?.VITE_HERO_GATEWAY_NUMBER;
  return normalizePhoneNumber(envNum && envNum.trim() ? envNum : DEFAULT_HERO_GATEWAY_NUMBER);
}

export function setHeroGatewayNumberOverride(phone: string): void {
  if (typeof window === 'undefined') return;
  const cleaned = normalizePhoneNumber(phone);
  if (cleaned) {
    window.localStorage.setItem(GATEWAY_NUMBER_STORAGE_KEY, cleaned);
  } else {
    window.localStorage.removeItem(GATEWAY_NUMBER_STORAGE_KEY);
  }
}

export function getHeroBackendUrl(): string {
  if (typeof window !== 'undefined') {
    const override = window.localStorage.getItem(BACKEND_URL_STORAGE_KEY);
    if (override && override.trim()) {
      return override.trim().replace(/\/+$/, '');
    }
  }
  const envUrl = import.meta.env?.VITE_HERO_BACKEND_URL;
  return (envUrl && envUrl.trim() ? envUrl.trim() : DEFAULT_HERO_BACKEND_URL).replace(/\/+$/, '');
}

export function setHeroBackendUrlOverride(url: string): void {
  if (typeof window === 'undefined') return;
  const cleaned = url.trim().replace(/\/+$/, '');
  if (cleaned) {
    window.localStorage.setItem(BACKEND_URL_STORAGE_KEY, cleaned);
  } else {
    window.localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
  }
}

export function getHeroGatewayKey(): string {
  const envKey = import.meta.env?.VITE_HERO_GATEWAY_KEY;
  return envKey && envKey.trim() ? envKey.trim() : DEFAULT_HERO_GATEWAY_KEY;
}
