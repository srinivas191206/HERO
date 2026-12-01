import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

process.env.NODE_PATH = path.resolve(process.cwd(), 'node_modules');
Module._initPaths();

const require = createRequire(import.meta.url);
const {
  computeStraightLineMeters,
  formatStraightLineDistance,
  formatExposureStatusLabel,
  pointInPolygonRing,
  validateFeatureCollectionSummary
} = require('/tmp/hero-fe-test/utils/gisAnalysisUtils.js');

test('computeStraightLineMeters and formatStraightLineDistance always label straight-line metric', () => {
  const d = computeStraightLineMeters(16.96, 82.24, 16.97, 82.24);
  assert.ok(d > 1000 && d < 1200);
  assert.equal(formatStraightLineDistance(850), '850 m (straight-line)');
  assert.equal(formatStraightLineDistance(2400), '2.40 km (straight-line)');
  assert.equal(formatStraightLineDistance(null), 'Unknown distance');
});

test('formatExposureStatusLabel distinguishes uncertain overlap from confirmed inside exposure', () => {
  assert.equal(
    formatExposureStatusLabel('uncertain_boundary_overlap').label,
    'Uncertain Overlap (GPS Radius Crosses Edge)'
  );
  assert.equal(formatExposureStatusLabel('inside_confirmed').label, 'Inside Reference Envelope');
  assert.equal(formatExposureStatusLabel('unknown_no_coordinates').label, 'Unknown (No Coordinates)');
});

test('pointInPolygonRing and validateFeatureCollectionSummary validate coordinates & CRS', () => {
  const ring = [
    [82.23, 16.94],
    [82.26, 16.94],
    [82.26, 16.97],
    [82.23, 16.97],
    [82.23, 16.94]
  ];
  assert.equal(pointInPolygonRing(82.245, 16.955, ring), true);
  assert.equal(pointInPolygonRing(82.1, 16.955, ring), false);

  const summary = validateFeatureCollectionSummary({
    type: 'FeatureCollection',
    crs: { properties: { name: 'EPSG:4326' } },
    features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [82.24, 16.96] } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] } }
    ]
  });
  assert.equal(summary.valid, true);
  assert.equal(summary.crs, 'EPSG:4326');
  assert.equal(summary.validFeatureCount, 1);
  assert.equal(summary.invalidFeatureCount, 1);
});
