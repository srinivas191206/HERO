import crypto from 'crypto';
import db from '../../config/db';
import { AssignmentStatus, AssignmentType, DispatchAssignment, UserRole } from '../../types';
import { AuditService } from '../audit/AuditService';
import { StationDirectoryService } from '../station/StationDirectoryService';
import { CloudSyncService } from '../sync/CloudSyncService';
import { IncidentService } from './IncidentService';

export const ASSIGNMENT_TRANSITIONS: Record<AssignmentStatus, AssignmentStatus[]> = {
  pending: ['assigned', 'acknowledged', 'unavailable', 'cancelled'],
  assigned: [
    'acknowledged',
    'en_route',
    'on_scene',
    'assistance_provided',
    'unable_to_locate',
    'completed',
    'unavailable',
    'cancelled'
  ],
  acknowledged: [
    'en_route',
    'on_scene',
    'assistance_provided',
    'unable_to_locate',
    'completed',
    'unavailable',
    'cancelled'
  ],
  en_route: ['on_scene', 'assistance_provided', 'unable_to_locate', 'completed', 'unavailable', 'cancelled'],
  on_scene: ['assistance_provided', 'unable_to_locate', 'completed', 'cancelled'],
  assistance_provided: ['on_scene', 'completed', 'cancelled'],
  unable_to_locate: ['en_route', 'on_scene', 'completed', 'cancelled'],
  completed: [],
  unavailable: ['assigned', 'cancelled'],
  cancelled: []
};

export const ACTIVE_ASSIGNMENT_STATUSES: AssignmentStatus[] = [
  'pending',
  'assigned',
  'acknowledged',
  'en_route',
  'on_scene',
  'assistance_provided'
];

export type ResourceAvailability = 'available' | 'busy' | 'unavailable' | 'unknown';

const ASSIGNMENT_SELECT_COLUMNS = `
  id,
  incident_id as incidentId,
  district_id as districtId,
  city_id as cityId,
  city_name as cityName,
  police_station_id as policeStationId,
  police_station_name as policeStationName,
  assignee_type as assigneeType,
  assignee_id as assigneeId,
  assignee_name as assigneeName,
  assigned_by as assignedBy,
  assigned_by_role as assignedByRole,
  status,
  priority,
  notes,
  assigned_at as assignedAt,
  acknowledged_at as acknowledgedAt,
  en_route_at as enRouteAt,
  on_scene_at as onSceneAt,
  completed_at as completedAt,
  updated_at as updatedAt,
  metadata
`;

export interface CreateAssignmentInput {
  incidentId: string;
  assigneeType: AssignmentType;
  assigneeId: string;
  assigneeName?: string | null;
  assignedBy: string;
  assignedByName?: string | null;
  assignedByRole?: UserRole | null;
  status?: Extract<AssignmentStatus, 'pending' | 'assigned'>;
  priority?: 'P1' | 'P2' | 'P3' | 'P4';
  notes?: string;
  cityId?: string | null;
  policeStationId?: string | null;
  allowCrossJurisdiction?: boolean;
  idempotencyKey?: string;
  metadata?: unknown;
}

export class AssignmentTransitionError extends Error {
  readonly code: number;
  readonly conflict: boolean;
  readonly currentAssignment?: DispatchAssignment | null;
  constructor(
    message: string,
    code = 400,
    options?: { conflict?: boolean; currentAssignment?: DispatchAssignment | null }
  ) {
    super(message);
    this.name = 'AssignmentTransitionError';
    this.code = code;
    this.conflict = Boolean(options?.conflict);
    this.currentAssignment = options?.currentAssignment;
  }
}

function activePlaceholders(): string {
  return ACTIVE_ASSIGNMENT_STATUSES.map(() => '?').join(', ');
}

function recalculateOfficerAvailability(officerId: string): void {
  const officer = db
    .prepare('SELECT id, status, last_heartbeat as lastHeartbeat FROM users WHERE id = ?')
    .get(officerId) as { id: string; status: string; lastHeartbeat: number | null } | undefined;
  if (!officer) return;

  if (['Offline', 'Lost Connection', 'Emergency'].includes(officer.status)) {
    return;
  }

  const activeRows = db
    .prepare(
      `SELECT status FROM dispatch_assignments
       WHERE assignee_type = 'officer' AND assignee_id = ? AND status IN (${activePlaceholders()})`
    )
    .all(officerId, ...ACTIVE_ASSIGNMENT_STATUSES) as Array<{ status: AssignmentStatus }>;

  if (activeRows.length === 0) {
    db.prepare("UPDATE users SET status = 'Available' WHERE id = ?").run(officerId);
  } else if (activeRows.some(r => ['en_route', 'on_scene', 'assistance_provided'].includes(r.status))) {
    db.prepare("UPDATE users SET status = 'Busy' WHERE id = ?").run(officerId);
  } else {
    db.prepare("UPDATE users SET status = 'Assigned' WHERE id = ?").run(officerId);
  }
}

export class DispatchService {
  static getAssignmentById(assignmentId: string): DispatchAssignment | null {
    const row = db
      .prepare(`SELECT ${ASSIGNMENT_SELECT_COLUMNS} FROM dispatch_assignments WHERE id = ?`)
      .get(assignmentId) as DispatchAssignment | undefined;
    return row || null;
  }

  static getAssignmentsForIncident(incidentId: string): DispatchAssignment[] {
    return db
      .prepare(
        `SELECT ${ASSIGNMENT_SELECT_COLUMNS} FROM dispatch_assignments WHERE incident_id = ? ORDER BY assigned_at DESC`
      )
      .all(incidentId) as DispatchAssignment[];
  }

  static listAssignments(filters?: {
    districtId?: string;
    cityId?: string;
    policeStationId?: string;
    assigneeId?: string;
    assigneeTeamId?: string | null;
    status?: AssignmentStatus;
    limit?: number;
  }): DispatchAssignment[] {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.districtId) {
      conditions.push('district_id = ?');
      params.push(filters.districtId);
    }
    if (filters?.cityId) {
      conditions.push(
        '(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
      );
      params.push(filters.cityId, filters.cityId);
    }
    if (filters?.policeStationId) {
      conditions.push('police_station_id = ?');
      params.push(filters.policeStationId);
    }
    if (filters?.assigneeId && filters?.assigneeTeamId) {
      conditions.push(
        "((assignee_type = 'officer' AND assignee_id = ?) OR (assignee_type = 'team' AND assignee_id = ?) OR (assignee_type NOT IN ('officer', 'team') AND assignee_id = ?))"
      );
      params.push(filters.assigneeId, filters.assigneeTeamId, filters.assigneeId);
    } else if (filters?.assigneeId) {
      conditions.push('assignee_id = ?');
      params.push(filters.assigneeId);
    }
    if (filters?.status) {
      conditions.push('status = ?');
      params.push(filters.status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filters?.limit ?? 150, 1), 500);

    return db
      .prepare(`SELECT ${ASSIGNMENT_SELECT_COLUMNS} FROM dispatch_assignments ${whereClause} ORDER BY updated_at DESC LIMIT ?`)
      .all(...params, limit) as DispatchAssignment[];
  }

  static listAssignmentsEnriched(filters?: {
    districtId?: string;
    cityId?: string;
    policeStationId?: string;
    assigneeId?: string;
    assigneeTeamId?: string | null;
    status?: AssignmentStatus;
    limit?: number;
  }) {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.districtId) {
      conditions.push('da.district_id = ?');
      params.push(filters.districtId);
    }
    if (filters?.cityId) {
      conditions.push(
        '(da.city_id = ? OR da.police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
      );
      params.push(filters.cityId, filters.cityId);
    }
    if (filters?.policeStationId) {
      conditions.push('da.police_station_id = ?');
      params.push(filters.policeStationId);
    }
    if (filters?.assigneeId && filters?.assigneeTeamId) {
      conditions.push(
        "((da.assignee_type = 'officer' AND da.assignee_id = ?) OR (da.assignee_type = 'team' AND da.assignee_id = ?) OR (da.assignee_type NOT IN ('officer', 'team') AND da.assignee_id = ?))"
      );
      params.push(filters.assigneeId, filters.assigneeTeamId, filters.assigneeId);
    } else if (filters?.assigneeId) {
      conditions.push('da.assignee_id = ?');
      params.push(filters.assigneeId);
    }
    if (filters?.status) {
      conditions.push('da.status = ?');
      params.push(filters.status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filters?.limit ?? 150, 1), 500);

    return db
      .prepare(
        `SELECT
           da.id,
           da.incident_id as incidentId,
           da.district_id as districtId,
           da.city_id as cityId,
           da.city_name as cityName,
           da.police_station_id as policeStationId,
           da.police_station_name as policeStationName,
           da.assignee_type as assigneeType,
           da.assignee_id as assigneeId,
           da.assignee_name as assigneeName,
           da.assigned_by as assignedBy,
           u.name as assignedByName,
           da.assigned_by_role as assignedByRole,
           da.status,
           da.priority,
           da.notes,
           da.assigned_at as assignedAt,
           da.acknowledged_at as acknowledgedAt,
           da.en_route_at as enRouteAt,
           da.on_scene_at as onSceneAt,
           da.completed_at as completedAt,
           da.updated_at as updatedAt,
           da.metadata,
           i.reference_number as incidentReferenceNumber,
           i.title as incidentTitle,
           i.description as incidentDescription,
           i.status as incidentStatus,
           i.urgency as incidentUrgency,
           i.lifecycle_state as incidentLifecycleState,
           i.confidence as incidentConfidence,
           i.location_lat as incidentLat,
           i.location_lng as incidentLng,
           i.location_accuracy as incidentLocationAccuracy,
           i.location_timestamp as incidentLocationTimestamp,
           i.timeline as incidentTimeline
         FROM dispatch_assignments da
         LEFT JOIN incidents i ON da.incident_id = i.id
         LEFT JOIN users u ON da.assigned_by = u.id
         ${whereClause}
         ORDER BY da.updated_at DESC
         LIMIT ?`
      )
      .all(...params, limit);
  }

  static getAssignmentEnrichedById(assignmentId: string) {
    return db
      .prepare(
        `SELECT
           da.id,
           da.incident_id as incidentId,
           da.district_id as districtId,
           da.city_id as cityId,
           da.city_name as cityName,
           da.police_station_id as policeStationId,
           da.police_station_name as policeStationName,
           da.assignee_type as assigneeType,
           da.assignee_id as assigneeId,
           da.assignee_name as assigneeName,
           da.assigned_by as assignedBy,
           u.name as assignedByName,
           da.assigned_by_role as assignedByRole,
           da.status,
           da.priority,
           da.notes,
           da.assigned_at as assignedAt,
           da.acknowledged_at as acknowledgedAt,
           da.en_route_at as enRouteAt,
           da.on_scene_at as onSceneAt,
           da.completed_at as completedAt,
           da.updated_at as updatedAt,
           da.metadata,
           i.reference_number as incidentReferenceNumber,
           i.title as incidentTitle,
           i.description as incidentDescription,
           i.status as incidentStatus,
           i.urgency as incidentUrgency,
           i.lifecycle_state as incidentLifecycleState,
           i.confidence as incidentConfidence,
           i.location_lat as incidentLat,
           i.location_lng as incidentLng,
           i.location_accuracy as incidentLocationAccuracy,
           i.location_timestamp as incidentLocationTimestamp,
           i.timeline as incidentTimeline
         FROM dispatch_assignments da
         LEFT JOIN incidents i ON da.incident_id = i.id
         LEFT JOIN users u ON da.assigned_by = u.id
         WHERE da.id = ?`
      )
      .get(assignmentId) || null;
  }

  private static resolveAssigneeDetails(
    assigneeType: AssignmentType,
    assigneeId: string
  ): {
    name: string;
    districtId: string | null;
    cityId: string | null;
    cityName: string | null;
    policeStationId: string | null;
    policeStationName: string | null;
    availability: ResourceAvailability;
    statusDetail: string;
  } | null {
    if (assigneeType === 'officer') {
      const user = db
        .prepare(
          `SELECT id, role, name, status, last_heartbeat as lastHeartbeat,
                  district_id as districtId, city_id as cityId, police_station_id as policeStationId
           FROM users WHERE id = ?`
        )
        .get(assigneeId) as
        | {
            id: string;
            role: string;
            name: string;
            status: string;
            lastHeartbeat: number | null;
            districtId: string;
            cityId?: string | null;
            policeStationId?: string | null;
          }
        | undefined;
      if (!user || user.role !== 'officer') return null;

      const station = user.policeStationId ? StationDirectoryService.getStationById(user.policeStationId) : null;
      const resolvedCityId = user.cityId || station?.cityId || null;
      const resolvedCityName = resolvedCityId
        ? StationDirectoryService.getCityById(resolvedCityId)?.name || station?.cityName || null
        : null;

      const activeRow = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM dispatch_assignments
           WHERE assignee_type = 'officer' AND assignee_id = ? AND status IN (${activePlaceholders()})`
        )
        .get(user.id, ...ACTIVE_ASSIGNMENT_STATUSES) as { cnt: number };

      let availability: ResourceAvailability = 'unknown';
      if (['Offline', 'Lost Connection', 'Emergency'].includes(user.status)) {
        availability = user.lastHeartbeat ? 'unavailable' : 'unknown';
      } else if ((activeRow?.cnt || 0) > 0 || ['Busy', 'Assigned'].includes(user.status)) {
        availability = 'busy';
      } else if (['Available', 'Patrolling'].includes(user.status)) {
        availability = 'available';
      }

      return {
        name: user.name,
        districtId: user.districtId,
        cityId: resolvedCityId,
        cityName: resolvedCityName,
        policeStationId: user.policeStationId || null,
        policeStationName: station?.name || null,
        availability,
        statusDetail: user.status
      };
    }

    if (assigneeType === 'unit') {
      const unitFac = db
        .prepare(
          `SELECT f.id, f.name, f.category, f.status, f.available_count as availableCount,
                  f.district_id as districtId, f.city_id as cityId, f.police_station_id as policeStationId,
                  ps.name as policeStationName
           FROM facilities f
           LEFT JOIN police_stations ps ON f.police_station_id = ps.id
           WHERE f.id = ?`
        )
        .get(assigneeId) as
        | {
            id: string;
            name: string;
            category: string;
            status: string;
            availableCount: number;
            districtId: string;
            cityId?: string | null;
            policeStationId?: string | null;
            policeStationName?: string | null;
          }
        | undefined;
      if (!unitFac) return null;
      if (!['police', 'crpf', 'rescue'].includes(unitFac.category)) {
        throw new AssignmentTransitionError(
          `Facility '${unitFac.name}' (${unitFac.category}) is a supporting resource and cannot be dispatched as a police unit.`,
          400
        );
      }

      const cityName = unitFac.cityId ? StationDirectoryService.getCityById(unitFac.cityId)?.name || null : null;
      const availability: ResourceAvailability =
        unitFac.status === 'offline' || unitFac.status === 'busy' || unitFac.availableCount <= 0
          ? 'unavailable'
          : 'available';

      return {
        name: unitFac.name,
        districtId: unitFac.districtId,
        cityId: unitFac.cityId || null,
        cityName,
        policeStationId: unitFac.policeStationId || null,
        policeStationName: unitFac.policeStationName || null,
        availability,
        statusDetail: `${unitFac.category} facility status=${unitFac.status}`
      };
    }

    if (assigneeType === 'team') {
      const team = db
        .prepare('SELECT id, name, district_id as districtId, city_id as cityId FROM teams WHERE id = ?')
        .get(assigneeId) as { id: string; name: string; districtId: string; cityId?: string | null } | undefined;
      if (!team) return null;
      const cityName = team.cityId ? StationDirectoryService.getCityById(team.cityId)?.name || null : null;
      const activeTeamAsn = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM dispatch_assignments
           WHERE assignee_type = 'team' AND assignee_id = ? AND status IN (${activePlaceholders()})`
        )
        .get(team.id, ...ACTIVE_ASSIGNMENT_STATUSES) as { cnt: number };

      return {
        name: team.name,
        districtId: team.districtId,
        cityId: team.cityId || null,
        cityName,
        policeStationId: null,
        policeStationName: null,
        availability: (activeTeamAsn?.cnt || 0) > 0 ? 'busy' : 'available',
        statusDetail: (activeTeamAsn?.cnt || 0) > 0 ? 'Busy on active assignment' : 'Available'
      };
    }

    const station = StationDirectoryService.getStationById(assigneeId);
    if (!station) return null;
    return {
      name: station.name,
      districtId: station.districtId,
      cityId: station.cityId || null,
      cityName: station.cityName || null,
      policeStationId: station.id,
      policeStationName: station.name,
      availability: station.status === 'active' ? 'available' : 'unavailable',
      statusDetail: `station status=${station.status}`
    };
  }

  static createAssignment(input: CreateAssignmentInput): DispatchAssignment {
    let createdId = '';
    let dedupedExisting: DispatchAssignment | null = null;

    const tx = db.transaction(() => {
      const incident = IncidentService.getIncidentById(input.incidentId);
      if (!incident) {
        throw new AssignmentTransitionError(`Incident ${input.incidentId} not found`, 404);
      }
      if (incident.mergedIntoIncidentId) {
        throw new AssignmentTransitionError(
          `Cannot assign responders to merged-out incident ${incident.referenceNumber || incident.id}`,
          409
        );
      }
      if (
        ['closed', 'accidental_cancelled', 'unable_to_verify'].includes(incident.lifecycleState || '') ||
        incident.status === 'Closed'
      ) {
        throw new AssignmentTransitionError(
          `Cannot dispatch to closed/cancelled incident (${incident.lifecycleState || incident.status})`,
          409
        );
      }

      if (input.idempotencyKey) {
        const recentMatch = db
          .prepare(
            `SELECT id FROM dispatch_assignments
             WHERE incident_id = ? AND assignee_type = ? AND assignee_id = ?
               AND metadata LIKE ?
             LIMIT 1`
          )
          .get(
            incident.id,
            input.assigneeType,
            input.assigneeId,
            `%"idempotencyKey":"${input.idempotencyKey.replace(/"/g, '')}"%`
          ) as { id: string } | undefined;
        if (recentMatch) {
          dedupedExisting = this.getAssignmentById(recentMatch.id);
          return;
        }
      }

      const duplicateActive = db
        .prepare(
          `SELECT id FROM dispatch_assignments
           WHERE incident_id = ? AND assignee_type = ? AND assignee_id = ?
             AND status IN (${activePlaceholders()})
           LIMIT 1`
        )
        .get(incident.id, input.assigneeType, input.assigneeId, ...ACTIVE_ASSIGNMENT_STATUSES) as
        | { id: string }
        | undefined;
      if (duplicateActive) {
        throw new AssignmentTransitionError(
          `Duplicate prevented: ${input.assigneeType} ${input.assigneeId} already has active assignment ${duplicateActive.id} on this incident.`,
          409
        );
      }

      const assigneeInfo = this.resolveAssigneeDetails(input.assigneeType, input.assigneeId);
      if (!assigneeInfo) {
        throw new AssignmentTransitionError(`Assignee ${input.assigneeType}:${input.assigneeId} not found`, 404);
      }

      if (assigneeInfo.districtId && assigneeInfo.districtId !== incident.districtId) {
        throw new AssignmentTransitionError('Cannot assign a resource from a different district', 403);
      }
      const isCrossJurisdiction = Boolean(assigneeInfo.cityId && incident.cityId && assigneeInfo.cityId !== incident.cityId);
      const canCoordinateCrossCity =
        Boolean(input.allowCrossJurisdiction) &&
        (input.assignedByRole === 'dispatcher' || input.assignedByRole === 'state_admin');
      if (isCrossJurisdiction && !canCoordinateCrossCity) {
        throw new AssignmentTransitionError('Cannot assign a resource from a different city/jurisdiction', 403);
      }

      if (assigneeInfo.availability === 'unavailable' || assigneeInfo.availability === 'unknown') {
        throw new AssignmentTransitionError(
          `Resource ${assigneeInfo.name} is not available for dispatch (${assigneeInfo.statusDetail}).`,
          409
        );
      }
      if (input.assigneeType === 'officer' && assigneeInfo.availability === 'busy') {
        throw new AssignmentTransitionError(
          `Officer ${assigneeInfo.name} already has an active assignment (${assigneeInfo.statusDetail}). Complete or reassign existing task first.`,
          409
        );
      }

      const now = Date.now();
      const id = `asn_${crypto.randomUUID()}`;
      createdId = id;
      const initialStatus: AssignmentStatus = input.status === 'pending' ? 'pending' : 'assigned';
      const districtId = incident.districtId || assigneeInfo.districtId || 'd_eluru';
      const stationId = input.policeStationId ?? assigneeInfo.policeStationId ?? incident.policeStationId ?? null;
      const stationObj = stationId ? StationDirectoryService.getStationById(stationId) : null;
      const stationName = stationObj?.name || assigneeInfo.policeStationName || incident.policeStationName || null;
      const cityId = input.cityId ?? stationObj?.cityId ?? assigneeInfo.cityId ?? incident.cityId ?? null;
      const cityName =
        (cityId ? StationDirectoryService.getCityById(cityId)?.name : null) ||
        stationObj?.cityName ||
        assigneeInfo.cityName ||
        incident.cityName ||
        null;
      const assigneeName = input.assigneeName?.trim() || assigneeInfo.name;
      const priority = input.priority || incident.priority || 'P1';

      const baseMeta =
        input.metadata && typeof input.metadata === 'object'
          ? { ...(input.metadata as Record<string, unknown>) }
          : {};
      if (input.idempotencyKey) {
        baseMeta.idempotencyKey = input.idempotencyKey;
      }
      if (isCrossJurisdiction) {
        baseMeta.crossJurisdictionSupport = true;
        baseMeta.originatingCityId = assigneeInfo.cityId;
        baseMeta.targetIncidentCityId = incident.cityId;
      }
      const metadataStr =
        typeof input.metadata === 'string'
          ? input.metadata
          : Object.keys(baseMeta).length > 0
            ? JSON.stringify(baseMeta)
            : null;

      db.prepare(`
        INSERT INTO dispatch_assignments (
          id, incident_id, district_id, city_id, city_name, police_station_id, police_station_name,
          assignee_type, assignee_id, assignee_name, assigned_by, assigned_by_role,
          status, priority, notes, assigned_at, updated_at, metadata
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        incident.id,
        districtId,
        cityId,
        cityName,
        stationId,
        stationName,
        input.assigneeType,
        input.assigneeId,
        assigneeName,
        input.assignedBy,
        input.assignedByRole || null,
        initialStatus,
        priority,
        input.notes?.trim() || null,
        now,
        now,
        metadataStr
      );

      if (input.assigneeType === 'officer') {
        recalculateOfficerAvailability(input.assigneeId);
      }

      const nextIncidentLifecycle =
        incident.lifecycleState &&
        ['on_scene', 'resolved', 'closed', 'accidental_cancelled'].includes(incident.lifecycleState)
          ? incident.lifecycleState
          : 'dispatched';

      db.prepare(`
        UPDATE incidents
        SET assignee_id = COALESCE(assignee_id, ?),
            status = CASE WHEN status = 'Open' THEN 'Dispatched' ELSE status END,
            lifecycle_state = ?,
            verification_status = CASE WHEN verification_status IN ('pending_call', 'calling', 'escalated_state', 'assigned_district') THEN 'dispatched_rescue' ELSE verification_status END,
            city_id = COALESCE(city_id, ?),
            city_name = COALESCE(city_name, ?),
            police_station_id = COALESCE(police_station_id, ?),
            police_station_name = COALESCE(police_station_name, ?),
            assigned_team_id = CASE WHEN ? = 'team' THEN ? ELSE assigned_team_id END,
            updated_at = ?
        WHERE id = ?
      `).run(
        input.assigneeType === 'officer' ? input.assigneeId : null,
        nextIncidentLifecycle,
        isCrossJurisdiction ? incident.cityId || null : cityId,
        isCrossJurisdiction ? incident.cityName || null : cityName,
        isCrossJurisdiction ? incident.policeStationId || null : stationId,
        isCrossJurisdiction ? incident.policeStationName || null : stationName,
        input.assigneeType,
        input.assigneeId,
        now,
        incident.id
      );

      IncidentService.appendTimelineRecord({
        incidentId: incident.id,
        assignmentId: id,
        districtId,
        cityId: isCrossJurisdiction ? incident.cityId || null : cityId,
        policeStationId: isCrossJurisdiction ? incident.policeStationId || null : stationId,
        actorId: input.assignedBy,
        actorName: input.assignedByName || null,
        actorRole: input.assignedByRole || null,
        eventType: isCrossJurisdiction ? 'coordination.cross_city_dispatch' : 'assignment.created',
        summary: isCrossJurisdiction
          ? `Cross-jurisdiction mutual aid: ${input.assigneeType} "${assigneeName}" (${assigneeInfo.cityName || assigneeInfo.cityId}) coordinated to support (${id}) with status ${initialStatus}${input.notes ? ` — ${input.notes.trim()}` : ''}`
          : `Assigned ${input.assigneeType} "${assigneeName}" (${id}) with status ${initialStatus}${input.notes ? ` — ${input.notes.trim()}` : ''}`,
        details: {
          assignmentId: id,
          assigneeType: input.assigneeType,
          assigneeId: input.assigneeId,
          assigneeName,
          crossJurisdictionSupport: isCrossJurisdiction,
          originatingCityId: isCrossJurisdiction ? assigneeInfo.cityId : null,
          targetIncidentCityId: incident.cityId || null,
          status: initialStatus,
          priority
        },
        occurredAt: now
      });

      AuditService.log(
        input.assignedBy,
        `Created dispatch assignment ${id} (${input.assigneeType}:${input.assigneeId}) for incident ${incident.id}`,
        null,
        districtId
      );
    });

    tx();

    if (dedupedExisting) {
      return dedupedExisting;
    }

    const created = this.getAssignmentById(createdId)!;
    CloudSyncService.enqueue('assignment', created.id, created.districtId, created);
    const updatedIncident = IncidentService.getIncidentById(created.incidentId);
    if (updatedIncident) {
      CloudSyncService.enqueue('incident', updatedIncident.id, created.districtId, updatedIncident);
    }
    return created;
  }

  static updateAssignmentStatus(
    assignmentId: string,
    targetStatus: AssignmentStatus,
    actorId: string,
    options?: {
      actorName?: string | null;
      actorRole?: string | null;
      notes?: string;
      expectedUpdatedAt?: number;
      idempotencyKey?: string;
    }
  ): DispatchAssignment {
    let idempotentReturn: DispatchAssignment | null = null;

    const tx = db.transaction(() => {
      const existing = this.getAssignmentById(assignmentId);
      if (!existing) {
        throw new AssignmentTransitionError(`Dispatch assignment ${assignmentId} not found`, 404);
      }

      let metaObj: Record<string, unknown> = {};
      if (existing.metadata) {
        try {
          const parsed = JSON.parse(existing.metadata);
          if (parsed && typeof parsed === 'object') {
            metaObj = parsed as Record<string, unknown>;
          }
        } catch {
          metaObj = {};
        }
      }
      const processedKeys = Array.isArray(metaObj.processedStatusKeys)
        ? (metaObj.processedStatusKeys as string[])
        : [];

      if (
        options?.idempotencyKey &&
        processedKeys.includes(options.idempotencyKey) &&
        existing.status === targetStatus
      ) {
        idempotentReturn = existing;
        return;
      }

      if (
        typeof options?.expectedUpdatedAt === 'number' &&
        Number.isFinite(options.expectedUpdatedAt) &&
        existing.updatedAt > options.expectedUpdatedAt
      ) {
        throw new AssignmentTransitionError(
          `Conflict: Assignment was already updated on command side (current status: '${existing.status}'). Refresh mission state before acting.`,
          409,
          { conflict: true, currentAssignment: existing }
        );
      }

      if (existing.status !== targetStatus) {
        const allowed = ASSIGNMENT_TRANSITIONS[existing.status] || [];
        if (!allowed.includes(targetStatus)) {
          throw new AssignmentTransitionError(
            `Invalid assignment status transition from '${existing.status}' to '${targetStatus}'`,
            existing.status === 'cancelled' ? 409 : 400,
            existing.status === 'cancelled' ? { conflict: true, currentAssignment: existing } : undefined
          );
        }
      }

      const now = Date.now();
      const ackAt = targetStatus === 'acknowledged' ? existing.acknowledgedAt || now : existing.acknowledgedAt || null;
      const enRouteAt = targetStatus === 'en_route' ? existing.enRouteAt || now : existing.enRouteAt || null;
      const onSceneAt = targetStatus === 'on_scene' ? existing.onSceneAt || now : existing.onSceneAt || null;
      const completedAt =
        targetStatus === 'completed' || targetStatus === 'cancelled' || targetStatus === 'unavailable'
          ? existing.completedAt || now
          : existing.completedAt || null;
      const mergedNotes = options?.notes?.trim() ? options.notes.trim() : existing.notes || null;

      if (options?.idempotencyKey) {
        metaObj.processedStatusKeys = [...processedKeys.slice(-14), options.idempotencyKey];
      }
      const nextMetaStr = Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : existing.metadata || null;

      db.prepare(`
        UPDATE dispatch_assignments
        SET status = ?,
            notes = ?,
            acknowledged_at = ?,
            en_route_at = ?,
            on_scene_at = ?,
            completed_at = ?,
            updated_at = ?,
            metadata = ?
        WHERE id = ?
      `).run(targetStatus, mergedNotes, ackAt, enRouteAt, onSceneAt, completedAt, now, nextMetaStr, assignmentId);

      if (existing.assigneeType === 'officer') {
        recalculateOfficerAvailability(existing.assigneeId);
      }

      // Advance parent incident lifecycle to 'on_scene' when a unit reaches on_scene,
      // but NEVER auto-resolve or close the parent incident on completion/cancellation.
      const parentIncident = IncidentService.getIncidentById(existing.incidentId);
      if (
        parentIncident &&
        targetStatus === 'on_scene' &&
        !['resolved', 'closed', 'accidental_cancelled'].includes(parentIncident.lifecycleState || '')
      ) {
        db.prepare("UPDATE incidents SET lifecycle_state = 'on_scene', updated_at = ? WHERE id = ?").run(
          now,
          parentIncident.id
        );
      }

      IncidentService.appendTimelineRecord({
        incidentId: existing.incidentId,
        assignmentId,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        actorId,
        actorName: options?.actorName || null,
        actorRole: options?.actorRole || null,
        eventType: 'assignment.status_changed',
        summary: `Assignment ${assignmentId} (${existing.assigneeName || existing.assigneeId}) moved ${existing.status} -> ${targetStatus}${options?.notes ? ` (${options.notes.trim()})` : ''}`,
        details: {
          assignmentId,
          previousStatus: existing.status,
          newStatus: targetStatus,
          notes: options?.notes?.trim() || null
        },
        occurredAt: now
      });

      AuditService.log(
        actorId,
        `Dispatch assignment ${assignmentId} status ${existing.status} -> ${targetStatus}`,
        null,
        existing.districtId
      );
    });

    tx();
    if (idempotentReturn) {
      return idempotentReturn;
    }
    const updated = this.getAssignmentById(assignmentId)!;
    CloudSyncService.enqueue('assignment', assignmentId, updated.districtId, updated);
    return updated;
  }

  static addAssignmentNote(
    assignmentId: string,
    actorId: string,
    note: string,
    options?: {
      actorName?: string | null;
      actorRole?: string | null;
      idempotencyKey?: string;
    }
  ): DispatchAssignment {
    const cleanNote = note.trim();
    if (!cleanNote) {
      throw new AssignmentTransitionError('Operational field note cannot be empty.', 400);
    }

    let idempotentReturn: DispatchAssignment | null = null;
    const tx = db.transaction(() => {
      const existing = this.getAssignmentById(assignmentId);
      if (!existing) {
        throw new AssignmentTransitionError(`Dispatch assignment ${assignmentId} not found`, 404);
      }
      if (existing.status === 'cancelled') {
        throw new AssignmentTransitionError(
          'Conflict: Assignment has been cancelled by command; notes cannot be added.',
          409,
          { conflict: true, currentAssignment: existing }
        );
      }

      let metaObj: Record<string, unknown> = {};
      if (existing.metadata) {
        try {
          const parsed = JSON.parse(existing.metadata);
          if (parsed && typeof parsed === 'object') metaObj = parsed as Record<string, unknown>;
        } catch {
          metaObj = {};
        }
      }
      const processedNoteKeys = Array.isArray(metaObj.processedNoteKeys)
        ? (metaObj.processedNoteKeys as string[])
        : [];
      if (options?.idempotencyKey && processedNoteKeys.includes(options.idempotencyKey)) {
        idempotentReturn = existing;
        return;
      }

      const now = Date.now();
      if (options?.idempotencyKey) {
        metaObj.processedNoteKeys = [...processedNoteKeys.slice(-14), options.idempotencyKey];
      }
      const nextMetaStr = Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : existing.metadata || null;

      db.prepare('UPDATE dispatch_assignments SET notes = ?, updated_at = ?, metadata = ? WHERE id = ?').run(
        cleanNote,
        now,
        nextMetaStr,
        assignmentId
      );

      IncidentService.appendTimelineRecord({
        incidentId: existing.incidentId,
        assignmentId,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        actorId,
        actorName: options?.actorName || null,
        actorRole: options?.actorRole || null,
        eventType: 'assignment.field_note',
        summary: `Field note on ${existing.assigneeName || existing.assigneeId} (${existing.status}): ${cleanNote}`,
        details: {
          assignmentId,
          status: existing.status,
          note: cleanNote
        },
        occurredAt: now
      });

      AuditService.log(
        actorId,
        `Added field note on assignment ${assignmentId}: ${cleanNote.slice(0, 120)}`,
        null,
        existing.districtId
      );
    });

    tx();
    if (idempotentReturn) {
      return idempotentReturn;
    }
    const updated = this.getAssignmentById(assignmentId)!;
    CloudSyncService.enqueue('assignment', assignmentId, updated.districtId, updated);
    return updated;
  }

  /**
   * Controlled reassignment: cancels previous active assignment while preserving its audit trail
   * and atomically creates a replacement assignment for an eligible responder.
   */
  static reassignAssignment(
    oldAssignmentId: string,
    newAssigneeType: AssignmentType,
    newAssigneeId: string,
    actorId: string,
    options?: {
      actorName?: string | null;
      actorRole?: UserRole | null;
      reason?: string;
      notes?: string;
    }
  ): { cancelledAssignment: DispatchAssignment; newAssignment: DispatchAssignment } {
    let createdNewId = '';

    const tx = db.transaction(() => {
      const existing = this.getAssignmentById(oldAssignmentId);
      if (!existing) {
        throw new AssignmentTransitionError(`Assignment ${oldAssignmentId} not found`, 404);
      }
      if (!ACTIVE_ASSIGNMENT_STATUSES.includes(existing.status) && existing.status !== 'unable_to_locate') {
        throw new AssignmentTransitionError(
          `Cannot reassign assignment in terminal/inactive status '${existing.status}'`,
          409
        );
      }
      if (existing.assigneeType === newAssigneeType && existing.assigneeId === newAssigneeId) {
        throw new AssignmentTransitionError('New assignee must differ from current assignee.', 400);
      }

      const now = Date.now();
      const cancelReason = options?.reason?.trim() || 'Reassigned by dispatch command';
      db.prepare(`
        UPDATE dispatch_assignments
        SET status = 'cancelled',
            notes = ?,
            completed_at = COALESCE(completed_at, ?),
            updated_at = ?
        WHERE id = ?
      `).run(`Reassigned: ${cancelReason}`, now, now, oldAssignmentId);

      if (existing.assigneeType === 'officer') {
        recalculateOfficerAvailability(existing.assigneeId);
      }

      const created = this.createAssignment({
        incidentId: existing.incidentId,
        assigneeType: newAssigneeType,
        assigneeId: newAssigneeId,
        assignedBy: actorId,
        assignedByName: options?.actorName || null,
        assignedByRole: options?.actorRole || null,
        priority: existing.priority,
        notes: options?.notes?.trim() || existing.notes || undefined,
        metadata: {
          replacesAssignmentId: oldAssignmentId,
          previousAssigneeType: existing.assigneeType,
          previousAssigneeId: existing.assigneeId,
          reassignmentReason: cancelReason
        }
      });
      createdNewId = created.id;

      IncidentService.appendTimelineRecord({
        incidentId: existing.incidentId,
        assignmentId: created.id,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        actorId,
        actorName: options?.actorName || null,
        actorRole: options?.actorRole || null,
        eventType: 'assignment.reassigned',
        summary: `Reassigned ${existing.assigneeName || existing.assigneeId} (${oldAssignmentId}) -> ${created.assigneeName || created.assigneeId} (${created.id}): ${cancelReason}`,
        details: {
          cancelledAssignmentId: oldAssignmentId,
          newAssignmentId: created.id,
          reason: cancelReason
        },
        occurredAt: now
      });

      AuditService.log(
        actorId,
        `Reassigned ${oldAssignmentId} -> ${created.id} (${newAssigneeType}:${newAssigneeId})`,
        null,
        existing.districtId
      );
    });

    tx();
    const cancelledAssignment = this.getAssignmentById(oldAssignmentId)!;
    const newAssignment = this.getAssignmentById(createdNewId)!;
    CloudSyncService.enqueue('assignment', cancelledAssignment.id, cancelledAssignment.districtId, cancelledAssignment);
    return { cancelledAssignment, newAssignment };
  }

  /**
   * Builds the real jurisdiction-scoped Resource Directory & server-derived availability counts
   * without fabricating vehicle rosters, capabilities, or fake availability.
   */
  static getCityResourceDirectory(scope: {
    districtId: string;
    cityId?: string | null;
    policeStationId?: string | null;
  }) {
    const offConds = ["u.role = 'officer'", 'u.district_id = ?'];
    const offParams: any[] = [scope.districtId];
    if (scope.policeStationId) {
      offConds.push('u.police_station_id = ?');
      offParams.push(scope.policeStationId);
    } else if (scope.cityId) {
      offConds.push('(u.city_id = ? OR ps.city_id = ?)');
      offParams.push(scope.cityId, scope.cityId);
    }

    const rawOfficers = db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status, u.battery,
                u.team_id as teamId, t.name as teamName,
                u.district_id as districtId, COALESCE(u.city_id, ps.city_id) as cityId,
                c.name as cityName, u.police_station_id as policeStationId, ps.name as policeStationName,
                u.last_heartbeat as lastHeartbeat
         FROM users u
         LEFT JOIN teams t ON u.team_id = t.id
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
         WHERE ${offConds.join(' AND ')}
         ORDER BY u.name ASC`
      )
      .all(...offParams) as Array<{
      id: string;
      badgeNumber: string;
      name: string;
      role: string;
      status: string;
      battery: number;
      teamId: string | null;
      teamName: string | null;
      districtId: string;
      cityId: string | null;
      cityName: string | null;
      policeStationId: string | null;
      policeStationName: string | null;
      lastHeartbeat: number | null;
    }>;

    const activeOfficerAssignments = db
      .prepare(
        `SELECT da.id, da.assignee_id as assigneeId, da.incident_id as incidentId,
                da.status, i.reference_number as incidentReferenceNumber, i.title as incidentTitle
         FROM dispatch_assignments da
         LEFT JOIN incidents i ON da.incident_id = i.id
         WHERE da.district_id = ? AND da.assignee_type = 'officer' AND da.status IN (${activePlaceholders()})
         ORDER BY da.assigned_at DESC`
      )
      .all(scope.districtId, ...ACTIVE_ASSIGNMENT_STATUSES) as Array<{
      id: string;
      assigneeId: string;
      incidentId: string;
      status: string;
      incidentReferenceNumber: string | null;
      incidentTitle: string | null;
    }>;

    const byOfficer = new Map<string, typeof activeOfficerAssignments>();
    for (const a of activeOfficerAssignments) {
      const list = byOfficer.get(a.assigneeId) || [];
      list.push(a);
      byOfficer.set(a.assigneeId, list);
    }

    const officers = rawOfficers.map(off => {
      const activeList = byOfficer.get(off.id) || [];
      let availability: ResourceAvailability = 'unknown';
      if (['Offline', 'Lost Connection', 'Emergency'].includes(off.status)) {
        availability = off.lastHeartbeat ? 'unavailable' : 'unknown';
      } else if (activeList.length > 0 || ['Busy', 'Assigned'].includes(off.status)) {
        availability = 'busy';
      } else if (['Available', 'Patrolling'].includes(off.status)) {
        availability = 'available';
      }

      return {
        ...off,
        availability,
        activeAssignmentCount: activeList.length,
        currentAssignment: activeList[0] || null
      };
    });

    // Teams
    const teamConds = ['t.district_id = ?'];
    const teamParams: any[] = [scope.districtId];
    if (scope.cityId) {
      teamConds.push('(t.city_id = ? OR t.city_id IS NULL)');
      teamParams.push(scope.cityId);
    }
    const rawTeams = db
      .prepare(
        `SELECT t.id, t.name, t.description, t.color, t.district_id as districtId, t.city_id as cityId
         FROM teams t WHERE ${teamConds.join(' AND ')} ORDER BY t.name ASC`
      )
      .all(...teamParams) as Array<{
      id: string;
      name: string;
      description: string;
      color: string;
      districtId: string;
      cityId: string | null;
    }>;

    const activeTeamAssignments = db
      .prepare(
        `SELECT da.id, da.assignee_id as assigneeId, da.incident_id as incidentId,
                da.status, i.reference_number as incidentReferenceNumber
         FROM dispatch_assignments da
         LEFT JOIN incidents i ON da.incident_id = i.id
         WHERE da.district_id = ? AND da.assignee_type = 'team' AND da.status IN (${activePlaceholders()})`
      )
      .all(scope.districtId, ...ACTIVE_ASSIGNMENT_STATUSES) as Array<{
      id: string;
      assigneeId: string;
      incidentId: string;
      status: string;
      incidentReferenceNumber: string | null;
    }>;

    const teams = rawTeams.map(tm => {
      const members = officers.filter(o => o.teamId === tm.id);
      const teamAsns = activeTeamAssignments.filter(a => a.assigneeId === tm.id);
      const availableMembers = members.filter(m => m.availability === 'available').length;
      const availability: ResourceAvailability =
        teamAsns.length > 0
          ? 'busy'
          : availableMembers > 0
            ? 'available'
            : members.length === 0
              ? 'unknown'
              : 'unavailable';
      return {
        ...tm,
        memberCount: members.length,
        availableMemberCount: availableMembers,
        members: members.map(m => ({ id: m.id, name: m.name, badgeNumber: m.badgeNumber, availability: m.availability })),
        availability,
        activeAssignmentCount: teamAsns.length,
        currentAssignment: teamAsns[0] || null
      };
    });

    // Police Stations
    const stConds = ['ps.district_id = ?'];
    const stParams: any[] = [scope.districtId];
    if (scope.policeStationId) {
      stConds.push('ps.id = ?');
      stParams.push(scope.policeStationId);
    } else if (scope.cityId) {
      stConds.push('ps.city_id = ?');
      stParams.push(scope.cityId);
    }

    const rawStations = db
      .prepare(
        `SELECT ps.id, ps.code, ps.name, ps.district_id as districtId, ps.city_id as cityId,
                c.name as cityName, c.jurisdiction_type as jurisdictionType,
                ps.source, ps.status, ps.phone_no as phoneNo, ps.lat, ps.lng
         FROM police_stations ps
         LEFT JOIN cities c ON ps.city_id = c.id
         WHERE ${stConds.join(' AND ')}
         ORDER BY ps.name ASC`
      )
      .all(...stParams) as Array<any>;

    const stations = rawStations.map(st => {
      const stOfficers = officers.filter(o => o.policeStationId === st.id);
      return {
        ...st,
        isCampusDemoWorkspace: st.id === 'ps_kkd_aditya_hackathon' || st.source === 'district_created',
        officerCount: stOfficers.length,
        availableOfficerCount: stOfficers.filter(o => o.availability === 'available').length
      };
    });

    // Facilities (separate non-medical response units vs supporting medical facilities)
    const facConds = ['f.district_id = ?'];
    const facParams: any[] = [scope.districtId];
    if (scope.policeStationId) {
      facConds.push('f.police_station_id = ?');
      facParams.push(scope.policeStationId);
    } else if (scope.cityId) {
      facConds.push('(f.city_id = ? OR ps.city_id = ?)');
      facParams.push(scope.cityId, scope.cityId);
    }
    const allFacilities = db
      .prepare(
        `SELECT f.id, f.district_id as districtId, f.city_id as cityId, f.police_station_id as policeStationId,
                ps.name as policeStationName, f.category, f.sub_type as subType, f.name, f.status,
                f.total_capacity as totalCapacity, f.available_count as availableCount,
                f.personnel_count as personnelCount, f.contact_no as contactNo, f.address, f.lat, f.lng
         FROM facilities f
         LEFT JOIN police_stations ps ON f.police_station_id = ps.id
         WHERE ${facConds.join(' AND ')}
         ORDER BY f.category ASC, f.name ASC`
      )
      .all(...facParams) as Array<any>;

    const units = allFacilities
      .filter(f => ['police', 'crpf', 'rescue'].includes(f.category))
      .map(f => ({
        ...f,
        isDispatchable: true,
        availability:
          f.status === 'offline' || f.status === 'busy' || f.availableCount <= 0
            ? ('unavailable' as ResourceAvailability)
            : ('available' as ResourceAvailability)
      }));

    const facilities = allFacilities.map(f => ({
      ...f,
      isDispatchable: ['police', 'crpf', 'rescue'].includes(f.category)
    }));

    return {
      officers,
      teams,
      stations,
      units,
      unitDirectoryModeled: units.length > 0,
      facilities,
      summary: {
        availableOfficers: officers.filter(o => o.availability === 'available').length,
        busyOfficers: officers.filter(o => o.availability === 'busy').length,
        unavailableOfficers: officers.filter(o => o.availability === 'unavailable').length,
        unknownOfficers: officers.filter(o => o.availability === 'unknown').length,
        availableTeams: teams.filter(t => t.availability === 'available').length,
        busyTeams: teams.filter(t => t.availability === 'busy').length,
        unavailableTeams: teams.filter(t => t.availability === 'unavailable').length,
        unknownTeams: teams.filter(t => t.availability === 'unknown').length,
        availableUnits: units.length > 0 ? units.filter(u => u.availability === 'available').length : null,
        totalStations: stations.length,
        activeStations: stations.filter(s => s.status === 'active').length,
        supportingFacilities: facilities.filter(f => !f.isDispatchable).length
      }
    };
  }
}
