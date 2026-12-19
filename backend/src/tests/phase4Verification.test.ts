import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-phase4-verify-'));
const tempDbPath = path.join(tempDir, 'hero-phase4.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'phase4-gateway-key';
process.env.JWT_SECRET = 'phase4-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import authRouter from '../routes/auth';
import { SocketManager } from '../sockets/socketManager';
import { CloudSyncService } from '../services/sync/CloudSyncService';

initDatabase();

let server: http.Server;
let baseUrl: string;
let origCheckCloud: typeof CloudSyncService.checkCloudReachable;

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
  origCheckCloud = CloudSyncService.checkCloudReachable;
  CloudSyncService.checkCloudReachable = async () => true;

  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();
  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users
      (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
    VALUES (?, ?, ?, ?, ?, 'Available', 95, NULL, ?, ?, ?, ?, 1)
  `);

  insertUser.run('u_ph4_state', 'ph4_state', pinHash, 'State Admin', 'state_admin', 'd_eluru', null, null, now);
  insertUser.run('u_ph4_dist_kkd', 'ph4_dist_kkd', pinHash, 'KKD District Cmd', 'dispatcher', 'd_kkd', null, null, now);
  insertUser.run('u_ph4_city_cmd', 'ph4_city_cmd', pinHash, 'KKD City Cmd', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_ph4_city_disp', 'ph4_city_disp', pinHash, 'KKD City Disp', 'city_dispatcher', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_ph4_sho', 'ph4_sho', pinHash, 'KKD 1-Town SHO', 'station_commander', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_ph4_off', 'ph4_off', pinHash, 'KKD 1-Town Officer', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  db.prepare("UPDATE police_stations SET status = 'active' WHERE id IN ('ps_kkd_one_town', 'ps_kkd_two_town')").run();

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', apiRouter);

  server = http.createServer(app);
  const socketManager = new SocketManager(server);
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
  CloudSyncService.checkCloudReachable = origCheckCloud;
  await new Promise<void>(resolve => server.close(() => resolve()));
  try {
    db.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

test('Phase 4 Consolidated Verification: Full Receiver -> City -> District -> State -> Station -> Officer chain & boundary checks', async () => {
  const stateTok = signForUser('u_ph4_state');
  const distTok = signForUser('u_ph4_dist_kkd');
  const cityCmdTok = signForUser('u_ph4_city_cmd');
  const cityDispTok = signForUser('u_ph4_city_disp');
  const shoTok = signForUser('u_ph4_sho');
  const offTok = signForUser('u_ph4_off');

  // 1. Role portal access boundaries
  assert.equal((await apiJson('/api/state/overview', { headers: { Authorization: `Bearer ${stateTok}` } })).status, 200);
  assert.equal((await apiJson('/api/state/overview', { headers: { Authorization: `Bearer ${distTok}` } })).status, 403);
  assert.equal((await apiJson('/api/district/overview', { headers: { Authorization: `Bearer ${distTok}` } })).status, 200);
  assert.equal((await apiJson('/api/district/overview', { headers: { Authorization: `Bearer ${cityCmdTok}` } })).status, 403);
  assert.equal((await apiJson('/api/city/overview?cityId=city_kkd_kakinada', { headers: { Authorization: `Bearer ${cityDispTok}` } })).status, 200);
  assert.equal((await apiJson('/api/city/overview?cityId=city_kkd_kakinada', { headers: { Authorization: `Bearer ${shoTok}` } })).status, 403);
  assert.equal((await apiJson('/api/station/overview', { headers: { Authorization: `Bearer ${shoTok}` } })).status, 200);
  assert.equal((await apiJson('/api/station/overview?policeStationId=ps_kkd_one_town', { headers: { Authorization: `Bearer ${offTok}` } })).status, 403);

  // 2. Receiver ingests SOS packet inside Kakinada City coordinates (must stay unverified / not auto-dispatched)
  const sosRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': 'phase4-gateway-key',
      'x-hero-device-id': 'rx_phase4_01'
    },
    body: JSON.stringify({
      alertId: 'safewalk_ph4_chain_01',
      districtId: 'd_kkd',
      lat: 16.9535,
      lng: 82.2335,
      trigger: 'sms-notif',
      userPhone: '+919911223344',
      timestamp: Date.now(),
      status: 'ping',
      idempotencyKey: 'idem_ph4_chain_01'
    })
  });
  assert.ok(sosRes.status === 200 || sosRes.status === 201);
  const incId = sosRes.body.incident.id;

  // District routes unmapped intake into Kakinada City / 1-Town PS
  const transferRes = await apiJson(`/api/incidents/${incId}/transfer-station`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${distTok}` },
    body: JSON.stringify({ policeStationId: 'ps_kkd_one_town', note: 'District routing unmapped SOS to Kakinada City 1-Town' })
  });
  assert.equal(transferRes.status, 200);

  // 3. City Dispatcher verifies incident
  const verRes = await apiJson(`/api/incidents/${incId}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityDispTok}` },
    body: JSON.stringify({ action: 'mark_confirmed', notes: 'Callback confirmed distress' })
  });
  assert.equal(verRes.status, 200, `Expected 200 verify, got ${verRes.status}: ${JSON.stringify({ err: verRes.body, inc: sosRes.body.incident })}`);
  assert.equal(verRes.body.incident.confidence, 'verified');

  // 4. City Commander escalates City -> District -> District acknowledges -> escalates District -> State
  const cityEsc = await apiJson('/api/city/escalations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityCmdTok}` },
    body: JSON.stringify({ incidentId: incId, category: 'capacity_exceeded', reason: 'Needs multi-station cordon' })
  });
  assert.equal(cityEsc.status, 201);
  const escId = cityEsc.body.escalation.id;

  const distAck = await apiJson(`/api/escalations/${escId}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${distTok}` },
    body: JSON.stringify({ action: 'acknowledge', responseText: 'District Command reviewing' })
  });
  assert.equal(distAck.status, 200);

  const distEscState = await apiJson('/api/district/escalations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${distTok}` },
    body: JSON.stringify({
      incidentId: incId,
      parentEscalationId: escId,
      category: 'major_disaster',
      reason: 'State rapid action backup requested'
    })
  });
  assert.equal(distEscState.status, 201);
  const stateEscId = distEscState.body.escalation.id;

  const stateRes = await apiJson(`/api/escalations/${stateEscId}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stateTok}` },
    body: JSON.stringify({ action: 'resolve', responseText: 'State advisory issued' })
  });
  assert.equal(stateRes.status, 200);

  // 5. City Commander assigns Station -> SHO acknowledges & assigns Officer -> Officer goes on_scene & completes assignment
  const dispStation = await apiJson(`/api/incidents/${incId}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityCmdTok}` },
    body: JSON.stringify({ assigneeType: 'station', assigneeId: 'ps_kkd_one_town' })
  });
  assert.equal(dispStation.status, 201);

  const shoAck = await apiJson(`/api/assignments/${dispStation.body.assignment.id}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${shoTok}` },
    body: JSON.stringify({ status: 'acknowledged' })
  });
  assert.equal(shoAck.status, 200);

  const dispOff = await apiJson(`/api/incidents/${incId}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${shoTok}` },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_ph4_off' })
  });
  assert.equal(dispOff.status, 201);
  const offAsnId = dispOff.body.assignment.id;

  const offOnScene = await apiJson(`/api/assignments/${offAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offTok}` },
    body: JSON.stringify({ status: 'on_scene' })
  });
  assert.equal(offOnScene.status, 200);

  const offComp = await apiJson(`/api/assignments/${offAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offTok}` },
    body: JSON.stringify({ status: 'completed' })
  });
  assert.equal(offComp.status, 200);
  // Completion of field assignment does NOT auto-close parent incident!
  assert.notEqual(offComp.body.incident.lifecycleState, 'closed');

  // 6. City Commander resolves incident after verified completion
  const closeRes = await apiJson(`/api/incidents/${incId}/lifecycle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityCmdTok}` },
    body: JSON.stringify({ lifecycleState: 'resolved', notes: 'Situation resolved on ground' })
  });
  assert.equal(closeRes.status, 200);
  assert.equal(closeRes.body.incident.lifecycleState, 'resolved');
});
