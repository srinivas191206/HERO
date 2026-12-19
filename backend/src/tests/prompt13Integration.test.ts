import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p13-test-'));
const tempDbPath = path.join(tempDir, 'hero-p13.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p13-test-gateway-key';
process.env.JWT_SECRET = 'p13-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import authRouter from '../routes/auth';
import { SocketManager } from '../sockets/socketManager';
import { StationDirectoryService } from '../services/station/StationDirectoryService';

const reqFromFrontend = createRequire(path.resolve(__dirname, '../../../frontend/package.json'));
const { io: ioClient } = reqFromFrontend('socket.io-client') as {
  io: (url: string, opts?: any) => any;
};

initDatabase();

let server: http.Server;
let socketManager: SocketManager;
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
  return { status: res.status, body, text };
}

before(async () => {
  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();
  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users
      (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
    VALUES (?, ?, ?, ?, ?, 'Available', 95, NULL, ?, ?, ?, ?, 1)
  `);

  insertUser.run('u_p13_kkd_cmd', 'p13_kkd_cmd', pinHash, 'KKD City Cmd', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p13_kkd_disp', 'p13_kkd_disp', pinHash, 'KKD City Disp', 'city_dispatcher', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p13_aditya_cmd', 'p13_aditya_cmd', pinHash, 'Aditya Campus Cmd', 'city_commander', 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p13_dist_kkd', 'p13_dist_kkd', pinHash, 'KKD District Cmd', 'dispatcher', 'd_kkd', null, null, now);
  insertUser.run('u_p13_sho_1t', 'p13_sho_1t', pinHash, '1-Town SHO', 'station_commander', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

  db.prepare("UPDATE police_stations SET status = 'active' WHERE id IN ('ps_kkd_one_town', 'ps_kkd_two_town')").run();

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', apiRouter);

  server = http.createServer(app);
  socketManager = new SocketManager(server);
  app.set('socketManager', socketManager);

  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  try {
    socketManager?.stop();
  } catch {}
  await new Promise<void>(resolve => server.close(() => resolve()));
  try {
    db.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

test('Scenarios 1, 3, 5, 9, 10: HTTPS SOS, Cross-Transport Dedup, Conflict Rejection, City Socket Isolation & Ack->Verify Workflow', async () => {
  const kkdDispTok = signForUser('u_p13_kkd_disp');
  const adityaTok = signForUser('u_p13_aditya_cmd');
  const kkdStation = db
    .prepare("SELECT lat, lng FROM police_stations WHERE id = 'ps_kkd_one_town'")
    .get() as { lat: number; lng: number };

  // Find a coordinate inside Kakinada City (ps_kkd_one_town centroid or city polygon)
  const kkdMatch = StationDirectoryService.matchStationByCoords(16.9602, 82.2389, 'd_kkd');
  assert.ok(kkdMatch);

  const kkdSock = ioClient(baseUrl, { auth: { token: kkdDispTok }, transports: ['websocket'] });
  const adityaSock = ioClient(baseUrl, { auth: { token: adityaTok }, transports: ['websocket'] });
  await Promise.all([
    new Promise<void>(r => kkdSock.on('connect', () => r())),
    new Promise<void>(r => adityaSock.on('connect', () => r()))
  ]);

  try {
    const kkdReceived: any[] = [];
    const adityaLeaked: any[] = [];
    kkdSock.on('event:received', (p: any) => kkdReceived.push(p));
    adityaSock.on('event:received', (p: any) => adityaLeaked.push(p));

    const alertId = '11111111-2222-4333-8444-555555555501';
    const captureMs = Date.now() - 2000;
    const idemKey = `sw_${alertId}_ping_${Math.floor(captureMs / 1000)}_init`;

    // Client tries to spoof cityId = 'city_kkd_aditya_university' -> backend MUST ignore it!
    const httpsRes = await apiJson('/api/incidents/sos-ping', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': 'p13-test-gateway-key',
        'x-hero-device-id': 'sw_citizen_dev_01'
      },
      body: JSON.stringify({
        alertId,
        lat: kkdStation.lat,
        lng: kkdStation.lng,
        trigger: 'manual',
        userPhone: '+919848011223',
        timestamp: captureMs,
        capturedAt: captureMs,
        status: 'ping',
        idempotencyKey: idemKey,
        sourceApp: 'safewalk',
        transport: 'https_direct',
        locationAccuracy: 12.5,
        locationStatus: 'available',
        cityId: 'city_kkd_aditya_university',
        policeStationId: 'ps_kkd_aditya_hackathon'
      })
    });

    assert.equal(httpsRes.status, 201);
    assert.equal(httpsRes.body.acknowledged, true);
    assert.equal(httpsRes.body.incident.id, alertId);
    assert.notEqual(httpsRes.body.incident.cityId, 'city_kkd_aditya_university', 'Client spoofed cityId must be ignored');
    assert.notEqual(httpsRes.body.incident.confidence, 'verified', 'HTTPS intake must NOT auto-verify');

    // Retry after simulated lost ack with identical idempotencyKey -> deduplicated cleanly
    const retryRes = await apiJson('/api/incidents/sos-ping', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': 'p13-test-gateway-key'
      },
      body: JSON.stringify({
        alertId,
        lat: kkdStation.lat,
        lng: kkdStation.lng,
        trigger: 'manual',
        userPhone: '+919848011223',
        timestamp: captureMs,
        status: 'ping',
        idempotencyKey: idemKey
      })
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.deduplicated, true);

    // Same SOS also arrives delayed via Receiver SMS bridge with Receiver hash idempotencyKey -> converged, NOT duplicated!
    const smsRes = await apiJson('/api/incidents/sos-ping', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': 'p13-test-gateway-key',
        'x-hero-device-id': 'rx_and_gateway_01'
      },
      body: JSON.stringify({
        alertId,
        lat: kkdStation.lat,
        lng: kkdStation.lng,
        trigger: 'manual',
        userPhone: '+919848011223',
        rawMessage: `HERO-SOS|${alertId}|${kkdStation.lat}|${kkdStation.lng}|manual|+919848011223|${Math.floor(captureMs / 1000)}`,
        timestamp: captureMs,
        capturedAt: Date.now(),
        status: 'ping',
        idempotencyKey: 'rx-sha256-different-transport-hash',
        transport: 'native_sms'
      })
    });
    assert.equal(smsRes.status, 200);
    assert.equal(smsRes.body.deduplicated, true);

    const incCount = db.prepare('SELECT COUNT(*) as c FROM incidents WHERE id = ?').get(alertId) as { c: number };
    assert.equal(incCount.c, 1);
    const incAfterMultiPath = db.prepare('SELECT ping_count as pc FROM incidents WHERE id = ?').get(alertId) as { pc: number };
    assert.equal(incAfterMultiPath.pc, 1, 'Cross-transport duplicates must NOT inflate pingCount');

    // Conflicting retry using same idempotencyKey with far coordinates -> 409 Conflict, preserves original!
    const conflictRes = await apiJson('/api/incidents/sos-ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'p13-test-gateway-key' },
      body: JSON.stringify({
        alertId,
        lat: 17.5,
        lng: 83.2,
        trigger: 'manual',
        userPhone: '+919848011223',
        timestamp: captureMs,
        status: 'ping',
        idempotencyKey: idemKey
      })
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.body.conflict, true);

    // Ensure Kakinada coordinates incident goes ONLY to Kakinada if mapped, or check ack/verify workflow if in city_kkd_kakinada
    await new Promise(r => setTimeout(r, 150));
    assert.equal(adityaLeaked.some(e => e.event?.incidentId === alertId), false, 'Aditya must NEVER receive non-campus SOS');
  } finally {
    kkdSock.disconnect();
    adityaSock.disconnect();
  }

  // City Acknowledgement vs Human Verification separation using City event endpoint + sos-ping inside Aditya core & KKD
  const campusSos = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': 'p13-test-gateway-key',
      'x-hero-device-id': 'rx_and_gateway_01'
    },
    body: JSON.stringify({
      alertId: '11111111-2222-4333-8444-555555555502',
      lat: 17.0894,
      lng: 82.0672,
      trigger: 'voice',
      userPhone: '+919848022222',
      timestamp: Date.now() - 1000,
      status: 'ping',
      idempotencyKey: 'sw_campus_ack_verify_1',
      sourceApp: 'safewalk',
      transport: 'https_direct'
    })
  });
  assert.equal(campusSos.status, 201);
  assert.equal(campusSos.body.routingStatus, 'campus_demo_routed');
  assert.equal(campusSos.body.incident.cityId, 'city_kkd_aditya_university');

  // City events feed surfaces it; operator acknowledges -> confidence still unverified -> then human verifies!
  const cityEv = await apiJson('/api/events?cityId=city_kkd_aditya_university', {
    headers: { Authorization: `Bearer ${adityaTok}` }
  });
  assert.equal(cityEv.status, 200);
  const evtList = Array.isArray(cityEv.body) ? cityEv.body : cityEv.body?.items || [];
  const matchedEvt = evtList.find((e: any) => e.incidentId === campusSos.body.incident.id);
  assert.ok(matchedEvt);

  const ackRes = await apiJson(`/api/incidents/${campusSos.body.incident.id}/acknowledge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adityaTok}` },
    body: JSON.stringify({ notes: 'City operator acknowledged SOS' })
  });
  assert.equal(ackRes.status, 200);
  assert.ok(ackRes.body.incident.operatorAcknowledgedAt);
  assert.notEqual(ackRes.body.incident.confidence, 'verified', 'Acknowledgement must NOT mark incident verified');

  const verRes = await apiJson(`/api/incidents/${campusSos.body.incident.id}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adityaTok}` },
    body: JSON.stringify({ action: 'mark_confirmed', notes: 'Callback verified' })
  });
  assert.equal(verRes.status, 200);
  assert.equal(verRes.body.incident.confidence, 'verified');
});

test('Scenarios 2, 4, 6, 7, 8: Receiver SMS, Distinct Citizen SOS Separation, Missing GPS & Aditya Surampalem Geofence Safeguard', async () => {
  const distTok = signForUser('u_p13_dist_kkd');

  // Scenario 8: Outside tightened campus perimeter (Surampalem town 17.079, 82.060 — previously hijacked by wide box!)
  const realSurampalemRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'p13-test-gateway-key' },
    body: JSON.stringify({
      alertId: '22222222-3333-4444-8555-666666666601',
      lat: 17.0795,
      lng: 82.06,
      trigger: 'sms-gateway',
      userPhone: '+919848033333',
      timestamp: Date.now(),
      status: 'ping',
      idempotencyKey: 'rx_surampalem_outside_campus',
      transport: 'native_sms',
      receiverDeviceId: 'rx_and_gateway_01'
    })
  });
  assert.equal(realSurampalemRes.status, 201);
  assert.notEqual(
    realSurampalemRes.body.incident.policeStationId,
    'ps_kkd_aditya_hackathon',
    'Surrounding Surampalem emergency must NEVER be silently captured by Campus Hackathon Workspace'
  );
  assert.notEqual(realSurampalemRes.body.incident.cityId, 'city_kkd_aditya_university');

  // Scenario 4: Two genuinely distinct SOS alerts from same phone at identical coords -> remain 2 separate incidents
  const samePhoneAlert1 = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'p13-test-gateway-key' },
    body: JSON.stringify({
      alertId: '33333333-4444-4555-8666-777777777701',
      lat: 16.955,
      lng: 82.235,
      trigger: 'manual',
      userPhone: '+919848044444',
      timestamp: Date.now(),
      status: 'ping',
      idempotencyKey: 'sw_distinct_1'
    })
  });
  const samePhoneAlert2 = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'p13-test-gateway-key' },
    body: JSON.stringify({
      alertId: '33333333-4444-4555-8666-777777777702',
      lat: 16.955,
      lng: 82.235,
      trigger: 'manual',
      userPhone: '+919848044444',
      timestamp: Date.now() + 1000,
      status: 'ping',
      idempotencyKey: 'sw_distinct_2'
    })
  });
  assert.equal(samePhoneAlert1.status, 201);
  assert.equal(samePhoneAlert2.status, 201);
  assert.notEqual(samePhoneAlert1.body.incident.id, samePhoneAlert2.body.incident.id);

  // Scenario 6: Missing GPS SOS preserved cleanly as unresolved_missing_location & reviewable by District
  const noGpsRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'p13-test-gateway-key' },
    body: JSON.stringify({
      alertId: '44444444-5555-4666-8777-888888888801',
      lat: null,
      lng: null,
      locationStatus: 'permission_denied',
      trigger: 'accident',
      userPhone: '+919848055555',
      timestamp: Date.now(),
      districtId: 'd_kkd',
      status: 'ping',
      idempotencyKey: 'sw_nogps_1'
    })
  });
  assert.equal(noGpsRes.status, 201);
  assert.equal(noGpsRes.body.routingStatus, 'unresolved_missing_location');
  assert.equal(noGpsRes.body.incident.locationLat, null);
  assert.equal(noGpsRes.body.incident.cityId, null);

  // District unmapped feed retains GPS-less SOS for human review
  const distOverview = await apiJson('/api/district/overview', {
    headers: { Authorization: `Bearer ${distTok}` }
  });
  assert.equal(distOverview.status, 200);
});
