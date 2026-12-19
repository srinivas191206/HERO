import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-r3r4-test-'));
process.env.HERO_DB_PATH = path.join(tempDir, 'r3r4.db');
process.env.JWT_SECRET = 'r3r4-test-jwt-secret';
process.env.HERO_GATEWAY_KEY = 'r3r4-test-gateway-key';

import db from '../config/db';
import { createHeroApp } from '../index';

let server: http.Server;
let socketManager: { stop: () => void };
let baseUrl: string;

function sign(user: {
  id: string;
  badgeNumber: string;
  role: string;
  name: string;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
}) {
  return jwt.sign(user, process.env.JWT_SECRET!, { expiresIn: '1h' });
}

before(async () => {
  const created = createHeroApp();
  server = created.server;
  socketManager = created.socketManager;

  const pinHash = bcrypt.hashSync('police', 10);
  const now = Date.now();
  const ins = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat, account_active)
    VALUES (?, ?, ?, ?, ?, 'Available', 100, ?, ?, ?, ?, ?, 1)
  `);
  ins.run('u_r34_admin', 'r34_admin', pinHash, 'R34 Admin', 'state_admin', null, 'd_kkd', null, null, now);
  ins.run('u_r34_disp', 'r34_disp', pinHash, 'R34 District Cmd', 'dispatcher', null, 'd_kkd', null, null, now);
  ins.run('u_r34_city', 'r34_city', pinHash, 'R34 City Cmd', 'city_commander', null, 'd_kkd', 'city_kkd_kakinada', null, now);
  ins.run('u_r34_off1', 'r34_off1', pinHash, 'R34 Officer 1', 'officer', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  ins.run('u_r34_off2', 'r34_off2', pinHash, 'R34 Officer 2', 'officer', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

  // Seed one resolved incident with dispatch assignment to test response time calculation in PDF
  db.prepare(`
    INSERT INTO incidents (id, reference_number, title, category, priority, status, lifecycle_state, district_id, city_id, police_station_id, reporter_id, timeline, timestamp, resolved_at, updated_at)
    VALUES ('inc_r34_pdf_1', 'INC-R34-001', 'Flooded Junction Rescue', 'sos', 'P1', 'Resolved', 'resolved', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', '+919000000001', '[]', ?, ?, ?)
  `).run(now - 600000, now - 120000, now - 120000);

  db.prepare(`
    INSERT INTO dispatch_assignments (id, incident_id, district_id, city_id, police_station_id, assignee_type, assignee_id, assignee_name, assigned_by, assigned_by_role, status, priority, assigned_at, acknowledged_at, on_scene_at, completed_at, updated_at)
    VALUES ('asg_r34_1', 'inc_r34_pdf_1', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', 'officer', 'u_r34_off1', 'R34 Officer 1', 'u_r34_city', 'city_commander', 'completed', 'P1', ?, ?, ?, ?, ?)
  `).run(now - 580000, now - 540000, now - 360000, now - 120000, now - 120000);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  try {
    socketManager.stop();
  } catch {}
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    db.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

test('R3.2: Broadcast tracks per-device pending -> delivered -> read receipts and blocks field officers from receipt dashboard', async () => {
  const dispToken = sign({ id: 'u_r34_disp', badgeNumber: 'r34_disp', role: 'dispatcher', name: 'R34 District Cmd', districtId: 'd_kkd' });
  const off1Token = sign({ id: 'u_r34_off1', badgeNumber: 'r34_off1', role: 'officer', name: 'R34 Officer 1', districtId: 'd_kkd', cityId: 'city_kkd_kakinada', policeStationId: 'ps_kkd_one_town' });
  const off2Token = sign({ id: 'u_r34_off2', badgeNumber: 'r34_off2', role: 'officer', name: 'R34 Officer 2', districtId: 'd_kkd', cityId: 'city_kkd_kakinada', policeStationId: 'ps_kkd_one_town' });

  const bRes = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${dispToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: 'Standby for heavy rainfall alert', isBroadcast: true, priority: 1 })
  });
  assert.equal(bRes.status, 201);
  const msg = await bRes.json();
  assert.equal(msg.isBroadcast, true);

  // Officer cannot view command delivery matrix -> 403
  const forbiddenRes = await fetch(`${baseUrl}/api/messages/${msg.id}/receipts`, {
    headers: { Authorization: `Bearer ${off1Token}` }
  });
  assert.equal(forbiddenRes.status, 403);

  // Initially both test officers are pending (district may also include seeded demo officers)
  const r0 = await fetch(`${baseUrl}/api/messages/${msg.id}/receipts`, {
    headers: { Authorization: `Bearer ${dispToken}` }
  }).then((r) => r.json());
  assert.ok(r0.summary.total >= 2);
  assert.equal(r0.summary.pending, r0.summary.total);

  // Officer 1 ACKs delivery
  const ackRes = await fetch(`${baseUrl}/api/messages/${msg.id}/ack`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off1Token}` }
  });
  assert.equal(ackRes.status, 200);

  // Officer 2 marks read
  const readRes = await fetch(`${baseUrl}/api/messages/read`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${off2Token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: msg.id })
  });
  assert.equal(readRes.status, 200);

  const r1 = await fetch(`${baseUrl}/api/messages/${msg.id}/receipts`, {
    headers: { Authorization: `Bearer ${dispToken}` }
  }).then((r) => r.json());
  assert.equal(r1.summary.delivered, 1);
  assert.equal(r1.summary.read, 1);
  assert.equal(r1.summary.pending, r1.summary.total - 2);
  assert.equal(r1.recipients.find((r: any) => r.userId === 'u_r34_off1')?.status, 'delivered');
  assert.equal(r1.recipients.find((r: any) => r.userId === 'u_r34_off2')?.status, 'read');
});

test('R3.4: After-Action Report PDF endpoints generate valid PDF-1.4 with response times, outcomes, RBAC 403, and audit entry', async () => {
  const dispToken = sign({ id: 'u_r34_disp', badgeNumber: 'r34_disp', role: 'dispatcher', name: 'R34 District Cmd', districtId: 'd_kkd' });
  const cityToken = sign({ id: 'u_r34_city', badgeNumber: 'r34_city', role: 'city_commander', name: 'R34 City Cmd', districtId: 'd_kkd', cityId: 'city_kkd_kakinada' });
  const off1Token = sign({ id: 'u_r34_off1', badgeNumber: 'r34_off1', role: 'officer', name: 'R34 Officer 1', districtId: 'd_kkd', cityId: 'city_kkd_kakinada', policeStationId: 'ps_kkd_one_town' });
  const adminToken = sign({ id: 'u_r34_admin', badgeNumber: 'r34_admin', role: 'state_admin', name: 'R34 Admin', districtId: 'd_kkd' });

  // Officer blocked -> 403
  const denyRes = await fetch(`${baseUrl}/api/city/reports/after-action.pdf`, {
    headers: { Authorization: `Bearer ${off1Token}` }
  });
  assert.equal(denyRes.status, 403);

  // City PDF succeeds
  const cityPdf = await fetch(`${baseUrl}/api/city/reports/after-action.pdf`, {
    headers: { Authorization: `Bearer ${cityToken}` }
  });
  assert.equal(cityPdf.status, 200);
  assert.match(cityPdf.headers.get('content-type') || '', /application\/pdf/);
  const cityBuf = Buffer.from(await cityPdf.arrayBuffer());
  const cityText = cityBuf.toString('utf8');
  assert.ok(cityText.startsWith('%PDF-1.4'));
  assert.ok(cityText.includes('INC-R34-001'));
  assert.ok(cityText.includes('4.0m')); // 600s -> 360s = 4 minutes response time
  assert.ok(cityText.includes('xref'));
  assert.ok(cityText.trim().endsWith('%%EOF'));

  // District PDF succeeds
  const distPdf = await fetch(`${baseUrl}/api/district/reports/after-action.pdf`, {
    headers: { Authorization: `Bearer ${dispToken}` }
  });
  assert.equal(distPdf.status, 200);
  assert.match(distPdf.headers.get('content-type') || '', /application\/pdf/);

  // Station PDF blocks officers (403) and succeeds for authorized commanders (200 PDF-1.4)
  const stDenyRes = await fetch(`${baseUrl}/api/station/reports/after-action.pdf?policeStationId=ps_kkd_one_town`, {
    headers: { Authorization: `Bearer ${off1Token}` }
  });
  assert.equal(stDenyRes.status, 403);

  const stPdf = await fetch(`${baseUrl}/api/station/reports/after-action.pdf?policeStationId=ps_kkd_one_town`, {
    headers: { Authorization: `Bearer ${cityToken}` }
  });
  assert.equal(stPdf.status, 200);
  assert.match(stPdf.headers.get('content-type') || '', /application\/pdf/);
  const stText = Buffer.from(await stPdf.arrayBuffer()).toString('utf8');
  assert.ok(stText.startsWith('%PDF-1.4'));
  assert.ok(stText.includes('INC-R34-001'));

  // Audit log records PDF export and broadcast
  const auditRes = await fetch(`${baseUrl}/api/state/audit-logs`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  }).then((r) => r.json());
  const logs: Array<{ action: string }> = Array.isArray(auditRes)
    ? auditRes
    : auditRes.items || auditRes.logs || auditRes.auditLogs || [];
  assert.ok(logs.some((l) => String(l.action || '').includes('After-Action Report PDF')));
  assert.ok(logs.some((l) => String(l.action || '').includes('Broadcast alert sent')));
});

test('R4.2: Global Express error handler catches malformed JSON with 400 and never leaks stack traces', async () => {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad json'
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'Malformed JSON request body.');
  assert.equal(body.stack, undefined);
});
