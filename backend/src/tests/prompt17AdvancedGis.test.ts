import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p17-test-'));
const tempDbPath = path.join(tempDir, 'hero-p17.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p17-test-gateway-key';
process.env.JWT_SECRET = 'p17-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import { IncidentService } from '../services/incident/IncidentService';
import { EventService } from '../services/incident/EventService';
import {
  classifyHazardExposure,
  haversineDistanceMeters,
  validateGeoJsonFeatureCollection
} from '../services/city/geoSpatialMath';

initDatabase();

let server: http.Server;
let baseUrl: string;

function signForUser(userId: string): string {
  const u = db
    .prepare(
      'SELECT id, badge_number as badgeNumber, role, name, team_id as teamId, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?'
    )
    .get(userId) as any;
  assert.ok(u, `Missing user ${userId}`);
  return jwt.sign(u, process.env.JWT_SECRET!, { expiresIn: '1h' });
}

async function apiJson(route: string, options: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${route}`, options);
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, ok: res.ok, body };
}

before(async () => {
  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();
  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, account_active, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, 'Available', 95, NULL, ?, ?, ?, 1, ?)
  `);

  insertUser.run('u_p17_kkd_cmd', 'p17_kkd_cmd', pinHash, 'KKD Cmd', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p17_aditya_cmd', 'p17_aditya_cmd', pinHash, 'Aditya Cmd', 'city_commander', 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p17_off', 'p17_off', pinHash, 'Officer Field', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

  // 1. Inside Salt Creek Tidal Reference Envelope with tight GPS precision
  IncidentService.createOperationalIncident({
    id: 'inc_p17_salt_inside',
    title: 'Creek Low-Lying SOS',
    description: 'Inside Salt Creek envelope with exact GPS',
    category: 'SOS Alert',
    urgency: 'critical',
    confidence: 'verified',
    lifecycleState: 'confirmed',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    lat: 16.9550,
    lng: 82.2500,
    locationAccuracy: 10,
    reporterId: 'u_p17_kkd_cmd',
    actorId: 'u_p17_kkd_cmd'
  });

  // 2. Near edge with large GPS uncertainty -> must trigger uncertain_boundary_overlap
  IncidentService.createOperationalIncident({
    id: 'inc_p17_salt_uncertain',
    title: 'Harbour Margin Coarse SOS',
    description: 'Coarse cell fix near hazard edge',
    category: 'SOS Alert',
    urgency: 'high',
    confidence: 'medium',
    lifecycleState: 'pending_verification',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    lat: 16.9680,
    lng: 82.2560,
    locationAccuracy: 950,
    reporterId: 'u_p17_kkd_cmd',
    actorId: 'u_p17_kkd_cmd'
  });

  // 3. Unmapped (0,0) incident -> must remain excluded from spatial markers & exposure overlap
  IncidentService.createOperationalIncident({
    id: 'inc_p17_unmapped',
    title: 'Unmapped Call Report',
    description: 'Missing GPS',
    category: 'Voice Call',
    urgency: 'medium',
    confidence: 'low',
    lifecycleState: 'pending_verification',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    lat: 0,
    lng: 0,
    reporterId: 'u_p17_kkd_cmd',
    actorId: 'u_p17_kkd_cmd'
  });

  // 4. Aditya Campus incident (isolated from Kakinada GIS & only 1 mapped sample -> concentration suppressed)
  IncidentService.createOperationalIncident({
    id: 'inc_p17_aditya_only',
    title: 'Campus Quadrangle Incident',
    description: 'Single campus report',
    category: 'Campus SOS',
    urgency: 'high',
    confidence: 'verified',
    lifecycleState: 'confirmed',
    districtId: 'd_kkd',
    cityId: 'city_kkd_aditya_university',
    policeStationId: 'ps_kkd_aditya_hackathon',
    lat: 17.0894,
    lng: 82.0672,
    locationAccuracy: 12,
    reporterId: 'u_p17_aditya_cmd',
    actorId: 'u_p17_aditya_cmd'
  });

  EventService.ingestEvent({
    id: 'ev_p17_radius_check',
    incidentId: 'inc_p17_salt_inside',
    eventType: 'sos.ping',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    sourceType: 'safewalk_app',
    lat: 16.9551,
    lng: 82.2501,
    locationAccuracy: 12
  });

  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);

  server = http.createServer(app);
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    try {
      (server as any)?.closeAllConnections?.();
    } catch {}
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  try {
    db.close();
  } catch {}
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('validateGeoJsonFeatureCollection preserves CRS and filters out invalid geometries/zero coordinates', () => {
  const sample = {
    type: 'FeatureCollection',
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
    features: [
      { type: 'Feature', id: 'ok1', properties: { name: 'Valid Point' }, geometry: { type: 'Point', coordinates: [82.24, 16.96] } },
      { type: 'Feature', id: 'bad0', properties: { name: 'Zero Coord' }, geometry: { type: 'Point', coordinates: [0, 0] } },
      { type: 'Feature', id: 'badNull', properties: { name: 'Null Geom' }, geometry: null }
    ]
  };
  const res = validateGeoJsonFeatureCollection(sample);
  assert.equal(res.valid, true);
  assert.equal(res.crs, 'urn:ogc:def:crs:OGC:1.3:CRS84');
  assert.equal(res.validFeatures.length, 1);
  assert.equal(res.rejectedFeatureCount, 2);
});

test('classifyHazardExposure distinguishes confirmed interior vs uncertain boundary overlap vs missing coords', () => {
  const poly = {
    type: 'Polygon',
    coordinates: [
      [
        [82.23, 16.94],
        [82.26, 16.94],
        [82.26, 16.97],
        [82.23, 16.97],
        [82.23, 16.94]
      ]
    ]
  };
  assert.equal(classifyHazardExposure(16.955, 82.245, 10, poly).status, 'inside_confirmed');
  assert.equal(classifyHazardExposure(16.969, 82.245, 500, poly).status, 'uncertain_boundary_overlap');
  assert.equal(classifyHazardExposure(0, 0, null, poly).status, 'unknown_no_coordinates');
  assert.ok(haversineDistanceMeters(16.96, 82.24, 16.97, 82.24) > 1000);
});

test('City GIS endpoint enforces RBAC, bounds validation, transparent layer provenance, and unavailable official feeds', async () => {
  const offToken = signForUser('u_p17_off');
  const forbidden = await apiJson('/api/city/gis/intelligence', {
    headers: { Authorization: `Bearer ${offToken}` }
  });
  assert.equal(forbidden.status, 403);

  const kkdToken = signForUser('u_p17_kkd_cmd');
  const badRadius = await apiJson('/api/city/gis/intelligence?radiusMeters=999999', {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(badRadius.status, 400);

  const res = await apiJson('/api/city/gis/intelligence?focusLat=16.955&focusLng=82.250&selectLat=16.955&selectLng=82.250&selectRadiusMeters=1000', {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(res.status, 200);

  // Layer catalog governance & unprovisioned official feeds never fabricated
  const officialFlood = res.body.layerCatalog.find((l: any) => l.id === 'hazard_apsdma_flood_official');
  const imdCyclone = res.body.layerCatalog.find((l: any) => l.id === 'hazard_imd_cyclone_surge');
  assert.equal(officialFlood.status, 'dataset_unavailable');
  assert.equal(imdCyclone.status, 'dataset_unavailable');

  // Hazard uncertainty preservation on Kakinada incidents
  const matches = res.body.analysis.hazardExposure.incidentMatches;
  const inside = matches.find((m: any) => m.incidentId === 'inc_p17_salt_inside');
  const uncertain = matches.find((m: any) => m.incidentId === 'inc_p17_salt_uncertain');
  assert.equal(inside?.exposureStatus, 'inside_confirmed');
  assert.equal(uncertain?.exposureStatus, 'uncertain_boundary_overlap');
  assert.ok(res.body.analysis.hazardExposure.unmappedIncidentsExcludedCount >= 1);

  // Nearby straight-line facilities sorted ascending
  const med = res.body.analysis.nearbyFacilities.medicalAndFacilities;
  assert.ok(med.length >= 1);
  for (let i = 1; i < med.length; i++) {
    assert.ok(med[i].straightLineMeters >= med[i - 1].straightLineMeters);
  }
  assert.ok(String(res.body.analysis.distanceDisclaimer).includes('straight-line'));

  // Area selection is read-only and returns scoped matches
  assert.ok(res.body.analysis.areaSelection);
  assert.equal(
    res.body.analysis.areaSelection.incidents.some((i: any) => i.id === 'inc_p17_salt_inside'),
    true
  );
  assert.equal(
    res.body.analysis.areaSelection.incidents.some((i: any) => i.id === 'inc_p17_aditya_only'),
    false
  );
});

test('Aditya Campus GIS enforces extent isolation and suppresses small-sample (<3) concentration grid', async () => {
  const adityaToken = signForUser('u_p17_aditya_cmd');
  const res = await apiJson('/api/city/gis/intelligence', {
    headers: { Authorization: `Bearer ${adityaToken}` }
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.city.jurisdictionType, 'campus');

  // Kakinada water & Salt Creek envelope must NOT falsely mark Aditya campus
  const waterLayer = res.body.layerCatalog.find((l: any) => l.id === 'env_water_bodies');
  const saltCreekLayer = res.body.layerCatalog.find((l: any) => l.id === 'hazard_salt_creek_ref');
  assert.equal(waterLayer.status, 'outside_jurisdiction_coverage');
  assert.equal(saltCreekLayer.status, 'outside_jurisdiction_coverage');
  assert.equal(res.body.geojsonOverlays.waterBodies.features.length, 0);

  // Only 1 mapped incident at Aditya -> concentration must NOT render misleading heatmap (< 3)
  assert.equal(res.body.analysis.incidentConcentration.sufficientData, false);
  assert.equal(res.body.analysis.incidentConcentration.bins.length, 0);
});
