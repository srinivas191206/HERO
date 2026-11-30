import Database from 'better-sqlite3';
import path from 'path';
import bcrypt from 'bcryptjs';
import { AP_28_DISTRICTS } from '../data/apDistrictsMeta';
import { loadRawApsacStations } from '../services/station/StationDirectoryService';

const DEFAULT_DISTRICT_ID = 'd_eluru';
const dbPath = process.env.HERO_DB_PATH
  ? path.resolve(process.env.HERO_DB_PATH)
  : path.resolve(__dirname, '../../eluru.db');

const db = new Database(dbPath);

// Enable foreign keys & WAL mode for safer concurrent reads/writes
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');

function hasColumn(tableName: string, columnName: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return cols.some(c => c.name === columnName);
}

function ensureColumn(tableName: string, columnName: string, definition: string): void {
  if (!hasColumn(tableName, columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

export function getDbPath(): string {
  return dbPath;
}

export function getActiveDistrictId(): string {
  const row = db.prepare("SELECT value FROM sync_meta WHERE key = 'active_district_id'").get() as { value: string } | undefined;
  return row?.value || process.env.DISTRICT_ID || DEFAULT_DISTRICT_ID;
}

export function setActiveDistrictId(districtId: string): void {
  db.prepare(`
    INSERT INTO sync_meta (key, value) VALUES ('active_district_id', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(districtId);
}

export function initDatabase() {
  console.log(`Initializing SQLite database at: ${dbPath}`);

  // Core multi-district & sync metadata tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS districts (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      state_name TEXT NOT NULL DEFAULT 'Andhra Pradesh',
      center_lat REAL NOT NULL DEFAULT 17.8167,
      center_lng REAL NOT NULL DEFAULT 83.3426,
      node_key_hash TEXT,
      status TEXT CHECK(status IN ('online', 'offline', 'provisioning')) NOT NULL DEFAULT 'offline',
      last_sync_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cloud_sync_queue (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      district_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT CHECK(status IN ('pending', 'synced', 'failed')) NOT NULL DEFAULT 'pending',
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      synced_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      color TEXT NOT NULL,
      district_id TEXT NOT NULL DEFAULT 'd_eluru'
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      badge_number TEXT UNIQUE NOT NULL,
      pin_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT CHECK(role IN ('officer', 'dispatcher', 'station_commander', 'state_admin')) NOT NULL,
      status TEXT CHECK(status IN ('Available', 'Patrolling', 'Assigned', 'Busy', 'Emergency', 'Lost Connection', 'Offline')) NOT NULL DEFAULT 'Offline',
      battery INTEGER DEFAULT 100,
      team_id TEXT,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      police_station_id TEXT,
      last_heartbeat INTEGER,
      FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS police_stations (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      district_id TEXT NOT NULL,
      division_name TEXT,
      subdivision_name TEXT,
      circle_name TEXT,
      mandal_name TEXT,
      village_name TEXT,
      phone_no TEXT,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      xmin REAL,
      ymin REAL,
      xmax REAL,
      ymax REAL,
      source TEXT NOT NULL DEFAULT 'apsac',
      status TEXT CHECK(status IN ('active', 'offline', 'standby')) NOT NULL DEFAULT 'active',
      created_by TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS facilities (
      id TEXT PRIMARY KEY,
      district_id TEXT NOT NULL,
      police_station_id TEXT,
      category TEXT CHECK(category IN ('police', 'crpf', 'rescue', 'medical')) NOT NULL,
      sub_type TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT CHECK(status IN ('available', 'partial', 'busy', 'offline')) NOT NULL DEFAULT 'available',
      total_capacity INTEGER NOT NULL DEFAULT 0,
      available_count INTEGER NOT NULL DEFAULT 0,
      personnel_count INTEGER NOT NULL DEFAULT 0,
      contact_no TEXT,
      address TEXT,
      lat REAL,
      lng REAL,
      source TEXT NOT NULL DEFAULT 'operator',
      notes TEXT,
      updated_by TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      priority TEXT CHECK(priority IN ('P1', 'P2', 'P3', 'P4')) NOT NULL,
      status TEXT CHECK(status IN ('Open', 'Dispatched', 'Resolved', 'Closed')) NOT NULL DEFAULT 'Open',
      location_lat REAL,
      location_lng REAL,
      reporter_id TEXT NOT NULL,
      assignee_id TEXT,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      timestamp INTEGER NOT NULL,
      timeline TEXT NOT NULL,
      FOREIGN KEY(assignee_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL,
      recipient_id TEXT,
      team_id TEXT,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      police_station_id TEXT,
      body TEXT NOT NULL,
      priority INTEGER NOT NULL,
      timestamp INTEGER NOT NULL,
      is_broadcast INTEGER DEFAULT 0,
      FOREIGN KEY(sender_id) REFERENCES users(id),
      FOREIGN KEY(recipient_id) REFERENCES users(id),
      FOREIGN KEY(team_id) REFERENCES teams(id)
    );

    CREATE TABLE IF NOT EXISTS evidence (
      id TEXT PRIMARY KEY,
      officer_id TEXT NOT NULL,
      incident_id TEXT,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      description TEXT,
      file_path TEXT NOT NULL,
      hash TEXT NOT NULL,
      hash_verified INTEGER NOT NULL DEFAULT 1,
      location_lat REAL,
      location_lng REAL,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY(officer_id) REFERENCES users(id),
      FOREIGN KEY(incident_id) REFERENCES incidents(id)
    );

    CREATE TABLE IF NOT EXISTS gps_logs (
      id TEXT PRIMARY KEY,
      officer_id TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      heading REAL,
      speed REAL,
      battery INTEGER NOT NULL,
      accuracy REAL,
      network_quality TEXT,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY(officer_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS devices (
      device_id TEXT PRIMARY KEY,
      officer_id TEXT,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      device_name TEXT NOT NULL,
      battery_level INTEGER DEFAULT 100,
      network_type TEXT NOT NULL,
      firmware_version TEXT NOT NULL,
      ip_address TEXT,
      mac_address TEXT,
      last_sync INTEGER NOT NULL,
      status TEXT NOT NULL,
      FOREIGN KEY(officer_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      district_id TEXT DEFAULT 'd_eluru',
      action TEXT NOT NULL,
      ip_address TEXT,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // Non-destructive migration for existing databases created prior to multi-district, station_commander & state_admin
  const usersSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get() as { sql: string } | undefined;
  if (usersSchema && (!usersSchema.sql.includes('state_admin') || !usersSchema.sql.includes('station_commander'))) {
    console.log('Migrating users table to support state_admin, station_commander & police_station_id...');
    const hadDistrict = hasColumn('users', 'district_id');
    const hadStation = hasColumn('users', 'police_station_id');
    db.pragma('foreign_keys = OFF');
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE users_new (
          id TEXT PRIMARY KEY,
          badge_number TEXT UNIQUE NOT NULL,
          pin_hash TEXT NOT NULL,
          name TEXT NOT NULL,
          role TEXT CHECK(role IN ('officer', 'dispatcher', 'station_commander', 'state_admin')) NOT NULL,
          status TEXT CHECK(status IN ('Available', 'Patrolling', 'Assigned', 'Busy', 'Emergency', 'Lost Connection', 'Offline')) NOT NULL DEFAULT 'Offline',
          battery INTEGER DEFAULT 100,
          team_id TEXT,
          district_id TEXT NOT NULL DEFAULT 'd_eluru',
          police_station_id TEXT,
          last_heartbeat INTEGER,
          FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE SET NULL
        );
      `);
      const distExpr = hadDistrict ? "COALESCE(district_id, 'd_eluru')" : "'d_eluru'";
      const stationExpr = hadStation ? 'police_station_id' : 'NULL';
      db.exec(`
        INSERT INTO users_new (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat)
        SELECT id, badge_number, pin_hash, name, role, status, battery, team_id, ${distExpr}, ${stationExpr}, last_heartbeat FROM users;
      `);
      db.exec(`DROP TABLE users; ALTER TABLE users_new RENAME TO users;`);
    });
    migrateTx();
    db.pragma('foreign_keys = ON');
  }

  // Non-destructive migration allowing external citizen phone IDs in incidents.reporter_id
  const incidentsSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='incidents'").get() as
    | { sql: string }
    | undefined;
  if (incidentsSchema && incidentsSchema.sql.includes('FOREIGN KEY(reporter_id)')) {
    console.log('Migrating incidents table to support citizen SOS reporter phone IDs...');
    db.pragma('foreign_keys = OFF');
    const migrateIncTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE incidents_new (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT,
          priority TEXT CHECK(priority IN ('P1', 'P2', 'P3', 'P4')) NOT NULL,
          status TEXT CHECK(status IN ('Open', 'Dispatched', 'Resolved', 'Closed')) NOT NULL DEFAULT 'Open',
          location_lat REAL,
          location_lng REAL,
          reporter_id TEXT NOT NULL,
          assignee_id TEXT,
          district_id TEXT NOT NULL DEFAULT 'd_eluru',
          timestamp INTEGER NOT NULL,
          timeline TEXT NOT NULL,
          FOREIGN KEY(assignee_id) REFERENCES users(id)
        );
        INSERT INTO incidents_new (id, title, description, priority, status, location_lat, location_lng, reporter_id, assignee_id, district_id, timestamp, timeline)
        SELECT id, title, description, priority, status, location_lat, location_lng, reporter_id, assignee_id, COALESCE(district_id, 'd_eluru'), timestamp, timeline FROM incidents;
        DROP TABLE incidents;
        ALTER TABLE incidents_new RENAME TO incidents;
      `);
    });
    migrateIncTx();
    db.pragma('foreign_keys = ON');
  }

  // Ensure district_id, police_station_id, and verification columns exist on older tables
  ensureColumn('teams', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('users', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('users', 'police_station_id', 'TEXT');
  ensureColumn('incidents', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('incidents', 'police_station_id', 'TEXT');
  ensureColumn('incidents', 'police_station_name', 'TEXT');
  ensureColumn('incidents', 'ping_count', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('incidents', 'call_attempts', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('incidents', 'verification_status', "TEXT NOT NULL DEFAULT 'pending_call'");
  ensureColumn('incidents', 'escalated_at', 'INTEGER');
  ensureColumn('incidents', 'assigned_team_id', 'TEXT');
  ensureColumn('messages', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('messages', 'police_station_id', 'TEXT');
  ensureColumn('evidence', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('evidence', 'hash_verified', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('devices', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('audit_logs', 'district_id', "TEXT DEFAULT 'd_eluru'");

  // Helpful indexes for multi-district, station & facility queries
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_users_district ON users(district_id, role);
    CREATE INDEX IF NOT EXISTS idx_users_station ON users(police_station_id, role);
    CREATE INDEX IF NOT EXISTS idx_stations_district ON police_stations(district_id, status);
    CREATE INDEX IF NOT EXISTS idx_facilities_district ON facilities(district_id, category);
    CREATE INDEX IF NOT EXISTS idx_facilities_station ON facilities(police_station_id, category);
    CREATE INDEX IF NOT EXISTS idx_incidents_district ON incidents(district_id, status, priority);
    CREATE INDEX IF NOT EXISTS idx_incidents_station ON incidents(police_station_id, status, priority);
    CREATE INDEX IF NOT EXISTS idx_messages_district ON messages(district_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_messages_station ON messages(police_station_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_evidence_district ON evidence(district_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_gps_officer_ts ON gps_logs(officer_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON cloud_sync_queue(status, created_at);
  `);

  // Seed all 28 AP districts idempotently (preserving existing district rows; offline by default until cloud sync)
  const now = Date.now();
  const insertDistrict = db.prepare(`
    INSERT OR IGNORE INTO districts (id, code, name, state_name, center_lat, center_lng, status, last_sync_at, created_at)
    VALUES (?, ?, ?, 'Andhra Pradesh', ?, ?, 'offline', NULL, ?)
  `);
  const seedDistrictsTx = db.transaction(() => {
    for (const d of AP_28_DISTRICTS) {
      insertDistrict.run(d.id, d.code, d.name, d.centerLat, d.centerLng, now);
    }
  });
  seedDistrictsTx();

  // Seed APSAC 1,088 AP Police Stations offline directory if empty
  const stationCount = db.prepare('SELECT COUNT(*) as count FROM police_stations').get() as { count: number };
  if (stationCount.count === 0) {
    const rawStations = loadRawApsacStations();
    if (rawStations.length > 0) {
      console.log(`Seeding ${rawStations.length} APSAC AP Police Stations offline...`);
      const insertStation = db.prepare(`
        INSERT OR IGNORE INTO police_stations (
          id, code, name, district_id, division_name, subdivision_name, circle_name,
          mandal_name, village_name, phone_no, lat, lng, xmin, ymin, xmax, ymax,
          source, status, created_by, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'apsac', 'active', 'system_apsac', ?)
      `);
      const stationTx = db.transaction(() => {
        for (const s of rawStations) {
          insertStation.run(
            s.id,
            s.code,
            s.name,
            s.districtId,
            s.divisionName || null,
            s.subdivisionName || null,
            s.circleName || null,
            s.mandalName || null,
            s.villageName || null,
            s.phoneNo || null,
            s.lat,
            s.lng,
            s.xmin ?? null,
            s.ymin ?? null,
            s.xmax ?? null,
            s.ymax ?? null,
            now
          );
        }
      });
      stationTx();
    }
  }

  // Always ensure dedicated "Aditya Hackathon" testing station exists under Kakinada (d_kkd) at Surampalem Campus
  db.prepare(`
    INSERT OR IGNORE INTO police_stations (
      id, code, name, district_id, division_name, subdivision_name, circle_name,
      mandal_name, village_name, phone_no, lat, lng, xmin, ymin, xmax, ymax,
      source, status, created_by, created_at
    )
    VALUES (
      'ps_kkd_aditya_hackathon', 'ADITYA-HACK', 'Aditya Hackathon', 'd_kkd',
      'Kakinada', 'Peddapuram', 'SURAMPALEM CAMPUS', 'Gandepalli', 'Surampalem',
      '0884-2300100', 17.08799, 82.06686, 82.055, 17.075, 82.082, 17.100,
      'district_created', 'active', 'system_hackathon', ?
    )
  `).run(now);

  // Seed verified Kakinada hospitals from local GIS data if facilities table is empty (never fabricate fake counts)
  const facilityCount = db.prepare('SELECT COUNT(*) as count FROM facilities').get() as { count: number };
  if (facilityCount.count === 0) {
    const insertFacility = db.prepare(`
      INSERT OR IGNORE INTO facilities (
        id, district_id, police_station_id, category, sub_type, name, status,
        total_capacity, available_count, personnel_count, contact_no, address,
        lat, lng, source, notes, updated_by, updated_at
      )
      VALUES (?, 'd_kkd', NULL, 'medical', ?, ?, 'available', ?, ?, 0, NULL, ?, ?, ?, 'geojson_kakinada', ?, 'system_seed', ?)
    `);
    const verifiedHospitals = [
      ['fac_kkd_ggh', 'Government Tertiary Care & Teaching Hospital', 'Government General Hospital (GGH Kakinada / RMC)', 1500, 1500, 'Rangaraya Medical College Campus, Kakinada', 16.972, 82.2395, '24/7 Level-1 Trauma Care; total bed directory capacity (update available count live)'],
      ['fac_kkd_medicover', 'Multi-Specialty Private Hospital', 'Medicover Hospitals, Kakinada', 350, 350, 'Bhanugudi Junction Road, Kakinada', 16.985, 82.241, '24/7 Critical & Cardiac Care; directory capacity'],
      ['fac_kkd_apollo', 'Corporate Multi-Specialty Hospital', 'Apollo Specialty Hospital, Kakinada', 200, 200, 'Main Road, Surya Rao Peta, Kakinada', 16.978, 82.245, '24/7 Emergency & Ambulance Helpline; directory capacity'],
      ['fac_kkd_inodaya', 'Super-Specialty Hospital', 'Inodaya Super Specialty Hospital', 180, 180, 'Cinema Road, Kakinada', 16.974, 82.237, '24/7 Stroke & Cardiac Emergency; directory capacity'],
      ['fac_kkd_aditya', 'Campus Medical & Emergency Facility', 'Aditya Campus Health Center & Emergency Ward', 40, 40, 'Near Cotton Bhavan, Aditya University, Surampalem', 17.0885, 82.068, '24/7 Campus Ambulance & Doctor Facility; directory capacity']
    ] as const;
    const facTx = db.transaction(() => {
      for (const h of verifiedHospitals) {
        insertFacility.run(h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], h[8], now);
      }
    });
    facTx();
  }

  // Ensure active_district_id is initialized
  const activeMeta = db.prepare("SELECT value FROM sync_meta WHERE key = 'active_district_id'").get();
  if (!activeMeta) {
    setActiveDistrictId(process.env.DISTRICT_ID || DEFAULT_DISTRICT_ID);
  }

  // Seed default teams if empty, ensure Rescue Squad exists, and ensure each of the 28 districts has baseline teams
  const insertTeamIgnore = db.prepare('INSERT OR IGNORE INTO teams (id, name, description, color, district_id) VALUES (?, ?, ?, ?, ?)');
  const teamCount = db.prepare('SELECT COUNT(*) as count FROM teams').get() as { count: number };
  if (teamCount.count === 0) {
    console.log('Seeding initial tactical teams...');
    insertTeamIgnore.run('t1', 'Alpha Team', 'Frontline disaster rescue team', '#00E5FF', DEFAULT_DISTRICT_ID);
    insertTeamIgnore.run('t2', 'Bravo Team', 'Tactical perimeter containment team', '#FFD600', DEFAULT_DISTRICT_ID);
    insertTeamIgnore.run('t3', 'Charlie Team', 'Command backup & medical logistics', '#00E676', DEFAULT_DISTRICT_ID);
  }
  insertTeamIgnore.run('t_rescue', 'Rescue Squad', 'Dedicated field citizen SOS search & rescue team', '#EF4444', DEFAULT_DISTRICT_ID);
  const seedTeamsTx = db.transaction(() => {
    for (const d of AP_28_DISTRICTS) {
      if (d.id === DEFAULT_DISTRICT_ID) continue;
      insertTeamIgnore.run(`${d.id}_t1`, 'Alpha Team', `${d.name} Frontline Response`, '#00E5FF', d.id);
      insertTeamIgnore.run(`${d.id}_t2`, 'Bravo Team', `${d.name} Perimeter Unit`, '#FFD600', d.id);
    }
  });
  seedTeamsTx();

  // Seed default users if empty + ensure state_admin and default Eluru Station Commander exist
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  const defaultPinHash = bcrypt.hashSync(process.env.HERO_DEFAULT_PIN || 'police', 10);

  if (userCount.count === 0) {
    console.log('Seeding initial state_admin and district command accounts (0 officers by default)...');
    const insertUser = db.prepare(
      'INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );

    insertUser.run('u_state1', 'state_admin', defaultPinHash, 'AP State Command Admin', 'state_admin', 'Available', 100, null, DEFAULT_DISTRICT_ID, null, Date.now());
    insertUser.run('u_disp1', 'admin', defaultPinHash, 'Eluru Command Center', 'dispatcher', 'Available', 100, null, DEFAULT_DISTRICT_ID, null, Date.now());
  } else {
    const stateAdminExists = db.prepare("SELECT id FROM users WHERE role = 'state_admin' LIMIT 1").get();
    if (!stateAdminExists) {
      db.prepare(
        'INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('u_state1', 'state_admin', defaultPinHash, 'AP State Command Admin', 'state_admin', 'Available', 100, null, DEFAULT_DISTRICT_ID, null, Date.now());
    }
  }

  // Ensure a Station Commander account exists for offline Police Station Portal access (legacy sho_elr alias + all 28 districts + all 1,088 stations)
  const elrDefaultStation = db.prepare(`
    SELECT id, name FROM police_stations
    WHERE district_id = 'd_eluru'
    ORDER BY CASE WHEN LOWER(name) LIKE '%eluru%' THEN 0 ELSE 1 END, name ASC
    LIMIT 1
  `).get() as { id: string; name: string } | undefined;
  if (elrDefaultStation) {
    db.prepare(`
      INSERT OR IGNORE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat)
      VALUES ('u_sho_elr', 'sho_elr', ?, ?, 'station_commander', 'Available', 100, NULL, 'd_eluru', ?, ?)
    `).run(defaultPinHash, `${elrDefaultStation.name} PS Commander`, elrDefaultStation.id, now);
  }

  // Idempotently seed dedicated Dispatcher account for ALL 28 AP Districts (dist_elr .. dist_kdp)
  // and Station Commander account for EVERY Police Station in police_stations (sho_<station_slug>)
  const existingUserIds = new Set(
    (db.prepare('SELECT id FROM users').all() as Array<{ id: string }>).map(r => r.id)
  );
  const existingBadges = new Set(
    (db.prepare('SELECT LOWER(badge_number) as b FROM users').all() as Array<{ b: string }>).map(r => r.b)
  );
  const allStationsForCreds = db.prepare('SELECT id, name, district_id as districtId FROM police_stations ORDER BY district_id ASC, name ASC').all() as Array<{
    id: string;
    name: string;
    districtId: string;
  }>;

  const insertAccount = db.prepare(`
    INSERT OR IGNORE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, 'Offline', 100, NULL, ?, ?, ?)
  `);

  const seedAllCredsTx = db.transaction(() => {
    for (const d of AP_28_DISTRICTS) {
      const uid = `u_dist_${d.code.toLowerCase()}`;
      const badge = `dist_${d.code.toLowerCase()}`;
      if (!existingUserIds.has(uid) && !existingBadges.has(badge.toLowerCase())) {
        insertAccount.run(uid, badge, defaultPinHash, `${d.name} Dispatcher`, 'dispatcher', d.id, null, now);
        existingUserIds.add(uid);
        existingBadges.add(badge.toLowerCase());
      }
    }

    for (const st of allStationsForCreds) {
      const uid = `u_sho_${st.id}`;
      const baseSlug = st.id.startsWith('ps_') ? `sho_${st.id.slice(3)}` : `sho_${st.id}`;
      let badge = baseSlug;
      let n = 2;
      while (existingBadges.has(badge.toLowerCase()) && !existingUserIds.has(uid)) {
        badge = `${baseSlug}_${n++}`;
      }
      if (!existingUserIds.has(uid)) {
        insertAccount.run(uid, badge, defaultPinHash, `${st.name} PS Commander`, 'station_commander', st.districtId, st.id, now);
        existingUserIds.add(uid);
        existingBadges.add(badge.toLowerCase());
      }
    }
    insertAccount.run(
      'u_sho_aditya_alias',
      'sho_aditya',
      defaultPinHash,
      'Aditya Hackathon PS Commander',
      'station_commander',
      'd_kkd',
      'ps_kkd_aditya_hackathon',
      now
    );

    // Seed dedicated Field Police Officer accounts bound to Aditya Hackathon Police Station for live testing
    const adityaOfficers = [
      ['u_off_aditya_p1', 'aditya_p1', 'Aditya Hackathon Patrol 1'],
      ['u_off_aditya_p2', 'aditya_p2', 'Aditya Hackathon Patrol 2']
    ];
    for (const [oid, obadge, oname] of adityaOfficers) {
      db.prepare(`
        INSERT OR IGNORE INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, police_station_id, last_heartbeat)
        VALUES (?, ?, ?, ?, 'officer', 'Offline', 100, 'd_kkd_t1', 'd_kkd', 'ps_kkd_aditya_hackathon', ?)
      `).run(oid, obadge, defaultPinHash, oname, now);
    }
  });
  seedAllCredsTx();

  console.log('Database schema successfully migrated and seeded.');
}

export default db;
