import { isValidGeoCoordinate } from './mapGeoUtils';

const EARTH_RADIUS_METERS = 6_371_000;

/**
 * Pure straight-line Haversine geodesic distance in meters.
 * Always display with "straight-line" terminology; never present as travel time or road distance.
 */
export function computeStraightLineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(EARTH_RADIUS_METERS * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
}

export function formatStraightLineDistance(meters: number | null | undefined): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) {
    return 'Unknown distance';
  }
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km (straight-line)`;
  }
  return `${Math.round(meters)} m (straight-line)`;
}

export function formatExposureStatusLabel(
  status:
    | 'inside_confirmed'
    | 'uncertain_boundary_overlap'
    | 'near_boundary'
    | 'outside'
    | 'unknown_no_coordinates'
): { label: string; toneClass: string } {
  switch (status) {
    case 'inside_confirmed':
      return {
        label: 'Inside Reference Envelope',
        toneClass: 'border-amber-300 bg-amber-50 text-amber-900 font-semibold'
      };
    case 'uncertain_boundary_overlap':
      return {
        label: 'Uncertain Overlap (GPS Radius Crosses Edge)',
        toneClass: 'border-orange-300 bg-orange-50 text-orange-900 font-semibold'
      };
    case 'near_boundary':
      return {
        label: 'Near Boundary (Proximity Only)',
        toneClass: 'border-sky-300 bg-sky-50 text-sky-900'
      };
    case 'unknown_no_coordinates':
      return {
        label: 'Unknown (No Coordinates)',
        toneClass: 'border-slate-300 bg-slate-100 text-slate-700'
      };
    default:
      return {
        label: 'Outside Reference Zone',
        toneClass: 'border-slate-200 bg-slate-50 text-slate-600'
      };
  }
}

export function pointInPolygonRing(lng: number, lat: number, ring: number[][]): boolean {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]?.[0];
    const yi = ring[i]?.[1];
    const xj = ring[j]?.[0];
    const yj = ring[j]?.[1];
    if (
      typeof xi !== 'number' ||
      typeof yi !== 'number' ||
      typeof xj !== 'number' ||
      typeof yj !== 'number'
    ) {
      continue;
    }
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function validateFeatureCollectionSummary(raw: unknown): {
  valid: boolean;
  crs: string;
  validFeatureCount: number;
  invalidFeatureCount: number;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, crs: 'unknown', validFeatureCount: 0, invalidFeatureCount: 0 };
  }
  const fc = raw as { type?: string; crs?: { properties?: { name?: string } }; features?: unknown[] };
  if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
    return { valid: false, crs: 'unknown', validFeatureCount: 0, invalidFeatureCount: 0 };
  }
  const crs = fc.crs?.properties?.name || 'EPSG:4326 (WGS84)';
  let validFeatureCount = 0;
  let invalidFeatureCount = 0;
  for (const feat of fc.features) {
    const f = feat as { type?: string; geometry?: { type?: string; coordinates?: any } };
    if (!f || f.type !== 'Feature' || !f.geometry?.type || !f.geometry.coordinates) {
      invalidFeatureCount += 1;
      continue;
    }
    const g = f.geometry;
    if (g.type === 'Point') {
      if (isValidGeoCoordinate(g.coordinates?.[1], g.coordinates?.[0])) validFeatureCount += 1;
      else invalidFeatureCount += 1;
    } else if (g.type === 'LineString' || g.type === 'Polygon' || g.type === 'MultiPolygon') {
      validFeatureCount += 1;
    } else {
      invalidFeatureCount += 1;
    }
  }
  return { valid: validFeatureCount > 0, crs, validFeatureCount, invalidFeatureCount };
}
