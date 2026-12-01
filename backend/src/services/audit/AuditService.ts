import crypto from 'crypto';
import db, { getActiveDistrictId } from '../../config/db';
import { AuditLog } from '../../types';

export interface AuditContext {
  cityId?: string | null;
  category?: string | null;
  targetId?: string | null;
}

export interface EnrichedCityAuditLog extends AuditLog {
  cityId?: string | null;
  category?: string | null;
  targetId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
}

export class AuditService {
  static log(
    userId: string | null,
    action: string,
    ipAddress: string | null = null,
    districtId: string | null = null,
    context?: AuditContext
  ): void {
    try {
      const id = crypto.randomUUID();
      const timestamp = Date.now();
      const resolvedDistrictId = districtId || getActiveDistrictId();
      let resolvedCityId = context?.cityId ?? null;

      if (!resolvedCityId && userId) {
        const u = db
          .prepare(
            `SELECT COALESCE(u.city_id, ps.city_id) as cityId
             FROM users u
             LEFT JOIN police_stations ps ON u.police_station_id = ps.id
             WHERE u.id = ?`
          )
          .get(userId) as { cityId?: string | null } | undefined;
        resolvedCityId = u?.cityId ?? null;
      }

      db.prepare(`
        INSERT INTO audit_logs (id, user_id, district_id, city_id, category, target_id, action, ip_address, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        userId,
        resolvedDistrictId,
        resolvedCityId,
        context?.category ?? null,
        context?.targetId ?? null,
        action,
        ipAddress,
        timestamp
      );

      // Queue audit log for cloud sync when internet returns
      db.prepare(`
        INSERT INTO cloud_sync_queue (id, entity_type, entity_id, district_id, payload, status, retry_count, created_at)
        VALUES (?, 'audit', ?, ?, ?, 'pending', 0, ?)
      `).run(
        crypto.randomUUID(),
        id,
        resolvedDistrictId,
        JSON.stringify({
          id,
          userId,
          districtId: resolvedDistrictId,
          cityId: resolvedCityId,
          category: context?.category ?? null,
          targetId: context?.targetId ?? null,
          action,
          ipAddress,
          timestamp
        }),
        timestamp
      );

      console.log(`[AUDIT][${resolvedDistrictId}] User: ${userId || 'SYSTEM'}, Action: "${action}", IP: ${ipAddress || 'local'}`);
    } catch (error) {
      console.error('Failed to write audit log:', error);
    }
  }

  static getRecentLogs(limit: number = 50, districtId?: string): AuditLog[] {
    try {
      if (districtId) {
        return db
          .prepare(`
            SELECT id, user_id as userId, district_id as districtId, action, ip_address as ipAddress, timestamp
            FROM audit_logs
            WHERE district_id = ?
            ORDER BY timestamp DESC
            LIMIT ?
          `)
          .all(districtId, limit) as AuditLog[];
      }
      return db
        .prepare(`
          SELECT id, user_id as userId, district_id as districtId, action, ip_address as ipAddress, timestamp
          FROM audit_logs
          ORDER BY timestamp DESC
          LIMIT ?
        `)
        .all(limit) as AuditLog[];
    } catch (error) {
      console.error('Failed to query audit logs:', error);
      return [];
    }
  }

  static getCityScopedLogs(
    scope: { districtId: string; cityId?: string | null },
    filters?: { category?: string; search?: string; limit?: number }
  ): EnrichedCityAuditLog[] {
    const conditions: string[] = ['a.district_id = ?'];
    const params: Array<string | number> = [scope.districtId];

    if (scope.cityId) {
      conditions.push('(a.city_id = ? OR u.city_id = ? OR ps.city_id = ?)');
      params.push(scope.cityId, scope.cityId, scope.cityId);
    }

    if (filters?.category && filters.category !== 'all') {
      conditions.push('a.category = ?');
      params.push(filters.category);
    }

    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      conditions.push(
        "(LOWER(a.action) LIKE ? OR LOWER(COALESCE(u.name, '')) LIKE ? OR LOWER(COALESCE(a.target_id, '')) LIKE ?)"
      );
      params.push(q, q, q);
    }

    const limit = Math.min(Math.max(filters?.limit ?? 100, 1), 300);

    return db
      .prepare(`
        SELECT a.id,
               a.user_id as userId,
               u.name as actorName,
               u.role as actorRole,
               a.district_id as districtId,
               COALESCE(a.city_id, u.city_id, ps.city_id) as cityId,
               a.category,
               a.target_id as targetId,
               a.action,
               a.ip_address as ipAddress,
               a.timestamp
        FROM audit_logs a
        LEFT JOIN users u ON a.user_id = u.id
        LEFT JOIN police_stations ps ON u.police_station_id = ps.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY a.timestamp DESC
        LIMIT ?
      `)
      .all(...params, limit) as EnrichedCityAuditLog[];
  }
}
