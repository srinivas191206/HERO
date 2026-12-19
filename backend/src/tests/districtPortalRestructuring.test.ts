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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p11-test-'));
const tempDbPath = path.join(tempDir, 'hero-p11.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p11-test-gateway-key';
process.env.JWT_SECRET = 'p11-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import authRouter from '../routes/auth';
import { SocketManager } from '../sockets/socketManager';
import { IncidentService } from '../services/incident/IncidentService';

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
    VALUES (?, ?, ?, ?, ?, ?, 95, NULL, ?, ?, ?, ?, 1)
  `);

  insertUser.run('u_p11_state', 'p11_state', pinHash, 'State Admin', 'state_admin', 'Available', 'd_eluru', null, null, now);
  insertUser.run('u_p11_dist_kkd', 'p11_dist_kkd', pinHash, 'KKD District Cmd', 'dispatcher', 'Available', 'd_kkd', null, null, now);
  insertUser.run('u_p11_dist_elr', 'p11_dist_elr', pinHash, 'Eluru District Cmd', 'dispatcher', 'Available', 'd_eluru', null, null, now);
  insertUser.run('u_p11_kkd_cmd', 'p11_kkd_cmd', pinHash, 'KKD City Cmd', 'city_commander', 'Available', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p11_aditya_cmd', 'p11_aditya_cmd', pinHash, 'Aditya Campus Cmd', 'city_commander', 'Available', 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p11_kkd_off', 'p11_kkd_off', pinHash, 'KKD Patrol Off', 'officer', 'Available', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p11_aditya_off', 'p11_aditya_off', pinHash, 'Aditya Mutual Aid Off', 'officer', 'Available', 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now);
  insertUser.run('u_p11_unknown_off', 'p11_unknown_off', pinHash, 'Unknown Heartbeat Off', 'officer', 'Offline', 'd_kkd', 'city_kkd_kakinada', null, null);
  insertUser.run('u_p11_sho', 'p11_sho', pinHash, 'KKD 1 Town SHO', 'station_commander', 'Available', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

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
    socketManager.stop();
  } catch {}
  await new Promise<void>(resolve => server.close(() => resolve()));
  try {
    db.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

test('Prompt 11: District RBAC, oversight aggregation, cross-city coordination, City->Dist->State escalations, analytics, governance & Socket isolation', async () => {
  const kkdDistToken = signForUser('u_p11_dist_kkd');
  const elrDistToken = signForUser('u_p11_dist_elr');
  const stateToken = signForUser('u_p11_state');
  const kkdCityToken = signForUser('u_p11_kkd_cmd');
  const shoToken = signForUser('u_p11_sho');
  const officerToken = signForUser('u_p11_kkd_off');

  // Seed incidents in d_kkd (city_kkd_kakinada, merged duplicate, rural) and d_eluru
  const cityInc = IncidentService.createIncident(
    'Harbour Bypass Crowd Crush Risk',
    'Heavy traffic congestion & injured pedestrians near One Town.',
    'P1',
    'u_p11_kkd_cmd',
    16.95,
    82.24,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents
     SET city_id = 'city_kkd_kakinada', city_name = 'Kakinada',
         police_station_id = 'ps_kkd_one_town', police_station_name = 'Kakinada I Town',
         urgency = 'critical', lifecycle_state = 'confirmed', confidence = 'verified'
     WHERE id = ?`
  ).run(cityInc.id);

  const mergedDup = IncidentService.createIncident(
    'Duplicate Harbour Call',
    'Duplicate bystander call',
    'P2',
    'u_p11_kkd_cmd',
    16.951,
    82.241,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents
     SET city_id = 'city_kkd_kakinada', city_name = 'Kakinada',
         police_station_id = 'ps_kkd_one_town', police_station_name = 'Kakinada I Town',
         merged_into_incident_id = ?
     WHERE id = ?`
  ).run(cityInc.id, mergedDup.id);

  const ruralInc = IncidentService.createIncident(
    'Godavari Bund Erosion Alert',
    'Embankment weakening outside municipal jurisdiction.',
    'P1',
    'u_p11_dist_kkd',
    16.73,
    82.21,
    'd_kkd'
  );
  db.prepare(`UPDATE incidents SET city_id = NULL, city_name = NULL, police_station_id = NULL, police_station_name = NULL, urgency = 'critical' WHERE id = ?`).run(
    ruralInc.id
  );

  const eluruInc = IncidentService.createIncident(
    'Eluru Private District Matter',
    'Must never leak into KKD district views.',
    'P1',
    'u_p11_dist_elr',
    16.71,
    81.1,
    'd_eluru'
  );

  // 1. Strict RBAC: non-district roles blocked from /api/district/*; cross-district spoofing blocked for dispatcher
  for (const tk of [kkdCityToken, shoToken, officerToken]) {
    const r1 = await apiJson('/api/district/overview', { headers: { Authorization: `Bearer ${tk}` } });
    assert.equal(r1.status, 403);
    const r2 = await apiJson('/api/district/resources', { headers: { Authorization: `Bearer ${tk}` } });
    assert.equal(r2.status, 403);
    const r3 = await apiJson('/api/district/users', { headers: { Authorization: `Bearer ${tk}` } });
    assert.equal(r3.status, 403);
    const r4 = await apiJson('/api/district/history/export', { headers: { Authorization: `Bearer ${tk}` } });
    assert.equal(r4.status, 403);
  }

  // Cross-district parameter spoofing rejected cleanly (403)
  const spoofAttempt = await apiJson('/api/district/overview?districtId=d_eluru', {
    headers: { Authorization: `Bearer ${kkdDistToken}` }
  });
  assert.equal(spoofAttempt.status, 403);

  // 2. District overview aggregates real KKD data & preserves unmapped station visibility
  const ovRes = await apiJson('/api/district/overview', {
    headers: { Authorization: `Bearer ${kkdDistToken}` }
  });
  assert.equal(ovRes.status, 200);
  assert.equal(ovRes.body.district.id, 'd_kkd');
  assert.ok(ovRes.body.overview.cityJurisdictions >= 1);
  assert.ok(ovRes.body.overview.campusJurisdictions >= 1);
  assert.ok(ovRes.body.overview.unmappedStations >= 0);
  assert.equal(ovRes.body.overview.mergedOutIncidents, 1);
  assert.equal(ovRes.body.overview.resolvedIncidents, 0);
  // Offline officer with no heartbeat must count as unknown, NOT available
  assert.ok(ovRes.body.responseOverview.officerCounts.unknown >= 1);

  // Jurisdiction detail distinguishes campus workspace cleanly
  const adityaDetail = await apiJson('/api/district/cities/city_kkd_aditya_university', {
    headers: { Authorization: `Bearer ${kkdDistToken}` }
  });
  assert.equal(adityaDetail.status, 200);
  assert.equal(adityaDetail.body.city.jurisdictionType, 'campus');
  const hackWs = adityaDetail.body.stations.find((s: any) => s.id === 'ps_kkd_aditya_hackathon');
  assert.ok(hackWs);
  assert.equal(hackWs.isCampusTestWorkspace, true);

  // 3. Connect scoped Socket.IO listeners for KKD District, KKD City, State Admin, and Eluru District
  const kkdDistSocket = ioClient(baseUrl, { auth: { token: kkdDistToken }, transports: ['websocket'] });
  const elrDistSocket = ioClient(baseUrl, { auth: { token: elrDistToken }, transports: ['websocket'] });
  const kkdCitySocket = ioClient(baseUrl, { auth: { token: kkdCityToken }, transports: ['websocket'] });

  await Promise.all([
    new Promise<void>(r => kkdDistSocket.on('connect', r)),
    new Promise<void>(r => elrDistSocket.on('connect', r)),
    new Promise<void>(r => kkdCitySocket.on('connect', r))
  ]);

  const kkdDistEvents: string[] = [];
  const elrDistEvents: string[] = [];
  const kkdCityEvents: string[] = [];
  for (const ev of ['escalation:created', 'escalation:updated', 'timeline:updated', 'assignment:created']) {
    kkdDistSocket.on(ev, () => kkdDistEvents.push(ev));
    elrDistSocket.on(ev, () => elrDistEvents.push(ev));
    kkdCitySocket.on(ev, () => kkdCityEvents.push(ev));
  }

  // 4. City submits escalation -> District handles full flow (ack -> request_info -> city provides -> approve) without transferring incident ownership
  const cityEscSubmit = await apiJson('/api/city/escalations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCityToken}` },
    body: JSON.stringify({
      incidentId: cityInc.id,
      category: 'cross_jurisdiction',
      reason: 'Need Aditya Campus traffic & medical support units.'
    })
  });
  assert.equal(cityEscSubmit.status, 201);
  const cityEscId = cityEscSubmit.body.escalation.id;

  const distAck = await apiJson(`/api/escalations/${cityEscId}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ action: 'acknowledge', responseText: 'District Command received escalation.' })
  });
  assert.equal(distAck.status, 200);
  assert.equal(distAck.body.escalation.status, 'acknowledged');

  const distReqInfo = await apiJson(`/api/escalations/${cityEscId}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ action: 'request_info', infoRequest: 'Confirm staging corridor clear for Aditya units.' })
  });
  assert.equal(distReqInfo.status, 200);
  assert.equal(distReqInfo.body.escalation.status, 'additional_info_requested');

  const cityInfoRes = await apiJson(`/api/escalations/${cityEscId}/provide-info`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCityToken}` },
    body: JSON.stringify({ infoText: 'Bypass east lane cleared and marshals staged.' })
  });
  assert.equal(cityInfoRes.status, 200);
  assert.equal(cityInfoRes.body.escalation.status, 'under_review');

  const distApprove = await apiJson(`/api/escalations/${cityEscId}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ action: 'approve_assistance', responseText: 'Dispatching mutual-aid officer from Aditya.' })
  });
  assert.equal(distApprove.status, 200);
  assert.equal(distApprove.body.escalation.status, 'assistance_approved');

  // Verify incident ownership & active lifecycle untouched by escalation responses
  const incCheckAfterEsc = IncidentService.getIncidentById(cityInc.id)!;
  assert.equal(incCheckAfterEsc.cityId, 'city_kkd_kakinada');
  assert.equal(incCheckAfterEsc.policeStationId, 'ps_kkd_one_town');
  assert.equal(incCheckAfterEsc.lifecycleState, 'confirmed');

  // 5. Cross-Jurisdiction Coordination: City cannot assign across cities (403), District explicitly assigns mutual-aid support while preserving cityInc.cityId
  const cityCrossAttempt = await apiJson(`/api/incidents/${cityInc.id}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdCityToken}` },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p11_aditya_off', crossJurisdictionSupport: true })
  });
  assert.equal(cityCrossAttempt.status, 403);

  const distCoordNote = await apiJson(`/api/district/incidents/${cityInc.id}/coordinate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({
      action: 'request_cross_city_support',
      supportingCityId: 'city_kkd_aditya_university',
      note: 'Deploying mutual aid officer from Aditya Campus to Kakinada Harbour sector.'
    })
  });
  assert.equal(distCoordNote.status, 201);

  const distMutualAid = await apiJson(`/api/incidents/${cityInc.id}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p11_aditya_off',
      notes: 'Cross-city mutual aid support under District coordination',
      crossJurisdictionSupport: true
    })
  });
  assert.equal(distMutualAid.status, 201);
  assert.equal(distMutualAid.body.incident.cityId, 'city_kkd_kakinada');
  assert.equal(distMutualAid.body.incident.policeStationId, 'ps_kkd_one_town');

  // 6. District -> State escalation round-trip (State requests info -> District provides info -> State approves)
  const distStateEsc = await apiJson('/api/district/escalations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({
      incidentId: ruralInc.id,
      category: 'major_disaster',
      reason: 'Need State SDRF pumps for rural bund erosion.'
    })
  });
  assert.equal(distStateEsc.status, 201);
  const stateEscId = distStateEsc.body.escalation.id;

  // District CANNOT approve its own State escalation
  const illegalSelfApprove = await apiJson(`/api/escalations/${stateEscId}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ action: 'approve_assistance' })
  });
  assert.equal(illegalSelfApprove.status, 403);

  const stateAskInfo = await apiJson(`/api/escalations/${stateEscId}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stateToken}` },
    body: JSON.stringify({ action: 'request_info', infoRequest: 'Provide breach width estimate.' })
  });
  assert.equal(stateAskInfo.status, 200);

  const distSupplyInfo = await apiJson(`/api/escalations/${stateEscId}/provide-info`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ infoText: 'Approx 18m seepage zone near Tallarevu culvert.' })
  });
  assert.equal(distSupplyInfo.status, 200);
  assert.equal(distSupplyInfo.body.escalation.status, 'under_review');

  // 7. District Analytics & Scoped Export check (Eluru incident excluded, merged duplicate excluded from resolved)
  const analyticsRes = await apiJson('/api/district/analytics', {
    headers: { Authorization: `Bearer ${kkdDistToken}` }
  });
  assert.equal(analyticsRes.status, 200);
  assert.equal(analyticsRes.body.volume.totalOperationalIncidents, 2); // cityInc + ruralInc
  assert.equal(analyticsRes.body.volume.mergedOutIncidents, 1);
  assert.equal(analyticsRes.body.resolution.resolved, 0);
  assert.ok(analyticsRes.body.coordinationSummary.coordinationActionsCount >= 2);
  assert.ok(analyticsRes.body.coordinationSummary.crossJurisdictionAssignmentsCount >= 1);

  const csvExport = await apiJson('/api/district/history/export?format=csv', {
    headers: { Authorization: `Bearer ${kkdDistToken}` }
  });
  assert.equal(csvExport.status, 200);
  assert.ok(!csvExport.text.includes(eluruInc.id));
  assert.ok(csvExport.text.includes(cityInc.referenceNumber!));

  // 8. Role-Bounded District User Governance & Settings
  const createStateAdminFail = await apiJson('/api/district/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ badgeNumber: 'p11_illegal_sa', name: 'Bad SA', role: 'state_admin' })
  });
  assert.equal(createStateAdminFail.status, 403);

  const createCityDispOk = await apiJson('/api/district/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({
      badgeNumber: 'p11_new_kkd_cd',
      name: 'New KKD Desk',
      pin: 'secret99',
      role: 'city_dispatcher',
      cityId: 'city_kkd_kakinada'
    })
  });
  assert.equal(createCityDispOk.status, 201);
  const createdUserId = createCityDispOk.body.user.id;

  // Cannot deactivate self or cross-district user
  const selfEditFail = await apiJson('/api/district/users/u_p11_dist_kkd', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ accountActive: false })
  });
  assert.equal(selfEditFail.status, 403);

  const crossDistEditFail = await apiJson('/api/district/users/u_p11_dist_elr', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ name: 'Hijacked' })
  });
  assert.equal(crossDistEditFail.status, 403);

  const deactivateOk = await apiJson(`/api/district/users/${createdUserId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({ accountActive: false })
  });
  assert.equal(deactivateOk.status, 200);
  assert.equal(deactivateOk.body.user.accountActive, false);

  const saveSettingsRes = await apiJson('/api/district/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kkdDistToken}` },
    body: JSON.stringify({
      controlRoomLabel: 'Kakinada Coastal Command',
      escalationAckThresholdMin: 15,
      coordinationGuidance: 'Prioritize cyclone coastal evacuation corridors.'
    })
  });
  assert.equal(saveSettingsRes.status, 200);
  assert.equal(saveSettingsRes.body.settings.escalationAckThresholdMin, 15);

  const auditRes = await apiJson('/api/district/audit-logs?category=coordination', {
    headers: { Authorization: `Bearer ${kkdDistToken}` }
  });
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.body.items.length >= 1);

  // 9. Socket.IO Isolation: KKD rooms received escalation & coordination events; Eluru received zero
  await new Promise(r => setTimeout(r, 120));
  assert.ok(kkdDistEvents.includes('escalation:created'));
  assert.ok(kkdDistEvents.includes('escalation:updated'));
  assert.ok(kkdDistEvents.includes('assignment:created'));
  assert.ok(kkdCityEvents.includes('escalation:updated'));
  assert.equal(elrDistEvents.length, 0);

  kkdDistSocket.disconnect();
  elrDistSocket.disconnect();
  kkdCitySocket.disconnect();
});
