import type L from 'leaflet';

export const OFFLINE_TILE_CACHE_NAME = 'hero-offline-map-tiles-v1';
// v2: v1 keys ignored the route origin, so a cached route could be
// redrawn from a different officer position. Old entries are abandoned.
const ROUTE_CACHE_STORAGE_KEY = 'hero_cached_rescue_routes_v2';

export interface NavigationVector {
  distanceMeters: number;
  distanceLabel: string;
  bearingDegrees: number;
  compass: string;
  etaMinutes: number;
}

export interface ComputedRouteResult {
  points: Array<[number, number]>;
  source: 'osrm-online' | 'osrm-cached' | 'offline-vector';
  vector: NavigationVector;
  steps: string[];
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeBearingDegrees(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function bearingToCompass(deg: number): string {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(deg / 22.5) % 16];
}

export function computeNavigationVector(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): NavigationVector {
  const distanceMeters = haversineMeters(fromLat, fromLng, toLat, toLng);
  const bearingDegrees = Math.round(computeBearingDegrees(fromLat, fromLng, toLat, toLng));
  const compass = bearingToCompass(bearingDegrees);
  const distanceLabel =
    distanceMeters >= 1000
      ? `${(distanceMeters / 1000).toFixed(2)} km`
      : `${Math.max(1, Math.round(distanceMeters))} m`;
  // Assume ~32 km/h urban rescue response speed (min 1 min)
  const etaMinutes = Math.max(1, Math.round((distanceMeters / 1000 / 32) * 60));

  return { distanceMeters, distanceLabel, bearingDegrees, compass, etaMinutes };
}

export function lonLatToTile(lat: number, lng: number, zoom: number): { x: number; y: number; z: number } {
  const n = Math.pow(2, zoom);
  // Wrap longitude into [-180, 180) and clamp latitude to the Web
  // Mercator limit so x/y always land inside [0, n).
  const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const x = Math.min(n - 1, Math.max(0, Math.floor(((wrappedLng + 180) / 360) * n)));
  const latRad = (clampedLat * Math.PI) / 180;
  const y = Math.min(
    n - 1,
    Math.max(0, Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n))
  );
  return { x, y, z: zoom };
}

export async function getOfflineCachedTileCount(): Promise<number> {
  if (typeof window === 'undefined' || !('caches' in window)) return 0;
  try {
    const cache = await caches.open(OFFLINE_TILE_CACHE_NAME);
    const keys = await cache.keys();
    return keys.length;
  } catch {
    return 0;
  }
}

export async function precacheDistrictAreaTiles(
  centerLat: number,
  centerLng: number,
  urlTemplate = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  onProgress?: (completed: number, total: number) => void
): Promise<{ cached: number; total: number }> {
  if (typeof window === 'undefined' || !('caches' in window)) {
    return { cached: 0, total: 0 };
  }

  const cache = await caches.open(OFFLINE_TILE_CACHE_NAME);
  // Street-level coverage around the operating area (e.g. the venue
  // campus) matters more offline than a wide low-zoom blanket:
  // 77 tiles total, still a small one-off download.
  const zoomRadii: Array<{ zoom: number; radius: number }> = [
    { zoom: 13, radius: 1 },
    { zoom: 14, radius: 1 },
    { zoom: 15, radius: 2 },
    { zoom: 16, radius: 2 },
    { zoom: 17, radius: 1 }
  ];

  const tileUrls: string[] = [];
  for (const { zoom, radius } of zoomRadii) {
    const center = lonLatToTile(centerLat, centerLng, zoom);
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const x = center.x + dx;
        const y = center.y + dy;
        const maxTile = Math.pow(2, zoom);
        if (x < 0 || y < 0 || x >= maxTile || y >= maxTile) continue;
        tileUrls.push(
          urlTemplate
            .replace('{z}', String(zoom))
            .replace('{x}', String(x))
            .replace('{y}', String(y))
        );
      }
    }
  }

  let completed = 0;
  let cached = 0;
  const batchSize = 6;

  for (let i = 0; i < tileUrls.length; i += batchSize) {
    const batch = tileUrls.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async tileUrl => {
        try {
          const existing = await cache.match(tileUrl);
          if (existing) {
            cached += 1;
            return;
          }
          const resp = await fetch(tileUrl, { mode: 'cors' });
          if (resp.ok) {
            await cache.put(tileUrl, resp.clone());
            cached += 1;
          }
        } catch {
          // Ignore unreachable tiles while offline
        } finally {
          completed += 1;
          onProgress?.(completed, tileUrls.length);
        }
      })
    );
  }

  return { cached, total: tileUrls.length };
}

export function createCachedTileLayer(LeafletLib: typeof L, urlTemplate: string, options: L.TileLayerOptions): L.TileLayer {
  const CachedLayer = LeafletLib.TileLayer.extend({
    createTile: function (coords: L.Coords, done: L.DoneCallback) {
      const tile = document.createElement('img');
      const tileUrl = this.getTileUrl(coords);
      tile.alt = '';
      tile.setAttribute('role', 'presentation');
      tile.crossOrigin = 'anonymous';

      const loadOnlineAndCache = () => {
        tile.onload = () => done(undefined, tile);
        tile.onerror = () => {
          // Hide broken image icon so underlying offline vector / grid layer stays crisp
          tile.style.opacity = '0';
          done(undefined, tile);
        };
        tile.src = tileUrl;

        if (typeof window !== 'undefined' && 'caches' in window && navigator.onLine) {
          caches
            .open(OFFLINE_TILE_CACHE_NAME)
            .then(async cache => {
              const existing = await cache.match(tileUrl);
              if (!existing) {
                const resp = await fetch(tileUrl, { mode: 'cors' });
                if (resp.ok) await cache.put(tileUrl, resp);
              }
            })
            .catch(() => {});
        }
      };

      if (typeof window !== 'undefined' && 'caches' in window) {
        caches
          .open(OFFLINE_TILE_CACHE_NAME)
          .then(cache => cache.match(tileUrl))
          .then(cachedResp => {
            if (cachedResp) {
              return cachedResp.blob().then(blob => {
                const objUrl = URL.createObjectURL(blob);
                tile.onload = () => {
                  URL.revokeObjectURL(objUrl);
                  done(undefined, tile);
                };
                tile.onerror = () => {
                  URL.revokeObjectURL(objUrl);
                  loadOnlineAndCache();
                };
                tile.src = objUrl;
              });
            }
            loadOnlineAndCache();
          })
          .catch(() => loadOnlineAndCache());
      } else {
        loadOnlineAndCache();
      }

      return tile;
    }
  }) as unknown as new (url: string, opts: L.TileLayerOptions) => L.TileLayer;

  return new CachedLayer(urlTemplate, options);
}

export async function computeRescueRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  incidentKey = 'active'
): Promise<ComputedRouteResult> {
  const vector = computeNavigationVector(fromLat, fromLng, toLat, toLng);
  // Origin is part of the key: the same incident routed from a moved
  // officer position is a different route. ~11 m rounding at 4 dp.
  const cacheKey =
    `${incidentKey}:${fromLat.toFixed(4)},${fromLng.toFixed(4)}` +
    `->${toLat.toFixed(4)},${toLng.toFixed(4)}`;

  const readCachedRoute = (): ComputedRouteResult | null => {
    try {
      const raw = localStorage.getItem(ROUTE_CACHE_STORAGE_KEY);
      if (!raw) return null;
      const all = JSON.parse(raw) as Record<string, ComputedRouteResult>;
      return all[cacheKey] || null;
    } catch {
      return null;
    }
  };

  const writeCachedRoute = (res: ComputedRouteResult) => {
    try {
      const raw = localStorage.getItem(ROUTE_CACHE_STORAGE_KEY);
      const all = raw ? (JSON.parse(raw) as Record<string, ComputedRouteResult>) : {};
      all[cacheKey] = res;
      localStorage.setItem(ROUTE_CACHE_STORAGE_KEY, JSON.stringify(all));
    } catch {}
  };

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const osrmUrl =
        `https://router.project-osrm.org/route/v1/driving/` +
        `${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson&steps=true`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(osrmUrl, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const data = await resp.json();
        const route = data?.routes?.[0];
        const coords = route?.geometry?.coordinates as Array<[number, number]> | undefined;
        if (coords && coords.length >= 2) {
          const latLngs: Array<[number, number]> = coords.map(([lng, lat]) => [lat, lng]);
          const distMeters = Number(route.distance) || vector.distanceMeters;
          const durSec = Number(route.duration) || vector.etaMinutes * 60;
          const rawSteps = (route.legs?.[0]?.steps || []) as Array<{
            name?: string;
            distance?: number;
            maneuver?: { type?: string; modifier?: string };
          }>;
          const steps = rawSteps
            .slice(0, 5)
            .map(s => {
              const action = [s.maneuver?.type, s.maneuver?.modifier].filter(Boolean).join(' ').trim();
              const road = s.name ? `onto ${s.name}` : '';
              const m = Math.round(s.distance || 0);
              return `${action || 'Continue'} ${road} (${m}m)`.trim();
            })
            .filter(Boolean);

          const result: ComputedRouteResult = {
            points: latLngs,
            source: 'osrm-online',
            vector: {
              ...vector,
              distanceMeters: distMeters,
              distanceLabel:
                distMeters >= 1000
                  ? `${(distMeters / 1000).toFixed(2)} km`
                  : `${Math.max(1, Math.round(distMeters))} m`,
              etaMinutes: Math.max(1, Math.round(durSec / 60))
            },
            steps:
              steps.length > 0
                ? steps
                : [`Head ${vector.compass} (${vector.bearingDegrees}°) for ${vector.distanceLabel}`]
          };
          writeCachedRoute(result);
          return result;
        }
      }
    } catch {
      // Fall through to cached/offline vector mode
    }
  }

  const cached = readCachedRoute();
  if (cached) {
    return { ...cached, source: 'osrm-cached', vector };
  }

  return {
    points: [
      [fromLat, fromLng],
      [toLat, toLng]
    ],
    source: 'offline-vector',
    vector,
    steps: [
      `Offline Compass Route: Head ${vector.compass} (${vector.bearingDegrees}°) for ${vector.distanceLabel}`,
      `Target GPS: ${toLat.toFixed(5)}, ${toLng.toFixed(5)} (ETA ~${vector.etaMinutes} min)`
    ]
  };
}
