export type StationSectionTab =
  | 'dashboard'
  | 'incidents'
  | 'assignments'
  | 'personnel'
  | 'comms'
  | 'evidence'
  | 'history'
  | 'admin';

export interface StationProfile {
  id: string;
  code: string | null;
  name: string;
  districtId: string;
  districtName: string | null;
  districtCode: string | null;
  cityId: string | null;
  cityName: string | null;
  cityCode: string | null;
  jurisdictionType: string | null;
  divisionName: string | null;
  subdivisionName: string | null;
  circleName: string | null;
  mandalName: string | null;
  villageName: string | null;
  phoneNo: string | null;
  lat: number | null;
  lng: number | null;
  status: string;
  isCampusHackathonWorkspace: boolean;
}

export interface StationSettings {
  stationId: string;
  districtId: string;
  cityId: string | null;
  controlRoomLabel: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  notifyNewAssignments: boolean;
  notifyUrgentIncidents: boolean;
  notifyEscalationUpdates: boolean;
  assignmentAckThresholdMin: number | null;
  defaultHistoryWindowDays: number;
  shiftGuidance: string | null;
  updatedBy: string | null;
  updatedByName: string | null;
  updatedAt: number | null;
}

export interface StationIncidentRow {
  id: string;
  referenceNumber: string | null;
  districtId: string;
  cityId: string | null;
  cityName: string | null;
  policeStationId: string | null;
  policeStationName: string | null;
  title: string;
  description: string | null;
  priority: string;
  urgency: string | null;
  category: string | null;
  status: string;
  lifecycleState: string | null;
  verificationStatus: string | null;
  confidence: string | null;
  escalationStatus: string | null;
  lat: number | null;
  lng: number | null;
  mergedIntoIncidentId: string | null;
  timestamp: number;
  updatedAt: number | null;
  stationAssignmentCount: number;
  latestStationAssignmentStatus: string | null;
  latestStationAssignmentId: string | null;
  evidenceCount: number;
}

export interface StationAssignmentRow {
  id: string;
  incidentId: string;
  incidentReferenceNumber: string | null;
  incidentTitle: string | null;
  incidentUrgency: string | null;
  incidentLifecycleState: string | null;
  incidentVerificationConfidence: string | null;
  districtId: string;
  cityId: string | null;
  cityName: string | null;
  policeStationId: string | null;
  policeStationName: string | null;
  assigneeType: 'officer' | 'team' | 'station' | 'unit';
  assigneeId: string;
  assigneeName: string | null;
  assignedBy: string;
  assignedByName: string | null;
  assignedByRole: string | null;
  status: string;
  priority: string;
  notes: string | null;
  assignedAt: number;
  acknowledgedAt: number | null;
  enRouteAt: number | null;
  onSceneAt: number | null;
  completedAt: number | null;
  updatedAt: number;
  lat: number | null;
  lng: number | null;
  mergedIntoIncidentId: string | null;
}

export interface StationOfficerRow {
  id: string;
  badgeNumber: string;
  name: string;
  role: string;
  status: string;
  battery: number | null;
  teamId: string | null;
  teamName: string | null;
  districtId: string;
  cityId: string | null;
  policeStationId: string | null;
  policeStationName: string | null;
  lastLat: number | null;
  lastLng: number | null;
  lastHeartbeat: number | null;
  accountActive: boolean;
  activeAssignmentCount: number;
  currentIncidentId: string | null;
  currentAssignmentStatus: string | null;
  availability: 'available' | 'busy' | 'unavailable' | 'unknown';
}

export interface StationTeamRow {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  districtId: string;
  cityId: string | null;
  memberCount: number;
  availableCount: number;
  busyCount: number;
  activeAssignmentCount: number;
  availability: 'available' | 'busy' | 'unavailable' | 'unknown';
}

export interface StationFacilityRow {
  id: string;
  category: string;
  subType: string | null;
  name: string;
  status: string;
  totalCapacity: number | null;
  availableCount: number | null;
  personnelCount: number | null;
  contactNo: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
}

export interface StationOverviewData {
  station: StationProfile;
  settings: StationSettings;
  summary: {
    activeIncidents: number;
    criticalIncidents: number;
    totalActiveAssignments: number;
    pendingAcknowledgement: number;
    delayedAttentionCount: number;
    enRouteAssignments: number;
    onSceneAssignments: number;
    completedAssignments: number;
    unableToLocateAssignments: number;
    totalOfficers: number;
    availableOfficers: number;
    busyOfficers: number;
    unavailableOfficers: number;
    unknownOfficers: number;
    teamsCount: number;
    facilitiesCount: number;
  };
  assignmentsByStatus: Record<string, number>;
  recentIncidents: StationIncidentRow[];
  pendingAssignments: StationAssignmentRow[];
  recentActivity: Array<{
    id: string;
    incidentId: string;
    assignmentId: string | null;
    eventType: string;
    summary: string;
    actorName: string | null;
    actorRole: string | null;
    createdAt: number;
    incidentReferenceNumber: string | null;
    incidentTitle: string | null;
  }>;
}

export interface StationEvidenceRow {
  id: string;
  incidentId: string;
  incidentReferenceNumber: string;
  incidentTitle: string;
  incidentLifecycleState: string | null;
  uploaderId: string;
  uploaderName: string;
  fileType: string;
  fileName: string;
  mimeType: string;
  fileSize: number | null;
  sha256: string | null;
  verified: boolean;
  verifiedBy: string | null;
  verifiedAt: number | null;
  verificationNotes: string | null;
  createdAt: number;
  retrievalAvailable: boolean;
  previewDataUri: string | null;
}

export interface StationUserRow {
  id: string;
  badgeNumber: string;
  name: string;
  role: string;
  status: string;
  teamId: string | null;
  teamName: string | null;
  accountActive: boolean;
  lastHeartbeat: number | null;
}

export interface StationAuditLogRow {
  id: number | string;
  actorId: string | null;
  actorName: string | null;
  actorBadge: string | null;
  actorRole: string | null;
  category: string | null;
  targetId: string | null;
  action: string;
  ipAddress: string | null;
  timestamp: number;
}

export function availabilityBadgeClass(status: 'available' | 'busy' | 'unavailable' | 'unknown'): string {
  switch (status) {
    case 'available':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
    case 'busy':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    case 'unavailable':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    default:
      return 'bg-slate-700/40 text-slate-300 border-slate-600/50';
  }
}

export function assignmentBadgeClass(status: string): string {
  switch (status) {
    case 'pending':
    case 'assigned':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    case 'acknowledged':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
    case 'en_route':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40';
    case 'on_scene':
    case 'assistance_provided':
      return 'bg-teal-500/15 text-teal-300 border-teal-500/40';
    case 'completed':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
    case 'unable_to_locate':
    case 'unavailable':
    case 'cancelled':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    default:
      return 'bg-slate-700/40 text-slate-300 border-slate-600/50';
  }
}

export function formatTimeAgo(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}
