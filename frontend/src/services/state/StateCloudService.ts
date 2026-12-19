import type { City, DistrictSummary, IncidentEscalationRecord, UserRole } from '../../types';
import { SupabaseSessionExpiredError, SupabaseStateClient } from '../cloud/SupabaseStateClient';
import type {
  EscalationDetailResponse,
  StateAnalyticsResponse,
  StateAuditLogsResponse,
  StateCommandSummaryResponse,
  StateDistrictDetailResponse,
  StateDistrictOversightSummary,
  StateMajorIncidentItem,
  StateResourcesResponse,
  StateUsersResponse
} from './StatePortalService';

const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
const SUPABASE_ANON_KEY = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();

export function shouldUseStateCloud(): boolean {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return false;
  if (typeof window === 'undefined') return false;
  try {
    if (localStorage.getItem('hero_auth_mode') === 'cloud') return true;
    const host = window.location.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1' && !localStorage.getItem('tactical_server_ip')) {
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

async function sbGet<T = any>(path: string, accessToken: string): Promise<T[]> {
  let tok = accessToken;
  if (SupabaseStateClient.isJwtExpired(tok)) {
    const refreshed = await SupabaseStateClient.refreshSession();
    if (!refreshed) throw new SupabaseSessionExpiredError();
    tok = refreshed;
  }
  const doFetch = (bearer: string) =>
    fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json'
      }
    });

  let res = await doFetch(tok);
  if (res.status === 401) {
    const refreshed = await SupabaseStateClient.refreshSession();
    if (refreshed) {
      res = await doFetch(refreshed);
    }
  }
  if (res.status === 401) throw new SupabaseSessionExpiredError();
  if (!res.ok) return [];
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? data : [];
}

async function sbPatch(path: string, accessToken: string, body: Record<string, unknown>): Promise<boolean> {
  let tok = accessToken;
  if (SupabaseStateClient.isJwtExpired(tok)) {
    const refreshed = await SupabaseStateClient.refreshSession();
    if (!refreshed) throw new SupabaseSessionExpiredError();
    tok = refreshed;
  }
  const doPatch = (bearer: string) =>
    fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method: 'PATCH',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify(body)
    });

  let res = await doPatch(tok);
  if (res.status === 401) {
    const refreshed = await SupabaseStateClient.refreshSession();
    if (refreshed) res = await doPatch(refreshed);
  }
  if (res.status === 401) throw new SupabaseSessionExpiredError();
  return res.ok;
}

function isIncidentResolved(inc: any): boolean {
  const ls = String(inc.lifecycle_state || '').toLowerCase();
  const st = String(inc.status || '').toLowerCase();
  return ls === 'resolved' || ls === 'closed' || st === 'resolved' || st === 'closed';
}

function isIncidentCritical(inc: any): boolean {
  return String(inc.urgency || inc.priority || '').toLowerCase() === 'critical' || inc.priority === 'P1';
}

function mapIncidentPriority(inc: any): string {
  return inc.priority || (String(inc.urgency || '').toLowerCase() === 'critical' ? 'P1' : 'P2');
}

function buildAnalyticsFromRows(
  incidentsRaw: any[],
  assignmentsRaw: any[],
  districtsRaw: any[]
): StateAnalyticsResponse {
  const activeOrAll = incidentsRaw.filter(i => !i.merged_into_incident_id);
  const mergedOut = incidentsRaw.filter(i => Boolean(i.merged_into_incident_id));

  const byCategory: Record<string, number> = {};
  const byUrgency: Record<string, number> = {};
  const byLifecycleState: Record<string, number> = {};
  const dailyMap = new Map<string, number>();

  let verifiedConfirmed = 0;
  let unableToVerify = 0;
  let accidentalCancelled = 0;
  let pendingVerification = 0;
  let resolved = 0;
  let closed = 0;
  let unresolved = 0;
  let escalatedCount = 0;

  for (const inc of activeOrAll) {
    const cat = inc.category || 'sos';
    byCategory[cat] = (byCategory[cat] || 0) + 1;

    const urg = inc.urgency || (inc.priority === 'P1' ? 'critical' : inc.priority === 'P2' ? 'high' : 'medium');
    byUrgency[urg] = (byUrgency[urg] || 0) + 1;

    const ls = inc.lifecycle_state || (isIncidentResolved(inc) ? 'resolved' : 'received');
    byLifecycleState[ls] = (byLifecycleState[ls] || 0) + 1;

    const ts = Number(inc.timestamp || Date.now());
    const day = new Date(ts).toISOString().slice(0, 10);
    dailyMap.set(day, (dailyMap.get(day) || 0) + 1);

    const vs = String(inc.verification_status || '').toLowerCase();
    if (vs === 'safe' || ls === 'accidental_cancelled') accidentalCancelled++;
    else if (vs === 'unable_to_verify' || ls === 'unable_to_verify') unableToVerify++;
    else if (vs === 'confirmed' || vs === 'verified' || ls === 'confirmed') verifiedConfirmed++;
    else pendingVerification++;

    if (String(inc.status || '').toLowerCase() === 'closed' || ls === 'closed') closed++;
    else if (isIncidentResolved(inc)) resolved++;
    else unresolved++;

    if (vs === 'escalated_state' || inc.escalated_at) escalatedCount++;
  }

  const assignedIncidentIds = new Set(assignmentsRaw.map(a => a.incident_id).filter(Boolean));
  const assignmentsByType: Record<string, number> = {};
  let completedAssignments = 0;
  let cancelledAssignments = 0;
  let unableToLocateAssignments = 0;

  for (const a of assignmentsRaw) {
    const t = a.assignee_type || a.target_type || 'officer';
    assignmentsByType[t] = (assignmentsByType[t] || 0) + 1;
    if (a.status === 'completed') completedAssignments++;
    if (a.status === 'cancelled') cancelledAssignments++;
    if (a.status === 'unable_to_locate') unableToLocateAssignments++;
  }

  const districtBreakdown = districtsRaw.map(d => {
    const distIncs = activeOrAll.filter(i => i.district_id === d.id);
    const distMerged = mergedOut.filter(i => i.district_id === d.id);
    const distUnresolved = distIncs.filter(i => !isIncidentResolved(i));
    const distCrit = distUnresolved.filter(isIncidentCritical);
    const distEsc = distIncs.filter(i => i.verification_status === 'escalated_state' || i.escalated_at);
    return {
      districtId: d.id,
      districtCode: d.code,
      districtName: d.name,
      totalOperationalIncidents: distIncs.length,
      criticalActive: distCrit.length,
      unresolved: distUnresolved.length,
      resolvedOrClosed: distIncs.length - distUnresolved.length,
      mergedOut: distMerged.length,
      stateEscalations: distEsc.length,
      pendingStateAck: distEsc.filter(i => !isIncidentResolved(i)).length
    };
  });

  return {
    volume: {
      totalOperationalIncidents: activeOrAll.length,
      mergedOutIncidents: mergedOut.length,
      byCategory,
      byUrgency,
      byLifecycleState,
      dailyTrend: Array.from(dailyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count }))
    },
    verification: {
      totalRequiringReview: activeOrAll.length,
      verifiedConfirmed,
      unableToVerify,
      accidentalCancelled,
      pendingVerification
    },
    response: {
      incidentsWithAssignments: activeOrAll.filter(i => assignedIncidentIds.has(i.id)).length,
      incidentsWithoutAssignments: activeOrAll.filter(i => !assignedIncidentIds.has(i.id)).length,
      totalAssignments: assignmentsRaw.length,
      completedAssignments,
      cancelledAssignments,
      unableToLocateAssignments,
      assignmentsByType
    },
    escalations: {
      submitted: escalatedCount,
      acknowledged: 0,
      awaitingResponse: escalatedCount,
      resolvedOrClosed: 0,
      byCategory: {}
    },
    resolution: {
      resolved,
      closed,
      unresolved,
      mergedOut: mergedOut.length
    },
    timingMetrics: [],
    definitions: {
      source: 'State Cloud Supabase Snapshot (read-only)'
    },
    generatedAt: Date.now(),
    districtBreakdown
  };
}

export class StateCloudService {
  static async fetchCommandSummary(accessToken: string): Promise<StateCommandSummaryResponse> {
    const [districtsRaw, citiesRaw, stationsRaw, incidentsRaw, usersRaw, assignmentsRaw, auditsRaw] =
      await Promise.all([
        sbGet('districts?select=*&order=created_at.asc', accessToken),
        sbGet('cities?select=*&order=name.asc', accessToken),
        sbGet('police_stations?select=id,district_id,city_id,name,code,status,source,lat,lng', accessToken),
        sbGet('incidents?select=id,reference_number,title,description,category,priority,status,lifecycle_state,urgency,confidence,location_lat,location_lng,district_id,city_id,police_station_id,assignee_id,reporter_id,verification_status,operator_acknowledged_at,escalated_at,merged_into_incident_id,timestamp,updated_at&order=timestamp.desc&limit=400', accessToken),
        sbGet('users?select=id,district_id,city_id,police_station_id,role,status', accessToken),
        sbGet('dispatch_assignments?select=id,incident_id,district_id,status', accessToken),
        sbGet('audit_logs?select=*&order=timestamp.desc&limit=40', accessToken)
      ]);

    const districtById = new Map(districtsRaw.map(d => [d.id, d]));
    const cityById = new Map(citiesRaw.map(c => [c.id, c]));
    const stationById = new Map(stationsRaw.map(s => [s.id, s]));

    const mapCity = (c: any): City => ({
      id: c.id,
      districtId: c.district_id,
      code: c.code,
      name: c.name,
      jurisdictionType: (c.jurisdiction_type || c.city_type || 'city') as City['jurisdictionType'],
      centerLat: c.center_lat,
      centerLng: c.center_lng,
      status: c.status || 'active',
      createdAt: Number(c.created_at || 0),
      updatedAt: Number(c.updated_at || c.created_at || 0)
    });

    const cities: City[] = citiesRaw.map(mapCity);

    const districtSummaries: StateDistrictOversightSummary[] = districtsRaw.map((d: any) => {
      const distCities = citiesRaw.filter(c => c.district_id === d.id);
      const distStations = stationsRaw.filter(s => s.district_id === d.id);
      const mappedStations = distStations.filter(s => Boolean(s.city_id)).length;
      const distIncs = incidentsRaw.filter(i => i.district_id === d.id && !i.merged_into_incident_id);
      const activeIncs = distIncs.filter(i => !isIncidentResolved(i));
      const critIncs = activeIncs.filter(isIncidentCritical);
      const distUsers = usersRaw.filter(u => u.district_id === d.id && u.role === 'officer');
      const avail = distUsers.filter(u => u.status === 'Available' || u.status === 'Online' || u.status === 'Patrolling').length;
      const busy = distUsers.filter(u => u.status === 'Busy' || u.status === 'Assigned' || u.status === 'Dispatched' || u.status === 'Emergency').length;
      const unavail = distUsers.filter(u => u.status === 'Offline' || u.status === 'Unavailable').length;
      const escIncs = activeIncs.filter(i => i.verification_status === 'escalated_state' || i.escalated_at);

      return {
        districtId: d.id,
        districtCode: d.code,
        districtName: d.name,
        status: d.status || 'online',
        lastSyncAt: d.last_sync_at ? Number(d.last_sync_at) : null,
        cityCount: distCities.length,
        totalStations: distStations.length,
        mappedStations,
        unmappedStations: distStations.length - mappedStations,
        activeIncidents: activeIncs.length,
        criticalIncidents: critIncs.length,
        awaitingVerification: activeIncs.filter(
          i => !i.verification_status || i.verification_status === 'pending_call'
        ).length,
        awaitingResponse: activeIncs.filter(i => !i.assignee_id).length,
        resolvedOrClosed: distIncs.length - activeIncs.length,
        mergedOut: incidentsRaw.filter(i => i.district_id === d.id && Boolean(i.merged_into_incident_id)).length,
        activeStateEscalations: escIncs.length,
        unacknowledgedStateEscalations: escIncs.length,
        activeCityEscalations: 0,
        officerCounts: {
          total: distUsers.length,
          available: avail,
          busy,
          unavailable: unavail,
          unknown: Math.max(0, distUsers.length - avail - busy - unavail)
        },
        pressureLevel: critIncs.length > 0 || escIncs.length > 0 ? 'high' : activeIncs.length > 2 ? 'elevated' : 'normal'
      };
    });

    const activeAll = incidentsRaw.filter(i => !i.merged_into_incident_id && !isIncidentResolved(i));
    const majorIncidents: StateMajorIncidentItem[] = activeAll
      .filter(i => isIncidentCritical(i) || i.verification_status === 'escalated_state' || Boolean(i.escalated_at))
      .slice(0, 50)
      .map(i => {
        const dist = districtById.get(i.district_id);
        const city = i.city_id ? cityById.get(i.city_id) : undefined;
        const st = i.police_station_id ? stationById.get(i.police_station_id) : undefined;
        const activeAssigns = assignmentsRaw.filter(
          a => a.incident_id === i.id && a.status !== 'completed' && a.status !== 'cancelled'
        ).length;
        return {
          id: i.id,
          referenceNumber: i.reference_number || i.id,
          title: i.title,
          description: i.description ?? null,
          category: i.category ?? 'sos',
          priority: mapIncidentPriority(i),
          status: i.status,
          lifecycleState: i.lifecycle_state || 'received',
          urgency: i.urgency || (i.priority === 'P1' ? 'critical' : 'high'),
          confidence: i.confidence || 'unverified',
          locationLat: i.location_lat ?? null,
          locationLng: i.location_lng ?? null,
          districtId: i.district_id,
          districtName: dist?.name ?? i.district_id,
          cityId: i.city_id ?? null,
          cityName: city?.name ?? null,
          policeStationId: i.police_station_id ?? null,
          policeStationName: st?.name ?? null,
          operatorAcknowledgedAt: i.operator_acknowledged_at ? Number(i.operator_acknowledged_at) : null,
          escalatedAt: i.escalated_at ? Number(i.escalated_at) : null,
          timestamp: Number(i.timestamp || 0),
          updatedAt: Number(i.updated_at || i.timestamp || 0),
          activeAssignmentCount: activeAssigns,
          openEscalationId: i.verification_status === 'escalated_state' ? `esc_${i.id}` : null,
          openEscalationAuthority: i.verification_status === 'escalated_state' ? 'state' : null,
          openEscalationStatus: i.verification_status === 'escalated_state' ? 'pending' : null
        };
      });

    const recentEscalations = incidentsRaw
      .filter(i => i.verification_status === 'escalated_state' || i.escalated_at != null)
      .slice(0, 20)
      .map(i => {
        const d = districtById.get(i.district_id);
        const resolved = isIncidentResolved(i);
        return {
          id: `esc_${i.id}`,
          incidentId: i.id,
          districtId: i.district_id,
          cityId: i.city_id ?? null,
          policeStationId: i.police_station_id ?? null,
          authorityLevel: 'state',
          sourceLevel: 'city',
          targetLevel: 'state',
          category: i.category || 'sos_escalation',
          reason: i.title || 'State-level SOS escalation',
          status: (resolved ? 'resolved' : 'submitted') as IncidentEscalationRecord['status'],
          requestedBy: i.reporter_id || 'SafeWalk / Receiver',
          requestedAt: Number(i.escalated_at || i.timestamp || Date.now()),
          createdAt: Number(i.escalated_at || i.timestamp || Date.now()),
          updatedAt: Number(i.updated_at || i.timestamp || Date.now()),
          districtName: d?.name ?? i.district_id,
          districtCode: d?.code ?? null
        } as unknown as IncidentEscalationRecord & { districtName?: string | null; districtCode?: string | null };
      });
    const mappedStationsTotal = stationsRaw.filter(s => Boolean(s.city_id)).length;

    return {
      overview: {
        totalDistricts: districtsRaw.length,
        totalCities: citiesRaw.length,
        cityJurisdictions: citiesRaw.filter(c => (c.jurisdiction_type || c.city_type) !== 'campus').length,
        campusJurisdictions: citiesRaw.filter(c => (c.jurisdiction_type || c.city_type) === 'campus').length,
        totalStations: stationsRaw.length,
        mappedStations: mappedStationsTotal,
        unmappedStations: stationsRaw.length - mappedStationsTotal,
        activeIncidents: activeAll.length,
        criticalIncidents: activeAll.filter(isIncidentCritical).length,
        awaitingVerification: activeAll.filter(
          i => !i.verification_status || i.verification_status === 'pending_call'
        ).length,
        awaitingResponse: activeAll.filter(i => !i.assignee_id).length,
        resolvedIncidents: incidentsRaw.filter(i => !i.merged_into_incident_id && isIncidentResolved(i)).length,
        mergedOutIncidents: incidentsRaw.filter(i => Boolean(i.merged_into_incident_id)).length,
        activeStateEscalations: recentEscalations.filter(e => e.status !== 'resolved' && e.status !== 'closed').length,
        unacknowledgedStateEscalations: recentEscalations.filter(e => e.status === 'submitted').length,
        activeCityEscalations: 0
      },
      districtSummaries,
      cities,
      majorIncidents,
      recentEscalations,
      recentAudits: auditsRaw.map((a: any) => ({
        id: a.id,
        userId: a.user_id ?? null,
        actorName: a.actor_name ?? null,
        actorRole: a.actor_role ?? null,
        districtId: a.district_id || 'STATE',
        cityId: a.city_id ?? null,
        category: a.category ?? null,
        action: a.action,
        timestamp: Number(a.timestamp || 0)
      })),
      generatedAt: Date.now()
    };
  }

  static async fetchDistrictDetail(accessToken: string, districtId: string): Promise<StateDistrictDetailResponse> {
    const enc = encodeURIComponent(districtId);
    const [districtsRaw, citiesRaw, stationsRaw, incidentsRaw, usersRaw, facilitiesRaw, assignmentsRaw] =
      await Promise.all([
        sbGet(`districts?id=eq.${enc}&select=*`, accessToken),
        sbGet(`cities?district_id=eq.${enc}&select=*&order=name.asc`, accessToken),
        sbGet(`police_stations?district_id=eq.${enc}&select=*&order=name.asc`, accessToken),
        sbGet(`incidents?district_id=eq.${enc}&select=*&order=timestamp.desc&limit=200`, accessToken),
        sbGet(`users?district_id=eq.${enc}&select=id,badge_number,name,role,status,last_heartbeat,city_id,police_station_id`, accessToken),
        sbGet(`facilities?district_id=eq.${enc}&select=*`, accessToken),
        sbGet(`dispatch_assignments?district_id=eq.${enc}&select=id,incident_id,status,assignee_type`, accessToken)
      ]);

    const d = districtsRaw[0] || { id: districtId, code: districtId.toUpperCase(), name: districtId, state_name: 'Andhra Pradesh', status: 'online', created_at: Date.now() };
    const cityById = new Map(citiesRaw.map(c => [c.id, c]));
    const stationById = new Map(stationsRaw.map(s => [s.id, s]));
    const officersRaw = usersRaw.filter(u => u.role === 'officer');
    const activeInc = incidentsRaw.filter(i => !i.merged_into_incident_id && !isIncidentResolved(i));

    const district: DistrictSummary = {
      id: d.id,
      code: d.code,
      name: d.name,
      stateName: d.state_name,
      centerLat: d.center_lat,
      centerLng: d.center_lng,
      status: d.status,
      lastSyncAt: d.last_sync_at ? Number(d.last_sync_at) : null,
      createdAt: Number(d.created_at || 0),
      totalOfficers: officersRaw.length,
      onlineOfficers: officersRaw.filter(u => u.status !== 'Offline' && u.status !== 'Lost Connection').length,
      sosCount: officersRaw.filter(u => u.status === 'Emergency').length,
      activeIncidents: activeInc.length,
      p1Count: activeInc.filter(isIncidentCritical).length,
      pendingSyncCount: 0
    };

    const mappedStations = stationsRaw.filter(s => Boolean(s.city_id)).length;
    const escItems = (await this.fetchStateEscalations(accessToken, { districtId })).items;

    return {
      readOnlyOversight: true,
      district,
      cities: citiesRaw.map((c: any) => ({
        id: c.id,
        districtId: c.district_id,
        code: c.code,
        name: c.name,
        jurisdictionType: (c.jurisdiction_type || c.city_type || 'city') as City['jurisdictionType'],
        centerLat: c.center_lat,
        centerLng: c.center_lng,
        status: c.status || 'active',
        createdAt: Number(c.created_at || 0),
        updatedAt: Number(c.updated_at || c.created_at || 0)
      })),
      stationSummary: {
        total: stationsRaw.length,
        mapped: mappedStations,
        unmapped: stationsRaw.length - mappedStations
      },
      stations: stationsRaw.map((s: any) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        cityId: s.city_id ?? null,
        cityName: s.city_id ? cityById.get(s.city_id)?.name ?? null : null,
        source: s.source || 'apsac',
        status: s.status || 'active',
        lat: s.lat ?? null,
        lng: s.lng ?? null
      })),
      incidents: incidentsRaw.map((i: any) => ({
        id: i.id,
        referenceNumber: i.reference_number || i.id,
        title: i.title,
        description: i.description,
        priority: mapIncidentPriority(i),
        status: i.status,
        lifecycleState: i.lifecycle_state || 'received',
        urgency: i.urgency || (i.priority === 'P1' ? 'critical' : 'high'),
        confidence: i.confidence || 'unverified',
        districtId: i.district_id,
        cityId: i.city_id ?? null,
        timestamp: Number(i.timestamp || 0)
      })),
      incidentViewCounts: {
        total: incidentsRaw.length,
        active: activeInc.length,
        resolved: incidentsRaw.length - activeInc.length
      },
      escalations: escItems,
      analytics: buildAnalyticsFromRows(incidentsRaw, assignmentsRaw, [d]),
      officers: officersRaw.map((u: any) => ({
        id: u.id,
        badgeNumber: u.badge_number,
        name: u.name,
        status: u.status,
        lastHeartbeat: u.last_heartbeat ? Number(u.last_heartbeat) : null,
        cityId: u.city_id ?? null,
        policeStationName: u.police_station_id ? stationById.get(u.police_station_id)?.name ?? null : null
      })),
      facilities: facilitiesRaw.map((f: any) => ({
        id: f.id,
        category: f.category,
        subType: f.sub_type,
        name: f.name,
        status: f.status,
        totalCapacity: Number(f.total_capacity || 0),
        availableCount: Number(f.available_count || 0),
        personnelCount: Number(f.personnel_count || 0),
        updatedAt: Number(f.updated_at || 0)
      }))
    };
  }

  static async fetchStateEscalations(
    accessToken: string,
    filters?: { authorityLevel?: 'state' | 'district' | 'all'; districtId?: string; status?: string }
  ): Promise<{ items: Array<IncidentEscalationRecord & { districtName?: string | null; districtCode?: string | null }> }> {
    const [districtsRaw, incidentsRaw] = await Promise.all([
      sbGet('districts?select=id,code,name', accessToken),
      sbGet(
        'incidents?or=(verification_status.eq.escalated_state,escalated_at.not.is.null)&select=*&order=timestamp.desc&limit=100',
        accessToken
      )
    ]);
    const distById = new Map(districtsRaw.map(d => [d.id, d]));

    let items: Array<IncidentEscalationRecord & { districtName?: string | null; districtCode?: string | null }> =
      incidentsRaw
        .filter(i => !filters?.districtId || filters.districtId === 'all' || i.district_id === filters.districtId)
        .filter(() => !filters?.authorityLevel || filters.authorityLevel !== 'district')
        .map(i => {
          const d = distById.get(i.district_id);
          const resolved = isIncidentResolved(i);
          return {
            id: `esc_${i.id}`,
            incidentId: i.id,
            districtId: i.district_id,
            cityId: i.city_id ?? null,
            policeStationId: i.police_station_id ?? null,
            authorityLevel: 'state',
            sourceLevel: 'city',
            targetLevel: 'state',
            category: i.category || 'sos_escalation',
            reason: i.title || 'State-level SOS escalation',
            status: (resolved ? 'resolved' : 'submitted') as IncidentEscalationRecord['status'],
            requestedBy: i.reporter_id || 'SafeWalk / Receiver',
            requestedAt: Number(i.escalated_at || i.timestamp || Date.now()),
            createdAt: Number(i.escalated_at || i.timestamp || Date.now()),
            updatedAt: Number(i.updated_at || i.timestamp || Date.now()),
            districtName: d?.name ?? i.district_id,
            districtCode: d?.code ?? null
          } as unknown as IncidentEscalationRecord & { districtName?: string | null; districtCode?: string | null };
        });

    if (filters?.status && filters.status !== 'all') {
      items = items.filter(e => e.status === filters.status);
    }
    return { items };
  }

  static async fetchStateAnalytics(
    accessToken: string,
    filters?: { districtId?: string; fromTs?: number; toTs?: number; urgency?: string; category?: string }
  ): Promise<StateAnalyticsResponse> {
    const [districtsRaw, incidentsRaw, assignmentsRaw] = await Promise.all([
      sbGet('districts?select=id,code,name&order=name.asc', accessToken),
      sbGet('incidents?select=*&order=timestamp.desc&limit=500', accessToken),
      sbGet('dispatch_assignments?select=id,incident_id,district_id,status,assignee_type', accessToken)
    ]);

    const filtered = incidentsRaw.filter(i => {
      if (filters?.districtId && filters.districtId !== 'all' && i.district_id !== filters.districtId) return false;
      const ts = Number(i.timestamp || 0);
      if (typeof filters?.fromTs === 'number' && ts < filters.fromTs) return false;
      if (typeof filters?.toTs === 'number' && ts > filters.toTs) return false;
      const effectiveUrgency = String(
        i.urgency || (i.priority === 'P1' ? 'critical' : i.priority === 'P2' ? 'high' : 'medium')
      ).toLowerCase();
      if (filters?.urgency && filters.urgency !== 'all' && effectiveUrgency !== filters.urgency) return false;
      if (filters?.category && filters.category !== 'all' && (i.category || 'sos') !== filters.category) return false;
      return true;
    });

    return buildAnalyticsFromRows(filtered, assignmentsRaw, districtsRaw);
  }

  static async fetchStateResources(accessToken: string): Promise<StateResourcesResponse> {
    const [districtsRaw, stationsRaw, teamsRaw, usersRaw, facilitiesRaw] = await Promise.all([
      sbGet('districts?select=id,code,name,status&order=name.asc', accessToken),
      sbGet('police_stations?select=id,district_id,city_id,status', accessToken),
      sbGet('teams?select=id,district_id', accessToken),
      sbGet('users?select=id,district_id,role,status', accessToken),
      sbGet('facilities?select=id,district_id,category,status,total_capacity,available_count', accessToken)
    ]);

    const officers = usersRaw.filter(u => u.role === 'officer');
    const countStatus = (list: any[]) => {
      const available = list.filter(u => u.status === 'Available' || u.status === 'Online' || u.status === 'Patrolling').length;
      const busy = list.filter(u => u.status === 'Busy' || u.status === 'Assigned' || u.status === 'Dispatched' || u.status === 'Emergency').length;
      const unavailable = list.filter(u => u.status === 'Offline' || u.status === 'Unavailable').length;
      return {
        total: list.length,
        available,
        busy,
        unavailable,
        unknown: Math.max(0, list.length - available - busy - unavailable)
      };
    };

    const tot = countStatus(officers);
    return {
      totals: {
        officersTotal: tot.total,
        officersAvailable: tot.available,
        officersBusy: tot.busy,
        officersUnavailable: tot.unavailable,
        officersUnknown: tot.unknown,
        teamsTotal: teamsRaw.length,
        stationsTotal: stationsRaw.length,
        stationsMapped: stationsRaw.filter(s => Boolean(s.city_id)).length,
        stationsActive: stationsRaw.filter(s => s.status === 'active').length
      },
      districts: districtsRaw.map(d => {
        const dStations = stationsRaw.filter(s => s.district_id === d.id);
        const dOfficers = officers.filter(u => u.district_id === d.id);
        const dFacilities = facilitiesRaw.filter(f => f.district_id === d.id);
        const facilitiesByCategory: Record<string, { count: number; availableCount: number; totalCapacity: number }> = {};
        for (const f of dFacilities) {
          const cat = f.category || 'other';
          if (!facilitiesByCategory[cat]) facilitiesByCategory[cat] = { count: 0, availableCount: 0, totalCapacity: 0 };
          facilitiesByCategory[cat].count++;
          facilitiesByCategory[cat].availableCount += Number(f.available_count || 0);
          facilitiesByCategory[cat].totalCapacity += Number(f.total_capacity || 0);
        }
        return {
          districtId: d.id,
          districtCode: d.code,
          districtName: d.name,
          districtStatus: d.status || 'online',
          teamsCount: teamsRaw.filter(t => t.district_id === d.id).length,
          stations: {
            total: dStations.length,
            mappedToCities: dStations.filter(s => Boolean(s.city_id)).length,
            active: dStations.filter(s => s.status === 'active').length
          },
          officers: countStatus(dOfficers),
          facilitiesByCategory
        };
      }),
      generatedAt: Date.now()
    };
  }

  static async fetchStateUsers(
    accessToken: string,
    filters?: { districtId?: string; role?: string }
  ): Promise<StateUsersResponse> {
    const [usersRaw, districtsRaw, citiesRaw] = await Promise.all([
      sbGet('users?select=id,badge_number,name,role,status,district_id,city_id,police_station_id,team_id,is_active&order=name.asc', accessToken),
      sbGet('districts?select=id,name', accessToken),
      sbGet('cities?select=id,name', accessToken)
    ]);
    const distById = new Map(districtsRaw.map(d => [d.id, d.name]));
    const cityById = new Map(citiesRaw.map(c => [c.id, c.name]));

    const users = usersRaw
      .filter(u => !filters?.districtId || filters.districtId === 'all' || u.district_id === filters.districtId)
      .filter(u => !filters?.role || filters.role === 'all' || u.role === filters.role)
      .map(u => ({
        id: u.id,
        badgeNumber: u.badge_number,
        name: u.name,
        role: u.role as UserRole,
        status: u.status,
        districtId: u.district_id,
        cityId: u.city_id ?? null,
        policeStationId: u.police_station_id ?? null,
        teamId: u.team_id ?? null,
        accountActive: u.is_active !== false,
        districtName: distById.get(u.district_id) ?? u.district_id,
        cityName: u.city_id ? cityById.get(u.city_id) ?? null : null
      }));

    return {
      users: users as StateUsersResponse['users'],
      manageableRoles: ['state_admin', 'dispatcher', 'city_commander', 'city_dispatcher', 'station_commander', 'officer']
    };
  }

  static async fetchStateAuditLogs(
    accessToken: string,
    filters?: { districtId?: string; limit?: number }
  ): Promise<StateAuditLogsResponse> {
    const limit = filters?.limit || 100;
    const [auditsRaw, districtsRaw] = await Promise.all([
      sbGet(`audit_logs?select=*&order=timestamp.desc&limit=${limit}`, accessToken),
      sbGet('districts?select=id,name', accessToken)
    ]);
    const distById = new Map(districtsRaw.map(d => [d.id, d.name]));

    const items = auditsRaw
      .filter(a => !filters?.districtId || filters.districtId === 'all' || a.district_id === filters.districtId)
      .map(a => ({
        id: a.id,
        userId: a.user_id ?? null,
        actorName: a.actor_name ?? null,
        actorRole: a.actor_role ?? null,
        districtId: a.district_id || 'STATE',
        cityId: a.city_id ?? null,
        category: a.category ?? null,
        action: a.action,
        timestamp: Number(a.timestamp || 0),
        districtName: distById.get(a.district_id) ?? a.district_id
      }));

    return {
      items: items as StateAuditLogsResponse['items'],
      immutable: true
    };
  }

  static async fetchEscalationDetail(
    accessToken: string,
    escalationId: string
  ): Promise<EscalationDetailResponse> {
    const incidentId = escalationId.startsWith('esc_') ? escalationId.slice(4) : escalationId;
    const [incRows, timelineRows] = await Promise.all([
      sbGet(`incidents?id=eq.${encodeURIComponent(incidentId)}&select=*&limit=1`, accessToken),
      sbGet(`incident_timeline?incident_id=eq.${encodeURIComponent(incidentId)}&select=*&order=occurred_at.desc`, accessToken)
    ]);
    const inc = incRows[0] || null;
    const distRows = inc?.district_id
      ? await sbGet(`districts?id=eq.${encodeURIComponent(inc.district_id)}&select=id,code,name&limit=1`, accessToken)
      : [];
    const dist = distRows[0] || null;
    const resolved = inc ? isIncidentResolved(inc) : false;

    const mappedIncident = inc
      ? ({
          id: inc.id,
          referenceNumber: inc.reference_number ?? inc.id,
          title: inc.title,
          description: inc.description ?? '',
          category: inc.category ?? 'sos',
          priority: mapIncidentPriority(inc),
          status: inc.status,
          lifecycleState: inc.lifecycle_state ?? 'received',
          urgency: inc.urgency ?? 'critical',
          confidence: inc.confidence ?? 'unverified',
          districtId: inc.district_id,
          cityId: inc.city_id ?? null,
          policeStationId: inc.police_station_id ?? null,
          locationLat: inc.location_lat ?? null,
          locationLng: inc.location_lng ?? null,
          reporterId: inc.reporter_id ?? 'citizen',
          timestamp: Number(inc.timestamp || Date.now()),
          timeline: []
        } as unknown as EscalationDetailResponse['incident'])
      : null;

    const escalation = {
      id: escalationId,
      incidentId,
      districtId: inc?.district_id || 'STATE',
      cityId: inc?.city_id ?? null,
      policeStationId: inc?.police_station_id ?? null,
      authorityLevel: 'state',
      sourceLevel: 'city',
      targetLevel: 'state',
      category: inc?.category || 'sos_escalation',
      reason: inc?.title || 'State-level SOS escalation',
      status: resolved ? 'resolved' : 'submitted',
      requestedBy: inc?.reporter_id || 'SafeWalk / Receiver',
      requestedAt: Number(inc?.escalated_at || inc?.timestamp || Date.now()),
      createdAt: Number(inc?.escalated_at || inc?.timestamp || Date.now()),
      updatedAt: Number(inc?.updated_at || inc?.timestamp || Date.now()),
      districtName: dist?.name ?? inc?.district_id ?? null,
      districtCode: dist?.code ?? null
    } as unknown as EscalationDetailResponse['escalation'];

    const mappedTimeline = timelineRows.map((tl: any) => ({
      id: tl.id,
      incidentId: tl.incident_id,
      districtId: tl.district_id,
      eventType: tl.event_type,
      summary: tl.summary,
      actorName: tl.actor_name ?? tl.actor_id ?? 'System',
      occurredAt: Number(tl.occurred_at || Date.now())
    })) as unknown as EscalationDetailResponse['timeline'];

    return {
      escalation,
      incident: mappedIncident,
      timeline: mappedTimeline,
      allTimeline: mappedTimeline,
      relatedIncidents: []
    };
  }

  static async respondToEscalation(
    accessToken: string,
    escalationId: string,
    action: string,
    payload?: { responseText?: string; infoRequest?: string }
  ): Promise<{ success: boolean; escalation: IncidentEscalationRecord }> {
    const incidentId = escalationId.startsWith('esc_') ? escalationId.slice(4) : escalationId;
    const now = Date.now();
    const isResolve = action === 'resolve' || action === 'close';
    const ok = await sbPatch(`incidents?id=eq.${encodeURIComponent(incidentId)}`, accessToken, {
      verification_status: isResolve ? 'verified' : 'escalated_state',
      ...(isResolve ? { status: 'Resolved', lifecycle_state: 'resolved', resolved_at: now } : {}),
      updated_at: now
    });
    const detail = await this.fetchEscalationDetail(accessToken, escalationId);
    if (payload?.responseText || payload?.infoRequest) {
      detail.escalation.reason = payload.responseText || payload.infoRequest || detail.escalation.reason;
    }
    return { success: ok, escalation: detail.escalation };
  }

  static async updateStateUser(
    accessToken: string,
    userId: string,
    patch: { name?: string; role?: UserRole; accountActive?: boolean }
  ): Promise<{ success: boolean }> {
    const body: Record<string, unknown> = {};
    if (typeof patch.name === 'string' && patch.name.trim()) body.name = patch.name.trim();
    if (patch.role) body.role = patch.role;
    if (typeof patch.accountActive === 'boolean') body.is_active = patch.accountActive;
    const ok = await sbPatch(`users?id=eq.${encodeURIComponent(userId)}`, accessToken, body);
    return { success: ok };
  }
}
