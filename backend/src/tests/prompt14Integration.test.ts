import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p14-test-'));
const tempDbPath = path.join(tempDir, 'hero-p14.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p14-test-gateway-key';
process.env.JWT_SECRET = 'p14-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import { SocketManager } from '../sockets/socketManager';
import { IncidentService } from '../services/incident/IncidentService';

const requireFromRepo = createRequire(__filename);
const reqFromFrontend = createRequire(
  path.resolve(__dirname, '../../../frontend/package.json')
);
const { io: ioClient } = reqFromFrontend('socket.io-client') as {
  io: (url: string, opts?: Record<string, unknown>) => any;
};

// Suppress unused helper lint warning if any
void requireFromRepo;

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
  return { status: res.status, ok: res.ok, body };
}

function connectSocket(token: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const sock = ioClient(baseUrl, {
      auth: { token },
      transports: ['websocket']
    });
    const timer = setTimeout(() => {
      sock.disconnect();
      reject(new Error('Socket connection timed out'));
    }, 5000);
    sock.on('connect', () => {
      clearTimeout(timer);
      resolve(sock);
    });
    sock.on('connect_error', (err: any) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForSocketEvent(sock: any, event: string, predicate?: (data: any) => boolean, timeoutMs = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sock.off(event, handler);
      reject(new Error(`Timed out waiting for socket event '${event}'`));
    }, timeoutMs);
    const handler = (data: any) => {
      if (!predicate || predicate(data)) {
        clearTimeout(timer);
        sock.off(event, handler);
        resolve(data);
      }
    };
    sock.on(event, handler);
  });
}

before(async () => {
  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();

  db.prepare(
    `INSERT OR REPLACE INTO teams (id, name, description, color, district_id, city_id)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run('team_p14_alpha', 'KKD Alpha QRT', 'Prompt 14 Field Team', '#0284c7', 'd_kkd', 'city_kkd_kakinada');

  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, 'Available', 92, ?, ?, ?, ?, ?)
  `);

  insertUser.run('u_p14_state', 'p14_state', pinHash, 'State HQ Admin', 'state_admin', null, 'd_kkd', null, null, now);
  insertUser.run('u_p14_dist_disp', 'p14_dist_disp', pinHash, 'KKD District Disp', 'dispatcher', null, 'd_kkd', null, null, now);
  insertUser.run('u_p14_kkd_cmd', 'p14_kkd_cmd', pinHash, 'KKD City Commander', 'city_commander', null, 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p14_kkd_disp', 'p14_kkd_disp', pinHash, 'KKD City Dispatcher', 'city_dispatcher', null, 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p14_ps1_cmd', 'p14_ps1_cmd', pinHash, 'One Town SHO', 'station_commander', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p14_off_a', 'p14_off_a', pinHash, 'Officer Arun (PS1)', 'officer', 'team_p14_alpha', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p14_off_b', 'p14_off_b', pinHash, 'Officer Bhaskar (PS2)', 'officer', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now);
  insertUser.run('u_p14_off_aditya', 'p14_off_aditya', pinHash, 'Aditya Officer', 'officer', null, 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p14_aditya_cmd', 'p14_aditya_cmd', pinHash, 'Aditya City Cmd', 'city_commander', null, 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p14_elr_off', 'p14_elr_off', pinHash, 'Eluru Officer', 'officer', null, 'd_eluru', null, null, now);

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
  } catch {}
  try {
    (server as any)?.closeAllConnections?.();
  } catch {}
  await new Promise<void>(resolve => server.close(() => resolve()));
  try {
    db.close();
  } catch {}
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('Prompt 14 Scenarios 1-4: Assignment delivery (officer + team), ack, valid progression, non-auto-close parent, and authorization boundaries', async () => {
  const dispToken = signForUser('u_p14_kkd_disp');
  const offAToken = signForUser('u_p14_off_a');
  const offBToken = signForUser('u_p14_off_b');

  // Create incident via command in Kakinada / PS1
  const createdIncRes = await apiJson('/api/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signForUser('u_p14_ps1_cmd')}` },
    body: JSON.stringify({
      title: 'SafeWalk SOS (SOS_BUTTON): +919900112233',
      description: 'Field mission integration test',
      priority: 'P1',
      lat: 16.9535,
      lng: 82.2335
    })
  });
  assert.equal(createdIncRes.status, 201);
  const createdInc = createdIncRes.body;
  assert.equal(createdInc.districtId, 'd_kkd');
  assert.equal(createdInc.cityId, 'city_kkd_kakinada');

  // Scenario 1: City Dispatcher assigns Officer Arun + Team Alpha
  const createDirect = await apiJson(`/api/incidents/${createdInc.id}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispToken}` },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p14_off_a',
      priority: 'P1',
      notes: 'Proceed immediately to victim intersection'
    })
  });
  assert.equal(createDirect.status, 201);
  const directAsnId = createDirect.body.assignment.id;

  const createTeam = await apiJson(`/api/incidents/${createdInc.id}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispToken}` },
    body: JSON.stringify({
      assigneeType: 'team',
      assigneeId: 'team_p14_alpha',
      priority: 'P2',
      notes: 'Backup perimeter team'
    })
  });
  assert.equal(createTeam.status, 201);
  const teamAsnId = createTeam.body.assignment.id;

  // Officer A sees BOTH direct assignment and team assignment in GET /api/assignments?enriched=true
  const inboxA = await apiJson('/api/assignments?enriched=true', {
    headers: { Authorization: `Bearer ${offAToken}` }
  });
  assert.equal(inboxA.status, 200);
  const idsA = inboxA.body.map((a: any) => a.id);
  assert.ok(idsA.includes(directAsnId), 'Officer should receive direct assignment');
  assert.ok(idsA.includes(teamAsnId), 'Officer should receive team assignment belonging to user teamId');
  const enrichedDirect = inboxA.body.find((a: any) => a.id === directAsnId);
  assert.equal(enrichedDirect.incidentLat, 16.9535);
  assert.equal(enrichedDirect.incidentLng, 82.2335);

  // Officer B does NOT see Officer A's assignments
  const inboxB = await apiJson('/api/assignments?enriched=true', {
    headers: { Authorization: `Bearer ${offBToken}` }
  });
  assert.equal(inboxB.status, 200);
  assert.equal(inboxB.body.filter((a: any) => a.id === directAsnId || a.id === teamAsnId).length, 0);

  // Unauthorized access checks (Scenario 4)
  const unauthRead = await apiJson(`/api/assignments/${directAsnId}`, {
    headers: { Authorization: `Bearer ${offBToken}` }
  });
  assert.equal(unauthRead.status, 403);

  const unauthMutate = await apiJson(`/api/assignments/${directAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offBToken}` },
    body: JSON.stringify({ status: 'acknowledged', officerId: 'u_p14_off_a' })
  });
  assert.equal(unauthMutate.status, 403);

  // Scenario 2: Officer A acknowledges
  const ackRes = await apiJson(`/api/assignments/${directAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify({ status: 'acknowledged', idempotencyKey: 'ack-key-1' })
  });
  assert.equal(ackRes.status, 200);
  assert.equal(ackRes.body.assignment.status, 'acknowledged');
  assert.ok(ackRes.body.assignment.acknowledgedAt);

  // Scenario 3: Officer A progresses en_route -> on_scene -> assistance_provided -> completed + field note
  for (const nextStatus of ['en_route', 'on_scene', 'assistance_provided'] as const) {
    const stepRes = await apiJson(`/api/assignments/${directAsnId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
      body: JSON.stringify({ status: nextStatus })
    });
    assert.equal(stepRes.status, 200);
    assert.equal(stepRes.body.assignment.status, nextStatus);
  }

  const noteRes = await apiJson(`/api/assignments/${directAsnId}/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify({ note: 'Victim located safe; statement recorded', idempotencyKey: 'note-key-1' })
  });
  assert.equal(noteRes.status, 200);
  assert.equal(noteRes.body.assignment.notes, 'Victim located safe; statement recorded');

  const completeRes = await apiJson(`/api/assignments/${directAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify({ status: 'completed', notes: 'Mission concluded at scene' })
  });
  assert.equal(completeRes.status, 200);
  assert.equal(completeRes.body.assignment.status, 'completed');

  // Completing assignment MUST NOT auto-resolve or close parent incident
  assert.notEqual(completeRes.body.incident.status, 'Resolved');
  assert.notEqual(completeRes.body.incident.status, 'Closed');
  assert.notEqual(completeRes.body.incident.lifecycleState, 'resolved');
  assert.notEqual(completeRes.body.incident.lifecycleState, 'closed');

  // Invalid backward transition after completion fails with 400 Bad Request
  const invalidTransition = await apiJson(`/api/assignments/${directAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify({ status: 'on_scene' })
  });
  assert.equal(invalidTransition.status, 400);

  // Team assignment can also be updated by Officer A
  const teamAck = await apiJson(`/api/assignments/${teamAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify({ status: 'acknowledged' })
  });
  assert.equal(teamAck.status, 200);
  assert.equal(teamAck.body.assignment.status, 'acknowledged');
});

test('Prompt 14 Scenario 5 & 9: Concurrent cancellation/reassignment returns 409 Conflict instead of overwriting newer authoritative state', async () => {
  const dispToken = signForUser('u_p14_kkd_disp');
  const offAToken = signForUser('u_p14_off_a');
  const offBToken = signForUser('u_p14_off_b');

  // Make Officer B available at PS2
  db.prepare("UPDATE users SET police_station_id = 'ps_kkd_one_town' WHERE id = 'u_p14_off_b'").run();

  const incRes = await apiJson('/api/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signForUser('u_p14_ps1_cmd')}` },
    body: JSON.stringify({
      title: 'Concurrent Reassignment SOS Test',
      description: 'Conflict scenario incident',
      priority: 'P1',
      lat: 16.9701,
      lng: 82.2412
    })
  });
  assert.equal(incRes.status, 201);
  const inc = incRes.body;

  const created = await apiJson(`/api/incidents/${inc.id}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispToken}` },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p14_off_a',
      priority: 'P1',
      notes: 'Initial dispatch'
    })
  });
  assert.equal(created.status, 201);
  const asnA = created.body.assignment;
  const staleUpdatedAt = asnA.updatedAt;

  // Command reassigns from Officer A -> Officer B (cancelling Officer A's assignment)
  const reassignRes = await apiJson(`/api/assignments/${asnA.id}/reassign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispToken}` },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p14_off_b',
      reason: 'Officer B is closer'
    })
  });
  assert.equal(reassignRes.status, 200);
  assert.equal(reassignRes.body.cancelledAssignment.status, 'cancelled');
  const newAsnId = reassignRes.body.assignment.id;

  // Offline Officer A reconnects and replays stale update with old expectedUpdatedAt -> 409 Conflict!
  const staleReplay = await apiJson(`/api/assignments/${asnA.id}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify({
      status: 'en_route',
      expectedUpdatedAt: staleUpdatedAt,
      idempotencyKey: 'offline-replay-1'
    })
  });
  assert.equal(staleReplay.status, 409);
  assert.equal(staleReplay.body.conflict, true);
  assert.equal(staleReplay.body.currentAssignment.status, 'cancelled');

  // Also check stale optimistic lock on active assignment when command updated notes concurrently
  const offBAck = await apiJson(`/api/assignments/${newAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offBToken}` },
    body: JSON.stringify({
      status: 'acknowledged',
      idempotencyKey: 'offb-ack-1'
    })
  });
  assert.equal(offBAck.status, 200);
  const tBeforeCommandNote = offBAck.body.assignment.updatedAt;

  // Wait 2ms so Date.now() advances cleanly
  await new Promise(r => setTimeout(r, 5));
  await apiJson(`/api/assignments/${newAsnId}/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispToken}` },
    body: JSON.stringify({ note: 'Command updated suspect vehicle plate' })
  });

  const staleOffBUpdate = await apiJson(`/api/assignments/${newAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offBToken}` },
    body: JSON.stringify({
      status: 'en_route',
      expectedUpdatedAt: tBeforeCommandNote,
      idempotencyKey: 'offb-stale-enroute'
    })
  });
  assert.equal(staleOffBUpdate.status, 409);
  assert.equal(staleOffBUpdate.body.conflict, true);

  // Idempotent retry on matching latest state succeeds cleanly without duplicate timeline errors
  const freshEnRoute = await apiJson(`/api/assignments/${newAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offBToken}` },
    body: JSON.stringify({
      status: 'en_route',
      idempotencyKey: 'offb-fresh-enroute-1'
    })
  });
  assert.equal(freshEnRoute.status, 200);

  const duplicateIdemp = await apiJson(`/api/assignments/${newAsnId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offBToken}` },
    body: JSON.stringify({
      status: 'en_route',
      idempotencyKey: 'offb-fresh-enroute-1'
    })
  });
  assert.equal(duplicateIdemp.status, 200);
  assert.equal(duplicateIdemp.body.assignment.status, 'en_route');
});

test('Prompt 14 Scenarios 6, 7, 8 & 10: Real-time Station/City/District/State propagation, telemetry honesty, evidence association & Station view', async () => {
  const dispToken = signForUser('u_p14_kkd_disp');
  const offAToken = signForUser('u_p14_off_a');
  const ps1CmdToken = signForUser('u_p14_ps1_cmd');
  const cityCmdToken = signForUser('u_p14_kkd_cmd');
  const distDispToken = signForUser('u_p14_dist_disp');
  const stateToken = signForUser('u_p14_state');
  const adityaCmdToken = signForUser('u_p14_aditya_cmd');
  const eluruOffToken = signForUser('u_p14_elr_off');

  // Ensure Officer A is free from prior tests
  db.prepare("UPDATE dispatch_assignments SET status = 'completed' WHERE assignee_id = 'u_p14_off_a' AND status IN ('pending','assigned','acknowledged','en_route','on_scene','assistance_provided')").run();
  db.prepare("UPDATE users SET status = 'Available' WHERE id = 'u_p14_off_a'").run();

  const incRes = await apiJson('/api/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signForUser('u_p14_ps1_cmd')}` },
    body: JSON.stringify({
      title: 'Live Socket & Evidence SOS Test',
      description: 'Realtime propagation & evidence test',
      priority: 'P1',
      lat: 16.9535,
      lng: 82.2335
    })
  });
  assert.equal(incRes.status, 201);
  const inc = incRes.body;

  const offASock = await connectSocket(offAToken);
  const ps1Sock = await connectSocket(ps1CmdToken);
  const citySock = await connectSocket(cityCmdToken);
  const distSock = await connectSocket(distDispToken);
  const stateSock = await connectSocket(stateToken);
  const adityaSock = await connectSocket(adityaCmdToken);
  const eluruSock = await connectSocket(eluruOffToken);

  const adityaEvents: string[] = [];
  const eluruEvents: string[] = [];
  for (const evt of ['assignment:created', 'assignment:updated', 'officer:telemetry', 'evidence:receive']) {
    adityaSock.on(evt, () => adityaEvents.push(evt));
    eluruSock.on(evt, () => eluruEvents.push(evt));
  }

  try {
    // 1. Live Socket delivery of assignment:created to Officer A + Station + City + District + State
    const pOffCreated = waitForSocketEvent(offASock, 'assignment:created', d => d?.assignment?.incidentId === inc.id);
    const pPs1Created = waitForSocketEvent(ps1Sock, 'assignment:created', d => d?.assignment?.incidentId === inc.id);
    const pCityCreated = waitForSocketEvent(citySock, 'assignment:created', d => d?.assignment?.incidentId === inc.id);
    const pDistCreated = waitForSocketEvent(distSock, 'assignment:created', d => d?.assignment?.incidentId === inc.id);
    const pStateCreated = waitForSocketEvent(stateSock, 'assignment:created', d => d?.assignment?.incidentId === inc.id);

    const assignRes = await apiJson(`/api/incidents/${inc.id}/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispToken}` },
      body: JSON.stringify({
        assigneeType: 'officer',
        assigneeId: 'u_p14_off_a',
        priority: 'P1',
        notes: 'Check scene & collect photo evidence'
      })
    });
    assert.equal(assignRes.status, 201);
    const asnId = assignRes.body.assignment.id;

    await Promise.all([pOffCreated, pPs1Created, pCityCreated, pDistCreated, pStateCreated]);

    // 2. Scenario 7: Real GPS telemetry via REST + Socket heartbeat preserving Assigned status and handling unavailable GPS honestly
    const pTelemetryLive = waitForSocketEvent(citySock, 'officer:telemetry', d => d?.userId === 'u_p14_off_a' && d?.locationStatus === 'live');
    const telRes = await apiJson('/api/officer/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
      body: JSON.stringify({
        lat: 16.979,
        lng: 82.249,
        accuracy: 7.5,
        battery: 88,
        status: 'Available',
        networkQuality: 'LTE'
      })
    });
    assert.equal(telRes.status, 200);
    assert.equal(telRes.body.locationRecorded, true);
    const liveTel = await pTelemetryLive;
    assert.equal(liveTel.accuracy, 7.5);
    assert.ok(liveTel.lastTelemetryAt);

    // Heartbeat without GPS coordinates marks locationStatus='unavailable', logs zero fake coords, and preserves Assigned status
    const pTelemetryNoGps = waitForSocketEvent(ps1Sock, 'officer:telemetry', d => d?.userId === 'u_p14_off_a' && d?.locationStatus === 'unavailable');
    offASock.emit('heartbeat', { battery: 87, status: 'Available', networkQuality: 'LTE', location: null });
    const noGpsTel = await pTelemetryNoGps;
    assert.equal(noGpsTel.location, null);
    const dbOffA = db.prepare('SELECT status FROM users WHERE id = ?').get('u_p14_off_a') as { status: string };
    assert.equal(dbOffA.status, 'Assigned', 'Heartbeat echo must not erase active Assigned server state');

    // 3. Scenario 8: Evidence linked to BOTH incidentId and assignmentId + Station view + duplicate prevention
    const sampleJpegBytes = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from('HERO-EVIDENCE-FRAME-1')
    ]);
    const sampleDataUri = 'data:image/jpeg;base64,' + sampleJpegBytes.toString('base64');
    const expectedHash = crypto.createHash('sha256').update(sampleJpegBytes).digest('hex');

    const pEvCity = waitForSocketEvent(citySock, 'evidence:receive', d => d?.assignmentId === asnId);
    const pEvPs1 = waitForSocketEvent(ps1Sock, 'evidence:receive', d => d?.assignmentId === asnId);

    const evUpload = await apiJson('/api/evidence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
      body: JSON.stringify({
        id: 'ev_p14_1',
        incidentId: inc.id,
        assignmentId: asnId,
        idempotencyKey: 'ev-key-p14-1',
        description: 'Scene photo evidence',
        filePath: sampleDataUri,
        hash: expectedHash,
        locationLat: 16.981,
        locationLng: 82.252,
        timestamp: Date.now()
      })
    });
    assert.equal(evUpload.status, 201);
    assert.equal(evUpload.body.evidence.assignmentId, asnId);
    assert.equal(evUpload.body.evidence.hashVerified, true);

    await Promise.all([pEvCity, pEvPs1]);

    // Duplicate retry with same idempotencyKey succeeds cleanly without duplicating rows
    const evDup = await apiJson('/api/evidence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
      body: JSON.stringify({
        id: 'ev_p14_1_retry',
        incidentId: inc.id,
        assignmentId: asnId,
        idempotencyKey: 'ev-key-p14-1',
        description: 'Scene photo evidence',
        filePath: sampleDataUri,
        hash: expectedHash
      })
    });
    assert.equal(evDup.status, 200);
    assert.equal(evDup.body.duplicate, true);

    // Station portal evidence endpoint works & includes linked evidence!
    const stEv = await apiJson('/api/station/evidence?policeStationId=ps_kkd_one_town', {
      headers: { Authorization: `Bearer ${ps1CmdToken}` }
    });
    assert.equal(stEv.status, 200);
    assert.ok(stEv.body.items.some((i: any) => i.id === 'ev_p14_1' && i.assignmentId === asnId));

    // Mission detail view returns both timeline and evidence
    const missionDetail = await apiJson(`/api/assignments/${asnId}`, {
      headers: { Authorization: `Bearer ${offAToken}` }
    });
    assert.equal(missionDetail.status, 200);
    assert.ok(missionDetail.body.evidence.some((e: any) => e.id === 'ev_p14_1'));
    assert.ok(missionDetail.body.timeline.some((t: any) => t.eventType === 'evidence.uploaded'));

    // Cross-jurisdiction evidence upload rejected
    const forbiddenEv = await apiJson('/api/evidence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${eluruOffToken}` },
      body: JSON.stringify({
        incidentId: inc.id,
        assignmentId: asnId,
        description: 'Cross-district tamper attempt',
        filePath: sampleDataUri
      })
    });
    assert.equal(forbiddenEv.status, 403);

    await new Promise(r => setTimeout(r, 150));
    assert.equal(adityaEvents.length, 0, 'Other jurisdiction socket must NOT receive PS1/Kakinada mission/telemetry/evidence events');
    assert.equal(eluruEvents.length, 0, 'Other district socket must NOT receive Kakinada events');
  } finally {
    offASock.disconnect();
    ps1Sock.disconnect();
    citySock.disconnect();
    distSock.disconnect();
    stateSock.disconnect();
    adityaSock.disconnect();
    eluruSock.disconnect();
  }
});
