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
  createdBy?: string | null;
  createdAt: number;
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

export interface District {
  id: string;
  code: string;
  name: string;
  stateName: string;
  centerLat: number;
  centerLng: number;
  nodeKeyHash?: string | null;
  status: 'online' | 'offline' | 'provisioning';
  lastSyncAt: number | null;
  createdAt: number;
}

export interface User {
  id: string;
  badgeNumber: string;
  name: string;
  role: UserRole;
  status: OfficerStatus;
  battery: number;
  teamId: string | null;
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  lastHeartbeat: number;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  color: string;
  districtId: string;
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
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  timestamp: number;
  updatedAt?: number | null;
  resolvedAt?: number | null;
  closedAt?: number | null;
  mergedIntoIncidentId?: string | null;
  timeline: string; // JSON string of transitions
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
  recipientId: string | null;
  teamId: string | null;
  districtId: string;
  cityId?: string | null;
  cityName?: string | null;
  policeStationId?: string | null;
  policeStationName?: string | null;
  senderName?: string | null;
  body: string;
  priority: number;
  timestamp: number;
  isBroadcast: boolean;
  deliveryStatus?: 'queued' | 'delivered' | 'read';
  deliveredAt?: number | null;
  readAt?: number | null;
  readBy?: string | null;
}

export interface Evidence {
  id: string;
  officerId: string;
  incidentId: string | null;
  assignmentId?: string | null;
  idempotencyKey?: string | null;
  districtId: string;
  description: string;
  filePath: string;
  hash: string; // SHA-256 integrity checksum
  hashVerified?: boolean;
  locationLat: number | null;
  locationLng: number | null;
  timestamp: number;
}

export interface GPSLog {
  id: string;
  officerId: string;
  latitude: number;
  longitude: number;
  heading: number | null;
  speed: number | null;
  battery: number;
  accuracy: number | null;
  networkQuality: string | null;
  timestamp: number;
}

export interface Device {
  deviceId: string;
  officerId: string | null;
  districtId: string;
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
  districtId: string | null;
  action: string;
  ipAddress: string | null;
  timestamp: number;
}

export type UnifiedSyncStatus =
  | 'locally_saved'
  | 'pending_sync'
  | 'sync_in_progress'
  | 'forwarding_attempted'
  | 'backend_received'
  | 'backend_acknowledged'
  | 'cloud_sync_pending'
  | 'cloud_synced'
  | 'failed'
  | 'conflict_detected'
  | 'outcome_unknown';

export interface SyncOperationEnvelope {
  operationId: string;
  entityId: string;
  entityType:
    | 'incident'
    | 'event'
    | 'assignment'
    | 'assignment_status'
    | 'assignment_note'
    | 'station_note'
    | 'verification'
    | 'escalation'
    | 'city_settings'
    | 'evidence'
    | 'message'
    | 'audit'
    | 'telemetry';
  operationType: 'create' | 'update' | 'status_transition' | 'note' | 'upload' | 'upsert';
  sourceApp: 'safewalk' | 'receiver_android' | 'hero_police' | 'city_portal' | 'district_portal' | 'station_portal' | 'state_portal' | 'backend';
  deviceId?: string | null;
  actorId?: string | null;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  createdAt: number;
  updatedAt: number;
  serverAckAt?: number | null;
  baseVersion?: number | null;
  currentVersion?: number | null;
  syncStatus: UnifiedSyncStatus;
  retryCount: number;
  idempotencyKey: string;
  errorMessage?: string | null;
  conflictId?: string | null;
  payload: Record<string, unknown>;
}

export interface SyncConflictRecord {
  id: string;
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
  payloadJson: string;
  serverStateJson?: string | null;
  resolutionStatus: 'pending' | 'resolved' | 'dismissed';
  resolvedBy?: string | null;
  resolvedAt?: number | null;
  createdAt: number;
}

export interface SyncCheckpointRecord {
  id: string;
  scopeKey: string;
  districtId: string;
  entityScope: string;
  lastSyncedAt: number;
  cursorVersion: number;
  updatedAt: number;
}

export interface CloudSyncQueueItem {
  id: string;
  operationId?: string | null;
  operationType?: string | null;
  sourceApp?: string | null;
  actorId?: string | null;
  entityType:
    | 'incident'
    | 'event'
    | 'assignment'
    | 'verification'
    | 'escalation'
    | 'message'
    | 'evidence'
    | 'audit'
    | 'officer_telemetry'
    | 'team'
    | 'police_station'
    | 'facility'
    | 'city_settings';
  entityId: string;
  districtId: string;
  payload: string;
  status: 'pending' | 'synced' | 'failed';
  syncStatus?: UnifiedSyncStatus;
  idempotencyKey?: string | null;
  baseVersion?: number | null;
  currentVersion?: number | null;
  retryCount: number;
  lastError?: string | null;
  nextRetryAt?: number | null;
  createdAt: number;
  updatedAt?: number | null;
  syncedAt: number | null;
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
