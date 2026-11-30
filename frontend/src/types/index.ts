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
  districtName?: string | null;
  districtCode?: string | null;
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
}

export type SosVerificationStatus =
  | 'pending_call'
  | 'calling'
  | 'safe'
  | 'escalated_state'
  | 'assigned_district'
  | 'dispatched_rescue'
  | 'resolved';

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
  title: string;
  description: string;
  priority: 'P1' | 'P2' | 'P3' | 'P4';
  status: 'Open' | 'Dispatched' | 'Resolved' | 'Closed';
  locationLat: number | null;
  locationLng: number | null;
  reporterId: string;
  assigneeId: string | null;
  districtId?: string;
  policeStationId?: string | null;
  policeStationName?: string | null;
  timestamp: number;
  timeline: string | IncidentTimelineEntry[]; // Can be parsed
  pingCount?: number;
  callAttempts?: number;
  verificationStatus?: SosVerificationStatus;
  escalatedAt?: number | null;
  assignedTeamId?: string | null;
}

export interface Message {
  id: string;
  senderId: string;
  senderName?: string | null;
  recipientId: string | null;
  teamId: string | null;
  districtId?: string;
  policeStationId?: string | null;
  policeStationName?: string | null;
  body: string;
  priority: number;
  timestamp: number;
  isBroadcast: boolean;
  syncStatus?: 'queued' | 'delivered' | 'failed';
}

export interface Evidence {
  id: string;
  officerId: string;
  incidentId: string | null;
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
