import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createRequire } from 'node:module';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-city-p06-test-'));
const tempDbPath = path.join(tempDir, 'hero-p06.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p06-test-gateway-key';
process.env.JWT_SECRET = 'p06-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import { SocketManager } from '../sockets/socketManager';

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
  assert.ok(u, `Test user ${userId} missing`);
  return jwt.sign(u, process.env.JWT_SECRET!, { expiresIn: '1h' });
}

before(async () => {
  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();
  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, 'Available', 95, NULL, ?, ?, ?, ?)
  `);

  insertUser.run('u_p06_kkd_cmd', 'p06_kkd_cmd', pinHash, 'KKD City Commander', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p06_kkd_disp', 'p06_kkd_disp', pinHash, 'KKD City Dispatcher', 'city_dispatcher', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p06_aditya_cmd', 'p06_aditya_cmd', pinHash, 'Aditya Campus Cmdr', 'city_commander', 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p06_off', 'p06_off', pinHash, 'KKD Patrol', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

  const app = express();
  app.use(express.json());
  server = http.createServer(app);
  socketManager = new SocketManager(server);
  app.set('socketManager', socketManager);
  app.use('/api', apiRouter);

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
  try {
    socketManager?.stop();
  } catch {
    // Ignore
  }
  try {
    (server as any)?.closeAllConnections?.();
  } catch {
    // Ignore
  }
  await new Promise<void>(resolve => server.close(() => resolve()));
  try {
    db.close();
  } catch {
    // Ignore
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function apiJson(route: string, options: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${route}`, options);
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

test('City overview enforces role/city scope, excludes merged cases & unverified confusion, and tracks assignments independently', async () => {
  const kkdCmdToken = signForUser('u_p06_kkd_cmd');
  const kkdDispToken = signForUser('u_p06_kkd_disp');
  const adityaCmdToken = signForUser('u_p06_aditya_cmd');
  const officerToken = signForUser('u_p06_off');

  // Officer lacks dashboard:view -> 403
  const offOverview = await apiJson('/api/city/overview', {
    headers: { Authorization: `Bearer ${officerToken}` }
  });
  assert.equal(offOverview.status, 403);

  // City Dispatcher cannot spoof ?cityId=city_kkd_aditya_university
  const spoofOverview = await apiJson('/api/city/overview?cityId=city_kkd_aditya_university', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(spoofOverview.status, 403);

  // Create 2 distinct SafeWalk SOS alerts in KKD + 1 missing-GPS unlinked event in KKD + 1 alert in Aditya Campus
  const kkdSosA = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCmdToken}` },
    body: JSON.stringify({
      idempotencyKey: 'p06-kkd-a',
      sourceType: 'safewalk_app',
      sourceEventId: 'p06-sw-a',
      senderPhone: '+919848000011',
      eventType: 'sos_trigger',
      title: 'KKD SOS Alpha',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      policeStationId: 'ps_kkd_one_town',
      urgencyHint: 'critical'
    })
  });
  const kkdSosB = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCmdToken}` },
    body: JSON.stringify({
      idempotencyKey: 'p06-kkd-b',
      sourceType: 'safewalk_app',
      sourceEventId: 'p06-sw-b',
      senderPhone: '+919848000011',
      eventType: 'sos_trigger',
      title: 'KKD SOS Beta (Missing GPS)',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      policeStationId: 'ps_kkd_one_town',
      urgencyHint: 'high'
    })
  });
  const kkdUnlinked = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCmdToken}` },
    body: JSON.stringify({
      idempotencyKey: 'p06-kkd-unlinked',
      sourceType: 'sms_gateway',
      senderPhone: '+919848000099',
      eventType: 'sms_sos',
      description: 'SMS alert without GPS fix',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      autoCreateIncident: false
    })
  });
  const adityaSos = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adityaCmdToken}` },
    body: JSON.stringify({
      idempotencyKey: 'p06-aditya-1',
      sourceType: 'safewalk_app',
      sourceEventId: 'p06-aditya-sw-1',
      eventType: 'sos_trigger',
      title: 'Aditya Campus Only',
      lat: 17.0894,
      lng: 82.0668,
      urgencyHint: 'critical'
    })
  });

  assert.equal(kkdSosA.status, 201);
  assert.equal(kkdSosB.status, 201);
  assert.equal(kkdUnlinked.status, 201);
  assert.equal(adityaSos.status, 201);
  assert.notEqual(kkdSosA.body.incident.id, kkdSosB.body.incident.id);
  assert.equal(kkdUnlinked.body.event.incidentId, null);

  // Acknowledge SOS A -> does NOT verify or confirm!
  const ackA = await apiJson(`/api/incidents/${kkdSosA.body.incident.id}/acknowledge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDispToken}` },
    body: JSON.stringify({ notes: 'Seen by KKD dispatcher' })
  });
  assert.equal(ackA.status, 200);
  assert.equal(ackA.body.incident.confidence, 'unknown');
  assert.notEqual(ackA.body.incident.lifecycleState, 'confirmed');

  // Create & complete an assignment on SOS A -> parent incident MUST remain active!
  const asnRes = await apiJson(`/api/incidents/${kkdSosA.body.incident.id}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCmdToken}` },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p06_off' })
  });
  assert.equal(asnRes.status, 201);
  await apiJson(`/api/assignments/${asnRes.body.assignment.id}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCmdToken}` },
    body: JSON.stringify({ status: 'completed', notes: 'Initial patrol check done' })
  });

  // Merge Beta into Alpha -> merged-out incident must NOT inflate active count
  await apiJson('/api/incidents/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCmdToken}` },
    body: JSON.stringify({
      sourceIncidentId: kkdSosB.body.incident.id,
      targetIncidentId: kkdSosA.body.incident.id,
      reason: 'Duplicate alert consolidated'
    })
  });

  // Check KKD overview as City Dispatcher
  const overviewRes = await apiJson('/api/city/overview', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(overviewRes.status, 200);
  assert.equal(overviewRes.body.city.id, 'city_kkd_kakinada');
  assert.equal(overviewRes.body.kpis.activeIncidents, 1); // Alpha only (Beta merged out, Aditya isolated)
  assert.equal(overviewRes.body.kpis.awaitingVerification, 1); // Acked Alpha still awaits verification!
  assert.equal(overviewRes.body.kpis.resolvedToday, 0); // Completed assignment did NOT resolve Alpha!
  assert.equal(overviewRes.body.assignmentSummary.completed, 1);
  assert.equal(
    overviewRes.body.latestEvents.some((e: any) => e.id === adityaSos.body.event.id),
    false
  );

  // Enriched filtered query on /api/events: unlinked + missing GPS in KKD finds kkdUnlinked, excludes Aditya
  const unlinkedNoGps = await apiJson('/api/events?enriched=true&linked=unlinked&hasLocation=without', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(unlinkedNoGps.status, 200);
  assert.equal(unlinkedNoGps.body.total, 1);
  assert.equal(unlinkedNoGps.body.items[0].id, kkdUnlinked.body.event.id);
  assert.equal(unlinkedNoGps.body.items[0].lat, null);

  // Socket.IO city listener receives new Aditya event without leaking to KKD socket
  const adityaSock = ioClient(baseUrl, { auth: { token: adityaCmdToken }, transports: ['websocket'] });
  const kkdSock = ioClient(baseUrl, { auth: { token: kkdDispToken }, transports: ['websocket'] });
  await Promise.all([
    new Promise<void>(r => adityaSock.on('connect', () => r())),
    new Promise<void>(r => kkdSock.on('connect', () => r()))
  ]);

  const adityaEvents: any[] = [];
  const kkdLeakedEvents: any[] = [];
  adityaSock.on('event:received', (p: any) => adityaEvents.push(p));
  kkdSock.on('event:received', (p: any) => kkdLeakedEvents.push(p));

  const adityaLive = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adityaCmdToken}` },
    body: JSON.stringify({
      sourceType: 'safewalk_app',
      eventType: 'sos_trigger',
      title: 'Live Aditya Socket Event',
      lat: 17.0894,
      lng: 82.0668
    })
  });
  assert.equal(adityaLive.status, 201);
  await new Promise(r => setTimeout(r, 150));

  assert.ok(adityaEvents.some(p => p.event?.id === adityaLive.body.event.id));
  assert.equal(kkdLeakedEvents.some(p => p.event?.id === adityaLive.body.event.id), false);

  adityaSock.disconnect();
  kkdSock.disconnect();
});
