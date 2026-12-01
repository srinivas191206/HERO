import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Minimal localStorage shim for Node unit tests
const storageMap = new Map();
globalThis.window = {
  localStorage: {
    getItem: key => (storageMap.has(key) ? storageMap.get(key) : null),
    setItem: (key, val) => storageMap.set(key, String(val)),
    removeItem: key => storageMap.delete(key),
    clear: () => storageMap.clear()
  }
};

const require = createRequire(import.meta.url);
const { MissionOfflineQueue } = require('/tmp/hero-fe-test/services/mission/MissionOfflineQueue.js');

test('MissionOfflineQueue caches missions and flushes offline actions chronologically', async () => {
  globalThis.window.localStorage.clear();
  const userId = 'u_off_1';

  MissionOfflineQueue.saveCachedMissions(userId, [
    {
      id: 'asn_1',
      incidentId: 'inc_1',
      districtId: 'd_kkd',
      assigneeType: 'officer',
      assigneeId: userId,
      assignedBy: 'disp_1',
      status: 'assigned',
      priority: 'P1',
      assignedAt: 1000,
      updatedAt: 2000
    }
  ]);

  assert.equal(MissionOfflineQueue.loadCachedMissions(userId).length, 1);

  MissionOfflineQueue.enqueueAction(userId, {
    assignmentId: 'asn_1',
    kind: 'status',
    targetStatus: 'acknowledged',
    expectedUpdatedAt: 2000
  });
  MissionOfflineQueue.enqueueAction(userId, {
    assignmentId: 'asn_1',
    kind: 'note',
    note: 'Departing station',
    expectedUpdatedAt: 2000
  });

  const calledUrls = [];
  const mockFetch = async (url, init) => {
    calledUrls.push({ url, body: JSON.parse(init.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true })
    };
  };

  const result = await MissionOfflineQueue.flushPendingActions(userId, 'http://localhost:5001', 'tok', mockFetch);
  assert.equal(result.syncedCount, 2);
  assert.equal(result.conflictCount, 0);
  assert.equal(result.remaining.length, 0);
  assert.ok(calledUrls[0].url.endsWith('/api/assignments/asn_1/status'));
  assert.equal(calledUrls[0].body.expectedUpdatedAt, 2000);
  assert.ok(calledUrls[0].body.idempotencyKey.startsWith('mob_'));
  assert.ok(calledUrls[1].url.endsWith('/api/assignments/asn_1/notes'));
});

test('MissionOfflineQueue stops and preserves 409 conflict without overwriting cancelled/reassigned state', async () => {
  globalThis.window.localStorage.clear();
  const userId = 'u_off_2';

  MissionOfflineQueue.enqueueAction(userId, {
    assignmentId: 'asn_cancelled',
    kind: 'status',
    targetStatus: 'en_route',
    expectedUpdatedAt: 2000
  });
  MissionOfflineQueue.enqueueAction(userId, {
    assignmentId: 'asn_cancelled',
    kind: 'status',
    targetStatus: 'on_scene',
    expectedUpdatedAt: 2000
  });

  let callCount = 0;
  const conflictFetch = async () => {
    callCount += 1;
    return {
      ok: false,
      status: 409,
      json: async () => ({
        conflict: true,
        error: 'Assignment was cancelled by command.',
        currentAssignment: { id: 'asn_cancelled', status: 'cancelled', updatedAt: 5000 }
      })
    };
  };

  const result = await MissionOfflineQueue.flushPendingActions(userId, 'http://localhost:5001', 'tok', conflictFetch);
  assert.equal(callCount, 1, 'Second queued action on same conflicting mission should be blocked immediately');
  assert.equal(result.conflictCount, 2);
  assert.equal(result.remaining.length, 2);
  assert.equal(result.remaining[0].status, 'conflict');
  assert.equal(result.remaining[0].conflictAssignment.status, 'cancelled');

  const afterDismiss = MissionOfflineQueue.dismissConflictAction(userId, result.remaining[0].id);
  assert.equal(afterDismiss.length, 1);
});
