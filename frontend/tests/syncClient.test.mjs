import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

process.env.NODE_PATH = path.resolve(process.cwd(), 'node_modules');
Module._initPaths();

const storageMap = new Map();
globalThis.window = {
  localStorage: {
    get length() {
      return storageMap.size;
    },
    key: idx => Array.from(storageMap.keys())[idx] ?? null,
    getItem: key => (storageMap.has(key) ? storageMap.get(key) : null),
    setItem: (key, val) => storageMap.set(key, String(val)),
    removeItem: key => storageMap.delete(key),
    clear: () => storageMap.clear()
  }
};

const require = createRequire(import.meta.url);
const { SyncClient } = require('/tmp/hero-fe-test/services/sync/SyncClient.js');

function makeFakeJwt(payloadObj) {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${h}.${p}.sig`;
}

test('SyncClient isolates cached portal snapshots per user and scope and clears all caches on logout', async () => {
  globalThis.window.localStorage.clear();

  SyncClient.savePortalSnapshot('city_overview', 'u_kkd_1', 'city_kkd_kakinada', { active: 4 });
  assert.equal(SyncClient.loadPortalSnapshot('city_overview', 'u_kkd_1', 'city_kkd_kakinada')?.data.active, 4);
  assert.equal(SyncClient.loadPortalSnapshot('city_overview', 'u_other', 'city_kkd_kakinada'), null);
  assert.equal(SyncClient.loadPortalSnapshot('city_overview', 'u_kkd_1', 'city_kkd_aditya_university'), null);

  await SyncClient.clearAllLocalOperationalCaches();
  assert.equal(SyncClient.loadPortalSnapshot('city_overview', 'u_kkd_1', 'city_kkd_kakinada'), null);
});

test('SyncClient rejects expired local JWTs and preserves conflicts/unknown outcomes safely', async () => {
  globalThis.window.localStorage.clear();
  const expiredToken = makeFakeJwt({ exp: Math.floor(Date.now() / 1000) - 60 });
  const freshToken = makeFakeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });

  assert.equal(SyncClient.isLocalJwtExpired(expiredToken), true);
  assert.equal(SyncClient.isLocalJwtExpired(freshToken), false);

  const userId = 'u_station_1';
  const ops = SyncClient.enqueueOperation(userId, {
    entityId: 'inc_1',
    entityType: 'station_note',
    operationType: 'note',
    sourceApp: 'station_portal',
    districtId: 'd_kkd',
    policeStationId: 'ps_kkd_one_town',
    payload: { note: 'Offline note' }
  });
  assert.equal(ops[0].syncStatus, 'pending_sync');

  // Dropped network marks outcome_unknown instead of deleting
  const dropRes = await SyncClient.flushOutbox(userId, 'http://localhost:5001', freshToken, async () => {
    throw new Error('Network dropped');
  });
  assert.equal(dropRes.remaining.length, 1);
  assert.equal(dropRes.remaining[0].syncStatus, 'outcome_unknown');

  // Reconnect with conflict preserves conflict_detected
  storageMap.set(`hero_portal_outbox_${userId}`, JSON.stringify([{ ...dropRes.remaining[0], nextRetryAt: 0 }]));
  const cnfRes = await SyncClient.flushOutbox(userId, 'http://localhost:5001', freshToken, async () => ({
    ok: false,
    status: 200,
    json: async () => ({
      results: [
        {
          operationId: dropRes.remaining[0].operationId,
          ok: false,
          statusCode: 409,
          conflict: true,
          syncStatus: 'conflict_detected',
          conflictId: 'cnf_1',
          error: 'Stale version'
        }
      ]
    })
  }));
  assert.equal(cnfRes.conflicts, 1);
  assert.equal(cnfRes.remaining[0].syncStatus, 'conflict_detected');
});
