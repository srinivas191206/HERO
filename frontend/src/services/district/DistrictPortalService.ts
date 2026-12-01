import type {
  City,
  DistrictSummary,
  EscalationCategory,
  IncidentEscalationRecord,
  IncidentTimelineRecord,
  UserRole
} from '../../types';
import type {
  CityAnalyticsResponse,
  CityManagedUser
} from '../city/CityPortalService';
import type { EscalationDetailResponse } from '../state/StatePortalService';

export function getDistrictBackendUrl(): string {
  if (typeof window !== 'undefined') {
    const savedIp = localStorage.getItem('tactical_server_ip');
    if (savedIp) return `http://${savedIp}:5001`;
    return `http://${window.location.hostname}:5001`;
  }
  return 'http://localhost:5001';
}

export interface DistrictJurisdictionSummary {
  cityId: string;
  code: string;
  name: string;
  jurisdictionType: 'city' | 'campus' | 'unmapped';
  status: string;
  stationCount: number;
  activeIncidents: number;
  criticalIncidents: number;
  awaitingVerification: number;
  awaitingResponse: number;
  pendingCityEscalations: number;
  activeStateEscalations: number;
  officerCounts: {
    total: number;
    available: number;
    busy: number;
    unavailable: number;
    unknown: number;
  };
  pressureLevel: 'high' | 'elevated' | 'normal';
  requiresAttention: boolean;
  attentionReasons: string[];
  recentActivityAt?: number | null;
}

export interface DistrictOverviewResponse {
  district: DistrictSummary;
  overview: {
    totalCities: number;
    cityJurisdictions: number;
    campusJurisdictions: number;
    totalStations: number;
    mappedStations: number;
    unmappedStations: number;
    activeStations: number;
    standbyStations: number;
    activeIncidents: number;
    criticalIncidents: number;
    awaitingVerification: number;
    awaitingResponse: number;
    resolvedIncidents: number;
    mergedOutIncidents: number;
    pendingCityEscalations: number;
    unacknowledgedCityEscalations: number;
    awaitingInfoCityEscalations: number;
    activeStateEscalations: number;
    escalationsAwaitingStateResponse: number;
    stateResponsesAwaitingDistrictAction: number;
  };
  jurisdictionSummaries: DistrictJurisdictionSummary[];
  unmappedRuralSummary: DistrictJurisdictionSummary;
  responseOverview: {
    activeAssignmentsCount: number;
    assignmentsByStatus: Record<string, number>;
    crossJurisdictionAssignmentsCount: number;
    officerCounts: {
      total: number;
      available: number;
      busy: number;
      unavailable: number;
      unknown: number;
    };
    shortageIndicators: Array<{
      cityId: string;
      jurisdictionName: string;
      jurisdictionType: string;
      awaitingResponse: number;
      availableOfficers: number;
      totalOfficers: number;
      severity: 'high' | 'moderate';
    }>;
  };
  escalationOverview: {
    incomingCityEscalations: Array<IncidentEscalationRecord & { districtName?: string | null }>;
    districtToStateEscalations: Array<IncidentEscalationRecord & { districtName?: string | null }>;
  };
  recentActivity: Array<{
    id: string;
    source: 'timeline' | 'audit';
    eventType: string;
    actorName: string;
    actorRole?: string | null;
    summary: string;
    incidentId?: string | null;
    incidentRef?: string | null;
    cityId?: string | null;
    timestamp: number;
  }>;
  generatedAt: number;
}

export interface DistrictResourceDirectoryResponse {
  summary: {
    stations: { total: number; mapped: number; unmapped: number; active: number; standby: number };
    officers: { total: number; available: number; busy: number; unavailable: number; unknown: number };
    teams: { total: number; available: number; busy: number };
    facilities: { total: number; available: number; busy: number; unavailable: number };
    activeAssignmentsCount: number;
    crossJurisdictionAssignmentsCount: number;
  };
  stations: Array<{
    id: string;
    code: string;
    name: string;
    districtId: string;
    cityId?: string | null;
    cityName?: string | null;
    jurisdictionType?: string | null;
    circleName?: string | null;
    mandalName?: string | null;
    phoneNo?: string | null;
    lat?: number | null;
    lng?: number | null;
    source: string;
    status: string;
    isMapped: boolean;
    isCampusTestWorkspace: boolean;
  }>;
  officers: Array<{
    id: string;
    badgeNumber: string;
    name: string;
    status: string;
    battery?: number;
    accountActive: boolean;
    teamId?: string | null;
    teamName?: string | null;
    districtId: string;
    cityId?: string | null;
    cityName?: string | null;
    jurisdictionType?: string | null;
    policeStationId?: string | null;
    policeStationName?: string | null;
    lastHeartbeat?: number | null;
    availability: 'available' | 'busy' | 'unavailable' | 'unknown';
    activeAssignmentCount: number;
    currentAssignment?: any;
    location?: {
      latitude: number;
      longitude: number;
      accuracy?: number | null;
      networkQuality?: string | null;
      timestamp: number;
    } | null;
  }>;
  teams: Array<{
    id: string;
    name: string;
    description?: string | null;
    color: string;
    districtId: string;
    cityId?: string | null;
    cityName?: string | null;
    memberCount: number;
    activeAssignmentCount: number;
    availability: 'available' | 'busy';
  }>;
  facilities: Array<{
    id: string;
    category: string;
    subType: string;
    name: string;
    districtId: string;
    cityId?: string | null;
    cityName?: string | null;
    policeStationId?: string | null;
    policeStationName?: string | null;
    status: string;
    totalCapacity: number;
    availableCount: number;
    personnelCount: number;
    lat?: number | null;
    lng?: number | null;
    updatedAt: number;
    availability: 'available' | 'busy' | 'unavailable';
  }>;
  activeAssignments: Array<any>;
  distributionByJurisdiction: Array<{
    cityId: string;
    name: string;
    code: string;
    jurisdictionType: string;
    stations: number;
    officers: number;
    availableOfficers: number;
    facilities: number;
  }>;
}

export interface DistrictJurisdictionDetailResponse {
  city: City;
  stations: DistrictResourceDirectoryResponse['stations'];
  incidents: Array<any>;
  incidentViewCounts: Record<string, number>;
  escalations: Array<IncidentEscalationRecord & { incidentTitle?: string; incidentReferenceNumber?: string }>;
  resources: DistrictResourceDirectoryResponse;
  recentAudits: Array<{
    id: string;
    userId?: string | null;
    actorName?: string | null;
    actorRole?: string | null;
    category?: string | null;
    action: string;
    timestamp: number;
  }>;
}

export interface DistrictCoordinationResponse {
  incidents: Array<any>;
  escalations: Array<IncidentEscalationRecord & { districtName?: string | null }>;
  crossJurisdictionAssignments: Array<any>;
  coordinationLogs: Array<{
    id: string;
    incidentId: string;
    cityId?: string | null;
    actorName?: string | null;
    actorRole?: string | null;
    eventType: string;
    summary: string;
    detailsJson?: string | null;
    occurredAt: number;
    incidentRef: string;
    incidentTitle: string;
    incidentCityName?: string | null;
  }>;
}

export interface DistrictAnalyticsResponse extends CityAnalyticsResponse {
  escalations: CityAnalyticsResponse['escalations'] & {
    cityToDistrictTotal: number;
    districtToStateTotal: number;
  };
  coordinationSummary: {
    coordinationActionsCount: number;
    crossJurisdictionAssignmentsCount: number;
  };
  jurisdictionBreakdown: Array<{
    cityId: string;
    code: string;
    name: string;
    jurisdictionType: string;
    totalOperationalIncidents: number;
    criticalActive: number;
    unresolved: number;
    resolvedOrClosed: number;
    mergedOut: number;
    cityEscalations: number;
    stateEscalations: number;
  }>;
}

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

export interface DistrictSettingsResponse {
  district: DistrictSummary;
  cities: City[];
  stationSummary: { total: number; mapped: number; unmapped: number };
  settings: DistrictOperationalSettings;
}

export interface DistrictAuditLogItem {
  id: string;
  userId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  category?: string | null;
  targetId?: string | null;
  action: string;
  ipAddress?: string | null;
  timestamp: number;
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
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new Error(data?.error || `Request failed with HTTP ${res.status}`);
  }
  return data as T;
}

function withOptionalDistrict(params: URLSearchParams, districtId?: string | null) {
  if (districtId && districtId.trim()) {
    params.set('districtId', districtId.trim());
  }
}

export const DistrictPortalService = {
  fetchOverview(token: string, districtId?: string | null, signal?: AbortSignal) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<DistrictOverviewResponse>(`${getDistrictBackendUrl()}/api/district/overview${suffix}`, token, {
      signal
    });
  },

  fetchLiveIncidents(
    token: string,
    params: {
      districtId?: string | null;
      view?: string;
      cityFilterId?: string;
      urgency?: string;
      category?: string;
      verification?: string;
      escalationStatus?: string;
      search?: string;
      fromTs?: number;
      toTs?: number;
      sort?: 'newest' | 'updated' | 'urgency';
      page?: number;
      pageSize?: number;
    },
    signal?: AbortSignal
  ) {
    const qs = new URLSearchParams({ enriched: 'true' });
    withOptionalDistrict(qs, params.districtId);
    if (params.view) qs.set('view', params.view);
    if (params.cityFilterId && params.cityFilterId !== 'all') {
      if (params.cityFilterId === 'unmapped') {
        qs.set('unmappedOnly', 'true');
      } else {
        qs.set('cityId', params.cityFilterId);
      }
    }
    if (params.urgency && params.urgency !== 'all') qs.set('urgency', params.urgency);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.verification && params.verification !== 'all') qs.set('verification', params.verification);
    if (params.escalationStatus && params.escalationStatus !== 'all') qs.set('escalationStatus', params.escalationStatus);
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    if (params.fromTs) qs.set('fromTs', String(params.fromTs));
    if (params.toTs) qs.set('toTs', String(params.toTs));
    if (params.sort) qs.set('sort', params.sort);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return fetchJson<{ items: any[]; total: number; page: number; pageSize: number; viewCounts: Record<string, number> }>(
      `${getDistrictBackendUrl()}/api/incidents?${qs.toString()}`,
      token,
      { signal }
    );
  },

  fetchIncidentDossier(token: string, incidentId: string, signal?: AbortSignal) {
    return fetchJson<any>(`${getDistrictBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}`, token, {
      signal
    });
  },

  fetchJurisdictionDetail(token: string, cityId: string, districtId?: string | null, signal?: AbortSignal) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<DistrictJurisdictionDetailResponse>(
      `${getDistrictBackendUrl()}/api/district/cities/${encodeURIComponent(cityId)}${suffix}`,
      token,
      { signal }
    );
  },

  fetchResources(
    token: string,
    params?: { districtId?: string | null; cityFilterId?: string },
    signal?: AbortSignal
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, params?.districtId);
    if (params?.cityFilterId && params.cityFilterId !== 'all') {
      if (params.cityFilterId === 'unmapped') qs.set('cityFilterId', 'unmapped');
      else qs.set('cityId', params.cityFilterId);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<DistrictResourceDirectoryResponse>(
      `${getDistrictBackendUrl()}/api/district/resources${suffix}`,
      token,
      { signal }
    );
  },

  fetchCoordinationOverview(token: string, districtId?: string | null, signal?: AbortSignal) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<DistrictCoordinationResponse>(
      `${getDistrictBackendUrl()}/api/district/coordination${suffix}`,
      token,
      { signal }
    );
  },

  recordCoordinationAction(
    token: string,
    incidentId: string,
    payload: {
      action: 'coordination_note' | 'request_cross_city_support' | 'coordination_decision';
      note: string;
      supportingCityId?: string | null;
    },
    districtId?: string | null
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{ success: boolean; timelineEntry: IncidentTimelineRecord }>(
      `${getDistrictBackendUrl()}/api/district/incidents/${encodeURIComponent(incidentId)}/coordinate${suffix}`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    );
  },

  createCrossJurisdictionAssignment(
    token: string,
    incidentId: string,
    payload: {
      assigneeType: 'officer' | 'team' | 'station' | 'unit';
      assigneeId: string;
      notes?: string;
      priority?: 'P1' | 'P2' | 'P3' | 'P4';
      crossJurisdictionSupport?: boolean;
    }
  ) {
    return fetchJson<{ success: boolean; assignment: any }>(
      `${getDistrictBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}/assignments`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          crossJurisdictionSupport: payload.crossJurisdictionSupport ?? true
        })
      }
    );
  },

  fetchEscalations(
    token: string,
    params?: { authorityLevel?: 'district' | 'state' | 'all'; districtId?: string | null; status?: string },
    signal?: AbortSignal
  ) {
    const qs = new URLSearchParams();
    if (params?.authorityLevel) qs.set('authorityLevel', params.authorityLevel);
    withOptionalDistrict(qs, params?.districtId);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{
      items: Array<
        IncidentEscalationRecord & {
          districtName?: string | null;
          districtCode?: string | null;
          incidentTitle?: string;
          incidentReferenceNumber?: string;
          incidentUrgency?: string;
          incidentLifecycleState?: string;
          policeStationName?: string | null;
        }
      >;
    }>(`${getDistrictBackendUrl()}/api/state/escalations${suffix}`, token, { signal });
  },

  fetchEscalationDetail(token: string, escalationId: string, signal?: AbortSignal) {
    return fetchJson<EscalationDetailResponse>(
      `${getDistrictBackendUrl()}/api/escalations/${encodeURIComponent(escalationId)}`,
      token,
      { signal }
    );
  },

  respondToEscalation(
    token: string,
    escalationId: string,
    payload: {
      action:
        | 'acknowledge'
        | 'under_review'
        | 'request_info'
        | 'approve_assistance'
        | 'decline_assistance'
        | 'provide_assistance'
        | 'resolve'
        | 'close';
      responseText?: string;
      infoRequest?: string;
    }
  ) {
    return fetchJson<{ success: boolean; escalation: IncidentEscalationRecord }>(
      `${getDistrictBackendUrl()}/api/escalations/${encodeURIComponent(escalationId)}/respond`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    );
  },

  provideEscalationInfo(token: string, escalationId: string, infoText: string) {
    return fetchJson<{ success: boolean; escalation: IncidentEscalationRecord }>(
      `${getDistrictBackendUrl()}/api/escalations/${encodeURIComponent(escalationId)}/provide-info`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ infoText })
      }
    );
  },

  submitStateEscalation(
    token: string,
    payload: {
      incidentId: string;
      category: EscalationCategory;
      reason: string;
      supportingNotes?: string;
      relatedIncidentIds?: string[];
    },
    districtId?: string | null
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{ success: boolean; escalation: IncidentEscalationRecord }>(
      `${getDistrictBackendUrl()}/api/district/escalations${suffix}`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    );
  },

  fetchAnalytics(
    token: string,
    params?: {
      districtId?: string | null;
      cityFilterId?: string;
      fromTs?: number;
      toTs?: number;
      category?: string;
      urgency?: string;
    },
    signal?: AbortSignal
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, params?.districtId);
    if (params?.cityFilterId && params.cityFilterId !== 'all') {
      if (params.cityFilterId === 'unmapped') qs.set('cityFilterId', 'unmapped');
      else qs.set('cityId', params.cityFilterId);
    }
    if (params?.fromTs) qs.set('fromTs', String(params.fromTs));
    if (params?.toTs) qs.set('toTs', String(params.toTs));
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.urgency && params.urgency !== 'all') qs.set('urgency', params.urgency);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<DistrictAnalyticsResponse>(
      `${getDistrictBackendUrl()}/api/district/analytics${suffix}`,
      token,
      { signal }
    );
  },

  async exportHistoryCsv(
    token: string,
    params: {
      districtId?: string | null;
      view?: string;
      cityFilterId?: string;
      urgency?: string;
      search?: string;
      fromTs?: number;
      toTs?: number;
    }
  ): Promise<string> {
    const qs = new URLSearchParams({ format: 'csv' });
    withOptionalDistrict(qs, params.districtId);
    if (params.view) qs.set('view', params.view);
    if (params.cityFilterId && params.cityFilterId !== 'all') {
      if (params.cityFilterId === 'unmapped') qs.set('unmappedOnly', 'true');
      else qs.set('cityId', params.cityFilterId);
    }
    if (params.urgency && params.urgency !== 'all') qs.set('urgency', params.urgency);
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    if (params.fromTs) qs.set('fromTs', String(params.fromTs));
    if (params.toTs) qs.set('toTs', String(params.toTs));
    const res = await fetch(`${getDistrictBackendUrl()}/api/district/history/export?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      throw new Error(`CSV export failed (HTTP ${res.status})`);
    }
    return res.text();
  },

  fetchUsers(
    token: string,
    params?: { districtId?: string | null; role?: string; cityId?: string },
    signal?: AbortSignal
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, params?.districtId);
    if (params?.role && params.role !== 'all') qs.set('role', params.role);
    if (params?.cityId && params.cityId !== 'all') qs.set('cityId', params.cityId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{ users: Array<CityManagedUser & { cityName?: string | null }>; manageableRoles: UserRole[] }>(
      `${getDistrictBackendUrl()}/api/district/users${suffix}`,
      token,
      { signal }
    );
  },

  createUser(
    token: string,
    payload: {
      badgeNumber: string;
      name: string;
      pin?: string;
      role: UserRole;
      cityId?: string | null;
      policeStationId?: string | null;
      teamId?: string | null;
    },
    districtId?: string | null
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{ success: boolean; user: CityManagedUser }>(
      `${getDistrictBackendUrl()}/api/district/users${suffix}`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    );
  },

  updateUser(
    token: string,
    userId: string,
    patch: {
      name?: string;
      role?: UserRole;
      cityId?: string | null;
      policeStationId?: string | null;
      teamId?: string | null;
      accountActive?: boolean;
    },
    districtId?: string | null
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{ success: boolean; user: CityManagedUser }>(
      `${getDistrictBackendUrl()}/api/district/users/${encodeURIComponent(userId)}${suffix}`,
      token,
      {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }
    );
  },

  fetchSettings(token: string, districtId?: string | null, signal?: AbortSignal) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<DistrictSettingsResponse>(`${getDistrictBackendUrl()}/api/district/settings${suffix}`, token, {
      signal
    });
  },

  updateSettings(
    token: string,
    patch: Partial<DistrictOperationalSettings>,
    districtId?: string | null
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, districtId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{ success: boolean; settings: DistrictOperationalSettings }>(
      `${getDistrictBackendUrl()}/api/district/settings${suffix}`,
      token,
      {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }
    );
  },

  fetchAuditLogs(
    token: string,
    params?: {
      districtId?: string | null;
      category?: string;
      userId?: string;
      search?: string;
      fromTs?: number;
      toTs?: number;
      limit?: number;
    },
    signal?: AbortSignal
  ) {
    const qs = new URLSearchParams();
    withOptionalDistrict(qs, params?.districtId);
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.userId && params.userId !== 'all') qs.set('userId', params.userId);
    if (params?.search && params.search.trim()) qs.set('search', params.search.trim());
    if (params?.fromTs) qs.set('fromTs', String(params.fromTs));
    if (params?.toTs) qs.set('toTs', String(params.toTs));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{ items: DistrictAuditLogItem[]; immutable: boolean }>(
      `${getDistrictBackendUrl()}/api/district/audit-logs${suffix}`,
      token,
      { signal }
    );
  }
};
