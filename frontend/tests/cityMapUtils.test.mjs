import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

process.env.NODE_PATH = path.resolve(process.cwd(), 'node_modules');
Module._initPaths();

const require = createRequire(import.meta.url);
const {
  isValidGeoCoordinate,
  clusterMapPoints,
  formatLocationPrecisionLabel
} = require('/tmp/hero-fe-test/utils/mapGeoUtils.js');

test('isValidGeoCoordinate rejects (0,0), NaN, null, and out-of-range coordinates', () => {
  assert.equal(isValidGeoCoordinate(16.9605, 82.2385), true);
  assert.equal(isValidGeoCoordinate(0, 0), false);
  assert.equal(isValidGeoCoordinate(null, 82.2), false);
  assert.equal(isValidGeoCoordinate(95, 82.2), false);
  assert.equal(isValidGeoCoordinate(16.9, 190), false);
  assert.equal(isValidGeoCoordinate(Number.NaN, 82.2), false);
});

test('clusterMapPoints collapses nearby markers at city zoom and expands at street zoom', () => {
  const points = [
    { id: 'a', lat: 16.9601, lng: 82.2361, data: { label: 'A' } },
    { id: 'b', lat: 16.9602, lng: 82.2362, data: { label: 'B' } },
    { id: 'c', lat: 17.0894, lng: 82.0672, data: { label: 'C' } },
    { id: 'invalid', lat: 0, lng: 0, data: { label: 'Invalid' } }
  ];

  const clustered = clusterMapPoints(points, 12);
  assert.equal(clustered.length, 2);
  const group = clustered.find((x) => x.kind === 'cluster');
  assert.ok(group);
  assert.equal(group.count, 2);

  const expanded = clusterMapPoints(points, 16);
  assert.equal(expanded.length, 3);
  assert.ok(expanded.every((x) => x.kind === 'single'));
});

test('formatLocationPrecisionLabel explains approximate vs verified coordinates', () => {
  assert.equal(
    formatLocationPrecisionLabel('missing_or_unavailable', null),
    'No verified coordinates (unmapped)'
  );
  assert.equal(formatLocationPrecisionLabel('approximate', 240), 'Approximate fix (+/- 240m)');
  assert.equal(formatLocationPrecisionLabel('valid', 12), 'GPS fix (+/- 12m)');
});
