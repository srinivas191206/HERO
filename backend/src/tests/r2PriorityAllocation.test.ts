import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-r2-test-'));
process.env.HERO_DB_PATH = path.join(tempDir, 'r2.db');
process.env.JWT_SECRET = 'r2-test-jwt-secret';
process.env.HERO_GATEWAY_KEY = 'r2-test-gateway-key';

import db from '../config/db';
import { createHeroApp } from '../index';
import {
  computePriorityScore,
  estimateTravelTimeMinutes,
  findDuplicateCandidates,
  isUnitSuitable,
  R2PriorityService,
  solveOptimalAssignment
} from '../services/recommendations/R2PriorityService';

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
  return jwt.sign(user, process.env.JWT_SECRET!, { algorithm: 'HS256', expiresIn: '1h' });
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
  ins.run('u_r2_disp', 'r2_disp', pinHash, 'R2 District Cmd', 'dispatcher', null, 'd_kkd', null, null, now);
  ins.run('u_r2_city', 'r2_city', pinHash, 'R2 City Cmd', 'city_commander', null, 'd_kkd', 'city_kkd_kakinada', null, now);
  ins.run('u_r2_off1', 'r2_off1', pinHash, 'R2 Officer 1', 'officer', null, 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);

  db.prepare(`
    INSERT OR REPLACE INTO gps_logs (id, officer_id, latitude, longitude, battery, timestamp)
    VALUES ('gps_r2_1', 'u_r2_off1', 16.9535, 82.2335, 95, ?)
  `).run(now);

  // Seed two nearby open incidents within 200 m and 10 min for live triage duplicate check
  db.prepare(`
    INSERT OR REPLACE INTO incidents (id, reference_number, title, category, incident_type, people_affected, priority, status, lifecycle_state, district_id, city_id, police_station_id, location_lat, location_lng, reporter_id, timeline, timestamp, updated_at)
    VALUES
      ('inc_r2_a', 'INC-R2-A', 'Medical Emergency', 'medical', 'medical', 4, 'P1', 'Open', 'received', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', 16.9550, 82.2340, '+919000000101', '[]', ?, ?),
      ('inc_r2_b', 'INC-R2-B', 'Duplicate Medical Call', 'medical', 'medical', 2, 'P1', 'Open', 'received', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', 16.9555, 82.2344, '+919000000102', '[]', ?, ?)
  `).run(now - 180_000, now - 180_000, now - 60_000, now - 60_000);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  socketManager.stop();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    db.close();
  } catch {}
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('R2.1: Priority score uses incident type, people affected (capped 25), waiting time (capped 60m), and legacy P1 SOS fallback', () => {
  const now = 1_766_100_000_000;

  const medical = computePriorityScore(
    { incidentType: 'medical', peopleAffected: 10, createdAtMs: now - 20 * 60_000 },
    now
  );
  // 45 + 4*10 + 1.5*20 = 115
  assert.equal(medical.score, 115);

  const lawOrder = computePriorityScore(
    { incidentType: 'law_order', peopleAffected: 1, createdAtMs: now - 5 * 60_000 },
    now
  );
  // 24 + 4*1 + 1.5*5 = 35.5
  assert.equal(lawOrder.score, 35.5);
  assert.ok(medical.score > lawOrder.score);

  const capped = computePriorityScore(
    { incidentType: 'medical', peopleAffected: 100, createdAtMs: now - 200 * 60_000 },
    now
  );
  // Max bound = 45 + 4*25 + 1.5*60 = 235
  assert.equal(capped.score, 235);

  const legacyP1Sos = computePriorityScore(
    { incidentType: null, category: 'sos', priority: 'P1', peopleAffected: 0, createdAtMs: now },
    now
  );
  assert.equal(legacyP1Sos.typeWeight, 40);
});

test('R2.2: Suitability matrix and optimal assignment choose nearest suitable unit by travel time', () => {
  assert.equal(isUnitSuitable('patrol', 'fire'), false);
  assert.equal(isUnitSuitable('fire', 'fire'), true);
  assert.equal(isUnitSuitable('ambulance', 'medical'), true);

  const tAmb = estimateTravelTimeMinutes(5000, 'ambulance');
  // 60 * ((5 * 1.30) / 42) = 9.2857
  assert.ok(Math.abs(tAmb - 9.2857) < 0.01);

  const now = Date.now();
  const units = [
    { id: 'u_patrol_near', unitType: 'patrol', lat: 16.9551, lng: 82.2341 },
    { id: 'u_fire_mid', unitType: 'fire', lat: 16.9600, lng: 82.2400 },
    { id: 'u_fire_far', unitType: 'fire', lat: 17.0500, lng: 82.1000 }
  ];
  const incidents = [
    {
      id: 'inc_fire',
      incidentType: 'fire',
      peopleAffected: 5,
      lat: 16.9550,
      lng: 82.2340,
      createdAtMs: now - 10 * 60_000,
      priorityScore: 75
    }
  ];

  const matches = solveOptimalAssignment(units, incidents);
  assert.equal(matches.length, 1);
  // Patrol is unsuitable for fire even though closest; nearer fire unit beats farther fire unit
  assert.equal(matches[0].unitId, 'u_fire_mid');
});

test('R2.3: 30-incident / 6-unit simulation beats FCFS average response time by >= 20%', () => {
  const sim = R2PriorityService.runSimulation({ incidentCount: 30, unitCount: 6, seed: 42 });
  assert.equal(sim.incidentCount, 30);
  assert.equal(sim.unitCount, 6);
  assert.equal(sim.fcfs.assignedCount, 30);
  assert.equal(sim.r2.assignedCount, 30);
  assert.ok(
    sim.improvementPct >= 20,
    `Expected >= 20% response-time reduction over FCFS, got ${sim.improvementPct}%`
  );
  assert.equal(sim.targetMet, true);
  assert.ok(sim.duplicateCandidates.length >= 1);
});

test('R2.4: Duplicate detector flags pairs within 200 m and 10 min and excludes pairs outside thresholds', () => {
  const base = 1_766_100_000_000;
  const candidates = findDuplicateCandidates([
    { id: 'A', lat: 16.955, lng: 82.234, createdAtMs: base },
    { id: 'B', lat: 16.9555, lng: 82.2344, createdAtMs: base + 4 * 60_000 }, // ~70 m, 4 min -> MATCH
    { id: 'C', lat: 16.9555, lng: 82.2344, createdAtMs: base + 15 * 60_000 }, // ~70 m, 15 min -> NO MATCH (time > 10m)
    { id: 'D', lat: 16.960, lng: 82.240, createdAtMs: base + 2 * 60_000 } // ~840 m, 2 min -> NO MATCH (dist > 200m)
  ]);

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].incidentAId, 'A');
  assert.equal(candidates[0].incidentBId, 'B');
  assert.ok(candidates[0].distanceMeters <= 200);
  assert.ok(candidates[0].timeDiffMinutes <= 10);
});

test('R2 HTTP API: /api/r2/triage and /api/r2/simulate enforce RBAC (403 for officer), validate inputs (400), and return results', async () => {
  const offToken = sign({
    id: 'u_r2_off1',
    badgeNumber: 'r2_off1',
    role: 'officer',
    name: 'R2 Officer 1',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada',
    policeStationId: 'ps_kkd_one_town'
  });
  const cityToken = sign({
    id: 'u_r2_city',
    badgeNumber: 'r2_city',
    role: 'city_commander',
    name: 'R2 City Cmd',
    districtId: 'd_kkd',
    cityId: 'city_kkd_kakinada'
  });

  const denyTriage = await fetch(`${baseUrl}/api/r2/triage`, {
    headers: { Authorization: `Bearer ${offToken}` }
  });
  assert.equal(denyTriage.status, 403);

  const okTriage = await fetch(`${baseUrl}/api/r2/triage`, {
    headers: { Authorization: `Bearer ${cityToken}` }
  });
  assert.equal(okTriage.status, 200);
  const triageBody = (await okTriage.json()) as any;
  assert.equal(triageBody.advisoryOnly, true);
  assert.ok(triageBody.duplicateCandidates.length >= 1);

  const badSim = await fetch(`${baseUrl}/api/r2/simulate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cityToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ incidentCount: 2, unitCount: 6 })
  });
  assert.equal(badSim.status, 400);

  const okSim = await fetch(`${baseUrl}/api/r2/simulate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cityToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ incidentCount: 30, unitCount: 6, seed: 42 })
  });
  assert.equal(okSim.status, 200);
  const simBody = (await okSim.json()) as any;
  assert.equal(simBody.targetMet, true);
  assert.ok(simBody.improvementPct >= 20);
});
