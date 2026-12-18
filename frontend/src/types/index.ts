export type OfficerStatus =
  | 'Available'
  | 'Patrolling'
  | 'Assigned'
  | 'Busy'
  | 'Emergency'
  | 'Lost Connection'
  | 'Offline';

export type UserRole =
  | 'officer'
  | 'dispatcher'
  | 'city_commander'
  | 'city_dispatcher'
  | 'station_commander'
  | 'state_admin';

export type JurisdictionType = 'city' | 'campus';

export interface City {
  id: string;
  code: string;
  name: string;
  districtId: string;
  districtName?: string | null;
  districtCode?: string | null;
  jurisdictionType: JurisdictionType;
  centerLat?: number | null;
  centerLng?: number | null;
  minLat?: number | null;
  maxLat?: number | null;
  minLng?: number | null;
  maxLng?: number | null;
  status: 'active' | 'inactive';
  stationCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface PoliceStation {
  id: string;
  code: string;
  name: string;
  districtId: string;
  districtName?: string | null;
  districtCode?: string | null;
  cityId?: string | null;
  cityName?: string | null;
  jurisdictionType?: JurisdictionType | null;
  divisionName?: string | null;
  subdivisionName?: string | null;
  circleName?: string | null;
  mandalName?: string | null;
  villageName?: string | null;
  phoneNo?: string | null;
  lat: number;
  lng: number;
  xmin?: number | null;
  ymin?: number | null;
  xmax?: number | null;
  ymax?: number | null;
  source: 'apsac' | 'district_created' | 'reference_seed';
  status: 'active' | 'offline' | 'standby';
  officerCount?: number;
  onlineOfficerCount?: number;
  activeIncidentCount?: number;
  facilityCount?: number;
  commanderBadgeNumber?: string;
  commanderName?: string;
  createdAt?: number;
}

export type FacilityCategory = 'police' | 'crpf' | 'rescue' | 'medical';

export interface Facility {
  id: string;
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  category: FacilityCategory;
  subType: string;
  name: string;
  status: 'available' | 'partial' | 'busy' | 'offline';
  totalCapacity: number;
  availableCount: number;
  personnelCount: number;
  contactNo?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  source: string;
  notes?: string | null;
  updatedBy?: string | null;
  updatedAt: number;
}

export interface FacilitiesSummary {
  policeStationsCount: number;
  totalOfficers: number;
  onlineOfficers: number;
  police: { units: number; totalCapacity: number; availableCount: number; personnelCount: number };
  crpf: { units: number; totalCapacity: number; availableCount: number; personnelCount: number };
  rescue: { units: number; totalCapacity: number; availableCount: number; personnelCount: number };
  medical: { units: number; totalCapacity: number; availableCount: number; personnelCount: number };
}

export interface DistrictFacilitySummary {
  districtId: string;
  districtCode: string;
  districtName: string;
  districtStatus: string;
  policeStations: number;
  totalOfficers: number;
  onlineOfficers: number;
  policeFacilities: number;
  policePersonnel: number;
  crpfUnits: number;
  crpfAvailable: number;
  crpfPersonnel: number;
  rescueUnits: number;
  rescueAvailable: number;
  rescuePersonnel: number;
  medicalHospitals: number;
  medicalBedsAvailable: number;
  medicalBedsTotal: number;
}

export interface District {
  id: string;
  code: string;
  name: string;
  stateName: string;
  centerLat: number;
  centerLng: number;
  status: 'online' | 'offline' | 'provisioning';
  lastSyncAt: number | null;
  createdAt: number;
}

export interface DistrictSummary extends District {
  totalOfficers: number;
  onlineOfficers: number;
  sosCount: number;
  activeIncidents: number;
  p1Count: number;
  pendingSyncCount: number;
}

export interface User {
  id: string;
  badgeNumber: string;
  name: string;
  role: UserRole;
  status: OfficerStatus;
  battery: number;
  teamId: string | null;
  teamName?: string;
  districtId?: string;
  districtName?: string;
  districtCode?: string;
  cityId?: string | null;
  cityName?: string | null;
  cityCode?: string | null;
  jurisdictionType?: JurisdictionType | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  lastHeartbeat?: number;
  location?: {
    latitude: number;
    longitude: number;
    heading?: number | null;
    speed?: number | null;
    accuracy?: number | null;
    networkQuality?: string | null;
    timestamp: number;
  } | null;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  color: string;
  districtId?: string;
  cityId?: string | null;
}

export type SosVerificationStatus =
  | 'pending_call'
  | 'calling'
  | 'safe'
  | 'escalated_state'
  | 'assigned_district'
  | 'dispatched_rescue'
  | 'resolved';

export type IncidentLifecycleState =
  | 'received'
  | 'unverified'
  | 'pending_verification'
  | 'confirmed'
  | 'triaged'
  | 'assigned_to_city'
  | 'assigned_to_station'
  | 'dispatched'
  | 'on_scene'
  | 'resolved'
  | 'closed'
  | 'unable_to_verify'
  | 'accidental_cancelled';

export type IncidentUrgency = 'critical' | 'high' | 'medium' | 'low';

export type IncidentConfidence = 'unknown' | 'low' | 'medium' | 'high' | 'verified';

export type DeliveryStatus =
  | 'captured'
  | 'queued'
  | 'forwarding_attempted'
  | 'backend_received'
  | 'acknowledged'
  | 'failed'
  | 'unknown';

export type EventSourceType =
  | 'safewalk_app'
  | 'hero_receiver'
  | 'sms_gateway'
  | 'lora_mesh'
  | 'operator_manual'
  | 'officer_field'
  | 'voice_call'
  | 'system';

export interface EventRecord {
  id: string;
  idempotencyKey?: string | null;
  sourceType: EventSourceType;
  sourceEventId?: string | null;
  senderDeviceId?: string | null;
  senderPhone?: string | null;
  reporterId?: string | null;
  incidentId?: string | null;
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  eventType: string;
  title?: string | null;
  description?: string | null;
  lat?: number | null;
  lng?: number | null;
  locationAccuracy?: number | null;
  locationTimestamp?: number | null;
  urgencyHint?: IncidentUrgency | null;
  confidenceHint?: IncidentConfidence | null;
  deliveryStatus: DeliveryStatus;
  deliveryAttempts: number;
  correlationStatus: 'unlinked' | 'auto_correlated' | 'manually_linked' | 'standalone_incident' | 'split';
  correlationReason?: string | null;
  payloadJson?: string | null;
  occurredAt: number;
  receivedAt: number;
  acknowledgedAt?: number | null;
  createdBy?: string | null;
}

export type AssignmentStatus =
  | 'pending'
  | 'assigned'
  | 'acknowledged'
  | 'en_route'
  | 'on_scene'
  | 'assistance_provided'
  | 'unable_to_locate'
  | 'completed'
  | 'unavailable'
  | 'cancelled';

export type AssignmentType = 'officer' | 'team' | 'station' | 'unit';

export interface DispatchAssignment {
  id: string;
  incidentId: string;
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  assigneeType: AssignmentType;
  assigneeId: string;
  assigneeName?: string | null;
  assignedBy: string;
  assignedByRole?: UserRole | null;
  status: AssignmentStatus;
  priority: 'P1' | 'P2' | 'P3' | 'P4';
  notes?: string | null;
  assignedAt: number;
  acknowledgedAt?: number | null;
  enRouteAt?: number | null;
  onSceneAt?: number | null;
  completedAt?: number | null;
  updatedAt: number;
  metadata?: string | null;
}

export interface EnrichedAssignment extends DispatchAssignment {
  assignedByName?: string | null;
  incidentReferenceNumber?: string | null;
  incidentTitle?: string | null;
  incidentDescription?: string | null;
  incidentStatus?: string | null;
  incidentUrgency?: IncidentUrgency | null;
  incidentLifecycleState?: IncidentLifecycleState | null;
  incidentConfidence?: IncidentConfidence | null;
  incidentLat?: number | null;
  incidentLng?: number | null;
  incidentLocationAccuracy?: number | null;
  incidentLocationTimestamp?: number | null;
  incidentTimeline?: string | IncidentTimelineEntry[] | null;
}

export type LocationFixStatus = 'live' | 'acquiring' | 'denied' | 'unavailable' | 'stale';

export type IncidentVerificationAction =
  | 'mark_verified'
  | 'mark_confirmed'
  | 'mark_unable_to_verify'
  | 'mark_accidental_cancelled'
  | 'manual_correction'
  | 'call_attempt'
  | 'mark_safe';

export interface IncidentVerificationRecord {
  id: string;
  incidentId: string;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  action: IncidentVerificationAction;
  previousConfidence?: IncidentConfidence | null;
  newConfidence?: IncidentConfidence | null;
  previousLifecycleState?: IncidentLifecycleState | null;
  newLifecycleState?: IncidentLifecycleState | null;
  notes?: string | null;
  verifiedBy: string;
  verifiedByName?: string | null;
  verifiedByRole?: UserRole | null;
  createdAt: number;
}

export interface IncidentTimelineRecord {
  id: string;
  incidentId: string;
  eventId?: string | null;
  assignmentId?: string | null;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  eventType: string;
  summary: string;
  detailsJson?: string | null;
  occurredAt: number;
}

export interface IncidentTimelineEntry {
  timestamp: number;
  event: string;
  lat?: number | null;
  lng?: number | null;
  trigger?: string;
  userPhone?: string;
  rawMessage?: string;
  mapsUrl?: string;
  reason?: string;
  isStopSignal?: boolean;
  pingCount?: number;
  callAttempts?: number;
  verificationStatus?: SosVerificationStatus;
  escalatedAt?: number | null;
  assignedTeamId?: string | null;
}

export interface Incident {
  id: string;
  referenceNumber?: string | null;
  title: string;
  description: string;
  category?: string | null;
  incidentType?: string | null;
  peopleAffected?: number | null;
  photoData?: string | null;
  idempotencyKey?: string | null;
  sourceClassification?: EventSourceType | string | null;
  priority: 'P1' | 'P2' | 'P3' | 'P4';
  status: 'Open' | 'Dispatched' | 'Resolved' | 'Closed';
  lifecycleState?: IncidentLifecycleState;
  urgency?: IncidentUrgency;
  confidence?: IncidentConfidence;
  deliveryStatus?: DeliveryStatus;
  operatorAcknowledgedAt?: number | null;
  operatorAcknowledgedBy?: string | null;
  locationLat: number | null;
  locationLng: number | null;
  locationAccuracy?: number | null;
  locationTimestamp?: number | null;
  reporterId: string;
  assigneeId: string | null;
  districtId?: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  timestamp: number;
  updatedAt?: number | null;
  resolvedAt?: number | null;
  closedAt?: number | null;
  mergedIntoIncidentId?: string | null;
  timeline: string | IncidentTimelineEntry[]; // Can be parsed
  pingCount?: number;
  callAttempts?: number;
  verificationStatus?: SosVerificationStatus;
  escalatedAt?: number | null;
  assignedTeamId?: string | null;
  metadata?: string | null;
}

export interface Message {
  id: string;
  senderId: string;
  senderName?: string | null;
  recipientId: string | null;
  teamId: string | null;
  districtId?: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  body: string;
  priority: number;
  timestamp: number;
  isBroadcast: boolean;
  deliveryStatus?: 'queued' | 'delivered' | 'read';
  deliveredAt?: number | null;
  readAt?: number | null;
  readBy?: string | null;
  syncStatus?: 'queued' | 'delivered' | 'read' | 'failed';
}

export interface Evidence {
  id: string;
  officerId: string;
  incidentId: string | null;
  assignmentId?: string | null;
  idempotencyKey?: string | null;
  districtId?: string;
  description: string;
  filePath: string; // Base64 simulated locally
  hash: string; // SHA-256 integrity validation
  hashVerified?: boolean;
  locationLat: number | null;
  locationLng: number | null;
  timestamp: number;
  syncStatus?: 'queued' | 'delivered' | 'failed';
}

export interface Device {
  deviceId: string;
  officerId: string | null;
  deviceName: string;
  batteryLevel: number;
  networkType: string;
  firmwareVersion: string;
  ipAddress: string;
  macAddress: string;
  lastSync: number;
  status: string;
}

export interface AuditLog {
  id: string;
  userId: string | null;
  districtId?: string | null;
  action: string;
  ipAddress: string | null;
  timestamp: number;
}

export interface StateInfrastructureHealth {
  status: 'Operational' | 'Degraded' | 'Offline';
  activeDistrictId?: string;
  cloudConfigured: boolean;
  latencyMs?: number;
  pendingSyncTotal: number;
  failedSyncTotal: number;
  syncedTotal: number;
  lanIPs?: string[];
  timestamp: number;
}

export interface StateOperationsSnapshot {
  districts: DistrictSummary[];
  incidents: Incident[];
  officers: User[];
  auditLogs: AuditLog[];
  health: StateInfrastructureHealth;
}

export type EscalationCategory =
  | 'capacity_exceeded'
  | 'unresponsive_resources'
  | 'critical_oversight'
  | 'multi_location'
  | 'major_disaster'
  | 'cross_jurisdiction'
  | 'acknowledgement_delay'
  | 'other';

export type EscalationStatus =
  | 'created'
  | 'submitted'
  | 'received'
  | 'acknowledged'
  | 'under_review'
  | 'additional_info_requested'
  | 'assistance_approved'
  | 'assistance_declined'
  | 'assistance_provided'
  | 'resolved'
  | 'closed'
  | 'dismissed';

export interface IncidentEscalationRecord {
  id: string;
  incidentId: string;
  incidentReferenceNumber?: string | null;
  incidentTitle?: string | null;
  incidentUrgency?: IncidentUrgency | null;
  incidentLifecycleState?: IncidentLifecycleState | null;
  districtId: string;
  cityId: string;
  cityName?: string | null;
  policeStationId?: string | null;
  authorityLevel: 'district' | 'state';
  category: EscalationCategory;
  reason: string;
  supportingNotes?: string | null;
  relatedIncidentIds?: string | null;
  status: EscalationStatus;
  submittedBy: string;
  submittedByName?: string | null;
  submittedByRole?: UserRole | null;
  submittedAt: number;
  acknowledgedBy?: string | null;
  acknowledgedByName?: string | null;
  acknowledgedAt?: number | null;
  districtResponse?: string | null;
  additionalInfoRequest?: string | null;
  additionalInfoProvided?: string | null;
  resolvedAt?: number | null;
  closedAt?: number | null;
  dismissedBy?: string | null;
  dismissedAt?: number | null;
  updatedAt: number;
}

export interface CityOperationalSettings {
  cityId: string;
  districtId: string;
  contactPhone?: string | null;
  contactEmail?: string | null;
  controlRoomLabel?: string | null;
  notifyCriticalSos: boolean;
  notifyEscalationUpdates: boolean;
  ackDelayThresholdMin: number | null;
  verificationDelayThresholdMin: number | null;
  assignmentAckThresholdMin: number | null;
  defaultHistoryWindowDays: number;
  updatedBy?: string | null;
  updatedByName?: string | null;
  updatedAt?: number | null;
}
