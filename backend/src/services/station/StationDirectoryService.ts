import fs from 'fs';
import path from 'path';
import db from '../../config/db';
import { City, JurisdictionType, PoliceStation } from '../../types';

export interface MatchedStationResult {
  districtId: string;
  cityId: string | null;
  cityName: string | null;
  cityResolved: boolean;
  stationId: string;
  stationName: string;
  isCampusDemoWorkspace?: boolean;
  routingBasis?: 'campus_demo_geofence' | 'apsac_polygon' | 'nearest_active_fallback';
}

const CITY_SELECT_COLUMNS = `
  c.id, c.code, c.name, c.district_id as districtId,
  d.name as districtName, d.code as districtCode,
  c.jurisdiction_type as jurisdictionType,
  c.center_lat as centerLat, c.center_lng as centerLng,
  c.min_lat as minLat, c.max_lat as maxLat, c.min_lng as minLng, c.max_lng as maxLng,
  c.status, c.created_at as createdAt, c.updated_at as updatedAt
`;

const STATION_SELECT_COLUMNS = `
  ps.id, ps.code, ps.name, ps.district_id as districtId,
  ps.city_id as cityId, c.name as cityName, c.jurisdiction_type as jurisdictionType,
  ps.division_name as divisionName, ps.subdivision_name as subdivisionName,
  ps.circle_name as circleName, ps.mandal_name as mandalName, ps.village_name as villageName,
  ps.phone_no as phoneNo, ps.lat, ps.lng, ps.xmin, ps.ymin, ps.xmax, ps.ymax,
  ps.source, ps.status, ps.created_by as createdBy, ps.created_at as createdAt
`;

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
  private static enrichStationMatch(
    stationId: string,
    fallbackName: string,
    fallbackDistrictId: string,
    routingBasis: 'campus_demo_geofence' | 'apsac_polygon' | 'nearest_active_fallback'
  ): MatchedStationResult {
    const row = db.prepare(`
      SELECT ps.id, ps.name, ps.district_id as districtId,
             ps.city_id as cityId, c.name as cityName
      FROM police_stations ps
      LEFT JOIN cities c ON ps.city_id = c.id
      WHERE ps.id = ?
      LIMIT 1
    `).get(stationId) as
      | {
          id: string;
          name: string;
          districtId: string;
          cityId?: string | null;
          cityName?: string | null;
        }
      | undefined;

    const resolvedCityId = row?.cityId ?? null;
    const resolvedCityName = row?.cityName ?? null;
    const resolvedStationId = row?.id || stationId;
    return {
      districtId: row?.districtId || fallbackDistrictId,
      cityId: resolvedCityId,
      cityName: resolvedCityName,
      cityResolved: Boolean(resolvedCityId && resolvedCityName),
      stationId: resolvedStationId,
      stationName: row?.name || fallbackName,
      isCampusDemoWorkspace: resolvedStationId === 'ps_kkd_aditya_hackathon',
      routingBasis
    };
  }

  /**
   * Matches any coordinate pair to the containing APSAC police station polygon,
   * or falls back to the nearest active station in the database (preferring targetDistrictId if provided).
   * Tightens the Aditya Hackathon campus demo perimeter (~550m x 750m Surampalem campus)
   * so real surrounding Surampalem / NH-16 emergencies are routed to official APSAC stations instead.
   */
  static matchStationByCoords(
    lat: number | null | undefined,
    lng: number | null | undefined,
    preferredDistrictId?: string | null
  ): MatchedStationResult | null {
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return null;
    }

    // 0. Tightened Aditya Hackathon campus demo perimeter (Surampalem Cotton Bhavan / T-Hub campus core)
    if (lat >= 17.086 && lat <= 17.0925 && lng >= 82.064 && lng <= 82.0715) {
      const aditya = db.prepare("SELECT id, name, district_id as districtId FROM police_stations WHERE id = 'ps_kkd_aditya_hackathon' AND status = 'active'").get() as
        | { id: string; name: string; districtId: string }
        | undefined;
      if (aditya) {
        return this.enrichStationMatch(aditya.id, aditya.name, aditya.districtId, 'campus_demo_geofence');
      }
    }

    // 1. Check APSAC station polygons offline via bounding box + point-in-polygon
    const rawStations = loadRawApsacStations();
    for (const st of rawStations) {
      if (lng >= st.xmin && lng <= st.xmax && lat >= st.ymin && lat <= st.ymax) {
        if (pointInGeometry(lng, lat, st.geometry)) {
          return this.enrichStationMatch(st.id, st.name, st.districtId, 'apsac_polygon');
        }
      }
    }

    // 2. Fall back to nearest active DB police station (excluding standby/offline reference placeholders)
    const rows = (
      preferredDistrictId
        ? db.prepare(`
            SELECT id, name, district_id as districtId, lat, lng
            FROM police_stations
            WHERE district_id = ? AND status = 'active'
          `).all(preferredDistrictId)
        : []
    ) as Array<{ id: string; name: string; districtId: string; lat: number; lng: number }>;

    const pool =
      rows.length > 0
        ? rows
        : (db.prepare(`
            SELECT id, name, district_id as districtId, lat, lng
            FROM police_stations
            WHERE status = 'active'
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

    return this.enrichStationMatch(best.id, best.name, best.districtId, 'nearest_active_fallback');
  }

  static getStationById(id: string): PoliceStation | null {
    const row = db.prepare(`
      SELECT ${STATION_SELECT_COLUMNS}
      FROM police_stations ps
      LEFT JOIN cities c ON ps.city_id = c.id
      WHERE ps.id = ?
    `).get(id) as PoliceStation | undefined;
    return row || null;
  }

  static getCityById(id: string): City | null {
    const row = db.prepare(`
      SELECT ${CITY_SELECT_COLUMNS},
             (SELECT COUNT(*) FROM police_stations ps WHERE ps.city_id = c.id) as stationCount
      FROM cities c
      LEFT JOIN districts d ON c.district_id = d.id
      WHERE c.id = ?
      LIMIT 1
    `).get(id) as City | undefined;
    return row || null;
  }

  static getCityByCode(code: string): City | null {
    if (!code || !code.trim()) return null;
    const row = db.prepare(`
      SELECT ${CITY_SELECT_COLUMNS},
             (SELECT COUNT(*) FROM police_stations ps WHERE ps.city_id = c.id) as stationCount
      FROM cities c
      LEFT JOIN districts d ON c.district_id = d.id
      WHERE LOWER(c.code) = LOWER(?)
      LIMIT 1
    `).get(code.trim()) as City | undefined;
    return row || null;
  }

  static getCitiesByDistrict(
    districtId: string,
    options?: { includeInactive?: boolean; jurisdictionType?: JurisdictionType }
  ): City[] {
    const whereParts: string[] = ['c.district_id = ?'];
    const params: any[] = [districtId];
    if (!options?.includeInactive) {
      whereParts.push("c.status = 'active'");
    }
    if (options?.jurisdictionType) {
      whereParts.push('c.jurisdiction_type = ?');
      params.push(options.jurisdictionType);
    }

    return db.prepare(`
      SELECT ${CITY_SELECT_COLUMNS},
             (SELECT COUNT(*) FROM police_stations ps WHERE ps.city_id = c.id) as stationCount
      FROM cities c
      LEFT JOIN districts d ON c.district_id = d.id
      WHERE ${whereParts.join(' AND ')}
      ORDER BY CASE WHEN c.jurisdiction_type = 'city' THEN 0 ELSE 1 END, c.name ASC
    `).all(...params) as City[];
  }

  static getStationsByCity(cityId: string): PoliceStation[] {
    return db.prepare(`
      SELECT ${STATION_SELECT_COLUMNS}
      FROM police_stations ps
      LEFT JOIN cities c ON ps.city_id = c.id
      WHERE ps.city_id = ?
      ORDER BY CASE WHEN ps.status = 'active' THEN 0 WHEN ps.status = 'standby' THEN 1 ELSE 2 END, ps.name ASC
    `).all(cityId) as PoliceStation[];
  }

  static getPilotStationStatus(cityId = 'city_kkd_kakinada'): {
    configuredPilotStationId: string | null;
    activePilotStation: PoliceStation | null;
    candidates: PoliceStation[];
  } {
    const candidates = this.getStationsByCity(cityId);
    const metaRow = db
      .prepare("SELECT value FROM sync_meta WHERE key = 'kakinada_pilot_station_id'")
      .get() as { value: string } | undefined;
    const configuredPilotStationId = metaRow?.value || null;
    const activePilotStation = candidates.find(s => s.status === 'active') || null;
    return { configuredPilotStationId, activePilotStation, candidates };
  }
}
