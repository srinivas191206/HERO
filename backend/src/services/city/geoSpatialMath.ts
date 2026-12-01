export interface LngLatTuple {
  lng: number;
  lat: number;
}

const EARTH_RADIUS_METERS = 6_371_000;

export function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine straight-line distance in meters between two WGS84 points.
 * This is strictly straight-line geodesic distance and must NOT be labeled road distance or travel time.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

export function isValidWgs84Coord(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

export function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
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

export function pointInPolygonGeometry(
  lat: number,
  lng: number,
  geometry: { type?: string; coordinates?: unknown } | null | undefined
): boolean {
  if (!geometry || !geometry.type || !Array.isArray(geometry.coordinates)) return false;
  if (geometry.type === 'Polygon') {
    const rings = geometry.coordinates as number[][][];
    if (rings.length === 0 || !pointInRing(lng, lat, rings[0])) return false;
    for (let h = 1; h < rings.length; h++) {
      if (pointInRing(lng, lat, rings[h])) return false;
    }
    return true;
  }
  if (geometry.type === 'MultiPolygon') {
    const polys = geometry.coordinates as number[][][][];
    for (const poly of polys) {
      if (!Array.isArray(poly) || poly.length === 0) continue;
      if (!pointInRing(lng, lat, poly[0])) continue;
      let inHole = false;
      for (let h = 1; h < poly.length; h++) {
        if (pointInRing(lng, lat, poly[h])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
  }
  return false;
}

/**
 * Computes approximate minimum Euclidean-projected distance in meters from a WGS84 point
 * to the segments of a Polygon/MultiPolygon boundary ring.
 */
export function distancePointToSegmentMeters(
  lat: number,
  lng: number,
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const cosLat = Math.cos(toRadians(lat));
  const metersPerDegLat = 111_132.92;
  const metersPerDegLng = 111_319.9 * cosLat;

  const px = (lng - lng1) * metersPerDegLng;
  const py = (lat - lat1) * metersPerDegLat;
  const vx = (lng2 - lng1) * metersPerDegLng;
  const vy = (lat2 - lat1) * metersPerDegLat;

  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-6) {
    return Math.hypot(px, py);
  }
  const t = Math.max(0, Math.min(1, (px * vx + py * vy) / lenSq));
  const projX = t * vx;
  const projY = t * vy;
  return Math.hypot(px - projX, py - projY);
}

export function distanceToPolygonBoundaryMeters(
  lat: number,
  lng: number,
  geometry: { type?: string; coordinates?: unknown } | null | undefined
): number {
  if (!geometry || !geometry.type || !Array.isArray(geometry.coordinates)) {
    return Number.POSITIVE_INFINITY;
  }

  let ringsList: number[][][] = [];
  if (geometry.type === 'Polygon') {
    ringsList = geometry.coordinates as number[][][];
  } else if (geometry.type === 'MultiPolygon') {
    for (const poly of geometry.coordinates as number[][][][]) {
      if (Array.isArray(poly)) ringsList.push(...poly);
    }
  } else {
    return Number.POSITIVE_INFINITY;
  }

  let minDist = Number.POSITIVE_INFINITY;
  for (const ring of ringsList) {
    if (!Array.isArray(ring) || ring.length < 2) continue;
    for (let i = 0; i < ring.length - 1; i++) {
      const p1 = ring[i];
      const p2 = ring[i + 1];
      if (!p1 || !p2 || p1.length < 2 || p2.length < 2) continue;
      const d = distancePointToSegmentMeters(lat, lng, p1[1], p1[0], p2[1], p2[0]);
      if (d < minDist) minDist = d;
    }
  }
  return minDist;
}

export type HazardExposureStatus =
  | 'inside_confirmed'
  | 'uncertain_boundary_overlap'
  | 'near_boundary'
  | 'outside'
  | 'unknown_no_coordinates';

export function classifyHazardExposure(
  lat: number | null | undefined,
  lng: number | null | undefined,
  accuracyMeters: number | null | undefined,
  geometry: { type?: string; coordinates?: unknown },
  nearThresholdMeters = 500
): { status: HazardExposureStatus; distanceToBoundaryMeters: number | null } {
  if (!isValidWgs84Coord(lat, lng)) {
    return { status: 'unknown_no_coordinates', distanceToBoundaryMeters: null };
  }
  const safeLat = lat as number;
  const safeLng = lng as number;
  const inside = pointInPolygonGeometry(safeLat, safeLng, geometry);
  const edgeDist = distanceToPolygonBoundaryMeters(safeLat, safeLng, geometry);
  const validDist = Number.isFinite(edgeDist) ? Math.round(edgeDist) : null;
  const uncertainty =
    typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 0
      ? accuracyMeters
      : 0;

  // Section 7.3 rule: do not claim definitive hazard intersection if uncertainty circle crosses boundary.
  if (validDist !== null && uncertainty > 0 && validDist <= uncertainty) {
    return { status: 'uncertain_boundary_overlap', distanceToBoundaryMeters: validDist };
  }
  if (inside) {
    return { status: 'inside_confirmed', distanceToBoundaryMeters: validDist };
  }
  if (validDist !== null && validDist <= nearThresholdMeters) {
    return { status: 'near_boundary', distanceToBoundaryMeters: validDist };
  }
  return { status: 'outside', distanceToBoundaryMeters: validDist };
}

export function validateGeoJsonFeatureCollection(raw: unknown): {
  valid: boolean;
  crs: string;
  validFeatures: Array<{ id: string | number; properties: Record<string, any>; geometry: any }>;
  rejectedFeatureCount: number;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, crs: 'unknown', validFeatures: [], rejectedFeatureCount: 0 };
  }
  const obj = raw as Record<string, any>;
  if (obj.type !== 'FeatureCollection' || !Array.isArray(obj.features)) {
    return { valid: false, crs: 'unknown', validFeatures: [], rejectedFeatureCount: 0 };
  }
  const crsName = String(obj.crs?.properties?.name || 'EPSG:4326 (RFC 7946 WGS84)');
  const validFeatures: Array<{ id: string | number; properties: Record<string, any>; geometry: any }> = [];
  let rejectedFeatureCount = 0;

  for (let idx = 0; idx < obj.features.length; idx++) {
    const feat = obj.features[idx];
    const geom = feat?.geometry;
    if (!feat || feat.type !== 'Feature' || !geom || !geom.type || !geom.coordinates) {
      rejectedFeatureCount += 1;
      continue;
    }
    const coordsOk = validateGeometryCoords(geom.type, geom.coordinates);
    if (!coordsOk) {
      rejectedFeatureCount += 1;
      continue;
    }
    validFeatures.push({
      id: feat.id ?? `feat_${idx}`,
      properties: (feat.properties && typeof feat.properties === 'object' ? feat.properties : {}) as Record<string, any>,
      geometry: geom
    });
  }

  return {
    valid: validFeatures.length > 0,
    crs: crsName,
    validFeatures,
    rejectedFeatureCount
  };
}

function validateGeometryCoords(type: string, coords: any): boolean {
  if (type === 'Point') {
    return Array.isArray(coords) && coords.length >= 2 && isValidWgs84Coord(coords[1], coords[0]);
  }
  if (type === 'LineString') {
    return (
      Array.isArray(coords) &&
      coords.length >= 2 &&
      coords.every((pt: any) => Array.isArray(pt) && isValidWgs84Coord(pt[1], pt[0]))
    );
  }
  if (type === 'Polygon') {
    return (
      Array.isArray(coords) &&
      coords.length >= 1 &&
      Array.isArray(coords[0]) &&
      coords[0].length >= 4 &&
      coords[0].every((pt: any) => Array.isArray(pt) && isValidWgs84Coord(pt[1], pt[0]))
    );
  }
  if (type === 'MultiPolygon') {
    return (
      Array.isArray(coords) &&
      coords.length >= 1 &&
      coords.every((poly: any) => validateGeometryCoords('Polygon', poly))
    );
  }
  if (type === 'MultiLineString') {
    return (
      Array.isArray(coords) &&
      coords.length >= 1 &&
      coords.every((line: any) => validateGeometryCoords('LineString', line))
    );
  }
  return false;
}
