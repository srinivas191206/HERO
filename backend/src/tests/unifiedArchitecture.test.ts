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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-unified-test-'));
const tempDbPath = path.join(tempDir, 'hero-unified.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'unified-test-gateway-key';
process.env.JWT_SECRET = 'unified-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import { SocketManager } from '../sockets/socketManager';
import { IncidentService } from '../services/incident/IncidentService';
import { DispatchService } from '../services/incident/DispatchService';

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

  insertUser.run('u_test_state', 'test_state', pinHash, 'Test State Admin', 'state_admin', 'd_eluru', null, null, now);
  insertUser.run('u_test_eluru_disp', 'test_eluru_disp', pinHash, 'Eluru Dispatcher', 'dispatcher', 'd_eluru', null, null, now);
  insertUser.run('u_test_kkd_city_cmd', 'test_kkd_cmd', pinHash, 'Kakinada City Cmdr', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_test_aditya_cmd', 'test_aditya_cmd', pinHash, 'Aditya Campus Cmdr', 'city_commander', 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_test_kkd_1t_sho', 'test_kkd_1t_sho', pinHash, 'KKD 1 Town SHO', 'station_commander', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_test_kkd_1t_off1', 'test_kkd_1t_off1', pinHash, 'KKD 1T Patrol A', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_test_kkd_1t_off2', 'test_kkd_1t_off2', pinHash, 'KKD 1T Patrol B', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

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
  await new Promise<void>(resolve => {
    server.close(() => resolve());
  });
  try {
    db.close();
  } catch {
    // Ignore already closed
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

test('1. Event ingestion deduplicates by idempotencyKey while tracking delivery separately from verification', async () => {
  const res1 = await apiJson('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': 'unified-test-gateway-key'
    },
    body: JSON.stringify({
      idempotencyKey: 'idem-uni-001',
      sourceType: 'safewalk_app',
      sourceEventId: 'sw-uni-001',
      senderPhone: '+919900112233',
      eventType: 'sos_trigger',
      title: 'Citizen SOS Near Aditya University Campus',
      lat: 17.0894,
      lng: 82.0668,
      urgencyHint: 'critical',
      deliveryStatus: 'backend_received'
    })
  });

  assert.equal(res1.status, 201);
  assert.equal(res1.body.createdEvent, true);
  assert.equal(res1.body.createdIncident, true);
  assert.equal(res1.body.deduplicated, false);
  assert.equal(res1.body.event.deliveryStatus, 'backend_received');
  assert.equal(res1.body.event.deliveryAttempts, 1);
  assert.equal(res1.body.incident.urgency, 'critical');
  assert.equal(res1.body.incident.confidence, 'unknown');
  assert.equal(res1.body.incident.lifecycleState, 'received');
  assert.equal(res1.body.incident.cityId, 'city_kkd_aditya_university');
  assert.equal(res1.body.incident.policeStationId, 'ps_kkd_aditya_hackathon');

  // Replay with exact idempotencyKey must NOT spawn duplicate event or incident
  const res2 = await apiJson('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': 'unified-test-gateway-key'
    },
    body: JSON.stringify({
      idempotencyKey: 'idem-uni-001',
      sourceType: 'safewalk_app',
      sourceEventId: 'sw-uni-001',
      senderPhone: '+919900112233',
      eventType: 'sos_trigger'
    })
  });

  assert.equal(res2.status, 200);
  assert.equal(res2.body.deduplicated, true);
  assert.equal(res2.body.event.id, res1.body.event.id);
  assert.equal(res2.body.event.deliveryAttempts, 2);
  assert.equal(res2.body.incident.id, res1.body.incident.id);

  // Delivery acknowledgement update does not promote confidence to verified
  const delRes = await apiJson(`/api/events/${res1.body.event.id}/delivery`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': 'unified-test-gateway-key'
    },
    body: JSON.stringify({ deliveryStatus: 'acknowledged' })
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.event.deliveryStatus, 'acknowledged');

  const adityaCmdToken = signForUser('u_test_aditya_cmd');
  const detailRes = await apiJson(`/api/incidents/${res1.body.incident.id}`, {
    headers: { Authorization: `Bearer ${adityaCmdToken}` }
  });
  assert.equal(detailRes.status, 200);
  assert.equal(detailRes.body.incident.confidence, 'unknown');
  assert.notEqual(detailRes.body.incident.lifecycleState, 'confirmed');
});

test('2. Operator acknowledgement stays distinct from verification; human verification & lifecycle validation work', async () => {
  const kkdCmdToken = signForUser('u_test_kkd_city_cmd');

  const ingest = await apiJson('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${kkdCmdToken}`
    },
    body: JSON.stringify({
      sourceType: 'operator_manual',
      eventType: 'citizen_call',
      title: 'Manual Incident KKD One Town',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      policeStationId: 'ps_kkd_one_town',
      urgencyHint: 'high'
    })
  });
  assert.equal(ingest.status, 201);
  const incId = ingest.body.incident.id;

  // Acknowledge does NOT set confidence = verified or lifecycle = confirmed
  const ackRes = await apiJson(`/api/incidents/${incId}/acknowledge`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${kkdCmdToken}`
    },
    body: JSON.stringify({ notes: 'Dispatcher reviewed incoming queue' })
  });
  assert.equal(ackRes.status, 200);
  assert.ok(ackRes.body.incident.operatorAcknowledgedAt);
  assert.equal(ackRes.body.incident.deliveryStatus, 'acknowledged');
  assert.equal(ackRes.body.incident.lifecycleState, 'pending_verification');
  assert.equal(ackRes.body.incident.confidence, 'unknown');

  // Explicit operator verification promotes confidence & records verification log
  const verRes = await apiJson(`/api/incidents/${incId}/verify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${kkdCmdToken}`
    },
    body: JSON.stringify({
      action: 'mark_confirmed',
      notes: 'Confirmed by caller voice verification'
    })
  });
  assert.equal(verRes.status, 200);
  assert.equal(verRes.body.incident.confidence, 'verified');
  assert.equal(verRes.body.incident.lifecycleState, 'confirmed');
  assert.equal(verRes.body.verification.action, 'mark_confirmed');

  // Invalid direct closed transition check after closure
  const closeRes = await apiJson(`/api/incidents/${incId}/lifecycle`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${kkdCmdToken}`
    },
    body: JSON.stringify({ lifecycleState: 'closed', notes: 'Completed manual closeout' })
  });
  assert.equal(closeRes.status, 200);
  assert.equal(closeRes.body.incident.lifecycleState, 'closed');
  assert.equal(closeRes.body.incident.status, 'Closed');

  const illegalReopen = await apiJson(`/api/incidents/${incId}/lifecycle`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${kkdCmdToken}`
    },
    body: JSON.stringify({ lifecycleState: 'on_scene' })
  });
  assert.equal(illegalReopen.status, 400);
});

test('3. Correlation keeps distinct emergencies from the same phone separate and supports link/unlink/split/merge', async () => {
  const adityaCmdToken = signForUser('u_test_aditya_cmd');

  // Two distinct emergency source IDs from same phone MUST create 2 distinct incidents
  // Using Aditya Campus geofence coordinates so both cleanly resolve into city_kkd_aditya_university
  const sos1 = IncidentService.upsertSafeWalkSosPing({
    alertId: 'sw-phone-distinct-A',
    userPhone: '+919848011111',
    lat: 17.0894,
    lng: 82.0668,
    trigger: 'manual',
    districtId: 'd_kkd'
  });
  const sos2 = IncidentService.upsertSafeWalkSosPing({
    alertId: 'sw-phone-distinct-B',
    userPhone: '+919848011111',
    lat: 17.0898,
    lng: 82.0672,
    trigger: 'shake',
    districtId: 'd_kkd'
  });

  assert.equal(sos1.created, true);
  assert.equal(sos2.created, true);
  assert.notEqual(sos1.incident.id, sos2.incident.id);
  // Even after 3+ pings, confidence is NOT automatically 'verified'
  IncidentService.upsertSafeWalkSosPing({
    alertId: 'sw-phone-distinct-A',
    userPhone: '+919848011111',
    lat: 17.0895,
    lng: 82.0669,
    timestamp: Date.now() + 5000,
    districtId: 'd_kkd'
  });
  const ping3 = IncidentService.upsertSafeWalkSosPing({
    alertId: 'sw-phone-distinct-A',
    userPhone: '+919848011111',
    lat: 17.0896,
    lng: 82.067,
    timestamp: Date.now() + 10000,
    districtId: 'd_kkd'
  });
  assert.equal(ping3.autoEscalated, true);
  assert.notEqual(ping3.incident.confidence, 'verified');
  assert.notEqual(ping3.incident.lifecycleState, 'confirmed');

  // Create unlinked witness event, link to B, then split it into a new incident C
  const unlinkedEv = await apiJson('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adityaCmdToken}`
    },
    body: JSON.stringify({
      sourceType: 'voice_call',
      eventType: 'witness_report',
      description: 'Second caller near market',
      districtId: 'd_kkd',
      cityId: 'city_kkd_aditya_university',
      policeStationId: 'ps_kkd_aditya_hackathon',
      autoCreateIncident: false
    })
  });
  assert.equal(unlinkedEv.status, 201);
  assert.equal(unlinkedEv.body.event.incidentId, null);

  const linkRes = await apiJson(`/api/events/${unlinkedEv.body.event.id}/link`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adityaCmdToken}`
    },
    body: JSON.stringify({ incidentId: sos2.incident.id, reason: 'Caller at nearby corner' })
  });
  assert.equal(linkRes.status, 200);
  assert.equal(linkRes.body.event.incidentId, sos2.incident.id);
  assert.equal(linkRes.body.event.correlationStatus, 'manually_linked');

  const splitRes = await apiJson(`/api/events/${unlinkedEv.body.event.id}/split`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adityaCmdToken}`
    },
    body: JSON.stringify({ title: 'Separate Incident from Witness Call', reason: 'Confirmed unrelated street' })
  });
  assert.equal(splitRes.status, 201);
  assert.notEqual(splitRes.body.newIncident.id, sos2.incident.id);

  // Merge B into A
  const mergeRes = await apiJson('/api/incidents/merge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adityaCmdToken}`
    },
    body: JSON.stringify({
      sourceIncidentId: sos2.incident.id,
      targetIncidentId: sos1.incident.id,
      reason: 'Same victim pressed emergency button twice'
    })
  });
  assert.equal(mergeRes.status, 200);
  assert.equal(mergeRes.body.source.mergedIntoIncidentId, sos1.incident.id);
  assert.equal(mergeRes.body.source.lifecycleState, 'closed');
});

test('4. Multiple assignments per incident operate independently and completing one does NOT auto-close the incident', async () => {
  const shoToken = signForUser('u_test_kkd_1t_sho');
  const off1Token = signForUser('u_test_kkd_1t_off1');
  const off2Token = signForUser('u_test_kkd_1t_off2');

  const createInc = await apiJson('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${shoToken}`
    },
    body: JSON.stringify({
      sourceType: 'operator_manual',
      eventType: 'crowd_incident',
      title: 'Multi-Unit Response Needed',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      policeStationId: 'ps_kkd_one_town',
      urgencyHint: 'high'
    })
  });
  assert.equal(createInc.status, 201);
  const incId = createInc.body.incident.id;

  // Assign Patrol A and Patrol B to same incident
  const asnA = await apiJson(`/api/incidents/${incId}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${shoToken}` },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_test_kkd_1t_off1', notes: 'Primary patrol' })
  });
  const asnB = await apiJson(`/api/incidents/${incId}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${shoToken}` },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_test_kkd_1t_off2', notes: 'Perimeter support' })
  });
  assert.equal(asnA.status, 201);
  assert.equal(asnB.status, 201);

  const asnIdA = asnA.body.assignment.id;
  const asnIdB = asnB.body.assignment.id;
  assert.notEqual(asnIdA, asnIdB);
  assert.equal(DispatchService.getAssignmentsForIncident(incId).length, 2);

  // Secondary officer (Patrol B) can access incident detail via dispatch_assignments scope check
  const off2CanRead = await apiJson(`/api/incidents/${incId}`, {
    headers: { Authorization: `Bearer ${off2Token}` }
  });
  assert.equal(off2CanRead.status, 200);

  // Patrol A progresses acknowledged -> en_route -> on_scene -> completed
  for (const st of ['acknowledged', 'en_route', 'on_scene', 'completed']) {
    const stepRes = await apiJson(`/api/assignments/${asnIdA}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${off1Token}` },
      body: JSON.stringify({ status: st })
    });
    assert.equal(stepRes.status, 200);
    assert.equal(stepRes.body.assignment.status, st);
  }

  // Illegal transition out of completed must fail
  const invalidPostComplete = await apiJson(`/api/assignments/${asnIdA}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${off1Token}` },
    body: JSON.stringify({ status: 'en_route' })
  });
  assert.equal(invalidPostComplete.status, 400);

  // CRITICAL INVARIANT: Completing Patrol A's assignment MUST NOT resolve or close parent incident!
  const afterA = await apiJson(`/api/incidents/${incId}`, {
    headers: { Authorization: `Bearer ${shoToken}` }
  });
  assert.equal(afterA.status, 200);
  assert.notEqual(afterA.body.incident.status, 'Resolved');
  assert.notEqual(afterA.body.incident.status, 'Closed');
  assert.notEqual(afterA.body.incident.lifecycleState, 'resolved');
  assert.notEqual(afterA.body.incident.lifecycleState, 'closed');

  const assignmentB = afterA.body.assignments.find((a: any) => a.id === asnIdB);
  assert.equal(assignmentB.status, 'assigned');

  // Verify chronological timeline captured creation, assignments, and assignment status progression
  const tlRes = await apiJson(`/api/incidents/${incId}/timeline`, {
    headers: { Authorization: `Bearer ${shoToken}` }
  });
  assert.equal(tlRes.status, 200);
  assert.ok(Array.isArray(tlRes.body) && tlRes.body.length >= 7);
  for (let i = 1; i < tlRes.body.length; i++) {
    assert.ok(tlRes.body[i].occurredAt >= tlRes.body[i - 1].occurredAt);
  }
});

test('5. Strict organisational scope enforcement & scoped Socket.IO isolation', async () => {
  const kkdCmdToken = signForUser('u_test_kkd_city_cmd');
  const adityaCmdToken = signForUser('u_test_aditya_cmd');
  const eluruDispToken = signForUser('u_test_eluru_disp');
  const kkdShoToken = signForUser('u_test_kkd_1t_sho');

  const kkdClient = ioClient(baseUrl, {
    auth: { token: kkdShoToken },
    transports: ['websocket']
  });
  const adityaClient = ioClient(baseUrl, {
    auth: { token: adityaCmdToken },
    transports: ['websocket']
  });

  await Promise.all([
    new Promise<void>(resolve => kkdClient.on('connect', () => resolve())),
    new Promise<void>(resolve => adityaClient.on('connect', () => resolve()))
  ]);

  const kkdReceived: any[] = [];
  const adityaLeaked: any[] = [];
  kkdClient.on('event:received', (p: any) => kkdReceived.push(p));
  adityaClient.on('event:received', (p: any) => adityaLeaked.push(p));

  const kkdEventRes = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCmdToken}` },
    body: JSON.stringify({
      sourceType: 'operator_manual',
      eventType: 'scope_check',
      title: 'KKD Only Event',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      policeStationId: 'ps_kkd_one_town'
    })
  });
  assert.equal(kkdEventRes.status, 201);
  const kkdEventId = kkdEventRes.body.event.id;
  const kkdIncId = kkdEventRes.body.incident.id;

  await new Promise(resolve => setTimeout(resolve, 150));

  assert.ok(kkdReceived.some(p => p.event?.id === kkdEventId));
  assert.equal(adityaLeaked.some(p => p.event?.id === kkdEventId), false);

  kkdClient.disconnect();
  adityaClient.disconnect();

  // Cross-city (Aditya Commander) & Cross-district (Eluru Dispatcher) MUST get 403 on KKD incident/event/timeline
  const crossCityRead = await apiJson(`/api/incidents/${kkdIncId}`, {
    headers: { Authorization: `Bearer ${adityaCmdToken}` }
  });
  const crossDistRead = await apiJson(`/api/incidents/${kkdIncId}/timeline`, {
    headers: { Authorization: `Bearer ${eluruDispToken}` }
  });
  const crossCityEventRead = await apiJson(`/api/events/${kkdEventId}`, {
    headers: { Authorization: `Bearer ${adityaCmdToken}` }
  });
  assert.equal(crossCityRead.status, 403);
  assert.equal(crossDistRead.status, 403);
  assert.equal(crossCityEventRead.status, 403);

  // Scoped listing excludes cross-jurisdiction records
  const adityaList = await apiJson('/api/events', {
    headers: { Authorization: `Bearer ${adityaCmdToken}` }
  });
  assert.equal(adityaList.status, 200);
  assert.equal(adityaList.body.some((e: any) => e.id === kkdEventId), false);
});
