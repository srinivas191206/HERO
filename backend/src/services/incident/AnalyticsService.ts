import db from '../../config/db';

export interface TimingMetricSummary {
  key: string;
  label: string;
  definition: string;
  sampleCount: number;
  missingCount: number;
  meanMs: number | null;
  medianMs: number | null;
  status: 'available' | 'insufficient_data';
}

function computeStats(
  durationsMs: number[],
  totalEligible: number,
  meta: { key: string; label: string; definition: string }
): TimingMetricSummary {
  const valid = durationsMs.filter(d => Number.isFinite(d) && d >= 0).sort((a, b) => a - b);
  const sampleCount = valid.length;
  const missingCount = Math.max(0, totalEligible - sampleCount);
  if (sampleCount === 0) {
    return {
      ...meta,
      sampleCount: 0,
      missingCount,
      meanMs: null,
      medianMs: null,
      status: 'insufficient_data'
    };
  }
  const sum = valid.reduce((acc, v) => acc + v, 0);
  const meanMs = Math.round(sum / sampleCount);
  const mid = Math.floor(sampleCount / 2);
  const medianMs =
    sampleCount % 2 === 1 ? valid[mid] : Math.round((valid[mid - 1] + valid[mid]) / 2);
  return {
    ...meta,
    sampleCount,
    missingCount,
    meanMs,
    medianMs,
    status: 'available'
  };
}

export class AnalyticsService {
  /**
   * Shared aggregation core reused by both City Analytics and Statewide Incident Intelligence.
   * Merged-out incidents are reported separately and never counted as resolved operational cases.
   */
  private static computeAnalyticsForWhere(
    incConds: string[],
    incParams: Array<string | number>,
    escConds: string[],
    escParams: Array<string | number>
  ) {
    const whereClause = incConds.length > 0 ? incConds.join(' AND ') : '1=1';

    const rows = db
      .prepare(`
        SELECT i.id,
               i.district_id as districtId,
               COALESCE(i.category, 'uncategorized') as category,
               COALESCE(i.urgency, CASE i.priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high' WHEN 'P3' THEN 'medium' ELSE 'low' END) as urgency,
               COALESCE(i.lifecycle_state, 'received') as lifecycleState,
               COALESCE(i.confidence, 'unknown') as confidence,
               i.status,
               i.timestamp,
               i.operator_acknowledged_at as operatorAcknowledgedAt,
               i.resolved_at as resolvedAt,
               i.closed_at as closedAt,
               i.merged_into_incident_id as mergedIntoIncidentId,
               (SELECT MIN(e.received_at) FROM events e WHERE e.incident_id = i.id) as firstEventReceivedAt,
               (SELECT MIN(iv.created_at) FROM incident_verifications iv
                WHERE iv.incident_id = i.id
                  AND iv.action IN ('mark_verified', 'mark_confirmed', 'mark_unable_to_verify', 'mark_accidental_cancelled')) as firstHumanVerificationAt
        FROM incidents i
        WHERE ${whereClause}
        ORDER BY i.timestamp ASC
      `)
      .all(...incParams) as Array<any>;

    const mergedOutIncidents = rows.filter(r => r.mergedIntoIncidentId !== null);
    const incidents = rows.filter(r => r.mergedIntoIncidentId === null);

    const byCategory: Record<string, number> = {};
    const byUrgency: Record<string, number> = {};
    const byLifecycle: Record<string, number> = {};
    const dailyMap = new Map<string, number>();

    let verifiedConfirmed = 0;
    let unableToVerify = 0;
    let accidentalCancelled = 0;
    let pendingVerification = 0;

    let resolvedCount = 0;
    let closedCount = 0;
    let unresolvedCount = 0;

    const ackDurations: number[] = [];
    const verifyDurations: number[] = [];
    const resolveDurations: number[] = [];

    const terminalStates = new Set(['resolved', 'closed', 'unable_to_verify', 'accidental_cancelled']);

    for (const inc of incidents) {
      byCategory[inc.category] = (byCategory[inc.category] || 0) + 1;
      byUrgency[inc.urgency] = (byUrgency[inc.urgency] || 0) + 1;
      byLifecycle[inc.lifecycleState] = (byLifecycle[inc.lifecycleState] || 0) + 1;

      const dayKey = new Date(inc.timestamp).toISOString().slice(0, 10);
      dailyMap.set(dayKey, (dailyMap.get(dayKey) || 0) + 1);

      if (inc.lifecycleState === 'unable_to_verify') {
        unableToVerify += 1;
      } else if (inc.lifecycleState === 'accidental_cancelled') {
        accidentalCancelled += 1;
      } else if (inc.confidence === 'verified' || inc.lifecycleState === 'confirmed') {
        verifiedConfirmed += 1;
      } else if (!terminalStates.has(inc.lifecycleState)) {
        pendingVerification += 1;
      }

      if (inc.lifecycleState === 'resolved' || inc.status === 'Resolved') resolvedCount += 1;
      else if (inc.lifecycleState === 'closed' || inc.status === 'Closed') closedCount += 1;
      else if (!terminalStates.has(inc.lifecycleState)) unresolvedCount += 1;

      const receiptTs = inc.firstEventReceivedAt || inc.timestamp;
      if (typeof inc.operatorAcknowledgedAt === 'number' && inc.operatorAcknowledgedAt >= receiptTs) {
        ackDurations.push(inc.operatorAcknowledgedAt - receiptTs);
      }
      if (typeof inc.firstHumanVerificationAt === 'number' && inc.firstHumanVerificationAt >= inc.timestamp) {
        verifyDurations.push(inc.firstHumanVerificationAt - inc.timestamp);
      }
      if (typeof inc.resolvedAt === 'number' && inc.resolvedAt >= inc.timestamp) {
        resolveDurations.push(inc.resolvedAt - inc.timestamp);
      }
    }

    const dailyTrend = Array.from(dailyMap.entries()).map(([date, count]) => ({ date, count }));

    const incIds = incidents.map(i => i.id);
    let incidentsWithAssignments = 0;
    let incidentsWithoutAssignments = incidents.length;
    let totalAssignments = 0;
    let completedAssignments = 0;
    let cancelledAssignments = 0;
    let unableToLocateAssignments = 0;
    const assignmentsByType: Record<string, number> = { officer: 0, team: 0, station: 0, unit: 0 };

    const firstDispatchDurations: number[] = [];
    const asnAckDurations: number[] = [];
    const asnEnRouteDurations: number[] = [];

    if (incIds.length > 0) {
      const incTimestampMap = new Map<string, number>(incidents.map(i => [i.id, i.timestamp]));
      const placeholders = incIds.map(() => '?').join(',');
      const assignments = db
        .prepare(`
          SELECT id, incident_id as incidentId, assignee_type as assigneeType, status,
                 assigned_at as assignedAt, acknowledged_at as acknowledgedAt, en_route_at as enRouteAt
          FROM dispatch_assignments
          WHERE incident_id IN (${placeholders})
          ORDER BY assigned_at ASC
        `)
        .all(...incIds) as Array<any>;

      const earliestDispatchByInc = new Map<string, number>();
      const incWithAnyAsn = new Set<string>();

      totalAssignments = assignments.length;
      for (const a of assignments) {
        incWithAnyAsn.add(a.incidentId);
        assignmentsByType[a.assigneeType] = (assignmentsByType[a.assigneeType] || 0) + 1;
        if (a.status === 'completed') completedAssignments += 1;
        if (a.status === 'cancelled') cancelledAssignments += 1;
        if (a.status === 'unable_to_locate') unableToLocateAssignments += 1;

        if (!earliestDispatchByInc.has(a.incidentId)) {
          earliestDispatchByInc.set(a.incidentId, a.assignedAt);
          const createdTs = incTimestampMap.get(a.incidentId);
          if (typeof createdTs === 'number' && a.assignedAt >= createdTs) {
            firstDispatchDurations.push(a.assignedAt - createdTs);
          }
        }
        if (typeof a.acknowledgedAt === 'number' && a.acknowledgedAt >= a.assignedAt) {
          asnAckDurations.push(a.acknowledgedAt - a.assignedAt);
        }
        if (typeof a.enRouteAt === 'number' && a.enRouteAt >= a.assignedAt) {
          asnEnRouteDurations.push(a.enRouteAt - a.assignedAt);
        }
      }
      incidentsWithAssignments = incWithAnyAsn.size;
      incidentsWithoutAssignments = incidents.length - incidentsWithAssignments;
    }

    const escWhere = escConds.length > 0 ? escConds.join(' AND ') : '1=1';
    const escRows = db
      .prepare(`
        SELECT id, district_id as districtId, authority_level as authorityLevel, category, status,
               acknowledged_at as acknowledgedAt, submitted_at as submittedAt
        FROM incident_escalations
        WHERE ${escWhere}
      `)
      .all(...escParams) as Array<{
      id: string;
      districtId: string;
      authorityLevel: string;
      category: string;
      status: string;
      acknowledgedAt: number | null;
      submittedAt: number;
    }>;

    const escalationsByCategory: Record<string, number> = {};
    let escAcknowledged = 0;
    let escAwaitingResponse = 0;
    let escResolvedClosed = 0;
    for (const e of escRows) {
      escalationsByCategory[e.category] = (escalationsByCategory[e.category] || 0) + 1;
      if (e.acknowledgedAt || e.status === 'acknowledged') escAcknowledged += 1;
      if (
        e.status === 'submitted' ||
        e.status === 'received' ||
        e.status === 'under_review' ||
        e.status === 'additional_info_requested'
      ) {
        escAwaitingResponse += 1;
      }
      if (e.status === 'resolved' || e.status === 'closed') escResolvedClosed += 1;
    }

    const resolvedIncidentsEligible = incidents.filter(
      i => i.lifecycleState === 'resolved' || i.lifecycleState === 'closed' || i.status === 'Resolved' || i.status === 'Closed'
    ).length;

    const timingMetrics: TimingMetricSummary[] = [
      computeStats(ackDurations, incidents.length, {
        key: 'eventReceiptToAck',
        label: 'Event Receipt → Operator Acknowledgement',
        definition: 'Elapsed time between initial event/incident receipt and operator_acknowledged_at.'
      }),
      computeStats(verifyDurations, incidents.length, {
        key: 'incidentCreationToVerification',
        label: 'Incident Creation → Human Verification',
        definition: 'Elapsed time from incident timestamp to first recorded verification decision.'
      }),
      computeStats(firstDispatchDurations, incidentsWithAssignments, {
        key: 'incidentCreationToFirstDispatch',
        label: 'Incident Creation → First Dispatch Assignment',
        definition: 'Elapsed time from incident timestamp to earliest dispatch_assignments.assigned_at.'
      }),
      computeStats(asnAckDurations, totalAssignments, {
        key: 'assignmentCreationToAck',
        label: 'Assignment Dispatch → Responder Acknowledgement',
        definition: 'Elapsed time between dispatch assigned_at and responder acknowledged_at.'
      }),
      computeStats(asnEnRouteDurations, totalAssignments, {
        key: 'assignmentCreationToEnRoute',
        label: 'Assignment Dispatch → En Route',
        definition: 'Elapsed time between dispatch assigned_at and responder en_route_at.'
      }),
      computeStats(resolveDurations, resolvedIncidentsEligible, {
        key: 'incidentCreationToResolution',
        label: 'Incident Creation → Incident Resolution',
        definition: 'Elapsed time between incident timestamp and resolved_at (excludes merged/cancelled).'
      })
    ];

    return {
      incidentsRaw: incidents,
      mergedOutRaw: mergedOutIncidents,
      escRaw: escRows,
      volume: {
        totalOperationalIncidents: incidents.length,
        mergedOutIncidents: mergedOutIncidents.length,
        byCategory,
        byUrgency,
        byLifecycleState: byLifecycle,
        dailyTrend
      },
      verification: {
        totalRequiringReview: incidents.length,
        verifiedConfirmed,
        unableToVerify,
        accidentalCancelled,
        pendingVerification
      },
      response: {
        incidentsWithAssignments,
        incidentsWithoutAssignments,
        totalAssignments,
        completedAssignments,
        cancelledAssignments,
        unableToLocateAssignments,
        assignmentsByType
      },
      escalations: {
        submitted: escRows.length,
        acknowledged: escAcknowledged,
        awaitingResponse: escAwaitingResponse,
        resolvedOrClosed: escResolvedClosed,
        byCategory: escalationsByCategory
      },
      resolution: {
        resolved: resolvedCount,
        closed: closedCount,
        unresolved: unresolvedCount,
        mergedOut: mergedOutIncidents.length
      },
      timingMetrics,
      definitions: {
        activeIncidents: 'Excludes terminal states (resolved, closed, unable_to_verify, accidental_cancelled) and merged-out duplicates.',
        mergedExclusion: 'Merged-out incidents are counted separately and never counted as resolved operational cases.',
        assignmentVsIncident: 'Assignment completion does not close or resolve the parent incident.',
        escalationVsAck: 'Escalation submission is counted separately from actual authority acknowledgement.'
      },
      generatedAt: Date.now()
    };
  }

  static getCityAnalytics(
    scope: { districtId: string; cityId?: string | null; policeStationId?: string | null },
    filters?: {
      fromTs?: number;
      toTs?: number;
      category?: string;
      urgency?: string;
      policeStationId?: string;
    }
  ) {
    const baseConds: string[] = ['i.district_id = ?'];
    const baseParams: Array<string | number> = [scope.districtId];

    if (scope.cityId) {
      baseConds.push('(i.city_id = ? OR i.police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))');
      baseParams.push(scope.cityId, scope.cityId);
    }
    if (scope.policeStationId) {
      baseConds.push('i.police_station_id = ?');
      baseParams.push(scope.policeStationId);
    } else if (filters?.policeStationId && filters.policeStationId !== 'all') {
      baseConds.push('i.police_station_id = ?');
      baseParams.push(filters.policeStationId);
    }
    if (typeof filters?.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      baseConds.push('i.timestamp >= ?');
      baseParams.push(filters.fromTs);
    }
    if (typeof filters?.toTs === 'number' && Number.isFinite(filters.toTs)) {
      baseConds.push('i.timestamp <= ?');
      baseParams.push(filters.toTs);
    }
    if (filters?.category && filters.category !== 'all') {
      baseConds.push("COALESCE(i.category, 'uncategorized') = ?");
      baseParams.push(filters.category);
    }
    if (filters?.urgency && filters.urgency !== 'all') {
      baseConds.push(
        "COALESCE(i.urgency, CASE i.priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high' WHEN 'P3' THEN 'medium' ELSE 'low' END) = ?"
      );
      baseParams.push(filters.urgency);
    }

    const escConds: string[] = ['district_id = ?'];
    const escParams: Array<string | number> = [scope.districtId];
    if (scope.cityId) {
      escConds.push('city_id = ?');
      escParams.push(scope.cityId);
    }
    if (scope.policeStationId) {
      escConds.push('police_station_id = ?');
      escParams.push(scope.policeStationId);
    }
    if (typeof filters?.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      escConds.push('submitted_at >= ?');
      escParams.push(filters.fromTs);
    }
    if (typeof filters?.toTs === 'number' && Number.isFinite(filters.toTs)) {
      escConds.push('submitted_at <= ?');
      escParams.push(filters.toTs);
    }

    const { incidentsRaw: _i, mergedOutRaw: _m, escRaw: _e, ...publicResult } = this.computeAnalyticsForWhere(
      baseConds,
      baseParams,
      escConds,
      escParams
    );
    return publicResult;
  }

  /**
   * Computes statewide aggregated analytics across all districts (or optionally filtered by districtId),
   * reusing the shared analytics core plus per-district breakdown.
   */
  static getStateAnalytics(filters?: {
    districtId?: string;
    fromTs?: number;
    toTs?: number;
    category?: string;
    urgency?: string;
  }) {
    const incConds: string[] = [];
    const incParams: Array<string | number> = [];

    if (filters?.districtId && filters.districtId !== 'all') {
      incConds.push('i.district_id = ?');
      incParams.push(filters.districtId);
    }
    if (typeof filters?.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      incConds.push('i.timestamp >= ?');
      incParams.push(filters.fromTs);
    }
    if (typeof filters?.toTs === 'number' && Number.isFinite(filters.toTs)) {
      incConds.push('i.timestamp <= ?');
      incParams.push(filters.toTs);
    }
    if (filters?.category && filters.category !== 'all') {
      incConds.push("COALESCE(i.category, 'uncategorized') = ?");
      incParams.push(filters.category);
    }
    if (filters?.urgency && filters.urgency !== 'all') {
      incConds.push(
        "COALESCE(i.urgency, CASE i.priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high' WHEN 'P3' THEN 'medium' ELSE 'low' END) = ?"
      );
      incParams.push(filters.urgency);
    }

    const escConds: string[] = [];
    const escParams: Array<string | number> = [];
    if (filters?.districtId && filters.districtId !== 'all') {
      escConds.push('district_id = ?');
      escParams.push(filters.districtId);
    }
    if (typeof filters?.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      escConds.push('submitted_at >= ?');
      escParams.push(filters.fromTs);
    }
    if (typeof filters?.toTs === 'number' && Number.isFinite(filters.toTs)) {
      escConds.push('submitted_at <= ?');
      escParams.push(filters.toTs);
    }

    const computed = this.computeAnalyticsForWhere(incConds, incParams, escConds, escParams);

    const districts = db
      .prepare('SELECT id, code, name FROM districts ORDER BY created_at ASC')
      .all() as Array<{ id: string; code: string; name: string }>;

    const terminalStates = new Set(['resolved', 'closed', 'unable_to_verify', 'accidental_cancelled']);
    const districtBreakdown = districts
      .filter(d => !filters?.districtId || filters.districtId === 'all' || d.id === filters.districtId)
      .map(d => {
        const dIncs = computed.incidentsRaw.filter(i => i.districtId === d.id);
        const dMerged = computed.mergedOutRaw.filter(i => i.districtId === d.id);
        const dEscs = computed.escRaw.filter(e => e.districtId === d.id);
        const critical = dIncs.filter(
          i => i.urgency === 'critical' && !terminalStates.has(i.lifecycleState) && i.status !== 'Closed'
        ).length;
        const unresolved = dIncs.filter(i => !terminalStates.has(i.lifecycleState) && i.status !== 'Closed').length;
        const resolved = dIncs.filter(
          i => i.lifecycleState === 'resolved' || i.lifecycleState === 'closed' || i.status === 'Resolved' || i.status === 'Closed'
        ).length;
        const stateEscalations = dEscs.filter(e => e.authorityLevel === 'state').length;
        const pendingStateAck = dEscs.filter(
          e => e.authorityLevel === 'state' && ['submitted', 'received'].includes(e.status)
        ).length;
        return {
          districtId: d.id,
          districtCode: d.code,
          districtName: d.name,
          totalOperationalIncidents: dIncs.length,
          criticalActive: critical,
          unresolved,
          resolvedOrClosed: resolved,
          mergedOut: dMerged.length,
          stateEscalations,
          pendingStateAck
        };
      });

    const { incidentsRaw: _i, mergedOutRaw: _m, escRaw: _e, ...publicResult } = computed;
    return {
      ...publicResult,
      districtBreakdown
    };
  }

  /**
   * Computes District-level analytics (optionally filtered by jurisdiction/cityId, date window, category, urgency),
   * reusing the shared analytics core plus jurisdiction breakdown (distinguishing city vs campus vs unmapped rural)
   * and District cross-jurisdiction coordination metrics.
   */
  static getDistrictAnalytics(
    districtId: string,
    filters?: {
      cityId?: string;
      fromTs?: number;
      toTs?: number;
      category?: string;
      urgency?: string;
    }
  ) {
    const incConds: string[] = ['i.district_id = ?'];
    const incParams: Array<string | number> = [districtId];

    if (filters?.cityId && filters.cityId !== 'all') {
      if (filters.cityId === 'unmapped') {
        incConds.push('i.city_id IS NULL');
      } else {
        incConds.push(
          '(i.city_id = ? OR i.police_station_id IN (SELECT id FROM police_stations WHERE city_id = ?))'
        );
        incParams.push(filters.cityId, filters.cityId);
      }
    }
    if (typeof filters?.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      incConds.push('i.timestamp >= ?');
      incParams.push(filters.fromTs);
    }
    if (typeof filters?.toTs === 'number' && Number.isFinite(filters.toTs)) {
      incConds.push('i.timestamp <= ?');
      incParams.push(filters.toTs);
    }
    if (filters?.category && filters.category !== 'all') {
      incConds.push("COALESCE(i.category, 'uncategorized') = ?");
      incParams.push(filters.category);
    }
    if (filters?.urgency && filters.urgency !== 'all') {
      incConds.push(
        "COALESCE(i.urgency, CASE i.priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high' WHEN 'P3' THEN 'medium' ELSE 'low' END) = ?"
      );
      incParams.push(filters.urgency);
    }

    const escConds: string[] = ['district_id = ?'];
    const escParams: Array<string | number> = [districtId];
    if (filters?.cityId && filters.cityId !== 'all') {
      if (filters.cityId === 'unmapped') {
        escConds.push('city_id IS NULL');
      } else {
        escConds.push('city_id = ?');
        escParams.push(filters.cityId);
      }
    }
    if (typeof filters?.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      escConds.push('submitted_at >= ?');
      escParams.push(filters.fromTs);
    }
    if (typeof filters?.toTs === 'number' && Number.isFinite(filters.toTs)) {
      escConds.push('submitted_at <= ?');
      escParams.push(filters.toTs);
    }

    const computed = this.computeAnalyticsForWhere(incConds, incParams, escConds, escParams);

    const cityIncMap = new Map<string, string | null>();
    if (computed.incidentsRaw.length > 0 || computed.mergedOutRaw.length > 0) {
      const incCityRows = db
        .prepare(
          `SELECT i.id, COALESCE(i.city_id, ps.city_id) as cityId
           FROM incidents i
           LEFT JOIN police_stations ps ON i.police_station_id = ps.id
           WHERE i.district_id = ?`
        )
        .all(districtId) as Array<{ id: string; cityId: string | null }>;
      for (const r of incCityRows) cityIncMap.set(r.id, r.cityId || null);
    }

    const escCityRows = db
      .prepare('SELECT id, city_id as cityId FROM incident_escalations WHERE district_id = ?')
      .all(districtId) as Array<{ id: string; cityId: string | null }>;
    const escCityMap = new Map(escCityRows.map(r => [r.id, r.cityId || null]));

    const cities = db
      .prepare(
        `SELECT id, code, name, jurisdiction_type as jurisdictionType, status
         FROM cities WHERE district_id = ?
         ORDER BY CASE WHEN jurisdiction_type = 'city' THEN 0 ELSE 1 END, name ASC`
      )
      .all(districtId) as Array<{
      id: string;
      code: string;
      name: string;
      jurisdictionType: string;
      status: string;
    }>;

    const terminalStates = new Set(['resolved', 'closed', 'unable_to_verify', 'accidental_cancelled']);
    const buildBucket = (
      id: string,
      code: string,
      name: string,
      jurisdictionType: string,
      matchCity: (cid: string | null) => boolean
    ) => {
      const bIncs = computed.incidentsRaw.filter(i => matchCity(cityIncMap.get(i.id) ?? null));
      const bMerged = computed.mergedOutRaw.filter(i => matchCity(cityIncMap.get(i.id) ?? null));
      const bEscs = computed.escRaw.filter(e => matchCity(escCityMap.get(e.id) ?? null));
      return {
        cityId: id,
        code,
        name,
        jurisdictionType,
        totalOperationalIncidents: bIncs.length,
        criticalActive: bIncs.filter(
          i => i.urgency === 'critical' && !terminalStates.has(i.lifecycleState) && i.status !== 'Closed'
        ).length,
        unresolved: bIncs.filter(i => !terminalStates.has(i.lifecycleState) && i.status !== 'Closed').length,
        resolvedOrClosed: bIncs.filter(
          i =>
            i.lifecycleState === 'resolved' ||
            i.lifecycleState === 'closed' ||
            i.status === 'Resolved' ||
            i.status === 'Closed'
        ).length,
        mergedOut: bMerged.length,
        cityEscalations: bEscs.filter(e => e.authorityLevel === 'district').length,
        stateEscalations: bEscs.filter(e => e.authorityLevel === 'state').length
      };
    };

    const jurisdictionBreakdown = [
      ...cities.map(c => buildBucket(c.id, c.code, c.name, c.jurisdictionType, cid => cid === c.id)),
      buildBucket('unmapped', 'RURAL', 'Unmapped / Rural District', 'unmapped', cid => cid === null)
    ].filter(
      b =>
        !filters?.cityId ||
        filters.cityId === 'all' ||
        b.cityId === filters.cityId
    );

    const coordConds = ['district_id = ?', "(event_type LIKE 'coordination.%')"];
    const coordParams: Array<string | number> = [districtId];
    if (typeof filters?.fromTs === 'number' && Number.isFinite(filters.fromTs)) {
      coordConds.push('occurred_at >= ?');
      coordParams.push(filters.fromTs);
    }
    if (typeof filters?.toTs === 'number' && Number.isFinite(filters.toTs)) {
      coordConds.push('occurred_at <= ?');
      coordParams.push(filters.toTs);
    }
    const coordCountRow = db
      .prepare(`SELECT COUNT(*) as c FROM incident_timeline WHERE ${coordConds.join(' AND ')}`)
      .get(...coordParams) as { c: number };

    const crossCityAsnRow = db
      .prepare(
        `SELECT COUNT(*) as c FROM dispatch_assignments
         WHERE district_id = ? AND metadata LIKE '%"crossJurisdictionSupport":true%'`
      )
      .get(districtId) as { c: number };

    const { incidentsRaw: _i, mergedOutRaw: _m, escRaw: _e, ...publicResult } = computed;
    return {
      ...publicResult,
      escalations: {
        ...publicResult.escalations,
        cityToDistrictTotal: computed.escRaw.filter(e => e.authorityLevel === 'district').length,
        districtToStateTotal: computed.escRaw.filter(e => e.authorityLevel === 'state').length
      },
      coordinationSummary: {
        coordinationActionsCount: coordCountRow?.c || 0,
        crossJurisdictionAssignmentsCount: crossCityAsnRow?.c || 0
      },
      jurisdictionBreakdown
    };
  }
}
