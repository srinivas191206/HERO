import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import express from 'express';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-r1-test-'));
process.env.HERO_DB_PATH = path.join(tempDir, 'r1.db');
process.env.JWT_SECRET = 'r1-test-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import { IncidentService } from '../services/incident/IncidentService';

initDatabase();

let server: http.Server;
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

before(async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', apiRouter);
  await new Promise<void>(resolve => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('R1 Backend: offline incident upsert merges duplicates by ID and persists type, location, photo, peopleAffected', () => {
  const clientId = 'inc_r1_demo_001';
  const officer = db.prepare("SELECT id, district_id as districtId FROM users WHERE role = 'officer' LIMIT 1").get() as {
    id: string;
    districtId: string;
  };
  assert.ok(officer);

  const first = IncidentService.upsertOfflineIncident({
    id: clientId,
    idempotencyKey: `idem_${clientId}`,
    incidentType: 'flood',
    title: 'Bridge Flooding',
    description: 'Water level rising near bridge',
    lat: 16.7107,
    lng: 81.0952,
    peopleAffected: 4,
    photoData: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    reporterId: officer.id,
    districtId: officer.districtId,
    timestamp: Date.now() - 5000,
    relayedVia: ['Phone-2'],
    sourceDeviceId: 'dev_phone1'
  });

  assert.equal(first.created, true);
  assert.equal(first.deduplicated, false);
  assert.equal(first.incident.id, clientId);
  assert.equal(first.incident.incidentType, 'flood');
  assert.equal(first.incident.peopleAffected, 4);
  assert.ok(first.incident.photoData);

  const second = IncidentService.upsertOfflineIncident({
    id: clientId,
    idempotencyKey: `idem_${clientId}`,
    incidentType: 'flood',
    title: 'Bridge Flooding',
    description: 'Water level rising near bridge - 7 stranded',
    lat: 16.7107,
    lng: 81.0952,
    peopleAffected: 7,
    photoData: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    reporterId: officer.id,
    districtId: officer.districtId,
    timestamp: Date.now() - 5000,
    sourceDeviceId: 'dev_phone1'
  });

  assert.equal(second.created, false);
  assert.equal(second.deduplicated, true);
  assert.equal(second.incident.peopleAffected, 7);

  const countRow = db.prepare('SELECT COUNT(*) as c FROM incidents WHERE id = ?').get(clientId) as { c: number };
  assert.equal(countRow.c, 1);

  const evRow = db.prepare('SELECT COUNT(*) as c FROM evidence WHERE incident_id = ?').get(clientId) as { c: number };
  assert.equal(evRow.c, 1);
});

test('R1 Backend HTTP: /api/sync/incidents merges peer-relayed duplicates and /api/messages/read records read receipts', async () => {
  const officers = db
    .prepare("SELECT id, district_id as districtId FROM users WHERE role = 'officer' LIMIT 2")
    .all() as Array<{ id: string; districtId: string }>;
  assert.equal(officers.length, 2);

  const token1 = signForUser(officers[0].id);
  const token2 = signForUser(officers[1].id);
  const relayIncId = 'inc_r1_http_sync_01';

  // Phone 2 syncs Phone 1's relayed incident first
  const syncRes1 = await fetch(`${baseUrl}/api/sync/incidents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token2}` },
    body: JSON.stringify({
      incidents: [
        {
          id: relayIncId,
          idempotencyKey: `idem_${relayIncId}`,
          incidentType: 'fire',
          title: 'Warehouse Fire',
          description: 'Smoke visible',
          locationLat: 16.71,
          locationLng: 81.09,
          peopleAffected: 3,
          photoData: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
          reporterId: officers[0].id,
          timestamp: Date.now() - 2000,
          relayedByPeers: ['Officer-2']
        }
      ]
    })
  });
  assert.equal(syncRes1.status, 200);
  const body1 = await syncRes1.json();
  assert.equal(body1.createdCount, 1);
  assert.equal(body1.mergedCount, 0);

  // Phone 1 later syncs the same incident ID
  const syncRes2 = await fetch(`${baseUrl}/api/sync/incidents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token1}` },
    body: JSON.stringify({
      incidents: [
        {
          id: relayIncId,
          idempotencyKey: `idem_${relayIncId}`,
          incidentType: 'fire',
          title: 'Warehouse Fire',
          description: 'Smoke visible - 6 evacuated',
          locationLat: 16.71,
          locationLng: 81.09,
          peopleAffected: 6,
          reporterId: officers[0].id,
          timestamp: Date.now() - 2000
        }
      ]
    })
  });
  assert.equal(syncRes2.status, 200);
  const body2 = await syncRes2.json();
  assert.equal(body2.createdCount, 0);
  assert.equal(body2.mergedCount, 1);
  assert.equal(body2.results[0].incident.peopleAffected, 6);

  // Officer 1 sends message -> delivered -> Officer 2 marks read -> GET /api/messages shows read receipt
  const msgPost = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token1}` },
    body: JSON.stringify({
      recipientId: officers[1].id,
      body: 'Confirm fire perimeter',
      isBroadcast: false
    })
  });
  assert.equal(msgPost.status, 201);
  const sentMsg = await msgPost.json();
  assert.equal(sentMsg.deliveryStatus, 'delivered');
  assert.ok(sentMsg.deliveredAt);

  const readPost = await fetch(`${baseUrl}/api/messages/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token2}` },
    body: JSON.stringify({ messageIds: [sentMsg.id] })
  });
  assert.equal(readPost.status, 200);
  const readBody = await readPost.json();
  assert.equal(readBody.updated.length, 1);
  assert.equal(readBody.updated[0].deliveryStatus, 'read');
  assert.equal(readBody.updated[0].readBy, officers[1].id);

  const msgsGet = await fetch(`${baseUrl}/api/messages`, {
    headers: { Authorization: `Bearer ${token1}` }
  });
  assert.equal(msgsGet.status, 200);
  const allMsgs = await msgsGet.json();
  const found = allMsgs.find((m: any) => m.id === sentMsg.id);
  assert.equal(found.deliveryStatus, 'read');
  assert.ok(found.readAt);
});
