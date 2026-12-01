import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-city-test-'));
const tempDbPath = path.join(tempDir, 'hero-fresh.db');
process.env.HERO_DB_PATH = tempDbPath;

import db, { initDatabase } from '../config/db';
import { StationDirectoryService } from '../services/station/StationDirectoryService';

initDatabase();

after(() => {
  try {
    db.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

test('Fresh DB seeds Kakinada (city) & Aditya University (campus) once with 3 standby Kakinada stations', () => {
  const cities = db.prepare('SELECT id, code, name, district_id as districtId, jurisdiction_type as jurisdictionType, status FROM cities ORDER BY id').all() as Array<{
    id: string;
    code: string;
    name: string;
    districtId: string;
    jurisdictionType: string;
    status: string;
  }>;

  assert.equal(cities.length, 2);

  const aditya = cities.find(c => c.id === 'city_kkd_aditya_university');
  const kakinada = cities.find(c => c.id === 'city_kkd_kakinada');
  assert.ok(kakinada);
  assert.ok(aditya);
  assert.equal(kakinada.districtId, 'd_kkd');
  assert.equal(kakinada.jurisdictionType, 'city');
  assert.equal(kakinada.status, 'active');

  assert.equal(aditya.districtId, 'd_kkd');
  assert.equal(aditya.jurisdictionType, 'campus');
  assert.equal(aditya.status, 'active');

  // Re-running initDatabase() must remain strictly idempotent
  initDatabase();
  const countRow = db.prepare('SELECT COUNT(*) as c FROM cities').get() as { c: number };
  assert.equal(countRow.c, 2);

  // Kakinada 3 reference stations exist once and stay in standby when no pilot is explicitly configured
  const kkdStations = db
    .prepare("SELECT id, name, district_id as districtId, city_id as cityId, status, source FROM police_stations WHERE city_id = 'city_kkd_kakinada' ORDER BY id")
    .all() as Array<{ id: string; name: string; districtId: string; cityId: string; status: string; source: string }>;

  assert.equal(kkdStations.length, 3);
  assert.deepEqual(
    kkdStations.map(s => s.id),
    ['ps_kkd_one_town', 'ps_kkd_three_town', 'ps_kkd_two_town']
  );
  assert.ok(kkdStations.every(s => s.status === 'standby' && s.districtId === 'd_kkd'));

  // Legacy APSAC stations must stay unmapped (city_id IS NULL)
  const mappedApsacCount = db
    .prepare("SELECT COUNT(*) as c FROM police_stations WHERE source = 'apsac' AND city_id IS NOT NULL")
    .get() as { c: number };
  assert.equal(mappedApsacCount.c, 0);

  // Aditya University reuses pre-existing hackathon test record without inventing extra official stations
  const adityaStations = db
    .prepare("SELECT id, city_id as cityId, district_id as districtId FROM police_stations WHERE city_id = 'city_kkd_aditya_university'")
    .all() as Array<{ id: string; cityId: string; districtId: string }>;
  assert.deepEqual(adityaStations.map(s => s.id), ['ps_kkd_aditya_hackathon']);
});

test('StationDirectoryService resolves jurisdictions, stations, pilot status & explicit unresolved legacy stations', () => {
  const byId = StationDirectoryService.getCityById('city_kkd_kakinada');
  assert.ok(byId);
  assert.equal(byId.name, 'Kakinada');
  assert.equal(byId.stationCount, 3);

  const byCode = StationDirectoryService.getCityByCode('KKD-ADITYA');
  assert.ok(byCode);
  assert.equal(byCode.id, 'city_kkd_aditya_university');
  assert.equal(byCode.jurisdictionType, 'campus');

  const dKkdCities = StationDirectoryService.getCitiesByDistrict('d_kkd');
  assert.equal(dKkdCities.length, 2);

  const kkdCityStations = StationDirectoryService.getStationsByCity('city_kkd_kakinada');
  assert.equal(kkdCityStations.length, 3);

  const pilotStatus = StationDirectoryService.getPilotStationStatus('city_kkd_kakinada');
  assert.equal(pilotStatus.configuredPilotStationId, null);
  assert.equal(pilotStatus.activePilotStation, null);
  assert.equal(pilotStatus.candidates.length, 3);

  // Campus match includes full hierarchy (District + City + Station)
  const campusMatch = StationDirectoryService.matchStationByCoords(17.08799, 82.06686, 'd_kkd');
  assert.ok(campusMatch);
  assert.equal(campusMatch.districtId, 'd_kkd');
  assert.equal(campusMatch.cityId, 'city_kkd_aditya_university');
  assert.equal(campusMatch.cityName, 'Aditya University');
  assert.equal(campusMatch.cityResolved, true);
  assert.equal(campusMatch.stationId, 'ps_kkd_aditya_hackathon');

  // Legacy Eluru station match resolves district & station cleanly and marks cityResolved = false
  const legacyMatch = StationDirectoryService.matchStationByCoords(16.7106, 81.0952, 'd_eluru');
  assert.ok(legacyMatch);
  assert.equal(legacyMatch.districtId, 'd_eluru');
  assert.equal(legacyMatch.cityId, null);
  assert.equal(legacyMatch.cityName, null);
  assert.equal(legacyMatch.cityResolved, false);
  assert.ok(legacyMatch.stationId.startsWith('ps_'));
});

test('Legacy SQLite database migration preserves existing users, credentials, stations, incidents & messages with pre-migration backup', () => {
  const legacyDbPath = path.join(tempDir, 'legacy-eluru.db');
  const legacyDb = new Database(legacyDbPath);
  const now = Date.now() - 5000;
  const legacyPinHash = bcrypt.hashSync('police', 10);

  legacyDb.exec(`
    CREATE TABLE districts (
      id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      state_name TEXT NOT NULL DEFAULT 'Andhra Pradesh', center_lat REAL NOT NULL, center_lng REAL NOT NULL,
      node_key_hash TEXT, status TEXT NOT NULL DEFAULT 'offline', last_sync_at INTEGER, created_at INTEGER NOT NULL
    );
    CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE cloud_sync_queue (id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, district_id TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', retry_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, synced_at INTEGER);
    CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, color TEXT NOT NULL, district_id TEXT NOT NULL DEFAULT 'd_eluru');
    CREATE TABLE users (id TEXT PRIMARY KEY, badge_number TEXT UNIQUE NOT NULL, pin_hash TEXT NOT NULL, name TEXT NOT NULL, role TEXT CHECK(role IN ('officer', 'dispatcher', 'station_commander', 'state_admin')) NOT NULL, status TEXT NOT NULL DEFAULT 'Offline', battery INTEGER DEFAULT 100, team_id TEXT, district_id TEXT NOT NULL DEFAULT 'd_eluru', police_station_id TEXT, last_heartbeat INTEGER);
    CREATE TABLE police_stations (id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL, district_id TEXT NOT NULL, division_name TEXT, subdivision_name TEXT, circle_name TEXT, mandal_name TEXT, village_name TEXT, phone_no TEXT, lat REAL NOT NULL, lng REAL NOT NULL, xmin REAL, ymin REAL, xmax REAL, ymax REAL, source TEXT NOT NULL DEFAULT 'apsac', status TEXT NOT NULL DEFAULT 'active', created_by TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE facilities (id TEXT PRIMARY KEY, district_id TEXT NOT NULL, police_station_id TEXT, category TEXT NOT NULL, sub_type TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'available', total_capacity INTEGER NOT NULL DEFAULT 0, available_count INTEGER NOT NULL DEFAULT 0, personnel_count INTEGER NOT NULL DEFAULT 0, contact_no TEXT, address TEXT, lat REAL, lng REAL, source TEXT NOT NULL DEFAULT 'operator', notes TEXT, updated_by TEXT, updated_at INTEGER NOT NULL);
    CREATE TABLE incidents (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, priority TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Open', location_lat REAL, location_lng REAL, reporter_id TEXT NOT NULL, assignee_id TEXT, district_id TEXT NOT NULL DEFAULT 'd_eluru', timestamp INTEGER NOT NULL, timeline TEXT NOT NULL);
    CREATE TABLE messages (id TEXT PRIMARY KEY, sender_id TEXT NOT NULL, recipient_id TEXT, team_id TEXT, district_id TEXT NOT NULL DEFAULT 'd_eluru', police_station_id TEXT, body TEXT NOT NULL, priority INTEGER NOT NULL, timestamp INTEGER NOT NULL, is_broadcast INTEGER DEFAULT 0);
    CREATE TABLE evidence (id TEXT PRIMARY KEY, officer_id TEXT NOT NULL, incident_id TEXT, district_id TEXT NOT NULL DEFAULT 'd_eluru', description TEXT, file_path TEXT NOT NULL, hash TEXT NOT NULL, hash_verified INTEGER NOT NULL DEFAULT 1, location_lat REAL, location_lng REAL, timestamp INTEGER NOT NULL);
    CREATE TABLE gps_logs (id TEXT PRIMARY KEY, officer_id TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, heading REAL, speed REAL, battery INTEGER NOT NULL, accuracy REAL, network_quality TEXT, timestamp INTEGER NOT NULL);
    CREATE TABLE devices (device_id TEXT PRIMARY KEY, officer_id TEXT, district_id TEXT NOT NULL DEFAULT 'd_eluru', device_name TEXT NOT NULL, battery_level INTEGER DEFAULT 100, network_type TEXT NOT NULL, firmware_version TEXT NOT NULL, ip_address TEXT, mac_address TEXT, last_sync INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE TABLE audit_logs (id TEXT PRIMARY KEY, user_id TEXT, district_id TEXT DEFAULT 'd_eluru', action TEXT NOT NULL, ip_address TEXT, timestamp INTEGER NOT NULL);
  `);

  legacyDb.prepare("INSERT INTO districts VALUES ('d_kkd', 'KKD', 'Kakinada', 'Andhra Pradesh', 17.10364, 82.25395, NULL, 'offline', NULL, ?)").run(now);
  legacyDb.prepare("INSERT INTO police_stations VALUES ('ps_kkd_sarpavaram', 'SARPAVARAM', 'Sarpavaram', 'd_kkd', 'EG Rural', 'Kakinada', 'Kakinada Rural', 'Kakinada (Rural)', 'Ramanayyapeta', NULL, 16.996, 82.243, NULL, NULL, NULL, NULL, 'apsac', 'active', 'system_apsac', ?)").run(now);
  legacyDb.prepare("INSERT INTO users VALUES ('u_legacy_off', 'legacy_p1', ?, 'Legacy Officer', 'officer', 'Offline', 95, NULL, 'd_kkd', 'ps_kkd_sarpavaram', ?)").run(legacyPinHash, now);
  legacyDb.prepare("INSERT INTO incidents VALUES ('inc_legacy_1', 'Legacy SOS', 'Legacy body', 'P1', 'Open', 16.99, 82.24, '+919999999999', NULL, 'd_kkd', ?, '[]')").run(now);
  legacyDb.prepare("INSERT INTO messages VALUES ('msg_legacy_1', 'u_legacy_off', NULL, NULL, 'd_kkd', 'ps_kkd_sarpavaram', 'Legacy Radio Msg', 2, ?, 0)").run(now);
  legacyDb.close();

  // Execute migration via child node process pointed at legacyDbPath
  const { execFileSync } = require('node:child_process');
  const distDbModule = path.resolve(__dirname, '../config/db.js');
  execFileSync(
    process.execPath,
    [
      '-e',
      `process.env.HERO_DB_PATH = ${JSON.stringify(legacyDbPath)}; const m = require(${JSON.stringify(distDbModule)}); m.initDatabase(); m.initDatabase();`
    ],
    { env: { ...process.env } }
  );

  // Verify pre-migration backup was created
  const dirFiles = fs.readdirSync(tempDir);
  assert.ok(dirFiles.some(f => f.startsWith('legacy-eluru.db.pre-city-migration-') && f.endsWith('.bak')));

  const migrated = new Database(legacyDbPath, { readonly: true });
  const legacyUser = migrated.prepare("SELECT id, pin_hash as pinHash, city_id as cityId FROM users WHERE id = 'u_legacy_off'").get() as {
    id: string;
    pinHash: string;
    cityId: string | null;
  };
  assert.equal(legacyUser.id, 'u_legacy_off');
  assert.ok(bcrypt.compareSync('police', legacyUser.pinHash));
  assert.equal(legacyUser.cityId, null);

  const legacyStation = migrated.prepare("SELECT id, city_id as cityId FROM police_stations WHERE id = 'ps_kkd_sarpavaram'").get() as {
    id: string;
    cityId: string | null;
  };
  assert.equal(legacyStation.id, 'ps_kkd_sarpavaram');
  assert.equal(legacyStation.cityId, null);

  const legacyInc = migrated.prepare("SELECT id, city_id as cityId FROM incidents WHERE id = 'inc_legacy_1'").get() as {
    id: string;
    cityId: string | null;
  };
  assert.equal(legacyInc.id, 'inc_legacy_1');
  assert.equal(legacyInc.cityId, null);

  const legacyMsg = migrated.prepare("SELECT id, city_id as cityId FROM messages WHERE id = 'msg_legacy_1'").get() as {
    id: string;
    cityId: string | null;
  };
  assert.equal(legacyMsg.id, 'msg_legacy_1');
  assert.equal(legacyMsg.cityId, null);

  const cityRows = migrated.prepare('SELECT id FROM cities').all() as Array<{ id: string }>;
  assert.equal(cityRows.length, 2);
  migrated.close();
});

test('Explicit HERO_KAKINADA_PILOT_STATION_ID activates only the designated pilot station', () => {
  const pilotDbPath = path.join(tempDir, 'pilot-eluru.db');
  const { execFileSync } = require('node:child_process');
  const distDbModule = path.resolve(__dirname, '../config/db.js');
  execFileSync(
    process.execPath,
    [
      '-e',
      `const m = require(${JSON.stringify(distDbModule)}); m.initDatabase();`
    ],
    {
      env: {
        ...process.env,
        HERO_DB_PATH: pilotDbPath,
        HERO_KAKINADA_PILOT_STATION_ID: 'ps_kkd_one_town'
      }
    }
  );

  const pilotDb = new Database(pilotDbPath, { readonly: true });
  const statuses = pilotDb
    .prepare("SELECT id, status FROM police_stations WHERE city_id = 'city_kkd_kakinada' ORDER BY id")
    .all() as Array<{ id: string; status: string }>;
  assert.deepEqual(statuses, [
    { id: 'ps_kkd_one_town', status: 'active' },
    { id: 'ps_kkd_three_town', status: 'standby' },
    { id: 'ps_kkd_two_town', status: 'standby' }
  ]);
  pilotDb.close();
});
