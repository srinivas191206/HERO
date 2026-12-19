import type {
  City,
  DistrictSummary,
  Incident,
  IncidentEscalationRecord,
  IncidentTimelineRecord,
  UserRole
} from '../../types';
import type {
  CityAnalyticsResponse,
  CityAuditLogItem,
  CityManagedUser
} from '../city/CityPortalService';
import { shouldUseStateCloud, StateCloudService } from './StateCloudService';

export function getStateBackendUrl(): string {
  if (typeof window !== 'undefined') {
    const savedIp = localStorage.getItem('tactical_server_ip');
    if (savedIp) return `http://${savedIp}:5001`;
    return `http://${window.location.hostname}:5001`;
  }
  return 'http://localhost:5001';
}

export interface StateDistrictOversightSummary {
  districtId: string;
  districtCode: string;
  districtName: string;
  status: string;
  lastSyncAt?: number | null;
  cityCount: number;
  totalStations: number;
  mappedStations: number;
  unmappedStations: number;
  activeIncidents: number;
  criticalIncidents: number;
  awaitingVerification: number;
  awaitingResponse: number;
  resolvedOrClosed: number;
  mergedOut: number;
  activeStateEscalations: number;
  unacknowledgedStateEscalations: number;
  activeCityEscalations: number;
  officerCounts: {
    total: number;
    available: number;
    busy: number;
    unavailable: number;
    unknown: number;
  };
  pressureLevel: 'high' | 'elevated' | 'normal';
}

export interface StateMajorIncidentItem {
  id: string;
  referenceNumber: string;
  title: string;
  description?: string | null;
  category?: string | null;
  priority: string;
  status: string;
  lifecycleState: string;
  urgency: string;
  confidence: string;
  locationLat?: number | null;
  locationLng?: number | null;
  districtId: string;
  districtName?: string | null;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  operatorAcknowledgedAt?: number | null;
  escalatedAt?: number | null;
  timestamp: number;
  updatedAt: number;
  activeAssignmentCount: number;
  openEscalationId?: string | null;
  openEscalationAuthority?: 'district' | 'state' | null;
  openEscalationStatus?: string | null;
}

export interface StateCommandSummaryResponse {
  overview: {
    totalDistricts: number;
    totalCities: number;
    cityJurisdictions: number;
    campusJurisdictions: number;
    totalStations: number;
    mappedStations: number;
    unmappedStations: number;
    activeIncidents: number;
    criticalIncidents: number;
    awaitingVerification: number;
    awaitingResponse: number;
    resolvedIncidents: number;
    mergedOutIncidents: number;
    activeStateEscalations: number;
    unacknowledgedStateEscalations: number;
    activeCityEscalations: number;
  };
  districtSummaries: StateDistrictOversightSummary[];
  cities: City[];
  majorIncidents: StateMajorIncidentItem[];
  recentEscalations: Array<IncidentEscalationRecord & { districtName?: string | null; districtCode?: string | null }>;
  recentAudits: Array<{
    id: string;
    userId?: string | null;
    actorName?: string | null;
    actorRole?: string | null;
    districtId: string;
    cityId?: string | null;
    category?: string | null;
    action: string;
    timestamp: number;
  }>;
  generatedAt: number;
}

export interface StateDistrictDetailResponse {
  readOnlyOversight: true;
  district: DistrictSummary;
  cities: City[];
  stationSummary: {
    total: number;
    mapped: number;
    unmapped: number;
  };
  stations: Array<{
    id: string;
    code: string;
    name: string;
    cityId?: string | null;
    cityName?: string | null;
    source: string;
    status: string;
    lat?: number | null;
    lng?: number | null;
  }>;
  incidents: Array<any>;
  incidentViewCounts: Record<string, number>;
  escalations: Array<IncidentEscalationRecord & { districtName?: string | null }>;
  analytics: CityAnalyticsResponse & { districtBreakdown?: any[] };
  officers: Array<{
    id: string;
    badgeNumber: string;
    name: string;
    status: string;
    lastHeartbeat?: number | null;
    cityId?: string | null;
    policeStationName?: string | null;
  }>;
  facilities: Array<{
    id: string;
    category: string;
    subType: string;
    name: string;
    status: string;
    totalCapacity: number;
    availableCount: number;
    personnelCount: number;
    updatedAt: number;
  }>;
}

export interface StateAnalyticsResponse extends CityAnalyticsResponse {
  districtBreakdown: Array<{
    districtId: string;
    districtCode: string;
    districtName: string;
    totalOperationalIncidents: number;
    criticalActive: number;
    unresolved: number;
    resolvedOrClosed: number;
    mergedOut: number;
    stateEscalations: number;
    pendingStateAck: number;
  }>;
}

export interface StateResourcesResponse {
  totals: {
    officersTotal: number;
    officersAvailable: number;
    officersBusy: number;
    officersUnavailable: number;
    officersUnknown: number;
    teamsTotal: number;
    stationsTotal: number;
    stationsMapped: number;
    stationsActive: number;
  };
  districts: Array<{
    districtId: string;
    districtCode: string;
    districtName: string;
    districtStatus: string;
    teamsCount: number;
    stations: {
      total: number;
      mappedToCities: number;
      active: number;
    };
    officers: {
      total: number;
      available: number;
      busy: number;
      unavailable: number;
      unknown: number;
    };
    facilitiesByCategory: Record<string, { count: number; availableCount: number; totalCapacity: number }>;
  }>;
  generatedAt: number;
}

export interface StateUsersResponse {
  users: Array<CityManagedUser & { districtName?: string | null; cityName?: string | null }>;
  manageableRoles: UserRole[];
}

export interface StateAuditLogsResponse {
  items: Array<CityAuditLogItem & { districtName?: string | null }>;
  immutable: boolean;
}

export interface EscalationDetailResponse {
  escalation: IncidentEscalationRecord & { districtName?: string | null; districtCode?: string | null };
  incident: Incident | null;
  timeline: IncidentTimelineRecord[];
  allTimeline: IncidentTimelineRecord[];
  relatedIncidents: Incident[];
}

async function fetchJson<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {})
    }
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data?.error === 'string' && data.error.trim()) msg = data.error.trim();
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export class StatePortalService {
  static fetchCommandSummary(token: string, signal?: AbortSignal): Promise<StateCommandSummaryResponse> {
    if (shouldUseStateCloud()) return StateCloudService.fetchCommandSummary(token);
    return fetchJson<StateCommandSummaryResponse>(`${getStateBackendUrl()}/api/state/command-summary`, token, {
      method: 'GET',
      signal
    });
  }

  static fetchDistrictDetail(token: string, districtId: string, signal?: AbortSignal): Promise<StateDistrictDetailResponse> {
    if (shouldUseStateCloud()) return StateCloudService.fetchDistrictDetail(token, districtId);
    return fetchJson<StateDistrictDetailResponse>(
      `${getStateBackendUrl()}/api/state/districts/${encodeURIComponent(districtId)}`,
      token,
      { method: 'GET', signal }
    );
  }

  static fetchStateEscalations(
    token: string,
    filters?: { authorityLevel?: 'state' | 'district' | 'all'; districtId?: string; status?: string },
    signal?: AbortSignal
  ): Promise<{
    items: Array<IncidentEscalationRecord & { districtName?: string | null; districtCode?: string | null }>;
  }> {
    if (shouldUseStateCloud()) return StateCloudService.fetchStateEscalations(token, filters);
    const qs = new URLSearchParams();
    if (filters?.authorityLevel) qs.set('authorityLevel', filters.authorityLevel);
    if (filters?.districtId && filters.districtId !== 'all') qs.set('districtId', filters.districtId);
    if (filters?.status && filters.status !== 'all') qs.set('status', filters.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson(`${getStateBackendUrl()}/api/state/escalations${suffix}`, token, { method: 'GET', signal });
  }

  static fetchEscalationDetail(
    token: string,
    escalationId: string,
    signal?: AbortSignal
  ): Promise<EscalationDetailResponse> {
    if (shouldUseStateCloud()) return StateCloudService.fetchEscalationDetail(token, escalationId);
    return fetchJson<EscalationDetailResponse>(
      `${getStateBackendUrl()}/api/escalations/${encodeURIComponent(escalationId)}`,
      token,
      { method: 'GET', signal }
    );
  }

  static respondToEscalation(
    token: string,
    escalationId: string,
    action:
      | 'acknowledge'
      | 'under_review'
      | 'request_info'
      | 'approve_assistance'
      | 'decline_assistance'
      | 'provide_assistance'
      | 'resolve'
      | 'close',
    payload?: { responseText?: string; infoRequest?: string }
  ): Promise<{ success: boolean; escalation: IncidentEscalationRecord }> {
    if (shouldUseStateCloud()) return StateCloudService.respondToEscalation(token, escalationId, action, payload);
    return fetchJson(`${getStateBackendUrl()}/api/escalations/${encodeURIComponent(escalationId)}/respond`, token, {
      method: 'POST',
      body: JSON.stringify({ action, ...(payload || {}) })
    });
  }

  static fetchStateAnalytics(
    token: string,
    filters?: { districtId?: string; fromTs?: number; toTs?: number; urgency?: string; category?: string },
    signal?: AbortSignal
  ): Promise<StateAnalyticsResponse> {
    if (shouldUseStateCloud()) return StateCloudService.fetchStateAnalytics(token, filters);
    const qs = new URLSearchParams();
    if (filters?.districtId && filters.districtId !== 'all') qs.set('districtId', filters.districtId);
    if (typeof filters?.fromTs === 'number') qs.set('fromTs', String(filters.fromTs));
    if (typeof filters?.toTs === 'number') qs.set('toTs', String(filters.toTs));
    if (filters?.urgency && filters.urgency !== 'all') qs.set('urgency', filters.urgency);
    if (filters?.category && filters.category !== 'all') qs.set('category', filters.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<StateAnalyticsResponse>(`${getStateBackendUrl()}/api/state/analytics${suffix}`, token, {
      method: 'GET',
      signal
    });
  }

  static fetchStateResources(token: string, signal?: AbortSignal): Promise<StateResourcesResponse> {
    if (shouldUseStateCloud()) return StateCloudService.fetchStateResources(token);
    return fetchJson<StateResourcesResponse>(`${getStateBackendUrl()}/api/state/resources`, token, {
      method: 'GET',
      signal
    });
  }

  static fetchStateUsers(
    token: string,
    filters?: { districtId?: string; role?: string },
    signal?: AbortSignal
  ): Promise<StateUsersResponse> {
    if (shouldUseStateCloud()) return StateCloudService.fetchStateUsers(token, filters);
    const qs = new URLSearchParams();
    if (filters?.districtId && filters.districtId !== 'all') qs.set('districtId', filters.districtId);
    if (filters?.role && filters.role !== 'all') qs.set('role', filters.role);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<StateUsersResponse>(`${getStateBackendUrl()}/api/state/users${suffix}`, token, {
      method: 'GET',
      signal
    });
  }

  static updateStateUser(
    token: string,
    userId: string,
    patch: { name?: string; role?: UserRole; accountActive?: boolean }
  ): Promise<{ success: boolean }> {
    if (shouldUseStateCloud()) return StateCloudService.updateStateUser(token, userId, patch);
    return fetchJson(`${getStateBackendUrl()}/api/state/users/${encodeURIComponent(userId)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
  }

  static fetchStateAuditLogs(
    token: string,
    filters?: { districtId?: string; category?: string; search?: string; limit?: number },
    signal?: AbortSignal
  ): Promise<StateAuditLogsResponse> {
    if (shouldUseStateCloud()) return StateCloudService.fetchStateAuditLogs(token, filters);
    const qs = new URLSearchParams();
    if (filters?.districtId && filters.districtId !== 'all') qs.set('districtId', filters.districtId);
    if (filters?.category && filters.category !== 'all') qs.set('category', filters.category);
    if (filters?.search && filters.search.trim()) qs.set('search', filters.search.trim());
    if (filters?.limit) qs.set('limit', String(filters.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<StateAuditLogsResponse>(`${getStateBackendUrl()}/api/state/audit-logs${suffix}`, token, {
      method: 'GET',
      signal
    });
  }
}
