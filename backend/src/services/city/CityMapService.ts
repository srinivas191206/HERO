import db from '../../config/db';
import { hasPermission, ScopeActorContext } from '../../auth/permissions';
import { UserRole } from '../../types';
import { DispatchService } from '../incident/DispatchService';
import { EventService } from '../incident/EventService';
import { IncidentService } from '../incident/IncidentService';
import { loadRawApsacStations, StationDirectoryService } from '../station/StationDirectoryService';

export interface GeoBoundingBox {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}

export interface CityMapQuery {
  timeRange?: 'live' | 'recent_24h' | 'historical';
  incidentView?:
    | 'active'
    | 'awaiting_verification'
    | 'confirmed'
    | 'responding'
    | 'on_scene'
    | 'resolved'
    | 'closed'
    | 'merged'
    | 'all';
  lifecycleState?: string;
  urgency?: string;
  eventSource?: string;
  includeLinkedEvents?: boolean;
  fromTs?: number;
  toTs?: number;
  bbox?: GeoBoundingBox | null;
  limit?: number;
}

export function isValidGeoCoord(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

export function parseBboxParam(raw: unknown): GeoBoundingBox | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parts = raw.split(',').map(p => Number(p.trim()));
  if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) {
    throw Object.assign(new Error('Invalid bbox parameter: expected minLat,minLng,maxLat,maxLng.'), { code: 400 });
  }
  const [minLat, minLng, maxLat, maxLng] = parts;
  if (
    minLat < -90 ||
    maxLat > 90 ||
    minLat > maxLat ||
    minLng < -180 ||
    maxLng > 180 ||
    minLng > maxLng
  ) {
    throw Object.assign(new Error('Invalid bbox bounds.'), { code: 400 });
  }
  return { minLat, minLng, maxLat, maxLng };
}

function insideBbox(lat: number, lng: number, bbox: GeoBoundingBox | null | undefined): boolean {
  if (!bbox) return true;
  return lat >= bbox.minLat && lat <= bbox.maxLat && lng >= bbox.minLng && lng <= bbox.maxLng;
}

export class CityMapService {
  static buildCityMapData(
    actor: ScopeActorContext & { role: UserRole },
    scope: { districtId: string; cityId: string | null; policeStationId: string | null },
    query: CityMapQuery = {}
  ) {
    if (!scope.cityId) {
      throw Object.assign(new Error('Forbidden: Authoritative cityId is required for City Map.'), { code: 403 });
    }

    const city = StationDirectoryService.getCityById(scope.cityId);
    if (!city || city.districtId !== scope.districtId) {
      throw Object.assign(new Error('Jurisdiction not found within authoritative district.'), { code: 404 });
    }

    const now = Date.now();
    const timeRange = query.timeRange || 'live';
    const safeLimit = Math.min(Math.max(query.limit ?? 150, 1), 300);

    let effectiveFromTs = query.fromTs;
    let effectiveToTs = query.toTs;
    let effectiveIncidentView = query.incidentView;

    if (timeRange === 'live') {
      effectiveIncidentView = effectiveIncidentView || 'active';
    } else if (timeRange === 'recent_24h') {
      effectiveIncidentView = effectiveIncidentView || 'all';
      effectiveFromTs = effectiveFromTs ?? now - 24 * 60 * 60 * 1000;
    } else if (timeRange === 'historical') {
      effectiveIncidentView = effectiveIncidentView || 'all';
    }

    // 1. Incidents strictly scoped to City / jurisdiction
    const incResult = IncidentService.queryIncidents({
      districtId: scope.districtId,
      cityId: city.id,
      policeStationId: scope.policeStationId ?? undefined,
      view: effectiveIncidentView,
      lifecycleState: query.lifecycleState,
      urgency: query.urgency,
      fromTs: effectiveFromTs,
      toTs: effectiveToTs,
      sort: 'newest',
      page: 1,
      pageSize: safeLimit
    });

    const mappedIncidentsRaw = (incResult.items as Array<Record<string, any>>).map(inc => {
      const validCoord = isValidGeoCoord(inc.locationLat, inc.locationLng);
      const locationStatus: 'valid' | 'approximate' | 'missing_or_unavailable' = !validCoord
        ? 'missing_or_unavailable'
        : typeof inc.locationAccuracy === 'number' && inc.locationAccuracy > 150
          ? 'approximate'
          : 'valid';
      return {
        ...inc,
        locationLat: inc.locationLat ?? null,
        locationLng: inc.locationLng ?? null,
        hasValidCoordinates: validCoord,
        locationStatus
      };
    });

    const incidents = mappedIncidentsRaw.filter(
      inc => !inc.hasValidCoordinates || insideBbox(inc.locationLat!, inc.locationLng!, query.bbox)
    );

    // 2. Events strictly scoped to City (preserving Event vs Incident distinction)
    const eventFromTs =
      timeRange === 'live'
        ? effectiveFromTs ?? now - 12 * 60 * 60 * 1000
        : effectiveFromTs;

    const evResult = EventService.queryEvents({
      districtId: scope.districtId,
      cityId: city.id,
      policeStationId: scope.policeStationId ?? undefined,
      sourceType: query.eventSource && query.eventSource !== 'all' ? query.eventSource : undefined,
      linked: query.includeLinkedEvents === false ? 'unlinked' : 'all',
      fromTs: eventFromTs,
      toTs: effectiveToTs,
      sort: 'newest',
      page: 1,
      pageSize: safeLimit
    });

    const events = evResult.items
      .map(ev => {
        const validCoord = isValidGeoCoord(ev.lat, ev.lng);
        const locationStatus: 'valid' | 'approximate' | 'missing_or_unavailable' = !validCoord
          ? 'missing_or_unavailable'
          : typeof ev.locationAccuracy === 'number' && ev.locationAccuracy > 150
            ? 'approximate'
            : 'valid';
        return {
          ...ev,
          hasValidCoordinates: validCoord,
          locationStatus
        };
      })
      .filter(ev => !ev.hasValidCoordinates || insideBbox(ev.lat!, ev.lng!, query.bbox));

    // 3. Resources, Stations, Teams, Facilities & Field Officer Telemetry
    const directory = DispatchService.getCityResourceDirectory({
      districtId: scope.districtId,
      cityId: city.id,
      policeStationId: scope.policeStationId
    });

    const commanderRows = db
      .prepare(
        `SELECT police_station_id as policeStationId, name
         FROM users
         WHERE district_id = ? AND role = 'station_commander' AND police_station_id IS NOT NULL`
      )
      .all(scope.districtId) as Array<{ policeStationId: string; name: string }>;
    const commanderByStation = new Map<string, string>();
    for (const row of commanderRows) {
      if (!commanderByStation.has(row.policeStationId)) {
        commanderByStation.set(row.policeStationId, row.name);
      }
    }

    const stations = directory.stations.map((st: any) => ({
      ...st,
      commanderName: commanderByStation.get(st.id) || null,
      isOfficialApsac: st.source === 'apsac',
      hasValidCoordinates: isValidGeoCoord(st.lat, st.lng)
    }));

    // Build APSAC station polygons strictly restricted to this city's stations (never expose external city boundaries)
    const cityStationIds = new Set(stations.map((s: any) => s.id));
    const rawApsac = loadRawApsacStations();
    const apsacFeatures: any[] = [];
    for (const raw of rawApsac) {
      if (!cityStationIds.has(raw.id)) continue;
      if (raw.geometry && raw.geometry.coordinates) {
        apsacFeatures.push({
          type: 'Feature',
          properties: {
            id: raw.id,
            code: raw.code,
            name: raw.name,
            districtId: raw.districtId,
            cityId: city.id,
            circleName: raw.circleName || null,
            divisionName: raw.divisionName || null,
            source: 'apsac'
          },
          geometry: raw.geometry
        });
      }
    }

    const hasBbox =
      isValidGeoCoord(city.minLat, city.minLng) && isValidGeoCoord(city.maxLat, city.maxLng);
    const boundaryAvailable = apsacFeatures.length > 0 || hasBbox;
    const boundaryNotice =
      city.jurisdictionType === 'campus'
        ? hasBbox
          ? 'Campus Operational Jurisdiction geofence active (not a municipal city boundary).'
          : 'Campus Operational Jurisdiction — polygon boundary unavailable.'
        : apsacFeatures.length > 0
          ? `APSAC official station boundary polygons loaded (${apsacFeatures.length} stations).`
          : hasBbox
            ? 'Jurisdiction bounding extent available (detailed APSAC polygons unavailable).'
            : 'Authoritative jurisdiction boundary geometry unavailable.';

    const canSeeTelemetry = hasPermission(actor.role, 'officers:view_telemetry');
    const latestGpsStmt = db.prepare(`
      SELECT latitude, longitude, heading, speed, accuracy, network_quality as networkQuality, timestamp
      FROM gps_logs
      WHERE officer_id = ?
      ORDER BY timestamp DESC
      LIMIT 1
    `);

    const officers = directory.officers.map((off: any) => {
      if (!canSeeTelemetry) {
        return {
          ...off,
          location: null,
          hasValidCoordinates: false,
          telemetryFreshness: 'unavailable' as const,
          lastTelemetryAt: null
        };
      }
      const gps = latestGpsStmt.get(off.id) as
        | {
            latitude: number;
            longitude: number;
            heading: number | null;
            speed: number | null;
            accuracy: number | null;
            networkQuality: string | null;
            timestamp: number;
          }
        | undefined;
      const validCoord = gps ? isValidGeoCoord(gps.latitude, gps.longitude) : false;
      const freshness: 'live' | 'stale' | 'unavailable' = !validCoord || !gps?.timestamp
        ? 'unavailable'
        : now - gps.timestamp <= 120_000 && !['Offline', 'Lost Connection'].includes(off.status)
          ? 'live'
          : 'stale';
      return {
        ...off,
        location: validCoord ? gps : null,
        hasValidCoordinates: validCoord,
        telemetryFreshness: freshness,
        lastTelemetryAt: gps?.timestamp ?? null
      };
    });

    const facilities = directory.facilities.map((f: any) => ({
      ...f,
      hasValidCoordinates: isValidGeoCoord(f.lat, f.lng)
    }));

    const units = directory.units.map((u: any) => ({
      ...u,
      hasValidCoordinates: isValidGeoCoord(u.lat, u.lng)
    }));

    return {
      city: {
        ...city,
        boundaryAvailable,
        boundaryNotice
      },
      stationBoundaries: {
        type: 'FeatureCollection',
        features: apsacFeatures
      },
      incidents,
      events,
      stations,
      officers,
      teams: directory.teams,
      facilities,
      units,
      meta: {
        fetchedAt: now,
        timeRange,
        totalIncidents: incResult.total,
        totalEvents: evResult.total,
        unmappedIncidentsCount: mappedIncidentsRaw.filter(i => !i.hasValidCoordinates).length,
        unmappedEventsCount: evResult.items.filter(e => !isValidGeoCoord(e.lat, e.lng)).length,
        unmappedStationsCount: stations.filter((s: any) => !s.hasValidCoordinates).length,
        liveOfficersCount: officers.filter((o: any) => o.telemetryFreshness === 'live').length,
        staleOfficersCount: officers.filter((o: any) => o.telemetryFreshness === 'stale').length
      }
    };
  }
}
