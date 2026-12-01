import crypto from 'crypto';
import db from '../../config/db';
import {
  CityOperationalSettings,
  EscalationCategory,
  EscalationStatus,
  IncidentEscalationRecord,
  UserRole
} from '../../types';
import { AuditService } from '../audit/AuditService';
import { StationDirectoryService } from '../station/StationDirectoryService';
import { IncidentService } from './IncidentService';

export class EscalationError extends Error {
  readonly code: number;
  readonly conflict: boolean;
  readonly currentSettings?: CityOperationalSettings | null;
  constructor(
    message: string,
    code = 400,
    options?: { conflict?: boolean; currentSettings?: CityOperationalSettings | null }
  ) {
    super(message);
    this.name = 'EscalationError';
    this.code = code;
    this.conflict = Boolean(options?.conflict);
    this.currentSettings = options?.currentSettings || null;
  }
}

export const ESCALATION_CATEGORIES: EscalationCategory[] = [
  'capacity_exceeded',
  'unresponsive_resources',
  'critical_oversight',
  'multi_location',
  'major_disaster',
  'cross_jurisdiction',
  'acknowledgement_delay',
  'other'
];

export interface AttentionIndicator {
  code:
    | 'critical_unacknowledged'
    | 'unassigned_active'
    | 'all_responders_unavailable'
    | 'escalation_awaiting_ack'
    | 'ack_delay_exceeded'
    | 'verification_delay_exceeded'
    | 'assignment_ack_delay_exceeded';
  label: string;
  detail: string;
  thresholdConfigured?: number | null;
}

export interface AttentionCandidate {
  incidentId: string;
  referenceNumber: string;
  title: string;
  category?: string | null;
  urgency: string;
  confidence: string;
  lifecycleState: string;
  policeStationId?: string | null;
  policeStationName?: string | null;
  createdAt: number;
  ageMs: number;
  activeAssignmentCount: number;
  hasActiveEscalation: boolean;
  indicators: AttentionIndicator[];
  recentDecision?: {
    decision: 'dismissed' | 'deferred';
    indicatorCode: string;
    reason: string;
    decidedByName?: string | null;
    decidedAt: number;
  } | null;
}

const ESCALATION_SELECT_COLUMNS = `
  e.id,
  e.incident_id as incidentId,
  e.district_id as districtId,
  e.city_id as cityId,
  e.city_name as cityName,
  e.police_station_id as policeStationId,
  e.authority_level as authorityLevel,
  e.category,
  e.reason,
  e.supporting_notes as supportingNotes,
  e.related_incident_ids as relatedIncidentIds,
  e.status,
  e.submitted_by as submittedBy,
  e.submitted_by_name as submittedByName,
  e.submitted_by_role as submittedByRole,
  e.submitted_at as submittedAt,
  e.acknowledged_by as acknowledgedBy,
  e.acknowledged_by_name as acknowledgedByName,
  e.acknowledged_at as acknowledgedAt,
  e.district_response as districtResponse,
  e.additional_info_request as additionalInfoRequest,
  e.additional_info_provided as additionalInfoProvided,
  e.resolved_at as resolvedAt,
  e.closed_at as closedAt,
  e.dismissed_by as dismissedBy,
  e.dismissed_at as dismissedAt,
  e.updated_at as updatedAt
`;

export class EscalationService {
  static getCitySettings(cityId: string): CityOperationalSettings {
    const city = StationDirectoryService.getCityById(cityId);
    if (!city) {
      throw new EscalationError(`City/jurisdiction ${cityId} not found`, 404);
    }

    const row = db
      .prepare(
        `SELECT city_id as cityId,
                district_id as districtId,
                contact_phone as contactPhone,
                contact_email as contactEmail,
                control_room_label as controlRoomLabel,
                notify_critical_sos as notifyCriticalSos,
                notify_escalation_updates as notifyEscalationUpdates,
                ack_delay_threshold_min as ackDelayThresholdMin,
                verification_delay_threshold_min as verificationDelayThresholdMin,
                assignment_ack_threshold_min as assignmentAckThresholdMin,
                default_history_window_days as defaultHistoryWindowDays,
                updated_by as updatedBy,
                updated_by_name as updatedByName,
                updated_at as updatedAt
         FROM city_operational_settings WHERE city_id = ?`
      )
      .get(cityId) as any;

    if (!row) {
      return {
        cityId: city.id,
        districtId: city.districtId,
        contactPhone: null,
        contactEmail: null,
        controlRoomLabel: `${city.name} Control Room`,
        notifyCriticalSos: true,
        notifyEscalationUpdates: true,
        ackDelayThresholdMin: null,
        verificationDelayThresholdMin: null,
        assignmentAckThresholdMin: null,
        defaultHistoryWindowDays: 30,
        updatedBy: null,
        updatedByName: null,
        updatedAt: null
      };
    }

    return {
      ...row,
      notifyCriticalSos: Boolean(row.notifyCriticalSos),
      notifyEscalationUpdates: Boolean(row.notifyEscalationUpdates)
    };
  }

  static updateCitySettings(
    cityId: string,
    actor: { id: string; name: string; role: UserRole },
    patch: {
      contactPhone?: string | null;
      contactEmail?: string | null;
      controlRoomLabel?: string | null;
      notifyCriticalSos?: boolean;
      notifyEscalationUpdates?: boolean;
      ackDelayThresholdMin?: number | null;
      verificationDelayThresholdMin?: number | null;
      assignmentAckThresholdMin?: number | null;
      defaultHistoryWindowDays?: number;
      expectedUpdatedAt?: number;
    },
    ipAddress: string | null = null
  ): CityOperationalSettings {
    const current = this.getCitySettings(cityId);
    const city = StationDirectoryService.getCityById(cityId)!;
    if (
      typeof patch.expectedUpdatedAt === 'number' &&
      Number.isFinite(patch.expectedUpdatedAt) &&
      typeof current.updatedAt === 'number' &&
      current.updatedAt > 0 &&
      current.updatedAt > patch.expectedUpdatedAt
    ) {
      throw new EscalationError(
        'Conflict: City operational settings were already updated by another authorized administrator. Review current settings before saving.',
        409,
        { conflict: true, currentSettings: current }
      );
    }
    const now = Date.now();

    const sanitizeThreshold = (val: number | null | undefined, existingVal: number | null): number | null => {
      if (val === undefined) return existingVal;
      if (val === null) return null;
      if (!Number.isFinite(val) || val < 1 || val > 1440) {
        throw new EscalationError('Delay thresholds must be between 1 and 1440 minutes, or cleared (null).', 400);
      }
      return Math.round(val);
    };

    const nextWindowDays =
      patch.defaultHistoryWindowDays !== undefined
        ? Math.min(Math.max(Math.round(Number(patch.defaultHistoryWindowDays) || 30), 1), 365)
        : current.defaultHistoryWindowDays;

    const next: CityOperationalSettings = {
      cityId: city.id,
      districtId: city.districtId,
      contactPhone: patch.contactPhone !== undefined ? patch.contactPhone?.trim() || null : current.contactPhone || null,
      contactEmail: patch.contactEmail !== undefined ? patch.contactEmail?.trim() || null : current.contactEmail || null,
      controlRoomLabel:
        patch.controlRoomLabel !== undefined
          ? patch.controlRoomLabel?.trim() || null
          : current.controlRoomLabel || `${city.name} Control Room`,
      notifyCriticalSos:
        patch.notifyCriticalSos !== undefined ? Boolean(patch.notifyCriticalSos) : current.notifyCriticalSos,
      notifyEscalationUpdates:
        patch.notifyEscalationUpdates !== undefined
          ? Boolean(patch.notifyEscalationUpdates)
          : current.notifyEscalationUpdates,
      ackDelayThresholdMin: sanitizeThreshold(patch.ackDelayThresholdMin, current.ackDelayThresholdMin),
      verificationDelayThresholdMin: sanitizeThreshold(
        patch.verificationDelayThresholdMin,
        current.verificationDelayThresholdMin
      ),
      assignmentAckThresholdMin: sanitizeThreshold(
        patch.assignmentAckThresholdMin,
        current.assignmentAckThresholdMin
      ),
      defaultHistoryWindowDays: nextWindowDays,
      updatedBy: actor.id,
      updatedByName: actor.name,
      updatedAt: now
    };

    db.prepare(`
      INSERT INTO city_operational_settings (
        city_id, district_id, contact_phone, contact_email, control_room_label,
        notify_critical_sos, notify_escalation_updates,
        ack_delay_threshold_min, verification_delay_threshold_min, assignment_ack_threshold_min,
        default_history_window_days, updated_by, updated_by_name, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(city_id) DO UPDATE SET
        contact_phone = excluded.contact_phone,
        contact_email = excluded.contact_email,
        control_room_label = excluded.control_room_label,
        notify_critical_sos = excluded.notify_critical_sos,
        notify_escalation_updates = excluded.notify_escalation_updates,
        ack_delay_threshold_min = excluded.ack_delay_threshold_min,
        verification_delay_threshold_min = excluded.verification_delay_threshold_min,
        assignment_ack_threshold_min = excluded.assignment_ack_threshold_min,
        default_history_window_days = excluded.default_history_window_days,
        updated_by = excluded.updated_by,
        updated_by_name = excluded.updated_by_name,
        updated_at = excluded.updated_at
    `).run(
      next.cityId,
      next.districtId,
      next.contactPhone,
      next.contactEmail,
      next.controlRoomLabel,
      next.notifyCriticalSos ? 1 : 0,
      next.notifyEscalationUpdates ? 1 : 0,
      next.ackDelayThresholdMin,
      next.verificationDelayThresholdMin,
      next.assignmentAckThresholdMin,
      next.defaultHistoryWindowDays,
      actor.id,
      actor.name,
      now
    );

    AuditService.log(
      actor.id,
      `Updated city operational settings for ${city.name} (${city.id})`,
      ipAddress,
      city.districtId,
      { cityId: city.id, category: 'settings', targetId: city.id }
    );

    return next;
  }

  static listEscalations(
    scope: { districtId: string; cityId?: string | null; policeStationId?: string | null },
    filters?: { status?: string; incidentId?: string; category?: string; limit?: number }
  ) {
    const conditions: string[] = ['e.district_id = ?'];
    const params: Array<string | number> = [scope.districtId];

    if (scope.cityId) {
      conditions.push('e.city_id = ?');
      params.push(scope.cityId);
    }
    if (scope.policeStationId) {
      conditions.push('e.police_station_id = ?');
      params.push(scope.policeStationId);
    }
    if (filters?.status && filters.status !== 'all') {
      conditions.push('e.status = ?');
      params.push(filters.status);
    }
    if (filters?.incidentId) {
      conditions.push('e.incident_id = ?');
      params.push(filters.incidentId);
    }
    if (filters?.category && filters.category !== 'all') {
      conditions.push('e.category = ?');
      params.push(filters.category);
    }

    const limit = Math.min(Math.max(filters?.limit ?? 150, 1), 400);

    return db
      .prepare(`
        SELECT ${ESCALATION_SELECT_COLUMNS},
               COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as incidentReferenceNumber,
               i.title as incidentTitle,
               i.urgency as incidentUrgency,
               COALESCE(i.lifecycle_state, 'received') as incidentLifecycleState,
               i.police_station_name as policeStationName
        FROM incident_escalations e
        JOIN incidents i ON e.incident_id = i.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY e.updated_at DESC, e.submitted_at DESC
        LIMIT ?
      `)
      .all(...params, limit);
  }

  static getEscalationById(escalationId: string) {
    return db
      .prepare(`
        SELECT ${ESCALATION_SELECT_COLUMNS},
               COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as incidentReferenceNumber,
               i.title as incidentTitle,
               i.urgency as incidentUrgency,
               COALESCE(i.lifecycle_state, 'received') as incidentLifecycleState,
               i.police_station_name as policeStationName
        FROM incident_escalations e
        JOIN incidents i ON e.incident_id = i.id
        WHERE e.id = ?
      `)
      .get(escalationId) as (IncidentEscalationRecord & {
      incidentReferenceNumber?: string;
      incidentTitle?: string;
      incidentUrgency?: string;
      incidentLifecycleState?: string;
      policeStationName?: string | null;
      districtName?: string | null;
      districtCode?: string | null;
    }) | undefined;
  }

  static listStateEscalations(filters?: {
    authorityLevel?: 'state' | 'district' | 'all';
    status?: string;
    districtId?: string;
    category?: string;
    incidentId?: string;
    limit?: number;
  }) {
    const conditions: string[] = ['1=1'];
    const params: Array<string | number> = [];

    if (filters?.authorityLevel && filters.authorityLevel !== 'all') {
      conditions.push('e.authority_level = ?');
      params.push(filters.authorityLevel);
    }
    if (filters?.districtId && filters.districtId !== 'all') {
      conditions.push('e.district_id = ?');
      params.push(filters.districtId);
    }
    if (filters?.status && filters.status !== 'all') {
      conditions.push('e.status = ?');
      params.push(filters.status);
    }
    if (filters?.category && filters.category !== 'all') {
      conditions.push('e.category = ?');
      params.push(filters.category);
    }
    if (filters?.incidentId) {
      conditions.push('e.incident_id = ?');
      params.push(filters.incidentId);
    }

    const limit = Math.min(Math.max(filters?.limit ?? 200, 1), 500);

    return db
      .prepare(`
        SELECT ${ESCALATION_SELECT_COLUMNS},
               d.name as districtName,
               d.code as districtCode,
               COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as incidentReferenceNumber,
               i.title as incidentTitle,
               i.urgency as incidentUrgency,
               COALESCE(i.lifecycle_state, 'received') as incidentLifecycleState,
               i.police_station_name as policeStationName
        FROM incident_escalations e
        JOIN incidents i ON e.incident_id = i.id
        LEFT JOIN districts d ON e.district_id = d.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY
          CASE WHEN e.status IN ('submitted', 'received') THEN 0 ELSE 1 END ASC,
          e.updated_at DESC,
          e.submitted_at DESC
        LIMIT ?
      `)
      .all(...params, limit);
  }

  static getEscalationWithHistory(escalationId: string) {
    const escalation = db
      .prepare(`
        SELECT ${ESCALATION_SELECT_COLUMNS},
               d.name as districtName,
               d.code as districtCode,
               COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as incidentReferenceNumber,
               i.title as incidentTitle,
               i.urgency as incidentUrgency,
               COALESCE(i.lifecycle_state, 'received') as incidentLifecycleState,
               i.police_station_name as policeStationName
        FROM incident_escalations e
        JOIN incidents i ON e.incident_id = i.id
        LEFT JOIN districts d ON e.district_id = d.id
        WHERE e.id = ?
      `)
      .get(escalationId) as any;

    if (!escalation) return null;

    const incident = IncidentService.getIncidentById(escalation.incidentId);
    const allTimeline = IncidentService.getIncidentTimeline(escalation.incidentId);
    const timeline = allTimeline.filter(
      t => t.eventType.startsWith('escalation.') || t.detailsJson?.includes(escalationId)
    );

    let relatedIncidents: any[] = [];
    if (escalation.relatedIncidentIds) {
      try {
        const ids = JSON.parse(escalation.relatedIncidentIds);
        if (Array.isArray(ids) && ids.length > 0) {
          relatedIncidents = ids
            .map(id => IncidentService.getIncidentById(String(id)))
            .filter(Boolean);
        }
      } catch {
        relatedIncidents = [];
      }
    }

    return { escalation, incident, timeline, allTimeline, relatedIncidents };
  }

  /**
   * Submits a District -> State HQ escalation while strictly preserving incident ownership,
   * originating City/District context, active lifecycle state, and existing assignments.
   */
  static submitDistrictToStateEscalation(input: {
    incidentId: string;
    actorId: string;
    actorName: string;
    actorRole: UserRole;
    authoritativeDistrictId: string;
    category: EscalationCategory;
    reason: string;
    supportingNotes?: string;
    relatedIncidentIds?: string[];
    ipAddress?: string | null;
  }) {
    if (input.actorRole !== 'dispatcher' && input.actorRole !== 'state_admin') {
      throw new EscalationError(
        'Forbidden: Only District Dispatch or State Admin may submit District-to-State escalations.',
        403
      );
    }
    const cleanReason = input.reason?.trim();
    if (!cleanReason) {
      throw new EscalationError('Explicit escalation reason is required.', 400);
    }
    if (!ESCALATION_CATEGORIES.includes(input.category)) {
      throw new EscalationError('Valid escalation category is required.', 400);
    }

    let createdId = '';

    const tx = db.transaction(() => {
      const inc = IncidentService.getIncidentById(input.incidentId);
      if (!inc) throw new EscalationError('Incident not found.', 404);
      if (inc.mergedIntoIncidentId) {
        throw new EscalationError(
          `Incident ${inc.id} was merged into ${inc.mergedIntoIncidentId}. Escalate the surviving incident instead.`,
          409
        );
      }

      const targetDistrictId =
        input.actorRole === 'state_admin' ? inc.districtId || input.authoritativeDistrictId : input.authoritativeDistrictId;
      if (input.actorRole === 'dispatcher' && inc.districtId && inc.districtId !== input.authoritativeDistrictId) {
        throw new EscalationError('Forbidden: Incident belongs to another District.', 403);
      }

      const existingOpen = db
        .prepare(`
          SELECT id, status FROM incident_escalations
          WHERE incident_id = ?
            AND authority_level = 'state'
            AND status NOT IN ('resolved', 'closed', 'dismissed')
          LIMIT 1
        `)
        .get(inc.id) as { id: string; status: string } | undefined;

      if (existingOpen) {
        throw new EscalationError(
          `An active State escalation (${existingOpen.id}, status=${existingOpen.status}) is already open for this incident.`,
          409
        );
      }

      const verifiedRelatedIds: string[] = [];
      if (Array.isArray(input.relatedIncidentIds)) {
        for (const rawRelId of input.relatedIncidentIds) {
          const cleanRel = String(rawRelId || '').trim();
          if (!cleanRel || cleanRel === inc.id) continue;
          const relInc = IncidentService.getIncidentById(cleanRel);
          if (!relInc) throw new EscalationError(`Referenced incident ${cleanRel} does not exist.`, 400);
          if (input.actorRole === 'dispatcher' && relInc.districtId !== targetDistrictId) {
            throw new EscalationError(`Forbidden: Referenced incident ${cleanRel} belongs to another district.`, 403);
          }
          verifiedRelatedIds.push(relInc.id);
        }
      }

      const now = Date.now();
      const id = `esc_${crypto.randomUUID()}`;
      createdId = id;

      db.prepare(`
        INSERT INTO incident_escalations (
          id, incident_id, district_id, city_id, city_name, police_station_id,
          authority_level, category, reason, supporting_notes, related_incident_ids,
          status, submitted_by, submitted_by_name, submitted_by_role, submitted_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'state', ?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?)
      `).run(
        id,
        inc.id,
        targetDistrictId,
        inc.cityId || null,
        inc.cityName || null,
        inc.policeStationId || null,
        input.category,
        cleanReason,
        input.supportingNotes?.trim() || null,
        verifiedRelatedIds.length > 0 ? JSON.stringify(verifiedRelatedIds) : null,
        input.actorId,
        input.actorName,
        input.actorRole,
        now,
        now
      );

      db.prepare(`
        UPDATE incidents
        SET escalated_at = COALESCE(escalated_at, ?),
            updated_at = ?
        WHERE id = ?
      `).run(now, now, inc.id);

      IncidentService.appendTimelineRecord({
        incidentId: inc.id,
        districtId: targetDistrictId,
        cityId: inc.cityId || null,
        policeStationId: inc.policeStationId || null,
        actorId: input.actorId,
        actorName: input.actorName,
        actorRole: input.actorRole,
        eventType: 'escalation.submitted_state',
        summary: `Escalation ${id} (${input.category}) submitted to State Command HQ from District ${targetDistrictId}: ${cleanReason}`,
        details: {
          escalationId: id,
          authorityLevel: 'state',
          category: input.category,
          relatedIncidentIds: verifiedRelatedIds
        },
        occurredAt: now
      });

      AuditService.log(
        input.actorId,
        `Submitted District-to-State escalation ${id} for incident ${inc.referenceNumber || inc.id} from ${targetDistrictId} (${input.category})`,
        input.ipAddress || null,
        targetDistrictId,
        { cityId: inc.cityId || null, category: 'escalation', targetId: id }
      );
    });

    tx();
    return this.getEscalationById(createdId)!;
  }

  /**
   * Submits an authoritative City -> Parent District escalation without closing,
   * resolving, or relinquishing ownership of the City incident.
   */
  static submitEscalation(input: {
    incidentId: string;
    actorId: string;
    actorName: string;
    actorRole: UserRole;
    authoritativeCityId: string | null;
    category: EscalationCategory;
    reason: string;
    supportingNotes?: string;
    relatedIncidentIds?: string[];
    ipAddress?: string | null;
  }) {
    const cleanReason = input.reason?.trim();
    if (!cleanReason) {
      throw new EscalationError('Explicit escalation reason is required.', 400);
    }
    if (!ESCALATION_CATEGORIES.includes(input.category)) {
      throw new EscalationError('Valid escalation category is required.', 400);
    }

    let createdId = '';

    const tx = db.transaction(() => {
      const inc = IncidentService.getIncidentById(input.incidentId);
      if (!inc) {
        throw new EscalationError('Incident not found.', 404);
      }
      if (inc.mergedIntoIncidentId) {
        throw new EscalationError(
          `Incident ${inc.id} was merged into ${inc.mergedIntoIncidentId}. Escalate the surviving incident instead.`,
          409
        );
      }

      const resolvedCityId = input.authoritativeCityId || inc.cityId || null;
      if (!resolvedCityId) {
        throw new EscalationError(
          'Cannot resolve authoritative City/Jurisdiction for this incident.',
          400
        );
      }
      if (input.authoritativeCityId && inc.cityId && inc.cityId !== input.authoritativeCityId) {
        throw new EscalationError('Forbidden: Incident belongs to another City/Jurisdiction.', 403);
      }

      const city = StationDirectoryService.getCityById(resolvedCityId);
      if (!city) {
        throw new EscalationError(`City ${resolvedCityId} record not found.`, 404);
      }
      if (city.status !== 'active') {
        throw new EscalationError(`Jurisdiction ${city.name} is inactive.`, 409);
      }
      if (!city.districtId) {
        throw new EscalationError(`Parent District is missing on City ${city.id}.`, 409);
      }

      // Check for an already-open non-terminal escalation on the same incident
      const existingOpen = db
        .prepare(`
          SELECT id, status FROM incident_escalations
          WHERE incident_id = ?
            AND status NOT IN ('resolved', 'closed', 'dismissed')
          LIMIT 1
        `)
        .get(inc.id) as { id: string; status: string } | undefined;

      if (existingOpen) {
        throw new EscalationError(
          `An active escalation (${existingOpen.id}, status=${existingOpen.status}) is already open for this incident.`,
          409
        );
      }

      // Validate related incident references stay inside same City
      const verifiedRelatedIds: string[] = [];
      if (Array.isArray(input.relatedIncidentIds)) {
        for (const rawRelId of input.relatedIncidentIds) {
          const cleanRel = String(rawRelId || '').trim();
          if (!cleanRel || cleanRel === inc.id) continue;
          const relInc = IncidentService.getIncidentById(cleanRel);
          if (!relInc) {
            throw new EscalationError(`Referenced incident ${cleanRel} does not exist.`, 400);
          }
          if (relInc.cityId && relInc.cityId !== city.id) {
            throw new EscalationError(`Forbidden: Referenced incident ${cleanRel} belongs to another city.`, 403);
          }
          verifiedRelatedIds.push(relInc.id);
        }
      }

      const now = Date.now();
      const id = `esc_${crypto.randomUUID()}`;
      createdId = id;

      db.prepare(`
        INSERT INTO incident_escalations (
          id, incident_id, district_id, city_id, city_name, police_station_id,
          authority_level, category, reason, supporting_notes, related_incident_ids,
          status, submitted_by, submitted_by_name, submitted_by_role, submitted_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'district', ?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?)
      `).run(
        id,
        inc.id,
        city.districtId,
        city.id,
        city.name,
        inc.policeStationId || null,
        input.category,
        cleanReason,
        input.supportingNotes?.trim() || null,
        verifiedRelatedIds.length > 0 ? JSON.stringify(verifiedRelatedIds) : null,
        input.actorId,
        input.actorName,
        input.actorRole,
        now,
        now
      );

      // Update incident updated_at and escalated_at timestamp ONLY — do NOT alter lifecycleState, status, cityId, or assignments
      db.prepare(`
        UPDATE incidents
        SET escalated_at = COALESCE(escalated_at, ?),
            updated_at = ?
        WHERE id = ?
      `).run(now, now, inc.id);

      IncidentService.appendTimelineRecord({
        incidentId: inc.id,
        districtId: city.districtId,
        cityId: city.id,
        policeStationId: inc.policeStationId || null,
        actorId: input.actorId,
        actorName: input.actorName,
        actorRole: input.actorRole,
        eventType: 'escalation.submitted',
        summary: `Escalation ${id} (${input.category}) submitted to District Command (${city.districtId}): ${cleanReason}`,
        details: {
          escalationId: id,
          category: input.category,
          targetDistrictId: city.districtId,
          relatedIncidentIds: verifiedRelatedIds
        },
        occurredAt: now
      });

      AuditService.log(
        input.actorId,
        `Submitted escalation ${id} for incident ${inc.referenceNumber || inc.id} to District ${city.districtId} (${input.category})`,
        input.ipAddress || null,
        city.districtId,
        { cityId: city.id, category: 'escalation', targetId: id }
      );
    });

    tx();
    return this.getEscalationById(createdId)!;
  }

  /**
   * Receiving Authority (Parent District Dispatcher for city escalations, or State Admin for district->state escalations).
   * Never closes, resolves, or transfers the originating incident automatically.
   */
  static respondToEscalation(
    escalationId: string,
    actor: { id: string; name: string; role: UserRole; districtId: string },
    action:
      | 'acknowledge'
      | 'under_review'
      | 'request_info'
      | 'approve_assistance'
      | 'decline_assistance'
      | 'provide_assistance'
      | 'resolve'
      | 'close',
    payload?: { responseText?: string; infoRequest?: string },
    ipAddress: string | null = null
  ) {
    if (actor.role !== 'dispatcher' && actor.role !== 'state_admin') {
      throw new EscalationError(
        'Forbidden: Only Parent District Dispatch or State Command may acknowledge or respond to escalations.',
        403
      );
    }

    const tx = db.transaction(() => {
      const existing = this.getEscalationById(escalationId);
      if (!existing) {
        throw new EscalationError('Escalation record not found.', 404);
      }
      if (existing.authorityLevel === 'state' && actor.role !== 'state_admin') {
        throw new EscalationError(
          'Forbidden: Only State Admin Command may acknowledge or respond to District-to-State escalations.',
          403
        );
      }
      if (actor.role !== 'state_admin' && existing.districtId !== actor.districtId) {
        throw new EscalationError('Forbidden: Escalation belongs to another district.', 403);
      }
      if (existing.status === 'closed' || existing.status === 'dismissed') {
        throw new EscalationError(`Escalation is already in terminal state '${existing.status}'.`, 409);
      }

      const authorityLabel = existing.authorityLevel === 'state' ? 'State Command' : 'District';
      const now = Date.now();
      let nextStatus: EscalationStatus = existing.status;
      let ackBy = existing.acknowledgedBy || null;
      let ackName = existing.acknowledgedByName || null;
      let ackAt = existing.acknowledgedAt || null;
      let districtResp = existing.districtResponse || null;
      let infoReq = existing.additionalInfoRequest || null;
      let resolvedAt = existing.resolvedAt || null;
      let closedAt = existing.closedAt || null;

      switch (action) {
        case 'acknowledge':
          nextStatus = 'acknowledged';
          ackBy = ackBy || actor.id;
          ackName = ackName || actor.name;
          ackAt = ackAt || now;
          if (payload?.responseText?.trim()) districtResp = payload.responseText.trim();
          break;
        case 'under_review':
          nextStatus = 'under_review';
          ackBy = ackBy || actor.id;
          ackName = ackName || actor.name;
          ackAt = ackAt || now;
          if (payload?.responseText?.trim()) districtResp = payload.responseText.trim();
          break;
        case 'request_info':
          if (!payload?.infoRequest?.trim()) {
            throw new EscalationError('Specific information request details are required.', 400);
          }
          nextStatus = 'additional_info_requested';
          ackBy = ackBy || actor.id;
          ackName = ackName || actor.name;
          ackAt = ackAt || now;
          infoReq = payload.infoRequest.trim();
          break;
        case 'approve_assistance':
          nextStatus = 'assistance_approved';
          ackBy = ackBy || actor.id;
          ackName = ackName || actor.name;
          ackAt = ackAt || now;
          districtResp = payload?.responseText?.trim() || `${authorityLabel} assistance approved.`;
          break;
        case 'decline_assistance':
          if (!payload?.responseText?.trim()) {
            throw new EscalationError('Reason/response text is required when declining assistance.', 400);
          }
          nextStatus = 'assistance_declined';
          ackBy = ackBy || actor.id;
          ackName = ackName || actor.name;
          ackAt = ackAt || now;
          districtResp = payload.responseText.trim();
          break;
        case 'provide_assistance':
          nextStatus = 'assistance_provided';
          ackBy = ackBy || actor.id;
          ackName = ackName || actor.name;
          ackAt = ackAt || now;
          districtResp = payload?.responseText?.trim() || `${authorityLabel} assistance provided.`;
          break;
        case 'resolve':
          nextStatus = 'resolved';
          resolvedAt = now;
          if (payload?.responseText?.trim()) districtResp = payload.responseText.trim();
          break;
        case 'close':
          nextStatus = 'closed';
          resolvedAt = resolvedAt || now;
          closedAt = now;
          if (payload?.responseText?.trim()) districtResp = payload.responseText.trim();
          break;
      }

      db.prepare(`
        UPDATE incident_escalations
        SET status = ?,
            acknowledged_by = ?,
            acknowledged_by_name = ?,
            acknowledged_at = ?,
            district_response = ?,
            additional_info_request = ?,
            resolved_at = ?,
            closed_at = ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        nextStatus,
        ackBy,
        ackName,
        ackAt,
        districtResp,
        infoReq,
        resolvedAt,
        closedAt,
        now,
        escalationId
      );

      IncidentService.appendTimelineRecord({
        incidentId: existing.incidentId,
        districtId: existing.districtId,
        cityId: existing.cityId || null,
        policeStationId: existing.policeStationId || null,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        eventType: `escalation.${action}`,
        summary: `Escalation ${escalationId} (${authorityLabel}) updated to '${nextStatus}' by ${actor.name}${districtResp ? ` — ${districtResp}` : infoReq ? ` — Requested: ${infoReq}` : ''}`,
        details: { escalationId, authorityLevel: existing.authorityLevel, previousStatus: existing.status, newStatus: nextStatus },
        occurredAt: now
      });

      AuditService.log(
        actor.id,
        `Updated escalation ${escalationId} (${existing.status} -> ${nextStatus})`,
        ipAddress,
        existing.districtId,
        { cityId: existing.cityId || null, category: 'escalation', targetId: escalationId }
      );
    });

    tx();
    return this.getEscalationById(escalationId)!;
  }

  static provideAdditionalInfo(
    escalationId: string,
    actor: { id: string; name: string; role: UserRole; cityId?: string | null; districtId: string },
    infoText: string,
    ipAddress: string | null = null
  ) {
    const cleanInfo = infoText?.trim();
    if (!cleanInfo) {
      throw new EscalationError('Additional information response text is required.', 400);
    }
    const existing = this.getEscalationById(escalationId);
    if (!existing) throw new EscalationError('Escalation record not found.', 404);

    if (existing.authorityLevel === 'state') {
      if (actor.role !== 'state_admin' && existing.districtId !== actor.districtId) {
        throw new EscalationError('Forbidden: Escalation belongs to another district.', 403);
      }
    } else if (actor.cityId && existing.cityId !== actor.cityId) {
      throw new EscalationError('Forbidden: Escalation belongs to another city.', 403);
    }

    if (existing.status !== 'additional_info_requested') {
      throw new EscalationError('Additional info is not currently requested on this escalation.', 409);
    }

    const originLabel = existing.authorityLevel === 'state' ? `District ${existing.districtId}` : 'City';
    const now = Date.now();
    db.prepare(`
      UPDATE incident_escalations
      SET additional_info_provided = ?,
          status = 'under_review',
          updated_at = ?
      WHERE id = ?
    `).run(cleanInfo, now, escalationId);

    IncidentService.appendTimelineRecord({
      incidentId: existing.incidentId,
      districtId: existing.districtId,
      cityId: existing.cityId || null,
      policeStationId: existing.policeStationId || null,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      eventType: 'escalation.info_provided',
      summary: `${originLabel} submitted additional information for escalation ${escalationId}: ${cleanInfo}`,
      details: { escalationId },
      occurredAt: now
    });

    AuditService.log(
      actor.id,
      `Provided additional info for escalation ${escalationId}`,
      ipAddress,
      existing.districtId,
      { cityId: existing.cityId || null, category: 'escalation', targetId: escalationId }
    );

    return this.getEscalationById(escalationId)!;
  }

  static getAttentionCandidates(scope: {
    districtId: string;
    cityId?: string | null;
    policeStationId?: string | null;
  }) {
    const settings = scope.cityId ? this.getCitySettings(scope.cityId) : null;
    const now = Date.now();

    const conds: string[] = [
      'i.district_id = ?',
      'i.merged_into_incident_id IS NULL',
      "COALESCE(i.lifecycle_state, 'received') NOT IN ('resolved', 'closed', 'unable_to_verify', 'accidental_cancelled')",
      "i.status != 'Closed'"
    ];
    const params: any[] = [scope.districtId];
    if (scope.cityId) {
      conds.push('(i.city_id = ? OR i.police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))');
      params.push(scope.cityId, scope.cityId);
    }
    if (scope.policeStationId) {
      conds.push('i.police_station_id = ?');
      params.push(scope.policeStationId);
    }

    const incidents = db
      .prepare(`
        SELECT i.id,
               COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as referenceNumber,
               i.title, i.category, i.priority,
               COALESCE(i.urgency, CASE i.priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high' WHEN 'P3' THEN 'medium' ELSE 'low' END) as urgency,
               COALESCE(i.confidence, 'unknown') as confidence,
               COALESCE(i.lifecycle_state, 'received') as lifecycleState,
               i.operator_acknowledged_at as operatorAcknowledgedAt,
               i.police_station_id as policeStationId,
               i.police_station_name as policeStationName,
               i.timestamp
        FROM incidents i
        WHERE ${conds.join(' AND ')}
        ORDER BY i.timestamp ASC
        LIMIT 100
      `)
      .all(...params) as Array<any>;

    const items: AttentionCandidate[] = [];

    for (const inc of incidents) {
      const assignments = db
        .prepare(`
          SELECT id, status, assigned_at as assignedAt, acknowledged_at as acknowledgedAt
          FROM dispatch_assignments
          WHERE incident_id = ?
        `)
        .all(inc.id) as Array<{ id: string; status: string; assignedAt: number; acknowledgedAt: number | null }>;

      const activeAssignments = assignments.filter(a =>
        ['pending', 'assigned', 'acknowledged', 'en_route', 'on_scene', 'assistance_provided'].includes(a.status)
      );

      const openEsc = db
        .prepare(`
          SELECT id, status, submitted_at as submittedAt, acknowledged_at as acknowledgedAt
          FROM incident_escalations
          WHERE incident_id = ? AND status NOT IN ('resolved', 'closed', 'dismissed')
          ORDER BY submitted_at DESC LIMIT 1
        `)
        .get(inc.id) as { id: string; status: string; submittedAt: number; acknowledgedAt: number | null } | undefined;

      const indicators: AttentionIndicator[] = [];
      const ageMs = Math.max(0, now - inc.timestamp);

      if (inc.urgency === 'critical' && !inc.operatorAcknowledgedAt) {
        indicators.push({
          code: 'critical_unacknowledged',
          label: 'Critical Incident Unacknowledged',
          detail: 'High-severity SOS/incident has not yet received operator acknowledgement.'
        });
      }

      if (assignments.length === 0) {
        indicators.push({
          code: 'unassigned_active',
          label: 'No Dispatch Assignment',
          detail: 'Active incident currently has zero response units assigned.'
        });
      } else if (activeAssignments.length === 0) {
        indicators.push({
          code: 'all_responders_unavailable',
          label: 'All Assigned Responders Inactive / Unavailable',
          detail: 'Previous dispatch assignments are unavailable, unable to locate, or cancelled; incident needs re-dispatch or escalation.'
        });
      }

      if (openEsc && !openEsc.acknowledgedAt && openEsc.status === 'submitted') {
        indicators.push({
          code: 'escalation_awaiting_ack',
          label: 'Escalation Awaiting District Acknowledgement',
          detail: `Escalation ${openEsc.id} submitted; no District acknowledgement received yet.`
        });
      }

      // Only apply delay thresholds if configured explicitly in city_operational_settings
      if (settings?.ackDelayThresholdMin && !inc.operatorAcknowledgedAt) {
        const threshMs = settings.ackDelayThresholdMin * 60_000;
        if (ageMs > threshMs) {
          indicators.push({
            code: 'ack_delay_exceeded',
            label: 'Acknowledgement Delay Threshold Exceeded',
            detail: `Unacknowledged for ${Math.round(ageMs / 60_000)}m (configured threshold: ${settings.ackDelayThresholdMin}m).`,
            thresholdConfigured: settings.ackDelayThresholdMin
          });
        }
      }

      if (
        settings?.verificationDelayThresholdMin &&
        inc.confidence !== 'verified' &&
        !['confirmed', 'unable_to_verify', 'accidental_cancelled'].includes(inc.lifecycleState)
      ) {
        const threshMs = settings.verificationDelayThresholdMin * 60_000;
        if (ageMs > threshMs) {
          indicators.push({
            code: 'verification_delay_exceeded',
            label: 'Verification Delay Threshold Exceeded',
            detail: `Pending verification for ${Math.round(ageMs / 60_000)}m (configured threshold: ${settings.verificationDelayThresholdMin}m).`,
            thresholdConfigured: settings.verificationDelayThresholdMin
          });
        }
      }

      if (settings?.assignmentAckThresholdMin) {
        const threshMs = settings.assignmentAckThresholdMin * 60_000;
        const stalledAsn = activeAssignments.find(
          a => (a.status === 'assigned' || a.status === 'pending') && !a.acknowledgedAt && now - a.assignedAt > threshMs
        );
        if (stalledAsn) {
          indicators.push({
            code: 'assignment_ack_delay_exceeded',
            label: 'Responder Assignment Unacknowledged',
            detail: `Assignment ${stalledAsn.id} unacknowledged past configured ${settings.assignmentAckThresholdMin}m limit.`,
            thresholdConfigured: settings.assignmentAckThresholdMin
          });
        }
      }

      if (indicators.length > 0) {
        const latestDecision = db
          .prepare(`
            SELECT decision, indicator_code as indicatorCode, reason,
                   decided_by_name as decidedByName, decided_at as decidedAt, expires_at as expiresAt
            FROM escalation_attention_decisions
            WHERE incident_id = ?
            ORDER BY decided_at DESC LIMIT 1
          `)
          .get(inc.id) as any;

        const validDecision =
          latestDecision && (!latestDecision.expiresAt || latestDecision.expiresAt > now)
            ? {
                decision: latestDecision.decision,
                indicatorCode: latestDecision.indicatorCode,
                reason: latestDecision.reason,
                decidedByName: latestDecision.decidedByName,
                decidedAt: latestDecision.decidedAt
              }
            : null;

        items.push({
          incidentId: inc.id,
          referenceNumber: inc.referenceNumber,
          title: inc.title,
          category: inc.category,
          urgency: inc.urgency,
          confidence: inc.confidence,
          lifecycleState: inc.lifecycleState,
          policeStationId: inc.policeStationId,
          policeStationName: inc.policeStationName,
          createdAt: inc.timestamp,
          ageMs,
          activeAssignmentCount: activeAssignments.length,
          hasActiveEscalation: Boolean(openEsc),
          indicators,
          recentDecision: validDecision
        });
      }
    }

    return {
      items,
      thresholdPolicy: {
        ackDelayThresholdMin: settings?.ackDelayThresholdMin ?? null,
        verificationDelayThresholdMin: settings?.verificationDelayThresholdMin ?? null,
        assignmentAckThresholdMin: settings?.assignmentAckThresholdMin ?? null,
        thresholdsConfigured: Boolean(
          settings?.ackDelayThresholdMin ||
            settings?.verificationDelayThresholdMin ||
            settings?.assignmentAckThresholdMin
        )
      }
    };
  }

  static recordAttentionDecision(input: {
    incidentId: string;
    cityId: string;
    indicatorCode: string;
    decision: 'dismissed' | 'deferred';
    reason: string;
    actorId: string;
    actorName: string;
    actorRole: UserRole;
    deferMinutes?: number;
    ipAddress?: string | null;
  }) {
    const cleanReason = input.reason?.trim();
    if (!cleanReason) {
      throw new EscalationError('Decision reason is required.', 400);
    }
    const inc = IncidentService.getIncidentById(input.incidentId);
    if (!inc) throw new EscalationError('Incident not found.', 404);
    if (inc.cityId && inc.cityId !== input.cityId) {
      throw new EscalationError('Forbidden: Incident is outside your City/Jurisdiction.', 403);
    }
    const city = StationDirectoryService.getCityById(input.cityId);
    if (!city) throw new EscalationError('City record not found.', 404);

    const now = Date.now();
    const expiresAt =
      input.decision === 'deferred'
        ? now + Math.min(Math.max(input.deferMinutes || 60, 5), 1440) * 60_000
        : null;
    const id = `dec_${crypto.randomUUID()}`;

    db.prepare(`
      INSERT INTO escalation_attention_decisions
        (id, incident_id, district_id, city_id, indicator_code, decision, reason, decided_by, decided_by_name, decided_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      inc.id,
      city.districtId,
      city.id,
      input.indicatorCode || 'general',
      input.decision,
      cleanReason,
      input.actorId,
      input.actorName,
      now,
      expiresAt
    );

    IncidentService.appendTimelineRecord({
      incidentId: inc.id,
      districtId: city.districtId,
      cityId: city.id,
      policeStationId: inc.policeStationId || null,
      actorId: input.actorId,
      actorName: input.actorName,
      actorRole: input.actorRole,
      eventType: `attention.${input.decision}`,
      summary: `Attention flag '${input.indicatorCode}' ${input.decision} by ${input.actorName}: ${cleanReason}`,
      details: { decisionId: id, indicatorCode: input.indicatorCode, expiresAt },
      occurredAt: now
    });

    AuditService.log(
      input.actorId,
      `Attention flag ${input.decision} on ${inc.referenceNumber || inc.id} (${input.indicatorCode}): ${cleanReason}`,
      input.ipAddress || null,
      city.districtId,
      { cityId: city.id, category: 'escalation', targetId: inc.id }
    );

    return {
      id,
      incidentId: inc.id,
      indicatorCode: input.indicatorCode,
      decision: input.decision,
      reason: cleanReason,
      decidedByName: input.actorName,
      decidedAt: now,
      expiresAt
    };
  }
}
