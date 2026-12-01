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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-authz-test-'));
const tempDbPath = path.join(tempDir, 'hero-authz.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'authz-test-gateway-key';
process.env.JWT_SECRET = 'authz-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import authRouter from '../routes/auth';
import apiRouter from '../routes/api';
import { SocketManager } from '../sockets/socketManager';
import { canManageTargetRole, hasPermission } from '../auth/permissions';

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
  const pinHash = bcrypt.hashSync('police', 10);
  const now = Date.now();

  // Seed isolated test accounts covering all 6 roles across 2 districts, 2 cities, and 2 stations in same city
  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, 'Available', 100, ?, ?, ?, ?, ?)
  `);

  insertUser.run('u_test_city_cmd_kkd', 'city_cmd_kkd', pinHash, 'Kakinada City Commander', 'city_commander', null, 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_test_city_disp_kkd', 'city_disp_kkd', pinHash, 'Kakinada City Dispatcher', 'city_dispatcher', null, 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_test_city_cmd_aditya', 'city_cmd_aditya', pinHash, 'Aditya Campus Commander', 'city_commander', null, 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_test_sho_1town', 'test_sho_1town', pinHash, 'Kakinada 1-Town SHO', 'station_commander', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_test_sho_2town', 'test_sho_2town', pinHash, 'Kakinada 2-Town SHO', 'station_commander', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now);
  insertUser.run('u_test_off_1town', 'test_off_1town', pinHash, 'Officer 1-Town', 'officer', 'd_kkd_t1', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_test_off_2town', 'test_off_2town', pinHash, 'Officer 2-Town', 'officer', 'd_kkd_t2', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now);
  insertUser.run('u_test_bad_city', 'bad_city_cmd', pinHash, 'Broken City Account', 'city_commander', null, 'd_kkd', null, null, now);

  // Ensure Kakinada 1-Town and 2-Town incidents & evidence exist in separate scopes, plus Eluru incident
  db.prepare(`
    INSERT OR REPLACE INTO incidents (id, title, description, priority, status, location_lat, location_lng, reporter_id, assignee_id, district_id, city_id, city_name, police_station_id, police_station_name, timestamp, timeline, assigned_team_id)
    VALUES
      ('inc_kkd_1town', 'Kakinada 1-Town Alert', 'Test', 'P1', 'Open', 16.9535, 82.2335, '+919000000101', 'u_test_off_1town', 'd_kkd', 'city_kkd_kakinada', 'Kakinada', 'ps_kkd_one_town', 'Kakinada One Town Police Station', ?, '[]', 'd_kkd_t1'),
      ('inc_kkd_2town', 'Kakinada 2-Town Alert', 'Test', 'P2', 'Open', 16.9680, 82.2360, '+919000000102', 'u_test_off_2town', 'd_kkd', 'city_kkd_kakinada', 'Kakinada', 'ps_kkd_two_town', 'Kakinada Two Town Police Station', ?, '[]', 'd_kkd_t2'),
      ('inc_aditya_1', 'Aditya Campus Alert', 'Test', 'P1', 'Open', 17.0879, 82.0668, '+919000000103', 'u_off_aditya_p1', 'd_kkd', 'city_kkd_aditya_university', 'Aditya University', 'ps_kkd_aditya_hackathon', 'Aditya Hackathon', ?, '[]', 'd_kkd_t1'),
      ('inc_elr_1', 'Eluru Hub Alert', 'Test', 'P1', 'Open', 16.7106, 81.0952, '+919000000104', null, 'd_eluru', null, null, null, null, ?, '[]', null)
  `).run(now, now, now, now);

  db.prepare(`
    INSERT OR REPLACE INTO evidence (id, officer_id, incident_id, district_id, description, file_path, hash, hash_verified, timestamp)
    VALUES
      ('ev_1town', 'u_test_off_1town', 'inc_kkd_1town', 'd_kkd', '1-Town Scene Photo', 'dGVzdA==', '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', 1, ?),
      ('ev_2town', 'u_test_off_2town', 'inc_kkd_2town', 'd_kkd', '2-Town Scene Photo', 'dGVzdA==', '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', 1, ?)
  `).run(now, now);

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', apiRouter);

  server = http.createServer(app);
  socketManager = new SocketManager(server);
  app.set('socketManager', socketManager);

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

test('Permission matrix & missing assignment integrity block city/station privilege leaks', async () => {
  assert.equal(hasPermission('city_commander', 'users:manage'), true);
  assert.equal(hasPermission('city_commander', 'admin:manage_hierarchy'), false);
  assert.equal(hasPermission('city_dispatcher', 'incidents:dispatch'), true);
  assert.equal(hasPermission('city_dispatcher', 'users:manage'), false);
  assert.equal(hasPermission('station_commander', 'audit:view'), false);
  assert.equal(hasPermission('officer', 'incidents:dispatch'), false);

  assert.equal(canManageTargetRole('city_commander', 'city_dispatcher'), true);
  assert.equal(canManageTargetRole('city_commander', 'dispatcher'), false);
  assert.equal(canManageTargetRole('station_commander', 'officer'), true);
  assert.equal(canManageTargetRole('station_commander', 'station_commander'), false);

  // Broken city user without valid city_id fails login & fails API
  const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ badgeNumber: 'bad_city_cmd', pin: 'police' })
  });
  assert.equal(badLogin.status, 403);

  const forgedBadToken = signForUser('u_test_bad_city');
  const blockedReq = await fetch(`${baseUrl}/api/incidents`, {
    headers: { Authorization: `Bearer ${forgedBadToken}` }
  });
  assert.equal(blockedReq.status, 403);
});

test('District Isolation: District Dispatcher cannot spoof another district via query or body', async () => {
  const kkdDispToken = signForUser('u_dist_kkd');

  // Own district succeeds
  const ownInc = await fetch(`${baseUrl}/api/incidents`, {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(ownInc.status, 200);
  const incList = (await ownInc.json()) as Array<{ districtId: string }>;
  assert.ok(incList.length >= 3);
  assert.ok(incList.every(i => i.districtId === 'd_kkd'));

  // Cross-district override rejected with 403
  const crossInc = await fetch(`${baseUrl}/api/incidents?districtId=d_eluru`, {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(crossInc.status, 403);

  const crossCities = await fetch(`${baseUrl}/api/cities?districtId=d_eluru`, {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(crossCities.status, 403);

  const crossDispatch = await fetch(`${baseUrl}/api/incidents/inc_elr_1/dispatch`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeId: 'u_test_off_1town' })
  });
  assert.equal(crossDispatch.status, 403);

  const setActiveDist = await fetch(`${baseUrl}/api/sync/set-active-district`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ districtId: 'd_eluru' })
  });
  assert.equal(setActiveDist.status, 403);
});

test('City Isolation: City Commander & City Dispatcher cannot access or mutate another City in same District', async () => {
  const kkdCmdToken = signForUser('u_test_city_cmd_kkd');
  const kkdDispToken = signForUser('u_test_city_disp_kkd');
  const adityaCmdToken = signForUser('u_test_city_cmd_aditya');

  // City Commander sees ONLY Kakinada incidents
  const kkdIncs = await fetch(`${baseUrl}/api/incidents`, {
    headers: { Authorization: `Bearer ${kkdCmdToken}` }
  }).then(r => r.json() as Promise<Array<{ id: string }>>);
  assert.ok(kkdIncs.some(i => i.id === 'inc_kkd_1town'));
  assert.ok(!kkdIncs.some(i => i.id === 'inc_aditya_1'));

  // Querying Aditya City endpoint as Kakinada City Commander returns 403
  const crossCityQuery = await fetch(`${baseUrl}/api/incidents?cityId=city_kkd_aditya_university`, {
    headers: { Authorization: `Bearer ${kkdCmdToken}` }
  });
  assert.equal(crossCityQuery.status, 403);

  const crossCityDetail = await fetch(`${baseUrl}/api/cities/city_kkd_aditya_university`, {
    headers: { Authorization: `Bearer ${kkdCmdToken}` }
  });
  assert.equal(crossCityDetail.status, 403);

  // City Dispatcher cannot modify Aditya campus incident
  const crossCityStatus = await fetch(`${baseUrl}/api/incidents/inc_aditya_1/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'Dispatched' })
  });
  assert.equal(crossCityStatus.status, 403);

  // City Dispatcher cannot create users or read audit logs
  const dispCreateUser = await fetch(`${baseUrl}/api/officers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdDispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ badgeNumber: 'unauth_off', name: 'NoPerm', role: 'officer' })
  });
  assert.equal(dispCreateUser.status, 403);

  const dispAudit = await fetch(`${baseUrl}/api/audit-logs`, {
    headers: { Authorization: `Bearer ${kkdDispToken}` }
  });
  assert.equal(dispAudit.status, 403);

  // City Commander CAN create city_dispatcher inside own city, CANNOT create in another city or promote to dispatcher
  const validCityProv = await fetch(`${baseUrl}/api/officers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ badgeNumber: 'kkd_cd_new', name: 'New City Disp', role: 'city_dispatcher' })
  });
  assert.equal(validCityProv.status, 201);

  const escalateRoleProv = await fetch(`${baseUrl}/api/officers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kkdCmdToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ badgeNumber: 'kkd_dist_esc', name: 'Escalate', role: 'dispatcher' })
  });
  assert.equal(escalateRoleProv.status, 403);

  const crossCityProv = await fetch(`${baseUrl}/api/officers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adityaCmdToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      badgeNumber: 'cross_off',
      name: 'Cross',
      role: 'officer',
      cityId: 'city_kkd_kakinada'
    })
  });
  assert.equal(crossCityProv.status, 403);
});

test('Station Isolation: Station 1 Commander cannot view/mutate Station 2 incidents, evidence, or district audits', async () => {
  const sho1Token = signForUser('u_test_sho_1town');

  const incs = await fetch(`${baseUrl}/api/incidents`, {
    headers: { Authorization: `Bearer ${sho1Token}` }
  }).then(r => r.json() as Promise<Array<{ id: string }>>);
  assert.deepEqual(incs.map(i => i.id), ['inc_kkd_1town']);

  // Cannot access Station 2 incident
  const mutateSt2 = await fetch(`${baseUrl}/api/incidents/inc_kkd_2town/status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sho1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'Dispatched' })
  });
  assert.equal(mutateSt2.status, 403);

  // Cannot dispatch Station 2 officer onto Station 1 incident
  const crossDispatch = await fetch(`${baseUrl}/api/incidents/inc_kkd_1town/dispatch`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sho1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assigneeId: 'u_test_off_2town' })
  });
  assert.equal(crossDispatch.status, 403);

  // Station Evidence isolation
  const evList = await fetch(`${baseUrl}/api/evidence`, {
    headers: { Authorization: `Bearer ${sho1Token}` }
  }).then(r => r.json() as Promise<Array<{ id: string }>>);
  assert.deepEqual(evList.map(e => e.id), ['ev_1town']);

  // Audit logs denied for station_commander
  const auditRes = await fetch(`${baseUrl}/api/audit-logs`, {
    headers: { Authorization: `Bearer ${sho1Token}` }
  });
  assert.equal(auditRes.status, 403);

  // Credentials directory strips districtDispatchers & other stations
  const creds = await fetch(`${baseUrl}/api/credentials/directory`, {
    headers: { Authorization: `Bearer ${sho1Token}` }
  }).then(r => r.json() as Promise<{ districtDispatchers: any[]; stationCommanders: Array<{ policeStationId: string }> }>);
  assert.equal(creds.districtDispatchers.length, 0);
  assert.ok(creds.stationCommanders.every(s => s.policeStationId === 'ps_kkd_one_town'));
});

test('Officer Isolation: Officer sees/updates only own assigned missions & own evidence', async () => {
  const off1Token = signForUser('u_test_off_1town');

  const incs = await fetch(`${baseUrl}/api/incidents`, {
    headers: { Authorization: `Bearer ${off1Token}` }
  }).then(r => r.json() as Promise<Array<{ id: string }>>);
  assert.deepEqual(incs.map(i => i.id), ['inc_kkd_1town']);

  // Telemetry redacted from officer /api/officers response
  const peers = await fetch(`${baseUrl}/api/officers`, {
    headers: { Authorization: `Bearer ${off1Token}` }
  }).then(r => r.json() as Promise<Array<{ location: any }>>);
  assert.ok(peers.every(p => p.location === null));

  // Cannot update unassigned or another officer's mission
  const unauthProgress = await fetch(`${baseUrl}/api/incidents/inc_kkd_2town/officer-progress`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: 'en_route' })
  });
  assert.equal(unauthProgress.status, 403);

  const unauthUnassigned = await fetch(`${baseUrl}/api/incidents/inc_elr_1/officer-progress`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: 'en_route' })
  });
  assert.equal(unauthUnassigned.status, 403);

  // Can update own assigned mission
  const ownProgress = await fetch(`${baseUrl}/api/incidents/inc_kkd_1town/officer-progress`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off1Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: 'accepted' })
  });
  assert.equal(ownProgress.status, 200);
});

test('State Admin oversight & Gateway Isolation', async () => {
  const stateToken = signForUser('u_state1');

  // State Admin can query both d_eluru and d_kkd
  const stateIncsKkd = await fetch(`${baseUrl}/api/incidents?districtId=d_kkd`, {
    headers: { Authorization: `Bearer ${stateToken}` }
  });
  assert.equal(stateIncsKkd.status, 200);

  const stateCitiesKkd = await fetch(`${baseUrl}/api/cities?districtId=d_kkd`, {
    headers: { Authorization: `Bearer ${stateToken}` }
  });
  assert.equal(stateCitiesKkd.status, 200);

  // Gateway key works ONLY on gateway ingestion endpoints, NOT human endpoints
  const gwPing = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'authz-test-gateway-key' },
    body: JSON.stringify({ alertId: 'gw-authz-1', lat: 16.9535, lng: 82.2335, userPhone: '+919988776655', timestamp: Date.now() })
  });
  assert.equal(gwPing.status, 201);

  const gwQueue = await fetch(`${baseUrl}/api/incidents/sos-queue`, {
    headers: { 'x-hero-gateway-key': 'authz-test-gateway-key' }
  });
  assert.equal(gwQueue.status, 200);

  for (const forbiddenForGateway of ['/api/officers', '/api/incidents', '/api/evidence', '/api/audit-logs', '/api/police-stations', '/api/cities']) {
    const r = await fetch(`${baseUrl}${forbiddenForGateway}`, {
      headers: { 'x-hero-gateway-key': 'authz-test-gateway-key' }
    });
    assert.equal(r.status, 401, `Gateway key must not unlock ${forbiddenForGateway}`);
  }
});

test('Socket.IO room isolation & scoped telemetry/evidence/call delivery', async () => {
  const sho1Token = signForUser('u_test_sho_1town');
  const kkdCmdToken = signForUser('u_test_city_cmd_kkd');
  const adityaCmdToken = signForUser('u_test_city_cmd_aditya');
  const distKkdToken = signForUser('u_dist_kkd');
  const off1Token = signForUser('u_test_off_1town');

  const connectSock = (token: string) =>
    new Promise<any>((resolve, reject) => {
      const s = ioClient(baseUrl, { auth: { token }, transports: ['websocket'], forceNew: true });
      s.on('connect', () => resolve(s));
      s.on('connect_error', (err: any) => reject(err));
    });

  const [sSho1, sCityKkd, sCityAditya, sDistKkd, sOff1] = await Promise.all([
    connectSock(sho1Token),
    connectSock(kkdCmdToken),
    connectSock(adityaCmdToken),
    connectSock(distKkdToken),
    connectSock(off1Token)
  ]);

  try {
    // 1. Verify exact server-side Socket.IO room membership
    const rooms = socketManager.getIO().sockets.adapter.rooms;
    assert.equal(rooms.get('district:d_kkd:dispatchers')?.has(sSho1.id), false, 'SHO must NOT join district dispatchers room');
    assert.equal(rooms.get('district:d_kkd:dispatchers')?.has(sCityKkd.id), false, 'City user must NOT join district dispatchers room');
    assert.equal(rooms.get('city:city_kkd_kakinada')?.has(sCityKkd.id), true);
    assert.equal(rooms.get('city:city_kkd_kakinada')?.has(sCityAditya.id), false);
    assert.equal(rooms.get('station:ps_kkd_one_town')?.has(sSho1.id), true);
    assert.equal(rooms.get('district:d_kkd:dispatchers')?.has(sDistKkd.id), true);

    // 2. District Dispatcher cannot switch district via dispatcher:switch_district
    const switchErrPromise = new Promise<any>(resolve => sDistKkd.once('auth:error', resolve));
    sDistKkd.emit('dispatcher:switch_district', { districtId: 'd_eluru' });
    const switchErr = await switchErrPromise;
    assert.ok(switchErr.error.includes('Only state_admin'));

    // 3. Telemetry from Officer 1-Town reaches SHO 1-Town & City Kakinada, NOT Aditya Campus Commander
    let adityaGotTelemetry = false;
    sCityAditya.on('officer:telemetry', () => {
      adityaGotTelemetry = true;
    });

    const shoTelemetryPromise = new Promise<any>(resolve => sSho1.once('officer:telemetry', resolve));
    const kkdTelemetryPromise = new Promise<any>(resolve => sCityKkd.once('officer:telemetry', resolve));
    sOff1.emit('heartbeat', { battery: 88, status: 'Patrolling', networkQuality: 'LAN', location: { lat: 16.9535, lng: 82.2335 } });

    const [shoTelem, kkdTelem] = await Promise.all([shoTelemetryPromise, kkdTelemetryPromise]);
    assert.equal(shoTelem.userId, 'u_test_off_1town');
    assert.equal(kkdTelem.cityId, 'city_kkd_kakinada');
    await new Promise(r => setTimeout(r, 80));
    assert.equal(adityaGotTelemetry, false);

    // 4. Evidence from Officer 1-Town reaches SHO 1-Town & City Kakinada, NOT Aditya Campus Commander
    let adityaGotEvidence = false;
    sCityAditya.on('evidence:receive', () => {
      adityaGotEvidence = true;
    });
    const shoEvPromise = new Promise<any>(resolve => sSho1.once('evidence:receive', resolve));
    sOff1.emit('evidence:send', {
      id: 'sock-ev-1',
      incidentId: 'inc_kkd_1town',
      description: 'Scoped socket evidence',
      filePath: 'dGVzdA==',
      hash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      locationLat: 16.9535,
      locationLng: 82.2335,
      timestamp: Date.now()
    });
    const shoEv = await shoEvPromise;
    assert.equal(shoEv.id, 'sock-ev-1');
    await new Promise(r => setTimeout(r, 80));
    assert.equal(adityaGotEvidence, false);

    // 5. Cross-city call request from Kakinada City Commander to Aditya Campus Commander is dropped
    let adityaGotCall = false;
    sCityAditya.on('call:incoming', () => {
      adityaGotCall = true;
    });
    sCityKkd.emit('call:request', { calleeId: 'u_test_city_cmd_aditya', room: 'r1' });
    await new Promise(r => setTimeout(r, 80));
    assert.equal(adityaGotCall, false);
  } finally {
    sSho1.disconnect();
    sCityKkd.disconnect();
    sCityAditya.disconnect();
    sDistKkd.disconnect();
    sOff1.disconnect();
  }
});

test('Regression: Existing and City logins preserve /api/auth/login and /api/auth/me contracts', async () => {
  for (const [badge, expectedRole, expectedDistrict, expectedCity] of [
    ['admin', 'dispatcher', 'd_eluru', null],
    ['dist_kkd', 'dispatcher', 'd_kkd', null],
    ['city_cmd_kkd', 'city_commander', 'd_kkd', 'city_kkd_kakinada'],
    ['city_disp_kkd', 'city_dispatcher', 'd_kkd', 'city_kkd_kakinada'],
    ['sho_aditya', 'station_commander', 'd_kkd', 'city_kkd_aditya_university'],
    ['aditya_p1', 'officer', 'd_kkd', 'city_kkd_aditya_university']
  ] as const) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ badgeNumber: badge, pin: 'police' })
    });
    assert.equal(res.status, 200, `Login should succeed for ${badge}`);
    const body = (await res.json()) as { token: string; user: any };
    assert.equal(body.user.role, expectedRole);
    assert.equal(body.user.districtId, expectedDistrict);
    assert.equal(body.user.cityId, expectedCity);

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${body.token}` }
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as { user: any };
    assert.equal(meBody.user.role, expectedRole);
    assert.equal(meBody.user.cityId, expectedCity);
  }
});
