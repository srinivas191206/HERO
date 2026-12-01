import crypto from 'crypto';
import db from '../../config/db';
import {
  canAccessIncident,
  hasPermission,
  isCityRole,
  ScopeActorContext
} from '../../auth/permissions';
import {
  AssignmentStatus,
  SyncConflictRecord,
  SyncOperationEnvelope,
  UserRole
} from '../../types';
import { ASSIGNMENT_TRANSITIONS, DispatchService } from '../incident/DispatchService';
import { EscalationService } from '../incident/EscalationService';
import { IncidentService } from '../incident/IncidentService';
import { StationPortalService } from '../station/StationPortalService';
import { AuditService } from '../audit/AuditService';

export interface BatchSyncOperationResult {
  operationId: string;
  idempotencyKey: string;
  entityType: string;
  entityId: string;
  ok: boolean;
  statusCode: number;
  syncStatus:
    | 'backend_acknowledged'
    | 'conflict_detected'
    | 'failed';
  deduplicated?: boolean;
  conflict?: boolean;
  conflictId?: string | null;
  error?: string;
  serverState?: unknown;
  serverAckAt: number;
}

export class SyncCoordinatorService {
  static recordConflict(input: {
    operationId?: string | null;
    entityType: string;
    entityId: string;
    districtId: string;
    cityId?: string | null;
    policeStationId?: string | null;
    actorId?: string | null;
    actorRole?: string | null;
    reason: string;
    baseVersion?: number | null;
    serverVersion?: number | null;
    payload: unknown;
    serverState?: unknown;
  }): SyncConflictRecord {
    const id = `cnf_${crypto.randomUUID()}`;
    const now = Date.now();
    db.prepare(`
      INSERT INTO sync_conflicts (
        id, operation_id, entity_type, entity_id, district_id, city_id, police_station_id,
        actor_id, actor_role, reason, base_version, server_version, payload_json, server_state_json,
        resolution_status, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      id,
      input.operationId || null,
      input.entityType,
      input.entityId,
      input.districtId,
      input.cityId || null,
      input.policeStationId || null,
      input.actorId || null,
      input.actorRole || null,
      input.reason,
      input.baseVersion ?? null,
      input.serverVersion ?? null,
      JSON.stringify(input.payload ?? {}),
      input.serverState !== undefined ? JSON.stringify(input.serverState) : null,
      now
    );

    return db
      .prepare(
        `SELECT id, operation_id as operationId, entity_type as entityType, entity_id as entityId,
                district_id as districtId, city_id as cityId, police_station_id as policeStationId,
                actor_id as actorId, actor_role as actorRole, reason,
                base_version as baseVersion, server_version as serverVersion,
                payload_json as payloadJson, server_state_json as serverStateJson,
                resolution_status as resolutionStatus, resolved_by as resolvedBy,
                resolved_at as resolvedAt, created_at as createdAt
         FROM sync_conflicts WHERE id = ?`
      )
      .get(id) as SyncConflictRecord;
  }

  static processBatch(
    actor: ScopeActorContext & { name: string; role: UserRole },
    operations: SyncOperationEnvelope[],
    ipAddress: string | null = null
  ): BatchSyncOperationResult[] {
    const results: BatchSyncOperationResult[] = [];

    for (const rawOp of operations) {
      const opId = (rawOp?.operationId || '').trim() || `op_${crypto.randomUUID()}`;
      const idemKey = (rawOp?.idempotencyKey || '').trim() || opId;
      const entityType = rawOp?.entityType || 'unknown';
      const entityId = (rawOp?.entityId || '').trim();
      const payload = (rawOp?.payload && typeof rawOp.payload === 'object' ? rawOp.payload : {}) as Record<string, any>;
      const baseVersion =
        typeof rawOp?.baseVersion === 'number' && Number.isFinite(rawOp.baseVersion)
          ? rawOp.baseVersion
          : typeof payload.expectedUpdatedAt === 'number' && Number.isFinite(payload.expectedUpdatedAt)
            ? payload.expectedUpdatedAt
            : undefined;
      const now = Date.now();

      // 1. Idempotency / Lost-Response Receipt Replay
      const existingReceipt = db
        .prepare(
          `SELECT operation_id as operationId, status_code as statusCode, response_json as responseJson
           FROM sync_op_receipts
           WHERE operation_id = ? OR idempotency_key = ?
           LIMIT 1`
        )
        .get(opId, idemKey) as { operationId: string; statusCode: number; responseJson: string } | undefined;

      if (existingReceipt) {
        try {
          const cached = JSON.parse(existingReceipt.responseJson) as BatchSyncOperationResult;
          results.push({ ...cached, deduplicated: true });
          continue;
        } catch {
          // Fall through if receipt corrupted
        }
      }

      let outcome: BatchSyncOperationResult;
      try {
        outcome = this.executeSingleOperation(actor, opId, idemKey, entityType, entityId, baseVersion, payload, ipAddress);
      } catch (err: any) {
        const code = typeof err?.code === 'number' ? err.code : 400;
        const isConflict = code === 409 || Boolean(err?.conflict);
        const serverState = err?.currentAssignment ?? err?.currentSettings ?? null;
        let conflictId: string | null = null;

        if (isConflict) {
          const conflict = this.recordConflict({
            operationId: opId,
            entityType,
            entityId,
            districtId: actor.districtId,
            cityId: actor.cityId || null,
            policeStationId: actor.policeStationId || null,
            actorId: actor.id,
            actorRole: actor.role,
            reason: err?.message || 'Version or lifecycle conflict detected during sync',
            baseVersion: baseVersion ?? null,
            serverVersion:
              typeof (serverState as any)?.updatedAt === 'number' ? (serverState as any).updatedAt : null,
            payload,
            serverState
          });
          conflictId = conflict.id;
        }

        outcome = {
          operationId: opId,
          idempotencyKey: idemKey,
          entityType,
          entityId,
          ok: false,
          statusCode: code,
          syncStatus: isConflict ? 'conflict_detected' : 'failed',
          conflict: isConflict,
          conflictId,
          error: err?.message || 'Synchronization operation rejected.',
          serverState,
          serverAckAt: now
        };
      }

      // Persist receipt for idempotent lost-response recovery on all deterministic outcomes (<500)
      if (outcome.statusCode < 500) {
        db.prepare(`
          INSERT OR IGNORE INTO sync_op_receipts (operation_id, idempotency_key, actor_id, entity_type, entity_id, status_code, response_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(opId, idemKey, actor.id, entityType, entityId, outcome.statusCode, JSON.stringify(outcome), now);
      }

      results.push(outcome);
    }

    return results;
  }

  private static executeSingleOperation(
    actor: ScopeActorContext & { name: string; role: UserRole },
    operationId: string,
    idempotencyKey: string,
    entityType: string,
    entityId: string,
    baseVersion: number | undefined,
    payload: Record<string, any>,
    ipAddress: string | null
  ): BatchSyncOperationResult {
    const now = Date.now();

    if (entityType === 'assignment_status') {
      if (!hasPermission(actor.role, 'incidents:update_progress')) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 403,
          syncStatus: 'failed',
          error: 'Forbidden: Missing permission incidents:update_progress.',
          serverAckAt: now
        };
      }

      const existing = DispatchService.getAssignmentById(entityId);
      if (!existing) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 404,
          syncStatus: 'failed',
          error: 'Dispatch assignment not found.',
          serverAckAt: now
        };
      }

      const parentIncident = IncidentService.getIncidentById(existing.incidentId);
      const canOfficerTouch =
        actor.role === 'officer' &&
        ((existing.assigneeType === 'officer' && existing.assigneeId === actor.id) ||
          (existing.assigneeType === 'team' && Boolean(actor.teamId) && existing.assigneeId === actor.teamId));
      const canSupervisorTouch =
        actor.role !== 'officer' &&
        (parentIncident
          ? canAccessIncident(actor, parentIncident)
          : existing.districtId === actor.districtId);

      if (!canOfficerTouch && !canSupervisorTouch) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 403,
          syncStatus: 'failed',
          error: 'Forbidden: Assignment is outside your authority or scope.',
          serverAckAt: now
        };
      }

      const targetStatus = payload.status as AssignmentStatus;
      if (!targetStatus || !(targetStatus in ASSIGNMENT_TRANSITIONS)) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 400,
          syncStatus: 'failed',
          error: 'Valid assignment status is required.',
          serverAckAt: now
        };
      }

      const updated = DispatchService.updateAssignmentStatus(existing.id, targetStatus, actor.id, {
        actorName: actor.name,
        actorRole: actor.role,
        notes: typeof payload.notes === 'string' ? payload.notes : undefined,
        expectedUpdatedAt: baseVersion,
        idempotencyKey
      });

      return {
        operationId,
        idempotencyKey,
        entityType,
        entityId: updated.id,
        ok: true,
        statusCode: 200,
        syncStatus: 'backend_acknowledged',
        serverState: updated,
        serverAckAt: now
      };
    }

    if (entityType === 'assignment_note') {
      if (!hasPermission(actor.role, 'incidents:update_progress')) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 403,
          syncStatus: 'failed',
          error: 'Forbidden: Missing permission incidents:update_progress.',
          serverAckAt: now
        };
      }
      const existing = DispatchService.getAssignmentById(entityId);
      if (!existing) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 404,
          syncStatus: 'failed',
          error: 'Dispatch assignment not found.',
          serverAckAt: now
        };
      }
      const canOfficerTouch =
        actor.role === 'officer' &&
        ((existing.assigneeType === 'officer' && existing.assigneeId === actor.id) ||
          (existing.assigneeType === 'team' && Boolean(actor.teamId) && existing.assigneeId === actor.teamId));
      const parentIncident = IncidentService.getIncidentById(existing.incidentId);
      const canSupervisorTouch =
        actor.role !== 'officer' &&
        (parentIncident ? canAccessIncident(actor, parentIncident) : existing.districtId === actor.districtId);

      if (!canOfficerTouch && !canSupervisorTouch) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 403,
          syncStatus: 'failed',
          error: 'Forbidden: Assignment is outside your authority or scope.',
          serverAckAt: now
        };
      }

      const updated = DispatchService.addAssignmentNote(existing.id, actor.id, String(payload.note || ''), {
        actorName: actor.name,
        actorRole: actor.role,
        idempotencyKey
      });
      return {
        operationId,
        idempotencyKey,
        entityType,
        entityId: updated.id,
        ok: true,
        statusCode: 200,
        syncStatus: 'backend_acknowledged',
        serverState: updated,
        serverAckAt: now
      };
    }

    if (entityType === 'station_note') {
      if (!['station_commander', 'city_commander', 'city_dispatcher', 'dispatcher', 'state_admin'].includes(actor.role)) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 403,
          syncStatus: 'failed',
          error: 'Forbidden: Role cannot append station operational notes.',
          serverAckAt: now
        };
      }
      const targetStationId =
        actor.role === 'station_commander'
          ? actor.policeStationId
          : (typeof payload.policeStationId === 'string' && payload.policeStationId) || actor.policeStationId;
      if (!targetStationId) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 400,
          syncStatus: 'failed',
          error: 'policeStationId is required for station operational notes.',
          serverAckAt: now
        };
      }
      const entry = StationPortalService.appendOperationalNote(
        targetStationId,
        entityId,
        { id: actor.id, name: actor.name, role: actor.role },
        String(payload.note || ''),
        ipAddress
      );
      return {
        operationId,
        idempotencyKey,
        entityType,
        entityId,
        ok: true,
        statusCode: 201,
        syncStatus: 'backend_acknowledged',
        serverState: entry,
        serverAckAt: now
      };
    }

    if (entityType === 'city_settings') {
      if (!['city_commander', 'dispatcher', 'state_admin'].includes(actor.role)) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 403,
          syncStatus: 'failed',
          error: 'Forbidden: Only City Commander or higher command can update city operational settings.',
          serverAckAt: now
        };
      }
      const targetCityId = isCityRole(actor.role) ? actor.cityId : entityId || actor.cityId;
      if (!targetCityId) {
        return {
          operationId,
          idempotencyKey,
          entityType,
          entityId,
          ok: false,
          statusCode: 403,
          syncStatus: 'failed',
          error: 'Authoritative cityId is required.',
          serverAckAt: now
        };
      }
      const updated = EscalationService.updateCitySettings(
        targetCityId,
        { id: actor.id, name: actor.name, role: actor.role },
        {
          contactPhone: payload.contactPhone,
          contactEmail: payload.contactEmail,
          controlRoomLabel: payload.controlRoomLabel,
          notifyCriticalSos: payload.notifyCriticalSos,
          notifyEscalationUpdates: payload.notifyEscalationUpdates,
          ackDelayThresholdMin: payload.ackDelayThresholdMin,
          verificationDelayThresholdMin: payload.verificationDelayThresholdMin,
          assignmentAckThresholdMin: payload.assignmentAckThresholdMin,
          defaultHistoryWindowDays: payload.defaultHistoryWindowDays,
          expectedUpdatedAt: baseVersion
        },
        ipAddress
      );
      return {
        operationId,
        idempotencyKey,
        entityType,
        entityId: targetCityId,
        ok: true,
        statusCode: 200,
        syncStatus: 'backend_acknowledged',
        serverState: updated,
        serverAckAt: now
      };
    }

    return {
      operationId,
      idempotencyKey,
      entityType,
      entityId,
      ok: false,
      statusCode: 400,
      syncStatus: 'failed',
      error: `Unsupported sync operation entityType '${entityType}'.`,
      serverAckAt: now
    };
  }

  static getDeltaChanges(
    actor: ScopeActorContext,
    scope: { districtId: string; cityId?: string | null; policeStationId?: string | null },
    sinceTs: number
  ) {
    const now = Date.now();
    const safeSince = Number.isFinite(sinceTs) && sinceTs > 0 ? sinceTs : 0;

    let incidents: any[] = [];
    if (actor.role === 'officer') {
      incidents = db
        .prepare(
          `SELECT id, reference_number as referenceNumber, title, status, lifecycle_state as lifecycleState,
                  priority, urgency, confidence, district_id as districtId, city_id as cityId,
                  police_station_id as policeStationId, updated_at as updatedAt, timestamp
           FROM incidents
           WHERE district_id = ?
             AND COALESCE(updated_at, timestamp) > ?
             AND (
               assignee_id = ?
               OR (? IS NOT NULL AND assigned_team_id = ?)
               OR id IN (
                 SELECT incident_id FROM dispatch_assignments
                 WHERE status != 'cancelled'
                   AND ((assignee_type = 'officer' AND assignee_id = ?) OR (assignee_type = 'team' AND ? IS NOT NULL AND assignee_id = ?))
               )
             )
           ORDER BY COALESCE(updated_at, timestamp) ASC LIMIT 200`
        )
        .all(
          scope.districtId,
          safeSince,
          actor.id,
          actor.teamId || null,
          actor.teamId || null,
          actor.id,
          actor.teamId || null,
          actor.teamId || null
        );
    } else {
      const conds = ['district_id = ?', 'COALESCE(updated_at, timestamp) > ?'];
      const params: Array<string | number> = [scope.districtId, safeSince];
      if (scope.cityId) {
        conds.push('(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))');
        params.push(scope.cityId, scope.cityId);
      }
      if (scope.policeStationId) {
        conds.push('police_station_id = ?');
        params.push(scope.policeStationId);
      }
      incidents = db
        .prepare(
          `SELECT id, reference_number as referenceNumber, title, status, lifecycle_state as lifecycleState,
                  priority, urgency, confidence, district_id as districtId, city_id as cityId,
                  police_station_id as policeStationId, updated_at as updatedAt, timestamp
           FROM incidents
           WHERE ${conds.join(' AND ')}
           ORDER BY COALESCE(updated_at, timestamp) ASC LIMIT 200`
        )
        .all(...params);
    }

    const asnConds = ['district_id = ?', 'updated_at > ?'];
    const asnParams: Array<string | number | null> = [scope.districtId, safeSince];
    if (scope.cityId) {
      asnConds.push('(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))');
      asnParams.push(scope.cityId, scope.cityId);
    }
    if (actor.role === 'officer') {
      asnConds.push(
        "((assignee_type = 'officer' AND assignee_id = ?) OR (assignee_type = 'team' AND ? IS NOT NULL AND assignee_id = ?))"
      );
      asnParams.push(actor.id, actor.teamId || null, actor.teamId || null);
    } else if (scope.policeStationId) {
      asnConds.push('police_station_id = ?');
      asnParams.push(scope.policeStationId);
    }

    const assignments = db
      .prepare(
        `SELECT id, incident_id as incidentId, district_id as districtId, city_id as cityId,
                police_station_id as policeStationId, assignee_type as assigneeType,
                assignee_id as assigneeId, assignee_name as assigneeName, status, priority,
                notes, assigned_at as assignedAt, acknowledged_at as acknowledgedAt,
                en_route_at as enRouteAt, on_scene_at as onSceneAt, completed_at as completedAt,
                updated_at as updatedAt
         FROM dispatch_assignments
         WHERE ${asnConds.join(' AND ')}
         ORDER BY updated_at ASC LIMIT 200`
      )
      .all(...asnParams);

    const escConds = ['district_id = ?', 'updated_at > ?'];
    const escParams: Array<string | number> = [scope.districtId, safeSince];
    if (scope.cityId) {
      escConds.push('city_id = ?');
      escParams.push(scope.cityId);
    }
    const escalations =
      actor.role === 'officer'
        ? []
        : db
            .prepare(
              `SELECT id, incident_id as incidentId, district_id as districtId, city_id as cityId,
                      police_station_id as policeStationId, authority_level as authorityLevel,
                      category, reason, status, updated_at as updatedAt
               FROM incident_escalations
               WHERE ${escConds.join(' AND ')}
               ORDER BY updated_at ASC LIMIT 200`
            )
            .all(...escParams);

    return {
      checkpointAt: now,
      since: safeSince,
      districtId: scope.districtId,
      cityId: scope.cityId || null,
      policeStationId: scope.policeStationId || null,
      changes: {
        incidents,
        assignments,
        escalations
      }
    };
  }

  static listConflicts(
    scope: { districtId: string; cityId?: string | null; policeStationId?: string | null },
    status: 'pending' | 'resolved' | 'dismissed' | 'all' = 'pending'
  ): SyncConflictRecord[] {
    const conds = ['district_id = ?'];
    const params: Array<string | number> = [scope.districtId];
    if (scope.cityId) {
      conds.push('city_id = ?');
      params.push(scope.cityId);
    }
    if (scope.policeStationId) {
      conds.push('police_station_id = ?');
      params.push(scope.policeStationId);
    }
    if (status !== 'all') {
      conds.push('resolution_status = ?');
      params.push(status);
    }

    return db
      .prepare(
        `SELECT id, operation_id as operationId, entity_type as entityType, entity_id as entityId,
                district_id as districtId, city_id as cityId, police_station_id as policeStationId,
                actor_id as actorId, actor_role as actorRole, reason,
                base_version as baseVersion, server_version as serverVersion,
                payload_json as payloadJson, server_state_json as serverStateJson,
                resolution_status as resolutionStatus, resolved_by as resolvedBy,
                resolved_at as resolvedAt, created_at as createdAt
         FROM sync_conflicts
         WHERE ${conds.join(' AND ')}
         ORDER BY created_at DESC LIMIT 100`
      )
      .all(...params) as SyncConflictRecord[];
  }

  static resolveConflict(
    conflictId: string,
    actor: { id: string; districtId: string; cityId?: string | null; role: UserRole },
    resolution: 'resolved' | 'dismissed'
  ): SyncConflictRecord | null {
    const existing = db
      .prepare(
        `SELECT id, district_id as districtId, city_id as cityId
         FROM sync_conflicts WHERE id = ?`
      )
      .get(conflictId) as { id: string; districtId: string; cityId?: string | null } | undefined;

    if (!existing) return null;
    if (actor.role !== 'state_admin' && existing.districtId !== actor.districtId) {
      throw Object.assign(new Error('Forbidden: Conflict belongs to another district.'), { code: 403 });
    }
    if (isCityRole(actor.role) && existing.cityId && existing.cityId !== actor.cityId) {
      throw Object.assign(new Error('Forbidden: Conflict belongs to another city.'), { code: 403 });
    }

    const now = Date.now();
    db.prepare(
      'UPDATE sync_conflicts SET resolution_status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?'
    ).run(resolution, actor.id, now, conflictId);

    AuditService.log(actor.id, `Sync conflict ${conflictId} marked ${resolution}`, null, existing.districtId);

    return db
      .prepare(
        `SELECT id, operation_id as operationId, entity_type as entityType, entity_id as entityId,
                district_id as districtId, city_id as cityId, police_station_id as policeStationId,
                actor_id as actorId, actor_role as actorRole, reason,
                base_version as baseVersion, server_version as serverVersion,
                payload_json as payloadJson, server_state_json as serverStateJson,
                resolution_status as resolutionStatus, resolved_by as resolvedBy,
                resolved_at as resolvedAt, created_at as createdAt
         FROM sync_conflicts WHERE id = ?`
      )
      .get(conflictId) as SyncConflictRecord;
  }
}
