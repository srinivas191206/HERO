import {
  AssignmentStatus,
  AssignmentType,
  City,
  CityOperationalSettings,
  DispatchAssignment,
  EscalationCategory,
  EscalationStatus,
  EventRecord,
  Incident,
  IncidentEscalationRecord,
  IncidentTimelineRecord,
  IncidentUrgency,
  IncidentVerificationAction,
  IncidentVerificationRecord,
  PoliceStation,
  User,
  UserRole
} from '../../types';

export function getCityBackendUrl(): string {
  if (typeof window !== 'undefined') {
    const savedIp = localStorage.getItem('tactical_server_ip');
    if (savedIp) return `http://${savedIp}:5001`;
    return `http://${window.location.hostname}:5001`;
  }
  return 'http://localhost:5001';
}

export class CityPortalApiError extends Error {
  readonly status: number;
  readonly isAuthError: boolean;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'CityPortalApiError';
    this.status = status;
    this.isAuthError = status === 401;
  }
}

export interface EnrichedEventRecord extends EventRecord {
  incidentReferenceNumber?: string | null;
  incidentTitle?: string | null;
  incidentLifecycleState?: string | null;
  incidentUrgency?: string | null;
  incidentConfidence?: string | null;
  incidentVerificationStatus?: string | null;
  operatorAcknowledgedAt?: number | null;
  operatorAcknowledgedBy?: string | null;
  incidentStatus?: string | null;
}

export interface CityEventQueryParams {
  linked?: 'linked' | 'unlinked' | 'all';
  hasLocation?: 'with' | 'without' | 'all';
  sourceType?: string;
  urgency?: string;
  deliveryStatus?: string;
  ackState?: 'acknowledged' | 'unacknowledged' | 'all';
  verificationState?: 'awaiting' | 'verified' | 'unable_to_verify' | 'cancelled' | 'all';
  search?: string;
  fromTs?: number;
  toTs?: number;
  sort?: 'newest' | 'oldest' | 'urgency';
  page?: number;
  pageSize?: number;
}

export interface CityEventQueryResponse {
  items: EnrichedEventRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CityRecentActivityEntry {
  id: string;
  incidentId: string;
  eventId?: string | null;
  assignmentId?: string | null;
  eventType: string;
  summary: string;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  occurredAt: number;
  incidentReferenceNumber?: string | null;
  incidentTitle?: string | null;
}

export interface CityOperationalOverview {
  city: City | null;
  kpis: {
    activeIncidents: number;
    newOrUnverified: number;
    criticalIncidents: number;
    respondingIncidents: number;
    awaitingVerification: number;
    resolvedToday: number;
    resolvedCount: number;
    closedCount: number;
    totalScopedIncidents: number;
  };
  lifecycleBreakdown: Record<string, number>;
  assignmentSummary: {
    pending: number;
    assigned: number;
    acknowledged: number;
    en_route: number;
    on_scene: number;
    assistance_provided: number;
    unable_to_locate: number;
    completed: number;
    unavailable: number;
    cancelled: number;
    total: number;
  };
  priorityIncidents: Incident[];
  latestEvents: EnrichedEventRecord[];
  recentActivity: CityRecentActivityEntry[];
  lastUpdatedAt: number;
}

export type CityIncidentView =
  | 'active'
  | 'awaiting_verification'
  | 'confirmed'
  | 'responding'
  | 'on_scene'
  | 'resolved'
  | 'closed'
  | 'merged'
  | 'all';

export interface EnrichedIncidentRecord extends Incident {
  mergedIntoReferenceNumber?: string | null;
  linkedEventsCount: number;
  assignmentCount: number;
  activeAssignmentCount: number;
  completedAssignmentCount?: number;
  escalationCount?: number;
  latestEscalationStatus?: EscalationStatus | null;
  latestEscalationId?: string | null;
  latestEscalationAcknowledgedAt?: number | null;
}

export interface CityIncidentQueryParams {
  view?: CityIncidentView;
  category?: string;
  urgency?: string;
  lifecycleState?: string;
  verification?: string;
  policeStationId?: string;
  assignmentStatus?: string;
  escalationStatus?: string;
  resolutionState?: string;
  search?: string;
  fromTs?: number;
  toTs?: number;
  sort?: 'newest' | 'updated' | 'urgency';
  page?: number;
  pageSize?: number;
}

export interface CityIncidentQueryResponse {
  items: EnrichedIncidentRecord[];
  total: number;
  page: number;
  pageSize: number;
  viewCounts: Record<string, number>;
}

export interface IncidentEvidenceItem {
  id: string;
  officerId: string;
  officerName?: string | null;
  incidentId: string | null;
  description: string;
  hash: string;
  hashVerified: boolean;
  locationLat: number | null;
  locationLng: number | null;
  timestamp: number;
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'unknown';
  previewDataUri: string | null;
  retrievalAvailable: boolean;
}

export interface IncidentDetailResponse {
  incident: Incident;
  events: EventRecord[];
  assignments: DispatchAssignment[];
  verifications: IncidentVerificationRecord[];
  timeline: IncidentTimelineRecord[];
  escalations?: IncidentEscalationRecord[];
  mergedChildren: Incident[];
  mergedIntoReferenceNumber?: string | null;
  allowedTransitions: string[];
  evidence: IncidentEvidenceItem[];
  evidenceAuthorized: boolean;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
  } catch {
    // Ignore non-JSON error responses
  }
  return fallback;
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
    const msg = await parseErrorMessage(res, `Request failed with HTTP ${res.status}`);
    throw new CityPortalApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

export class CityPortalService {
  static async fetchAuthoritativeMe(token: string, signal?: AbortSignal): Promise<User> {
    const payload = await fetchJson<{ user?: User }>(`${getCityBackendUrl()}/api/auth/me`, token, {
      method: 'GET',
      signal
    });
    if (!payload?.user) {
      throw new CityPortalApiError(500, 'Authoritative user profile missing from server response.');
    }
    return payload.user;
  }

  static async fetchAuthorizedCityProfile(
    token: string,
    authoritativeCityId: string,
    signal?: AbortSignal
  ): Promise<City> {
    const city = await fetchJson<City>(
      `${getCityBackendUrl()}/api/cities/${encodeURIComponent(authoritativeCityId)}`,
      token,
      { method: 'GET', signal }
    );
    if (!city || city.id !== authoritativeCityId) {
      throw new CityPortalApiError(403, 'Jurisdiction mismatch detected on city profile response.');
    }
    return city;
  }

  static async fetchJurisdictionStations(
    token: string,
    authoritativeCityId: string,
    signal?: AbortSignal
  ): Promise<PoliceStation[]> {
    const stations = await fetchJson<PoliceStation[]>(
      `${getCityBackendUrl()}/api/cities/${encodeURIComponent(authoritativeCityId)}/police-stations`,
      token,
      { method: 'GET', signal }
    );
    return Array.isArray(stations) ? stations : [];
  }

  static async fetchCityOverview(token: string, signal?: AbortSignal): Promise<CityOperationalOverview> {
    return fetchJson<CityOperationalOverview>(`${getCityBackendUrl()}/api/city/overview`, token, {
      method: 'GET',
      signal
    });
  }

  static async fetchCityEvents(
    token: string,
    params: CityEventQueryParams = {},
    signal?: AbortSignal
  ): Promise<CityEventQueryResponse> {
    const qs = new URLSearchParams({ enriched: 'true' });
    if (params.linked && params.linked !== 'all') qs.set('linked', params.linked);
    if (params.hasLocation && params.hasLocation !== 'all') qs.set('hasLocation', params.hasLocation);
    if (params.sourceType && params.sourceType !== 'all') qs.set('sourceType', params.sourceType);
    if (params.urgency && params.urgency !== 'all') qs.set('urgency', params.urgency);
    if (params.deliveryStatus && params.deliveryStatus !== 'all') qs.set('deliveryStatus', params.deliveryStatus);
    if (params.ackState && params.ackState !== 'all') qs.set('ackState', params.ackState);
    if (params.verificationState && params.verificationState !== 'all') {
      qs.set('verificationState', params.verificationState);
    }
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    if (typeof params.fromTs === 'number') qs.set('fromTs', String(params.fromTs));
    if (typeof params.toTs === 'number') qs.set('toTs', String(params.toTs));
    if (params.sort) qs.set('sort', params.sort);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));

    return fetchJson<CityEventQueryResponse>(`${getCityBackendUrl()}/api/events?${qs.toString()}`, token, {
      method: 'GET',
      signal
    });
  }

  static async fetchCityIncidents(token: string, signal?: AbortSignal): Promise<Incident[]> {
    const res = await fetchJson<Incident[]>(`${getCityBackendUrl()}/api/incidents`, token, {
      method: 'GET',
      signal
    });
    return Array.isArray(res) ? res : [];
  }

  static async fetchIncidentDetails(
    token: string,
    incidentId: string,
    signal?: AbortSignal
  ): Promise<IncidentDetailResponse> {
    return fetchJson<IncidentDetailResponse>(
      `${getCityBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}`,
      token,
      { method: 'GET', signal }
    );
  }

  static async acknowledgeIncident(
    token: string,
    incidentId: string,
    notes?: string
  ): Promise<{ success: boolean; incident: Incident }> {
    return fetchJson<{ success: boolean; incident: Incident }>(
      `${getCityBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}/acknowledge`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ notes })
      }
    );
  }

  static async acknowledgeUnlinkedEvent(
    token: string,
    eventId: string
  ): Promise<{ success: boolean; event: EventRecord }> {
    return fetchJson<{ success: boolean; event: EventRecord }>(
      `${getCityBackendUrl()}/api/events/${encodeURIComponent(eventId)}/delivery`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ deliveryStatus: 'acknowledged' })
      }
    );
  }

  static async verifyIncident(
    token: string,
    incidentId: string,
    input: {
      action: IncidentVerificationAction;
      notes?: string;
      correctedTitle?: string;
      correctedDescription?: string;
      correctedUrgency?: IncidentUrgency;
      correctedLat?: number | null;
      correctedLng?: number | null;
    }
  ): Promise<{ success: boolean; incident: Incident; verification: IncidentVerificationRecord }> {
    return fetchJson<{ success: boolean; incident: Incident; verification: IncidentVerificationRecord }>(
      `${getCityBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}/verify`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(input)
      }
    );
  }

  static async createIncidentFromEvent(
    token: string,
    eventId: string,
    overrides?: { title?: string; description?: string; urgency?: IncidentUrgency; reason?: string }
  ): Promise<{ success: boolean; newIncident: Incident }> {
    return fetchJson<{ success: boolean; newIncident: Incident }>(
      `${getCityBackendUrl()}/api/events/${encodeURIComponent(eventId)}/split`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(overrides || {})
      }
    );
  }

  static async linkEventToIncident(
    token: string,
    eventId: string,
    incidentId: string,
    reason?: string
  ): Promise<{ success: boolean; event: EventRecord; incident: Incident }> {
    return fetchJson<{ success: boolean; event: EventRecord; incident: Incident }>(
      `${getCityBackendUrl()}/api/events/${encodeURIComponent(eventId)}/link`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ incidentId, reason })
      }
    );
  }

  static async unlinkEventFromIncident(
    token: string,
    eventId: string,
    reason?: string
  ): Promise<{ success: boolean; event: EventRecord }> {
    return fetchJson<{ success: boolean; event: EventRecord }>(
      `${getCityBackendUrl()}/api/events/${encodeURIComponent(eventId)}/unlink`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ reason })
      }
    );
  }

  static async fetchCityIncidentsPaginated(
    token: string,
    params: CityIncidentQueryParams = {},
    signal?: AbortSignal
  ): Promise<CityIncidentQueryResponse> {
    const qs = new URLSearchParams({ enriched: 'true' });
    if (params.view) qs.set('view', params.view);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.urgency && params.urgency !== 'all') qs.set('urgency', params.urgency);
    if (params.lifecycleState && params.lifecycleState !== 'all') qs.set('lifecycleState', params.lifecycleState);
    if (params.verification && params.verification !== 'all') qs.set('verification', params.verification);
    if (params.policeStationId && params.policeStationId !== 'all') qs.set('policeStationId', params.policeStationId);
    if (params.assignmentStatus && params.assignmentStatus !== 'all') qs.set('assignmentStatus', params.assignmentStatus);
    if (params.escalationStatus && params.escalationStatus !== 'all') qs.set('escalationStatus', params.escalationStatus);
    if (params.resolutionState && params.resolutionState !== 'all') qs.set('resolutionState', params.resolutionState);
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    if (typeof params.fromTs === 'number') qs.set('fromTs', String(params.fromTs));
    if (typeof params.toTs === 'number') qs.set('toTs', String(params.toTs));
    if (params.sort) qs.set('sort', params.sort);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));

    return fetchJson<CityIncidentQueryResponse>(
      `${getCityBackendUrl()}/api/incidents?${qs.toString()}`,
      token,
      { method: 'GET', signal }
    );
  }

  static async transitionIncidentLifecycle(
    token: string,
    incidentId: string,
    payload: { lifecycleState: string; urgency?: IncidentUrgency; notes?: string }
  ): Promise<{ success: boolean; incident: Incident }> {
    return fetchJson<{ success: boolean; incident: Incident }>(
      `${getCityBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}/lifecycle`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    );
  }

  static async mergeIncidents(
    token: string,
    sourceIncidentId: string,
    targetIncidentId: string,
    reason?: string
  ): Promise<{ success: boolean; source: Incident; target: Incident; reassignedEventsCount: number }> {
    return fetchJson<{ success: boolean; source: Incident; target: Incident; reassignedEventsCount: number }>(
      `${getCityBackendUrl()}/api/incidents/merge`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ sourceIncidentId, targetIncidentId, reason })
      }
    );
  }

  static async verifyEvidenceRecord(
    token: string,
    evidenceId: string
  ): Promise<{ id: string; verified: boolean; storedHash: string; computedHash: string }> {
    return fetchJson<{ id: string; verified: boolean; storedHash: string; computedHash: string }>(
      `${getCityBackendUrl()}/api/evidence/${encodeURIComponent(evidenceId)}/verify`,
      token,
      { method: 'POST', body: JSON.stringify({}) }
    );
  }

  static async fetchCityAssignmentsEnriched(
    token: string,
    filters?: {
      status?: AssignmentStatus;
      assigneeId?: string;
      limit?: number;
    },
    signal?: AbortSignal
  ): Promise<EnrichedAssignmentRecord[]> {
    const qs = new URLSearchParams();
    qs.set('enriched', 'true');
    if (filters?.status) qs.set('status', filters.status);
    if (filters?.assigneeId) qs.set('assigneeId', filters.assigneeId);
    if (filters?.limit) qs.set('limit', String(filters.limit));

    return fetchJson<EnrichedAssignmentRecord[]>(
      `${getCityBackendUrl()}/api/assignments?${qs.toString()}`,
      token,
      { method: 'GET', signal }
    );
  }

  static async fetchCityResources(
    token: string,
    signal?: AbortSignal
  ): Promise<CityResourceDirectory> {
    return fetchJson<CityResourceDirectory>(
      `${getCityBackendUrl()}/api/city/resources`,
      token,
      { method: 'GET', signal }
    );
  }

  static async fetchIncidentRecommendations(
    token: string,
    incidentId: string,
    signal?: AbortSignal
  ): Promise<AdvisoryRecommendationsResponse> {
    return fetchJson<AdvisoryRecommendationsResponse>(
      `${getCityBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}/recommendations?advisory=true`,
      token,
      { method: 'GET', signal }
    );
  }

  static async createAssignment(
    token: string,
    incidentId: string,
    payload: {
      assigneeType: AssignmentType;
      assigneeId: string;
      priority?: 'P1' | 'P2' | 'P3' | 'P4';
      notes?: string;
      idempotencyKey?: string;
    }
  ): Promise<{ success: boolean; assignment: DispatchAssignment; incident: Incident }> {
    return fetchJson<{ success: boolean; assignment: DispatchAssignment; incident: Incident }>(
      `${getCityBackendUrl()}/api/incidents/${encodeURIComponent(incidentId)}/assignments`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    );
  }

  static async updateAssignmentStatus(
    token: string,
    assignmentId: string,
    status: AssignmentStatus,
    notes?: string
  ): Promise<{ success: boolean; assignment: DispatchAssignment; incident?: Incident }> {
    return fetchJson<{ success: boolean; assignment: DispatchAssignment; incident?: Incident }>(
      `${getCityBackendUrl()}/api/assignments/${encodeURIComponent(assignmentId)}/status`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ status, notes })
      }
    );
  }

  static async reassignAssignment(
    token: string,
    assignmentId: string,
    payload: {
      assigneeType: AssignmentType;
      assigneeId: string;
      reason?: string;
      notes?: string;
    }
  ): Promise<{
    success: boolean;
    cancelledAssignment: DispatchAssignment;
    assignment: DispatchAssignment;
    incident?: Incident;
  }> {
    return fetchJson<{
      success: boolean;
      cancelledAssignment: DispatchAssignment;
      assignment: DispatchAssignment;
      incident?: Incident;
    }>(`${getCityBackendUrl()}/api/assignments/${encodeURIComponent(assignmentId)}/reassign`, token, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static async fetchCityEscalations(
    token: string,
    filters?: { status?: string; category?: string; incidentId?: string },
    signal?: AbortSignal
  ): Promise<CityEscalationsOverviewResponse> {
    const qs = new URLSearchParams();
    if (filters?.status && filters.status !== 'all') qs.set('status', filters.status);
    if (filters?.category && filters.category !== 'all') qs.set('category', filters.category);
    if (filters?.incidentId) qs.set('incidentId', filters.incidentId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<CityEscalationsOverviewResponse>(
      `${getCityBackendUrl()}/api/city/escalations${suffix}`,
      token,
      { method: 'GET', signal }
    );
  }

  static async submitCityEscalation(
    token: string,
    payload: {
      incidentId: string;
      category: EscalationCategory;
      reason: string;
      supportingNotes?: string;
      relatedIncidentIds?: string[];
    }
  ): Promise<{ success: boolean; escalation: IncidentEscalationRecord; incident: Incident }> {
    return fetchJson<{ success: boolean; escalation: IncidentEscalationRecord; incident: Incident }>(
      `${getCityBackendUrl()}/api/city/escalations`,
      token,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  }

  static async recordAttentionDecision(
    token: string,
    payload: {
      incidentId: string;
      indicatorCode: string;
      decision: 'dismissed' | 'deferred';
      reason: string;
      deferMinutes?: number;
    }
  ): Promise<{ success: boolean }> {
    return fetchJson<{ success: boolean }>(
      `${getCityBackendUrl()}/api/city/escalations/decisions`,
      token,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  }

  static async provideEscalationInfo(
    token: string,
    escalationId: string,
    infoText: string
  ): Promise<{ success: boolean; escalation: IncidentEscalationRecord }> {
    return fetchJson<{ success: boolean; escalation: IncidentEscalationRecord }>(
      `${getCityBackendUrl()}/api/escalations/${encodeURIComponent(escalationId)}/provide-info`,
      token,
      { method: 'POST', body: JSON.stringify({ infoText }) }
    );
  }

  static async fetchCityAnalytics(
    token: string,
    filters?: {
      fromTs?: number;
      toTs?: number;
      category?: string;
      urgency?: string;
      policeStationId?: string;
    },
    signal?: AbortSignal
  ): Promise<CityAnalyticsResponse> {
    const qs = new URLSearchParams();
    if (typeof filters?.fromTs === 'number') qs.set('fromTs', String(filters.fromTs));
    if (typeof filters?.toTs === 'number') qs.set('toTs', String(filters.toTs));
    if (filters?.category && filters.category !== 'all') qs.set('category', filters.category);
    if (filters?.urgency && filters.urgency !== 'all') qs.set('urgency', filters.urgency);
    if (filters?.policeStationId && filters.policeStationId !== 'all') {
      qs.set('policeStationId', filters.policeStationId);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<CityAnalyticsResponse>(
      `${getCityBackendUrl()}/api/city/analytics${suffix}`,
      token,
      { method: 'GET', signal }
    );
  }

  static async exportCityHistoryCsv(
    token: string,
    params: CityIncidentQueryParams = {}
  ): Promise<{ filename: string; csvText: string }> {
    const qs = new URLSearchParams({ format: 'csv' });
    if (params.view) qs.set('view', params.view);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.urgency && params.urgency !== 'all') qs.set('urgency', params.urgency);
    if (params.lifecycleState && params.lifecycleState !== 'all') qs.set('lifecycleState', params.lifecycleState);
    if (params.verification && params.verification !== 'all') qs.set('verification', params.verification);
    if (params.policeStationId && params.policeStationId !== 'all') qs.set('policeStationId', params.policeStationId);
    if (params.assignmentStatus && params.assignmentStatus !== 'all') qs.set('assignmentStatus', params.assignmentStatus);
    if (params.escalationStatus && params.escalationStatus !== 'all') qs.set('escalationStatus', params.escalationStatus);
    if (params.resolutionState && params.resolutionState !== 'all') qs.set('resolutionState', params.resolutionState);
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    if (typeof params.fromTs === 'number') qs.set('fromTs', String(params.fromTs));
    if (typeof params.toTs === 'number') qs.set('toTs', String(params.toTs));

    const res = await fetch(`${getCityBackendUrl()}/api/city/history/export?${qs.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      const msg = await parseErrorMessage(res, `Export failed with HTTP ${res.status}`);
      throw new CityPortalApiError(res.status, msg);
    }
    const cd = res.headers.get('content-disposition') || '';
    const match = /filename="([^"]+)"/.exec(cd);
    const csvText = await res.text();
    return { filename: match?.[1] || `hero-city-history-${Date.now()}.csv`, csvText };
  }

  static async fetchCitySettings(
    token: string,
    signal?: AbortSignal
  ): Promise<CitySettingsBundleResponse> {
    return fetchJson<CitySettingsBundleResponse>(
      `${getCityBackendUrl()}/api/city/settings`,
      token,
      { method: 'GET', signal }
    );
  }

  static async updateCitySettings(
    token: string,
    patch: Partial<{
      contactPhone: string | null;
      contactEmail: string | null;
      controlRoomLabel: string | null;
      notifyCriticalSos: boolean;
      notifyEscalationUpdates: boolean;
      ackDelayThresholdMin: number | null;
      verificationDelayThresholdMin: number | null;
      assignmentAckThresholdMin: number | null;
      defaultHistoryWindowDays: number;
    }>
  ): Promise<{ success: boolean; settings: CityOperationalSettings }> {
    return fetchJson<{ success: boolean; settings: CityOperationalSettings }>(
      `${getCityBackendUrl()}/api/city/settings`,
      token,
      { method: 'PATCH', body: JSON.stringify(patch) }
    );
  }

  static async fetchCityUsers(
    token: string,
    signal?: AbortSignal
  ): Promise<CityUsersDirectoryResponse> {
    return fetchJson<CityUsersDirectoryResponse>(
      `${getCityBackendUrl()}/api/city/users`,
      token,
      { method: 'GET', signal }
    );
  }

  static async createCityUser(
    token: string,
    payload: {
      badgeNumber: string;
      name: string;
      pin: string;
      role: UserRole;
      policeStationId?: string | null;
      teamId?: string | null;
    }
  ): Promise<{ success: boolean; user: CityManagedUser }> {
    return fetchJson<{ success: boolean; user: CityManagedUser }>(
      `${getCityBackendUrl()}/api/city/users`,
      token,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  }

  static async updateCityUser(
    token: string,
    userId: string,
    patch: {
      name?: string;
      role?: UserRole;
      policeStationId?: string | null;
      teamId?: string | null;
      accountActive?: boolean;
    }
  ): Promise<{ success: boolean; user: CityManagedUser }> {
    return fetchJson<{ success: boolean; user: CityManagedUser }>(
      `${getCityBackendUrl()}/api/city/users/${encodeURIComponent(userId)}`,
      token,
      { method: 'PATCH', body: JSON.stringify(patch) }
    );
  }

  static async fetchCityAuditLogs(
    token: string,
    filters?: { category?: string; search?: string; limit?: number },
    signal?: AbortSignal
  ): Promise<{ items: CityAuditLogItem[]; immutable: boolean }> {
    const qs = new URLSearchParams();
    if (filters?.category && filters.category !== 'all') qs.set('category', filters.category);
    if (filters?.search && filters.search.trim()) qs.set('search', filters.search.trim());
    if (filters?.limit) qs.set('limit', String(filters.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<{ items: CityAuditLogItem[]; immutable: boolean }>(
      `${getCityBackendUrl()}/api/city/audit-logs${suffix}`,
      token,
      { method: 'GET', signal }
    );
  }

  static async fetchCityMap(
    token: string,
    params: CityMapQueryParams = {},
    signal?: AbortSignal
  ): Promise<CityMapResponse> {
    const qs = new URLSearchParams();
    if (params.timeRange) qs.set('timeRange', params.timeRange);
    if (params.incidentView && params.incidentView !== 'all') qs.set('incidentView', params.incidentView);
    if (params.lifecycleState && params.lifecycleState !== 'all') qs.set('lifecycleState', params.lifecycleState);
    if (params.urgency && params.urgency !== 'all') qs.set('urgency', params.urgency);
    if (params.eventSource && params.eventSource !== 'all') qs.set('eventSource', params.eventSource);
    if (params.includeLinkedEvents === false) qs.set('includeLinkedEvents', 'false');
    if (typeof params.fromTs === 'number') qs.set('fromTs', String(params.fromTs));
    if (typeof params.toTs === 'number') qs.set('toTs', String(params.toTs));
    if (params.bbox) qs.set('bbox', params.bbox);
    if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<CityMapResponse>(`${getCityBackendUrl()}/api/city/map${suffix}`, token, {
      method: 'GET',
      signal
    });
  }

  static async fetchCityGisIntelligence(
    token: string,
    params: CityGisIntelligenceQuery = {},
    signal?: AbortSignal
  ): Promise<CityGisIntelligenceResponse> {
    const qs = new URLSearchParams();
    if (params.timeRange) qs.set('timeRange', params.timeRange);
    if (typeof params.fromTs === 'number') qs.set('fromTs', String(params.fromTs));
    if (typeof params.toTs === 'number') qs.set('toTs', String(params.toTs));
    if (typeof params.focusLat === 'number') qs.set('focusLat', String(params.focusLat));
    if (typeof params.focusLng === 'number') qs.set('focusLng', String(params.focusLng));
    if (typeof params.radiusMeters === 'number') qs.set('radiusMeters', String(params.radiusMeters));
    if (typeof params.selectLat === 'number') qs.set('selectLat', String(params.selectLat));
    if (typeof params.selectLng === 'number') qs.set('selectLng', String(params.selectLng));
    if (typeof params.selectRadiusMeters === 'number') {
      qs.set('selectRadiusMeters', String(params.selectRadiusMeters));
    }
    if (params.includeRoads) qs.set('includeRoads', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<CityGisIntelligenceResponse>(
      `${getCityBackendUrl()}/api/city/gis/intelligence${suffix}`,
      token,
      { method: 'GET', signal }
    );
  }
}

export interface CityGisIntelligenceQuery {
  timeRange?: 'live' | 'recent_24h' | 'historical';
  fromTs?: number;
  toTs?: number;
  focusLat?: number | null;
  focusLng?: number | null;
  radiusMeters?: number;
  selectLat?: number | null;
  selectLng?: number | null;
  selectRadiusMeters?: number;
  includeRoads?: boolean;
}

export interface GisLayerCatalogEntry {
  id: string;
  group: 'environmental' | 'infrastructure' | 'hazard' | 'analysis' | 'weather_optional';
  name: string;
  status: 'available' | 'outside_jurisdiction_coverage' | 'dataset_unavailable';
  classification: 'authoritative' | 'reference_static' | 'derived_static' | 'optional_live_remote';
  temporalMode: 'static' | 'historical' | 'derived' | 'live_optional';
  sourceOrganization: string;
  datasetName: string;
  crs: string;
  lastUpdated: string;
  updateFrequency: string;
  resolutionOrAccuracy: string;
  licenseAndRestrictions: string;
  limitations: string;
  featureCount: number;
}

export interface CityGisIntelligenceResponse {
  city: {
    id: string;
    name: string;
    districtId: string;
    jurisdictionType: 'city' | 'campus';
    centerLat: number;
    centerLng: number;
  };
  generatedAt: number;
  canViewOfficerTelemetry: boolean;
  layerCatalog: GisLayerCatalogEntry[];
  geojsonOverlays: {
    waterBodies: { type: 'FeatureCollection'; features: any[] };
    hospitals: { type: 'FeatureCollection'; features: any[] };
    transitHubs: { type: 'FeatureCollection'; features: any[] };
    roads: { type: 'FeatureCollection'; features: any[] };
    hazardReferenceEnvelopes: { type: 'FeatureCollection'; features: any[] };
  };
  analysis: {
    distanceDisclaimer: string;
    focusPoint: { lat: number; lng: number; radiusMeters: number };
    nearbyFacilities: {
      stations: Array<{
        id: string;
        name: string;
        category: string;
        source: string;
        lat: number;
        lng: number;
        straightLineMeters: number;
      }>;
      medicalAndFacilities: Array<{
        id: string;
        name: string;
        category: string;
        subType: string;
        beds: number | null;
        emergency: string | null;
        lat: number;
        lng: number;
        straightLineMeters: number;
        source: string;
      }>;
    };
    hazardExposure: {
      disclaimer: string;
      referenceEnvelopesChecked: number;
      incidentMatches: Array<{
        incidentId: string;
        referenceNumber: string;
        title: string;
        hazardId: string;
        hazardName: string;
        exposureStatus:
          | 'inside_confirmed'
          | 'uncertain_boundary_overlap'
          | 'near_boundary'
          | 'outside'
          | 'unknown_no_coordinates';
        distanceToBoundaryMeters: number | null;
        locationAccuracyMeters: number | null;
        note: string;
      }>;
      exposedAssets: Array<{
        assetId: string;
        assetKind: 'police_station' | 'hospital' | 'facility';
        name: string;
        exposureStatus:
          | 'inside_confirmed'
          | 'uncertain_boundary_overlap'
          | 'near_boundary'
          | 'outside'
          | 'unknown_no_coordinates';
        distanceToBoundaryMeters: number | null;
      }>;
      unmappedIncidentsExcludedCount: number;
    };
    incidentConcentration: {
      timeRange: 'live' | 'recent_24h' | 'historical';
      minimumSampleThreshold: number;
      mappedIncidentCount: number;
      unmappedIncidentsCount: number;
      sufficientData: boolean;
      limitationNote: string;
      bins: Array<{
        cellId: string;
        centerLat: number;
        centerLng: number;
        count: number;
        criticalCount: number;
        sampleIncidentIds: string[];
      }>;
    };
    coverageAnalysis: {
      gapThresholdMeters: number;
      mappedStationsCount: number;
      unmappedStationsCount: number;
      mappedMedicalFacilitiesCount: number;
      averageNearestStationMeters: number | null;
      averageNearestMedicalMeters: number | null;
      incidentsBeyondThresholdCount: number;
      limitedCoverageAreas: Array<{
        incidentId: string;
        referenceNumber: string;
        title: string;
        lat: number;
        lng: number;
        nearestStationMeters: number | null;
        nearestMedicalMeters: number | null;
      }>;
      assumptionsAndLimitations: string;
    };
    areaSelection: {
      centerLat: number;
      centerLng: number;
      radiusMeters: number;
      incidents: Array<{
        id: string;
        referenceNumber: string;
        title: string;
        urgency: string;
        straightLineMeters: number;
      }>;
      eventsCount: number;
      stationsCount: number;
      hospitalsCount: number;
    } | null;
  };
}

export interface CityMapQueryParams {
  timeRange?: 'live' | 'recent_24h' | 'historical';
  incidentView?: string;
  lifecycleState?: string;
  urgency?: string;
  eventSource?: string;
  includeLinkedEvents?: boolean;
  fromTs?: number;
  toTs?: number;
  bbox?: string;
  limit?: number;
}

export interface CityMapIncident extends Incident {
  hasValidCoordinates: boolean;
  locationStatus: 'valid' | 'approximate' | 'missing_or_unavailable';
  linkedEventCount?: number;
  activeAssignmentCount?: number;
  latestAssignmentStatus?: AssignmentStatus | null;
  primaryStationName?: string | null;
}

export interface CityMapEvent extends EnrichedEventRecord {
  hasValidCoordinates: boolean;
  locationStatus: 'valid' | 'approximate' | 'missing_or_unavailable';
}

export interface CityMapStation extends Omit<PoliceStation, 'commanderName'> {
  commanderName?: string | null;
  isOfficialApsac?: boolean;
  isCampusDemoWorkspace?: boolean;
  hasValidCoordinates: boolean;
  activeOfficerCount?: number;
  availableOfficerCount?: number;
  activeAssignmentCount?: number;
}

export interface CityMapOfficer {
  id: string;
  name: string;
  badgeNumber?: string | null;
  rank?: string | null;
  role?: UserRole;
  status: string;
  policeStationId?: string | null;
  stationName?: string | null;
  teamId?: string | null;
  teamName?: string | null;
  activeAssignmentCount?: number;
  hasValidCoordinates: boolean;
  telemetryFreshness: 'live' | 'stale' | 'unavailable';
  lastTelemetryAt: number | null;
  location: {
    latitude: number;
    longitude: number;
    heading: number | null;
    speed: number | null;
    accuracy: number | null;
    networkQuality: string | null;
    timestamp: number;
  } | null;
}

export interface CityMapFacility {
  id: string;
  name: string;
  type: string;
  category?: string | null;
  status?: string | null;
  lat: number | null;
  lng: number | null;
  capacity?: number | null;
  contactPhone?: string | null;
  policeStationId?: string | null;
  hasValidCoordinates: boolean;
}

export interface CityMapUnit {
  id: string;
  name: string;
  unitType?: string | null;
  status: string;
  policeStationId?: string | null;
  stationName?: string | null;
  lat: number | null;
  lng: number | null;
  hasValidCoordinates: boolean;
}

export interface CityMapTeam {
  id: string;
  name: string;
  teamType?: string | null;
  status: string;
  policeStationId?: string | null;
  stationName?: string | null;
  memberCount?: number;
}

export interface CityMapStationBoundaryFeature {
  type: 'Feature';
  properties: {
    id: string;
    code?: string | null;
    name: string;
    districtId: string;
    cityId: string;
    circleName?: string | null;
    divisionName?: string | null;
    source: string;
  };
  geometry: {
    type: string;
    coordinates: unknown;
  };
}

export interface CityMapResponse {
  city: City & {
    boundaryAvailable: boolean;
    boundaryNotice: string;
  };
  stationBoundaries: {
    type: 'FeatureCollection';
    features: CityMapStationBoundaryFeature[];
  };
  incidents: CityMapIncident[];
  events: CityMapEvent[];
  stations: CityMapStation[];
  officers: CityMapOfficer[];
  teams: CityMapTeam[];
  facilities: CityMapFacility[];
  units: CityMapUnit[];
  meta: {
    fetchedAt: number;
    timeRange: 'live' | 'recent_24h' | 'historical';
    totalIncidents: number;
    totalEvents: number;
    unmappedIncidentsCount: number;
    unmappedEventsCount: number;
    unmappedStationsCount: number;
    liveOfficersCount: number;
    staleOfficersCount: number;
  };
}

export type ResourceAvailability = 'available' | 'busy' | 'unavailable' | 'unknown';

export interface EnrichedAssignmentRecord extends DispatchAssignment {
  assignedByName?: string | null;
  incidentReferenceNumber?: string | null;
  incidentTitle?: string | null;
  incidentUrgency?: IncidentUrgency | null;
  incidentLifecycleState?: string | null;
}

export interface DirectoryOfficer {
  id: string;
  badgeNumber: string;
  name: string;
  role: string;
  status: string;
  battery: number;
  teamId?: string | null;
  teamName?: string | null;
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  lastHeartbeat?: number | null;
  availability: ResourceAvailability;
  activeAssignmentCount: number;
  currentAssignment?: {
    id: string;
    incidentId: string;
    status: AssignmentStatus;
    incidentReferenceNumber?: string | null;
  } | null;
}

export interface DirectoryTeam {
  id: string;
  name: string;
  description: string;
  color: string;
  districtId: string;
  cityId?: string | null;
  memberCount: number;
  availableMemberCount: number;
  members: Array<{
    id: string;
    name: string;
    badgeNumber: string;
    availability: ResourceAvailability;
  }>;
  availability: ResourceAvailability;
  activeAssignmentCount: number;
  currentAssignment?: {
    id: string;
    incidentId: string;
    status: string;
    incidentReferenceNumber?: string | null;
  } | null;
}

export interface DirectoryStation {
  id: string;
  code?: string | null;
  name: string;
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  jurisdictionType?: string | null;
  source?: string | null;
  status: string;
  phoneNo?: string | null;
  lat?: number | null;
  lng?: number | null;
  isCampusDemoWorkspace: boolean;
  officerCount: number;
  availableOfficerCount: number;
}

export interface DirectoryUnit {
  id: string;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  category: string;
  subType?: string | null;
  name: string;
  status: string;
  totalCapacity: number;
  availableCount: number;
  personnelCount: number;
  contactNo?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  isDispatchable: boolean;
  availability: ResourceAvailability;
}

export interface DirectoryFacility {
  id: string;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  category: string;
  subType?: string | null;
  name: string;
  status: string;
  totalCapacity: number;
  availableCount: number;
  personnelCount: number;
  contactNo?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  isDispatchable: boolean;
}

export interface CityResourceDirectory {
  officers: DirectoryOfficer[];
  teams: DirectoryTeam[];
  stations: DirectoryStation[];
  units: DirectoryUnit[];
  unitDirectoryModeled: boolean;
  facilities: DirectoryFacility[];
  summary: {
    availableOfficers: number;
    busyOfficers: number;
    unavailableOfficers: number;
    unknownOfficers: number;
    availableTeams: number;
    busyTeams: number;
    unavailableTeams: number;
    unknownTeams: number;
    availableUnits: number | null;
    totalStations: number;
    activeStations: number;
    supportingFacilities: number;
  };
}

export interface AdvisoryResourceRecommendation {
  resourceType: 'officer' | 'team' | 'station';
  id: string;
  name: string;
  subtitle: string;
  availability: ResourceAvailability;
  activeAssignmentCount: number;
  distanceKm: number | null;
  hasVerifiedGps: boolean;
  policeStationId?: string | null;
  policeStationName?: string | null;
  teamId?: string | null;
  reasons: string[];
}

export interface AdvisoryRecommendationsResponse {
  incidentId: string;
  advisoryOnly: true;
  items: AdvisoryResourceRecommendation[];
}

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
  urgency: IncidentUrgency | string;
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

export interface CityEscalationsOverviewResponse {
  escalations: IncidentEscalationRecord[];
  attentionCandidates: AttentionCandidate[];
  thresholdPolicy: {
    ackDelayThresholdMin: number | null;
    verificationDelayThresholdMin: number | null;
    assignmentAckThresholdMin: number | null;
    thresholdsConfigured: boolean;
  };
  parentAuthority: {
    districtId: string;
    districtName: string;
    cityStatus: string;
  };
}

export interface AnalyticsTimingMetric {
  key: string;
  label: string;
  definition: string;
  sampleCount: number;
  missingCount: number;
  meanMs: number | null;
  medianMs: number | null;
  status: 'available' | 'insufficient_data';
}

export interface CityAnalyticsResponse {
  volume: {
    totalOperationalIncidents: number;
    mergedOutIncidents: number;
    byCategory: Record<string, number>;
    byUrgency: Record<string, number>;
    byLifecycleState: Record<string, number>;
    dailyTrend: Array<{ date: string; count: number }>;
  };
  verification: {
    totalRequiringReview: number;
    verifiedConfirmed: number;
    unableToVerify: number;
    accidentalCancelled: number;
    pendingVerification: number;
  };
  response: {
    incidentsWithAssignments: number;
    incidentsWithoutAssignments: number;
    totalAssignments: number;
    completedAssignments: number;
    cancelledAssignments: number;
    unableToLocateAssignments: number;
    assignmentsByType: Record<string, number>;
  };
  escalations: {
    submitted: number;
    acknowledged: number;
    awaitingResponse: number;
    resolvedOrClosed: number;
    byCategory: Record<string, number>;
  };
  resolution: {
    resolved: number;
    closed: number;
    unresolved: number;
    mergedOut: number;
  };
  timingMetrics: AnalyticsTimingMetric[];
  definitions: Record<string, string>;
  generatedAt: number;
}

export interface CitySettingsBundleResponse {
  city: City;
  stations: PoliceStation[];
  unmappedDistrictStationsCount: number;
  settings: CityOperationalSettings;
  canEditSettings: boolean;
  inheritedEscalationPolicies: Array<{
    id: string;
    name: string;
    value: string;
    source: string;
    readOnly: boolean;
  }>;
}

export interface CityManagedUser {
  id: string;
  badgeNumber: string;
  name: string;
  role: UserRole;
  status: string;
  accountActive: boolean;
  teamId?: string | null;
  teamName?: string | null;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  lastHeartbeat?: number | null;
}

export interface CityUsersDirectoryResponse {
  users: CityManagedUser[];
  canManageUsers: boolean;
  manageableRoles: UserRole[];
}

export interface CityAuditLogItem {
  id: string;
  userId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  districtId: string;
  cityId?: string | null;
  category?: string | null;
  targetId?: string | null;
  action: string;
  ipAddress?: string | null;
  timestamp: number;
}
