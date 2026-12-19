import crypto from 'crypto';
import db, { getActiveDistrictId, setActiveDistrictId } from '../../config/db';
import { CloudSyncQueueItem, District } from '../../types';

export interface DistrictProvisioningBundle {
  version: string;
  exportedAt: number;
  district: District;
  teams: Array<{
    id: string;
    name: string;
    description: string | null;
    color: string;
    districtId: string;
  }>;
  users: Array<{
    id: string;
    badgeNumber: string;
    pinHash: string;
    name: string;
    role: 'officer' | 'dispatcher' | 'state_admin';
    teamId: string | null;
    districtId: string;
  }>;
}

export interface SyncResult {
  success: boolean;
  pushedCount: number;
  pulledUpdates: number;
  cloudConfigured: boolean;
  lastSyncAt: number | null;
  error?: string;
}

export class CloudSyncService {
  private static syncTimer: NodeJS.Timeout | null = null;
  private static isSyncing = false;
  private static lastReachableCache: { ok: boolean; checkedAt: number } | null = null;

  static async checkCloudReachable(force = false): Promise<boolean> {
    const config = this.getCloudConfig();
    if (!config.configured) {
      this.lastReachableCache = { ok: false, checkedAt: Date.now() };
      return false;
    }

    const now = Date.now();
    if (!force && this.lastReachableCache && now - this.lastReachableCache.checkedAt < 8000) {
      return this.lastReachableCache.ok;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const key = config.supabaseAnonKey || config.supabaseServiceRoleKey;
      const res = await fetch(`${config.supabaseUrl}/rest/v1/districts?select=id&limit=1`, {
        method: 'GET',
        headers: key ? { apikey: key, Authorization: `Bearer ${key}` } : {},
        signal: controller.signal
      });
      const ok = res.status < 500;
      this.lastReachableCache = { ok, checkedAt: now };
      return ok;
    } catch {
      this.lastReachableCache = { ok: false, checkedAt: now };
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  static getCloudConfig() {
    const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
    const districtNodeKey = process.env.DISTRICT_NODE_KEY || '';
    const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';
    const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    const syncEndpoint = supabaseUrl ? `${supabaseUrl}/functions/v1/district-sync` : '';

    return {
      supabaseUrl,
      syncEndpoint,
      districtNodeKey,
      supabaseAnonKey,
      supabaseServiceRoleKey,
      configured: Boolean(supabaseUrl && (districtNodeKey || supabaseServiceRoleKey))
    };
  }

  static enqueue(
    entityType: CloudSyncQueueItem['entityType'],
    entityId: string,
    districtId: string,
    payload: unknown,
    options?: {
      operationId?: string;
      operationType?: string;
      sourceApp?: string;
      actorId?: string | null;
      idempotencyKey?: string;
      baseVersion?: number | null;
      currentVersion?: number | null;
    }
  ): void {
    try {
      const now = Date.now();
      const opId = options?.operationId || crypto.randomUUID();
      const idemKey = options?.idempotencyKey || `${entityType}:${entityId}:${now}`;
      const pObj = payload && typeof payload === 'object' ? (payload as Record<string, any>) : {};
      const currentVer =
        options?.currentVersion ??
        (typeof pObj.updatedAt === 'number' ? pObj.updatedAt : typeof pObj.timestamp === 'number' ? pObj.timestamp : now);

      db.prepare(`
        INSERT INTO cloud_sync_queue (
          id, operation_id, operation_type, source_app, actor_id, entity_type, entity_id, district_id,
          payload, status, sync_status, idempotency_key, base_version, current_version, retry_count, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'cloud_sync_pending', ?, ?, ?, 0, ?, ?)
      `).run(
        opId,
        opId,
        options?.operationType || 'upsert',
        options?.sourceApp || 'backend',
        options?.actorId || null,
        entityType,
        entityId,
        districtId,
        JSON.stringify(payload),
        idemKey,
        options?.baseVersion ?? null,
        currentVer,
        now,
        now
      );
    } catch (error) {
      console.error('[CloudSyncService] Failed to enqueue sync item:', error);
    }
  }

  static getStatus(districtId?: string) {
    const targetDistrict = districtId || getActiveDistrictId();
    const counts = db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pendingCount,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failedCount,
        SUM(CASE WHEN status = 'synced' THEN 1 ELSE 0 END) as syncedCount
      FROM cloud_sync_queue
      WHERE district_id = ?
    `).get(targetDistrict) as { pendingCount: number | null; failedCount: number | null; syncedCount: number | null };

    const conflictRow = db.prepare(`
      SELECT COUNT(*) as conflictCount
      FROM sync_conflicts
      WHERE district_id = ? AND resolution_status = 'pending'
    `).get(targetDistrict) as { conflictCount: number } | undefined;

    const checkpoint = db.prepare(`
      SELECT last_synced_at as lastSyncedAt, cursor_version as cursorVersion, updated_at as updatedAt
      FROM sync_checkpoints
      WHERE scope_key = ?
    `).get(`cloud:district:${targetDistrict}`) as
      | { lastSyncedAt: number; cursorVersion: number; updatedAt: number }
      | undefined;

    const district = db.prepare(`
      SELECT id, code, name, status, last_sync_at as lastSyncAt
      FROM districts WHERE id = ?
    `).get(targetDistrict) as { id: string; code: string; name: string; status: string; lastSyncAt: number | null } | undefined;

    const config = this.getCloudConfig();

    return {
      districtId: targetDistrict,
      districtName: district?.name || targetDistrict,
      districtCode: district?.code || 'UNK',
      districtStatus: district?.status || 'offline',
      lastSyncAt: district?.lastSyncAt || checkpoint?.lastSyncedAt || null,
      cloudCheckpointAt: checkpoint?.lastSyncedAt || district?.lastSyncAt || null,
      pendingCount: counts?.pendingCount || 0,
      failedCount: counts?.failedCount || 0,
      syncedCount: counts?.syncedCount || 0,
      conflictCount: conflictRow?.conflictCount || 0,
      cloudConfigured: config.configured,
      linkOnline: Boolean(this.lastReachableCache?.ok && district?.status === 'online'),
      cloudReachable: Boolean(this.lastReachableCache?.ok),
      onlineOnlyStateLink: true,
      syncEndpoint: config.syncEndpoint || null,
      availableDistricts: db.prepare('SELECT id, code, name, status, center_lat, center_lng FROM districts ORDER BY created_at ASC').all()
    };
  }

  /**
   * Pull all districts, teams, and users assigned in Supabase down to local SQLite
   * so officers created in State Cloud (/admin) can immediately log into this District Node.
   */
  static async pullAllFromCloud(): Promise<{ districts: number; teams: number; users: number }> {
    const config = this.getCloudConfig();
    if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
      return { districts: 0, teams: 0, users: 0 };
    }

    const headers = {
      apikey: config.supabaseServiceRoleKey,
      Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
      'Content-Type': 'application/json'
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const [distRes, teamsRes, usersRes] = await Promise.all([
        fetch(`${config.supabaseUrl}/rest/v1/districts?select=*`, { headers, signal: controller.signal }),
        fetch(`${config.supabaseUrl}/rest/v1/teams?select=*`, { headers, signal: controller.signal }),
        fetch(`${config.supabaseUrl}/rest/v1/users?select=*`, { headers, signal: controller.signal })
      ]);

      clearTimeout(timeout);

      const districts = distRes.ok ? ((await distRes.json()) as any[]) : [];
      const teams = teamsRes.ok ? ((await teamsRes.json()) as any[]) : [];
      const users = usersRes.ok ? ((await usersRes.json()) as any[]) : [];

      const tx = db.transaction(() => {
        for (const d of districts) {
          db.prepare(`
            INSERT INTO districts (id, code, name, state_name, center_lat, center_lng, node_key_hash, status, last_sync_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              code = excluded.code,
              name = excluded.name,
              state_name = excluded.state_name,
              center_lat = excluded.center_lat,
              center_lng = excluded.center_lng
          `).run(
            d.id,
            d.code,
            d.name,
            d.state_name || 'Andhra Pradesh',
            d.center_lat ?? 17.6868,
            d.center_lng ?? 83.2185,
            d.node_key_hash || null,
            d.status || 'offline',
            d.last_sync_at || null,
            d.created_at || Date.now()
          );
        }

        for (const t of teams) {
          db.prepare(`
            INSERT INTO teams (id, name, description, color, district_id)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              description = excluded.description,
              color = excluded.color,
              district_id = excluded.district_id
          `).run(t.id, t.name, t.description || '', t.color || '#0284C7', t.district_id);
        }

        for (const u of users) {
          // Ensure badge_number uniqueness does not fail if a local row has a different id
          db.prepare('DELETE FROM users WHERE LOWER(badge_number) = LOWER(?) AND id != ?').run(u.badge_number, u.id);
          db.prepare(`
            INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, last_heartbeat)
            VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              badge_number = excluded.badge_number,
              pin_hash = excluded.pin_hash,
              name = excluded.name,
              role = excluded.role,
              team_id = excluded.team_id,
              district_id = excluded.district_id
          `).run(
            u.id,
            u.badge_number,
            u.pin_hash,
            u.name,
            u.role,
            u.team_id || null,
            u.district_id || 'd_eluru',
            u.last_heartbeat || Date.now()
          );
        }
      });

      tx();
      console.log(`[CloudSyncService] Pulled from Supabase: ${districts.length} districts, ${teams.length} teams, ${users.length} users`);
      return { districts: districts.length, teams: teams.length, users: users.length };
    } catch (err) {
      clearTimeout(timeout);
      return { districts: 0, teams: 0, users: 0 };
    }
  }

  /**
   * Export a self-contained District Provisioning Bundle (.json) from the database.
   * Allows a staging laptop to pre-load a district roster before heading into an offline zone.
   */
  static exportDistrictBundle(districtId: string): DistrictProvisioningBundle | null {
    const district = db.prepare(`
      SELECT id, code, name, state_name as stateName, center_lat as centerLat, center_lng as centerLng,
             status, last_sync_at as lastSyncAt, created_at as createdAt
      FROM districts WHERE id = ?
    `).get(districtId) as District | undefined;

    if (!district) return null;

    const teams = db.prepare(`
      SELECT id, name, description, color, district_id as districtId
      FROM teams WHERE district_id = ?
    `).all(districtId) as DistrictProvisioningBundle['teams'];

    const users = db.prepare(`
      SELECT id, badge_number as badgeNumber, pin_hash as pinHash, name, role,
             team_id as teamId, district_id as districtId
      FROM users WHERE district_id = ? OR role = 'state_admin'
    `).all(districtId) as DistrictProvisioningBundle['users'];

    return {
      version: '1.0',
      exportedAt: Date.now(),
      district,
      teams,
      users
    };
  }

  /**
   * Import a District Provisioning Bundle onto a local District Node (Electron/Node)
   * and switch the node's active district ID to it.
   */
  static importDistrictBundle(bundle: DistrictProvisioningBundle): { importedUsers: number; importedTeams: number; districtId: string } {
    if (!bundle?.district?.id || !bundle.district.name) {
      throw new Error('Invalid district provisioning bundle.');
    }

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO districts (id, code, name, state_name, center_lat, center_lng, status, last_sync_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'online', ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          code = excluded.code,
          name = excluded.name,
          state_name = excluded.state_name,
          center_lat = excluded.center_lat,
          center_lng = excluded.center_lng
      `).run(
        bundle.district.id,
        bundle.district.code,
        bundle.district.name,
        bundle.district.stateName || 'Andhra Pradesh',
        bundle.district.centerLat ?? 17.6868,
        bundle.district.centerLng ?? 83.2185,
        bundle.district.lastSyncAt ?? Date.now(),
        bundle.district.createdAt ?? Date.now()
      );

      for (const team of bundle.teams || []) {
        db.prepare(`
          INSERT INTO teams (id, name, description, color, district_id)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            color = excluded.color,
            district_id = excluded.district_id
        `).run(team.id, team.name, team.description || '', team.color || '#0284C7', bundle.district.id);
      }

      for (const usr of bundle.users || []) {
        db.prepare(`
          INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, last_heartbeat)
          VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            badge_number = excluded.badge_number,
            pin_hash = excluded.pin_hash,
            name = excluded.name,
            role = excluded.role,
            team_id = excluded.team_id,
            district_id = excluded.district_id
        `).run(
          usr.id,
          usr.badgeNumber,
          usr.pinHash,
          usr.name,
          usr.role,
          usr.teamId || null,
          usr.role === 'state_admin' ? usr.districtId : bundle.district.id,
          Date.now()
        );
      }

      setActiveDistrictId(bundle.district.id);
    });

    tx();

    return {
      districtId: bundle.district.id,
      importedTeams: bundle.teams?.length || 0,
      importedUsers: bundle.users?.length || 0
    };
  }

  /**
   * Push queued offline records to the State Supabase Edge Function and pull updates.
   * Safe when offline: leaves items queued and marks district status as offline.
   */
  static async syncNow(districtId?: string): Promise<SyncResult> {
    if (this.isSyncing) {
      return {
        success: false,
        pushedCount: 0,
        pulledUpdates: 0,
        cloudConfigured: this.getCloudConfig().configured,
        lastSyncAt: null,
        error: 'Sync already in progress.'
      };
    }

    const targetDistrict = districtId || getActiveDistrictId();
    const config = this.getCloudConfig();

    if (!config.configured) {
      return {
        success: false,
        pushedCount: 0,
        pulledUpdates: 0,
        cloudConfigured: false,
        lastSyncAt: null,
        error: 'Cloud sync not configured (set SUPABASE_URL and DISTRICT_NODE_KEY).'
      };
    }

    this.isSyncing = true;
    let pendingItems: CloudSyncQueueItem[] = [];

    try {
      const nowEpoch = Date.now();
      pendingItems = db.prepare(`
        SELECT id, operation_id as operationId, operation_type as operationType, source_app as sourceApp,
               actor_id as actorId, entity_type as entityType, entity_id as entityId, district_id as districtId,
               payload, status, sync_status as syncStatus, idempotency_key as idempotencyKey,
               base_version as baseVersion, current_version as currentVersion,
               retry_count as retryCount, created_at as createdAt
        FROM cloud_sync_queue
        WHERE district_id = ? AND status = 'pending' AND retry_count < 12
          AND (next_retry_at IS NULL OR next_retry_at <= ?)
        ORDER BY created_at ASC
        LIMIT 100
      `).all(targetDistrict, nowEpoch) as CloudSyncQueueItem[];

      // Include current officer telemetry snapshot so State portal sees accurate force availability
      const officers = db.prepare(`
        SELECT u.id, u.badge_number as badgeNumber, u.pin_hash as pinHash, u.name, u.role, u.status, u.battery,
               u.team_id as teamId, u.district_id as districtId, u.last_heartbeat as lastHeartbeat
        FROM users u
        WHERE u.district_id = ? AND u.role = 'officer'
      `).all(targetDistrict) as any[];

      const officerSnapshots = officers.map(off => {
        const lastGps = db.prepare(`
          SELECT latitude, longitude, timestamp FROM gps_logs
          WHERE officer_id = ? ORDER BY timestamp DESC LIMIT 1
        `).get(off.id) as { latitude: number; longitude: number; timestamp: number } | undefined;
        return { ...off, location: lastGps || null };
      });

      const district = db.prepare(`
        SELECT id, code, name, state_name as stateName, center_lat as centerLat, center_lng as centerLng, last_sync_at as lastSyncAt
        FROM districts WHERE id = ?
      `).get(targetDistrict) as any;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);

      let result: {
        ok: boolean;
        serverTimestamp?: number;
        syncedQueueIds?: string[];
        rosterUpdates?: { teams?: DistrictProvisioningBundle['teams']; users?: DistrictProvisioningBundle['users'] };
      };

      if (config.districtNodeKey) {
        const response = await fetch(config.syncEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(config.supabaseAnonKey ? { Authorization: `Bearer ${config.supabaseAnonKey}` } : {}),
            'x-district-node-key': config.districtNodeKey
          },
          body: JSON.stringify({
            districtId: targetDistrict,
            district,
            lastSyncAt: district?.lastSyncAt || 0,
            items: pendingItems.map(item => ({
              queueId: item.id,
              entityType: item.entityType,
              entityId: item.entityId,
              payload: JSON.parse(item.payload),
              createdAt: item.createdAt
            })),
            officerSnapshots
          }),
          signal: controller.signal
        });

        clearTimeout(timeout);

        if (!response.ok) {
          const text = await response.text();
          throw new Error(`HTTP ${response.status}: ${text}`);
        }
        result = await response.json();
      } else {
        // Direct server-side Supabase REST sync using SUPABASE_SERVICE_ROLE_KEY
        const restHeaders = {
          apikey: config.supabaseServiceRoleKey,
          Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates'
        };

        const postgrestUpsert = async (table: string, rows: any[]) => {
          if (!rows.length) return;
          const dedupedMap = new Map<string, any>();
          const unkeyed: any[] = [];
          for (const row of rows) {
            const key = row && row.id != null ? String(row.id) : null;
            if (key) {
              dedupedMap.set(key, row);
            } else {
              unkeyed.push(row);
            }
          }
          const payloadRows = [...dedupedMap.values(), ...unkeyed];
          const res = await fetch(`${config.supabaseUrl}/rest/v1/${table}?on_conflict=id`, {
            method: 'POST',
            headers: restHeaders,
            body: JSON.stringify(payloadRows),
            signal: controller.signal
          });
          if (!res.ok) {
            const errTxt = await res.text();
            throw new Error(`Supabase ${table} upsert failed (${res.status}): ${errTxt}`);
          }
        };

        const nowTs = Date.now();
        if (district) {
          await postgrestUpsert('districts', [
            {
              id: district.id,
              code: district.code,
              name: district.name,
              state_name: district.stateName || 'Andhra Pradesh',
              center_lat: district.centerLat,
              center_lng: district.centerLng,
              status: 'online',
              last_sync_at: nowTs
            }
          ]);
        }

        const incidentRows: Array<{ qId: string; row: any }> = [];
        const eventRows: Array<{ qId: string; row: any }> = [];
        const assignmentRows: Array<{ qId: string; row: any }> = [];
        const verificationRows: Array<{ qId: string; row: any }> = [];
        const escalationRows: Array<{ qId: string; row: any }> = [];
        const messageRows: Array<{ qId: string; row: any }> = [];
        const evidenceRows: Array<{ qId: string; row: any }> = [];
        const auditRows: Array<{ qId: string; row: any }> = [];
        const stationRows: Array<{ qId: string; row: any }> = [];
        const facilityRows: Array<{ qId: string; row: any }> = [];
        const unhandledIds: string[] = [];

        for (const item of pendingItems) {
          const p = JSON.parse(item.payload);
          if (item.entityType === 'incident') {
            incidentRows.push({
              qId: item.id,
              row: {
                id: p.id,
                reference_number: p.referenceNumber ?? null,
                district_id: targetDistrict,
                city_id: p.cityId ?? null,
                city_name: p.cityName ?? null,
                police_station_id: p.policeStationId ?? null,
                police_station_name: p.policeStationName ?? null,
                title: p.title,
                description: p.description ?? '',
                priority: p.priority,
                status: p.status,
                lifecycle_state: p.lifecycleState ?? 'received',
                urgency: p.urgency ?? 'high',
                confidence: p.confidence ?? 'unknown',
                delivery_status: p.deliveryStatus ?? 'backend_received',
                location_lat: p.locationLat ?? null,
                location_lng: p.locationLng ?? null,
                location_accuracy: p.locationAccuracy ?? null,
                location_timestamp: p.locationTimestamp ?? null,
                reporter_id: p.reporterId,
                assignee_id: p.assigneeId ?? null,
                assigned_team_id: p.assignedTeamId ?? null,
                ping_count: p.pingCount ?? 1,
                call_attempts: p.callAttempts ?? 0,
                verification_status: p.verificationStatus ?? 'pending_call',
                escalated_at: p.escalatedAt ?? null,
                merged_into_incident_id: p.mergedIntoIncidentId ?? null,
                timestamp: p.timestamp,
                updated_at: p.updatedAt ?? nowTs,
                resolved_at: p.resolvedAt ?? null,
                closed_at: p.closedAt ?? null,
                timeline: typeof p.timeline === 'string' ? JSON.parse(p.timeline || '[]') : p.timeline || []
              }
            });
          } else if (item.entityType === 'event') {
            eventRows.push({
              qId: item.id,
              row: {
                id: p.id,
                idempotency_key: p.idempotencyKey ?? null,
                source_type: p.sourceType,
                source_event_id: p.sourceEventId ?? null,
                sender_device_id: p.senderDeviceId ?? null,
                sender_phone: p.senderPhone ?? null,
                reporter_id: p.reporterId ?? null,
                incident_id: p.incidentId ?? null,
                district_id: targetDistrict,
                city_id: p.cityId ?? null,
                city_name: p.cityName ?? null,
                police_station_id: p.policeStationId ?? null,
                police_station_name: p.policeStationName ?? null,
                event_type: p.eventType,
                title: p.title ?? null,
                description: p.description ?? null,
                lat: p.lat ?? null,
                lng: p.lng ?? null,
                location_accuracy: p.locationAccuracy ?? null,
                location_timestamp: p.locationTimestamp ?? null,
                urgency_hint: p.urgencyHint ?? null,
                confidence_hint: p.confidenceHint ?? null,
                delivery_status: p.deliveryStatus ?? 'backend_received',
                delivery_attempts: p.deliveryAttempts ?? 1,
                correlation_status: p.correlationStatus ?? 'unlinked',
                correlation_reason: p.correlationReason ?? null,
                payload_json: p.payloadJson ?? null,
                occurred_at: p.occurredAt,
                received_at: p.receivedAt,
                acknowledged_at: p.acknowledgedAt ?? null,
                created_by: p.createdBy ?? null
              }
            });
          } else if (item.entityType === 'assignment') {
            assignmentRows.push({
              qId: item.id,
              row: {
                id: p.id,
                incident_id: p.incidentId,
                district_id: targetDistrict,
                city_id: p.cityId ?? null,
                city_name: p.cityName ?? null,
                police_station_id: p.policeStationId ?? null,
                police_station_name: p.policeStationName ?? null,
                assignee_type: p.assigneeType,
                assignee_id: p.assigneeId,
                assignee_name: p.assigneeName ?? null,
                assigned_by: p.assignedBy,
                assigned_by_role: p.assignedByRole ?? null,
                status: p.status,
                priority: p.priority ?? 'P1',
                notes: p.notes ?? null,
                assigned_at: p.assignedAt,
                acknowledged_at: p.acknowledgedAt ?? null,
                en_route_at: p.enRouteAt ?? null,
                on_scene_at: p.onSceneAt ?? null,
                completed_at: p.completedAt ?? null,
                updated_at: p.updatedAt ?? nowTs,
                metadata: p.metadata ?? null
              }
            });
          } else if (item.entityType === 'verification') {
            verificationRows.push({
              qId: item.id,
              row: {
                id: p.id,
                incident_id: p.incidentId,
                district_id: targetDistrict,
                city_id: p.cityId ?? null,
                police_station_id: p.policeStationId ?? null,
                action: p.action,
                previous_confidence: p.previousConfidence ?? null,
                new_confidence: p.newConfidence ?? null,
                previous_lifecycle_state: p.previousLifecycleState ?? null,
                new_lifecycle_state: p.newLifecycleState ?? null,
                notes: p.notes ?? null,
                verified_by: p.verifiedBy,
                verified_by_name: p.verifiedByName ?? null,
                verified_by_role: p.verifiedByRole ?? null,
                created_at: p.createdAt
              }
            });
          } else if (item.entityType === 'escalation') {
            escalationRows.push({
              qId: item.id,
              row: {
                id: p.id,
                incident_id: p.incidentId,
                district_id: targetDistrict,
                city_id: p.cityId ?? null,
                city_name: p.cityName ?? null,
                police_station_id: p.policeStationId ?? null,
                authority_level: p.authorityLevel || 'district',
                category: p.category || 'other',
                reason: p.reason || '',
                supporting_notes: p.supportingNotes ?? null,
                status: p.status || 'submitted',
                submitted_by: p.submittedBy,
                submitted_by_name: p.submittedByName ?? null,
                submitted_by_role: p.submittedByRole ?? null,
                submitted_at: p.submittedAt,
                acknowledged_by: p.acknowledgedBy ?? null,
                acknowledged_by_name: p.acknowledgedByName ?? null,
                acknowledged_at: p.acknowledgedAt ?? null,
                district_response: p.districtResponse ?? null,
                resolved_at: p.resolvedAt ?? null,
                closed_at: p.closedAt ?? null,
                updated_at: p.updatedAt ?? nowTs
              }
            });
          } else if (item.entityType === 'message') {
            messageRows.push({
              qId: item.id,
              row: {
                id: p.id,
                district_id: targetDistrict,
                city_id: p.cityId ?? null,
                sender_id: p.senderId,
                recipient_id: p.recipientId ?? null,
                team_id: p.teamId ?? null,
                body: p.body,
                priority: p.priority ?? 5,
                timestamp: p.timestamp,
                is_broadcast: Boolean(p.isBroadcast)
              }
            });
          } else if (item.entityType === 'evidence') {
            evidenceRows.push({
              qId: item.id,
              row: {
                id: p.id,
                district_id: targetDistrict,
                officer_id: p.officerId,
                incident_id: p.incidentId ?? null,
                assignment_id: p.assignmentId ?? null,
                idempotency_key: p.idempotencyKey ?? p.id,
                description: p.description ?? '',
                file_path: p.filePath ?? null,
                hash: p.hash,
                hash_verified: Boolean(p.hashVerified),
                location_lat: p.locationLat ?? null,
                location_lng: p.locationLng ?? null,
                timestamp: p.timestamp
              }
            });
          } else if (item.entityType === 'audit') {
            auditRows.push({
              qId: item.id,
              row: {
                id: p.id,
                district_id: targetDistrict,
                user_id: p.userId ?? null,
                action: p.action,
                ip_address: p.ipAddress ?? null,
                timestamp: p.timestamp
              }
            });
          } else if (item.entityType === 'police_station') {
            stationRows.push({
              qId: item.id,
              row: {
                id: p.id,
                code: p.code,
                name: p.name,
                district_id: targetDistrict,
                city_id: p.cityId ?? null,
                division_name: p.divisionName ?? null,
                subdivision_name: p.subdivisionName ?? null,
                circle_name: p.circleName ?? null,
                mandal_name: p.mandalName ?? null,
                village_name: p.villageName ?? null,
                phone_no: p.phoneNo ?? null,
                lat: p.lat,
                lng: p.lng,
                source: p.source || 'district_created',
                status: p.status || 'active',
                created_by: p.createdBy ?? null,
                created_at: p.createdAt || nowTs
              }
            });
          } else if (item.entityType === 'facility') {
            facilityRows.push({
              qId: item.id,
              row: {
                id: p.id,
                district_id: targetDistrict,
                city_id: p.cityId ?? null,
                police_station_id: p.policeStationId ?? null,
                category: p.category,
                sub_type: p.subType,
                name: p.name,
                status: p.status,
                total_capacity: p.totalCapacity ?? 0,
                available_count: p.availableCount ?? 0,
                personnel_count: p.personnelCount ?? 0,
                contact_no: p.contactNo ?? null,
                address: p.address ?? null,
                lat: p.lat ?? null,
                lng: p.lng ?? null,
                source: p.source || 'operator',
                notes: p.notes ?? null,
                updated_by: p.updatedBy ?? null,
                updated_at: p.updatedAt || nowTs
              }
            });
          } else {
            unhandledIds.push(item.id);
          }
        }

        const confirmedIds: string[] = [];
        const failedIds: Array<{ id: string; error: string }> = [];

        const upsertGroup = async (table: string, group: Array<{ qId: string; row: any }>, required: boolean) => {
          if (!group.length) return;
          try {
            await postgrestUpsert(
              table,
              group.map(g => g.row)
            );
            confirmedIds.push(...group.map(g => g.qId));
          } catch (err: any) {
            if (required) throw err;
            const msg = err?.message || `Table ${table} upsert error`;
            for (const g of group) {
              failedIds.push({ id: g.qId, error: msg });
            }
          }
        };

        await upsertGroup('incidents', incidentRows, true);
        await upsertGroup('events', eventRows, false);
        await upsertGroup('dispatch_assignments', assignmentRows, false);
        await upsertGroup('incident_verifications', verificationRows, false);
        await upsertGroup('incident_escalations', escalationRows, false);
        await upsertGroup('messages', messageRows, true);
        await upsertGroup('evidence', evidenceRows, true);
        await upsertGroup('audit_logs', auditRows, true);
        await upsertGroup('police_stations', stationRows, false);
        await upsertGroup('facilities', facilityRows, false);
        this.lastReachableCache = { ok: true, checkedAt: nowTs };

        if (officerSnapshots.length > 0) {
          const localTeams = db.prepare(`
            SELECT id, district_id, name, description, color
            FROM teams WHERE district_id = ?
          `).all(targetDistrict) as Array<{
            id: string;
            district_id: string;
            name: string;
            description: string | null;
            color: string | null;
          }>;
          const validTeamIds = new Set(localTeams.map(t => t.id));
          if (localTeams.length > 0) {
            await postgrestUpsert('teams', localTeams.map(t => ({
              id: t.id,
              district_id: t.district_id,
              name: t.name,
              description: t.description ?? null,
              color: t.color ?? '#0284C7'
            })));
          }

          const offRows = officerSnapshots.map((off: any) => ({
            id: off.id,
            badge_number: off.badgeNumber,
            pin_hash: off.pinHash || 'synced_node',
            name: off.name,
            role: off.role || 'officer',
            status: off.status,
            battery: off.battery ?? 100,
            team_id: off.teamId && validTeamIds.has(off.teamId) ? off.teamId : null,
            district_id: targetDistrict,
            last_heartbeat: off.lastHeartbeat ?? nowTs,
            last_lat: off.location?.latitude ?? null,
            last_lng: off.location?.longitude ?? null
          }));
          await postgrestUpsert('users', offRows);
        }

        // Also pull all cloud districts/teams/users so cross-district deployments stay synced
        await this.pullAllFromCloud();
        clearTimeout(timeout);
        void unhandledIds;
        result = {
          ok: true,
          serverTimestamp: nowTs,
          syncedQueueIds: confirmedIds,
          rosterUpdates: { teams: [], users: [] }
        };
        if (failedIds.length > 0) {
          const failStmt = db.prepare(`
            UPDATE cloud_sync_queue
            SET retry_count = retry_count + 1,
                last_error = ?,
                sync_status = CASE WHEN retry_count + 1 >= 12 THEN 'failed' ELSE 'cloud_sync_pending' END,
                status = CASE WHEN retry_count + 1 >= 12 THEN 'failed' ELSE 'pending' END,
                next_retry_at = ?,
                updated_at = ?
            WHERE id = ?
          `);
          for (const f of failedIds) {
            failStmt.run(f.error, nowTs + 30_000, nowTs, f.id);
          }
        }
      }

      const now = result.serverTimestamp || Date.now();
      const syncedIds = result.syncedQueueIds || [];

      const markTx = db.transaction(() => {
        const markSynced = db.prepare(
          "UPDATE cloud_sync_queue SET status = 'synced', sync_status = 'cloud_synced', synced_at = ?, updated_at = ?, last_error = NULL WHERE id = ?"
        );
        for (const qId of syncedIds) {
          markSynced.run(now, now, qId);
        }

        db.prepare("UPDATE districts SET status = 'online', last_sync_at = ? WHERE id = ?").run(now, targetDistrict);
        db.prepare(`
          INSERT INTO sync_checkpoints (id, scope_key, district_id, entity_scope, last_synced_at, cursor_version, updated_at)
          VALUES (?, ?, ?, 'all', ?, ?, ?)
          ON CONFLICT(scope_key) DO UPDATE SET
            last_synced_at = MAX(last_synced_at, excluded.last_synced_at),
            cursor_version = cursor_version + 1,
            updated_at = excluded.updated_at
        `).run(
          `chk_cloud_${targetDistrict}`,
          `cloud:district:${targetDistrict}`,
          targetDistrict,
          now,
          1,
          now
        );

        // Apply any downstream roster assignments pushed from State Admin
        if (result.rosterUpdates?.teams) {
          for (const t of result.rosterUpdates.teams) {
            db.prepare(`
              INSERT INTO teams (id, name, description, color, district_id)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, color = excluded.color
            `).run(t.id, t.name, t.description || '', t.color || '#0284C7', targetDistrict);
          }
        }
        if (result.rosterUpdates?.users) {
          for (const u of result.rosterUpdates.users) {
            db.prepare(`
              INSERT INTO users (id, badge_number, pin_hash, name, role, status, battery, team_id, district_id, last_heartbeat)
              VALUES (?, ?, ?, ?, ?, 'Offline', 100, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                badge_number = excluded.badge_number,
                pin_hash = excluded.pin_hash,
                name = excluded.name,
                role = excluded.role,
                team_id = excluded.team_id
            `).run(u.id, u.badgeNumber, u.pinHash, u.name, u.role, u.teamId || null, targetDistrict, now);
          }
        }
      });

      markTx();

      return {
        success: true,
        pushedCount: syncedIds.length,
        pulledUpdates: (result.rosterUpdates?.teams?.length || 0) + (result.rosterUpdates?.users?.length || 0),
        cloudConfigured: true,
        lastSyncAt: now
      };
    } catch (error: any) {
      const nowErr = Date.now();
      const errMsg = error?.message || 'Cloud unreachable (operating in offline local mode).';
      db.prepare("UPDATE districts SET status = 'offline' WHERE id = ?").run(targetDistrict);
      const retryStmt = db.prepare(`
        UPDATE cloud_sync_queue
        SET retry_count = retry_count + 1,
            last_error = ?,
            sync_status = CASE WHEN retry_count + 1 >= 12 THEN 'failed' ELSE 'cloud_sync_pending' END,
            status = CASE WHEN retry_count + 1 >= 12 THEN 'failed' ELSE 'pending' END,
            next_retry_at = ?,
            updated_at = ?
        WHERE id = ?
      `);
      const jitter = Math.floor(Math.random() * 2500);
      for (const item of pendingItems) {
        const delay = Math.min(300_000, 10_000 * Math.pow(2, Math.min(item.retryCount, 5))) + jitter;
        retryStmt.run(errMsg, nowErr + delay, nowErr, item.id);
      }
      return {
        success: false,
        pushedCount: 0,
        pulledUpdates: 0,
        cloudConfigured: true,
        lastSyncAt: null,
        error: errMsg
      };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Immediately upserts a single critical incident (e.g., SafeWalk P1 SOS ping) to Supabase
   * when service-role credentials are present; gracefully returns false when offline.
   */
  static async pushSingleIncidentDirect(incident: {
    id: string;
    districtId?: string;
    title: string;
    description: string;
    priority: string;
    status: string;
    locationLat: number | null;
    locationLng: number | null;
    reporterId: string;
    assigneeId: string | null;
    timestamp: number;
    timeline: string | Array<Record<string, unknown>>;
  }): Promise<boolean> {
    const config = this.getCloudConfig();
    if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
      return false;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const parsedTimeline =
        typeof incident.timeline === 'string'
          ? JSON.parse(incident.timeline || '[]')
          : incident.timeline || [];

      const res = await fetch(`${config.supabaseUrl}/rest/v1/incidents?on_conflict=id`, {
        method: 'POST',
        headers: {
          apikey: config.supabaseServiceRoleKey,
          Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates'
        },
        body: JSON.stringify([
          {
            id: incident.id,
            district_id: incident.districtId || getActiveDistrictId(),
            title: incident.title,
            description: incident.description ?? '',
            priority: incident.priority,
            status: incident.status,
            location_lat: incident.locationLat ?? null,
            location_lng: incident.locationLng ?? null,
            reporter_id: incident.reporterId,
            assignee_id: incident.assigneeId ?? null,
            timestamp: incident.timestamp,
            timeline: parsedTimeline
          }
        ]),
        signal: controller.signal
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  static startAutoSync(intervalMs: number = 20000): void {
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = setInterval(() => {
      if (this.getCloudConfig().configured) {
        this.syncNow().catch(() => {});
      }
    }, intervalMs);
  }

  static stopAutoSync(): void {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }
}

