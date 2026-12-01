import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p16-test-'));
const tempDbPath = path.join(tempDir, 'hero-p16.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p16-test-gateway-key';
process.env.JWT_SECRET = 'p16-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import { IncidentService } from '../services/incident/IncidentService';
import { EventService } from '../services/incident/EventService';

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

  insertUser.run('u_p16_kkd_cmd', 'p16_kkd_cmd', pinHash, 'KKD Cmd', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p16_aditya_cmd', 'p16_aditya_cmd', pinHash, 'Aditya Cmd', 'city_commander', 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p16_ps1_cmd', 'p16_ps1_cmd', pinHash, 'One Town SHO', 'station_commander', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p16_off_live', 'p16_off_live', pinHash, 'Officer Live', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p16_off_stale', 'p16_off_stale', pinHash, 'Officer Stale', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

  // Seed live vs stale officer GPS telemetry
  const insertGps = db.prepare(`
    INSERT INTO gps_logs (id, officer_id, latitude, longitude, heading, speed, battery, accuracy, network_quality, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertGps.run('gps_p16_live', 'u_p16_off_live', 16.9605, 82.2385, 90, 12, 88, 8, 'good', now - 15_000);
  insertGps.run('gps_p16_stale', 'u_p16_off_stale', 16.9510, 82.2290, 45, 0, 74, 25, 'poor', now - 10 * 60_000);

  // 1. Mapped Kakinada active incident (approximate accuracy)
  IncidentService.createOperationalIncident({
    id: 'inc_p16_kkd_mapped',
    title: 'Port Junction SOS',
    description: 'Mapped incident with approx accuracy',
    category: 'SOS Alert',
    urgency: 'critical',
    confidence: 'verified',
    lifecycleState: 'confirmed',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    policeStationId: 'ps_kkd_one_town',
    lat: 16.9620,
    lng: 82.2360,
    locationAccuracy: 220,
    reporterId: 'u_p16_kkd_cmd',
    actorId: 'u_p16_kkd_cmd'
  });

  // 2. Unmapped Kakinada incident (zero coordinates must NOT be plotted or fabricated)
  IncidentService.createOperationalIncident({
    id: 'inc_p16_kkd_unmapped',
    title: 'Voice Call Without GPS',
    description: 'Citizen could not share GPS',
    category: 'Voice Call',
    urgency: 'high',
    confidence: 'medium',
    lifecycleState: 'pending_verification',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    lat: 0,
    lng: 0,
    reporterId: 'u_p16_kkd_cmd',
    actorId: 'u_p16_kkd_cmd'
  });

  // 3. Resolved historical Kakinada incident
  IncidentService.createOperationalIncident({
    id: 'inc_p16_kkd_resolved',
    title: 'Resolved Market Dispute',
    description: 'Closed previously',
    category: 'Disturbance',
    urgency: 'low',
    confidence: 'verified',
    lifecycleState: 'resolved',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    lat: 16.9450,
    lng: 82.2100,
    reporterId: 'u_p16_kkd_cmd',
    actorId: 'u_p16_kkd_cmd'
  });

  // 4. Aditya Campus incident (isolated from Kakinada)
  IncidentService.createOperationalIncident({
    id: 'inc_p16_aditya_1',
    title: 'Aditya Campus Gate Alert',
    description: 'Campus demo incident',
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
    reporterId: 'u_p16_aditya_cmd',
    actorId: 'u_p16_aditya_cmd'
  });

  // Unlinked raw SOS event vs linked event
  EventService.ingestEvent({
    id: 'ev_p16_unlinked',
    eventType: 'sos.sms',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    sourceType: 'sms_gateway',
    lat: 16.9680,
    lng: 82.2410,
    locationAccuracy: 45,
    autoCreateIncident: false,
    payload: { sosText: 'Need help near harbor' }
  });
  EventService.ingestEvent({
    id: 'ev_p16_linked',
    incidentId: 'inc_p16_kkd_mapped',
    eventType: 'sos.ping',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    sourceType: 'safewalk_app',
    lat: 16.9621,
    lng: 82.2361,
    locationAccuracy: 15,
    payload: { batteryLevel: 65 }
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

test('City Map enforces strict jurisdiction isolation and rejects unauthorized roles', async () => {
  const officerToken = signForUser('u_p16_off_live');
  const forbidden = await apiJson('/api/city/map', {
    headers: { Authorization: `Bearer ${officerToken}` }
  });
  assert.equal(forbidden.status, 403);

  const kkdToken = signForUser('u_p16_kkd_cmd');
  const kkdRes = await apiJson('/api/city/map', {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(kkdRes.status, 200);
  assert.equal(kkdRes.body.city.id, 'city_kkd_kakinada');
  assert.equal(kkdRes.body.incidents.some((i: any) => i.id === 'inc_p16_aditya_1'), false);
  assert.equal(kkdRes.body.stations.some((s: any) => s.id === 'ps_kkd_aditya_hackathon'), false);
});

test('City Map preserves unmapped incidents without fabricating coordinates and flags approximate precision', async () => {
  const kkdToken = signForUser('u_p16_kkd_cmd');
  const res = await apiJson('/api/city/map?timeRange=historical', {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(res.status, 200);

  const mapped = res.body.incidents.find((i: any) => i.id === 'inc_p16_kkd_mapped');
  const unmapped = res.body.incidents.find((i: any) => i.id === 'inc_p16_kkd_unmapped');
  assert.ok(mapped);
  assert.equal(mapped.hasValidCoordinates, true);
  assert.equal(mapped.locationStatus, 'approximate');

  assert.ok(unmapped);
  assert.equal(unmapped.hasValidCoordinates, false);
  assert.equal(unmapped.locationStatus, 'missing_or_unavailable');
  assert.ok(res.body.meta.unmappedIncidentsCount >= 1);
});

test('City Map separates Event vs Incident models, tracks officer telemetry freshness, and filters timeRange & bbox', async () => {
  const kkdToken = signForUser('u_p16_kkd_cmd');

  // Live view excludes resolved incidents by default
  const liveRes = await apiJson('/api/city/map?timeRange=live', {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(liveRes.status, 200);
  assert.equal(liveRes.body.incidents.some((i: any) => i.id === 'inc_p16_kkd_resolved'), false);
  assert.equal(liveRes.body.events.some((e: any) => e.id === 'ev_p16_unlinked'), true);
  assert.equal(liveRes.body.events.some((e: any) => e.id === 'ev_p16_linked'), true);

  // includeLinkedEvents=false keeps only unlinked events
  const unlinkedOnly = await apiJson('/api/city/map?includeLinkedEvents=false', {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(unlinkedOnly.status, 200);
  assert.equal(unlinkedOnly.body.events.some((e: any) => e.id === 'ev_p16_linked'), false);
  assert.equal(unlinkedOnly.body.events.some((e: any) => e.id === 'ev_p16_unlinked'), true);

  // Telemetry freshness
  const liveOff = liveRes.body.officers.find((o: any) => o.id === 'u_p16_off_live');
  const staleOff = liveRes.body.officers.find((o: any) => o.id === 'u_p16_off_stale');
  assert.equal(liveOff.telemetryFreshness, 'live');
  assert.equal(liveOff.hasValidCoordinates, true);
  assert.equal(staleOff.telemetryFreshness, 'stale');

  // Viewport bbox filters out distant coordinates and invalid bbox returns 400
  const bboxRes = await apiJson('/api/city/map?timeRange=historical&bbox=16.955,82.230,16.970,82.245', {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(bboxRes.status, 200);
  assert.equal(bboxRes.body.incidents.some((i: any) => i.id === 'inc_p16_kkd_mapped'), true);
  assert.equal(bboxRes.body.incidents.some((i: any) => i.id === 'inc_p16_kkd_resolved'), false);

  const badBbox = await apiJson('/api/city/map?bbox=not-a-bbox', {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(badBbox.status, 400);
});

test('Aditya Campus jurisdiction cleanly reports campus type and hackathon station workspace', async () => {
  const adityaToken = signForUser('u_p16_aditya_cmd');
  const res = await apiJson('/api/city/map', {
    headers: { Authorization: `Bearer ${adityaToken}` }
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.city.id, 'city_kkd_aditya_university');
  assert.equal(res.body.city.jurisdictionType, 'campus');
  assert.ok(String(res.body.city.boundaryNotice).includes('Campus'));

  const hackStation = res.body.stations.find((s: any) => s.id === 'ps_kkd_aditya_hackathon');
  assert.ok(hackStation);
  assert.equal(hackStation.isCampusDemoWorkspace, true);
  assert.equal(hackStation.isOfficialApsac, false);
});
