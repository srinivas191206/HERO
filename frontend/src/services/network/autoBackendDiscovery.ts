// Automatic HERO District Command Node discovery for Desktop (Electron) & Mobile (USB adb reverse + Wi-Fi LAN)

const DEFAULT_LAN_FALLBACK_HOST = process.env.NEXT_PUBLIC_DEV_LAN_IP || '192.168.1.36';
const EXTRA_LAN_CANDIDATES = ['192.168.1.36', '192.168.1.33', '192.168.1.16', '10.104.4.253'];

async function probeHealth(baseUrl: string, timeoutMs = 1300): Promise<boolean> {
  if (typeof fetch === 'undefined') return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/health`, {
      method: 'GET',
      signal: ctrl.signal
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function getCandidateBackendUrls(): string[] {
  const candidates: string[] = [];
  const pushUnique = (u?: string | null) => {
    if (!u) return;
    const clean = u.trim().replace(/\/$/, '');
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };

  // 1. Always try local loopback first (Desktop Electron embedded node & Android USB adb reverse)
  pushUnique('http://127.0.0.1:5001');
  pushUnique('http://localhost:5001');

  if (typeof window !== 'undefined') {
    const customReceiver = localStorage.getItem('hero_receiver_backend_url');
    if (customReceiver) pushUnique(customReceiver);

    const savedIp = localStorage.getItem('tactical_server_ip');
    if (savedIp && savedIp.trim()) {
      const cleanIp = savedIp.trim().replace(/^https?:\/\//, '').replace(/:\d+$/, '');
      pushUnique(`http://${cleanIp}:5001`);
    }

    const host = window.location.hostname;
    if (host && host !== 'localhost' && host !== '127.0.0.1' && window.location.protocol !== 'https:') {
      pushUnique(`http://${host}:5001`);
    }
  }

  // 4. Wi-Fi LAN fallback only on local/native/private-LAN origins (skip hardcoded LAN probes on public HTTPS cloud)
  const isPublicHttps =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';

  if (process.env.NEXT_PUBLIC_DEV_LAN_IP) {
    pushUnique(`http://${process.env.NEXT_PUBLIC_DEV_LAN_IP}:5001`);
  } else if (!isPublicHttps) {
    if (DEFAULT_LAN_FALLBACK_HOST) {
      pushUnique(`http://${DEFAULT_LAN_FALLBACK_HOST}:5001`);
    }
    for (const ip of EXTRA_LAN_CANDIDATES) {
      pushUnique(`http://${ip}:5001`);
    }
  }

  return candidates;
}

export async function resolveAutoBackendUrl(): Promise<string | null> {
  const candidates = getCandidateBackendUrls();
  const checks = await Promise.all(
    candidates.map(async url => ((await probeHealth(url, 1200)) ? url : null))
  );
  const matched = checks.find((u): u is string => Boolean(u)) || null;
  if (matched) {
    if (typeof window !== 'undefined') {
      try {
        const parsed = new URL(matched);
        localStorage.setItem('tactical_server_ip', parsed.hostname);
        localStorage.setItem('hero_receiver_backend_url', matched);
      } catch { }
    }
    return matched;
  }
  return null;
}
