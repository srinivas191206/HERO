import db from '../../config/db';
import { AuditService } from '../audit/AuditService';
import { ACTIVE_ASSIGNMENT_STATUSES, DispatchService } from '../incident/DispatchService';
import { EscalationService } from '../incident/EscalationService';
import { IncidentService } from '../incident/IncidentService';
import { StationDirectoryService } from '../station/StationDirectoryService';
import type { UserRole } from '../../types';

export interface DistrictOperationalSettings {
  districtId: string;
  controlRoomLabel: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  notifyCriticalSos: boolean;
  notifyCityEscalations: boolean;
  notifyStateUpdates: boolean;
  escalationAckThresholdMin: number | null;
  unassignedCriticalThresholdMin: number | null;
  defaultHistoryWindowDays: number;
  coordinationGuidance: string | null;
  updatedBy: string | null;
  updatedByName: string | null;
  updatedAt: number | null;
}

export class DistrictPortalError extends Error {
  readonly code: number;
  constructor(message: string, code = 400) {
    super(message);
    this.name = 'DistrictPortalError';
    this.code = code;
  }
}

const TERMINAL_LIFECYCLE_SQL = "('resolved', 'closed', 'unable_to_verify', 'accidental_cancelled')";

function activeAsnPlaceholders(): string {
  return ACTIVE_ASSIGNMENT_STATUSES.map(() => '?').join(', ');
}

export function classifyOfficerAvailability(
  status: string,
  lastHeartbeat: number | null | undefined,
  activeAssignmentCount: number
): 'available' | 'busy' | 'unavailable' | 'unknown' {
  if (['Offline', 'Lost Connection', 'Emergency'].includes(status)) {
    return lastHeartbeat ? 'unavailable' : 'unknown';
  }
  if (activeAssignmentCount > 0 || ['Busy', 'Assigned'].includes(status)) {
    return 'busy';
  }
  if (['Available', 'Patrolling'].includes(status)) {
    return 'available';
  }
  return 'unknown';
}

export class DistrictPortalService {
  static getDistrictProfile(districtId: string) {
    return db
      .prepare(
        `SELECT id, code, name, state_name as stateName, center_lat as centerLat,
                center_lng as centerLng, status, last_sync_at as lastSyncAt, created_at as createdAt
         FROM districts WHERE id = ?`
      )
      .get(districtId) as
      | {
          id: string;
          code: string;
          name: string;
          stateName: string;
          centerLat: number;
          centerLng: number;
          status: string;
          lastSyncAt: number | null;
          createdAt: number;
        }
      | undefined;
  }

  static getDistrictSettings(districtId: string): DistrictOperationalSettings {
    const dist = this.getDistrictProfile(districtId);
    if (!dist) {
      throw new DistrictPortalError(`District ${districtId} not found.`, 404);
    }

    const row = db
      .prepare(
        `SELECT district_id as districtId,
                control_room_label as controlRoomLabel,
                contact_phone as contactPhone,
                contact_email as contactEmail,
                notify_critical_sos as notifyCriticalSos,
                notify_city_escalations as notifyCityEscalations,
                notify_state_updates as notifyStateUpdates,
                escalation_ack_threshold_min as escalationAckThresholdMin,
                unassigned_critical_threshold_min as unassignedCriticalThresholdMin,
                default_history_window_days as defaultHistoryWindowDays,
                coordination_guidance as coordinationGuidance,
                updated_by as updatedBy,
                updated_by_name as updatedByName,
                updated_at as updatedAt
         FROM district_operational_settings WHERE district_id = ?`
      )
      .get(districtId) as any;

    if (!row) {
      return {
        districtId: dist.id,
        controlRoomLabel: `${dist.name} Command Center`,
        contactPhone: null,
        contactEmail: null,
        notifyCriticalSos: true,
        notifyCityEscalations: true,
        notifyStateUpdates: true,
        escalationAckThresholdMin: null,
        unassignedCriticalThresholdMin: null,
        defaultHistoryWindowDays: 30,
        coordinationGuidance: null,
        updatedBy: null,
        updatedByName: null,
        updatedAt: null
      };
    }

    return {
      ...row,
      notifyCriticalSos: Boolean(row.notifyCriticalSos),
      notifyCityEscalations: Boolean(row.notifyCityEscalations),
      notifyStateUpdates: Boolean(row.notifyStateUpdates)
    };
  }

  static updateDistrictSettings(
    districtId: string,
    actor: { id: string; name: string; role: UserRole },
    patch: {
      controlRoomLabel?: string | null;
      contactPhone?: string | null;
      contactEmail?: string | null;
      notifyCriticalSos?: boolean;
      notifyCityEscalations?: boolean;
      notifyStateUpdates?: boolean;
      escalationAckThresholdMin?: number | null;
      unassignedCriticalThresholdMin?: number | null;
      defaultHistoryWindowDays?: number;
      coordinationGuidance?: string | null;
    },
    ipAddress: string | null = null
  ): DistrictOperationalSettings {
    const current = this.getDistrictSettings(districtId);
    const dist = this.getDistrictProfile(districtId)!;
    const now = Date.now();

    const sanitizeThreshold = (val: number | null | undefined, existingVal: number | null): number | null => {
      if (val === undefined) return existingVal;
      if (val === null) return null;
      if (!Number.isFinite(val) || val < 1 || val > 1440) {
        throw new DistrictPortalError('Delay thresholds must be between 1 and 1440 minutes, or cleared (null).', 400);
      }
      return Math.round(val);
    };

    const nextWindowDays =
      patch.defaultHistoryWindowDays !== undefined
        ? Math.min(Math.max(Math.round(Number(patch.defaultHistoryWindowDays) || 30), 1), 365)
        : current.defaultHistoryWindowDays;

    const next: DistrictOperationalSettings = {
      districtId: dist.id,
      controlRoomLabel:
        patch.controlRoomLabel !== undefined
          ? patch.controlRoomLabel?.trim() || null
          : current.controlRoomLabel || `${dist.name} Command Center`,
      contactPhone: patch.contactPhone !== undefined ? patch.contactPhone?.trim() || null : current.contactPhone,
      contactEmail: patch.contactEmail !== undefined ? patch.contactEmail?.trim() || null : current.contactEmail,
      notifyCriticalSos:
        patch.notifyCriticalSos !== undefined ? Boolean(patch.notifyCriticalSos) : current.notifyCriticalSos,
      notifyCityEscalations:
        patch.notifyCityEscalations !== undefined
          ? Boolean(patch.notifyCityEscalations)
          : current.notifyCityEscalations,
      notifyStateUpdates:
        patch.notifyStateUpdates !== undefined ? Boolean(patch.notifyStateUpdates) : current.notifyStateUpdates,
      escalationAckThresholdMin: sanitizeThreshold(
        patch.escalationAckThresholdMin,
        current.escalationAckThresholdMin
      ),
      unassignedCriticalThresholdMin: sanitizeThreshold(
        patch.unassignedCriticalThresholdMin,
        current.unassignedCriticalThresholdMin
      ),
      defaultHistoryWindowDays: nextWindowDays,
      coordinationGuidance:
        patch.coordinationGuidance !== undefined
          ? patch.coordinationGuidance?.trim() || null
          : current.coordinationGuidance,
      updatedBy: actor.id,
      updatedByName: actor.name,
      updatedAt: now
    };

    db.prepare(`
      INSERT INTO district_operational_settings (
        district_id, control_room_label, contact_phone, contact_email,
        notify_critical_sos, notify_city_escalations, notify_state_updates,
        escalation_ack_threshold_min, unassigned_critical_threshold_min,
        default_history_window_days, coordination_guidance,
        updated_by, updated_by_name, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(district_id) DO UPDATE SET
        control_room_label = excluded.control_room_label,
        contact_phone = excluded.contact_phone,
        contact_email = excluded.contact_email,
        notify_critical_sos = excluded.notify_critical_sos,
        notify_city_escalations = excluded.notify_city_escalations,
        notify_state_updates = excluded.notify_state_updates,
        escalation_ack_threshold_min = excluded.escalation_ack_threshold_min,
        unassigned_critical_threshold_min = excluded.unassigned_critical_threshold_min,
        default_history_window_days = excluded.default_history_window_days,
        coordination_guidance = excluded.coordination_guidance,
        updated_by = excluded.updated_by,
        updated_by_name = excluded.updated_by_name,
        updated_at = excluded.updated_at
    `).run(
      next.districtId,
      next.controlRoomLabel,
      next.contactPhone,
      next.contactEmail,
      next.notifyCriticalSos ? 1 : 0,
      next.notifyCityEscalations ? 1 : 0,
      next.notifyStateUpdates ? 1 : 0,
      next.escalationAckThresholdMin,
      next.unassignedCriticalThresholdMin,
      next.defaultHistoryWindowDays,
      next.coordinationGuidance,
      actor.id,
      actor.name,
      now
    );

    AuditService.log(
      actor.id,
      `Updated district operational settings for ${dist.name} (${dist.id})`,
      ipAddress,
      dist.id,
      { category: 'settings', targetId: dist.id }
    );

    return next;
  }

  static getDistrictOverview(districtId: string) {
    const district = this.getDistrictProfile(districtId);
    if (!district) {
      throw new DistrictPortalError(`District ${districtId} not found.`, 404);
    }

    const cities = StationDirectoryService.getCitiesByDistrict(districtId, { includeInactive: true });

    const stationCounts = db
      .prepare(
        `SELECT COUNT(*) as totalStations,
                SUM(CASE WHEN city_id IS NOT NULL THEN 1 ELSE 0 END) as mappedStations,
                SUM(CASE WHEN city_id IS NULL THEN 1 ELSE 0 END) as unmappedStations,
                SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as activeStations,
                SUM(CASE WHEN status = 'standby' THEN 1 ELSE 0 END) as standbyStations
         FROM police_stations WHERE district_id = ?`
      )
      .get(districtId) as {
      totalStations: number;
      mappedStations: number | null;
      unmappedStations: number | null;
      activeStations: number | null;
      standbyStations: number | null;
    };

    const incidentCounts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND status != 'Closed' THEN 1 ELSE 0 END) as activeIncidents,
           SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND status != 'Closed' AND (urgency = 'critical' OR priority = 'P1') THEN 1 ELSE 0 END) as criticalIncidents,
           SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND status != 'Closed' AND COALESCE(confidence, 'unknown') != 'verified' AND COALESCE(lifecycle_state, 'received') != 'confirmed' THEN 1 ELSE 0 END) as awaitingVerification,
           SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND status != 'Closed' AND NOT EXISTS (SELECT 1 FROM dispatch_assignments da WHERE da.incident_id = incidents.id AND da.status IN (${activeAsnPlaceholders()})) THEN 1 ELSE 0 END) as awaitingResponse,
           SUM(CASE WHEN merged_into_incident_id IS NULL AND (COALESCE(lifecycle_state, 'received') IN ('resolved', 'closed') OR status IN ('Resolved', 'Closed')) THEN 1 ELSE 0 END) as resolvedIncidents,
           SUM(CASE WHEN merged_into_incident_id IS NOT NULL THEN 1 ELSE 0 END) as mergedOutIncidents
         FROM incidents WHERE district_id = ?`
      )
      .get(...ACTIVE_ASSIGNMENT_STATUSES, districtId) as any;

    const escalations = EscalationService.listStateEscalations({
      authorityLevel: 'all',
      districtId,
      limit: 300
    }) as Array<any>;

    const openCityEscs = escalations.filter(
      e => e.authorityLevel === 'district' && !['resolved', 'closed', 'dismissed'].includes(e.status)
    );
    const unackCityEscs = openCityEscs.filter(e => !e.acknowledgedAt && ['submitted', 'received'].includes(e.status));
    const awaitingInfoCityEscs = openCityEscs.filter(e => e.status === 'additional_info_requested');

    const openStateEscs = escalations.filter(
      e => e.authorityLevel === 'state' && !['resolved', 'closed', 'dismissed'].includes(e.status)
    );
    const awaitingStateResponse = openStateEscs.filter(e =>
      ['submitted', 'received', 'acknowledged', 'under_review'].includes(e.status)
    );
    const stateResponsesAwaitingAction = openStateEscs.filter(e =>
      ['additional_info_requested', 'assistance_approved', 'assistance_declined', 'assistance_provided'].includes(
        e.status
      )
    );

    // Response & Officer availability across district
    const activeAsnCountsRows = db
      .prepare(
        `SELECT assignee_id as officerId, COUNT(*) as cnt
         FROM dispatch_assignments
         WHERE district_id = ? AND assignee_type = 'officer' AND status IN (${activeAsnPlaceholders()})
         GROUP BY assignee_id`
      )
      .all(districtId, ...ACTIVE_ASSIGNMENT_STATUSES) as Array<{ officerId: string; cnt: number }>;
    const activeAsnMap = new Map(activeAsnCountsRows.map(r => [r.officerId, r.cnt]));

    const officerRows = db
      .prepare(
        `SELECT u.id, u.status, u.last_heartbeat as lastHeartbeat,
                COALESCE(u.city_id, ps.city_id) as resolvedCityId
         FROM users u
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         WHERE u.district_id = ? AND u.role = 'officer' AND COALESCE(u.account_active, 1) = 1`
      )
      .all(districtId) as Array<{
      id: string;
      status: string;
      lastHeartbeat: number | null;
      resolvedCityId: string | null;
    }>;

    const countOfficersFor = (rows: typeof officerRows) => {
      let available = 0;
      let busy = 0;
      let unavailable = 0;
      let unknown = 0;
      for (const r of rows) {
        const av = classifyOfficerAvailability(r.status, r.lastHeartbeat, activeAsnMap.get(r.id) || 0);
        if (av === 'available') available += 1;
        else if (av === 'busy') busy += 1;
        else if (av === 'unavailable') unavailable += 1;
        else unknown += 1;
      }
      return { total: rows.length, available, busy, unavailable, unknown };
    };

    const districtOfficerCounts = countOfficersFor(officerRows);

    const allAssignments = db
      .prepare(
        `SELECT status, metadata FROM dispatch_assignments WHERE district_id = ?`
      )
      .all(districtId) as Array<{ status: string; metadata: string | null }>;

    const assignmentsByStatus: Record<string, number> = {};
    let activeAssignmentsCount = 0;
    let crossJurisdictionAssignmentsCount = 0;
    for (const a of allAssignments) {
      assignmentsByStatus[a.status] = (assignmentsByStatus[a.status] || 0) + 1;
      if ((ACTIVE_ASSIGNMENT_STATUSES as string[]).includes(a.status)) activeAssignmentsCount += 1;
      if (a.metadata?.includes('"crossJurisdictionSupport":true')) crossJurisdictionAssignmentsCount += 1;
    }

    const buildJurisdictionSummary = (
      meta: { id: string; code: string; name: string; jurisdictionType: string; status: string },
      matchUnmapped = false
    ) => {
      const cityCond = matchUnmapped
        ? 'city_id IS NULL'
        : '(city_id = ? OR police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))';
      const cityParams = matchUnmapped ? [] : [meta.id, meta.id];

      const counts = db
        .prepare(
          `SELECT
             SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND status != 'Closed' THEN 1 ELSE 0 END) as activeIncidents,
             SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND status != 'Closed' AND (urgency = 'critical' OR priority = 'P1') THEN 1 ELSE 0 END) as criticalIncidents,
             SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND status != 'Closed' AND COALESCE(confidence, 'unknown') != 'verified' AND COALESCE(lifecycle_state, 'received') != 'confirmed' THEN 1 ELSE 0 END) as awaitingVerification,
             SUM(CASE WHEN merged_into_incident_id IS NULL AND COALESCE(lifecycle_state, 'received') NOT IN ${TERMINAL_LIFECYCLE_SQL} AND status != 'Closed' AND NOT EXISTS (SELECT 1 FROM dispatch_assignments da WHERE da.incident_id = incidents.id AND da.status IN (${activeAsnPlaceholders()})) THEN 1 ELSE 0 END) as awaitingResponse,
             MAX(COALESCE(updated_at, timestamp)) as recentActivityAt
           FROM incidents
           WHERE district_id = ? AND ${cityCond}`
        )
        .get(...ACTIVE_ASSIGNMENT_STATUSES, districtId, ...cityParams) as any;

      const mappedStationsRow = matchUnmapped
        ? (db
            .prepare('SELECT COUNT(*) as cnt FROM police_stations WHERE district_id = ? AND city_id IS NULL')
            .get(districtId) as { cnt: number })
        : (db
            .prepare('SELECT COUNT(*) as cnt FROM police_stations WHERE district_id = ? AND city_id = ?')
            .get(districtId, meta.id) as { cnt: number });

      const jEscs = escalations.filter(e =>
        matchUnmapped ? !e.cityId : e.cityId === meta.id
      );
      const pendingCityEsc = jEscs.filter(
        e => e.authorityLevel === 'district' && !['resolved', 'closed', 'dismissed'].includes(e.status)
      ).length;
      const pendingStateEsc = jEscs.filter(
        e => e.authorityLevel === 'state' && !['resolved', 'closed', 'dismissed'].includes(e.status)
      ).length;

      const jOfficers = countOfficersFor(
        officerRows.filter(o => (matchUnmapped ? !o.resolvedCityId : o.resolvedCityId === meta.id))
      );

      const activeIncidents = counts?.activeIncidents || 0;
      const criticalIncidents = counts?.criticalIncidents || 0;
      const awaitingResponse = counts?.awaitingResponse || 0;
      const pressureLevel: 'high' | 'elevated' | 'normal' =
        criticalIncidents > 0 || pendingCityEsc > 0 || (awaitingResponse > 0 && jOfficers.available === 0)
          ? 'high'
          : activeIncidents > 0 || awaitingResponse > 0
            ? 'elevated'
            : 'normal';

      const attentionReasons: string[] = [];
      if (criticalIncidents > 0) attentionReasons.push(`${criticalIncidents} critical incident(s)`);
      if (pendingCityEsc > 0) attentionReasons.push(`${pendingCityEsc} pending escalation(s)`);
      if (awaitingResponse > 0 && jOfficers.available === 0) {
        attentionReasons.push('awaiting response with 0 available officers');
      }

      return {
        cityId: meta.id,
        code: meta.code,
        name: meta.name,
        jurisdictionType: meta.jurisdictionType,
        status: meta.status,
        stationCount: mappedStationsRow?.cnt || 0,
        activeIncidents,
        criticalIncidents,
        awaitingVerification: counts?.awaitingVerification || 0,
        awaitingResponse,
        pendingCityEscalations: pendingCityEsc,
        activeStateEscalations: pendingStateEsc,
        officerCounts: jOfficers,
        pressureLevel,
        requiresAttention: attentionReasons.length > 0,
        attentionReasons,
        recentActivityAt: counts?.recentActivityAt || null
      };
    };

    const jurisdictionSummaries = cities.map(c =>
      buildJurisdictionSummary({
        id: c.id,
        code: c.code,
        name: c.name,
        jurisdictionType: c.jurisdictionType,
        status: c.status
      })
    );

    const unmappedRuralSummary = buildJurisdictionSummary(
      {
        id: 'unmapped',
        code: 'RURAL',
        name: 'Unmapped / Rural District Jurisdictions',
        jurisdictionType: 'unmapped',
        status: 'active'
      },
      true
    );

    // Shortage indicators based on real data only
    const shortageIndicators = [
      ...jurisdictionSummaries,
      ...(unmappedRuralSummary.activeIncidents > 0 ? [unmappedRuralSummary] : [])
    ]
      .filter(j => j.awaitingResponse > 0 || (j.activeIncidents > 0 && j.officerCounts.available === 0))
      .map(j => ({
        cityId: j.cityId,
        jurisdictionName: j.name,
        jurisdictionType: j.jurisdictionType,
        awaitingResponse: j.awaitingResponse,
        availableOfficers: j.officerCounts.available,
        totalOfficers: j.officerCounts.total,
        severity: j.criticalIncidents > 0 || j.officerCounts.available === 0 ? 'high' : 'moderate'
      }));

    // Real combined recent activity stream (timeline + audit logs)
    const recentTimeline = db
      .prepare(
        `SELECT it.id, it.incident_id as incidentId, it.city_id as cityId, it.actor_name as actorName,
                it.actor_role as actorRole, it.event_type as eventType, it.summary, it.occurred_at as timestamp,
                COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as incidentRef
         FROM incident_timeline it
         LEFT JOIN incidents i ON it.incident_id = i.id
         WHERE it.district_id = ?
         ORDER BY it.occurred_at DESC
         LIMIT 20`
      )
      .all(districtId) as Array<any>;

    const recentAudits = AuditService.getCityScopedLogs({ districtId }, { limit: 20 });

    const recentActivity = [
      ...recentTimeline.map(t => ({
        id: `tl_${t.id}`,
        source: 'timeline' as const,
        eventType: t.eventType,
        actorName: t.actorName || 'System',
        actorRole: t.actorRole || null,
        summary: t.summary,
        incidentId: t.incidentId,
        incidentRef: t.incidentRef,
        cityId: t.cityId || null,
        timestamp: t.timestamp
      })),
      ...recentAudits.map(a => ({
        id: `au_${a.id}`,
        source: 'audit' as const,
        eventType: a.category || 'audit',
        actorName: a.actorName || a.userId || 'System',
        actorRole: a.actorRole || null,
        summary: a.action,
        incidentId: null,
        incidentRef: null,
        cityId: a.cityId || null,
        timestamp: a.timestamp
      }))
    ]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 30);

    return {
      district,
      overview: {
        totalCities: cities.length,
        cityJurisdictions: cities.filter(c => c.jurisdictionType === 'city').length,
        campusJurisdictions: cities.filter(c => c.jurisdictionType === 'campus').length,
        totalStations: stationCounts?.totalStations || 0,
        mappedStations: stationCounts?.mappedStations || 0,
        unmappedStations: stationCounts?.unmappedStations || 0,
        activeStations: stationCounts?.activeStations || 0,
        standbyStations: stationCounts?.standbyStations || 0,
        activeIncidents: incidentCounts?.activeIncidents || 0,
        criticalIncidents: incidentCounts?.criticalIncidents || 0,
        awaitingVerification: incidentCounts?.awaitingVerification || 0,
        awaitingResponse: incidentCounts?.awaitingResponse || 0,
        resolvedIncidents: incidentCounts?.resolvedIncidents || 0,
        mergedOutIncidents: incidentCounts?.mergedOutIncidents || 0,
        pendingCityEscalations: openCityEscs.length,
        unacknowledgedCityEscalations: unackCityEscs.length,
        awaitingInfoCityEscalations: awaitingInfoCityEscs.length,
        activeStateEscalations: openStateEscs.length,
        escalationsAwaitingStateResponse: awaitingStateResponse.length,
        stateResponsesAwaitingDistrictAction: stateResponsesAwaitingAction.length
      },
      jurisdictionSummaries,
      unmappedRuralSummary,
      responseOverview: {
        activeAssignmentsCount,
        assignmentsByStatus,
        crossJurisdictionAssignmentsCount,
        officerCounts: districtOfficerCounts,
        shortageIndicators
      },
      escalationOverview: {
        incomingCityEscalations: openCityEscs.slice(0, 15),
        districtToStateEscalations: openStateEscs.slice(0, 15)
      },
      recentActivity,
      generatedAt: Date.now()
    };
  }

  static getJurisdictionDetail(districtId: string, cityId: string) {
    const city = StationDirectoryService.getCityById(cityId);
    if (!city || city.districtId !== districtId) {
      throw new DistrictPortalError('Forbidden or Not Found: Jurisdiction does not belong to this district.', 404);
    }

    const stations = StationDirectoryService.getStationsByCity(city.id).map(st => ({
      ...st,
      isCampusTestWorkspace: st.id === 'ps_kkd_aditya_hackathon'
    }));

    const incidents = IncidentService.queryIncidents({
      districtId,
      cityId: city.id,
      view: 'all',
      sort: 'urgency',
      page: 1,
      pageSize: 40
    });

    const escalations = EscalationService.listEscalations({ districtId, cityId: city.id }, { limit: 60 });
    const resources = this.getDistrictResourceDirectory(districtId, { cityId: city.id });
    const recentAudits = AuditService.getCityScopedLogs({ districtId, cityId: city.id }, { limit: 25 });

    return {
      city,
      stations,
      incidents: incidents.items,
      incidentViewCounts: incidents.viewCounts,
      escalations,
      resources,
      recentAudits
    };
  }

  static getDistrictResourceDirectory(districtId: string, options?: { cityId?: string }) {
    const cities = StationDirectoryService.getCitiesByDistrict(districtId, { includeInactive: true });
    const cityFilter = options?.cityId && options.cityId !== 'all' ? options.cityId : null;

    const stationsRaw = db
      .prepare(
        `SELECT ps.id, ps.code, ps.name, ps.district_id as districtId,
                ps.city_id as cityId, c.name as cityName, c.jurisdiction_type as jurisdictionType,
                ps.circle_name as circleName, ps.mandal_name as mandalName,
                ps.phone_no as phoneNo, ps.lat, ps.lng, ps.source, ps.status
         FROM police_stations ps
         LEFT JOIN cities c ON ps.city_id = c.id
         WHERE ps.district_id = ?
         ORDER BY CASE WHEN ps.id = 'ps_kkd_aditya_hackathon' THEN 0 ELSE 1 END,
                  CASE WHEN ps.city_id IS NOT NULL THEN 0 ELSE 1 END, ps.name ASC`
      )
      .all(districtId) as Array<any>;

    const stations = stationsRaw
      .filter(s => (!cityFilter ? true : cityFilter === 'unmapped' ? !s.cityId : s.cityId === cityFilter))
      .map(s => ({
        ...s,
        isMapped: Boolean(s.cityId),
        isCampusTestWorkspace: s.id === 'ps_kkd_aditya_hackathon'
      }));

    const activeAssignments = DispatchService.listAssignmentsEnriched({
      districtId,
      ...(cityFilter && cityFilter !== 'unmapped' ? { cityId: cityFilter } : {}),
      limit: 250
    }).filter((a: any) => (ACTIVE_ASSIGNMENT_STATUSES as string[]).includes(a.status));

    const officerAsnMap = new Map<string, any[]>();
    for (const a of activeAssignments as any[]) {
      if (a.assigneeType === 'officer') {
        const list = officerAsnMap.get(a.assigneeId) || [];
        list.push(a);
        officerAsnMap.set(a.assigneeId, list);
      }
    }

    const latestGpsStmt = db.prepare(
      `SELECT latitude, longitude, accuracy, network_quality as networkQuality, timestamp
       FROM gps_logs WHERE officer_id = ? ORDER BY timestamp DESC LIMIT 1`
    );

    const officersRaw = db
      .prepare(
        `SELECT u.id, u.badge_number as badgeNumber, u.name, u.status, u.battery,
                COALESCE(u.account_active, 1) as accountActive,
                u.team_id as teamId, t.name as teamName,
                u.district_id as districtId, COALESCE(u.city_id, ps.city_id) as cityId,
                c.name as cityName, c.jurisdiction_type as jurisdictionType,
                u.police_station_id as policeStationId, ps.name as policeStationName,
                u.last_heartbeat as lastHeartbeat
         FROM users u
         LEFT JOIN teams t ON u.team_id = t.id
         LEFT JOIN police_stations ps ON u.police_station_id = ps.id
         LEFT JOIN cities c ON COALESCE(u.city_id, ps.city_id) = c.id
         WHERE u.district_id = ? AND u.role = 'officer' AND COALESCE(u.account_active, 1) = 1
         ORDER BY u.name ASC`
      )
      .all(districtId) as Array<any>;

    const officers = officersRaw
      .filter(o => (!cityFilter ? true : cityFilter === 'unmapped' ? !o.cityId : o.cityId === cityFilter))
      .map(o => {
        const activeList = officerAsnMap.get(o.id) || [];
        const availability = classifyOfficerAvailability(o.status, o.lastHeartbeat, activeList.length);
        const gps = latestGpsStmt.get(o.id) || null;
        return {
          ...o,
          availability,
          activeAssignmentCount: activeList.length,
          currentAssignment: activeList[0] || null,
          location: gps
        };
      });

    const teamsRaw = db
      .prepare(
        `SELECT t.id, t.name, t.description, t.color, t.district_id as districtId, t.city_id as cityId,
                c.name as cityName
         FROM teams t
         LEFT JOIN cities c ON t.city_id = c.id
         WHERE t.district_id = ?
         ORDER BY t.name ASC`
      )
      .all(districtId) as Array<any>;

    const teams = teamsRaw
      .filter(t => (!cityFilter ? true : cityFilter === 'unmapped' ? !t.cityId : t.cityId === cityFilter))
      .map(t => {
        const memberCount = officersRaw.filter(o => o.teamId === t.id).length;
        const activeTeamAsns = activeAssignments.filter(
          (a: any) => a.assigneeType === 'team' && a.assigneeId === t.id
        );
        return {
          ...t,
          memberCount,
          activeAssignmentCount: activeTeamAsns.length,
          availability: activeTeamAsns.length > 0 ? ('busy' as const) : ('available' as const)
        };
      });

    const facilitiesRaw = db
      .prepare(
        `SELECT f.id, f.category, f.sub_type as subType, f.name, f.district_id as districtId,
                COALESCE(f.city_id, ps.city_id) as cityId, c.name as cityName,
                f.police_station_id as policeStationId, ps.name as policeStationName,
                f.status, f.total_capacity as totalCapacity, f.available_count as availableCount,
                f.personnel_count as personnelCount, f.lat, f.lng, f.updated_at as updatedAt
         FROM facilities f
         LEFT JOIN police_stations ps ON f.police_station_id = ps.id
         LEFT JOIN cities c ON COALESCE(f.city_id, ps.city_id) = c.id
         WHERE f.district_id = ?
         ORDER BY f.category ASC, f.name ASC`
      )
      .all(districtId) as Array<any>;

    const facilities = facilitiesRaw
      .filter(f => (!cityFilter ? true : cityFilter === 'unmapped' ? !f.cityId : f.cityId === cityFilter))
      .map(f => ({
        ...f,
        availability:
          f.status === 'offline' || f.availableCount <= 0
            ? ('unavailable' as const)
            : f.status === 'busy'
              ? ('busy' as const)
              : ('available' as const)
      }));

    const summary = {
      stations: {
        total: stations.length,
        mapped: stations.filter(s => s.isMapped).length,
        unmapped: stations.filter(s => !s.isMapped).length,
        active: stations.filter(s => s.status === 'active').length,
        standby: stations.filter(s => s.status === 'standby').length
      },
      officers: {
        total: officers.length,
        available: officers.filter(o => o.availability === 'available').length,
        busy: officers.filter(o => o.availability === 'busy').length,
        unavailable: officers.filter(o => o.availability === 'unavailable').length,
        unknown: officers.filter(o => o.availability === 'unknown').length
      },
      teams: {
        total: teams.length,
        available: teams.filter(t => t.availability === 'available').length,
        busy: teams.filter(t => t.availability === 'busy').length
      },
      facilities: {
        total: facilities.length,
        available: facilities.filter(f => f.availability === 'available').length,
        busy: facilities.filter(f => f.availability === 'busy').length,
        unavailable: facilities.filter(f => f.availability === 'unavailable').length
      },
      activeAssignmentsCount: activeAssignments.length,
      crossJurisdictionAssignmentsCount: activeAssignments.filter((a: any) =>
        a.metadata?.includes('"crossJurisdictionSupport":true')
      ).length
    };

    const distributionByJurisdiction = [
      ...cities.map(c => ({
        cityId: c.id,
        name: c.name,
        code: c.code,
        jurisdictionType: c.jurisdictionType,
        stations: stationsRaw.filter(s => s.cityId === c.id).length,
        officers: officersRaw.filter(o => o.cityId === c.id).length,
        availableOfficers: officersRaw.filter(
          o =>
            o.cityId === c.id &&
            classifyOfficerAvailability(o.status, o.lastHeartbeat, (officerAsnMap.get(o.id) || []).length) ===
              'available'
        ).length,
        facilities: facilitiesRaw.filter(f => f.cityId === c.id).length
      })),
      {
        cityId: 'unmapped',
        name: 'Unmapped / District HQ',
        code: 'UNMAPPED',
        jurisdictionType: 'unmapped',
        stations: stationsRaw.filter(s => !s.cityId).length,
        officers: officersRaw.filter(o => !o.cityId).length,
        availableOfficers: officersRaw.filter(
          o =>
            !o.cityId &&
            classifyOfficerAvailability(o.status, o.lastHeartbeat, (officerAsnMap.get(o.id) || []).length) ===
              'available'
        ).length,
        facilities: facilitiesRaw.filter(f => !f.cityId).length
      }
    ];

    return {
      summary,
      stations,
      officers,
      teams,
      facilities,
      activeAssignments,
      distributionByJurisdiction
    };
  }

  static getCoordinationOverview(districtId: string) {
    const activeResult = IncidentService.queryIncidents({
      districtId,
      view: 'active',
      sort: 'urgency',
      page: 1,
      pageSize: 60
    });

    const escalations = EscalationService.listStateEscalations({
      authorityLevel: 'all',
      districtId,
      limit: 100
    });

    const crossJurisdictionAssignments = DispatchService.listAssignmentsEnriched({
      districtId,
      limit: 120
    }).filter((a: any) => a.metadata?.includes('"crossJurisdictionSupport":true'));

    const coordinationLogs = db
      .prepare(
        `SELECT it.id, it.incident_id as incidentId, it.city_id as cityId, it.actor_id as actorId,
                it.actor_name as actorName, it.actor_role as actorRole, it.event_type as eventType,
                it.summary, it.details_json as detailsJson, it.occurred_at as occurredAt,
                COALESCE(i.reference_number, 'INC-' || UPPER(SUBSTR(REPLACE(i.id, '-', ''), 1, 10))) as incidentRef,
                i.title as incidentTitle, i.city_name as incidentCityName
         FROM incident_timeline it
         JOIN incidents i ON it.incident_id = i.id
         WHERE it.district_id = ? AND it.event_type LIKE 'coordination.%'
         ORDER BY it.occurred_at DESC
         LIMIT 60`
      )
      .all(districtId);

    return {
      incidents: activeResult.items,
      escalations,
      crossJurisdictionAssignments,
      coordinationLogs
    };
  }

  static recordCoordinationAction(input: {
    incidentId: string;
    authoritativeDistrictId: string;
    actorId: string;
    actorName: string;
    actorRole: UserRole;
    action: 'coordination_note' | 'request_cross_city_support' | 'coordination_decision';
    note: string;
    supportingCityId?: string | null;
    ipAddress?: string | null;
  }) {
    if (input.actorRole !== 'dispatcher' && input.actorRole !== 'state_admin') {
      throw new DistrictPortalError('Forbidden: Only District Command or State Admin may record District coordination actions.', 403);
    }
    const cleanNote = input.note?.trim();
    if (!cleanNote) {
      throw new DistrictPortalError('Explicit coordination note or decision text is required.', 400);
    }

    const incident = IncidentService.getIncidentById(input.incidentId);
    if (!incident) {
      throw new DistrictPortalError('Incident not found.', 404);
    }
    if (input.actorRole !== 'state_admin' && incident.districtId !== input.authoritativeDistrictId) {
      throw new DistrictPortalError('Forbidden: Incident belongs to another District.', 403);
    }
    const districtId = incident.districtId || input.authoritativeDistrictId;

    let supportingCityName: string | null = null;
    if (input.supportingCityId) {
      const city = StationDirectoryService.getCityById(input.supportingCityId);
      if (!city || city.districtId !== districtId) {
        throw new DistrictPortalError('Forbidden: Supporting city does not belong to this District.', 403);
      }
      supportingCityName = city.name;
    }

    const now = Date.now();
    const eventType =
      input.action === 'request_cross_city_support'
        ? 'coordination.cross_city_request'
        : input.action === 'coordination_decision'
          ? 'coordination.decision'
          : 'coordination.note';

    const prefix =
      input.action === 'request_cross_city_support'
        ? `Cross-city support coordination${supportingCityName ? ` (Assisting Jurisdiction: ${supportingCityName})` : ''}`
        : input.action === 'coordination_decision'
          ? 'District Command coordination decision'
          : 'District coordination note';

    const timelineEntry = IncidentService.appendTimelineRecord({
      incidentId: incident.id,
      districtId,
      cityId: incident.cityId || null,
      policeStationId: incident.policeStationId || null,
      actorId: input.actorId,
      actorName: input.actorName,
      actorRole: input.actorRole,
      eventType,
      summary: `${prefix}: ${cleanNote}`,
      details: {
        action: input.action,
        supportingCityId: input.supportingCityId || null,
        supportingCityName,
        ownershipPreserved: true
      },
      occurredAt: now
    });

    AuditService.log(
      input.actorId,
      `${prefix} on ${incident.referenceNumber || incident.id}: ${cleanNote}`,
      input.ipAddress || null,
      districtId,
      { cityId: incident.cityId || null, category: 'coordination', targetId: incident.id }
    );

    return {
      timelineEntry,
      incident,
      supportingCityId: input.supportingCityId || null,
      supportingCityName
    };
  }
}
