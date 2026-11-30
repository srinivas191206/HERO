export type OfficerStatus = 
  | 'Available' 
  | 'Patrolling' 
  | 'Assigned' 
  | 'Busy' 
  | 'Emergency' 
  | 'Lost Connection' 
  | 'Offline';

export type UserRole = 'officer' | 'dispatcher' | 'station_commander' | 'state_admin';

export interface PoliceStation {
  id: string;
  code: string;
  name: string;
  districtId: string;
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
  source: 'apsac' | 'district_created';
  status: 'active' | 'offline' | 'standby';
  createdBy?: string | null;
  createdAt: number;
}

export type FacilityCategory = 'police' | 'crpf' | 'rescue' | 'medical';

export interface Facility {
  id: string;
  districtId: string;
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
  policeStationId?: string | null;
  lastHeartbeat: number;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  color: string;
  districtId: string;
}

export type SosVerificationStatus =
  | 'pending_call'
  | 'calling'
  | 'safe'
  | 'escalated_state'
  | 'assigned_district'
  | 'dispatched_rescue'
  | 'resolved';

export interface Incident {
  id: string;
  title: string;
  description: string;
  priority: 'P1' | 'P2' | 'P3' | 'P4';
  status: 'Open' | 'Dispatched' | 'Resolved' | 'Closed';
  locationLat: number | null;
  locationLng: number | null;
  reporterId: string;
  assigneeId: string | null;
  districtId: string;
  policeStationId?: string | null;
  policeStationName?: string | null;
  timestamp: number;
  timeline: string; // JSON string of transitions
  pingCount?: number;
  callAttempts?: number;
  verificationStatus?: SosVerificationStatus;
  escalatedAt?: number | null;
  assignedTeamId?: string | null;
}

export interface Message {
  id: string;
  senderId: string;
  recipientId: string | null;
  teamId: string | null;
  districtId: string;
  policeStationId?: string | null;
  policeStationName?: string | null;
  senderName?: string | null;
  body: string;
  priority: number;
  timestamp: number;
  isBroadcast: boolean;
}

export interface Evidence {
  id: string;
  officerId: string;
  incidentId: string | null;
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

export interface CloudSyncQueueItem {
  id: string;
  entityType: 'incident' | 'message' | 'evidence' | 'audit' | 'officer_telemetry' | 'team' | 'police_station' | 'facility';
  entityId: string;
  districtId: string;
  payload: string;
  status: 'pending' | 'synced' | 'failed';
  retryCount: number;
  createdAt: number;
  syncedAt: number | null;
}
