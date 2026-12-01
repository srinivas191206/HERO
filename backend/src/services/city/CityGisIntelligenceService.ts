import fs from 'fs';
import path from 'path';
import { ScopeActorContext, hasPermission } from '../../auth/permissions';
import { UserRole } from '../../types';
import { DispatchService } from '../incident/DispatchService';
import { EventService } from '../incident/EventService';
import { IncidentService } from '../incident/IncidentService';
import { StationDirectoryService } from '../station/StationDirectoryService';
import {
  HazardExposureStatus,
  classifyHazardExposure,
  haversineDistanceMeters,
  isValidWgs84Coord,
  validateGeoJsonFeatureCollection
} from './geoSpatialMath';

export interface GisLayerCatalogEntry {
  id: string;
  group: 'environmental' | 'infrastructure' | 'hazard' | 'analysis' | 'weather_optional';
  name: string;
  status: 'available' | 'outside_jurisdiction_coverage' | 'dataset_unavailable';
  classification: 'authoritative' | 'reference_static' | 'derived_static' | 'optional_live_remote';
  temporalMode: 'static' | 'historical' | 'derived' | 'live_optional';
  sourceOrganization: string;
  datasetName: string;
  crs: string;
  lastUpdated: string;
  updateFrequency: string;
  resolutionOrAccuracy: string;
  licenseAndRestrictions: string;
  limitations: string;
  featureCount: number;
}

export interface CityGisQuery {
  timeRange?: 'live' | 'recent_24h' | 'historical';
  fromTs?: number;
  toTs?: number;
  focusLat?: number | null;
  focusLng?: number | null;
  radiusMeters?: number;
  selectLat?: number | null;
  selectLng?: number | null;
  selectRadiusMeters?: number;
  includeRoads?: boolean;
}

// Static GeoJSON disk cache (validated once per process)
const geojsonCache = new Map<
  string,
  {
    loadedAt: number;
    crs: string;
    features: Array<{ id: string | number; properties: Record<string, any>; geometry: any }>;
    rejectedFeatureCount: number;
  }
>();

function resolveGisDataDir(): string | null {
  const candidates = [
    process.env.HERO_GIS_DATA_DIR,
    path.resolve(__dirname, '../../../../frontend/public/gis-3d/data'),
    path.resolve(__dirname, '../../../frontend/public/gis-3d/data'),
    path.resolve(process.cwd(), '../frontend/public/gis-3d/data'),
    path.resolve(process.cwd(), 'frontend/public/gis-3d/data')
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        return dir;
      }
    } catch {}
  }
  return null;
}

function loadValidatedGeoJson(fileName: string) {
  const cached = geojsonCache.get(fileName);
  if (cached) return cached;

  const dir = resolveGisDataDir();
  if (!dir) {
    return {
      loadedAt: Date.now(),
      crs: 'unavailable',
      features: [] as Array<{ id: string | number; properties: Record<string, any>; geometry: any }>,
      rejectedFeatureCount: 0
    };
  }

  const fullPath = path.join(dir, fileName);
  if (!fs.existsSync(fullPath)) {
    return {
      loadedAt: Date.now(),
      crs: 'unavailable',
      features: [] as Array<{ id: string | number; properties: Record<string, any>; geometry: any }>,
      rejectedFeatureCount: 0
    };
  }

  try {
    const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const validated = validateGeoJsonFeatureCollection(raw);
    const entry = {
      loadedAt: Date.now(),
      crs: validated.crs,
      features: validated.validFeatures,
      rejectedFeatureCount: validated.rejectedFeatureCount
    };
    geojsonCache.set(fileName, entry);
    return entry;
  } catch {
    return {
      loadedAt: Date.now(),
      crs: 'invalid',
      features: [] as Array<{ id: string | number; properties: Record<string, any>; geometry: any }>,
      rejectedFeatureCount: 0
    };
  }
}

// Existing Salt Creek projected envelope carried transparently from gis-3d-explorer/src/layers/disasterLayers.js
const SALT_CREEK_REFERENCE_POLYGON = {
  id: 'ref_hazard_salt_creek_tidal',
  name: 'Salt Creek Tidal Backwater Reference Envelope',
  category: 'Static Reference Inundation Envelope',
  note: 'Derived HERO reference envelope (not an official AP WRD statutory inundation extent or live flood alert).',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [82.232, 16.942],
        [82.239, 16.95],
        [82.248, 16.958],
        [82.257, 16.966],
        [82.268, 16.972],
        [82.265, 16.96],
        [82.245, 16.948],
        [82.232, 16.942]
      ]
    ]
  }
};

export class CityGisIntelligenceService {
  static clearCacheForTests() {
    geojsonCache.clear();
  }

  static buildCityGisIntelligence(
    actor: ScopeActorContext & { role: UserRole },
    scope: { districtId: string; cityId: string | null; policeStationId: string | null },
    query: CityGisQuery = {}
  ) {
    if (!scope.cityId) {
      throw Object.assign(new Error('Forbidden: Authoritative cityId is required for City GIS intelligence.'), {
        code: 403
      });
    }

    const city = StationDirectoryService.getCityById(scope.cityId);
    if (!city || city.districtId !== scope.districtId) {
      throw Object.assign(new Error('Jurisdiction not found within authoritative district.'), { code: 404 });
    }

    const now = Date.now();
    const isKakinadaMunicipal = city.id === 'city_kkd_kakinada';
    const isAdityaCampus = city.id === 'city_kkd_aditya_university';
    const timeRange = query.timeRange || 'live';

    let effectiveFromTs = query.fromTs;
    let effectiveIncidentView: 'active' | 'all' = timeRange === 'live' ? 'active' : 'all';
    if (timeRange === 'recent_24h') {
      effectiveFromTs = effectiveFromTs ?? now - 24 * 60 * 60 * 1000;
    }

    // 1. Authoritative operational records strictly scoped to city
    const incResult = IncidentService.queryIncidents({
      districtId: scope.districtId,
      cityId: city.id,
      policeStationId: scope.policeStationId ?? undefined,
      view: effectiveIncidentView,
      fromTs: effectiveFromTs,
      toTs: query.toTs,
      sort: 'newest',
      page: 1,
      pageSize: 300
    });

    const mappedIncidents = (incResult.items as Array<Record<string, any>>).filter(inc =>
      isValidWgs84Coord(inc.locationLat, inc.locationLng)
    );
    const unmappedIncidentsCount = incResult.items.length - mappedIncidents.length;

    const directory = DispatchService.getCityResourceDirectory({
      districtId: scope.districtId,
      cityId: city.id,
      policeStationId: scope.policeStationId
    });

    const evResult = EventService.queryEvents({
      districtId: scope.districtId,
      cityId: city.id,
      policeStationId: scope.policeStationId ?? undefined,
      fromTs: effectiveFromTs ?? (timeRange === 'live' ? now - 12 * 60 * 60 * 1000 : undefined),
      toTs: query.toTs,
      sort: 'newest',
      page: 1,
      pageSize: 250
    });

    // 2. Load validated static GIS reference datasets cleanly
    const waterData = loadValidatedGeoJson('kakinada_water.geojson');
    const hospitalsData = loadValidatedGeoJson('unified_hospitals.geojson');
    const busData = loadValidatedGeoJson('unified_bus_stations.geojson');
    const railStationsData = loadValidatedGeoJson('unified_railway_stations.geojson');
    const roadsData = isKakinadaMunicipal
      ? loadValidatedGeoJson('kakinada_roads.geojson')
      : isAdityaCampus
        ? loadValidatedGeoJson('aditya_roads.geojson')
        : { crs: 'unavailable', features: [], rejectedFeatureCount: 0, loadedAt: now };

    const focusLat = isValidWgs84Coord(query.focusLat, query.focusLng)
      ? (query.focusLat as number)
      : isValidWgs84Coord(city.centerLat, city.centerLng)
        ? (city.centerLat as number)
        : 16.9891;
    const focusLng = isValidWgs84Coord(query.focusLat, query.focusLng)
      ? (query.focusLng as number)
      : isValidWgs84Coord(city.centerLat, city.centerLng)
        ? (city.centerLng as number)
        : 82.2475;

    // Filter reference GeoJSON collections to city geographic proximity (max 25km around city center) so cross-city assets aren't mixed
    const maxRefRadiusMeters = city.jurisdictionType === 'campus' ? 5_000 : 18_000;
    const cityCenterLat = isValidWgs84Coord(city.centerLat, city.centerLng) ? (city.centerLat as number) : focusLat;
    const cityCenterLng = isValidWgs84Coord(city.centerLat, city.centerLng) ? (city.centerLng as number) : focusLng;

    const scopedHospitals = hospitalsData.features
      .map(f => {
        const lng = f.geometry?.coordinates?.[0];
        const lat = f.geometry?.coordinates?.[1];
        if (!isValidWgs84Coord(lat, lng)) return null;
        const distFromCity = haversineDistanceMeters(cityCenterLat, cityCenterLng, lat, lng);
        if (distFromCity > maxRefRadiusMeters) return null;
        return {
          id: String(f.id),
          name: String(f.properties.name || 'Hospital'),
          type: String(f.properties.type || 'Medical Facility'),
          beds: typeof f.properties.beds === 'number' ? f.properties.beds : null,
          emergency: f.properties.emergency ? String(f.properties.emergency) : null,
          address: f.properties.address ? String(f.properties.address) : null,
          lat: Number(lat),
          lng: Number(lng),
          source: 'unified_hospitals.geojson'
        };
      })
      .filter(Boolean) as Array<{
      id: string;
      name: string;
      type: string;
      beds: number | null;
      emergency: string | null;
      address: string | null;
      lat: number;
      lng: number;
      source: string;
    }>;

    const scopedWaterFeatures = isKakinadaMunicipal ? waterData.features : [];
    const scopedHazardFeatures = isKakinadaMunicipal ? [SALT_CREEK_REFERENCE_POLYGON] : [];
    const scopedRoadsFeatures = query.includeRoads ? roadsData.features.slice(0, 180) : [];
    const scopedTransitNodes = [
      ...busData.features.map(f => ({ ...f, nodeKind: 'bus_station' })),
      ...railStationsData.features.map(f => ({ ...f, nodeKind: 'railway_station' }))
    ].filter(f => {
      const lng = f.geometry?.coordinates?.[0];
      const lat = f.geometry?.coordinates?.[1];
      return (
        isValidWgs84Coord(lat, lng) &&
        haversineDistanceMeters(cityCenterLat, cityCenterLng, lat, lng) <= maxRefRadiusMeters
      );
    });

    // 3. Nearby Facility Search (Strictly Straight-Line Haversine Distance)
    const searchRadius = Math.min(Math.max(query.radiusMeters ?? 15_000, 100), 25_000);
    const nearbyStations = directory.stations
      .filter((st: any) => isValidWgs84Coord(st.lat, st.lng))
      .map((st: any) => ({
        id: st.id,
        name: st.name,
        category: st.id === 'ps_kkd_aditya_hackathon' ? 'campus_workspace' : 'police_station',
        source: st.source,
        lat: st.lat,
        lng: st.lng,
        straightLineMeters: Math.round(haversineDistanceMeters(focusLat, focusLng, st.lat, st.lng))
      }))
      .filter((s: any) => s.straightLineMeters <= searchRadius)
      .sort((a: any, b: any) => a.straightLineMeters - b.straightLineMeters);

    const nearbyHospitalsAndFacilities = [
      ...scopedHospitals.map(h => ({
        id: h.id,
        name: h.name,
        category: 'hospital_reference',
        subType: h.type,
        beds: h.beds,
        emergency: h.emergency,
        lat: h.lat,
        lng: h.lng,
        straightLineMeters: Math.round(haversineDistanceMeters(focusLat, focusLng, h.lat, h.lng)),
        source: h.source
      })),
      ...directory.facilities
        .filter((f: any) => isValidWgs84Coord(f.lat, f.lng))
        .map((f: any) => ({
          id: f.id,
          name: f.name,
          category: f.category || 'facility',
          subType: f.subType || 'Operational Facility',
          beds: f.totalCapacity ?? null,
          emergency: f.status || null,
          lat: f.lat,
          lng: f.lng,
          straightLineMeters: Math.round(haversineDistanceMeters(focusLat, focusLng, f.lat, f.lng)),
          source: f.source || 'sqlite_facilities'
        }))
    ]
      .filter(f => f.straightLineMeters <= searchRadius)
      .sort((a, b) => a.straightLineMeters - b.straightLineMeters);

    // 4. Hazard Exposure & Uncertainty Analysis (never claims definitive intersection when accuracy overlaps edge)
    const incidentExposure: Array<{
      incidentId: string;
      referenceNumber: string;
      title: string;
      hazardId: string;
      hazardName: string;
      exposureStatus: HazardExposureStatus;
      distanceToBoundaryMeters: number | null;
      locationAccuracyMeters: number | null;
      note: string;
    }> = [];

    if (scopedHazardFeatures.length > 0) {
      for (const hz of scopedHazardFeatures) {
        for (const inc of mappedIncidents) {
          const res = classifyHazardExposure(
            inc.locationLat,
            inc.locationLng,
            inc.locationAccuracy,
            hz.geometry,
            400
          );
          if (res.status !== 'outside') {
            incidentExposure.push({
              incidentId: inc.id,
              referenceNumber: inc.referenceNumber || inc.id,
              title: inc.title,
              hazardId: hz.id,
              hazardName: hz.name,
              exposureStatus: res.status,
              distanceToBoundaryMeters: res.distanceToBoundaryMeters,
              locationAccuracyMeters:
                typeof inc.locationAccuracy === 'number' ? Math.round(inc.locationAccuracy) : null,
              note:
                res.status === 'uncertain_boundary_overlap'
                  ? `GPS uncertainty (+/- ${Math.round(inc.locationAccuracy || 0)}m) spans reference boundary (${res.distanceToBoundaryMeters}m); intersection is unconfirmed.`
                  : res.status === 'inside_confirmed'
                    ? 'Coordinates fall within static Salt Creek tidal reference envelope.'
                    : `Coordinates lie ${res.distanceToBoundaryMeters}m outside reference envelope edge (proximity only; not exposure confirmation).`
            });
          }
        }
      }
    }

    const exposedAssets: Array<{
      assetId: string;
      assetKind: 'police_station' | 'hospital' | 'facility';
      name: string;
      exposureStatus: HazardExposureStatus;
      distanceToBoundaryMeters: number | null;
    }> = [];

    if (scopedHazardFeatures.length > 0) {
      const hz = scopedHazardFeatures[0];
      for (const st of directory.stations) {
        if (!isValidWgs84Coord(st.lat, st.lng)) continue;
        const res = classifyHazardExposure(st.lat, st.lng, null, hz.geometry, 400);
        if (res.status !== 'outside') {
          exposedAssets.push({
            assetId: st.id,
            assetKind: 'police_station',
            name: st.name,
            exposureStatus: res.status,
            distanceToBoundaryMeters: res.distanceToBoundaryMeters
          });
        }
      }
      for (const h of scopedHospitals) {
        const res = classifyHazardExposure(h.lat, h.lng, null, hz.geometry, 400);
        if (res.status !== 'outside') {
          exposedAssets.push({
            assetId: h.id,
            assetKind: 'hospital',
            name: h.name,
            exposureStatus: res.status,
            distanceToBoundaryMeters: res.distanceToBoundaryMeters
          });
        }
      }
    }

    // 5. Historical / Time-Range Incident Concentration Grid (with >=3 sample minimum guard)
    const minSampleThreshold = 3;
    const cellDeg = city.jurisdictionType === 'campus' ? 0.0015 : 0.0045;
    const concentrationBins: Array<{
      cellId: string;
      centerLat: number;
      centerLng: number;
      count: number;
      criticalCount: number;
      sampleIncidentIds: string[];
    }> = [];

    if (mappedIncidents.length >= minSampleThreshold) {
      const buckets = new Map<
        string,
        { sumLat: number; sumLng: number; count: number; critical: number; ids: string[] }
      >();
      for (const inc of mappedIncidents) {
        const r = Math.floor((inc.locationLat + 90) / cellDeg);
        const c = Math.floor((inc.locationLng + 180) / cellDeg);
        const key = `${r}:${c}`;
        const existing = buckets.get(key) || { sumLat: 0, sumLng: 0, count: 0, critical: 0, ids: [] };
        existing.sumLat += inc.locationLat;
        existing.sumLng += inc.locationLng;
        existing.count += 1;
        if (inc.urgency === 'critical' || inc.priority === 'P1') existing.critical += 1;
        if (existing.ids.length < 5) existing.ids.push(inc.referenceNumber || inc.id);
        buckets.set(key, existing);
      }
      for (const [cellId, b] of buckets.entries()) {
        concentrationBins.push({
          cellId,
          centerLat: Number((b.sumLat / b.count).toFixed(5)),
          centerLng: Number((b.sumLng / b.count).toFixed(5)),
          count: b.count,
          criticalCount: b.critical,
          sampleIncidentIds: b.ids
        });
      }
      concentrationBins.sort((a, b) => b.count - a.count);
    }

    // 6. Geographic Coverage Analysis (Straight-Line Station & Hospital Proximity)
    const gapThresholdMeters = city.jurisdictionType === 'campus' ? 1_500 : 4_500;
    const mappedStations = directory.stations.filter((st: any) => isValidWgs84Coord(st.lat, st.lng));
    const medicalPoints = [
      ...scopedHospitals.map(h => ({ id: h.id, name: h.name, lat: h.lat, lng: h.lng })),
      ...directory.facilities
        .filter((f: any) => f.category === 'medical' && isValidWgs84Coord(f.lat, f.lng))
        .map((f: any) => ({ id: f.id, name: f.name, lat: f.lat, lng: f.lng }))
    ];

    const stationDistances: number[] = [];
    const medicalDistances: number[] = [];
    const limitedCoverageAreas: Array<{
      incidentId: string;
      referenceNumber: string;
      title: string;
      lat: number;
      lng: number;
      nearestStationMeters: number | null;
      nearestMedicalMeters: number | null;
    }> = [];

    for (const inc of mappedIncidents) {
      let minSt: number | null = null;
      for (const st of mappedStations) {
        const d = Math.round(haversineDistanceMeters(inc.locationLat, inc.locationLng, st.lat, st.lng));
        if (minSt === null || d < minSt) minSt = d;
      }
      let minMed: number | null = null;
      for (const m of medicalPoints) {
        const d = Math.round(haversineDistanceMeters(inc.locationLat, inc.locationLng, m.lat, m.lng));
        if (minMed === null || d < minMed) minMed = d;
      }
      if (minSt !== null) stationDistances.push(minSt);
      if (minMed !== null) medicalDistances.push(minMed);

      if (
        (minSt !== null && minSt > gapThresholdMeters) ||
        (minMed !== null && minMed > gapThresholdMeters)
      ) {
        limitedCoverageAreas.push({
          incidentId: inc.id,
          referenceNumber: inc.referenceNumber || inc.id,
          title: inc.title,
          lat: inc.locationLat,
          lng: inc.locationLng,
          nearestStationMeters: minSt,
          nearestMedicalMeters: minMed
        });
      }
    }

    // 7. Geographic Selection Query (Read-Only Area Selection)
    let areaSelection: null | {
      centerLat: number;
      centerLng: number;
      radiusMeters: number;
      incidents: Array<{ id: string; referenceNumber: string; title: string; urgency: string; straightLineMeters: number }>;
      eventsCount: number;
      stationsCount: number;
      hospitalsCount: number;
    } = null;

    if (isValidWgs84Coord(query.selectLat, query.selectLng)) {
      const selLat = query.selectLat as number;
      const selLng = query.selectLng as number;
      const selRadius = Math.min(Math.max(query.selectRadiusMeters ?? 1500, 100), 25_000);

      const selIncidents = mappedIncidents
        .map(inc => ({
          id: inc.id,
          referenceNumber: inc.referenceNumber || inc.id,
          title: inc.title,
          urgency: inc.urgency || 'medium',
          straightLineMeters: Math.round(haversineDistanceMeters(selLat, selLng, inc.locationLat, inc.locationLng))
        }))
        .filter(i => i.straightLineMeters <= selRadius)
        .sort((a, b) => a.straightLineMeters - b.straightLineMeters);

      const selEventsCount = evResult.items.filter(
        ev =>
          isValidWgs84Coord(ev.lat, ev.lng) &&
          haversineDistanceMeters(selLat, selLng, ev.lat!, ev.lng!) <= selRadius
      ).length;

      const selStationsCount = mappedStations.filter(
        (st: any) => haversineDistanceMeters(selLat, selLng, st.lat, st.lng) <= selRadius
      ).length;

      const selHospitalsCount = medicalPoints.filter(
        m => haversineDistanceMeters(selLat, selLng, m.lat, m.lng) <= selRadius
      ).length;

      areaSelection = {
        centerLat: selLat,
        centerLng: selLng,
        radiusMeters: selRadius,
        incidents: selIncidents,
        eventsCount: selEventsCount,
        stationsCount: selStationsCount,
        hospitalsCount: selHospitalsCount
      };
    }

    // 8. Complete Transparent Geographic Layer Catalog
    const layerCatalog: GisLayerCatalogEntry[] = [
      {
        id: 'ref_concentration',
        group: 'analysis',
        name: 'Incident Spatial Concentration Grid',
        status: 'available',
        classification: 'derived_static',
        temporalMode: 'derived',
        sourceOrganization: 'HERO Scoped Incident Aggregation Engine',
        datasetName: 'Scoped Incident Coordinates (SQLite)',
        crs: 'EPSG:4326 (WGS84)',
        lastUpdated: new Date(now).toISOString(),
        updateFrequency: 'Recomputed per query timeWindow',
        resolutionOrAccuracy: city.jurisdictionType === 'campus' ? '~165m cells' : '~500m grid cells',
        licenseAndRestrictions: 'Internal jurisdiction analysis only',
        limitations:
          'Requires >= 3 mapped incidents in selected time window. Summarizes historical/selected-window density ONLY — never predicts future risk.',
        featureCount: concentrationBins.length
      },
      {
        id: 'ref_coverage_gaps',
        group: 'analysis',
        name: 'Straight-Line Facility Proximity Flags',
        status: 'available',
        classification: 'derived_static',
        temporalMode: 'derived',
        sourceOrganization: 'HERO Straight-Line Geodesic Calculator',
        datasetName: 'Stations + Medical Reference Coordinates',
        crs: 'EPSG:4326 (WGS84)',
        lastUpdated: new Date(now).toISOString(),
        updateFrequency: 'Recomputed per query',
        resolutionOrAccuracy: `Flag threshold > ${gapThresholdMeters}m straight-line`,
        licenseAndRestrictions: 'Planning indicator only — excludes road travel time or dispatch guarantees',
        limitations:
          'Uses straight-line Haversine distance only; excludes traffic, road closures, bridge barriers, and unmapped legacy stations.',
        featureCount: limitedCoverageAreas.length
      },
      {
        id: 'env_water_bodies',
        group: 'environmental',
        name: 'Coastal Water Bodies & Drainage Canals',
        status: isKakinadaMunicipal ? 'available' : 'outside_jurisdiction_coverage',
        classification: 'reference_static',
        temporalMode: 'static',
        sourceOrganization: 'HERO Local GIS Bundle (OSM / Harbour Reference)',
        datasetName: 'kakinada_water.geojson',
        crs: waterData.crs,
        lastUpdated: '2026-11-28 (Static Snapshot)',
        updateFrequency: 'Static reference snapshot',
        resolutionOrAccuracy: 'Generalized polygon/polyline (~25-100m)',
        licenseAndRestrictions: 'Project internal reference / OpenStreetMap-derived coastal outlines',
        limitations:
          'Covers Kakinada coastal bay, Salt Creek canal, Boat Club lake and harbour only. Does NOT measure live water depth, tide height, or Aditya Surampalem drainage.',
        featureCount: scopedWaterFeatures.length
      },
      {
        id: 'env_transport_corridors',
        group: 'environmental',
        name: 'Road Network & Transit Hubs',
        status: roadsData.features.length > 0 || scopedTransitNodes.length > 0 ? 'available' : 'dataset_unavailable',
        classification: 'reference_static',
        temporalMode: 'static',
        sourceOrganization: 'OpenStreetMap / HERO Bundled Extracts',
        datasetName: isKakinadaMunicipal ? 'kakinada_roads.geojson' : 'aditya_roads.geojson',
        crs: roadsData.crs,
        lastUpdated: '2026-11-28 (Static Snapshot)',
        updateFrequency: 'Static snapshot',
        resolutionOrAccuracy: 'OSM centerline street geometry (~5-20m)',
        licenseAndRestrictions: 'OpenStreetMap ODbL attribution required',
        limitations:
          'Does NOT include real-time road closures, construction blockages, flooding impassability, or live traffic.',
        featureCount: roadsData.features.length + scopedTransitNodes.length
      },
      {
        id: 'infra_hospitals',
        group: 'infrastructure',
        name: 'Reference Hospitals & Emergency Healthcare',
        status: scopedHospitals.length > 0 ? 'available' : 'outside_jurisdiction_coverage',
        classification: 'reference_static',
        temporalMode: 'static',
        sourceOrganization: 'HERO Regional Infrastructure Directory',
        datasetName: 'unified_hospitals.geojson',
        crs: hospitalsData.crs,
        lastUpdated: '2026-11-28 (Static Snapshot)',
        updateFrequency: 'Periodic manual curation',
        resolutionOrAccuracy: 'Facility point coordinates (~20-50m)',
        licenseAndRestrictions: 'Internal operational planning reference',
        limitations:
          'Reference bed capacities are static baseline estimates; does NOT reflect real-time ICU bed availability or ambulance staging.',
        featureCount: scopedHospitals.length
      },
      {
        id: 'hazard_salt_creek_ref',
        group: 'hazard',
        name: 'Salt Creek Tidal Backwater Envelope (Projected Reference)',
        status: isKakinadaMunicipal ? 'available' : 'outside_jurisdiction_coverage',
        classification: 'derived_static',
        temporalMode: 'derived',
        sourceOrganization: 'HERO Engineering Reference (gis-3d-explorer disasterLayers.js)',
        datasetName: 'Salt Creek Projected Envelope',
        crs: 'EPSG:4326 (WGS84)',
        lastUpdated: 'Static modeling envelope',
        updateFrequency: 'Static (not updated dynamically)',
        resolutionOrAccuracy: 'Coarse polygon envelope (~100-250m)',
        licenseAndRestrictions: 'Internal planning visual only — not an official regulatory boundary',
        limitations:
          'Derived reference polygon ONLY. NOT an official AP WRD statutory flood zone, APSDMA alert, or live inundation observation. Do not use to declare safety or dispatch automatically.',
        featureCount: scopedHazardFeatures.length
      },
      {
        id: 'hazard_apsdma_flood_official',
        group: 'hazard',
        name: 'Official Statutory Flood Inundation & Historical Extents',
        status: 'dataset_unavailable',
        classification: 'authoritative',
        temporalMode: 'historical',
        sourceOrganization: 'APSDMA / AP Water Resources Department / NRSC Bhuvan (Required)',
        datasetName: 'Not bundled in local deployment',
        crs: 'EPSG:4326 (Expected)',
        lastUpdated: 'Unavailable',
        updateFrequency: 'Event-driven / Post-flood',
        resolutionOrAccuracy: 'Unavailable',
        licenseAndRestrictions: 'Requires official government MoU / APSDMA feed provisioning',
        limitations: 'Official statutory flood polygons are NOT present locally and are intentionally not fabricated.',
        featureCount: 0
      },
      {
        id: 'hazard_imd_cyclone_surge',
        group: 'hazard',
        name: 'Cyclone Track Cone & Storm-Surge Exposure Zones',
        status: 'dataset_unavailable',
        classification: 'authoritative',
        temporalMode: 'live_optional',
        sourceOrganization: 'IMD RSMC New Delhi / INCOIS (Required)',
        datasetName: 'Not bundled in local deployment',
        crs: 'EPSG:4326 (Expected)',
        lastUpdated: 'Unavailable',
        updateFrequency: '3-hourly during active cyclones',
        resolutionOrAccuracy: 'Unavailable',
        licenseAndRestrictions: 'Requires authorized IMD/INCOIS advisory integration',
        limitations: 'No live cyclone cone or storm-surge shapefile is bundled; missing data is NOT treated as zero coastal risk.',
        featureCount: 0
      },
      {
        id: 'hazard_fire_risk_zones',
        group: 'hazard',
        name: 'Industrial / Forest Fire-Risk Zoning',
        status: 'dataset_unavailable',
        classification: 'authoritative',
        temporalMode: 'static',
        sourceOrganization: 'AP State Disaster Response & Fire Services / FSI (Required)',
        datasetName: 'Not bundled in local deployment',
        crs: 'EPSG:4326 (Expected)',
        lastUpdated: 'Unavailable',
        updateFrequency: 'Seasonal',
        resolutionOrAccuracy: 'Unavailable',
        licenseAndRestrictions: 'Pending official fire-zone shapefile',
        limitations: 'Dataset unavailable locally.',
        featureCount: 0
      },
      {
        id: 'ref_census_population',
        group: 'analysis',
        name: 'Ward/Village Census Population Density',
        status: 'dataset_unavailable',
        classification: 'authoritative',
        temporalMode: 'static',
        sourceOrganization: 'Office of the Registrar General & Census Commissioner / APSAC (Required)',
        datasetName: 'Not bundled in local deployment',
        crs: 'EPSG:4326 (Expected)',
        lastUpdated: 'Unavailable',
        updateFrequency: 'Decennial / Administrative update',
        resolutionOrAccuracy: 'Unavailable',
        licenseAndRestrictions: 'Requires official ward polygon demographic join',
        limitations: 'Population statistics are NOT bundled and never estimated or fabricated.',
        featureCount: 0
      },
      {
        id: 'weather_radar_optional',
        group: 'weather_optional',
        name: 'Precipitation Radar & Point Rain/Terrain Feed (Optional Remote)',
        status: 'available',
        classification: 'optional_live_remote',
        temporalMode: 'live_optional',
        sourceOrganization: 'RainViewer Public API / Open-Meteo / AWS Open Data Terrarium',
        datasetName: 'Client optional weather + DEM tiles',
        crs: 'EPSG:3857 / WGS84',
        lastUpdated: 'Fetched on demand in browser when online',
        updateFrequency: '10-minute radar / hourly weather',
        resolutionOrAccuracy: 'Terrarium DEM ~75m (z=11); Open-Meteo point model ~11km',
        licenseAndRestrictions: 'Public non-commercial / attribution per upstream providers; optional remote enhancement only',
        limitations:
          'Requires internet connectivity; offline mode gracefully degrades to fallback indicator without blocking core incident map.',
        featureCount: 0
      }
    ];

    const avgStationDist =
      stationDistances.length > 0
        ? Math.round(stationDistances.reduce((a, b) => a + b, 0) / stationDistances.length)
        : null;
    const avgMedDist =
      medicalDistances.length > 0
        ? Math.round(medicalDistances.reduce((a, b) => a + b, 0) / medicalDistances.length)
        : null;

    return {
      city: {
        id: city.id,
        name: city.name,
        districtId: city.districtId,
        jurisdictionType: city.jurisdictionType,
        centerLat: cityCenterLat,
        centerLng: cityCenterLng
      },
      generatedAt: now,
      canViewOfficerTelemetry: hasPermission(actor.role, 'officers:view_telemetry'),
      layerCatalog,
      geojsonOverlays: {
        waterBodies: {
          type: 'FeatureCollection',
          features: scopedWaterFeatures
        },
        hospitals: {
          type: 'FeatureCollection',
          features: scopedHospitals.map(h => ({
            type: 'Feature',
            id: h.id,
            properties: h,
            geometry: { type: 'Point', coordinates: [h.lng, h.lat] }
          }))
        },
        transitHubs: {
          type: 'FeatureCollection',
          features: scopedTransitNodes
        },
        roads: {
          type: 'FeatureCollection',
          features: scopedRoadsFeatures
        },
        hazardReferenceEnvelopes: {
          type: 'FeatureCollection',
          features: scopedHazardFeatures.map(hz => ({
            type: 'Feature',
            id: hz.id,
            properties: {
              id: hz.id,
              name: hz.name,
              category: hz.category,
              note: hz.note,
              classification: 'derived_static_reference'
            },
            geometry: hz.geometry
          }))
        }
      },
      analysis: {
        distanceDisclaimer:
          'All distances reported in this module are straight-line Haversine geodesic calculations (not road-network routes or guaranteed response times).',
        focusPoint: { lat: focusLat, lng: focusLng, radiusMeters: searchRadius },
        nearbyFacilities: {
          stations: nearbyStations,
          medicalAndFacilities: nearbyHospitalsAndFacilities
        },
        hazardExposure: {
          disclaimer:
            'Derived strictly from static HERO reference polygons; missing hazard data does NOT imply zero risk. Uncertain GPS radii spanning zone edges are flagged rather than treated as definitive exposure.',
          referenceEnvelopesChecked: scopedHazardFeatures.length,
          incidentMatches: incidentExposure,
          exposedAssets,
          unmappedIncidentsExcludedCount: unmappedIncidentsCount
        },
        incidentConcentration: {
          timeRange,
          minimumSampleThreshold: minSampleThreshold,
          mappedIncidentCount: mappedIncidents.length,
          unmappedIncidentsCount,
          sufficientData: mappedIncidents.length >= minSampleThreshold,
          limitationNote:
            mappedIncidents.length < minSampleThreshold
              ? `Concentration density suppressed: only ${mappedIncidents.length} mapped incidents exist in selected window (minimum ${minSampleThreshold} required to avoid misleading heatmaps).`
              : 'Historical / selected-window concentration grid ONLY — does NOT predict future emergency locations or compute area risk scores.',
          bins: concentrationBins
        },
        coverageAnalysis: {
          gapThresholdMeters,
          mappedStationsCount: mappedStations.length,
          unmappedStationsCount: directory.stations.length - mappedStations.length,
          mappedMedicalFacilitiesCount: medicalPoints.length,
          averageNearestStationMeters: avgStationDist,
          averageNearestMedicalMeters: avgMedDist,
          incidentsBeyondThresholdCount: limitedCoverageAreas.length,
          limitedCoverageAreas: limitedCoverageAreas.slice(0, 25),
          assumptionsAndLimitations:
            'Evaluates straight-line Euclidean/Haversine spacing between mapped incidents and known stations/hospitals. Excludes road connectivity, traffic, terrain, shift availability, and unmapped legacy stations.'
        },
        areaSelection
      }
    };
  }
}
