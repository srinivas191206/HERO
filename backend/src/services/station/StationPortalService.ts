import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import db from '../../config/db';
import { AuditService } from '../audit/AuditService';
import { classifyOfficerAvailability } from '../district/DistrictPortalService';
import { ACTIVE_ASSIGNMENT_STATUSES, DispatchService } from '../incident/DispatchService';
import { IncidentService } from '../incident/IncidentService';
import { StationDirectoryService } from './StationDirectoryService';
import type { AssignmentStatus, UserRole } from '../../types';

export interface StationOperationalSettings {
  stationId: string;
  districtId: string;
  cityId: string | null;
  controlRoomLabel: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  notifyNewAssignments: boolean;
  notifyUrgentIncidents: boolean;
  notifyEscalationUpdates: boolean;
  assignmentAckThresholdMin: number | null;
  defaultHistoryWindowDays: number;
  shiftGuidance: string | null;
  updatedBy: string | null;
  updatedByName: string | null;
  updatedAt: number | null;
}

export class StationPortalError extends Error {
  readonly code: number;
  constructor(message: string, code = 400) {
    super(message);
    this.name = 'StationPortalError';
    this.code = code;
  }
}

const TERMINAL_LIFECYCLE_SQL = "('resolved', 'closed', 'unable_to_verify', 'accidental_cancelled')";

function activeAsnPlaceholders(): string {
  return ACTIVE_ASSIGNMENT_STATUSES.map(() => '?').join(', ');
}

function stationIncidentScopeSql(alias = 'i'): string {
  return `(${alias}.police_station_id = ? OR EXISTS (SELECT 1 FROM dispatch_assignments da_scope WHERE da_scope.incident_id = ${alias}.id AND da_scope.police_station_id = ? AND da_scope.status != 'cancelled'))`;
}

export interface StationProfile {
  id: string;
  code: string | null;
  name: string;
  districtId: string;
  districtName: string | null;
  districtCode: string | null;
  cityId: string | null;
  cityName: string | null;
  cityCode: string | null;
  jurisdictionType: string | null;
  divisionName: string | null;
  subdivisionName: string | null;
  circleName: string | null;
  mandalName: string | null;
  villageName: string | null;
  phoneNo: string | null;
  lat: number | null;
  lng: number | null;
  status: string;
  isCampusHackathonWorkspace: boolean;
}

export class StationPortalService {
  static getStationProfile(stationId: string): StationProfile | undefined {
    const station = db
      .prepare(
        `SELECT ps.id, ps.code, ps.name, ps.district_id as districtId,
                d.name as districtName, d.code as districtCode,
                ps.city_id as cityId, c.name as cityName, c.code as cityCode, c.jurisdiction_type as jurisdictionType,
                ps.division_name as divisionName, ps.subdivision_name as subdivisionName,
                ps.circle_name as circleName, ps.mandal_name as mandalName, ps.village_name as villageName,
                ps.phone_no as phoneNo, ps.lat, ps.lng, ps.status
         FROM police_stations ps
         LEFT JOIN districts d ON ps.district_id = d.id
         LEFT JOIN cities c ON ps.city_id = c.id
         WHERE ps.id = ?`
      )
      .get(stationId) as Omit<StationProfile, 'isCampusHackathonWorkspace'> | undefined;

    if (!station) return undefined;
    return {
      ...station,
      isCampusHackathonWorkspace: station.id === 'ps_kkd_aditya_hackathon'
    };
  }

  static getStationSettings(stationId: string): StationOperationalSettings {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const row = db
      .prepare(
        `SELECT station_id as stationId,
                district_id as districtId,
                city_id as cityId,
                control_room_label as controlRoomLabel,
                contact_phone as contactPhone,
                contact_email as contactEmail,
                notify_new_assignments as notifyNewAssignments,
                notify_urgent_incidents as notifyUrgentIncidents,
                notify_escalation_updates as notifyEscalationUpdates,
                assignment_ack_threshold_min as assignmentAckThresholdMin,
                default_history_window_days as defaultHistoryWindowDays,
                shift_guidance as shiftGuidance,
                updated_by as updatedBy,
                updated_by_name as updatedByName,
                updated_at as updatedAt
         FROM station_operational_settings
         WHERE station_id = ?`
      )
      .get(stationId) as
      | (Omit<
          StationOperationalSettings,
          'notifyNewAssignments' | 'notifyUrgentIncidents' | 'notifyEscalationUpdates'
        > & {
          notifyNewAssignments: number;
          notifyUrgentIncidents: number;
          notifyEscalationUpdates: number;
        })
      | undefined;

    if (!row) {
      return {
        stationId: station.id,
        districtId: station.districtId,
        cityId: station.cityId || null,
        controlRoomLabel: `${station.name} Duty Desk`,
        contactPhone: station.phoneNo || null,
        contactEmail: null,
        notifyNewAssignments: true,
        notifyUrgentIncidents: true,
        notifyEscalationUpdates: true,
        assignmentAckThresholdMin: 5,
        defaultHistoryWindowDays: 30,
        shiftGuidance: null,
        updatedBy: null,
        updatedByName: null,
        updatedAt: null
      };
    }

    return {
      ...row,
      notifyNewAssignments: Boolean(row.notifyNewAssignments),
      notifyUrgentIncidents: Boolean(row.notifyUrgentIncidents),
      notifyEscalationUpdates: Boolean(row.notifyEscalationUpdates)
    };
  }

  static updateStationSettings(
    stationId: string,
    actor: { id: string; name: string; role: UserRole },
    patch: Partial<{
      controlRoomLabel: string | null;
      contactPhone: string | null;
      contactEmail: string | null;
      notifyNewAssignments: boolean;
      notifyUrgentIncidents: boolean;
      notifyEscalationUpdates: boolean;
      assignmentAckThresholdMin: number | null;
      defaultHistoryWindowDays: number;
      shiftGuidance: string | null;
    }>,
    ipAddress: string | null
  ): StationOperationalSettings {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const current = this.getStationSettings(stationId);
    const ackThreshold =
      patch.assignmentAckThresholdMin === null
        ? null
        : typeof patch.assignmentAckThresholdMin === 'number' && Number.isFinite(patch.assignmentAckThresholdMin)
          ? Math.max(1, Math.min(180, Math.round(patch.assignmentAckThresholdMin)))
          : current.assignmentAckThresholdMin;
    const historyDays =
      typeof patch.defaultHistoryWindowDays === 'number' && Number.isFinite(patch.defaultHistoryWindowDays)
        ? Math.max(1, Math.min(365, Math.round(patch.defaultHistoryWindowDays)))
        : current.defaultHistoryWindowDays;

    const now = Date.now();
    const next: StationOperationalSettings = {
      stationId,
      districtId: station.districtId,
      cityId: station.cityId || null,
      controlRoomLabel:
        patch.controlRoomLabel !== undefined
          ? patch.controlRoomLabel?.trim() || null
          : current.controlRoomLabel,
      contactPhone:
        patch.contactPhone !== undefined ? patch.contactPhone?.trim() || null : current.contactPhone,
      contactEmail:
        patch.contactEmail !== undefined ? patch.contactEmail?.trim() || null : current.contactEmail,
      notifyNewAssignments:
        patch.notifyNewAssignments !== undefined
          ? Boolean(patch.notifyNewAssignments)
          : current.notifyNewAssignments,
      notifyUrgentIncidents:
        patch.notifyUrgentIncidents !== undefined
          ? Boolean(patch.notifyUrgentIncidents)
          : current.notifyUrgentIncidents,
      notifyEscalationUpdates:
        patch.notifyEscalationUpdates !== undefined
          ? Boolean(patch.notifyEscalationUpdates)
          : current.notifyEscalationUpdates,
      assignmentAckThresholdMin: ackThreshold,
      defaultHistoryWindowDays: historyDays,
      shiftGuidance:
        patch.shiftGuidance !== undefined ? patch.shiftGuidance?.trim() || null : current.shiftGuidance,
      updatedBy: actor.id,
      updatedByName: actor.name,
      updatedAt: now
    };

    db.prepare(
      `INSERT INTO station_operational_settings (
         station_id, district_id, city_id, control_room_label, contact_phone, contact_email,
         notify_new_assignments, notify_urgent_incidents, notify_escalation_updates,
         assignment_ack_threshold_min, default_history_window_days, shift_guidance,
         updated_by, updated_by_name, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(station_id) DO UPDATE SET
         control_room_label = excluded.control_room_label,
         contact_phone = excluded.contact_phone,
         contact_email = excluded.contact_email,
         notify_new_assignments = excluded.notify_new_assignments,
         notify_urgent_incidents = excluded.notify_urgent_incidents,
         notify_escalation_updates = excluded.notify_escalation_updates,
         assignment_ack_threshold_min = excluded.assignment_ack_threshold_min,
         default_history_window_days = excluded.default_history_window_days,
         shift_guidance = excluded.shift_guidance,
         updated_by = excluded.updated_by,
         updated_by_name = excluded.updated_by_name,
         updated_at = excluded.updated_at`
    ).run(
      stationId,
      station.districtId,
      station.cityId || null,
      next.controlRoomLabel,
      next.contactPhone,
      next.contactEmail,
      next.notifyNewAssignments ? 1 : 0,
      next.notifyUrgentIncidents ? 1 : 0,
      next.notifyEscalationUpdates ? 1 : 0,
      next.assignmentAckThresholdMin,
      next.defaultHistoryWindowDays,
      next.shiftGuidance,
      actor.id,
      actor.name,
      now
    );

    AuditService.log(
      actor.id,
      `Updated station settings for ${station.name} [station:${stationId}]`,
      ipAddress,
      station.districtId
    );

    return next;
  }

  static listStationPersonnel(stationId: string) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const activeStatusesSql = activeAsnPlaceholders();
    const officersRaw = db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status, u.battery,
                u.team_id as teamId, t.name as teamName, u.district_id as districtId,
                COALESCE(u.city_id, ps.city_id) as cityId, u.police_station_id as policeStationId,
                ps.name as policeStationName,
                (
                  SELECT gl.latitude FROM gps_logs gl
                  WHERE gl.officer_id = u.id ORDER BY gl.timestamp DESC LIMIT 1
                ) as lastLat,
                (
                  SELECT gl.longitude FROM gps_logs gl
                  WHERE gl.officer_id = u.id ORDER BY gl.timestamp DESC LIMIT 1
                ) as lastLng,
                u.last_heartbeat as lastHeartbeat, COALESCE(u.account_active, 1) as accountActive,
                (
                  SELECT COUNT(*) FROM dispatch_assignments da
                  WHERE da.assignee_id = u.id AND da.assignee_type = 'officer'
                    AND da.status IN (${activeStatusesSql})
                ) as activeAssignmentCount,
                (
                  SELECT da.incident_id FROM dispatch_assignments da
                  WHERE da.assignee_id = u.id AND da.assignee_type = 'officer'
                    AND da.status IN (${activeStatusesSql})
                  ORDER BY da.updated_at DESC LIMIT 1
                ) as currentIncidentId,
                (
                  SELECT da.status FROM dispatch_assignments da
                  WHERE da.assignee_id = u.id AND da.assignee_type = 'officer'
                    AND da.status IN (${activeStatusesSql})
                  ORDER BY da.updated_at DESC LIMIT 1
                ) as currentAssignmentStatus
         FROM users u
         LEFT JOIN teams t ON u.team_id = t.id
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         WHERE u.police_station_id = ? AND u.role = 'officer'
         ORDER BY accountActive DESC, u.name ASC`
      )
      .all(
        ...ACTIVE_ASSIGNMENT_STATUSES,
        ...ACTIVE_ASSIGNMENT_STATUSES,
        ...ACTIVE_ASSIGNMENT_STATUSES,
        stationId
      ) as any[];

    const officers = officersRaw.map(o => {
      const activeCount = Number(o.activeAssignmentCount || 0);
      const isInactive = Number(o.accountActive ?? 1) === 0;
      const availability = isInactive
        ? 'unavailable'
        : classifyOfficerAvailability(o.status || 'Unknown', o.lastHeartbeat, activeCount);
      return {
        ...o,
        accountActive: !isInactive,
        activeAssignmentCount: activeCount,
        availability
      };
    });

    const teamsRaw = db
      .prepare(
        `SELECT t.id, t.name, t.description, t.color, t.district_id as districtId, t.city_id as cityId,
                COUNT(u.id) as memberCount,
                SUM(CASE WHEN u.status IN ('Available', 'Patrolling') THEN 1 ELSE 0 END) as availableCount,
                SUM(CASE WHEN u.status IN ('Busy', 'Assigned') THEN 1 ELSE 0 END) as busyCount,
                (
                  SELECT COUNT(*) FROM dispatch_assignments da
                  WHERE da.assignee_type = 'team' AND da.assignee_id = t.id
                    AND da.status IN (${activeStatusesSql})
                ) as activeAssignmentCount
         FROM teams t
         JOIN users u ON u.team_id = t.id AND u.police_station_id = ? AND u.role = 'officer'
         GROUP BY t.id
         ORDER BY t.name ASC`
      )
      .all(...ACTIVE_ASSIGNMENT_STATUSES, stationId) as any[];

    const teams = teamsRaw.map(t => ({
      ...t,
      availability:
        Number(t.activeAssignmentCount || 0) > 0 || Number(t.busyCount || 0) > 0
          ? 'busy'
          : Number(t.availableCount || 0) > 0
            ? 'available'
            : Number(t.memberCount || 0) > 0
              ? 'unavailable'
              : 'unknown'
    }));

    const facilities = db
      .prepare(
        `SELECT id, category, sub_type as subType, name, status,
                total_capacity as totalCapacity, available_count as availableCount,
                personnel_count as personnelCount, contact_no as contactNo, address,
                lat, lng, updated_at as updatedAt
         FROM facilities
         WHERE police_station_id = ?
         ORDER BY category ASC, name ASC`
      )
      .all(stationId) as any[];

    return {
      station,
      summary: {
        totalOfficers: officers.length,
        availableOfficers: officers.filter(o => o.availability === 'available').length,
        busyOfficers: officers.filter(o => o.availability === 'busy').length,
        unavailableOfficers: officers.filter(o => o.availability === 'unavailable').length,
        unknownOfficers: officers.filter(o => o.availability === 'unknown').length,
        teamsCount: teams.length,
        facilitiesCount: facilities.length
      },
      officers,
      teams,
      facilities
    };
  }

  static listStationAssignments(
    stationId: string,
    filters?: { status?: AssignmentStatus; view?: 'active' | 'pending' | 'history' | 'all'; limit?: number }
  ) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const conditions = [
      `(da.police_station_id = ? OR (da.assignee_type = 'officer' AND da.assignee_id IN (SELECT id FROM users WHERE police_station_id = ?)) OR (da.assignee_type = 'station' AND da.assignee_id = ?))`
    ];
    const params: Array<string | number> = [stationId, stationId, stationId];

    if (filters?.status) {
      conditions.push('da.status = ?');
      params.push(filters.status);
    } else if (filters?.view === 'pending') {
      conditions.push("da.status IN ('pending', 'assigned')");
    } else if (filters?.view === 'active') {
      conditions.push(`da.status IN (${activeAsnPlaceholders()})`);
      params.push(...ACTIVE_ASSIGNMENT_STATUSES);
    } else if (filters?.view === 'history') {
      conditions.push("da.status IN ('completed', 'cancelled', 'unavailable', 'unable_to_locate')");
    }

    const limit = Math.min(Math.max(filters?.limit ?? 150, 1), 300);
    const rows = db
      .prepare(
        `SELECT da.id, da.incident_id as incidentId, da.district_id as districtId,
                da.city_id as cityId, da.city_name as cityName,
                da.police_station_id as policeStationId, da.police_station_name as policeStationName,
                da.assignee_type as assigneeType, da.assignee_id as assigneeId, da.assignee_name as assigneeName,
                da.assigned_by as assignedBy, u.name as assignedByName, da.assigned_by_role as assignedByRole,
                da.status, da.priority, da.notes,
                da.assigned_at as assignedAt, da.acknowledged_at as acknowledgedAt,
                da.en_route_at as enRouteAt, da.on_scene_at as onSceneAt,
                da.completed_at as completedAt, da.updated_at as updatedAt, da.metadata,
                i.reference_number as incidentReferenceNumber,
                i.title as incidentTitle,
                i.urgency as incidentUrgency,
                i.lifecycle_state as incidentLifecycleState,
                i.confidence as incidentVerificationConfidence,
                i.status as incidentLegacyStatus,
                i.location_lat as lat,
                i.location_lng as lng,
                i.merged_into_incident_id as mergedIntoIncidentId
         FROM dispatch_assignments da
         LEFT JOIN incidents i ON da.incident_id = i.id
         LEFT JOIN users u ON da.assigned_by = u.id
         WHERE ${conditions.join(' AND ')}
         ORDER BY da.updated_at DESC
         LIMIT ?`
      )
      .all(...params, limit) as any[];

    const counts = db
      .prepare(
        `SELECT status, COUNT(*) as count
         FROM dispatch_assignments da
         WHERE (da.police_station_id = ? OR (da.assignee_type = 'officer' AND da.assignee_id IN (SELECT id FROM users WHERE police_station_id = ?)) OR (da.assignee_type = 'station' AND da.assignee_id = ?))
         GROUP BY status`
      )
      .all(stationId, stationId, stationId) as Array<{ status: string; count: number }>;

    const byStatus: Record<string, number> = {};
    for (const c of counts) byStatus[c.status] = Number(c.count || 0);

    return {
      stationId,
      assignments: rows,
      byStatus
    };
  }

  static listStationIncidents(
    stationId: string,
    filters?: {
      view?: 'active' | 'responding' | 'on_scene' | 'resolved' | 'closed' | 'merged' | 'all';
      urgency?: string;
      lifecycleState?: string;
      assignmentStatus?: string;
      search?: string;
      fromTs?: number;
      toTs?: number;
      page?: number;
      pageSize?: number;
    }
  ) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const conds: string[] = [stationIncidentScopeSql('i')];
    const params: Array<string | number> = [stationId, stationId];

    const view = filters?.view || 'active';
    const viewConds: Record<string, string> = {
      active: `i.merged_into_incident_id IS NULL AND COALESCE(i.lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND i.status != 'Closed'`,
      responding: `i.merged_into_incident_id IS NULL AND (COALESCE(i.lifecycle_state, 'received') IN ('dispatched', 'assigned_to_station', 'assigned_to_city') OR i.status = 'Dispatched') AND COALESCE(i.lifecycle_state, 'received') NOT IN ('on_scene', 'resolved', 'closed')`,
      on_scene: `i.merged_into_incident_id IS NULL AND COALESCE(i.lifecycle_state, 'received') = 'on_scene'`,
      resolved: `i.merged_into_incident_id IS NULL AND (COALESCE(i.lifecycle_state, 'received') = 'resolved' OR i.status = 'Resolved')`,
      closed: `i.merged_into_incident_id IS NULL AND (COALESCE(i.lifecycle_state, 'received') IN ('closed', 'unable_to_verify', 'accidental_cancelled') OR i.status = 'Closed')`,
      merged: `i.merged_into_incident_id IS NOT NULL`,
      all: '1=1'
    };

    if (viewConds[view]) {
      conds.push(`(${viewConds[view]})`);
    }

    if (filters?.urgency) {
      conds.push('LOWER(COALESCE(i.urgency, i.priority)) = LOWER(?)');
      params.push(filters.urgency.trim());
    }
    if (filters?.lifecycleState) {
      conds.push('i.lifecycle_state = ?');
      params.push(filters.lifecycleState.trim());
    }
    if (filters?.assignmentStatus) {
      conds.push(
        `EXISTS (SELECT 1 FROM dispatch_assignments da_f WHERE da_f.incident_id = i.id AND da_f.police_station_id = ? AND da_f.status = ?)`
      );
      params.push(stationId, filters.assignmentStatus.trim());
    }
    if (filters?.fromTs && Number.isFinite(filters.fromTs)) {
      conds.push('i.timestamp >= ?');
      params.push(filters.fromTs);
    }
    if (filters?.toTs && Number.isFinite(filters.toTs)) {
      conds.push('i.timestamp <= ?');
      params.push(filters.toTs);
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      conds.push(
        "(LOWER(COALESCE(i.title, '')) LIKE ? OR LOWER(COALESCE(i.description, '')) LIKE ? OR LOWER(COALESCE(i.reference_number, i.id)) LIKE ?)"
      );
      params.push(q, q, q);
    }

    const page = Math.max(1, filters?.page || 1);
    const pageSize = Math.min(Math.max(1, filters?.pageSize || 30), 100);
    const offset = (page - 1) * pageSize;

    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM incidents i WHERE ${conds.join(' AND ')}`)
      .get(...params) as { total: number };

    const itemsRaw = db
      .prepare(
        `SELECT i.id, i.reference_number as referenceNumber, i.district_id as districtId,
                i.city_id as cityId, i.city_name as cityName,
                i.police_station_id as policeStationId, i.police_station_name as policeStationName,
                i.title, i.description, i.priority, i.urgency, i.category,
                i.status, i.lifecycle_state as lifecycleState,
                i.verification_status as verificationStatus, i.confidence,
                (
                  SELECT ie.status FROM incident_escalations ie
                  WHERE ie.incident_id = i.id
                  ORDER BY ie.updated_at DESC LIMIT 1
                ) as escalationStatus,
                i.location_lat as lat, i.location_lng as lng,
                i.assignee_id as assigneeId, i.assigned_team_id as assignedTeamId,
                i.merged_into_incident_id as mergedIntoIncidentId,
                i.timestamp, i.updated_at as updatedAt,
                (
                  SELECT COUNT(*) FROM dispatch_assignments da
                  WHERE da.incident_id = i.id AND da.police_station_id = ? AND da.status != 'cancelled'
                ) as stationAssignmentCount,
                (
                  SELECT da.status FROM dispatch_assignments da
                  WHERE da.incident_id = i.id AND da.police_station_id = ? AND da.status != 'cancelled'
                  ORDER BY da.updated_at DESC LIMIT 1
                ) as latestStationAssignmentStatus,
                (
                  SELECT da.id FROM dispatch_assignments da
                  WHERE da.incident_id = i.id AND da.police_station_id = ? AND da.status != 'cancelled'
                  ORDER BY da.updated_at DESC LIMIT 1
                ) as latestStationAssignmentId,
                (
                  SELECT COUNT(*) FROM evidence e WHERE e.incident_id = i.id
                ) as evidenceCount
         FROM incidents i
         WHERE ${conds.join(' AND ')}
         ORDER BY CASE COALESCE(i.urgency, i.priority)
                    WHEN 'critical' THEN 0 WHEN 'P1' THEN 0
                    WHEN 'high' THEN 1 WHEN 'P2' THEN 1
                    WHEN 'medium' THEN 2 WHEN 'P3' THEN 2
                    ELSE 3 END ASC,
                  COALESCE(i.updated_at, i.timestamp) DESC
         LIMIT ? OFFSET ?`
      )
      .all(stationId, stationId, stationId, ...params, pageSize, offset) as any[];

    return {
      items: itemsRaw,
      total: Number(countRow?.total || 0),
      page,
      pageSize
    };
  }

  static getStationOverview(stationId: string) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const settings = this.getStationSettings(stationId);
    const personnel = this.listStationPersonnel(stationId);
    const assignmentsData = this.listStationAssignments(stationId, { limit: 60 });
    const incidentsData = this.listStationIncidents(stationId, { view: 'active', pageSize: 20 });

    const activeCountRow = db
      .prepare(
        `SELECT COUNT(*) as activeCount,
                SUM(CASE WHEN COALESCE(i.urgency, i.priority) IN ('critical', 'P1') THEN 1 ELSE 0 END) as criticalCount
         FROM incidents i
         WHERE ${stationIncidentScopeSql('i')}
           AND i.merged_into_incident_id IS NULL
           AND COALESCE(i.lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL}
           AND i.status != 'Closed'`
      )
      .get(stationId, stationId) as { activeCount: number; criticalCount: number };

    const activeAssignments = assignmentsData.assignments.filter(a =>
      ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)
    );
    const unacknowledgedAssignments = assignmentsData.assignments.filter(
      a => a.status === 'pending' || a.status === 'assigned'
    );
    const thresholdMs = (settings.assignmentAckThresholdMin || 5) * 60 * 1000;
    const now = Date.now();
    const delayedAttentionCount = unacknowledgedAssignments.filter(
      a => now - Number(a.assignedAt || 0) > thresholdMs
    ).length;

    const recentActivity = db
      .prepare(
        `SELECT it.id, it.incident_id as incidentId, it.assignment_id as assignmentId,
                it.event_type as eventType, it.summary, it.actor_name as actorName,
                it.actor_role as actorRole, it.occurred_at as createdAt,
                i.reference_number as incidentReferenceNumber, i.title as incidentTitle
         FROM incident_timeline it
         JOIN incidents i ON it.incident_id = i.id
         WHERE it.police_station_id = ? OR ${stationIncidentScopeSql('i')}
         ORDER BY it.occurred_at DESC
         LIMIT 20`
      )
      .all(stationId, stationId, stationId) as any[];

    return {
      station,
      settings,
      summary: {
        activeIncidents: Number(activeCountRow?.activeCount || 0),
        criticalIncidents: Number(activeCountRow?.criticalCount || 0),
        totalActiveAssignments: activeAssignments.length,
        pendingAcknowledgement: unacknowledgedAssignments.length,
        delayedAttentionCount,
        enRouteAssignments: assignmentsData.byStatus.en_route || 0,
        onSceneAssignments: assignmentsData.byStatus.on_scene || 0,
        completedAssignments: assignmentsData.byStatus.completed || 0,
        unableToLocateAssignments: assignmentsData.byStatus.unable_to_locate || 0,
        ...personnel.summary
      },
      assignmentsByStatus: assignmentsData.byStatus,
      recentIncidents: incidentsData.items.slice(0, 8),
      pendingAssignments: unacknowledgedAssignments.slice(0, 8),
      recentActivity
    };
  }

  static listStationEvidence(stationId: string) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const rows = db
      .prepare(
        `SELECT e.id, e.incident_id as incidentId, e.assignment_id as assignmentId,
                e.officer_id as officerId, u.name as officerName, u.badge_number as officerBadge,
                e.description, e.file_path as filePath, e.hash, e.hash_verified as hashVerified,
                e.location_lat as locationLat, e.location_lng as locationLng, e.timestamp as createdAt,
                i.title as incidentTitle, i.reference_number as incidentReferenceNumber,
                i.lifecycle_state as incidentLifecycleState
         FROM evidence e
         JOIN incidents i ON e.incident_id = i.id
         LEFT JOIN users u ON e.officer_id = u.id
         WHERE ${stationIncidentScopeSql('i')}
         ORDER BY e.timestamp DESC
         LIMIT 150`
      )
      .all(stationId, stationId) as any[];

    return rows.map(r => {
      const fp = typeof r.filePath === 'string' ? r.filePath : '';
      const hasImage = fp.startsWith('data:image/') || /\.(png|jpe?g|webp|gif)$/i.test(fp);
      const hasAudio = fp.startsWith('data:audio/') || /\.(mp3|wav|ogg|m4a)$/i.test(fp);
      const hasPreview = fp.startsWith('data:image/') || fp.startsWith('data:audio/');
      return {
        id: r.id,
        incidentId: r.incidentId,
        assignmentId: r.assignmentId || null,
        incidentReferenceNumber: r.incidentReferenceNumber || r.incidentId,
        incidentTitle: r.incidentTitle,
        incidentLifecycleState: r.incidentLifecycleState,
        uploaderId: r.officerId,
        uploaderName: r.officerName || r.officerBadge || r.officerId,
        description: r.description || '',
        fileType: hasImage ? 'image' : hasAudio ? 'audio' : 'document',
        fileName: r.description || `evidence_${r.id}`,
        mimeType: hasImage ? 'image/jpeg' : hasAudio ? 'audio/webm' : 'application/octet-stream',
        fileSize: fp ? fp.length : null,
        sha256: r.hash || null,
        verified: r.hashVerified === 1,
        verifiedBy: null,
        verifiedAt: null,
        verificationNotes: null,
        locationLat: r.locationLat ?? null,
        locationLng: r.locationLng ?? null,
        createdAt: r.createdAt,
        retrievalAvailable: Boolean(fp),
        previewDataUri: hasPreview ? fp : null
      };
    });
  }

  static listStationUsers(stationId: string) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    return db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.role, u.status,
                u.team_id as teamId, t.name as teamName, u.district_id as districtId,
                u.city_id as cityId, u.police_station_id as policeStationId,
                COALESCE(u.account_active, 1) as accountActive,
                u.last_heartbeat as lastHeartbeat
         FROM users u
         LEFT JOIN teams t ON u.team_id = t.id
         WHERE u.police_station_id = ?
         ORDER BY CASE WHEN u.role = 'station_commander' THEN 0 ELSE 1 END, accountActive DESC, u.name ASC`
      )
      .all(stationId)
      .map((u: any) => ({ ...u, accountActive: Boolean(u.accountActive) }));
  }

  static createStationOfficer(
    stationId: string,
    actor: { id: string; name: string; role: UserRole },
    input: {
      badgeNumber: string;
      name: string;
      pin: string;
      role?: string;
      teamId?: string | null;
    },
    ipAddress: string | null
  ) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const requestedRole = (input.role || 'officer').trim();
    if (requestedRole !== 'officer') {
      throw new StationPortalError(
        'Forbidden: Station personnel governance can only provision Field Officer accounts.',
        403
      );
    }

    const badge = input.badgeNumber?.trim();
    const name = input.name?.trim();
    const pin = input.pin?.trim();
    if (!badge || !name || !pin || pin.length < 4) {
      throw new StationPortalError('Badge number, name, and PIN (min 4 chars) are required.', 400);
    }

    const duplicate = db
      .prepare('SELECT id FROM users WHERE LOWER(badge_number) = LOWER(?)')
      .get(badge) as { id: string } | undefined;
    if (duplicate) {
      throw new StationPortalError(`Badge number "${badge}" already exists.`, 409);
    }

    let resolvedTeamId = input.teamId?.trim() || null;
    if (resolvedTeamId) {
      const team = db
        .prepare('SELECT id, district_id as districtId FROM teams WHERE id = ?')
        .get(resolvedTeamId) as { id: string; districtId: string } | undefined;
      if (!team || team.districtId !== station.districtId) {
        throw new StationPortalError('Selected team is not inside this district.', 403);
      }
    } else {
      const defaultTeam = db
        .prepare('SELECT id FROM teams WHERE district_id = ? ORDER BY id ASC LIMIT 1')
        .get(station.districtId) as { id: string } | undefined;
      resolvedTeamId = defaultTeam?.id || null;
    }

    const id = `u_${crypto.randomUUID().slice(0, 8)}`;
    const pinHash = bcrypt.hashSync(pin, 10);
    const now = Date.now();

    db.prepare(
      `INSERT INTO users (
         id, badge_number, pin_hash, name, role, status, battery, team_id,
         district_id, city_id, police_station_id, last_heartbeat, account_active
       ) VALUES (?, ?, ?, ?, 'officer', 'Offline', 100, ?, ?, ?, ?, ?, 1)`
    ).run(
      id,
      badge,
      pinHash,
      name,
      resolvedTeamId,
      station.districtId,
      station.cityId || null,
      stationId,
      now
    );

    AuditService.log(
      actor.id,
      `Station provisioned officer ${badge} (${name}) [station:${stationId}] [targetUser:${id}]`,
      ipAddress,
      station.districtId
    );

    return this.listStationUsers(stationId).find(u => u.id === id);
  }

  static updateStationOfficer(
    stationId: string,
    targetUserId: string,
    actor: { id: string; name: string; role: UserRole },
    patch: {
      name?: string;
      teamId?: string | null;
      accountActive?: boolean;
      role?: string;
      policeStationId?: string;
    },
    ipAddress: string | null
  ) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    if (targetUserId === actor.id) {
      throw new StationPortalError('Forbidden: You cannot modify your own role or account status.', 403);
    }
    if (patch.role !== undefined && patch.role !== 'officer') {
      throw new StationPortalError('Forbidden: Station management cannot promote or reassign non-officer roles.', 403);
    }
    if (patch.policeStationId !== undefined && patch.policeStationId !== stationId) {
      throw new StationPortalError('Forbidden: Station management cannot move users across stations.', 403);
    }

    const target = db
      .prepare(
        `SELECT id, badge_number as badgeNumber, name, role, police_station_id as policeStationId,
                district_id as districtId, team_id as teamId, COALESCE(account_active, 1) as accountActive
         FROM users WHERE id = ?`
      )
      .get(targetUserId) as any;

    if (!target || target.policeStationId !== stationId) {
      throw new StationPortalError('Officer not found inside this police station.', 404);
    }
    if (target.role !== 'officer') {
      throw new StationPortalError('Forbidden: Station management may only modify Field Officer accounts.', 403);
    }

    const nextName = patch.name !== undefined && patch.name.trim() ? patch.name.trim() : target.name;
    let nextTeamId = target.teamId;
    if (patch.teamId !== undefined) {
      if (patch.teamId) {
        const team = db
          .prepare('SELECT id, district_id as districtId FROM teams WHERE id = ?')
          .get(patch.teamId) as { id: string; districtId: string } | undefined;
        if (!team || team.districtId !== station.districtId) {
          throw new StationPortalError('Selected team is not inside this district.', 403);
        }
        nextTeamId = team.id;
      } else {
        nextTeamId = null;
      }
    }
    const nextActive =
      patch.accountActive !== undefined ? (patch.accountActive ? 1 : 0) : Number(target.accountActive ?? 1);

    db.prepare(
      `UPDATE users
       SET name = ?, team_id = ?, account_active = ?
       WHERE id = ? AND police_station_id = ?`
    ).run(nextName, nextTeamId, nextActive, targetUserId, stationId);

    AuditService.log(
      actor.id,
      `Station updated officer ${target.badgeNumber} (active=${nextActive}) [station:${stationId}] [targetUser:${targetUserId}]`,
      ipAddress,
      station.districtId
    );

    return this.listStationUsers(stationId).find(u => u.id === targetUserId);
  }

  static getStationAuditLogs(stationId: string, limit = 80) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }

    const cappedLimit = Math.min(Math.max(1, limit), 200);
    const stationTag = `%[station:${stationId}]%`;
    const stationIdPattern = `%${stationId}%`;

    return db
      .prepare(
        `SELECT al.id, al.user_id as actorId, u.name as actorName, u.badge_number as actorBadge,
                u.role as actorRole, al.category, al.target_id as targetId,
                al.action, al.ip_address as ipAddress,
                al.district_id as districtId, al.timestamp
         FROM audit_logs al
         LEFT JOIN users u ON al.user_id = u.id
         WHERE al.district_id = ?
           AND (
             al.action LIKE ?
             OR al.action LIKE ?
             OR al.target_id = ?
             OR al.user_id IN (SELECT id FROM users WHERE police_station_id = ?)
             OR EXISTS (
               SELECT 1 FROM incidents i
               WHERE ${stationIncidentScopeSql('i')}
                 AND (al.target_id = i.id OR al.action LIKE '%' || i.id || '%')
             )
           )
         ORDER BY al.timestamp DESC
         LIMIT ?`
      )
      .all(
        station.districtId,
        stationTag,
        stationIdPattern,
        stationId,
        stationId,
        stationId,
        stationId,
        cappedLimit
      );
  }

  static appendOperationalNote(
    stationId: string,
    incidentId: string,
    actor: { id: string; name: string; role: UserRole },
    note: string,
    ipAddress: string | null
  ) {
    const station = this.getStationProfile(stationId);
    if (!station) {
      throw new StationPortalError(`Police station ${stationId} not found.`, 404);
    }
    const clean = note.trim();
    if (!clean) {
      throw new StationPortalError('Operational report note cannot be empty.', 400);
    }

    const incident = IncidentService.getIncidentById(incidentId);
    if (!incident) {
      throw new StationPortalError('Incident not found.', 404);
    }

    const linkedAssignment = db
      .prepare(
        `SELECT id FROM dispatch_assignments
         WHERE incident_id = ? AND police_station_id = ? AND status != 'cancelled'
         LIMIT 1`
      )
      .get(incidentId, stationId) as { id: string } | undefined;

    if (incident.policeStationId !== stationId && !linkedAssignment) {
      throw new StationPortalError('Forbidden: Incident is not assigned to this police station.', 403);
    }

    const record = IncidentService.appendTimelineRecord({
      incidentId,
      assignmentId: linkedAssignment?.id || null,
      districtId: incident.districtId,
      cityId: incident.cityId || station.cityId || null,
      policeStationId: stationId,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      eventType: 'station.operational_note',
      summary: `Station Report (${station.name}): ${clean}`,
      details: {
        stationId,
        stationName: station.name,
        note: clean
      }
    });

    AuditService.log(
      actor.id,
      `Station operational note on ${incidentId}: ${clean.slice(0, 120)} [station:${stationId}]`,
      ipAddress,
      station.districtId
    );

    return record;
  }
}
