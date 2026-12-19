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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p12-test-'));
const tempDbPath = path.join(tempDir, 'hero-p12.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p12-test-gateway-key';
process.env.JWT_SECRET = 'p12-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import authRouter from '../routes/auth';
import { SocketManager } from '../sockets/socketManager';
import { IncidentService } from '../services/incident/IncidentService';
import { redactSensitiveText } from '../services/receiver/ReceiverTelemetryService';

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
  assert.ok(u, `Missing test user ${userId}`);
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
    VALUES (?, ?, ?, ?, ?, ?, 95, NULL, ?, ?, ?, ?, 1)
  `);

  insertUser.run('u_p12_sho_1t', 'p12_sho_1t', pinHash, 'KKD 1-Town SHO', 'station_commander', 'Available', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p12_sho_2t', 'p12_sho_2t', pinHash, 'KKD 2-Town SHO', 'station_commander', 'Available', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now);
  insertUser.run('u_p12_sho_aditya', 'p12_sho_aditya', pinHash, 'Aditya SHO', 'station_commander', 'Available', 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now);
  insertUser.run('u_p12_off_1t_a', 'p12_off_1t_a', pinHash, '1-Town Officer A', 'officer', 'Available', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p12_off_1t_b', 'p12_off_1t_b', pinHash, '1-Town Officer B', 'officer', 'Offline', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', null);
  insertUser.run('u_p12_off_2t', 'p12_off_2t', pinHash, '2-Town Officer', 'officer', 'Available', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now);
  insertUser.run('u_p12_city_cmd', 'p12_city_cmd', pinHash, 'KKD City Commander', 'city_commander', 'Available', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p12_disp', 'p12_disp', pinHash, 'KKD District Cmd', 'dispatcher', 'Available', 'd_kkd', null, null, now);
  insertUser.run('u_p12_state', 'p12_state', pinHash, 'AP State Admin', 'state_admin', 'Available', 'd_eluru', null, null, now);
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

test('Prompt 12 Part A: Station workspace A-H overview, assignment coordination, separation from incident closure, and campus label', async () => {
  const sho1Token = signForUser('u_p12_sho_1t');
  const adityaToken = signForUser('u_p12_sho_aditya');
  const cityToken = signForUser('u_p12_city_cmd');

  // Campus Hackathon Workspace explicit label check
  const adityaOverview = await apiJson('/api/station/overview', {
    headers: { Authorization: `Bearer ${adityaToken}` }
  });
  assert.equal(adityaOverview.status, 200);
  assert.equal(adityaOverview.body.station.isCampusHackathonWorkspace, true);

  // Create incident routed to 1-Town + verify + dispatch to 1-Town Station
  const createRes = await apiJson('/api/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityToken}` },
    body: JSON.stringify({
      title: 'Station 1-Town Verified Robbery Alert',
      description: 'Shopkeeper distress report',
      priority: 'P1',
      lat: 16.955,
      lng: 82.235
    })
  });
  assert.equal(createRes.status, 201);
  const createdInc = createRes.body;

  const dispRes = await apiJson(`/api/incidents/${createdInc.id}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityToken}` },
    body: JSON.stringify({
      assigneeType: 'station',
      assigneeId: 'ps_kkd_one_town',
      notes: 'City verified — respond immediately'
    })
  });
  assert.equal(dispRes.status, 201);
  const stationAssignmentId = dispRes.body.assignment.id;

  // Station commander fetches overview, incidents, assignments, personnel
  const ovRes = await apiJson('/api/station/overview', {
    headers: { Authorization: `Bearer ${sho1Token}` }
  });
  assert.equal(ovRes.status, 200);
  assert.equal(ovRes.body.station.id, 'ps_kkd_one_town');
  assert.ok(ovRes.body.summary.pendingAcknowledgement >= 1);

  const perRes = await apiJson('/api/station/personnel', {
    headers: { Authorization: `Bearer ${sho1Token}` }
  });
  assert.equal(perRes.status, 200);
  const offB = perRes.body.officers.find((o: any) => o.id === 'u_p12_off_1t_b');
  assert.equal(offB.availability, 'unknown', 'Offline officer without heartbeat must classify as unknown');

  // Acknowledge incoming station assignment & assign station officer
  const ackRes = await apiJson(`/api/assignments/${stationAssignmentId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ status: 'acknowledged', notes: 'SHO acknowledged' })
  });
  assert.equal(ackRes.status, 200);
  assert.equal(ackRes.body.assignment.status, 'acknowledged');

  const offAssignRes = await apiJson(`/api/incidents/${createdInc.id}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p12_off_1t_a', notes: 'Patrol proceed' })
  });
  assert.equal(offAssignRes.status, 201);
  const offAsnId = offAssignRes.body.assignment.id;

  // Station commander moves officer assignment to on_scene -> completed, verifying incident stays NOT auto-closed
  await apiJson(`/api/assignments/${offAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ status: 'en_route' })
  });
  await apiJson(`/api/assignments/${offAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ status: 'on_scene' })
  });
  const compRes = await apiJson(`/api/assignments/${offAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ status: 'completed', notes: 'Patrol task done' })
  });
  assert.equal(compRes.status, 200);
  assert.equal(compRes.body.assignment.status, 'completed');
  assert.notEqual(compRes.body.incident.lifecycleState, 'closed');
  assert.notEqual(compRes.body.incident.lifecycleState, 'resolved');

  // Reassignment within same station allowed; cross-station assignment forbidden
  const stationCompRes = await apiJson(`/api/assignments/${stationAssignmentId}/reassign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p12_off_2t', reason: 'Cross station attempt' })
  });
  assert.equal(stationCompRes.status, 403);

  // Operational note & settings & station-scoped audit logs
  const noteRes = await apiJson(`/api/station/incidents/${createdInc.id}/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ note: 'Perimeter secured by 1-Town patrol' })
  });
  assert.equal(noteRes.status, 201);

  const settingsRes = await apiJson('/api/station/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ controlRoomLabel: '1-Town Duty Desk Alpha', assignmentAckThresholdMin: 3 })
  });
  assert.equal(settingsRes.status, 200);
  assert.equal(settingsRes.body.settings.controlRoomLabel, '1-Town Duty Desk Alpha');

  const stAuditRes = await apiJson('/api/station/audit-logs', {
    headers: { Authorization: `Bearer ${sho1Token}` }
  });
  assert.equal(stAuditRes.status, 200);
  assert.ok(stAuditRes.body.items.length >= 1);

  // District global /api/audit-logs must remain 403 for station_commander
  const globalAuditRes = await apiJson('/api/audit-logs', {
    headers: { Authorization: `Bearer ${sho1Token}` }
  });
  assert.equal(globalAuditRes.status, 403);
});

test('Prompt 12 Part A: Cross-station isolation, role-bounded officer governance, deactivated JWT lock & Socket.IO room isolation', async () => {
  const sho1Token = signForUser('u_p12_sho_1t');
  const sho2Token = signForUser('u_p12_sho_2t');
  const off1Token = signForUser('u_p12_off_1t_a');

  // 1-Town SHO cannot query 2-Town workspace
  const crossOverview = await apiJson('/api/station/overview?policeStationId=ps_kkd_two_town', {
    headers: { Authorization: `Bearer ${sho1Token}` }
  });
  assert.equal(crossOverview.status, 403);

  // Field officer cannot access /api/station/*
  const offStationRes = await apiJson('/api/station/overview?policeStationId=ps_kkd_one_town', {
    headers: { Authorization: `Bearer ${off1Token}` }
  });
  assert.equal(offStationRes.status, 403);

  // Station SHO cannot promote/create non-officer role
  const badRoleRes = await apiJson('/api/station/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ badgeNumber: 'fake_disp', name: 'Fake Disp', pin: '1234', role: 'dispatcher' })
  });
  assert.equal(badRoleRes.status, 403);

  // Station SHO provisions an officer inside own station, then deactivates them -> JWT immediately rejected!
  const createOffRes = await apiJson('/api/station/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ badgeNumber: 'p12_new_off', name: '1-Town New Constable', pin: '1234', role: 'officer' })
  });
  assert.equal(createOffRes.status, 201);
  const newUserId = createOffRes.body.user.id;
  const newUserToken = signForUser(newUserId);

  const beforeDeact = await apiJson('/api/police-stations', {
    headers: { Authorization: `Bearer ${newUserToken}` }
  });
  assert.equal(beforeDeact.status, 200);

  const deactRes = await apiJson(`/api/station/users/${newUserId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sho1Token}` },
    body: JSON.stringify({ accountActive: false })
  });
  assert.equal(deactRes.status, 200);

  const afterDeact = await apiJson('/api/police-stations', {
    headers: { Authorization: `Bearer ${newUserToken}` }
  });
  assert.equal(afterDeact.status, 403, 'Deactivated user JWT must be immediately rejected');

  // Socket.IO Station Isolation: SHO 1-Town must NOT receive incident broadcasts targeting 2-Town
  const sho1Sock = ioClient(baseUrl, { auth: { token: sho1Token }, transports: ['websocket'] });
  const sho2Sock = ioClient(baseUrl, { auth: { token: sho2Token }, transports: ['websocket'] });

  await Promise.all([
    new Promise<void>(resolve => sho1Sock.on('connect', () => resolve())),
    new Promise<void>(resolve => sho2Sock.on('connect', () => resolve()))
  ]);

  try {
    const sho1Events: any[] = [];
    const sho2Events: any[] = [];
    sho1Sock.on('assignment:created', (p: any) => sho1Events.push(p));
    sho2Sock.on('assignment:created', (p: any) => sho2Events.push(p));

    const cityTok = signForUser('u_p12_city_cmd');
    const twoTownIncRes = await apiJson('/api/incidents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityTok}` },
      body: JSON.stringify({
        title: '2-Town Isolated SOS',
        description: 'Strictly 2-Town only',
        priority: 'P1',
        lat: 16.968,
        lng: 82.248
      })
    });
    assert.equal(twoTownIncRes.status, 201);
    const twoTownIncId = twoTownIncRes.body.id;

    // Dispatch specifically to 2-Town officer (sho1 must never receive station:ps_kkd_two_town events)
    const disp2Res = await apiJson(`/api/incidents/${twoTownIncId}/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityTok}` },
      body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p12_off_2t', notes: '2-Town unit' })
    });
    assert.equal(disp2Res.status, 201);

    await new Promise(r => setTimeout(r, 250));
    assert.equal(sho2Events.some(e => e.assignment?.incidentId === twoTownIncId), true);
    assert.equal(sho1Events.some(e => e.assignment?.incidentId === twoTownIncId), false, '1-Town SHO must NOT receive 2-Town assignment events');
  } finally {
    sho1Sock.disconnect();
    sho2Sock.disconnect();
  }
});

test('Prompt 12 Part B: Receiver technical health, heartbeat, redacted diagnostics, device isolation, and portal separation', async () => {
  const gwHeaders = {
    'x-hero-gateway-key': 'p12-test-gateway-key',
    'x-hero-device-id': 'rx_device_alpha'
  };

  // Unauthenticated / invalid key rejected
  const badHealth = await apiJson('/api/receiver/health');
  assert.equal(badHealth.status, 401);

  const goodHealth = await apiJson('/api/receiver/health', { headers: gwHeaders });
  assert.equal(goodHealth.status, 200);
  assert.equal(goodHealth.body.reachable, true);
  assert.equal(goodHealth.body.gatewayAuthorized, true);

  // Gateway key must NEVER unlock human Station/District/State portals
  const gwBlockedStation = await apiJson('/api/station/overview?policeStationId=ps_kkd_one_town', {
    headers: gwHeaders
  });
  assert.equal(gwBlockedStation.status, 401);

  // Record receiver heartbeat with sensitive strings inside error/diagnostic log -> verify redaction
  const hbRes = await apiJson('/api/receiver/heartbeat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...gwHeaders },
    body: JSON.stringify({
      deviceId: 'rx_device_alpha',
      platform: 'android',
      smsCaptureEnabled: true,
      notifCaptureEnabled: true,
      queueDepth: 2,
      pendingCount: 1,
      failedCount: 1,
      lastErrorSummary: 'Auth Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig failed for +919876543210',
      diagnosticEvents: [
        {
          level: 'error',
          category: 'relay',
          stage: 'Failed',
          message: 'Forward error x-hero-gateway-key=p12-test-gateway-key pin=1234'
        }
      ]
    })
  });
  assert.equal(hbRes.status, 200);
  assert.ok(!hbRes.text.includes('p12-test-gateway-key'));
  assert.ok(!hbRes.text.includes('eyJhbGci'));
  assert.ok(!hbRes.text.includes('9876543210'));

  // Same device reads its own diagnostics -> succeeds & redacted
  const ownDiag = await apiJson('/api/receiver/diagnostics?deviceId=rx_device_alpha', {
    headers: gwHeaders
  });
  assert.equal(ownDiag.status, 200);
  assert.equal(ownDiag.body.device.deviceId, 'rx_device_alpha');
  assert.ok(!ownDiag.text.includes('p12-test-gateway-key'));
  assert.ok(!ownDiag.text.includes('eyJhbGci'));
  assert.equal(
    redactSensitiveText('Bearer supersecret.jwt.token pin=9999 +919876543210').includes('9876543210'),
    false
  );

  // Cross-device diagnostics read from rx_device_beta -> 403 Forbidden
  const crossDiag = await apiJson('/api/receiver/diagnostics?deviceId=rx_device_alpha', {
    headers: {
      'x-hero-gateway-key': 'p12-test-gateway-key',
      'x-hero-device-id': 'rx_device_beta'
    }
  });
  assert.equal(crossDiag.status, 403);

  // Gateway Receiver SOS Ping ingestion + idempotency still preserves initial 'received'/'unverified' (NOT auto-verified!)
  const ping1 = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...gwHeaders },
    body: JSON.stringify({
      alertId: 'safewalk_p12_gw_01',
      lat: 16.955,
      lng: 82.235,
      trigger: 'sms-gateway',
      userPhone: '+919876501122',
      timestamp: Date.now(),
      status: 'ping',
      idempotencyKey: 'idem_p12_gw_01'
    })
  });
  assert.ok(ping1.status === 200 || ping1.status === 201);
  assert.notEqual(ping1.body.incident.confidence, 'verified');
  assert.notEqual(ping1.body.incident.lifecycleState, 'confirmed');
});
