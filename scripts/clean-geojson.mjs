// Clean + clarify the 3D viewer's GeoJSON in gis-3d-explorer/public/data.
// - rounds coordinates to 6dp (~0.1 m), enough for a demo, smaller files
// - replaces generic building/road names with honest display names
// - adds display_name, height_estimated, category and metadata notes
// - builds emergency_facilities.geojson from data already in the repo
//   (hospitals, bus/rail stations, landmarks, nearby police stations)
//   with data_status marking seed/mock values. No invented locations.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'gis-3d-explorer', 'public', 'data');
const round = (n, dp = 6) => (typeof n === 'number' ? Number(n.toFixed(dp)) : n);
const roundCoords = (c) => (Array.isArray(c)
  ? (typeof c[0] === 'number' ? [round(c[0]), round(c[1]), ...c.slice(2)] : c.map(roundCoords))
  : c);

function load(name) { return JSON.parse(readFileSync(path.join(dataDir, name), 'utf8')); }
function save(name, obj) { writeFileSync(path.join(dataDir, name), JSON.stringify(obj, null, 2) + '\n'); }
function meta(title, notes) {
  return { title, cleaned: 'scripts/clean-geojson.mjs', coordinate_precision: '6dp', notes };
}

// Buildings
{
  const d = load('unified_buildings.geojson');
  for (const f of d.features) {
    const p = f.properties;
    f.geometry.coordinates = roundCoords(f.geometry.coordinates);
    if (Array.isArray(p.centroid)) p.centroid = p.centroid.map((n) => round(n));
    const generic = !p.name || /^(HOUSE|SERVICE|RESIDENTIAL|APARTMENTS|WAREHOUSE|INDUSTRIAL|RETAIL) Building$/.test(p.name) || /^Building #/.test(p.name);
    p.display_name = generic ? `Unnamed ${p.building || 'building'} (${p.zone || 'Kakinada'})` : p.name;
    p.height_estimated = p.height_source === 'estimated';
    p.category = p.zone?.includes('Aditya') ? 'campus_building' : 'city_building';
    delete p.tags;
  }
  d.metadata = meta('Aditya campus + Kakinada buildings (3D extrusions)',
    'Footprints from OSM. 97% of heights are estimated from building type/levels, not surveyed; height_estimated flags those. Generic OSM names replaced in display_name only.');
  save('unified_buildings.geojson', d);
  console.log('buildings', d.features.length);
}

// Roads
{
  const d = load('unified_roads.geojson');
  for (const f of d.features) {
    const p = f.properties;
    f.geometry.coordinates = roundCoords(f.geometry.coordinates);
    p.display_name = (!p.name || p.name === 'Road')
      ? `${p.highway || 'local'} road (unnamed in OSM)` : p.name;
    p.category = p.is_campus ? 'campus_road' : 'city_road';
  }
  d.metadata = meta('Aditya + Kakinada roads', 'OSM road centrelines. Unnamed roads labelled by highway class in display_name.');
  save('unified_roads.geojson', d);
  console.log('roads', d.features.length);
}

// Districts: add centre + clarify temperature is historical peak, not live
{
  const d = load('ap_districts.geojson');
  const bbox = (coords, b = [180, 90, -180, -90]) => {
    if (typeof coords[0] === 'number') {
      b[0] = Math.min(b[0], coords[0]); b[1] = Math.min(b[1], coords[1]);
      b[2] = Math.max(b[2], coords[0]); b[3] = Math.max(b[3], coords[1]);
    } else coords.forEach((c) => bbox(c, b));
    return b;
  };
  for (const f of d.features) {
    f.geometry.coordinates = roundCoords(f.geometry.coordinates);
    const [w, s, e, n] = bbox(f.geometry.coordinates);
    f.properties.center_lng = round((w + e) / 2, 5);
    f.properties.center_lat = round((s + n) / 2, 5);
    f.properties.historical_peak_tmax_c = f.properties.peak_tmax;
  }
  d.metadata = meta('Andhra Pradesh 28 district boundaries',
    'peak_tmax / historical_peak_tmax_c is a historical peak reference value, not live weather. center_lat/lng are bbox centres.');
  save('ap_districts.geojson', d);
  console.log('districts', d.features.length);
}

// Emergency facilities: combine existing seed data, clearly labelled
{
  const features = [];
  const add = (name, category, lng, lat, extra = {}) => {
    if (typeof lng !== 'number' || typeof lat !== 'number') return;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [round(lng), round(lat)] },
      properties: { name, display_name: name, category, data_status: 'seed', ...extra }
    });
  };
  for (const f of load('unified_hospitals.geojson').features) {
    const [lng, lat] = f.geometry.coordinates;
    add(f.properties.name, 'hospital', lng, lat, { beds: f.properties.beds, emergency: f.properties.emergency, address: f.properties.address });
  }
  for (const f of load('unified_bus_stations.geojson').features) {
    const [lng, lat] = f.geometry.coordinates;
    add(f.properties.name, 'bus_station', lng, lat, { operator: f.properties.operator, location: f.properties.location });
  }
  for (const f of load('unified_railway_stations.geojson').features) {
    const [lng, lat] = f.geometry.coordinates;
    add(f.properties.name, 'railway_station', lng, lat, { code: f.properties.code, platforms: f.properties.platforms });
  }
  for (const lm of load('unified_landmarks.json')) {
    add(lm.name, 'landmark', lm.longitude, lm.latitude, { description: lm.description, group: lm.category });
  }
  // Nearby police stations from the shipped station dataset (real lat/lng props)
  const policePath = path.join(root, 'frontend', 'public', 'gis-3d', 'data', 'ap_police_stations.geojson');
  if (existsSync(policePath)) {
    const police = JSON.parse(readFileSync(policePath, 'utf8'));
    for (const f of police.features) {
      const p = f.properties;
      if (p.lng > 82.0 && p.lng < 82.35 && p.lat > 16.9 && p.lat < 17.15) {
        add(`${p.name} Police Station`, 'police_station', p.lng, p.lat,
          { code: p.code, district: p.districtName, phone: p.phoneNo, data_status: 'repo_dataset' });
      }
    }
  }
  const d = {
    type: 'FeatureCollection',
    name: 'Emergency_Facilities_Aditya_Kakinada',
    metadata: meta('Emergency facilities near Aditya campus + Kakinada',
      'Combined from existing repo seed data (hospitals/bus/rail/landmarks) and the AP police-station dataset. data_status=seed means demo seed values, verify before operational use. No locations invented.'),
    features
  };
  save('emergency_facilities.geojson', d);
  console.log('emergency_facilities', features.length);
}
