export interface GeoPointItem<T = unknown> {
  id: string;
  lat: number | null | undefined;
  lng: number | null | undefined;
  data: T;
}

export interface SpatialCluster<T = unknown> {
  kind: 'single' | 'cluster';
  id: string;
  lat: number;
  lng: number;
  count: number;
  items: GeoPointItem<T>[];
}

/**
 * Validates that lat/lng are finite non-zero operational coordinates inside valid WGS84 bounds.
 */
export function isValidGeoCoordinate(lat: unknown, lng: unknown): lat is number {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Deterministic spatial-grid clustering that collapses dense markers below zoom 15
 * without mixing distinct operational collections (events vs incidents).
 */
export function clusterMapPoints<T>(
  items: GeoPointItem<T>[],
  zoom: number,
  options?: { disableClusterAtZoom?: number; cellPixels?: number }
): SpatialCluster<T>[] {
  const valid = items.filter(
    (item): item is GeoPointItem<T> & { lat: number; lng: number } =>
      isValidGeoCoordinate(item.lat, item.lng)
  );
  if (valid.length === 0) return [];

  const disableAt = options?.disableClusterAtZoom ?? 15;
  if (zoom >= disableAt && valid.length <= 45) {
    return valid.map((item) => ({
      kind: 'single',
      id: item.id,
      lat: item.lat,
      lng: item.lng,
      count: 1,
      items: [item],
    }));
  }

  // Approximate Web Mercator degrees per spatial grid cell at current zoom level.
  const cellPixels = options?.cellPixels ?? 48;
  const worldPixels = 256 * Math.pow(2, Math.max(0, Math.min(20, zoom)));
  const degPerPxLat = 170 / worldPixels;
  const degPerPxLng = 360 / worldPixels;
  const stepLat = Math.max(0.00025, degPerPxLat * cellPixels);
  const stepLng = Math.max(0.00025, degPerPxLng * cellPixels);

  const buckets = new Map<string, Array<GeoPointItem<T> & { lat: number; lng: number }>>();
  for (const item of valid) {
    const row = Math.floor((item.lat + 90) / stepLat);
    const col = Math.floor((item.lng + 180) / stepLng);
    const key = `${row}:${col}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      buckets.set(key, [item]);
    }
  }

  const out: SpatialCluster<T>[] = [];
  for (const [key, group] of buckets.entries()) {
    if (group.length === 1) {
      const only = group[0];
      out.push({
        kind: 'single',
        id: only.id,
        lat: only.lat,
        lng: only.lng,
        count: 1,
        items: [only],
      });
    } else {
      let sumLat = 0;
      let sumLng = 0;
      for (const item of group) {
        sumLat += item.lat;
        sumLng += item.lng;
      }
      out.push({
        kind: 'cluster',
        id: `cluster_${key}_${group.length}`,
        lat: sumLat / group.length,
        lng: sumLng / group.length,
        count: group.length,
        items: group,
      });
    }
  }

  return out;
}

export function formatLocationPrecisionLabel(
  locationStatus: 'valid' | 'approximate' | 'missing_or_unavailable',
  accuracyMeters?: number | null
): string {
  if (locationStatus === 'missing_or_unavailable') {
    return 'No verified coordinates (unmapped)';
  }
  const accText =
    typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 0
      ? ` (+/- ${Math.round(accuracyMeters)}m)`
      : '';
  return locationStatus === 'approximate'
    ? `Approximate fix${accText}`
    : `GPS fix${accText}`;
}
