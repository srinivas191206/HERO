import fs from 'fs';
import path from 'path';
import db from '../../config/db';
import { PoliceStation } from '../../types';

export interface RawApsacStation {
  id: string;
  code: string;
  name: string;
  districtId: string;
  districtCode: string;
  districtName: string;
  apsacDistrictName?: string;
  divisionName?: string;
  subdivisionName?: string;
  circleName?: string;
  mandalName?: string;
  villageName?: string;
  phoneNo?: string;
  lat: number;
  lng: number;
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  geometry?: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: any;
  };
}

let cachedRawStations: RawApsacStation[] | null = null;

function resolveStationsJsonPath(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../data/ap_police_stations.json'),
    path.resolve(__dirname, '../../../src/data/ap_police_stations.json'),
    path.resolve(process.cwd(), 'src/data/ap_police_stations.json'),
    path.resolve(process.cwd(), 'backend/src/data/ap_police_stations.json')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function loadRawApsacStations(): RawApsacStation[] {
  if (cachedRawStations) return cachedRawStations;
  const jsonPath = resolveStationsJsonPath();
  if (!jsonPath) {
    console.warn('[StationDirectoryService] ap_police_stations.json not found on disk.');
    cachedRawStations = [];
    return cachedRawStations;
  }
  try {
    const raw = fs.readFileSync(jsonPath, 'utf-8');
    const parsed = JSON.parse(raw) as RawApsacStation[];
    cachedRawStations = Array.isArray(parsed) ? parsed : [];
    return cachedRawStations;
  } catch (err) {
    console.error('[StationDirectoryService] Failed to parse ap_police_stations.json:', err);
    cachedRawStations = [];
    return cachedRawStations;
  }
}

function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInGeometry(lng: number, lat: number, geometry?: RawApsacStation['geometry']): boolean {
  if (!geometry || !geometry.coordinates) return false;
  if (geometry.type === 'Polygon') {
    const rings = geometry.coordinates as number[][][];
    if (!rings.length || !pointInRing(lng, lat, rings[0])) return false;
    for (let k = 1; k < rings.length; k++) {
      if (pointInRing(lng, lat, rings[k])) return false;
    }
    return true;
  }
  if (geometry.type === 'MultiPolygon') {
    const polys = geometry.coordinates as number[][][][];
    for (const poly of polys) {
      if (!poly.length) continue;
      if (pointInRing(lng, lat, poly[0])) {
        let inHole = false;
        for (let k = 1; k < poly.length; k++) {
          if (pointInRing(lng, lat, poly[k])) {
            inHole = true;
            break;
          }
        }
        if (!inHole) return true;
      }
    }
  }
  return false;
}

export class StationDirectoryService {
  /**
   * Matches any coordinate pair to the containing APSAC police station polygon,
   * or falls back to the nearest station in the database (preferring targetDistrictId if provided).
   */
  static matchStationByCoords(
    lat: number | null | undefined,
    lng: number | null | undefined,
    preferredDistrictId?: string | null
  ): { stationId: string; stationName: string; districtId: string } | null {
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return null;
    }

    // 0. Prefer dedicated Aditya Hackathon campus geofence (Surampalem T-Hub / Cotton Bhavan area)
    if (lat >= 17.078 && lat <= 17.098 && lng >= 82.058 && lng <= 82.078) {
      const aditya = db.prepare("SELECT id, name, district_id as districtId FROM police_stations WHERE id = 'ps_kkd_aditya_hackathon'").get() as
        | { id: string; name: string; districtId: string }
        | undefined;
      if (aditya) {
        return {
          stationId: aditya.id,
          stationName: aditya.name,
          districtId: aditya.districtId
        };
      }
    }

    // 1. Check APSAC station polygons offline via bounding box + point-in-polygon
    const rawStations = loadRawApsacStations();
    for (const st of rawStations) {
      if (lng >= st.xmin && lng <= st.xmax && lat >= st.ymin && lat <= st.ymax) {
        if (pointInGeometry(lng, lat, st.geometry)) {
          return {
            stationId: st.id,
            stationName: st.name,
            districtId: st.districtId
          };
        }
      }
    }

    // 2. Fall back to nearest DB police station (including district-created custom outposts)
    const rows = (
      preferredDistrictId
        ? db.prepare(`
            SELECT id, name, district_id as districtId, lat, lng
            FROM police_stations
            WHERE district_id = ? AND status != 'offline'
          `).all(preferredDistrictId)
        : []
    ) as Array<{ id: string; name: string; districtId: string; lat: number; lng: number }>;

    const pool =
      rows.length > 0
        ? rows
        : (db.prepare(`
            SELECT id, name, district_id as districtId, lat, lng
            FROM police_stations
            WHERE status != 'offline'
          `).all() as Array<{ id: string; name: string; districtId: string; lat: number; lng: number }>);

    if (pool.length === 0) return null;

    const cosLat = Math.cos((lat * Math.PI) / 180);
    let best = pool[0];
    let bestScore = Number.POSITIVE_INFINITY;
    for (const st of pool) {
      const dLat = st.lat - lat;
      const dLng = (st.lng - lng) * cosLat;
      const score = dLat * dLat + dLng * dLng;
      if (score < bestScore) {
        bestScore = score;
        best = st;
      }
    }

    return {
      stationId: best.id,
      stationName: best.name,
      districtId: best.districtId
    };
  }

  static getStationById(id: string): PoliceStation | null {
    const row = db.prepare(`
      SELECT id, code, name, district_id as districtId,
             division_name as divisionName, subdivision_name as subdivisionName,
             circle_name as circleName, mandal_name as mandalName, village_name as villageName,
             phone_no as phoneNo, lat, lng, xmin, ymin, xmax, ymax,
             source, status, created_by as createdBy, created_at as createdAt
      FROM police_stations WHERE id = ?
    `).get(id) as PoliceStation | undefined;
    return row || null;
  }
}
