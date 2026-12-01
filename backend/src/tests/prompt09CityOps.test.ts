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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p09-test-'));
const tempDbPath = path.join(tempDir, 'hero-p09.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p09-test-gateway-key';
process.env.JWT_SECRET = 'p09-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import authRouter from '../routes/auth';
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

async function apiJson(route: string, options: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${route}`, options);
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, text, headers: res.headers };
}

before(async () => {
  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();
  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
    VALUES (?, ?, ?, ?, ?, 'Available', 90, NULL, ?, ?, ?, ?, 1)
  `);

  insertUser.run('u_p09_kkd_cmd', 'p09_kkd_cmd', pinHash, 'KKD City Commander', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p09_kkd_disp', 'p09_kkd_disp', pinHash, 'KKD City Dispatcher', 'city_dispatcher', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p09_kkd_off', 'p09_kkd_off', pinHash, 'KKD Patrol Officer', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p09_aditya_cmd', 'p09_aditya_cmd', pinHash, 'Aditya Campus Cmdr', 'city_commander', 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p09_dist_kkd', 'p09_dist_kkd', pinHash, 'KKD District Dispatcher', 'dispatcher', 'd_kkd', null, null, now);

  const app = express();
  app.use(express.json());
  server = http.createServer(app);
  socketManager = new SocketManager(server);
  app.set('socketManager', socketManager);
  app.use('/api/auth', authRouter);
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

test('Prompt 09: Escalations, attention thresholds, incident history, analytics timing metrics, scoped exports & city administration', async () => {
  const kkdCmdToken = signForUser('u_p09_kkd_cmd');
  const kkdDispToken = signForUser('u_p09_kkd_disp');
  const kkdOffToken = signForUser('u_p09_kkd_off');
  const adityaCmdToken = signForUser('u_p09_aditya_cmd');
  const distKkdToken = signForUser('u_p09_dist_kkd');

  // Create incidents in KKD and Aditya
  const kkdMain = IncidentService.createIncident(
    'Multi-junction Road Flood & Medical Rescue',
    'Heavy inundation blocking ambulances near Port Road.',
    'P1',
    'u_p09_kkd_cmd',
    16.9604,
    82.2381,
    'd_kkd'
  );
  // Set backdated timestamp (30 min ago) so threshold flag test is deterministic
  const thirtyMinAgo = Date.now() - 30 * 60_000;
  db.prepare(
    `UPDATE incidents SET city_id = 'city_kkd_kakinada', police_station_id = 'ps_kkd_one_town', police_station_name = 'Kakinada One Town Police Station', category = 'disaster_rescue', urgency = 'critical', lifecycle_state = 'confirmed', confidence = 'verified', timestamp = ? WHERE id = ?`
  ).run(thirtyMinAgo, kkdMain.id);

  // Assign KKD officer to kkdMain BEFORE escalation to verify assignment & incident remain intact
  const preAsn = DispatchService.createAssignment({
    incidentId: kkdMain.id,
    assigneeType: 'officer',
    assigneeId: 'u_p09_kkd_off',
    assignedBy: 'u_p09_kkd_cmd',
    priority: 'P1'
  });

  // Create a resolved incident WITH completed assignment (to verify assignment completion !== incident resolution and verify timing stats)
  const kkdResolved = IncidentService.createIncident(
    'Cleared Harbour Road Accident',
    'Traffic cleared after tow',
    'P2',
    'u_p09_kkd_cmd',
    16.95,
    82.24,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents SET city_id = 'city_kkd_kakinada', police_station_id = 'ps_kkd_two_town', category = 'traffic_accident', urgency = 'high', lifecycle_state = 'resolved', status = 'Resolved', confidence = 'verified', timestamp = ?, operator_acknowledged_at = ?, resolved_at = ? WHERE id = ?`
  ).run(thirtyMinAgo, thirtyMinAgo + 120_000, thirtyMinAgo + 600_000, kkdResolved.id);

  // Create a merged-out duplicate incident in KKD (must be excluded from operational resolved counts!)
  const kkdDup = IncidentService.createIncident(
    'Duplicate Flood Ping',
    'Same Port Road flood duplicate',
    'P2',
    'u_p09_kkd_cmd',
    16.9605,
    82.2382,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents SET city_id = 'city_kkd_kakinada', police_station_id = 'ps_kkd_one_town', status = 'Closed', lifecycle_state = 'closed', merged_into_incident_id = ? WHERE id = ?`
  ).run(kkdMain.id, kkdDup.id);

  // Create an Aditya incident (must never leak into KKD history/analytics/exports)
  const adityaInc = IncidentService.createIncident(
    'Campus Hostel Fire Drill Check',
    'Isolated Aditya campus record',
    'P3',
    'u_p09_aditya_cmd',
    17.089,
    82.067,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents SET city_id = 'city_kkd_aditya_university', police_station_id = 'ps_kkd_aditya_hackathon' WHERE id = ?`
  ).run(adityaInc.id);

  // 1. Attention candidates BEFORE threshold configuration: no fake ack_delay_exceeded emitted
  const initialEscView = await apiJson('/api/city/escalations', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(initialEscView.status, 200);
  assert.equal(initialEscView.body.thresholdPolicy.thresholdsConfigured, false);
  const candBefore = initialEscView.body.attentionCandidates.find((c: any) => c.incidentId === kkdMain.id);
  assert.ok(candBefore);
  assert.ok(candBefore.indicators.some((i: any) => i.code === 'critical_unacknowledged'));
  assert.ok(!candBefore.indicators.some((i: any) => i.code === 'ack_delay_exceeded'), 'Unconfigured threshold must not fabricate delay flags');

  // 2. City Operational Settings + Read-Only Boundary Protections
  const immutableOverrideAttempt = await apiJson('/api/city/settings', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ districtId: 'd_eluru' })
  });
  assert.equal(immutableOverrideAttempt.status, 403, 'City Commander cannot alter parent District ID');

  const dispSettingsAttempt = await apiJson('/api/city/settings', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ackDelayThresholdMin: 10 })
  });
  assert.equal(dispSettingsAttempt.status, 403, 'City Dispatcher cannot mutate city operational settings');

  // Connect isolated sockets for KKD vs Aditya BEFORE mutations
  const kkdSock = ioClient(baseUrl, { auth: { token: kkdCmdToken }, transports: ['websocket'], reconnection: false });
  const adityaSock = ioClient(baseUrl, { auth: { token: adityaCmdToken }, transports: ['websocket'], reconnection: false });
  try {
    await Promise.all([
      new Promise<void>((res, rej) => {
        kkdSock.once('connect', () => res());
        kkdSock.once('connect_error', rej);
      }),
      new Promise<void>((res, rej) => {
        adityaSock.once('connect', () => res());
        adityaSock.once('connect_error', rej);
      })
    ]);
    const kkdEvents: string[] = [];
    const adityaEvents: string[] = [];
    for (const ev of ['escalation:created', 'escalation:updated', 'city:settings_updated', 'city:users_updated']) {
      kkdSock.on(ev, () => kkdEvents.push(ev));
      adityaSock.on(ev, () => adityaEvents.push(ev));
    }

    const validSettingsUpdate = await apiJson('/api/city/settings', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        controlRoomLabel: 'Kakinada Urban Control Desk',
        contactPhone: '+91-884-2300100',
        ackDelayThresholdMin: 10
      })
    });
    assert.equal(validSettingsUpdate.status, 200);
    assert.equal(validSettingsUpdate.body.settings.ackDelayThresholdMin, 10);

    // Now configured threshold flags overdue critical unacknowledged incident honestly
    const afterThreshView = await apiJson('/api/city/escalations', {
      headers: { Authorization: `Bearer ${kkdDispToken}` }
    });
    const candAfter = afterThreshView.body.attentionCandidates.find((c: any) => c.incidentId === kkdMain.id);
    assert.ok(candAfter.indicators.some((i: any) => i.code === 'ack_delay_exceeded'));

    // Operator dismiss/defer decision is recorded cleanly on timeline
    const deferRes = await apiJson('/api/city/escalations/decisions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        incidentId: kkdMain.id,
        indicatorCode: 'ack_delay_exceeded',
        decision: 'deferred',
        reason: 'Port control briefing underway',
        deferMinutes: 30
      })
    });
    assert.equal(deferRes.status, 201);

    // 3. Escalation submission RBAC, Cross-City guards, Authoritative District resolution, & Incident Preservation
    const offEscAttempt = await apiJson('/api/city/escalations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdOffToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ incidentId: kkdMain.id, category: 'capacity_exceeded', reason: 'Officer test' })
    });
    assert.equal(offEscAttempt.status, 403);

    const crossCityEscAttempt = await apiJson('/api/city/escalations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adityaCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ incidentId: kkdMain.id, category: 'capacity_exceeded', reason: 'Cross city test' })
    });
    assert.equal(crossCityEscAttempt.status, 403);

    const submitEscRes = await apiJson('/api/city/escalations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        incidentId: kkdMain.id,
        category: 'major_disaster',
        reason: 'Port Road flood requires NDRF & District flood pump units',
        supportingNotes: 'KKD One Town unit holding perimeter',
        relatedIncidentIds: [kkdResolved.id]
      })
    });
    assert.equal(submitEscRes.status, 201);
    const esc = submitEscRes.body.escalation;
    assert.equal(esc.districtId, 'd_kkd');
    assert.equal(esc.cityId, 'city_kkd_kakinada');
    assert.equal(esc.status, 'submitted');
    assert.equal(esc.acknowledgedAt, null, 'Must remain unacknowledged until parent District responds');

    // Escalation MUST NOT close, resolve, or drop City ownership / active assignment!
    const incAfterEsc = submitEscRes.body.incident;
    assert.equal(incAfterEsc.cityId, 'city_kkd_kakinada');
    assert.equal(incAfterEsc.lifecycleState, 'dispatched');
    assert.notEqual(incAfterEsc.status, 'Closed');
    assert.notEqual(incAfterEsc.status, 'Resolved');
    const stillActiveAsn = DispatchService.getAssignmentById(preAsn.id);
    assert.equal(stillActiveAsn?.status, 'assigned', 'Existing dispatch assignment must stay active after escalation');

    // City Commander cannot fake District acknowledgement
    const citySelfAckAttempt = await apiJson(`/api/escalations/${esc.id}/respond`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'acknowledge' })
    });
    assert.equal(citySelfAckAttempt.status, 403);

    // Parent District Dispatcher CAN request info & acknowledge
    const distReqInfoRes = await apiJson(`/api/escalations/${esc.id}/respond`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${distKkdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'request_info', infoRequest: 'Confirm water depth at Port Road bridge' })
    });
    assert.equal(distReqInfoRes.status, 200);
    assert.equal(distReqInfoRes.body.escalation.status, 'additional_info_requested');
    assert.ok(distReqInfoRes.body.escalation.acknowledgedAt > 0);

    const cityProvideInfoRes = await apiJson(`/api/escalations/${esc.id}/provide-info`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ infoText: 'Water depth 3.5 ft across 400m stretch.' })
    });
    assert.equal(cityProvideInfoRes.status, 200);
    assert.equal(cityProvideInfoRes.body.escalation.status, 'under_review');
    assert.equal(cityProvideInfoRes.body.escalation.additionalInfoProvided, 'Water depth 3.5 ft across 400m stretch.');

    // 4. Incident History, Merged-Out visibility, Workspace Details, Analytics & Export
    const historyRes = await apiJson('/api/incidents?enriched=true&view=all&escalationStatus=escalated', {
      headers: { Authorization: `Bearer ${kkdDispToken}` }
    });
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.body.total, 1);
    assert.equal(historyRes.body.items[0].id, kkdMain.id);
    assert.equal(historyRes.body.items[0].latestEscalationStatus, 'under_review');

    const mergedRes = await apiJson('/api/incidents?enriched=true&view=merged', {
      headers: { Authorization: `Bearer ${kkdDispToken}` }
    });
    assert.equal(mergedRes.status, 200);
    assert.ok(mergedRes.body.items.some((i: any) => i.id === kkdDup.id && i.mergedIntoIncidentId === kkdMain.id));

    const detailRes = await apiJson(`/api/incidents/${kkdMain.id}`, {
      headers: { Authorization: `Bearer ${kkdDispToken}` }
    });
    assert.equal(detailRes.status, 200);
    assert.ok(Array.isArray(detailRes.body.escalations) && detailRes.body.escalations.length === 1);

    const analyticsRes = await apiJson('/api/city/analytics', {
      headers: { Authorization: `Bearer ${kkdDispToken}` }
    });
    assert.equal(analyticsRes.status, 200);
    assert.equal(analyticsRes.body.volume.totalOperationalIncidents, 2, 'Must exclude mergedOut duplicate and Aditya incident');
    assert.equal(analyticsRes.body.resolution.mergedOut, 1);
    assert.equal(analyticsRes.body.resolution.resolved, 1);
    assert.equal(analyticsRes.body.escalations.submitted, 1);
    assert.equal(analyticsRes.body.escalations.acknowledged, 1);
    const ackMetric = analyticsRes.body.timingMetrics.find((m: any) => m.key === 'eventReceiptToAck');
    assert.equal(ackMetric.sampleCount, 1);
    assert.equal(ackMetric.missingCount, 1);
    assert.equal(ackMetric.meanMs, 120_000);
    const enRouteMetric = analyticsRes.body.timingMetrics.find((m: any) => m.key === 'assignmentCreationToEnRoute');
    assert.equal(enRouteMetric.status, 'insufficient_data');
    assert.equal(enRouteMetric.meanMs, null);

    // Scoped Export (unauthenticated 401, officer 403, city CSV strict scoping)
    const unauthExport = await apiJson('/api/city/history/export?format=csv');
    assert.equal(unauthExport.status, 401);
    const offExport = await apiJson('/api/city/history/export?format=csv', {
      headers: { Authorization: `Bearer ${kkdOffToken}` }
    });
    assert.equal(offExport.status, 403);
    const csvExport = await apiJson('/api/city/history/export?format=csv', {
      headers: { Authorization: `Bearer ${kkdDispToken}` }
    });
    assert.equal(csvExport.status, 200);
    assert.ok(csvExport.text.includes(kkdMain.id));
    assert.ok(!csvExport.text.includes(adityaInc.id), 'KKD export must never contain Aditya incidents');
    assert.ok(!csvExport.text.includes('pin_hash'));

    // 5. City User Provisioning Hierarchy, Deactivation Login Enforcement & Immutable Audit Logs
    const forbiddenHighRoleRes = await apiJson('/api/city/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ badgeNumber: 'hack_state', name: 'Illegal State', pin: '1234', role: 'state_admin' })
    });
    assert.equal(forbiddenHighRoleRes.status, 403);

    const forbiddenPeerCmdRes = await apiJson('/api/city/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ badgeNumber: 'peer_cmd', name: 'Peer Cmd', pin: '1234', role: 'city_commander' })
    });
    assert.equal(forbiddenPeerCmdRes.status, 403);

    const createCityDispRes = await apiJson('/api/city/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        badgeNumber: 'kkd_new_disp_p09',
        name: 'New KKD Desk',
        pin: '4567',
        role: 'city_dispatcher'
      })
    });
    assert.equal(createCityDispRes.status, 201);
    const createdUser = createCityDispRes.body.user;
    assert.equal(createdUser.cityId, 'city_kkd_kakinada');
    assert.equal(createdUser.pin_hash, undefined);

    // Deactivate newly provisioned user and verify login is blocked cleanly with 403
    const deactivateRes = await apiJson(`/api/city/users/${createdUser.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountActive: false })
    });
    assert.equal(deactivateRes.status, 200);
    assert.equal(deactivateRes.body.user.accountActive, false);

    const blockedLoginRes = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ badgeNumber: 'kkd_new_disp_p09', pin: '4567' })
    });
    assert.equal(blockedLoginRes.status, 403);

    // City Audit Logs: City Commander reads scoped logs; City Dispatcher denied; no Aditya logs leak
    const dispAuditAttempt = await apiJson('/api/city/audit-logs', {
      headers: { Authorization: `Bearer ${kkdDispToken}` }
    });
    assert.equal(dispAuditAttempt.status, 403);

    const cmdAuditRes = await apiJson('/api/city/audit-logs', {
      headers: { Authorization: `Bearer ${kkdCmdToken}` }
    });
    assert.equal(cmdAuditRes.status, 200);
    assert.equal(cmdAuditRes.body.immutable, true);
    assert.ok(cmdAuditRes.body.items.some((a: any) => a.category === 'user_admin'));
    assert.ok(cmdAuditRes.body.items.some((a: any) => a.category === 'escalation'));
    assert.ok(cmdAuditRes.body.items.some((a: any) => a.category === 'settings'));
    assert.ok(!cmdAuditRes.body.items.some((a: any) => a.cityId === 'city_kkd_aditya_university'));

    // Socket isolation verification
    await new Promise(r => setTimeout(r, 150));
    assert.ok(kkdEvents.includes('escalation:created'));
    assert.ok(kkdEvents.includes('escalation:updated'));
    assert.ok(kkdEvents.includes('city:settings_updated'));
    assert.ok(kkdEvents.includes('city:users_updated'));
    assert.equal(adityaEvents.length, 0, 'Aditya socket must NEVER receive Kakinada Prompt 09 broadcasts');
  } finally {
    kkdSock.disconnect();
    adityaSock.disconnect();
  }
});
