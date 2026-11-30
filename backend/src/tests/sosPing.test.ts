import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'node:http';

// Isolate SQLite DB before importing db / services
const tempDbPath = path.join(os.tmpdir(), `hero-sos-test-${Date.now()}.db`);
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'test-gateway-key-123';

import db, { initDatabase } from '../config/db';
import { IncidentService } from '../services/incident/IncidentService';
import apiRouter from '../routes/api';

initDatabase();

after(() => {
  try {
    db.close();
  } catch {}
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${tempDbPath}${suffix}`;
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

test('IncidentService.upsertSafeWalkSosPing creates new P1 SOS and appends 30s trail without duplicating incident rows', () => {
  const alertId = 'safewalk-alert-101';
  const t1 = 1795885000;
  const t2 = 1795885030;
  const t3 = 1795885060;

  const first = IncidentService.upsertSafeWalkSosPing({
    alertId,
    lat: 16.7106,
    lng: 81.0952,
    trigger: 'manual',
    userPhone: '+919848011111',
    timestamp: t1,
    status: 'ping'
  });

  assert.equal(first.created, true);
  assert.equal(first.incident.id, alertId);
  assert.equal(first.incident.priority, 'P1');
  assert.equal(first.incident.status, 'Open');
  assert.equal(first.incident.reporterId, '+919848011111');

  const second = IncidentService.upsertSafeWalkSosPing({
    alertId,
    lat: 16.7121,
    lng: 81.0975,
    trigger: 'manual',
    userPhone: '+919848011111',
    timestamp: t2,
    status: 'ping'
  });

  assert.equal(second.created, false);
  assert.equal(second.incident.locationLat, 16.7121);
  assert.equal(second.incident.locationLng, 81.0975);

  // Replaying identical ping should be deduplicated
  IncidentService.upsertSafeWalkSosPing({
    alertId,
    lat: 16.7121,
    lng: 81.0975,
    trigger: 'manual',
    userPhone: '+919848011111',
    timestamp: t2,
    status: 'ping'
  });

  const stopRes = IncidentService.upsertSafeWalkSosPing({
    alertId,
    timestamp: t3,
    userPhone: '+919848011111',
    status: 'stop'
  });

  assert.equal(stopRes.created, false);
  assert.equal(stopRes.isStop, true);

  const countRow = db.prepare('SELECT COUNT(*) as c FROM incidents WHERE id = ?').get(alertId) as { c: number };
  assert.equal(countRow.c, 1);

  const timeline = JSON.parse(stopRes.incident.timeline) as Array<{
    lat?: number | null;
    lng?: number | null;
    event: string;
    isStopSignal?: boolean;
  }>;
  assert.equal(timeline.length, 3);
  assert.equal(timeline[1].event, 'Location Ping');
  assert.equal(timeline[1].lat, 16.7121);
  assert.equal(timeline[2].isStopSignal, true);
});

test('Concurrent multi-victim alerts keep independent alertIds and support false_alarm closure', () => {
  const alertA = 'multi-victim-a';
  const alertB = 'multi-victim-b';

  IncidentService.upsertSafeWalkSosPing({
    alertId: alertA,
    lat: 16.72,
    lng: 81.1,
    trigger: 'accident',
    userPhone: '+919000000001',
    timestamp: 1795886000
  });
  IncidentService.upsertSafeWalkSosPing({
    alertId: alertB,
    lat: 17.68,
    lng: 83.22,
    trigger: 'voice',
    userPhone: '+919000000002',
    timestamp: 1795886010
  });

  const closed = IncidentService.updateStatus(alertA, 'Closed', 'u_disp1', 'false_alarm');
  assert.ok(closed);
  assert.equal(closed.status, 'Closed');
  const tl = JSON.parse(closed.timeline) as Array<{ event: string; reason?: string }>;
  assert.equal(tl[tl.length - 1].reason, 'false_alarm');

  const activeB = IncidentService.getIncidentById(alertB);
  assert.ok(activeB);
  assert.equal(activeB.status, 'Open');
  assert.equal(activeB.reporterId, '+919000000002');
});

test('POST /api/incidents/sos-ping enforces gateway/JWT auth and deduplicates HTTP/SMS upserts', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Unauthorized request fails
    const unauth = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alertId: 'x', lat: 16.7, lng: 81.1 })
    });
    assert.equal(unauth.status, 401);

    // 2. First gateway SOS creates 201 incident
    const alertId = 'http-test-alert-1';
    const first = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': 'test-gateway-key-123'
      },
      body: JSON.stringify({
        alertId,
        lat: 16.7111,
        lng: 81.0961,
        trigger: 'manual',
        userPhone: '+919111122222',
        timestamp: 1795887000,
        status: 'ping'
      })
    });
    assert.equal(first.status, 201);
    const firstJson = (await first.json()) as { created: boolean; incident: { id: string; priority: string } };
    assert.equal(firstJson.created, true);
    assert.equal(firstJson.incident.priority, 'P1');

    // 3. Second gateway SMS rawMessage upserts cleanly with 200
    const second = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': 'test-gateway-key-123'
      },
      body: JSON.stringify({
        rawMessage: `HERO-SOS|${alertId}|16.71500|81.09900|manual|+919111122222|1795887030`
      })
    });
    assert.equal(second.status, 200);
    const secondJson = (await second.json()) as {
      created: boolean;
      autoEscalated: boolean;
      incident: { timeline: string; locationLat: number; pingCount: number; verificationStatus: string };
    };
    assert.equal(secondJson.created, false);
    assert.equal(secondJson.autoEscalated, false);
    assert.equal(secondJson.incident.locationLat, 16.715);
    assert.equal(secondJson.incident.pingCount, 2);
    assert.equal(JSON.parse(secondJson.incident.timeline).length, 2);

    // 4. Third unstopped 30s ping auto-escalates directly to Main Command / State Admin
    const third = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hero-gateway-key': 'test-gateway-key-123'
      },
      body: JSON.stringify({
        rawMessage: `HERO-SOS|${alertId}|16.71800|81.10200|manual|+919111122222|1795887060`
      })
    });
    assert.equal(third.status, 200);
    const thirdJson = (await third.json()) as {
      autoEscalated: boolean;
      incident: { pingCount: number; verificationStatus: string; escalatedAt: number | null };
    };
    assert.equal(thirdJson.autoEscalated, true);
    assert.equal(thirdJson.incident.pingCount, 3);
    assert.equal(thirdJson.incident.verificationStatus, 'escalated_state');
    assert.ok(thirdJson.incident.escalatedAt && thirdJson.incident.escalatedAt > 0);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('Receiver call queue no_response escalation, district routing, and rescue progress transitions', () => {
  const alertId = 'call-queue-alert-1';
  IncidentService.upsertSafeWalkSosPing({
    alertId,
    lat: 17.6868,
    lng: 83.2185,
    trigger: 'manual',
    userPhone: '+919777788888',
    timestamp: 1795888000,
    status: 'ping'
  });

  const calling = IncidentService.recordVerificationAction(alertId, 'calling', 'receiver_1');
  assert.ok(calling);
  assert.equal(calling.verificationStatus, 'calling');
  assert.equal(calling.callAttempts, 1);

  const noResp = IncidentService.recordVerificationAction(alertId, 'no_response', 'receiver_1');
  assert.ok(noResp);
  assert.equal(noResp.verificationStatus, 'escalated_state');
  assert.equal(noResp.callAttempts, 2);
  assert.equal(noResp.districtId, 'd_vzg');

  const routed = IncidentService.routeIncidentToDistrict(alertId, 'd_eluru', 'u_state1');
  assert.ok(routed);
  assert.equal(routed.districtId, 'd_eluru');
  assert.equal(routed.verificationStatus, 'assigned_district');

  // Seed temporary rescue officer and assign
  db.prepare(`
    INSERT OR IGNORE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id)
    VALUES ('u_rescue_1', 'r1', 'hash', 'Rescue Unit 1', 'officer', 'Available', 100, 't_rescue', 'd_eluru')
  `).run();

  const dispatched = IncidentService.assignOfficer(alertId, 'u_rescue_1', 'u_disp1', 't_rescue');
  assert.ok(dispatched);
  assert.equal(dispatched.status, 'Dispatched');
  assert.equal(dispatched.verificationStatus, 'dispatched_rescue');
  assert.equal(dispatched.assignedTeamId, 't_rescue');

  const rescued = IncidentService.updateOfficerRescueProgress(alertId, 'u_rescue_1', 'rescued', 'Citizen safe');
  assert.ok(rescued);
  assert.equal(rescued.status, 'Resolved');
  assert.equal(rescued.verificationStatus, 'resolved');
});

test('Sequential SMS notifications from same phone group into ordered A->B->C trail, enforce idempotency, and allow GPS-less SOS', async () => {
  process.env.HERO_GATEWAY_KEY = 'test-gateway-key-123';
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Path A from +919169225566 (GPS-less first text)
    const msgA = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'test-gateway-key-123' },
      body: JSON.stringify({
        alertId: 'notif-919169225566-100',
        userPhone: '+919169225566',
        trigger: 'sms-notif',
        rawMessage: 'SOS Need urgent help near market',
        idempotencyKey: 'idem-a-100',
        timestamp: 1795960000
      })
    });
    assert.equal(msgA.status, 201);
    const jsonA = (await msgA.json()) as { acknowledged: boolean; incidentId: string; created: boolean };
    assert.equal(jsonA.acknowledged, true);
    assert.equal(jsonA.created, true);

    // Path B from same phone with different notif- ID and GPS coordinates
    const msgB = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'test-gateway-key-123' },
      body: JSON.stringify({
        alertId: 'notif-919169225566-105',
        lat: 16.9785,
        lng: 82.2502,
        userPhone: '+919169225566',
        trigger: 'sms-notif',
        rawMessage: 'SOS Moving east https://www.google.com/maps?q=16.9785,82.2502',
        idempotencyKey: 'idem-b-105',
        timestamp: 1795960120
      })
    });
    assert.equal(msgB.status, 200);
    const jsonB = (await msgB.json()) as { acknowledged: boolean; incidentId: string; created: boolean; incident: { pingCount: number } };
    assert.equal(jsonB.acknowledged, true);
    assert.equal(jsonB.created, false);
    assert.equal(jsonB.incidentId, jsonA.incidentId);

    // Duplicate retry of Path B must be idempotently deduplicated
    const replayB = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'test-gateway-key-123' },
      body: JSON.stringify({
        alertId: 'notif-919169225566-105',
        lat: 16.9785,
        lng: 82.2502,
        userPhone: '+919169225566',
        trigger: 'sms-notif',
        rawMessage: 'SOS Moving east https://www.google.com/maps?q=16.9785,82.2502',
        idempotencyKey: 'idem-b-105',
        timestamp: 1795960120
      })
    });
    assert.equal(replayB.status, 200);
    const replayJson = (await replayB.json()) as { deduplicated: boolean; incident: { pingCount: number } };
    assert.equal(replayJson.deduplicated, true);
    assert.equal(replayJson.incident.pingCount, 2);

    // Path C from same phone appends in order & preserves timeline
    const msgC = await fetch(`${baseUrl}/api/incidents/sos-ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hero-gateway-key': 'test-gateway-key-123' },
      body: JSON.stringify({
        alertId: 'notif-919169225566-109',
        lat: 16.9799,
        lng: 82.2525,
        userPhone: '+919169225566',
        trigger: 'sms-notif',
        rawMessage: 'SOS Point C https://www.google.com/maps?q=16.9799,82.2525',
        idempotencyKey: 'idem-c-109',
        timestamp: 1795960240
      })
    });
    assert.equal(msgC.status, 200);
    const jsonC = (await msgC.json()) as {
      incidentId: string;
      incident: { pingCount: number; timeline: string; locationLat: number; locationLng: number };
    };
    assert.equal(jsonC.incidentId, jsonA.incidentId);
    assert.equal(jsonC.incident.pingCount, 3);
    assert.equal(jsonC.incident.locationLat, 16.9799);
    const tl = JSON.parse(jsonC.incident.timeline) as Array<{ timestamp: number; rawMessage?: string; mapsUrl?: string }>;
    assert.ok(tl.length >= 3);
    assert.ok(tl[0].timestamp <= tl[1].timestamp && tl[1].timestamp <= tl[2].timestamp);
    assert.equal(tl[0].rawMessage, 'SOS Need urgent help near market');
    assert.equal(tl[1].mapsUrl, 'https://www.google.com/maps?q=16.9785,82.2502');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
