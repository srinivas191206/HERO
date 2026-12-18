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
const { peerRelayService } = require('/tmp/hero-fe-test/services/mesh/PeerRelayService.js');
const { localDb } = require('/tmp/hero-fe-test/services/queue/OfflineDatabase.js');

test('PeerRelayService records offline incident and merges peer duplicates by ID', async () => {
  globalThis.window.localStorage.clear();

  const saved = await peerRelayService.recordOfflineIncident({
    incidentType: 'collapse',
    title: 'Wall Collapse Near Market',
    description: 'Two-story wall collapsed',
    locationLat: 16.712,
    locationLng: 81.098,
    photoData: 'data:image/jpeg;base64,AAAA',
    peopleAffected: 5,
    reporterId: 'u_off_1',
    reporterName: 'Officer Rao',
    districtId: 'd_eluru'
  });

  assert.ok(saved.id.startsWith('inc_'));
  assert.equal(saved.incidentType, 'collapse');
  assert.equal(saved.peopleAffected, 5);
  assert.equal(saved.syncStatus, 'local_only');

  // Incoming duplicate from another peer with updated peopleAffected
  const merged = peerRelayService.mergeIncomingIncident(
    { ...saved, peopleAffected: 8, description: 'Two-story wall collapsed; 8 trapped' },
    'Officer Kiran'
  );
  assert.equal(merged.isNew, false);
  assert.equal(merged.record.peopleAffected, 8);
  assert.equal(peerRelayService.loadOfflineIncidents().length, 1);

  // Syncs queued offline incidents and marks synced
  const syncRes = await peerRelayService.syncAllPendingIncidents('http://localhost:5001', 'tok', async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.incidents.length, 1);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        createdCount: 1,
        mergedCount: 0,
        results: [{ id: saved.id, incident: { referenceNumber: 'INC-R1TEST' }, created: true, deduplicated: false }]
      })
    };
  });

  assert.equal(syncRes.syncedCount, 1);
  assert.equal(syncRes.remainingCount, 0);
  assert.equal(peerRelayService.loadOfflineIncidents()[0].syncStatus, 'synced');
});

test('PeerRelayService updates local message delivered and read receipts', async () => {
  await localDb.cachedMessages.put({
    id: 'msg_test_1',
    senderId: 'u_1',
    recipientId: 'u_2',
    teamId: null,
    body: 'Hello peer',
    priority: 4,
    timestamp: Date.now(),
    isBroadcast: false,
    deliveryStatus: 'queued',
    syncStatus: 'queued'
  });

  await peerRelayService.applyReceiptLocally({
    id: 'msg_test_1',
    deliveryStatus: 'delivered',
    deliveredAt: 1000
  });
  let msg = await localDb.cachedMessages.get('msg_test_1');
  assert.equal(msg.deliveryStatus, 'delivered');

  await peerRelayService.applyReceiptLocally({
    id: 'msg_test_1',
    deliveryStatus: 'read',
    deliveredAt: 1000,
    readAt: 2000,
    readBy: 'u_2'
  });
  msg = await localDb.cachedMessages.get('msg_test_1');
  assert.equal(msg.deliveryStatus, 'read');
  assert.equal(msg.readAt, 2000);
  assert.equal(msg.readBy, 'u_2');
});
