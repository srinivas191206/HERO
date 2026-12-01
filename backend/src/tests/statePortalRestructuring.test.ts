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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p10-test-'));
const tempDbPath = path.join(tempDir, 'hero-p10.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p10-test-gateway-key';
process.env.JWT_SECRET = 'p10-test-jwt-secret';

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
  return { status: res.status, body, text };
}

before(async () => {
  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();
  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users
      (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
    VALUES (?, ?, ?, ?, ?, ?, 90, NULL, ?, ?, ?, ?, 1)
  `);

  insertUser.run('u_p10_state', 'p10_state', pinHash, 'State Admin HQ', 'state_admin', 'Available', 'd_eluru', null, null, now);
  insertUser.run('u_p10_dist_kkd', 'p10_dist_kkd', pinHash, 'KKD District Disp', 'dispatcher', 'Available', 'd_kkd', null, null, now);
  insertUser.run('u_p10_dist_elr', 'p10_dist_elr', pinHash, 'Eluru District Disp', 'dispatcher', 'Available', 'd_eluru', null, null, now);
  insertUser.run('u_p10_kkd_cmd', 'p10_kkd_cmd', pinHash, 'KKD City Cmdr', 'city_commander', 'Available', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p10_kkd_off', 'p10_kkd_off', pinHash, 'KKD Officer', 'officer', 'Available', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p10_kkd_rural_off', 'p10_kkd_rural_off', pinHash, 'KKD Rural Officer', 'officer', 'Available', 'd_kkd', null, null, now);
  // Officer with status Unknown/Offline & NO heartbeat — must count as unknown, NOT available
  insertUser.run('u_p10_elr_unknown', 'p10_elr_unknown', pinHash, 'Eluru NoHeartbeat Off', 'officer', 'Offline', 'd_eluru', null, null, null);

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

test('Prompt 10: State Portal RBAC, oversight aggregation, District->State escalation without ownership transfer, City escalation compatibility & Socket isolation', async () => {
  const stateToken = signForUser('u_p10_state');
  const kkdDispToken = signForUser('u_p10_dist_kkd');
  const elrDispToken = signForUser('u_p10_dist_elr');
  const kkdCmdToken = signForUser('u_p10_kkd_cmd');
  const kkdOffToken = signForUser('u_p10_kkd_off');

  // Seed operational records across two districts (rural unmapped cityId=null in KKD + KKD city + Eluru resolved + merged)
  const kkdRuralIncident = IncidentService.createIncident(
    'Coastal Cyclone Breached Embankment',
    'Major flooding cutting off Tallarevu Mandal road.',
    'P1',
    'u_p10_dist_kkd',
    16.735,
    82.225,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents SET city_id = NULL, city_name = NULL, category = 'disaster_flood', urgency = 'critical', lifecycle_state = 'confirmed', confidence = 'verified' WHERE id = ?`
  ).run(kkdRuralIncident.id);

  // Attach an active rural assignment in KKD so we can confirm State escalation preserves both assignment & city_id=null
  const kkdAsn = DispatchService.createAssignment({
    incidentId: kkdRuralIncident.id,
    assigneeType: 'officer',
    assigneeId: 'u_p10_kkd_rural_off',
    assignedBy: 'u_p10_dist_kkd',
    priority: 'P1'
  });

  const elrResolved = IncidentService.createIncident(
    'Eluru Highway Clearance',
    'Cleared obstacle',
    'P2',
    'u_p10_dist_elr',
    16.71,
    81.1,
    'd_eluru'
  );
  const now = Date.now();
  db.prepare(
    `UPDATE incidents SET status = 'Resolved', lifecycle_state = 'resolved', resolved_at = ?, timestamp = ? WHERE id = ?`
  ).run(now, now - 180_000, elrResolved.id);

  // Merged duplicate in Eluru (must NOT inflate operational resolved counts)
  const elrDup = IncidentService.createIncident(
    'Eluru Duplicate Ping',
    'Same highway report',
    'P3',
    'u_p10_dist_elr',
    16.7101,
    81.1001,
    'd_eluru'
  );
  db.prepare(
    `UPDATE incidents SET status = 'Closed', lifecycle_state = 'closed', merged_into_incident_id = ? WHERE id = ?`
  ).run(elrResolved.id, elrDup.id);

  // 1. State-only endpoints strictly reject non-state roles (403)
  for (const endpoint of [
    '/api/state/command-summary',
    '/api/state/districts/d_kkd',
    '/api/state/analytics',
    '/api/state/resources',
    '/api/state/users',
    '/api/state/audit-logs'
  ]) {
    for (const nonStateTok of [kkdDispToken, kkdCmdToken, kkdOffToken]) {
      const r = await apiJson(endpoint, { headers: { Authorization: `Bearer ${nonStateTok}` } });
      assert.equal(r.status, 403, `Expected 403 for non-state role on ${endpoint}`);
    }
  }

  // 2. Socket.IO room isolation for state_admins vs District rooms
  const stateSock = ioClient(baseUrl, { auth: { token: stateToken }, transports: ['websocket'], reconnection: false });
  const kkdSock = ioClient(baseUrl, { auth: { token: kkdDispToken }, transports: ['websocket'], reconnection: false });
  const elrSock = ioClient(baseUrl, { auth: { token: elrDispToken }, transports: ['websocket'], reconnection: false });

  try {
    await Promise.all([
      new Promise<void>((res, rej) => {
        stateSock.once('connect', () => res());
        stateSock.once('connect_error', rej);
      }),
      new Promise<void>((res, rej) => {
        kkdSock.once('connect', () => res());
        kkdSock.once('connect_error', rej);
      }),
      new Promise<void>((res, rej) => {
        elrSock.once('connect', () => res());
        elrSock.once('connect_error', rej);
      })
    ]);

    const stateEvents: string[] = [];
    const kkdEvents: string[] = [];
    const elrEvents: string[] = [];
    for (const ev of ['escalation:created', 'escalation:updated']) {
      stateSock.on(ev, () => stateEvents.push(ev));
      kkdSock.on(ev, () => kkdEvents.push(ev));
      elrSock.on(ev, () => elrEvents.push(ev));
    }

    // 3. Cross-district submission rejected (Eluru dispatcher cannot escalate KKD incident)
    const crossDistSubmit = await apiJson('/api/district/escalations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${elrDispToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        incidentId: kkdRuralIncident.id,
        category: 'major_disaster',
        reason: 'Cross district attempt'
      })
    });
    assert.equal(crossDistSubmit.status, 403);

    // KKD District submits District->State escalation for rural (cityId=null) incident
    const distEscRes = await apiJson('/api/district/escalations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        incidentId: kkdRuralIncident.id,
        category: 'major_disaster',
        reason: 'Requires NDRF boats & State reserve battalion for embankment breach',
        supportingNotes: 'District QRT already deployed at approach road'
      })
    });
    assert.equal(distEscRes.status, 201);
    const stateEsc = distEscRes.body.escalation;
    assert.equal(stateEsc.authorityLevel, 'state');
    assert.equal(stateEsc.districtId, 'd_kkd');
    assert.equal(stateEsc.cityId, null);
    assert.equal(stateEsc.status, 'submitted');

    // District dispatcher CANNOT self-acknowledge their own District->State escalation
    const distSelfAck = await apiJson(`/api/escalations/${stateEsc.id}/respond`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'acknowledge' })
    });
    assert.equal(distSelfAck.status, 403);

    // State Admin acknowledges, requests info, originating District replies, State approves assistance
    const stateReqInfo = await apiJson(`/api/escalations/${stateEsc.id}/respond`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${stateToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'request_info',
        infoRequest: 'Specify boat staging coordinates and bridge clearance'
      })
    });
    assert.equal(stateReqInfo.status, 200);
    assert.equal(stateReqInfo.body.escalation.status, 'additional_info_requested');

    const distProvideInfo = await apiJson(`/api/escalations/${stateEsc.id}/provide-info`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ infoText: 'Staging at Tallarevu Canal Lock Gate; 200 families stranded.' })
    });
    assert.equal(distProvideInfo.status, 200);
    assert.equal(distProvideInfo.body.escalation.status, 'under_review');

    const stateApprove = await apiJson(`/api/escalations/${stateEsc.id}/respond`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${stateToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'approve_assistance',
        responseText: 'State SDRF Company-3 deployed under Kakinada District operational coordination.'
      })
    });
    assert.equal(stateApprove.status, 200);
    assert.equal(stateApprove.body.escalation.status, 'assistance_approved');

    // Mandatory Integrity Rule: State actions do NOT transfer ownership or close incident or cancel KKD assignment!
    const incAfter = IncidentService.getIncidentById(kkdRuralIncident.id);
    assert.equal(incAfter?.districtId, 'd_kkd');
    assert.equal(incAfter?.lifecycleState, 'dispatched');
    assert.notEqual(incAfter?.status, 'Closed');
    assert.notEqual(incAfter?.status, 'Resolved');
    const asnAfter = DispatchService.getAssignmentById(kkdAsn.id);
    assert.equal(asnAfter?.status, 'assigned');

    // Originating District retains full visibility of State escalation & response
    const kkdEscList = await apiJson('/api/state/escalations', {
      headers: { Authorization: `Bearer ${kkdDispToken}` }
    });
    assert.equal(kkdEscList.status, 200);
    assert.ok(kkdEscList.body.items.some((e: any) => e.id === stateEsc.id && e.status === 'assistance_approved'));

    // City-to-District escalation compatibility remains intact alongside State escalations
    const kkdCityInc = IncidentService.createIncident(
      'City Market Fire Incident',
      'Market lane electrical fire',
      'P1',
      'u_p10_kkd_cmd',
      16.9604,
      82.2381,
      'd_kkd'
    );
    db.prepare(
      `UPDATE incidents SET city_id = 'city_kkd_kakinada', police_station_id = 'ps_kkd_one_town' WHERE id = ?`
    ).run(kkdCityInc.id);
    const cityEscRes = await apiJson('/api/city/escalations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        incidentId: kkdCityInc.id,
        category: 'capacity_exceeded',
        reason: 'Need extra fire tender from KKD district'
      })
    });
    assert.equal(cityEscRes.status, 201);
    assert.equal(cityEscRes.body.escalation.authorityLevel, 'district');

    // 4. State Overview, District Oversight Detail, Statewide Analytics, Resources & Governance
    const summaryRes = await apiJson('/api/state/command-summary', {
      headers: { Authorization: `Bearer ${stateToken}` }
    });
    assert.equal(summaryRes.status, 200);
    assert.ok(summaryRes.body.overview.totalDistricts >= 2);
    assert.ok(summaryRes.body.overview.totalStations >= 1088);
    assert.ok(summaryRes.body.overview.unmappedStations > 0);
    assert.equal(summaryRes.body.overview.activeStateEscalations, 1);
    assert.equal(summaryRes.body.overview.activeCityEscalations, 1);

    const kkdDetailRes = await apiJson('/api/state/districts/d_kkd', {
      headers: { Authorization: `Bearer ${stateToken}` }
    });
    assert.equal(kkdDetailRes.status, 200);
    assert.equal(kkdDetailRes.body.readOnlyOversight, true);
    assert.ok(kkdDetailRes.body.cities.some((c: any) => c.id === 'city_kkd_kakinada'));

    const analyticsRes = await apiJson('/api/state/analytics', {
      headers: { Authorization: `Bearer ${stateToken}` }
    });
    assert.equal(analyticsRes.status, 200);
    assert.equal(analyticsRes.body.resolution.mergedOut, 1);
    assert.equal(analyticsRes.body.resolution.resolved, 1);
    assert.equal(analyticsRes.body.volume.totalOperationalIncidents, 3, 'Merged duplicate must be excluded from operational total');
    assert.ok(analyticsRes.body.districtBreakdown.length >= 2);

    const resourcesRes = await apiJson('/api/state/resources', {
      headers: { Authorization: `Bearer ${stateToken}` }
    });
    assert.equal(resourcesRes.status, 200);
    assert.ok(resourcesRes.body.totals.officersUnknown >= 1, 'Offline officer without heartbeat must stay unknown, never assumed available');

    // State Governance: cannot self-deactivate or promote to state_admin; valid role/active change audited
    const selfDeactivate = await apiJson('/api/state/users/u_p10_state', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${stateToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountActive: false })
    });
    assert.equal(selfDeactivate.status, 403);

    const promoteState = await apiJson('/api/state/users/u_p10_dist_elr', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${stateToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'state_admin' })
    });
    assert.equal(promoteState.status, 403);

    const validGovEdit = await apiJson('/api/state/users/u_p10_kkd_off', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${stateToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'KKD Officer Updated' })
    });
    assert.equal(validGovEdit.status, 200);

    const auditRes = await apiJson('/api/state/audit-logs?districtId=d_kkd', {
      headers: { Authorization: `Bearer ${stateToken}` }
    });
    assert.equal(auditRes.status, 200);
    assert.equal(auditRes.body.immutable, true);
    assert.ok(auditRes.body.items.some((a: any) => a.category === 'user_admin'));

    await new Promise(r => setTimeout(r, 150));
    assert.ok(stateEvents.includes('escalation:created'));
    assert.ok(stateEvents.includes('escalation:updated'));
    assert.ok(kkdEvents.includes('escalation:created'));
    assert.ok(kkdEvents.includes('escalation:updated'));
    assert.equal(elrEvents.length, 0, 'Eluru district socket must NOT receive Kakinada escalation broadcasts');
  } finally {
    stateSock.disconnect();
    kkdSock.disconnect();
    elrSock.disconnect();
  }
});
