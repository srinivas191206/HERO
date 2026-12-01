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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p08-test-'));
const tempDbPath = path.join(tempDir, 'hero-p08.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p08-test-gateway-key';
process.env.JWT_SECRET = 'p08-test-jwt-secret';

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

before(async () => {
  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();

  const insertTeam = db.prepare(`
    INSERT OR REPLACE INTO teams (id, name, description, color, district_id, city_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertTeam.run('team_p08_kkd', 'KKD Rapid Strike Team', 'Kakinada city QRT', '#0284c7', 'd_kkd', 'city_kkd_kakinada');
  insertTeam.run('team_p08_aditya', 'Aditya Campus Guard', 'Campus patrol team', '#4f46e5', 'd_kkd', 'city_kkd_aditya_university');

  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, ?, 92, ?, ?, ?, ?, ?)
  `);

  insertUser.run('u_p08_kkd_cmd', 'p08_kkd_cmd', pinHash, 'KKD City Commander', 'city_commander', 'Available', null, 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p08_kkd_disp', 'p08_kkd_disp', pinHash, 'KKD City Dispatcher', 'city_dispatcher', 'Available', null, 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p08_aditya_cmd', 'p08_aditya_cmd', pinHash, 'Aditya Campus Cmdr', 'city_commander', 'Available', null, 'd_kkd', 'city_kkd_aditya_university', null, now);

  insertUser.run('u_p08_kkd_off1', 'p08_kkd_off1', pinHash, 'Insp. Ravi KKD', 'officer', 'Available', 'team_p08_kkd', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p08_kkd_off2', 'p08_kkd_off2', pinHash, 'SI Meena KKD', 'officer', 'Patrolling', 'team_p08_kkd', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now);
  insertUser.run('u_p08_kkd_offline', 'p08_kkd_offline', pinHash, 'HC Offline KKD', 'officer', 'Offline', 'team_p08_kkd', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p08_aditya_off1', 'p08_aditya_off1', pinHash, 'ASI Aditya Patrol', 'officer', 'Available', 'team_p08_aditya', 'd_kkd', 'city_kkd_aditya_university', 'ps_kkd_aditya_hackathon', now);

  // Seed a supporting hospital (non-dispatchable as police unit) AND a police unit facility for unit tests
  const insertFacility = db.prepare(`
    INSERT OR REPLACE INTO facilities
      (id, district_id, city_id, police_station_id, category, sub_type, name, status, total_capacity, available_count, personnel_count, contact_no, address, lat, lng, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertFacility.run(
    'fac_p08_hosp_kkd',
    'd_kkd',
    'city_kkd_kakinada',
    'ps_kkd_one_town',
    'medical',
    'General Hospital',
    'Kakinada GGH Trauma Ward',
    'available',
    120,
    45,
    30,
    '0884-2370000',
    'Hospital Road, Kakinada',
    16.9791,
    82.2389,
    now
  );
  insertFacility.run(
    'fac_p08_unit_kkd',
    'd_kkd',
    'city_kkd_kakinada',
    'ps_kkd_one_town',
    'police',
    'Mobile Interceptor',
    'KKD Blue Colt Mobile-04',
    'available',
    2,
    2,
    4,
    '100',
    'Main Road Beat, Kakinada',
    16.9604,
    82.2381,
    now
  );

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

test('Prompt 08: city resources directory, RBAC/scope guards, dispatch eligibility, lifecycle progress, multi-assignment availability & controlled reassignment', async () => {
  const kkdCmdToken = signForUser('u_p08_kkd_cmd');
  const kkdDispToken = signForUser('u_p08_kkd_disp');
  const adityaCmdToken = signForUser('u_p08_aditya_cmd');
  const off1Token = signForUser('u_p08_kkd_off1');
  const off2Token = signForUser('u_p08_kkd_off2');

  // 1. City Resources Directory scope & non-dispatchable medical differentiation
  const kkdDirRes = await apiJson('/api/city/resources', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(kkdDirRes.status, 200);
  assert.ok(kkdDirRes.body.officers.some((o: any) => o.id === 'u_p08_kkd_off1' && o.availability === 'available'));
  assert.ok(kkdDirRes.body.officers.some((o: any) => o.id === 'u_p08_kkd_offline' && o.availability === 'unavailable'));
  assert.ok(!kkdDirRes.body.officers.some((o: any) => o.id === 'u_p08_aditya_off1'), 'KKD directory must not leak Aditya officers');
  assert.ok(kkdDirRes.body.units.some((u: any) => u.id === 'fac_p08_unit_kkd' && u.isDispatchable === true));
  assert.ok(!kkdDirRes.body.units.some((u: any) => u.id === 'fac_p08_hosp_kkd'), 'Medical hospitals must not appear as dispatchable police units');
  assert.ok(kkdDirRes.body.facilities.some((f: any) => f.id === 'fac_p08_hosp_kkd' && f.isDispatchable === false));

  const adityaDirRes = await apiJson('/api/city/resources', {
    headers: { Authorization: `Bearer ${adityaCmdToken}` }
  });
  assert.equal(adityaDirRes.status, 200);
  assert.equal(adityaDirRes.body.unitDirectoryModeled, false, 'Aditya has 0 police unit records and must report unitDirectoryModeled=false');
  assert.ok(adityaDirRes.body.stations.some((s: any) => s.id === 'ps_kkd_aditya_hackathon' && s.isCampusDemoWorkspace === true && s.status === 'active'));

  // 2. Seed scoped incidents (one KKD with missing GPS for advisory GPS honesty test, one Closed KKD, one Aditya)
  const kkdIncidentNoGps = IncidentService.createIncident(
    'Suspected Disturbance near Market Square',
    'Citizen caller reported disturbance; GPS pending.',
    'P1',
    'u_p08_kkd_cmd',
    null,
    null,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents SET city_id = 'city_kkd_kakinada', police_station_id = 'ps_kkd_one_town', lifecycle_state = 'confirmed', confidence = 'verified' WHERE id = ?`
  ).run(kkdIncidentNoGps.id);

  const kkdClosedIncident = IncidentService.createIncident(
    'Archived Test Case',
    'Already resolved and closed',
    'P3',
    'u_p08_kkd_cmd',
    16.96,
    82.24,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents SET city_id = 'city_kkd_kakinada', police_station_id = 'ps_kkd_one_town', status = 'Closed', lifecycle_state = 'closed', confidence = 'verified' WHERE id = ?`
  ).run(kkdClosedIncident.id);

  const adityaIncident = IncidentService.createIncident(
    'Campus Gate Security Check',
    'Campus SOS ping near Gate 2',
    'P2',
    'u_p08_aditya_cmd',
    17.089,
    82.067,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents SET city_id = 'city_kkd_aditya_university', police_station_id = 'ps_kkd_aditya_hackathon', lifecycle_state = 'confirmed', confidence = 'verified' WHERE id = ?`
  ).run(adityaIncident.id);

  // 3. Advisory recommendations omit fabricated distances when incident GPS is absent & stay scoped
  const advRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/recommendations?advisory=true`, {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(advRes.status, 200);
  assert.equal(advRes.body.advisoryOnly, true);
  assert.ok(advRes.body.items.length > 0);
  for (const item of advRes.body.items) {
    assert.equal(item.distanceKm, null, 'Recommendations must never invent fake distances when GPS is missing');
    assert.equal(item.hasVerifiedGps, false);
    assert.notEqual(item.id, 'u_p08_aditya_off1');
  }

  // 4. RBAC & cross-city guards
  const offCreateAttempt = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p08_kkd_off1' })
  });
  assert.equal(offCreateAttempt.status, 403, 'Field officer cannot dispatch assignments');

  const crossCityIncidentAttempt = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adityaCmdToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p08_aditya_off1' })
  });
  assert.equal(crossCityIncidentAttempt.status, 403, 'Cross-city commander cannot dispatch to another city incident');

  const crossCityOfficerAttempt = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p08_aditya_off1' })
  });
  assert.equal(crossCityOfficerAttempt.status, 403, 'KKD commander cannot dispatch an Aditya officer');

  // 5. Validation guards: closed incident, offline officer, standby station, medical hospital as unit
  const closedDispatchRes = await apiJson(`/api/incidents/${kkdClosedIncident.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p08_kkd_off1' })
  });
  assert.equal(closedDispatchRes.status, 409);

  const offlineDispatchRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'officer', assigneeId: 'u_p08_kkd_offline' })
  });
  assert.equal(offlineDispatchRes.status, 409);

  const standbyStationRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'station', assigneeId: 'ps_kkd_one_town' })
  });
  assert.equal(standbyStationRes.status, 409, 'Standby station cannot be dispatched until active');

  const hospitalAsUnitRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'unit', assigneeId: 'fac_p08_hosp_kkd' })
  });
  assert.equal(hospitalAsUnitRes.status, 400, 'Medical hospital facility cannot be dispatched as police unit');

  // Active Aditya campus station succeeds
  const activeStationDispatchRes = await apiJson(`/api/incidents/${adityaIncident.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adityaCmdToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'station', assigneeId: 'ps_kkd_aditya_hackathon', notes: 'Gate 2 alert' })
  });
  assert.equal(activeStationDispatchRes.status, 201);

  // 6. Socket.IO room isolation & live assignment events
  const kkdSock = ioClient(baseUrl, { auth: { token: kkdCmdToken }, transports: ['websocket'] });
  const adityaSock = ioClient(baseUrl, { auth: { token: adityaCmdToken }, transports: ['websocket'] });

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

  const kkdReceivedEvents: string[] = [];
  const adityaLeakedEvents: string[] = [];
  kkdSock.on('assignment:created', () => kkdReceivedEvents.push('assignment:created'));
  kkdSock.on('officer:status_change', () => kkdReceivedEvents.push('officer:status_change'));
  kkdSock.on('timeline:updated', () => kkdReceivedEvents.push('timeline:updated'));
  adityaSock.on('assignment:created', () => adityaLeakedEvents.push('assignment:created'));
  adityaSock.on('officer:status_change', () => adityaLeakedEvents.push('officer:status_change'));

  // Create officer assignment on KKD incident with idempotencyKey
  const idemKey = `idem-${crypto.randomUUID()}`;
  const createOffRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p08_kkd_off1',
      priority: 'P1',
      notes: 'Proceed with sirens off',
      idempotencyKey: idemKey
    })
  });
  assert.equal(createOffRes.status, 201);
  const asn1 = createOffRes.body.assignment;
  assert.equal(asn1.status, 'assigned');

  // Idempotent retry returns same assignment without 409
  const retryRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p08_kkd_off1',
      idempotencyKey: idemKey
    })
  });
  assert.equal(retryRes.status, 201);
  assert.equal(retryRes.body.assignment.id, asn1.id);

  // Duplicate without same idempotencyKey rejects cleanly with 409
  const dupRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p08_kkd_off1'
    })
  });
  assert.equal(dupRes.status, 409);

  // Attach second responder (team) and third responder (unit) to same incident concurrently
  const teamAsnRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'team', assigneeId: 'team_p08_kkd', notes: 'Perimeter cordon' })
  });
  assert.equal(teamAsnRes.status, 201);
  const teamAsn = teamAsnRes.body.assignment;

  const unitAsnRes = await apiJson(`/api/incidents/${kkdIncidentNoGps.id}/assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeType: 'unit', assigneeId: 'fac_p08_unit_kkd', notes: 'Mobile patrol interceptor' })
  });
  assert.equal(unitAsnRes.status, 201);

  await new Promise(r => setTimeout(r, 150));
  assert.ok(kkdReceivedEvents.includes('assignment:created'), 'KKD commander socket should receive assignment:created');
  assert.ok(kkdReceivedEvents.includes('officer:status_change'), 'KKD commander socket should receive officer:status_change');
  assert.equal(adityaLeakedEvents.length, 0, 'Aditya commander socket must NOT receive Kakinada dispatch broadcasts');

  kkdSock.disconnect();
  adityaSock.disconnect();

  // 7. Enriched assignment list check
  const listRes = await apiJson('/api/assignments?enriched=true', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(listRes.status, 200);
  const foundEnriched = listRes.body.find((a: any) => a.id === asn1.id);
  assert.ok(foundEnriched);
  assert.equal(foundEnriched.incidentReferenceNumber, kkdIncidentNoGps.referenceNumber);
  assert.equal(foundEnriched.assignedByName, 'KKD City Dispatcher');

  // 8. Assignment status progression by assigned officer vs other officer 403, not prematurely closing incident
  const otherOffStatusRes = await apiJson(`/api/assignments/${asn1.id}/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off2Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'acknowledged' })
  });
  assert.equal(otherOffStatusRes.status, 403, 'Another officer cannot mutate another officer assignment');

  for (const nextStatus of ['acknowledged', 'en_route', 'on_scene'] as const) {
    const stepRes = await apiJson(`/api/assignments/${asn1.id}/status`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${off1Token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus, notes: `Updated to ${nextStatus}` })
    });
    assert.equal(stepRes.status, 200);
    assert.equal(stepRes.body.assignment.status, nextStatus);
  }

  // 9. Controlled Reassignment (asn1 Officer 1 -> Officer 2)
  const reassignRes = await apiJson(`/api/assignments/${asn1.id}/reassign`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assigneeType: 'officer',
      assigneeId: 'u_p08_kkd_off2',
      reason: 'Primary officer redirected to traffic blockade',
      notes: 'SI Meena taking over primary response'
    })
  });
  assert.equal(reassignRes.status, 200);
  assert.equal(reassignRes.body.cancelledAssignment.status, 'cancelled');
  assert.equal(reassignRes.body.assignment.assigneeId, 'u_p08_kkd_off2');
  const asn2 = reassignRes.body.assignment;
  const meta2 = JSON.parse(asn2.metadata);
  assert.equal(meta2.replacesAssignmentId, asn1.id);

  // Verify Officer 1 is now 'available' again and Officer 2 is 'busy' in resource directory
  const afterReassignDir = await apiJson('/api/city/resources', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  const off1Entry = afterReassignDir.body.officers.find((o: any) => o.id === 'u_p08_kkd_off1');
  const off2Entry = afterReassignDir.body.officers.find((o: any) => o.id === 'u_p08_kkd_off2');
  assert.equal(off1Entry.availability, 'available');
  assert.equal(off2Entry.availability, 'busy');

  // 10. Completing an assignment leaves parent incident non-resolved and leaves sibling team assignment active
  const completeAsn2 = await apiJson(`/api/assignments/${asn2.id}/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off2Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'completed', notes: 'Initial field check done' })
  });
  assert.equal(completeAsn2.status, 200);
  assert.equal(completeAsn2.body.assignment.status, 'completed');
  assert.notEqual(completeAsn2.body.incident.lifecycleState, 'resolved');
  assert.notEqual(completeAsn2.body.incident.lifecycleState, 'closed');

  // Cancel sibling team assignment independently — unit assignment remains intact
  const cancelTeamRes = await apiJson(`/api/assignments/${teamAsn.id}/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'cancelled', notes: 'Backup cordon stood down' })
  });
  assert.equal(cancelTeamRes.status, 200);
  assert.equal(cancelTeamRes.body.assignment.status, 'cancelled');
  const incidentAssignmentsAfter = DispatchService.getAssignmentsForIncident(kkdIncidentNoGps.id);
  const stillActiveUnit = incidentAssignmentsAfter.find(a => a.id === unitAsnRes.body.assignment.id);
  assert.equal(stillActiveUnit?.status, 'assigned', 'Cancelling sibling team assignment must not close other responders');

  // 11. Multi-assignment Officer availability recalculation guard:
  // If Officer 1 somehow holds 2 active assignments (e.g., seeded concurrent standby task),
  // completing 1 must keep Officer 1 Busy until the second also ends.
  const auxIncident = IncidentService.createIncident(
    'Second Concurrent Task',
    'Secondary task',
    'P3',
    'u_p08_kkd_cmd',
    16.97,
    82.24,
    'd_kkd'
  );
  db.prepare(
    `UPDATE incidents SET city_id = 'city_kkd_kakinada', police_station_id = 'ps_kkd_one_town', lifecycle_state = 'confirmed' WHERE id = ?`
  ).run(auxIncident.id);

  const multiA = DispatchService.createAssignment({
    incidentId: kkdIncidentNoGps.id,
    assigneeType: 'officer',
    assigneeId: 'u_p08_kkd_off1',
    assignedBy: 'u_p08_kkd_cmd',
    priority: 'P2'
  });
  // Simulate an external synced active assignment row on auxIncident for same officer
  const multiBId = `asn_p08_sync_${crypto.randomUUID().slice(0, 6)}`;
  const ts = Date.now();
  db.prepare(`
    INSERT INTO dispatch_assignments
      (id, incident_id, district_id, city_id, police_station_id, assignee_type, assignee_id, assignee_name, assigned_by, status, priority, assigned_at, updated_at)
    VALUES (?, ?, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', 'officer', 'u_p08_kkd_off1', 'Insp. Ravi KKD', 'u_p08_kkd_cmd', 'assigned', 'P2', ?, ?)
  `).run(multiBId, auxIncident.id, ts, ts);

  await apiJson(`/api/assignments/${multiA.id}/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'completed', notes: 'Finished first task' })
  });
  const midDir = await apiJson('/api/city/resources', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  const off1Mid = midDir.body.officers.find((o: any) => o.id === 'u_p08_kkd_off1');
  assert.equal(off1Mid.availability, 'busy', 'Officer holding another active assignment must remain Busy after completing first');

  await apiJson(`/api/assignments/${multiBId}/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'completed', notes: 'Finished second task' })
  });
  const endDir = await apiJson('/api/city/resources', {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  const off1End = endDir.body.officers.find((o: any) => o.id === 'u_p08_kkd_off1');
  assert.equal(off1End.availability, 'available', 'Officer must return to Available only when ALL active assignments finish');
});
