// Rebuild the Cesium 3D viewer and publish it into frontend/public/gis-3d.
// The frontend serves that prebuilt bundle in an iframe, so editing
// gis-3d-explorer/src alone changes nothing until this runs.
// Preserves frontend/public/gis-3d/data files that are not in the explorer
// source (ap_police_stations.geojson / _index.json, used by the 2D app).
import { execSync } from 'node:child_process';
import { cpSync, existsSync, rmSync, copyFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'gis-3d-explorer', 'dist');
const dest = path.join(root, 'frontend', 'public', 'gis-3d');

execSync('npm run build', { cwd: path.join(root, 'gis-3d-explorer'), stdio: 'inherit' });

// Replace code assets (hashed names) but keep existing data/ files.
for (const dir of ['assets', 'cesium']) {
  rmSync(path.join(dest, dir), { recursive: true, force: true });
}
cpSync(dist, dest, { recursive: true, force: true });
// vite-plugin-cesium emits dist/gis-3d/cesium (base path); flatten to dest/cesium.
const nested = path.join(dest, 'gis-3d', 'cesium');
if (existsSync(nested)) {
  renameSync(nested, path.join(dest, 'cesium'));
  rmSync(path.join(dest, 'gis-3d'), { recursive: true, force: true });
}
// Iframe loads viewer.html; keep it identical to the built index.html.
copyFileSync(path.join(dest, 'index.html'), path.join(dest, 'viewer.html'));
console.log('Published 3D viewer to frontend/public/gis-3d (data/ preserved).');
