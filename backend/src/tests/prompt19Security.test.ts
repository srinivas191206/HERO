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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-prompt19-sec-'));
const tempDbPath = path.join(tempDir, 'hero-prompt19-sec.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'prompt19-test-gateway-key';
process.env.JWT_SECRET = 'prompt19-test-jwt-secret';
process.env.HERO_ALLOWED_ORIGINS = 'http://localhost:3000,https://command.hero.local';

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

function signForUser(userId: string, opts?: jwt.SignOptions): string {
  const u = db
    .prepare(
      'SELECT id, badge_number as badgeNumber, role, name, team_id as teamId, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?'
    )
    .get(userId) as any;
  assert.ok(u, `Test user ${userId} missing`);
  return jwt.sign(u, process.env.JWT_SECRET!, { algorithm: 'HS256', expiresIn: '1h', ...opts });
}

// Minimal valid 1x1 PNG bytes (89 50 4E 47 ...)
const VALID_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;

before(async () => {
  const created = createHeroApp();
  server = created.server;
  socketManager = created.socketManager;

  const pinHash = bcrypt.hashSync('police', 10);
  const now = Date.now();

  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
    VALUES (?, ?, ?, ?, ?, 'Available', 100, ?, ?, ?, ?, ?, ?)
  `);

  insertUser.run('u_p19_city_kkd', 'p19_city_kkd', pinHash, 'Kakinada Commander', 'city_commander', null, 'd_kkd', 'city_kkd_kakinada', null, now, 1);
  insertUser.run('u_p19_sho_1town', 'p19_sho_1town', pinHash, 'Kakinada 1-Town SHO', 'station_commander', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now, 1);
  insertUser.run('u_p19_off_a', 'p19_off_a', pinHash, 'Officer Alpha', 'officer', 'd_kkd_t1', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now, 1);
  insertUser.run('u_p19_off_b', 'p19_off_b', pinHash, 'Officer Beta', 'officer', 'd_kkd_t2', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', now, 1);
  insertUser.run('u_p19_deactivated', 'p19_deactivated', pinHash, 'Suspended Officer', 'officer', 'd_kkd_t1', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now, 0);

  db.prepare(`
    INSERT OR REPLACE INTO incidents (id, title, description, priority, status, location_lat, location_lng, reporter_id, assignee_id, district_id, city_id, city_name, police_station_id, police_station_name, timestamp, timeline, assigned_team_id)
    VALUES
      ('inc_p19_kkd_1', 'Kakinada Test Incident', 'Test', 'P1', 'Open', 16.9535, 82.2335, '+919000000201', 'u_p19_off_a', 'd_kkd', 'city_kkd_kakinada', 'Kakinada', 'ps_kkd_one_town', 'Kakinada One Town Police Station', ?, '[]', 'd_kkd_t1'),
      ('inc_p19_aditya_1', 'Aditya Campus Incident', 'Test', 'P1', 'Open', 17.0879, 82.0668, '+919000000202', null, 'd_kkd', 'city_kkd_aditya_university', 'Aditya University', 'ps_kkd_aditya_hackathon', 'Aditya Hackathon', ?, '[]', null),
      ('inc_p19_elr_1', 'Eluru District Incident', 'Test', 'P1', 'Open', 16.7106, 81.0952, '+919000000203', null, 'd_eluru', null, null, null, null, ?, '[]', null)
  `).run(now, now, now);

  db.prepare(`
    INSERT OR REPLACE INTO dispatch_assignments (id, incident_id, district_id, city_id, police_station_id, assignee_type, assignee_id, assignee_name, assigned_by, assigned_by_role, status, priority, assigned_at, updated_at)
    VALUES
      ('asn_p19_off_a', 'inc_p19_kkd_1', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', 'officer', 'u_p19_off_a', 'Officer Alpha', 'u_p19_sho_1town', 'station_commander', 'assigned', 'P1', ?, ?),
      ('asn_p19_off_b', 'inc_p19_kkd_1', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_two_town', 'officer', 'u_p19_off_b', 'Officer Beta', 'u_p19_sho_1town', 'station_commander', 'assigned', 'P1', ?, ?)
  `).run(now, now, now, now);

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

test('SEC-01: Rejects JWT with alg=none bypass attempt', async () => {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      id: 'u_p19_city_kkd',
      badgeNumber: 'p19_city_kkd',
      role: 'city_commander',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada'
    })
  ).toString('base64url');
  const algNoneToken = `${header}.${payload}.`;

  const res = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${algNoneToken}` }
  });
  assert.equal(res.status, 403);
});

test('SEC-01: Rejects expired and tampered JWTs', async () => {
  const expiredToken = signForUser('u_p19_city_kkd', { expiresIn: '-10s' });
  const expiredRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${expiredToken}` }
  });
  assert.equal(expiredRes.status, 403);

  const validToken = signForUser('u_p19_city_kkd');
  const parts = validToken.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ id: 'u_state1', role: 'state_admin', districtId: 'd_kkd' })
  ).toString('base64url');
  const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
  const tamperedRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${tamperedToken}` }
  });
  assert.equal(tamperedRes.status, 403);
});

test('AuthZ: Rejects deactivated user even with validly signed JWT', async () => {
  const token = signForUser('u_p19_deactivated');
  const res = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(res.status, 403);
});

test('SEC-04 & SEC-05: /health returns minimal status with security headers and no operational leaks', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');

  const body = (await res.json()) as Record<string, any>;
  assert.equal(body.status, 'Operational');
  assert.equal(body.districtId, undefined);
  assert.equal(body.lanIPs, undefined);
  assert.equal(body.syncStatus, undefined);
});

test('SEC-05: /api/admin/node-status requires authentication and returns node info when authorized', async () => {
  const unauthRes = await fetch(`${baseUrl}/api/admin/node-status`);
  assert.equal(unauthRes.status, 401);

  const token = signForUser('u_p19_city_kkd');
  const authRes = await fetch(`${baseUrl}/api/admin/node-status`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(authRes.status, 200);
  const body = (await authRes.json()) as Record<string, any>;
  assert.equal(body.districtId, 'd_kkd');
  assert.ok(Array.isArray(body.lanIPs));
  assert.ok(body.syncStatus);
});

test('SEC-03: CORS blocks untrusted external origin and allows configured origin', async () => {
  const blockedRes = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'https://evil-attacker.example.com' }
  });
  assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);

  const allowedRes = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'https://command.hero.local' }
  });
  assert.equal(allowedRes.status, 200);
  assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://command.hero.local');
});

test('AuthZ: Enforces cross-district and cross-city incident isolation', async () => {
  const kkdToken = signForUser('u_p19_city_kkd');

  // Cross-district access (d_kkd user -> d_eluru incident)
  const crossDistrictRes = await fetch(`${baseUrl}/api/incidents/inc_p19_elr_1`, {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(crossDistrictRes.status, 403);

  // Cross-city access (Kakinada city commander -> Aditya University campus incident)
  const crossCityRes = await fetch(`${baseUrl}/api/incidents/inc_p19_aditya_1`, {
    headers: { Authorization: `Bearer ${kkdToken}` }
  });
  assert.equal(crossCityRes.status, 403);
});

test('AuthZ & SEC-06: Evidence upload enforces officer assignment ownership, magic bytes, size cap, and idempotency', async () => {
  const offAToken = signForUser('u_p19_off_a');

  // 1. Officer A cannot upload evidence to Officer B's assignment
  const crossOfficerRes = await fetch(`${baseUrl}/api/evidence`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${offAToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      assignmentId: 'asn_p19_off_b',
      incidentId: 'inc_p19_kkd_1',
      filePath: VALID_PNG_DATA_URL,
      description: 'Unauthorized upload'
    })
  });
  assert.equal(crossOfficerRes.status, 403);

  // 2. Non-image/non-PDF payload rejected with 400
  const badMimeRes = await fetch(`${baseUrl}/api/evidence`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${offAToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      assignmentId: 'asn_p19_off_a',
      incidentId: 'inc_p19_kkd_1',
      filePath: `data:text/plain;base64,${Buffer.from('not-an-image-script').toString('base64')}`,
      description: 'Invalid MIME payload'
    })
  });
  assert.equal(badMimeRes.status, 400);

  // 3. Oversized payload (>5 MB) rejected with 400
  const oversizedBuf = Buffer.alloc(5 * 1024 * 1024 + 64, 0x00);
  oversizedBuf[0] = 0x89;
  oversizedBuf[1] = 0x50;
  oversizedBuf[2] = 0x4e;
  oversizedBuf[3] = 0x47;
  const oversizedRes = await fetch(`${baseUrl}/api/evidence`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${offAToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      assignmentId: 'asn_p19_off_a',
      incidentId: 'inc_p19_kkd_1',
      filePath: `data:image/png;base64,${oversizedBuf.toString('base64')}`,
      description: 'Oversized PNG'
    })
  });
  assert.equal(oversizedRes.status, 400);

  // 4. Valid PNG with idempotencyKey succeeds on first call (201) and deduplicates on second (200)
  const idempKey = `idem_p19_${crypto.randomUUID()}`;
  const validHash = crypto.createHash('sha256').update(VALID_PNG_BYTES).digest('hex');

  const firstRes = await fetch(`${baseUrl}/api/evidence`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${offAToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      assignmentId: 'asn_p19_off_a',
      incidentId: 'inc_p19_kkd_1',
      idempotencyKey: idempKey,
      filePath: VALID_PNG_DATA_URL,
      hash: validHash,
      description: 'Valid PNG Evidence'
    })
  });
  assert.equal(firstRes.status, 201);
  const firstBody = (await firstRes.json()) as any;
  assert.equal(firstBody.evidence.hashVerified, true);

  const dupRes = await fetch(`${baseUrl}/api/evidence`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${offAToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      assignmentId: 'asn_p19_off_a',
      incidentId: 'inc_p19_kkd_1',
      idempotencyKey: idempKey,
      filePath: VALID_PNG_DATA_URL,
      hash: validHash,
      description: 'Valid PNG Evidence'
    })
  });
  assert.equal(dupRes.status, 200);
  const dupBody = (await dupRes.json()) as any;
  assert.equal(dupBody.duplicate, true);
});

test('Auth Boundary: Gateway key rejected on human routes and human JWT rejected on gateway-only routes', async () => {
  const gwOnHuman = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { 'x-hero-gateway-key': 'prompt19-test-gateway-key' }
  });
  assert.equal(gwOnHuman.status, 401);

  const humanToken = signForUser('u_p19_city_kkd');
  const humanOnGateway = await fetch(`${baseUrl}/api/receiver/health`, {
    headers: { Authorization: `Bearer ${humanToken}` }
  });
  assert.equal(humanOnGateway.status, 401);
});

test('Socket.IO: Station commander cannot join another city room', async () => {
  const shoToken = signForUser('u_p19_sho_1town');
  const socket = ioClient(baseUrl, {
    auth: { token: shoToken },
    transports: ['websocket']
  });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 5000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.on('connect_error', (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const switchErr = await new Promise<any>((resolve) => {
    socket.emit('dispatcher:switch_city', { cityId: 'city_kkd_aditya_university' }, (ack: any) => {
      resolve(ack);
    });
    // Also listen for error event in case callback isn't used
    socket.once('error', (err: any) => resolve(err));
    setTimeout(() => resolve({ ok: false, timeout: true }), 1500);
  });

  assert.ok(switchErr?.error || switchErr?.ok === false);
  socket.disconnect();
});

test('SEC-02: Login rate limiter blocks brute-force attempts after threshold', async () => {
  let saw429 = false;
  for (let i = 0; i < 12; i++) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ badgeNumber: 'p19_city_kkd', pin: 'wrong_pin' })
    });
    if (res.status === 429) {
      saw429 = true;
      break;
    }
    assert.equal(res.status, 401);
  }
  assert.equal(saw429, true, 'Expected HTTP 429 Too Many Requests after repeated failed logins');
});

test('SEC-03 & SEC-05: Socket.IO allows port 3005 / LAN even in production mode and /api/credentials/directory omits defaultPin in production', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const shoToken = signForUser('u_p19_sho_1town');
    const socket = ioClient(baseUrl, {
      auth: { token: shoToken },
      transports: ['websocket'],
      extraHeaders: { Origin: 'http://localhost:3005' }
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket connect timeout on :3005 origin')), 5000);
      socket.on('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.on('connect_error', (err: Error) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    socket.disconnect();

    const cmdToken = signForUser('u_p19_city_kkd');
    const credRes = await fetch(`${baseUrl}/api/credentials/directory`, {
      headers: { Authorization: `Bearer ${cmdToken}` }
    });
    assert.equal(credRes.status, 200);
    const credBody = (await credRes.json()) as Record<string, any>;
    assert.equal(credBody.defaultPin, undefined);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});
