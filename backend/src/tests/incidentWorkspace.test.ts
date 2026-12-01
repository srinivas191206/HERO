import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p07-test-'));
const tempDbPath = path.join(tempDir, 'hero-p07.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p07-test-gateway-key';
process.env.JWT_SECRET = 'p07-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import { SocketManager } from '../sockets/socketManager';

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

  insertUser.run('u_p07_kkd_cmd', 'p07_kkd_cmd', pinHash, 'KKD City Commander', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p07_kkd_disp', 'p07_kkd_disp', pinHash, 'KKD City Dispatcher', 'city_dispatcher', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p07_aditya_cmd', 'p07_aditya_cmd', pinHash, 'Aditya Campus Cmdr', 'city_commander', 'd_kkd', 'city_kkd_aditya_university', null, now);
  insertUser.run('u_p07_off', 'p07_off', pinHash, 'KKD Patrol Officer', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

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

test('Unified incident queue views, merge duplicate guards, sanitized evidence, and resolved-vs-closed distinction', async () => {
  const cmdToken = signForUser('u_p07_kkd_cmd');
  const dispToken = signForUser('u_p07_kkd_disp');
  const adityaToken = signForUser('u_p07_aditya_cmd');

  // Create two incidents in KKD and one in Aditya Campus
  const createA = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cmdToken}` },
    body: JSON.stringify({
      sourceType: 'safewalk_app',
      sourceEventId: 'p07-inc-a',
      eventType: 'sos_trigger',
      title: 'Surviving KKD Incident A',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      policeStationId: 'ps_kkd_one_town',
      urgencyHint: 'critical'
    })
  });
  const createB = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cmdToken}` },
    body: JSON.stringify({
      sourceType: 'sms_gateway',
      sourceEventId: 'p07-inc-b',
      eventType: 'sms_sos',
      title: 'Duplicate KKD Incident B',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      policeStationId: 'ps_kkd_one_town',
      urgencyHint: 'high'
    })
  });
  const createAditya = await apiJson('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adityaToken}` },
    body: JSON.stringify({
      sourceType: 'safewalk_app',
      sourceEventId: 'p07-inc-aditya',
      eventType: 'sos_trigger',
      title: 'Aditya Cross-City Incident',
      lat: 17.0894,
      lng: 82.0668
    })
  });

  assert.equal(createA.status, 201);
  assert.equal(createB.status, 201);
  assert.equal(createAditya.status, 201);
  const incAId = createA.body.incident.id;
  const incBId = createB.body.incident.id;
  const adityaId = createAditya.body.incident.id;

  // Insert one inline-preview evidence & one private-filesystem-path evidence attached to incA
  const inlineRawB64 = 'iVBORw0KGgo=';
  const inlineHash = crypto.createHash('sha256').update(Buffer.from(inlineRawB64, 'base64')).digest('hex');
  db.prepare(`
    INSERT INTO evidence (id, officer_id, incident_id, district_id, description, file_path, hash, hash_verified, location_lat, location_lng, timestamp)
    VALUES (?, 'u_p07_off', ?, 'd_kkd', 'Inline Image Proof', 'data:image/png;base64,iVBORw0KGgo=', ?, 1, 16.95, 82.23, ?)
  `).run('ev_p07_inline', incAId, inlineHash, Date.now());
  db.prepare(`
    INSERT INTO evidence (id, officer_id, incident_id, district_id, description, file_path, hash, hash_verified, location_lat, location_lng, timestamp)
    VALUES (?, 'u_p07_off', ?, 'd_kkd', 'Private Server File', '/var/private/hero/evidence/secret.mp4', 'deadbeef', 0, 16.95, 82.23, ?)
  `).run('ev_p07_private', incAId, Date.now());

  // Cross-city workspace and merge are blocked with 403
  const crossWorkspace = await apiJson(`/api/incidents/${adityaId}`, {
    headers: { Authorization: `Bearer ${dispToken}` }
  });
  assert.equal(crossWorkspace.status, 403);

  const crossMerge = await apiJson('/api/incidents/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cmdToken}` },
    body: JSON.stringify({ sourceIncidentId: incBId, targetIncidentId: adityaId, reason: 'Cross city attempt' })
  });
  assert.equal(crossMerge.status, 403);

  // Merge B -> A cleanly
  const mergeOk = await apiJson('/api/incidents/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cmdToken}` },
    body: JSON.stringify({ sourceIncidentId: incBId, targetIncidentId: incAId, reason: 'Confirmed same alert' })
  });
  assert.equal(mergeOk.status, 200);
  assert.equal(mergeOk.body.reassignedEventsCount, 1);

  // Repeated / circular merge rejected with 409
  const repeatedMerge = await apiJson('/api/incidents/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cmdToken}` },
    body: JSON.stringify({ sourceIncidentId: incBId, targetIncidentId: incAId, reason: 'Repeat' })
  });
  assert.equal(repeatedMerge.status, 409);

  const mergeIntoMergedTarget = await apiJson('/api/incidents/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cmdToken}` },
    body: JSON.stringify({ sourceIncidentId: incAId, targetIncidentId: incBId, reason: 'Reverse circular' })
  });
  assert.equal(mergeIntoMergedTarget.status, 409);

  // Verify surviving incident workspace payload (events, mergedChildren, allowedTransitions, sanitized evidence)
  const detailA = await apiJson(`/api/incidents/${incAId}`, {
    headers: { Authorization: `Bearer ${dispToken}` }
  });
  assert.equal(detailA.status, 200);
  assert.equal(detailA.body.events.length, 2);
  assert.equal(detailA.body.mergedChildren.length, 1);
  assert.equal(detailA.body.mergedChildren[0].id, incBId);
  assert.ok(Array.isArray(detailA.body.allowedTransitions) && detailA.body.allowedTransitions.includes('resolved'));
  const inlineItem = detailA.body.evidence.find((e: any) => e.id === 'ev_p07_inline');
  const privateItem = detailA.body.evidence.find((e: any) => e.id === 'ev_p07_private');
  assert.equal(inlineItem.retrievalAvailable, true);
  assert.ok(inlineItem.previewDataUri.startsWith('data:image/'));
  assert.equal(privateItem.retrievalAvailable, false);
  assert.equal(privateItem.previewDataUri, null);
  assert.equal('filePath' in privateItem, false);

  // Evidence verification requires evidence:verify (city_dispatcher -> 403, city_commander -> 200)
  const dispVerifyEv = await apiJson('/api/evidence/ev_p07_inline/verify', {
    method: 'POST',
    headers: { Authorization: `Bearer ${dispToken}` }
  });
  const cmdVerifyEv = await apiJson('/api/evidence/ev_p07_inline/verify', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cmdToken}` }
  });
  assert.equal(dispVerifyEv.status, 403);
  assert.equal(cmdVerifyEv.status, 200);
  assert.equal(cmdVerifyEv.body.verified, true);

  // Move A to 'resolved', verify 'resolved' view has A, 'closed' view does not yet have A, and 'merged' view has B
  const resolveRes = await apiJson(`/api/incidents/${incAId}/lifecycle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dispToken}` },
    body: JSON.stringify({ lifecycleState: 'resolved', notes: 'Situation stabilized' })
  });
  assert.equal(resolveRes.status, 200);

  const resolvedView = await apiJson('/api/incidents?enriched=true&view=resolved', {
    headers: { Authorization: `Bearer ${dispToken}` }
  });
  const closedView = await apiJson('/api/incidents?enriched=true&view=closed', {
    headers: { Authorization: `Bearer ${dispToken}` }
  });
  const mergedView = await apiJson('/api/incidents?enriched=true&view=merged', {
    headers: { Authorization: `Bearer ${dispToken}` }
  });
  assert.equal(resolvedView.body.items.some((i: any) => i.id === incAId), true);
  assert.equal(closedView.body.items.some((i: any) => i.id === incAId), false);
  assert.equal(mergedView.body.items.some((i: any) => i.id === incBId && i.mergedIntoIncidentId === incAId), true);
});
