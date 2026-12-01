import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-p15-test-'));
const tempDbPath = path.join(tempDir, 'hero-p15.db');
process.env.HERO_DB_PATH = tempDbPath;
process.env.HERO_GATEWAY_KEY = 'p15-test-gateway-key';
process.env.JWT_SECRET = 'p15-test-jwt-secret';

import db, { initDatabase } from '../config/db';
import apiRouter from '../routes/api';
import { CloudSyncService } from '../services/sync/CloudSyncService';
import { IncidentService } from '../services/incident/IncidentService';
import { EscalationService } from '../services/incident/EscalationService';
import { DispatchService } from '../services/incident/DispatchService';

initDatabase();

let server: http.Server;
let baseUrl: string;

function signForUser(userId: string, expiresIn: string | number = '1h'): string {
  const u = db
    .prepare(
      'SELECT id, badge_number as badgeNumber, role, name, team_id as teamId, district_id as districtId, city_id as cityId, police_station_id as policeStationId FROM users WHERE id = ?'
    )
    .get(userId) as any;
  assert.ok(u, `Missing user ${userId}`);
  return jwt.sign(u, process.env.JWT_SECRET!, { expiresIn: expiresIn as any });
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
  return { status: res.status, ok: res.ok, body };
}

before(async () => {
  const pinHash = bcrypt.hashSync('testpin123', 10);
  const now = Date.now();
  const insertUser = db.prepare(`
    INSERT OR REPLACE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, account_active, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, 'Available', 95, NULL, ?, ?, ?, 1, ?)
  `);

  insertUser.run('u_p15_state', 'p15_state', pinHash, 'State Admin', 'state_admin', 'd_kkd', null, null, now);
  insertUser.run('u_p15_kkd_cmd', 'p15_kkd_cmd', pinHash, 'KKD Cmd', 'city_commander', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p15_kkd_disp', 'p15_kkd_disp', pinHash, 'KKD Disp', 'city_dispatcher', 'd_kkd', 'city_kkd_kakinada', null, now);
  insertUser.run('u_p15_ps1_cmd', 'p15_ps1_cmd', pinHash, 'One Town SHO', 'station_commander', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p15_off_a', 'p15_off_a', pinHash, 'Officer Arun', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p15_off_b', 'p15_off_b', pinHash, 'Officer Bhaskar', 'officer', 'd_kkd', 'city_kkd_kakinada', 'ps_kkd_one_town', now);
  insertUser.run('u_p15_aditya_cmd', 'p15_aditya_cmd', pinHash, 'Aditya Cmd', 'city_commander', 'd_kkd', 'city_kkd_aditya_university', null, now);

  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);

  server = http.createServer(app);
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
    (server as any)?.closeAllConnections?.();
  } catch {}
  await new Promise<void>(resolve => server.close(() => resolve()));
  try {
    db.close();
  } catch {}
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('Prompt 15 Batch Outbox, Lost-Response Idempotency, Conflict Detection & Checkpointed Delta Recovery', async () => {
  const shoToken = signForUser('u_p15_ps1_cmd');
  const cityCmdToken = signForUser('u_p15_kkd_cmd');
  const offAToken = signForUser('u_p15_off_a');
  const offBToken = signForUser('u_p15_off_b');
  const adityaToken = signForUser('u_p15_aditya_cmd');

  // Create scoped incident & assignment at PS1
  const inc = IncidentService.createIncident(
    'Prompt 15 Outbox Sync Test SOS',
    'Connectivity interruption sync test',
    'P1',
    'u_p15_ps1_cmd',
    16.9535,
    82.2335,
    'd_kkd'
  );
  const asn = DispatchService.createAssignment({
    incidentId: inc.id,
    assigneeType: 'officer',
    assigneeId: 'u_p15_off_a',
    assignedBy: 'u_p15_kkd_disp',
    assignedByRole: 'city_dispatcher',
    notes: 'Dispatch during intermittent network'
  });

  // Capture delta checkpoint before sync operations
  const chk0Res = await apiJson('/api/sync/changes?since=0', {
    headers: { Authorization: `Bearer ${offAToken}` }
  });
  assert.equal(chk0Res.status, 200);
  const chk0 = chk0Res.body.checkpointAt;
  assert.ok(chk0 > 0);

  // Offline Officer A submits batch outbox (status + note), then retries exact same operationId (lost HTTP response simulation)
  const batchPayload = {
    operations: [
      {
        operationId: 'op_p15_ack_1',
        entityId: asn.id,
        entityType: 'assignment_status',
        operationType: 'status_transition',
        sourceApp: 'hero_police',
        idempotencyKey: 'idem_p15_ack_1',
        baseVersion: asn.updatedAt,
        payload: { status: 'acknowledged', notes: 'Acknowledged offline' }
      },
      {
        operationId: 'op_p15_note_1',
        entityId: asn.id,
        entityType: 'assignment_note',
        operationType: 'note',
        sourceApp: 'hero_police',
        idempotencyKey: 'idem_p15_note_1',
        payload: { note: 'Proceeding via alternate route' }
      }
    ]
  };

  const firstBatch = await apiJson('/api/sync/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify(batchPayload)
  });
  assert.equal(firstBatch.status, 200);
  assert.equal(firstBatch.body.results[0].ok, true);
  assert.equal(firstBatch.body.results[0].syncStatus, 'backend_acknowledged');
  assert.equal(firstBatch.body.results[1].ok, true);

  // Lost-response retry returns deduplicated cached receipts without re-mutating!
  const retryBatch = await apiJson('/api/sync/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify(batchPayload)
  });
  assert.equal(retryBatch.status, 200);
  assert.equal(retryBatch.body.results[0].deduplicated, true);
  assert.equal(retryBatch.body.results[1].deduplicated, true);

  // Station note queued offline via /api/sync/batch
  const stationBatch = await apiJson('/api/sync/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${shoToken}` },
    body: JSON.stringify({
      operations: [
        {
          operationId: 'op_p15_st_note_1',
          entityId: inc.id,
          entityType: 'station_note',
          operationType: 'note',
          sourceApp: 'station_portal',
          idempotencyKey: 'idem_p15_st_note_1',
          payload: { note: 'SHO logged road blockade info', policeStationId: 'ps_kkd_one_town' }
        }
      ]
    })
  });
  assert.equal(stationBatch.status, 200);
  assert.equal(stationBatch.body.results[0].ok, true);

  // Command reassigns while Officer A had stale snapshot -> Officer A's stale queued update triggers conflict + records sync_conflicts
  const latestAsn = DispatchService.getAssignmentById(asn.id)!;
  const staleVersion = latestAsn.updatedAt;
  await new Promise(r => setTimeout(r, 5));
  const reassign = DispatchService.reassignAssignment(asn.id, 'officer', 'u_p15_off_b', 'u_p15_kkd_disp', {
    actorName: 'KKD Disp',
    actorRole: 'city_dispatcher',
    reason: 'Reassigned to closer unit'
  });
  assert.equal(reassign.cancelledAssignment.status, 'cancelled');

  const conflictBatch = await apiJson('/api/sync/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify({
      operations: [
        {
          operationId: 'op_p15_stale_enroute',
          entityId: asn.id,
          entityType: 'assignment_status',
          operationType: 'status_transition',
          sourceApp: 'hero_police',
          idempotencyKey: 'idem_p15_stale_enroute',
          baseVersion: staleVersion,
          payload: { status: 'en_route' }
        }
      ]
    })
  });
  assert.equal(conflictBatch.status, 200);
  assert.equal(conflictBatch.body.results[0].ok, false);
  assert.equal(conflictBatch.body.results[0].conflict, true);
  assert.equal(conflictBatch.body.results[0].syncStatus, 'conflict_detected');
  assert.ok(conflictBatch.body.results[0].conflictId);

  // Concurrent city operational settings conflict check
  const initSettings = await apiJson('/api/city/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityCmdToken}` },
    body: JSON.stringify({ contactPhone: '+918842300111' })
  });
  assert.equal(initSettings.status, 200);
  const version1 = initSettings.body.settings.updatedAt;
  await new Promise(r => setTimeout(r, 5));

  const concurrentSettings = await apiJson('/api/city/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityCmdToken}` },
    body: JSON.stringify({ contactPhone: '+918842300222', expectedUpdatedAt: version1 })
  });
  assert.equal(concurrentSettings.status, 200);

  const settingsConflict = await apiJson('/api/city/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityCmdToken}` },
    body: JSON.stringify({
      contactPhone: '+918842300999',
      expectedUpdatedAt: version1
    })
  });
  assert.equal(settingsConflict.status, 409);
  assert.equal(settingsConflict.body.conflict, true);

  // Verify conflicts can be inspected and resolved by City Commander
  const conflictsList = await apiJson('/api/sync/conflicts?status=pending', {
    headers: { Authorization: `Bearer ${cityCmdToken}` }
  });
  assert.equal(conflictsList.status, 200);
  const recordedConflictId = conflictBatch.body.results[0].conflictId;
  assert.ok(conflictsList.body.items.some((c: any) => c.id === recordedConflictId));

  const resolveConflict = await apiJson(`/api/sync/conflicts/${recordedConflictId}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cityCmdToken}` },
    body: JSON.stringify({ resolution: 'resolved' })
  });
  assert.equal(resolveConflict.status, 200);
  assert.equal(resolveConflict.body.conflict.resolutionStatus, 'resolved');

  // Checkpointed delta feed returns updates since chk0 and preserves strict scope isolation (Aditya never sees Kakinada!)
  const deltaOffB = await apiJson(`/api/sync/changes?since=${chk0 - 10}`, {
    headers: { Authorization: `Bearer ${offBToken}` }
  });
  assert.equal(deltaOffB.status, 200);
  assert.ok(deltaOffB.body.changes.assignments.some((a: any) => a.id === reassign.newAssignment.id));

  const deltaAditya = await apiJson('/api/sync/changes?since=0', {
    headers: { Authorization: `Bearer ${adityaToken}` }
  });
  assert.equal(deltaAditya.status, 200);
  assert.equal(deltaAditya.body.changes.incidents.filter((i: any) => i.id === inc.id).length, 0);
});

test('Prompt 15 Security: Expired tokens, deactivated accounts, cross-scope batch ops, and gateway-on-human rejection', async () => {
  // Gateway credentials rejected on human sync routes
  const gwOnSync = await apiJson('/api/sync/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hero-gateway-key': 'p15-test-gateway-key'
    },
    body: JSON.stringify({ operations: [] })
  });
  assert.ok(gwOnSync.status === 401 || gwOnSync.status === 403);

  // Expired token rejected
  const expiredToken = signForUser('u_p15_off_a', -10);
  const expiredRes = await apiJson('/api/sync/changes?since=0', {
    headers: { Authorization: `Bearer ${expiredToken}` }
  });
  assert.ok(expiredRes.status === 401 || expiredRes.status === 403);

  // Deactivated user blocked immediately on sync attempt
  db.prepare('UPDATE users SET account_active = 0 WHERE id = ?').run('u_p15_off_b');
  try {
    const offBToken = signForUser('u_p15_off_b');
    const deactRes = await apiJson('/api/sync/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offBToken}` },
      body: JSON.stringify({ operations: [{ operationId: 'op_blocked', entityType: 'assignment_status', entityId: 'x', payload: {} }] })
    });
    assert.equal(deactRes.status, 403);
  } finally {
    db.prepare('UPDATE users SET account_active = 1 WHERE id = ?').run('u_p15_off_b');
  }

  // Officer cannot modify city_settings inside /api/sync/batch
  const offAToken = signForUser('u_p15_off_a');
  const privEscalation = await apiJson('/api/sync/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offAToken}` },
    body: JSON.stringify({
      operations: [
        {
          operationId: 'op_priv_esc',
          entityId: 'city_kkd_kakinada',
          entityType: 'city_settings',
          operationType: 'update',
          sourceApp: 'hero_police',
          idempotencyKey: 'idem_priv_esc',
          payload: { controlRoomLabel: 'Hacked Label' }
        }
      ]
    })
  });
  assert.equal(privEscalation.status, 200);
  assert.equal(privEscalation.body.results[0].ok, false);
  assert.equal(privEscalation.body.results[0].statusCode, 403);
});

test('Prompt 15 Cloud Synchronization: Simulates Supabase unavailability, backoff retention & full entity upsert recovery', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevNodeKey = process.env.DISTRICT_NODE_KEY;
  const origFetch = globalThis.fetch;

  process.env.SUPABASE_URL = 'https://mock-supabase.local';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
  delete process.env.DISTRICT_NODE_KEY;

  try {
    // Enqueue assignment + escalation alongside incident to verify ALL entity types are pushed (not dropped!)
    CloudSyncService.enqueue('assignment', 'asn_cloud_p15_1', 'd_kkd', {
      id: 'asn_cloud_p15_1',
      incidentId: 'inc_cloud_1',
      districtId: 'd_kkd',
      assigneeType: 'officer',
      assigneeId: 'u_p15_off_a',
      assignedBy: 'u_p15_kkd_disp',
      status: 'assigned',
      priority: 'P1',
      assignedAt: Date.now(),
      updatedAt: Date.now()
    });
    CloudSyncService.enqueue('escalation', 'esc_cloud_p15_1', 'd_kkd', {
      id: 'esc_cloud_p15_1',
      incidentId: 'inc_cloud_1',
      districtId: 'd_kkd',
      cityId: 'city_kkd_kakinada',
      authorityLevel: 'district',
      category: 'critical_oversight',
      reason: 'Offline cloud backup test',
      status: 'submitted',
      submittedBy: 'u_p15_kkd_cmd',
      submittedAt: Date.now(),
      updatedAt: Date.now()
    });

    // Clear any next_retry_at so mock failure runs immediately
    db.prepare("UPDATE cloud_sync_queue SET next_retry_at = NULL WHERE district_id = 'd_kkd'").run();

    // 1. Simulate Supabase Outage (network error / 503)
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Service Unavailable' }), { status: 503 });
    const offlineSync = await CloudSyncService.syncNow('d_kkd');
    assert.equal(offlineSync.success, false);

    const pendingRow = db
      .prepare("SELECT status, sync_status as syncStatus, retry_count as retryCount, next_retry_at as nextRetryAt, last_error as lastError FROM cloud_sync_queue WHERE entity_id = 'asn_cloud_p15_1'")
      .get() as any;
    assert.equal(pendingRow.status, 'pending');
    assert.equal(pendingRow.syncStatus, 'cloud_sync_pending');
    assert.ok(pendingRow.retryCount >= 1);
    assert.ok(pendingRow.nextRetryAt > Date.now());
    assert.ok(pendingRow.lastError);

    // 2. Restore Supabase connectivity (bypass retry cooldown to test immediate recovery)
    db.prepare("UPDATE cloud_sync_queue SET next_retry_at = NULL WHERE district_id = 'd_kkd'").run();
    const uploadedTables: string[] = [];
    globalThis.fetch = async (input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('/rest/v1/')) {
        const tableName = url.split('/rest/v1/')[1].split('?')[0];
        if (init?.method === 'POST') {
          uploadedTables.push(tableName);
        } else if (tableName === 'districts' || tableName === 'teams' || tableName === 'users') {
          return new Response(JSON.stringify([]), { status: 200 });
        }
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const recoveredSync = await CloudSyncService.syncNow('d_kkd');
    assert.equal(recoveredSync.success, true);
    assert.ok(uploadedTables.includes('dispatch_assignments'), 'Assignments must replicate to Supabase');
    assert.ok(uploadedTables.includes('incident_escalations'), 'Escalations must replicate to Supabase');

    const syncedRow = db
      .prepare("SELECT status, sync_status as syncStatus, synced_at as syncedAt FROM cloud_sync_queue WHERE entity_id = 'asn_cloud_p15_1'")
      .get() as any;
    assert.equal(syncedRow.status, 'synced');
    assert.equal(syncedRow.syncStatus, 'cloud_synced');
    assert.ok(syncedRow.syncedAt);

    const statusSummary = CloudSyncService.getStatus('d_kkd');
    assert.ok(statusSummary.cloudCheckpointAt);
  } finally {
    globalThis.fetch = origFetch;
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    else delete process.env.SUPABASE_URL;
    if (prevService !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (prevNodeKey !== undefined) process.env.DISTRICT_NODE_KEY = prevNodeKey;
  }
});
