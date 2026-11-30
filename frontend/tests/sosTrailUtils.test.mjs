import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  deriveSosVerificationState,
  extractReporterPhone,
  extractSosBreadcrumbs,
  hasCitizenStopSignal,
  isSafeWalkSosIncident
} = require('/tmp/hero-fe-test/utils/sosTrailUtils.js');
const { matchApDistrictByCoords } = require('/tmp/hero-fe-test/utils/apDistricts.js');
const { computeNavigationVector } = require('/tmp/hero-fe-test/utils/offlineMapUtils.js');

const sampleIncident = {
  id: 'alert-abc-123',
  title: 'SafeWalk SOS (MANUAL): +919848012345',
  description: 'Citizen emergency SOS from +919848012345',
  priority: 'P1',
  status: 'Open',
  locationLat: 16.715,
  locationLng: 81.099,
  reporterId: '+919848012345',
  assigneeId: null,
  districtId: 'd_eluru',
  timestamp: 1795887000000,
  timeline: JSON.stringify([
    { timestamp: 1795887000000, lat: 16.711, lng: 81.096, event: 'SafeWalk SOS Triggered (manual)' },
    { timestamp: 1795887030000, lat: 16.715, lng: 81.099, event: 'Location Ping' },
    {
      timestamp: 1795887060000,
      event: 'Citizen Stop SOS (HERO-STOP): Reporter marked Safe',
      isStopSignal: true
    }
  ])
};

test('extractSosBreadcrumbs extracts chronological lat/lng coordinates', () => {
  const trail = extractSosBreadcrumbs(sampleIncident);
  assert.equal(trail.length, 2);
  assert.equal(trail[0].lat, 16.711);
  assert.equal(trail[1].lat, 16.715);
});

test('extractReporterPhone, isSafeWalkSosIncident, and hasCitizenStopSignal work as expected', () => {
  assert.equal(extractReporterPhone(sampleIncident), '+919848012345');
  assert.equal(isSafeWalkSosIncident(sampleIncident), true);
  assert.equal(hasCitizenStopSignal(sampleIncident), true);
});

test('deriveSosVerificationState detects auto-escalation at 3 unstopped pings and AP GPS district matching', () => {
  const escalated = {
    ...sampleIncident,
    id: 'esc-1',
    timeline: JSON.stringify([
      { timestamp: 1, lat: 17.6868, lng: 83.2185, event: 'SafeWalk SOS Triggered (manual)', pingCount: 1 },
      { timestamp: 2, lat: 17.6870, lng: 83.2190, event: 'Location Ping', pingCount: 2 },
      { timestamp: 3, lat: 17.6875, lng: 83.2195, event: 'Location Ping', pingCount: 3 }
    ])
  };
  const v = deriveSosVerificationState(escalated);
  assert.equal(v.pingCount, 3);
  assert.equal(v.verificationStatus, 'escalated_state');

  const dist = matchApDistrictByCoords(17.6868, 83.2185);
  assert.ok(dist);
  assert.equal(dist.code, 'VZG');

  const nav = computeNavigationVector(16.7106, 81.0952, 16.7206, 81.1052);
  assert.ok(nav.distanceMeters > 1000);
  assert.equal(nav.compass, 'NE');
});

test('extractSosBreadcrumbs sorts out-of-order A->B->C pings chronologically and drops invalid (0,0) coordinates', () => {
  const pathIncident = {
    ...sampleIncident,
    id: 'phone-9169225566-1',
    locationLat: 16.979,
    locationLng: 82.251,
    timeline: JSON.stringify([
      { timestamp: 3000, lat: 16.979, lng: 82.251, event: 'Location Ping' },
      { timestamp: 1500, lat: 0, lng: 0, event: 'Location Ping' },
      { timestamp: 1000, lat: 16.978, lng: 82.249, event: 'SafeWalk SOS Triggered (sms-notif)' },
      { timestamp: 2000, lat: 16.9785, lng: 82.250, event: 'Location Ping' }
    ])
  };
  const trail = extractSosBreadcrumbs(pathIncident);
  assert.equal(trail.length, 3);
  assert.deepEqual(
    trail.map(p => [p.timestamp, p.lat, p.lng]),
    [
      [1000, 16.978, 82.249],
      [2000, 16.9785, 82.25],
      [3000, 16.979, 82.251]
    ]
  );
});
