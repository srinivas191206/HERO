import Database from 'better-sqlite3';
import fs from 'fs';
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

function hasTable(tableName: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
    .get(tableName) as { name: string } | undefined;
  return Boolean(row);
}

function hasColumn(tableName: string, columnName: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return cols.some(c => c.name === columnName);
}

function ensureColumn(tableName: string, columnName: string, definition: string): void {
  if (!hasColumn(tableName, columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

function backupDatabaseBeforeMigration(): string | null {
  if (!fs.existsSync(dbPath)) return null;
  const isExistingDb = hasTable('districts') && hasTable('users') && hasTable('incidents');
  if (!isExistingDb) return null;

  const needsCitySchemaUpgrade =
    !hasTable('cities') ||
    !hasColumn('police_stations', 'city_id') ||
    !hasColumn('facilities', 'city_id') ||
    !hasColumn('users', 'city_id') ||
    !hasColumn('teams', 'city_id') ||
    !hasColumn('incidents', 'city_id') ||
    !hasColumn('incidents', 'city_name') ||
    !hasColumn('messages', 'city_id');

  const needsUnifiedIncidentSchemaUpgrade =
    !hasTable('events') ||
    !hasTable('dispatch_assignments') ||
    !hasTable('incident_verifications') ||
    !hasTable('incident_timeline') ||
    !hasColumn('incidents', 'lifecycle_state');

  const usersSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'")
    .get() as { sql: string } | undefined;
  const needsRoleConstraintUpgrade = Boolean(
    usersSchemaRow &&
    (!usersSchemaRow.sql.includes('city_commander') || !usersSchemaRow.sql.includes('city_dispatcher'))
  );

  if (!needsCitySchemaUpgrade && !needsUnifiedIncidentSchemaUpgrade && !needsRoleConstraintUpgrade) return null;

  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // Ignore checkpoint errors if database is freshly opened
  }

  const stat = fs.statSync(dbPath);
  if (stat.size === 0) return null;

  const backupPath = `${dbPath}.pre-city-migration-${Date.now()}.bak`;
  fs.copyFileSync(dbPath, backupPath);
  console.log(`[DB Backup] Created pre-migration SQLite snapshot: ${backupPath}`);
  return backupPath;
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
  backupDatabaseBeforeMigration();

  // Core multi-district, city/jurisdiction & sync metadata tables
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

    CREATE TABLE IF NOT EXISTS cities (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      district_id TEXT NOT NULL,
      jurisdiction_type TEXT CHECK(jurisdiction_type IN ('city', 'campus')) NOT NULL DEFAULT 'city',
      center_lat REAL,
      center_lng REAL,
      min_lat REAL,
      max_lat REAL,
      min_lng REAL,
      max_lng REAL,
      status TEXT CHECK(status IN ('active', 'inactive')) NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(district_id, name),
      FOREIGN KEY(district_id) REFERENCES districts(id) ON DELETE CASCADE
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
      role TEXT CHECK(role IN ('officer', 'dispatcher', 'city_commander', 'city_dispatcher', 'station_commander', 'state_admin')) NOT NULL,
      status TEXT CHECK(status IN ('Available', 'Patrolling', 'Assigned', 'Busy', 'Emergency', 'Lost Connection', 'Offline')) NOT NULL DEFAULT 'Offline',
      battery INTEGER DEFAULT 100,
      team_id TEXT,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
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

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE,
      source_type TEXT NOT NULL DEFAULT 'system',
      source_event_id TEXT,
      sender_device_id TEXT,
      sender_phone TEXT,
      reporter_id TEXT,
      incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
      city_name TEXT,
      police_station_id TEXT,
      police_station_name TEXT,
      event_type TEXT NOT NULL,
      title TEXT,
      description TEXT,
      lat REAL,
      lng REAL,
      location_accuracy REAL,
      location_timestamp INTEGER,
      urgency_hint TEXT,
      confidence_hint TEXT,
      delivery_status TEXT NOT NULL DEFAULT 'backend_received',
      delivery_attempts INTEGER NOT NULL DEFAULT 1,
      correlation_status TEXT NOT NULL DEFAULT 'unlinked',
      correlation_reason TEXT,
      payload_json TEXT,
      occurred_at INTEGER NOT NULL,
      received_at INTEGER NOT NULL,
      acknowledged_at INTEGER,
      created_by TEXT
    );

    CREATE TABLE IF NOT EXISTS dispatch_assignments (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
      city_name TEXT,
      police_station_id TEXT,
      police_station_name TEXT,
      assignee_type TEXT NOT NULL CHECK(assignee_type IN ('officer', 'team', 'station', 'unit')),
      assignee_id TEXT NOT NULL,
      assignee_name TEXT,
      assigned_by TEXT NOT NULL,
      assigned_by_role TEXT,
      status TEXT NOT NULL DEFAULT 'assigned' CHECK(status IN (
        'pending', 'assigned', 'acknowledged', 'en_route', 'on_scene',
        'assistance_provided', 'unable_to_locate', 'completed', 'unavailable', 'cancelled'
      )),
      priority TEXT NOT NULL DEFAULT 'P1' CHECK(priority IN ('P1', 'P2', 'P3', 'P4')),
      notes TEXT,
      assigned_at INTEGER NOT NULL,
      acknowledged_at INTEGER,
      en_route_at INTEGER,
      on_scene_at INTEGER,
      completed_at INTEGER,
      updated_at INTEGER NOT NULL,
      metadata TEXT
    );

    CREATE TABLE IF NOT EXISTS incident_verifications (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
      police_station_id TEXT,
      action TEXT NOT NULL CHECK(action IN (
        'mark_verified', 'mark_confirmed', 'mark_unable_to_verify',
        'mark_accidental_cancelled', 'manual_correction', 'call_attempt', 'mark_safe'
      )),
      previous_confidence TEXT,
      new_confidence TEXT,
      previous_lifecycle_state TEXT,
      new_lifecycle_state TEXT,
      notes TEXT,
      verified_by TEXT NOT NULL,
      verified_by_name TEXT,
      verified_by_role TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incident_timeline (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
      assignment_id TEXT REFERENCES dispatch_assignments(id) ON DELETE SET NULL,
      district_id TEXT NOT NULL DEFAULT 'd_eluru',
      city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
      police_station_id TEXT,
      actor_id TEXT,
      actor_name TEXT,
      actor_role TEXT,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      details_json TEXT,
      occurred_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incident_escalations (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      district_id TEXT NOT NULL,
      city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
      city_name TEXT,
      police_station_id TEXT,
      authority_level TEXT NOT NULL DEFAULT 'district' CHECK(authority_level IN ('district', 'state')),
      category TEXT NOT NULL CHECK(category IN (
        'capacity_exceeded',
        'unresponsive_resources',
        'critical_oversight',
        'multi_location',
        'major_disaster',
        'cross_jurisdiction',
        'acknowledgement_delay',
        'other'
      )),
      reason TEXT NOT NULL,
      supporting_notes TEXT,
      related_incident_ids TEXT,
      status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN (
        'created',
        'submitted',
        'received',
        'acknowledged',
        'under_review',
        'additional_info_requested',
        'assistance_approved',
        'assistance_declined',
        'assistance_provided',
        'resolved',
        'closed',
        'dismissed'
      )),
      submitted_by TEXT NOT NULL,
      submitted_by_name TEXT,
      submitted_by_role TEXT,
      submitted_at INTEGER NOT NULL,
      acknowledged_by TEXT,
      acknowledged_by_name TEXT,
      acknowledged_at INTEGER,
      district_response TEXT,
      additional_info_request TEXT,
      additional_info_provided TEXT,
      resolved_at INTEGER,
      closed_at INTEGER,
      dismissed_by TEXT,
      dismissed_at INTEGER,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS escalation_attention_decisions (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      district_id TEXT NOT NULL,
      city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
      indicator_code TEXT NOT NULL,
      decision TEXT NOT NULL CHECK(decision IN ('dismissed', 'deferred')),
      reason TEXT NOT NULL,
      decided_by TEXT NOT NULL,
      decided_by_name TEXT,
      decided_at INTEGER NOT NULL,
      expires_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS city_operational_settings (
      city_id TEXT PRIMARY KEY REFERENCES cities(id) ON DELETE CASCADE,
      district_id TEXT NOT NULL,
      contact_phone TEXT,
      contact_email TEXT,
      control_room_label TEXT,
      notify_critical_sos INTEGER NOT NULL DEFAULT 1,
      notify_escalation_updates INTEGER NOT NULL DEFAULT 1,
      ack_delay_threshold_min INTEGER,
      verification_delay_threshold_min INTEGER,
      assignment_ack_threshold_min INTEGER,
      default_history_window_days INTEGER NOT NULL DEFAULT 30,
      updated_by TEXT,
      updated_by_name TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS district_operational_settings (
      district_id TEXT PRIMARY KEY REFERENCES districts(id) ON DELETE CASCADE,
      control_room_label TEXT,
      contact_phone TEXT,
      contact_email TEXT,
      notify_critical_sos INTEGER NOT NULL DEFAULT 1,
      notify_city_escalations INTEGER NOT NULL DEFAULT 1,
      notify_state_updates INTEGER NOT NULL DEFAULT 1,
      escalation_ack_threshold_min INTEGER,
      unassigned_critical_threshold_min INTEGER,
      default_history_window_days INTEGER NOT NULL DEFAULT 30,
      coordination_guidance TEXT,
      updated_by TEXT,
      updated_by_name TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS district_operational_settings (
      district_id TEXT PRIMARY KEY REFERENCES districts(id) ON DELETE CASCADE,
      control_room_label TEXT,
      contact_phone TEXT,
      contact_email TEXT,
      notify_critical_sos INTEGER NOT NULL DEFAULT 1,
      notify_city_escalations INTEGER NOT NULL DEFAULT 1,
      notify_state_updates INTEGER NOT NULL DEFAULT 1,
      escalation_ack_threshold_min INTEGER,
      unassigned_critical_threshold_min INTEGER,
      default_history_window_days INTEGER NOT NULL DEFAULT 30,
      coordination_guidance TEXT,
      updated_by TEXT,
      updated_by_name TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS station_operational_settings (
      station_id TEXT PRIMARY KEY REFERENCES police_stations(id) ON DELETE CASCADE,
      district_id TEXT NOT NULL,
      city_id TEXT,
      control_room_label TEXT,
      contact_phone TEXT,
      contact_email TEXT,
      notify_new_assignments INTEGER NOT NULL DEFAULT 1,
      notify_urgent_incidents INTEGER NOT NULL DEFAULT 1,
      notify_escalation_updates INTEGER NOT NULL DEFAULT 1,
      assignment_ack_threshold_min INTEGER,
      default_history_window_days INTEGER NOT NULL DEFAULT 30,
      shift_guidance TEXT,
      updated_by TEXT,
      updated_by_name TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS receiver_devices (
      device_id TEXT PRIMARY KEY,
      device_label TEXT,
      platform TEXT,
      app_version TEXT,
      registered_district_id TEXT,
      sms_capture_enabled INTEGER NOT NULL DEFAULT 1,
      notif_capture_enabled INTEGER NOT NULL DEFAULT 1,
      background_relay_enabled INTEGER NOT NULL DEFAULT 1,
      gateway_auth_valid INTEGER NOT NULL DEFAULT 1,
      last_heartbeat_at INTEGER,
      last_capture_at INTEGER,
      last_forward_attempt_at INTEGER,
      last_ack_at INTEGER,
      queue_depth INTEGER NOT NULL DEFAULT 0,
      pending_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      last_error_summary TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS receiver_diagnostic_logs (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      level TEXT CHECK(level IN ('info', 'warn', 'error')) NOT NULL DEFAULT 'info',
      category TEXT NOT NULL,
      stage TEXT,
      message TEXT NOT NULL,
      metadata_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_receiver_diag_device_ts
      ON receiver_diagnostic_logs(device_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS station_operational_settings (
      station_id TEXT PRIMARY KEY REFERENCES police_stations(id) ON DELETE CASCADE,
      district_id TEXT NOT NULL,
      city_id TEXT,
      control_room_label TEXT,
      contact_phone TEXT,
      contact_email TEXT,
      notify_new_assignments INTEGER NOT NULL DEFAULT 1,
      notify_urgent_incidents INTEGER NOT NULL DEFAULT 1,
      notify_escalation_updates INTEGER NOT NULL DEFAULT 1,
      assignment_ack_threshold_min INTEGER,
      default_history_window_days INTEGER NOT NULL DEFAULT 30,
      shift_guidance TEXT,
      updated_by TEXT,
      updated_by_name TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS receiver_devices (
      device_id TEXT PRIMARY KEY,
      device_label TEXT,
      platform TEXT,
      app_version TEXT,
      registered_district_id TEXT,
      sms_capture_enabled INTEGER NOT NULL DEFAULT 1,
      notif_capture_enabled INTEGER NOT NULL DEFAULT 1,
      background_relay_enabled INTEGER NOT NULL DEFAULT 1,
      gateway_auth_valid INTEGER NOT NULL DEFAULT 1,
      last_heartbeat_at INTEGER,
      last_capture_at INTEGER,
      last_forward_attempt_at INTEGER,
      last_ack_at INTEGER,
      queue_depth INTEGER NOT NULL DEFAULT 0,
      pending_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      last_error_summary TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS receiver_diagnostic_logs (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      level TEXT CHECK(level IN ('info', 'warn', 'error')) NOT NULL DEFAULT 'info',
      category TEXT NOT NULL,
      stage TEXT,
      message TEXT NOT NULL,
      metadata_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_receiver_diag_device_ts
      ON receiver_diagnostic_logs(device_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS sync_checkpoints (
      id TEXT PRIMARY KEY,
      scope_key TEXT UNIQUE NOT NULL,
      district_id TEXT NOT NULL,
      entity_scope TEXT NOT NULL,
      last_synced_at INTEGER NOT NULL,
      cursor_version INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_conflicts (
      id TEXT PRIMARY KEY,
      operation_id TEXT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      district_id TEXT NOT NULL,
      city_id TEXT,
      police_station_id TEXT,
      actor_id TEXT,
      actor_role TEXT,
      reason TEXT NOT NULL,
      base_version INTEGER,
      server_version INTEGER,
      payload_json TEXT NOT NULL,
      server_state_json TEXT,
      resolution_status TEXT NOT NULL DEFAULT 'pending' CHECK(resolution_status IN ('pending', 'resolved', 'dismissed')),
      resolved_by TEXT,
      resolved_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_op_receipts (
      operation_id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE,
      actor_id TEXT,
      entity_type TEXT,
      entity_id TEXT,
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  // Non-destructive migration for existing databases created prior to multi-district, station_commander, city roles & state_admin
  const usersSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get() as { sql: string } | undefined;
  if (
    usersSchema &&
    (!usersSchema.sql.includes('state_admin') ||
      !usersSchema.sql.includes('station_commander') ||
      !usersSchema.sql.includes('city_commander') ||
      !usersSchema.sql.includes('city_dispatcher'))
  ) {
    console.log('Migrating users table to support city_commander, city_dispatcher, state_admin, station_commander & city_id...');
    const hadDistrict = hasColumn('users', 'district_id');
    const hadCity = hasColumn('users', 'city_id');
    const hadStation = hasColumn('users', 'police_station_id');
    db.pragma('foreign_keys = OFF');
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE users_new (
          id TEXT PRIMARY KEY,
          badge_number TEXT UNIQUE NOT NULL,
          pin_hash TEXT NOT NULL,
          name TEXT NOT NULL,
          role TEXT CHECK(role IN ('officer', 'dispatcher', 'city_commander', 'city_dispatcher', 'station_commander', 'state_admin')) NOT NULL,
          status TEXT CHECK(status IN ('Available', 'Patrolling', 'Assigned', 'Busy', 'Emergency', 'Lost Connection', 'Offline')) NOT NULL DEFAULT 'Offline',
          battery INTEGER DEFAULT 100,
          team_id TEXT,
          district_id TEXT NOT NULL DEFAULT 'd_eluru',
          city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
          police_station_id TEXT,
          last_heartbeat INTEGER,
          FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE SET NULL
        );
      `);
      const distExpr = hadDistrict ? "COALESCE(district_id, 'd_eluru')" : "'d_eluru'";
      const cityExpr = hadCity ? 'city_id' : 'NULL';
      const stationExpr = hadStation ? 'police_station_id' : 'NULL';
      db.exec(`
        INSERT INTO users_new (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, city_id, police_station_id, last_heartbeat)
        SELECT id, badge_number, pin_hash, name, role, status, battery, team_id, ${distExpr}, ${cityExpr}, ${stationExpr}, last_heartbeat FROM users;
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

  // Non-destructive migration for incident_escalations to allow nullable city_id (District->State escalations) and 'assistance_declined'
  const escSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='incident_escalations'").get() as { sql: string } | undefined;
  if (escSchema && (!escSchema.sql.includes('assistance_declined') || escSchema.sql.includes('city_id TEXT NOT NULL'))) {
    db.pragma('foreign_keys = OFF');
    const migrateEscTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE incident_escalations_new (
          id TEXT PRIMARY KEY,
          incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
          district_id TEXT NOT NULL,
          city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
          city_name TEXT,
          police_station_id TEXT,
          authority_level TEXT NOT NULL DEFAULT 'district' CHECK(authority_level IN ('district', 'state')),
          category TEXT NOT NULL CHECK(category IN (
            'capacity_exceeded',
            'unresponsive_resources',
            'critical_oversight',
            'multi_location',
            'major_disaster',
            'cross_jurisdiction',
            'acknowledgement_delay',
            'other'
          )),
          reason TEXT NOT NULL,
          supporting_notes TEXT,
          related_incident_ids TEXT,
          status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN (
            'created',
            'submitted',
            'received',
            'acknowledged',
            'under_review',
            'additional_info_requested',
            'assistance_approved',
            'assistance_declined',
            'assistance_provided',
            'resolved',
            'closed',
            'dismissed'
          )),
          submitted_by TEXT NOT NULL,
          submitted_by_name TEXT,
          submitted_by_role TEXT,
          submitted_at INTEGER NOT NULL,
          acknowledged_by TEXT,
          acknowledged_by_name TEXT,
          acknowledged_at INTEGER,
          district_response TEXT,
          additional_info_request TEXT,
          additional_info_provided TEXT,
          resolved_at INTEGER,
          closed_at INTEGER,
          dismissed_by TEXT,
          dismissed_at INTEGER,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO incident_escalations_new SELECT * FROM incident_escalations;
        DROP TABLE incident_escalations;
        ALTER TABLE incident_escalations_new RENAME TO incident_escalations;
      `);
    });
    migrateEscTx();
    db.pragma('foreign_keys = ON');
  }

  // Ensure district_id, city_id, police_station_id, and verification columns exist on older tables
  ensureColumn('teams', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('teams', 'city_id', 'TEXT REFERENCES cities(id) ON DELETE SET NULL');
  ensureColumn('users', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('users', 'city_id', 'TEXT REFERENCES cities(id) ON DELETE SET NULL');
  ensureColumn('users', 'police_station_id', 'TEXT');
  ensureColumn('users', 'account_active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('police_stations', 'city_id', 'TEXT REFERENCES cities(id) ON DELETE SET NULL');
  ensureColumn('facilities', 'city_id', 'TEXT REFERENCES cities(id) ON DELETE SET NULL');
  ensureColumn('incidents', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('incidents', 'city_id', 'TEXT REFERENCES cities(id) ON DELETE SET NULL');
  ensureColumn('incidents', 'city_name', 'TEXT');
  ensureColumn('incidents', 'police_station_id', 'TEXT');
  ensureColumn('incidents', 'police_station_name', 'TEXT');
  ensureColumn('incidents', 'ping_count', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('incidents', 'call_attempts', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('incidents', 'verification_status', "TEXT NOT NULL DEFAULT 'pending_call'");
  ensureColumn('incidents', 'escalated_at', 'INTEGER');
  ensureColumn('incidents', 'assigned_team_id', 'TEXT');
  ensureColumn('incidents', 'reference_number', 'TEXT');
  ensureColumn('incidents', 'category', 'TEXT');
  ensureColumn('incidents', 'source_classification', "TEXT DEFAULT 'system'");
  ensureColumn('incidents', 'lifecycle_state', "TEXT NOT NULL DEFAULT 'received'");
  ensureColumn('incidents', 'urgency', "TEXT NOT NULL DEFAULT 'medium'");
  ensureColumn('incidents', 'confidence', "TEXT NOT NULL DEFAULT 'unknown'");
  ensureColumn('incidents', 'delivery_status', "TEXT NOT NULL DEFAULT 'backend_received'");
  ensureColumn('incidents', 'operator_acknowledged_at', 'INTEGER');
  ensureColumn('incidents', 'operator_acknowledged_by', 'TEXT');
  ensureColumn('incidents', 'location_accuracy', 'REAL');
  ensureColumn('incidents', 'location_timestamp', 'INTEGER');
  ensureColumn('incidents', 'updated_at', 'INTEGER');
  ensureColumn('incidents', 'resolved_at', 'INTEGER');
  ensureColumn('incidents', 'closed_at', 'INTEGER');
  ensureColumn('incidents', 'merged_into_incident_id', 'TEXT');
  ensureColumn('incidents', 'metadata', 'TEXT');
  ensureColumn('incidents', 'incident_type', 'TEXT');
  ensureColumn('incidents', 'people_affected', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('incidents', 'photo_data', 'TEXT');
  ensureColumn('incidents', 'idempotency_key', 'TEXT');
  ensureColumn('messages', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('messages', 'city_id', 'TEXT REFERENCES cities(id) ON DELETE SET NULL');
  ensureColumn('messages', 'police_station_id', 'TEXT');
  ensureColumn('messages', 'delivery_status', "TEXT NOT NULL DEFAULT 'delivered'");
  ensureColumn('messages', 'delivered_at', 'INTEGER');
  ensureColumn('messages', 'read_at', 'INTEGER');
  ensureColumn('messages', 'read_by', 'TEXT');
  ensureColumn('evidence', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('evidence', 'hash_verified', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('evidence', 'assignment_id', 'TEXT');
  ensureColumn('evidence', 'idempotency_key', 'TEXT');
  ensureColumn('devices', 'district_id', "TEXT NOT NULL DEFAULT 'd_eluru'");
  ensureColumn('audit_logs', 'district_id', "TEXT DEFAULT 'd_eluru'");
  ensureColumn('audit_logs', 'city_id', 'TEXT');
  ensureColumn('audit_logs', 'category', 'TEXT');
  ensureColumn('audit_logs', 'target_id', 'TEXT');
  ensureColumn('cloud_sync_queue', 'operation_id', 'TEXT');
  ensureColumn('cloud_sync_queue', 'operation_type', "TEXT NOT NULL DEFAULT 'upsert'");
  ensureColumn('cloud_sync_queue', 'source_app', "TEXT NOT NULL DEFAULT 'backend'");
  ensureColumn('cloud_sync_queue', 'actor_id', 'TEXT');
  ensureColumn('cloud_sync_queue', 'idempotency_key', 'TEXT');
  ensureColumn('cloud_sync_queue', 'base_version', 'INTEGER');
  ensureColumn('cloud_sync_queue', 'current_version', 'INTEGER');
  ensureColumn('cloud_sync_queue', 'sync_status', "TEXT NOT NULL DEFAULT 'cloud_sync_pending'");
  ensureColumn('cloud_sync_queue', 'last_error', 'TEXT');
  ensureColumn('cloud_sync_queue', 'next_retry_at', 'INTEGER');
  ensureColumn('cloud_sync_queue', 'updated_at', 'INTEGER');

  // Helpful indexes for multi-district, city/jurisdiction, station & facility queries
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_escalations_city ON incident_escalations(city_id, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_escalations_incident ON incident_escalations(incident_id, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_escalations_district ON incident_escalations(district_id, status, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_attention_dec_incident ON escalation_attention_decisions(incident_id, indicator_code, decided_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_city_ts ON audit_logs(district_id, city_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_cities_district ON cities(district_id, status);
    CREATE INDEX IF NOT EXISTS idx_cities_type ON cities(jurisdiction_type, status);
    CREATE INDEX IF NOT EXISTS idx_users_district ON users(district_id, role);
    CREATE INDEX IF NOT EXISTS idx_users_city ON users(city_id, role);
    CREATE INDEX IF NOT EXISTS idx_users_station ON users(police_station_id, role);
    CREATE INDEX IF NOT EXISTS idx_teams_city ON teams(city_id);
    CREATE INDEX IF NOT EXISTS idx_stations_district ON police_stations(district_id, status);
    CREATE INDEX IF NOT EXISTS idx_stations_city ON police_stations(city_id, status);
    CREATE INDEX IF NOT EXISTS idx_facilities_district ON facilities(district_id, category);
    CREATE INDEX IF NOT EXISTS idx_facilities_city ON facilities(city_id, category);
    CREATE INDEX IF NOT EXISTS idx_facilities_station ON facilities(police_station_id, category);
    CREATE INDEX IF NOT EXISTS idx_incidents_district ON incidents(district_id, status, priority);
    CREATE INDEX IF NOT EXISTS idx_incidents_city ON incidents(city_id, status, priority);
    CREATE INDEX IF NOT EXISTS idx_incidents_station ON incidents(police_station_id, status, priority);
    CREATE INDEX IF NOT EXISTS idx_incidents_lifecycle ON incidents(lifecycle_state, urgency, confidence);
    CREATE INDEX IF NOT EXISTS idx_incidents_merged ON incidents(merged_into_incident_id);
    CREATE INDEX IF NOT EXISTS idx_incidents_idempotency ON incidents(idempotency_key);
    CREATE TABLE IF NOT EXISTS message_receipts (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('delivered', 'read')),
      delivered_at INTEGER,
      read_at INTEGER,
      PRIMARY KEY (message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_message_receipts_msg ON message_receipts(message_id, status);
    CREATE INDEX IF NOT EXISTS idx_events_idempotency ON events(idempotency_key);
    CREATE INDEX IF NOT EXISTS idx_events_incident ON events(incident_id, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_scope ON events(district_id, city_id, police_station_id, received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_phone ON events(sender_phone, received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_assignments_incident ON dispatch_assignments(incident_id, assigned_at DESC);
    CREATE INDEX IF NOT EXISTS idx_assignments_assignee ON dispatch_assignments(assignee_id, status);
    CREATE INDEX IF NOT EXISTS idx_assignments_scope ON dispatch_assignments(district_id, city_id, police_station_id, status);
    CREATE INDEX IF NOT EXISTS idx_verifications_incident ON incident_verifications(incident_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_timeline_incident ON incident_timeline(incident_id, occurred_at ASC);
    CREATE INDEX IF NOT EXISTS idx_messages_district ON messages(district_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_messages_city ON messages(city_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_messages_station ON messages(police_station_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_evidence_district ON evidence(district_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_evidence_incident ON evidence(incident_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_evidence_assignment ON evidence(assignment_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_evidence_idempotency ON evidence(idempotency_key);
    CREATE INDEX IF NOT EXISTS idx_gps_officer_ts ON gps_logs(officer_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON cloud_sync_queue(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_sync_queue_retry ON cloud_sync_queue(district_id, status, next_retry_at, created_at);
    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_scope ON sync_conflicts(district_id, resolution_status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sync_receipts_idem ON sync_op_receipts(idempotency_key);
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

  // Seed Approved Initial Reference Operational Jurisdictions (Kakinada city & Aditya University campus)
  // Resolve against actual district records without inventing mappings for legacy APSAC rural stations.
  const kkdDistrictRow = db
    .prepare("SELECT id FROM districts WHERE id = 'd_kkd' OR LOWER(code) = 'kkd' LIMIT 1")
    .get() as { id: string } | undefined;

  if (kkdDistrictRow) {
    const insertCityIgnore = db.prepare(`
      INSERT OR IGNORE INTO cities (
        id, code, name, district_id, jurisdiction_type,
        center_lat, center_lng, min_lat, max_lat, min_lng, max_lng,
        status, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `);

    const kakinadaCityId = 'city_kkd_kakinada';
    const adityaCampusId = 'city_kkd_aditya_university';

    const seedRefJurisdictionsTx = db.transaction(() => {
      insertCityIgnore.run(
        kakinadaCityId,
        'KKD-CITY',
        'Kakinada',
        kkdDistrictRow.id,
        'city',
        16.9891,
        82.2475,
        16.925,
        17.025,
        82.2,
        82.285,
        now,
        now
      );

      insertCityIgnore.run(
        adityaCampusId,
        'KKD-ADITYA',
        'Aditya University',
        kkdDistrictRow.id,
        'campus',
        17.08799,
        82.06686,
        17.078,
        17.098,
        82.058,
        82.078,
        now,
        now
      );

      // Represent the 3 approved Kakinada reference stations (idempotent; reuse any matching name/id without duplication).
      // All start in 'standby' unless a single pilot station is explicitly configured via env or sync_meta.
      const kakinadaRefStations = [
        {
          id: 'ps_kkd_one_town',
          code: 'KKD-1TOWN',
          name: 'Kakinada One Town Police Station',
          lat: 16.9535,
          lng: 82.2335
        },
        {
          id: 'ps_kkd_two_town',
          code: 'KKD-2TOWN',
          name: 'Kakinada Two Town Police Station',
          lat: 16.968,
          lng: 82.236
        },
        {
          id: 'ps_kkd_three_town',
          code: 'KKD-3TOWN',
          name: 'Kakinada Three Town Police Station',
          lat: 16.9805,
          lng: 82.2382
        }
      ];

      const insertRefStation = db.prepare(`
        INSERT OR IGNORE INTO police_stations (
          id, code, name, district_id, city_id, division_name, subdivision_name, circle_name,
          mandal_name, village_name, phone_no, lat, lng, xmin, ymin, xmax, ymax,
          source, status, created_by, created_at
        )
        VALUES (?, ?, ?, ?, ?, 'Kakinada', 'Kakinada', 'Kakinada Town', 'Kakinada (Urban)', 'Kakinada', NULL, ?, ?, NULL, NULL, NULL, NULL, 'reference_seed', 'standby', 'system_seed', ?)
      `);

      const resolvedRefStationIds: string[] = [];
      for (const st of kakinadaRefStations) {
        const existingMatch = db
          .prepare('SELECT id FROM police_stations WHERE id = ? OR (district_id = ? AND LOWER(name) = LOWER(?)) LIMIT 1')
          .get(st.id, kkdDistrictRow.id, st.name) as { id: string } | undefined;

        if (existingMatch) {
          db.prepare('UPDATE police_stations SET city_id = ? WHERE id = ? AND city_id IS NULL').run(
            kakinadaCityId,
            existingMatch.id
          );
          resolvedRefStationIds.push(existingMatch.id);
        } else {
          insertRefStation.run(st.id, st.code, st.name, kkdDistrictRow.id, kakinadaCityId, st.lat, st.lng, now);
          resolvedRefStationIds.push(st.id);
        }
      }

      // Optional explicit pilot designation: only activate if explicitly set in env or sync_meta
      const envPilot = (process.env.HERO_KAKINADA_PILOT_STATION_ID || process.env.HERO_PILOT_STATION_ID || '').trim();
      const metaPilotRow = db
        .prepare("SELECT value FROM sync_meta WHERE key = 'kakinada_pilot_station_id'")
        .get() as { value: string } | undefined;
      const explicitPilot = envPilot || metaPilotRow?.value?.trim() || null;

      if (explicitPilot) {
        const matchedPilot = db
          .prepare(
            "SELECT id FROM police_stations WHERE city_id = ? AND (id = ? OR LOWER(code) = LOWER(?)) LIMIT 1"
          )
          .get(kakinadaCityId, explicitPilot, explicitPilot) as { id: string } | undefined;

        if (matchedPilot) {
          db.prepare("UPDATE police_stations SET status = 'active' WHERE id = ?").run(matchedPilot.id);
          db.prepare(
            "UPDATE police_stations SET status = 'standby' WHERE city_id = ? AND source = 'reference_seed' AND id != ?"
          ).run(kakinadaCityId, matchedPilot.id);
          db.prepare(
            "INSERT INTO sync_meta (key, value) VALUES ('kakinada_pilot_station_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
          ).run(matchedPilot.id);
          console.log(`[HERO Init] Explicit Kakinada pilot station activated: ${matchedPilot.id}`);
        } else {
          console.warn(
            `[HERO Init] Configured pilot station '${explicitPilot}' did not match Kakinada candidates (${resolvedRefStationIds.join(', ')}).`
          );
        }
      } else {
        console.log(
          `[HERO Init] Kakinada pilot station not explicitly configured; candidates remain standby: ${resolvedRefStationIds.join(', ')}`
        );
      }

      // Reuse pre-existing Aditya Hackathon campus test station if present (do not invent any new official station)
      db.prepare("UPDATE police_stations SET city_id = ? WHERE id = 'ps_kkd_aditya_hackathon' AND city_id IS NULL").run(
        adityaCampusId
      );

      // Associate verified Kakinada urban & Aditya campus medical facilities (only where unmapped)
      db.prepare(
        "UPDATE facilities SET city_id = ? WHERE id IN ('fac_kkd_ggh', 'fac_kkd_medicover', 'fac_kkd_apollo', 'fac_kkd_inodaya') AND city_id IS NULL"
      ).run(kakinadaCityId);
      db.prepare("UPDATE facilities SET city_id = ? WHERE id = 'fac_kkd_aditya' AND city_id IS NULL").run(adityaCampusId);
    });
    seedRefJurisdictionsTx();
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

  // Backfill users.city_id only for accounts linked to a police station that already has a jurisdiction mapping
  db.exec(`
    UPDATE users
    SET city_id = (
      SELECT ps.city_id FROM police_stations ps WHERE ps.id = users.police_station_id
    )
    WHERE city_id IS NULL
      AND police_station_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM police_stations ps
        WHERE ps.id = users.police_station_id AND ps.city_id IS NOT NULL
      );

    UPDATE incidents
    SET
      urgency = CASE priority
        WHEN 'P1' THEN 'critical'
        WHEN 'P2' THEN 'high'
        WHEN 'P3' THEN 'medium'
        ELSE 'low'
      END,
      lifecycle_state = CASE
        WHEN verification_status = 'safe' THEN 'accidental_cancelled'
        WHEN status = 'Closed' THEN 'closed'
        WHEN status = 'Resolved' THEN 'resolved'
        WHEN status = 'Dispatched' THEN 'dispatched'
        WHEN police_station_id IS NOT NULL THEN 'assigned_to_station'
        WHEN city_id IS NOT NULL THEN 'assigned_to_city'
        WHEN verification_status IN ('pending_call', 'calling') THEN 'pending_verification'
        ELSE 'received'
      END,
      reference_number = COALESCE(reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(id, '-', ''), 1, 10))),
      updated_at = COALESCE(updated_at, timestamp)
    WHERE reference_number IS NULL OR updated_at IS NULL;
  `);

  console.log('Database schema successfully migrated and seeded.');
}

export default db;
