import db from '../config/db';
import { UserRole } from '../types';

export type Permission =
  | 'dashboard:view'
  | 'incidents:view'
  | 'incidents:details'
  | 'incidents:create'
  | 'incidents:verify'
  | 'incidents:manage_status'
  | 'incidents:dispatch'
  | 'incidents:update_progress'
  | 'stations:view'
  | 'stations:manage_resources'
  | 'officers:view_telemetry'
  | 'users:manage'
  | 'evidence:view'
  | 'evidence:verify'
  | 'audit:view'
  | 'admin:manage_hierarchy'
  | 'messages:send';

export const ALL_USER_ROLES: readonly UserRole[] = [
  'state_admin',
  'dispatcher',
  'city_commander',
  'city_dispatcher',
  'station_commander',
  'officer'
];

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  state_admin: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'users:manage',
    'evidence:view',
    'evidence:verify',
    'audit:view',
    'admin:manage_hierarchy',
    'messages:send'
  ],
  dispatcher: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'users:manage',
    'evidence:view',
    'evidence:verify',
    'audit:view',
    'admin:manage_hierarchy',
    'messages:send'
  ],
  city_commander: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'users:manage',
    'evidence:view',
    'evidence:verify',
    'audit:view',
    'messages:send'
  ],
  city_dispatcher: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'evidence:view',
    'messages:send'
  ],
  station_commander: [
    'dashboard:view',
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:verify',
    'incidents:manage_status',
    'incidents:dispatch',
    'incidents:update_progress',
    'stations:view',
    'stations:manage_resources',
    'officers:view_telemetry',
    'users:manage',
    'evidence:view',
    'messages:send'
  ],
  officer: [
    'incidents:view',
    'incidents:details',
    'incidents:create',
    'incidents:update_progress',
    'stations:view',
    'evidence:view',
    'messages:send'
  ]
};

export function hasPermission(role: UserRole | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function isCityRole(role: UserRole | undefined | null): boolean {
  return role === 'city_commander' || role === 'city_dispatcher';
}

export function canManageTargetRole(actorRole: UserRole, targetRole: UserRole): boolean {
  if (actorRole === 'state_admin') {
    return targetRole !== 'state_admin';
  }
  if (actorRole === 'dispatcher') {
    return (
      targetRole === 'city_commander' ||
      targetRole === 'city_dispatcher' ||
      targetRole === 'station_commander' ||
      targetRole === 'officer'
    );
  }
  if (actorRole === 'city_commander') {
    return targetRole === 'city_dispatcher' || targetRole === 'station_commander' || targetRole === 'officer';
  }
  if (actorRole === 'station_commander') {
    return targetRole === 'officer';
  }
  return false;
}

export class ScopeForbiddenError extends Error {
  statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'ScopeForbiddenError';
  }
}

export interface AuthoritativeScope {
  districtId: string;
  cityId: string | null;
  policeStationId: string | null;
  isStatewide: boolean;
}

export interface ScopeActorContext {
  id: string;
  role: UserRole;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  teamId?: string | null;
}

export interface RequestedScopeParams {
  districtId?: string | null;
  cityId?: string | null;
  policeStationId?: string | null;
}

/**
 * Resolves the authoritative organisational scope from trusted server user identity
 * and rejects any unauthorized cross-district, cross-city, or cross-station parameter override.
 */
export function resolveAuthoritativeScope(
  actor: ScopeActorContext,
  requested: RequestedScopeParams = {}
): AuthoritativeScope {
  const reqDistrict = requested.districtId?.trim() || null;
  const reqCity = requested.cityId?.trim() || null;
  const reqStation = requested.policeStationId?.trim() || null;

  if (actor.role === 'state_admin') {
    const targetDistrict = reqDistrict || actor.districtId;
    if (reqCity) {
      const city = db.prepare('SELECT id, district_id as districtId FROM cities WHERE id = ?').get(reqCity) as
        | { id: string; districtId: string }
        | undefined;
      if (!city) {
        throw new ScopeForbiddenError('Requested jurisdiction does not exist.');
      }
      if (reqDistrict && city.districtId !== targetDistrict) {
        throw new ScopeForbiddenError('Requested jurisdiction does not belong to target district.');
      }
    }
    if (reqStation) {
      const station = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
        .get(reqStation) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!station) {
        throw new ScopeForbiddenError('Requested police station does not exist.');
      }
      if (reqDistrict && station.districtId !== targetDistrict) {
        throw new ScopeForbiddenError('Requested police station does not belong to target district.');
      }
      if (reqCity && station.cityId !== reqCity) {
        throw new ScopeForbiddenError('Requested police station does not belong to target jurisdiction.');
      }
    }
    return {
      districtId: targetDistrict,
      cityId: reqCity,
      policeStationId: reqStation,
      isStatewide: !reqDistrict && !reqCity && !reqStation
    };
  }

  // Non-state roles can NEVER switch or override districtId
  if (reqDistrict && reqDistrict !== actor.districtId) {
    throw new ScopeForbiddenError('Forbidden: Cross-district access is not permitted.');
  }

  if (actor.role === 'dispatcher') {
    if (reqCity) {
      const city = db.prepare('SELECT id, district_id as districtId FROM cities WHERE id = ?').get(reqCity) as
        | { id: string; districtId: string }
        | undefined;
      if (!city || city.districtId !== actor.districtId) {
        throw new ScopeForbiddenError('Forbidden: Jurisdiction belongs to another district.');
      }
    }
    if (reqStation) {
      const station = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
        .get(reqStation) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!station || station.districtId !== actor.districtId) {
        throw new ScopeForbiddenError('Forbidden: Police station belongs to another district.');
      }
      if (reqCity && station.cityId !== reqCity) {
        throw new ScopeForbiddenError('Forbidden: Police station does not belong to requested jurisdiction.');
      }
    }
    return {
      districtId: actor.districtId,
      cityId: reqCity,
      policeStationId: reqStation,
      isStatewide: false
    };
  }

  if (isCityRole(actor.role)) {
    if (!actor.cityId) {
      throw new ScopeForbiddenError('Forbidden: City account has no valid jurisdiction assignment.');
    }
    if (reqCity && reqCity !== actor.cityId) {
      throw new ScopeForbiddenError('Forbidden: Cross-jurisdiction access is not permitted.');
    }
    if (reqStation) {
      const station = db
        .prepare('SELECT id, district_id as districtId, city_id as cityId FROM police_stations WHERE id = ?')
        .get(reqStation) as { id: string; districtId: string; cityId?: string | null } | undefined;
      if (!station || station.districtId !== actor.districtId || station.cityId !== actor.cityId) {
        throw new ScopeForbiddenError('Forbidden: Police station does not belong to your assigned jurisdiction.');
      }
    }
    return {
      districtId: actor.districtId,
      cityId: actor.cityId,
      policeStationId: reqStation,
      isStatewide: false
    };
  }

  if (actor.role === 'station_commander') {
    if (!actor.policeStationId) {
      throw new ScopeForbiddenError('Forbidden: Station Commander has no assigned police station.');
    }
    if (reqCity && actor.cityId && reqCity !== actor.cityId) {
      throw new ScopeForbiddenError('Forbidden: Cross-jurisdiction access is not permitted.');
    }
    if (reqStation && reqStation !== actor.policeStationId) {
      throw new ScopeForbiddenError('Forbidden: Cross-station access is not permitted.');
    }
    return {
      districtId: actor.districtId,
      cityId: actor.cityId || null,
      policeStationId: actor.policeStationId,
      isStatewide: false
    };
  }

  // Officer scope
  if (reqCity && actor.cityId && reqCity !== actor.cityId) {
    throw new ScopeForbiddenError('Forbidden: Cross-jurisdiction access is not permitted.');
  }
  if (reqStation && actor.policeStationId && reqStation !== actor.policeStationId) {
    throw new ScopeForbiddenError('Forbidden: Cross-station access is not permitted.');
  }

  return {
    districtId: actor.districtId,
    cityId: actor.cityId || null,
    policeStationId: actor.policeStationId || null,
    isStatewide: false
  };
}

/**
 * Checks if an authenticated user is allowed to read or act on an incident record.
 */
export function canAccessIncident(
  actor: ScopeActorContext,
  incident: {
    id?: string | null;
    districtId?: string | null;
    cityId?: string | null;
    policeStationId?: string | null;
    assigneeId?: string | null;
    assignedTeamId?: string | null;
    reporterId?: string | null;
  }
): boolean {
  if (actor.role === 'state_admin') return true;
  if (!incident.districtId || incident.districtId !== actor.districtId) return false;

  if (actor.role === 'dispatcher') return true;

  if (isCityRole(actor.role)) {
    if (!actor.cityId) return false;
    if (incident.cityId === actor.cityId) return true;
    if (incident.policeStationId) {
      const st = db
        .prepare('SELECT city_id as cityId FROM police_stations WHERE id = ?')
        .get(incident.policeStationId) as { cityId?: string | null } | undefined;
      return st?.cityId === actor.cityId;
    }
    return false;
  }

  if (actor.role === 'station_commander') {
    if (!actor.policeStationId) return false;
    if (incident.policeStationId === actor.policeStationId) return true;
    if (incident.id) {
      try {
        const stationAssignment = db
          .prepare(
            `SELECT 1 as ok FROM dispatch_assignments
             WHERE incident_id = ? AND police_station_id = ? AND status != 'cancelled'
             LIMIT 1`
          )
          .get(incident.id, actor.policeStationId) as { ok: number } | undefined;
        if (stationAssignment?.ok) return true;
      } catch {
        // dispatch_assignments may not exist in an unmigrated fixture
      }
    }
    return false;
  }

  // Officer: primary assignee, dispatch assignment, team assignment, or self-reported incident
  if (incident.assigneeId === actor.id) return true;
  if (actor.teamId && incident.assignedTeamId === actor.teamId) return true;
  if (incident.reporterId === actor.id) return true;
  if (incident.id) {
    try {
      const assignedRow = actor.teamId
        ? (db
            .prepare(
              `SELECT 1 as ok FROM dispatch_assignments
               WHERE incident_id = ?
                 AND status != 'cancelled'
                 AND ((assignee_type = 'officer' AND assignee_id = ?) OR (assignee_type = 'team' AND assignee_id = ?) OR (assignee_type NOT IN ('officer', 'team') AND assignee_id = ?))
               LIMIT 1`
            )
            .get(incident.id, actor.id, actor.teamId, actor.id) as { ok: number } | undefined)
        : (db
            .prepare(
              `SELECT 1 as ok FROM dispatch_assignments
               WHERE incident_id = ? AND assignee_id = ? AND status != 'cancelled'
               LIMIT 1`
            )
            .get(incident.id, actor.id) as { ok: number } | undefined);
      if (assignedRow?.ok) return true;
    } catch {
      // dispatch_assignments may not exist in an unmigrated test fixture
    }
  }
  return false;
}
