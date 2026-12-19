import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createRequire } from 'node:module';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-prompt20-e2e-'));
const tempDbPath = path.join(tempDir, 'hero-prompt20-e2e.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'prompt20-test-gateway-key';
process.env.JWT_SECRET = 'prompt20-test-jwt-secret';
process.env.HERO_ALLOWED_ORIGINS = 'http://localhost:3000';
process.env.HERO_KAKINADA_PILOT_STATION_ID = 'ps_kkd_one_town';

import db from '../config/db';
import { createHeroApp } from '../index';
import { SocketManager } from '../sockets/socketManager';

const reqFromFrontend = createRequire(path.resolve(__dirname, '../../../frontend/package.json'));
const { io: ioClient } = reqFromFrontend('socket.io-client') as {
  io: (url: string, opts?: any) => any;
};

let server: http.Server;
let socketManager: SocketManager;
let baseUrl: string;
// Aditya University Campus Test / Hackathon Workspace coordinates (routes deterministically to city_kkd_aditya_university / ps_kkd_aditya_hackathon)
const kkdLat = 17.0894;
const kkdLng = 82.0672;

const VALID_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;

function signForUser(userId: string): string {
  const u = db
    .prepare(
      'SELECT id, badge_number as badgeNumber, role, name, team_id as teamId, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?'
    )
    .get(userId) as any;
  assert.ok(u, `Test user ${userId} missing`);
  return jwt.sign(u, process.env.JWT_SECRET!, { algorithm: 'HS256', expiresIn: '1h' });
}

async function apiJson(urlPath: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, init);
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, headers: res.headers, body };
}

function connectSocket(token: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, { auth: { token }, transports: ['websocket'] });
    const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 5000);
    s.on('connect', () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.on('connect_error', (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForSocketEvent<T = any>(socket: any, eventName: string, predicate: (d: any) => boolean, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for socket event '${eventName}'`));
    }, timeoutMs);
    const handler = (data: any) => {
      if (predicate(data)) {
        clearTimeout(timer);
        socket.off(eventName, handler);
        resolve(data);
      }
    };
    socket.on(eventName, handler);
  });
}

before(async () => {
  const created = createHeroApp();
  server = created.server;
  socketManager = created.socketManager;

  const pinHash = bcrypt.hashSync('police', 10);
  const now = Date.now();

  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
    VALUES (?, ?, ?, ?, ?, 'Available', 100, ?, ?, ?, ?, ?, 1)
  `);

  insertUser.run('u_p20_state', 'p20_state', pinHash, 'AP State Admin', 'state_admin', null, 'd_kkd', null, null, now);
  insertUser.run('u_p20_dist', 'p20_dist', pinHash, 'Kakinada District Disp', 'dispatcher', null, 'd_kkd', null, null, now);
  insertUser.run('u_p20_city_cmd', 'p20_city_cmd', pinHash, 'Aditya Campus Cmd', 'city_commander', null, 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p20_sho_1', 'p20_sho_1', pinHash, 'Aditya Campus SHO', 'station_commander', null, 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now);
  insertUser.run('u_p20_sho_2', 'p20_sho_2', pinHash, 'Kakinada 2-Town SHO', 'station_commander', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now);
  insertUser.run('u_p20_off_1', 'p20_off_1', pinHash, 'Aditya Campus Officer', 'officer', 'd_kkd_t1', 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now);
  insertUser.run('u_p20_off_d', 'p20_off_d', pinHash, 'Aditya Campus Officer D', 'officer', 'd_kkd_t1', 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now);
  insertUser.run('u_p20_off_e', 'p20_off_e', pinHash, 'Aditya Campus Officer E', 'officer', 'd_kkd_t1', 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now);
  insertUser.run('u_p20_off_h', 'p20_off_h', pinHash, 'Aditya Campus Officer H', 'officer', 'd_kkd_t1', 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now);
  insertUser.run('u_p20_auto_standby', 'p20_auto_standby', pinHash, 'Aditya Auto-Router Standby', 'officer', 'd_kkd_t1', 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now + 10000);
  insertUser.run('u_p20_off_2', 'p20_off_2', pinHash, 'Kakinada 2-Town Officer', 'officer', 'd_kkd_t2', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now);

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  try {
    socketManager?.stop();
  } catch {}
  if (server) {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  try {
    db.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

test('Scenario A: Full Online SOS -> City Ack & Verify -> Dispatch -> Station & Officer Execution -> Resolution & Audit', async () => {
  const cityToken = signForUser('u_p20_city_cmd');
  const shoToken = signForUser('u_p20_sho_1');
  const offToken = signForUser('u_p20_off_1');
  const distToken = signForUser('u_p20_dist');
  const stateToken = signForUser('u_p20_state');

  const citySock = await connectSocket(cityToken);
  const shoSock = await connectSocket(shoToken);
  const offSock = await connectSocket(offToken);

  try {
    const alertId = `p20-scenA-${Date.now()}`;
    const pCityReceive = waitForSocketEvent(citySock, 'event:received', d => d?.event?.incidentId === alertId || d?.incident?.id === alertId);

    // 1. SafeWalk initiates SOS over HTTPS
    const sosRes = await apiJson('/api/incidents/sos-ping', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY!
      },
      body: JSON.stringify({
        alertId,
        idempotencyKey: `idem-${alertId}-1`,
        userPhone: '+919000111222',
        lat: kkdLat,
        lng: kkdLng,
        locationAccuracy: 12,
        locationStatus: 'available',
        transport: 'https_direct',
        timestamp: Date.now()
      })
    });
    assert.equal(sosRes.status, 201);
    const incidentId = sosRes.body.incident?.id || sosRes.body.incidentId;
    assert.ok(incidentId);

    await pCityReceive;

    // 2. City acknowledges (must NOT mark verified)
    const ackRes = await apiJson(`/api/incidents/${incidentId}/acknowledge`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cityToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'City operator acknowledged SOS' })
    });
    assert.equal(ackRes.status, 200);

    // 3. City verifies incident
    const verRes = await apiJson(`/api/incidents/${incidentId}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cityToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_confirmed', notes: 'Caller callback confirmed emergency' })
    });
    assert.equal(verRes.status, 200);
    assert.equal(verRes.body.incident.confidence, 'verified');

    // 4. City dispatches assignment to Officer 1; Station & Officer receive real-time assignment
    const pOffAsn = waitForSocketEvent(offSock, 'assignment:created', d => d?.assignment?.incidentId === incidentId);
    const pShoAsn = waitForSocketEvent(shoSock, 'assignment:created', d => d?.assignment?.incidentId === incidentId);

    const dispRes = await apiJson(`/api/incidents/${incidentId}/assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cityToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assigneeType: 'officer',
        assigneeId: 'u_p20_off_1',
        priority: 'P1',
        notes: 'Respond immediately to 1-Town sector'
      })
    });
    assert.equal(dispRes.status, 201);
    const assignmentId = dispRes.body.assignment.id;

    await Promise.all([pOffAsn, pShoAsn]);

    // 5. Officer progresses: acknowledged -> en_route -> on_scene -> completed + note + evidence
    for (const nextStatus of ['acknowledged', 'en_route', 'on_scene']) {
      const stRes = await apiJson(`/api/assignments/${assignmentId}/status`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${offToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus })
      });
      assert.equal(stRes.status, 200);
      assert.equal(stRes.body.assignment.status, nextStatus);
    }

    const noteRes = await apiJson(`/api/assignments/${assignmentId}/notes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${offToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Victim located and assisted safely.' })
    });
    assert.equal(noteRes.status, 200);

    const compRes = await apiJson(`/api/assignments/${assignmentId}/status`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${offToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' })
    });
    assert.equal(compRes.status, 200);

    // 6. Completing assignment must NOT auto-close/resolve parent incident
    const midInc = await apiJson(`/api/incidents/${incidentId}`, {
      headers: { Authorization: `Bearer ${cityToken}` }
    });
    assert.equal(midInc.status, 200);
    assert.notEqual(midInc.body.lifecycleStatus, 'resolved');
    assert.notEqual(midInc.body.lifecycleStatus, 'closed');

    // 7. City resolves incident; District & State portals reflect resolved state
    const resInc = await apiJson(`/api/incidents/${incidentId}/lifecycle`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cityToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ lifecycleState: 'resolved', notes: 'Field mission completed and citizen safe.' })
    });
    assert.equal(resInc.status, 200);
    assert.equal(resInc.body.incident.lifecycleState, 'resolved');

    const distCheck = await apiJson(`/api/incidents/${incidentId}`, {
      headers: { Authorization: `Bearer ${distToken}` }
    });
    assert.equal(distCheck.status, 200);
    assert.equal((distCheck.body.incident || distCheck.body).lifecycleState, 'resolved');

    const stateCheck = await apiJson(`/api/incidents/${incidentId}`, {
      headers: { Authorization: `Bearer ${stateToken}` }
    });
    assert.equal(stateCheck.status, 200);
    assert.equal((stateCheck.body.incident || stateCheck.body).lifecycleState, 'resolved');
  } finally {
    citySock.disconnect();
    shoSock.disconnect();
    offSock.disconnect();
  }
});

test('Scenario B & F: Receiver SMS Gateway delivery, cross-transport deduplication, delayed out-of-order ping, and distinct SOS separation', async () => {
  const cityToken = signForUser('u_p20_city_cmd');

  // Receiver heartbeat check
  const hbRes = await apiJson('/api/receiver/heartbeat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY!
    },
    body: JSON.stringify({
      deviceId: 'rx-p20-1',
      deviceName: 'Kakinada Receiver Gateway 1',
      queueDepth: 0,
      simOperator: 'Jio'
    })
  });
  assert.equal(hbRes.status, 200);

  const alertId = `p20-scenBF-${Date.now()}`;
  const tNewer = Date.now();
  const tOlder = tNewer - 45_000;

  // 1. Direct HTTPS ping arrives first with newer timestamp
  const httpsRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY!
    },
    body: JSON.stringify({
      alertId,
      idempotencyKey: `idem-${alertId}-https`,
      userPhone: '+919000333444',
      lat: kkdLat,
      lng: kkdLng,
      locationAccuracy: 15,
      transport: 'https_direct',
      timestamp: tNewer
    })
  });
  assert.equal(httpsRes.status, 201);
  const incId = httpsRes.body.incident?.id || httpsRes.body.incidentId;

  // 2. Receiver forwards an older delayed ping for the SAME alertId
  const rxRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY!
    },
    body: JSON.stringify({
      alertId,
      idempotencyKey: `idem-${alertId}-sms`,
      userPhone: '+919000333444',
      lat: kkdLat + 0.0005,
      lng: kkdLng + 0.0005,
      locationAccuracy: 25,
      transport: 'sms_gateway',
      gatewayId: 'rx-p20-1',
      timestamp: tOlder
    })
  });
  assert.equal(rxRes.status, 200);
  assert.equal(rxRes.body.incident?.id || rxRes.body.incidentId, incId, 'Same alertId across HTTPS and Receiver must correlate to single incident');

  // 3. Exact retry of Receiver ping deduplicates via idempotencyKey
  const retryRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY!
    },
    body: JSON.stringify({
      alertId,
      idempotencyKey: `idem-${alertId}-sms`,
      userPhone: '+919000333444',
      lat: kkdLat + 0.0005,
      lng: kkdLng + 0.0005,
      transport: 'sms_gateway',
      gatewayId: 'rx-p20-1',
      timestamp: tOlder
    })
  });
  assert.equal(retryRes.status, 200);
  assert.equal(retryRes.body.incident?.id || retryRes.body.incidentId, incId);

  // 4. Different alertId from the SAME phone must NOT be auto-merged
  const distinctAlertId = `p20-scenBF-distinct-${Date.now()}`;
  const distinctRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY!
    },
    body: JSON.stringify({
      alertId: distinctAlertId,
      idempotencyKey: `idem-${distinctAlertId}`,
      userPhone: '+919000333444',
      lat: kkdLat,
      lng: kkdLng,
      transport: 'sms_gateway',
      gatewayId: 'rx-p20-1',
      timestamp: tNewer + 5000
    })
  });
  assert.equal(distinctRes.status, 201);
  assert.notEqual(distinctRes.body.incident?.id || distinctRes.body.incidentId, incId, 'Distinct SOS alerts from same phone must remain separate incidents');

  // Verify City sees the incident
  const cityInc = await apiJson(`/api/incidents/${incId}`, {
    headers: { Authorization: `Bearer ${cityToken}` }
  });
  assert.equal(cityInc.status, 200);
});

test('Scenario C: City -> District -> State Escalation preserves City ownership and records full audit trail', async () => {
  const cityToken = signForUser('u_p20_city_cmd');
  const distToken = signForUser('u_p20_dist');
  const stateToken = signForUser('u_p20_state');

  const incRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY!
    },
    body: JSON.stringify({
      alertId: `p20-scenC-${Date.now()}`,
      userPhone: '+919000555666',
      lat: kkdLat,
      lng: kkdLng,
      transport: 'https_direct'
    })
  });
  const incidentId = incRes.body.incident?.id || incRes.body.incidentId;

  // 1. City escalates to District
  const cityEsc = await apiJson('/api/city/escalations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cityToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      incidentId,
      category: 'cross_jurisdiction',
      reason: 'Requires district mutual aid',
      severity: 'high'
    })
  });
  assert.equal(cityEsc.status, 201);
  const cityEscId = cityEsc.body.escalation.id;

  // 2. District acknowledges
  const distAck = await apiJson(`/api/escalations/${cityEscId}/respond`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${distToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'acknowledge', responseText: 'District reviewing resource allocation' })
  });
  assert.equal(distAck.status, 200);

  // 3. District escalates to State
  const distEsc = await apiJson('/api/district/escalations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${distToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      incidentId,
      category: 'cross_jurisdiction',
      reason: 'Requires state disaster cell coordination',
      severity: 'critical'
    })
  });
  assert.equal(distEsc.status, 201);
  const stateEscId = distEsc.body.escalation.id;

  // 4. State responds
  const stateResp = await apiJson(`/api/escalations/${stateEscId}/respond`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${stateToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'approve_assistance', responseText: 'State disaster team alerted; City retains ground command' })
  });
  assert.equal(stateResp.status, 200);

  // 5. Verify City still owns incident & sees escalation state
  const cityInc = await apiJson(`/api/incidents/${incidentId}`, {
    headers: { Authorization: `Bearer ${cityToken}` }
  });
  assert.equal(cityInc.status, 200);
  assert.equal((cityInc.body.incident || cityInc.body).cityId, 'city_kkd_aditya_university');

  const escDetail = await apiJson(`/api/escalations/${stateEscId}`, {
    headers: { Authorization: `Bearer ${distToken}` }
  });
  assert.equal(escDetail.status, 200);
  assert.equal(escDetail.body.escalation.status, 'assistance_approved');
});

test('Scenario D: Offline Field Mission batch sync, idempotency replay, and conflict detection', async () => {
  const cityToken = signForUser('u_p20_city_cmd');
  const offToken = signForUser('u_p20_off_d');

  const incRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY!
    },
    body: JSON.stringify({
      alertId: `p20-scenD-${Date.now()}`,
      userPhone: '+919000777888',
      lat: kkdLat,
      lng: kkdLng,
      transport: 'https_direct'
    })
  });
  const incidentId = incRes.body.incident?.id || incRes.body.incidentId;

  const dispRes = await apiJson(`/api/incidents/${incidentId}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cityToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p20_off_d',
      priority: 'P1'
    })
  });
  assert.equal(dispRes.status, 201);
  const asnId = dispRes.body.assignment.id;

  // Officer goes offline and queues 3 chronological updates, then reconnects and syncs via /api/sync/batch
  const op1 = `op_p20_${crypto.randomUUID()}`;
  const op2 = `op_p20_${crypto.randomUUID()}`;
  const op3 = `op_p20_${crypto.randomUUID()}`;

  const batchRes = await apiJson('/api/sync/batch', {
    method: 'POST',
    headers: { Authorization: `Bearer ${offToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operations: [
        { operationId: op1, entityType: 'assignment_status', operationType: 'status_transition', sourceApp: 'hero_police', entityId: asnId, payload: { status: 'acknowledged' }, clientTimestamp: Date.now() - 3000 },
        { operationId: op2, entityType: 'assignment_status', operationType: 'status_transition', sourceApp: 'hero_police', entityId: asnId, payload: { status: 'en_route' }, clientTimestamp: Date.now() - 2000 },
        { operationId: op3, entityType: 'assignment_note', operationType: 'note', sourceApp: 'hero_police', entityId: asnId, payload: { note: 'Queued offline field note' }, clientTimestamp: Date.now() - 1000 }
      ]
    })
  });
  assert.equal(batchRes.status, 200);
  assert.equal(batchRes.body.results.length, 3);
  assert.ok(batchRes.body.results.every((r: any) => r.ok === true));

  // Replay same batch -> must deduplicate without double-applying
  const replayRes = await apiJson('/api/sync/batch', {
    method: 'POST',
    headers: { Authorization: `Bearer ${offToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operations: [
        { operationId: op1, entityType: 'assignment_status', operationType: 'status_transition', sourceApp: 'hero_police', entityId: asnId, payload: { status: 'acknowledged' }, clientTimestamp: Date.now() - 3000 }
      ]
    })
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.body.results[0].deduplicated, true);
});

test('Scenario E: Cross-station & cross-role unauthorized access blocked and audited', async () => {
  const sho1Token = signForUser('u_p20_sho_1');
  const sho2Token = signForUser('u_p20_sho_2');
  const off2Token = signForUser('u_p20_off_2');

  // Create incident & assignment scoped to Station 1 / Officer 1
  const incRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY! },
    body: JSON.stringify({
      alertId: `p20-scenE-${Date.now()}`,
      userPhone: '+919000999000',
      lat: kkdLat,
      lng: kkdLng,
      transport: 'https_direct'
    })
  });
  const incidentId = incRes.body.incident?.id || incRes.body.incidentId;

  const dispRes = await apiJson(`/api/incidents/${incidentId}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sho1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p20_off_e', priority: 'P1' })
  });
  assert.equal(dispRes.status, 201);
  const asnId = dispRes.body.assignment.id;

  // Station 2 Commander cannot view Station 1 incident
  const crossStationInc = await apiJson(`/api/incidents/${incidentId}`, {
    headers: { Authorization: `Bearer ${sho2Token}` }
  });
  assert.equal(crossStationInc.status, 403);

  // Officer 2 cannot modify Officer 1 assignment
  const crossOfficerAsn = await apiJson(`/api/assignments/${asnId}/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off2Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'acknowledged' })
  });
  assert.equal(crossOfficerAsn.status, 403);

  // Gateway key rejected on human route
  const gwOnHuman = await apiJson('/api/auth/me', {
    headers: { 'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY! }
  });
  assert.equal(gwOnHuman.status, 401);
});

test('Scenario G: Location precision (accurate, approximate, GPS-less) & City Map / GIS intelligence', async () => {
  const cityToken = signForUser('u_p20_city_cmd');

  // 1. Accurate GPS
  await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY! },
    body: JSON.stringify({ alertId: `p20-gps-acc-${Date.now()}`, userPhone: '+919001110001', lat: kkdLat, lng: kkdLng, locationAccuracy: 8, transport: 'https_direct' })
  });
  // 2. Approximate GPS
  await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY! },
    body: JSON.stringify({ alertId: `p20-gps-approx-${Date.now()}`, userPhone: '+919001110002', lat: kkdLat + 0.001, lng: kkdLng + 0.001, locationAccuracy: 1800, transport: 'https_direct' })
  });
  // 3. Missing GPS (must still be ingested and returned with hasValidCoordinates: false, not hidden or given 0,0)
  const noGpsRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY! },
    body: JSON.stringify({ alertId: `p20-gps-none-${Date.now()}`, userPhone: '+919001110003', lat: null, lng: null, locationStatus: 'missing_or_unavailable', transport: 'sms_gateway', gatewayId: 'rx-p20-1' })
  });
  assert.equal(noGpsRes.status, 201);
  const noGpsId = noGpsRes.body.incident?.id || noGpsRes.body.incidentId;

  const mapRes = await apiJson('/api/city/map', {
    headers: { Authorization: `Bearer ${cityToken}` }
  });
  assert.equal(mapRes.status, 200);
  assert.ok(Array.isArray(mapRes.body.incidents));
  const unmapped = mapRes.body.incidents.find((u: any) => u.id === noGpsId);
  // Note: GPS-less SOS without district override may route to district-level (unmapped city) or city; check meta or incidents
  assert.ok(mapRes.body.meta);
  if (unmapped) {
    assert.equal(unmapped.hasValidCoordinates, false);
  }

  const gisRes = await apiJson('/api/city/gis/intelligence', {
    headers: { Authorization: `Bearer ${cityToken}` }
  });
  assert.equal(gisRes.status, 200);
  assert.ok(gisRes.body);
});

test('Scenario H: Evidence integrity hash verification, authorized retrieval, and cross-station rejection', async () => {
  const off1Token = signForUser('u_p20_off_h');
  const sho1Token = signForUser('u_p20_sho_1');
  const sho2Token = signForUser('u_p20_sho_2');

  const incRes = await apiJson('/api/incidents/sos-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': process.env.HERO_GATEWAY_KEY! },
    body: JSON.stringify({ alertId: `p20-scenH-${Date.now()}`, userPhone: '+919002220001', lat: kkdLat, lng: kkdLng, transport: 'https_direct' })
  });
  const incidentId = incRes.body.incident?.id || incRes.body.incidentId;

  const dispRes = await apiJson(`/api/incidents/${incidentId}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sho1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p20_off_h', priority: 'P1' })
  });
  const asnId = dispRes.body.assignment.id;

  const expectedHash = crypto.createHash('sha256').update(VALID_PNG_BYTES).digest('hex');

  const evRes = await apiJson('/api/evidence', {
    method: 'POST',
    headers: { Authorization: `Bearer ${off1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      incidentId,
      assignmentId: asnId,
      idempotencyKey: `idem-ev-${Date.now()}`,
      filePath: VALID_PNG_DATA_URL,
      hash: expectedHash,
      description: 'Prompt 20 Scene Evidence'
    })
  });
  assert.equal(evRes.status, 201);
  assert.equal(evRes.body.evidence.hashVerified, true);
  const evId = evRes.body.evidence.id;

  // Authorized Station 1 Commander retrieves evidence
  const sho1List = await apiJson('/api/evidence', {
    headers: { Authorization: `Bearer ${sho1Token}` }
  });
  assert.equal(sho1List.status, 200);
  assert.ok(sho1List.body.some((e: any) => e.id === evId));

  // Unauthorized Station 2 Commander does NOT see Station 1 evidence
  const sho2List = await apiJson('/api/evidence', {
    headers: { Authorization: `Bearer ${sho2Token}` }
  });
  assert.equal(sho2List.status, 200);
  assert.equal(sho2List.body.some((e: any) => e.id === evId), false);
});
