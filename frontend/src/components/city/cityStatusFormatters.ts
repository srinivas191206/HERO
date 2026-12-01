import type { AssignmentStatus } from '../../types';

export function formatTimestamp(ts?: number | null): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return 'Timestamp unavailable';
  try {
    return new Date(ts).toLocaleString('en-IN', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
  } catch {
    return 'Timestamp unavailable';
  }
}

export function formatRelativeAge(ts?: number | null): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ${diffMin % 60}m ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatSourceLabel(sourceType?: string | null): string {
  switch (sourceType) {
    case 'safewalk_app':
      return 'SafeWalk App';
    case 'sms_gateway':
      return 'Receiver SMS';
    case 'hero_receiver':
      return 'Receiver Relay';
    case 'lora_mesh':
      return 'LoRa Mesh';
    case 'operator_manual':
      return 'Operator Entry';
    case 'officer_field':
      return 'Field Officer';
    case 'voice_call':
      return 'Voice Call';
    case 'system':
      return 'System';
    default:
      return sourceType ? sourceType.replace(/_/g, ' ') : 'Unknown Source';
  }
}

export function formatLifecycleLabel(state?: string | null): string {
  switch (state) {
    case 'received':
      return 'Received';
    case 'unverified':
      return 'Unverified';
    case 'pending_verification':
      return 'Awaiting Verification';
    case 'confirmed':
      return 'Confirmed';
    case 'triaged':
      return 'Triaged';
    case 'assigned_to_city':
      return 'Assigned (City)';
    case 'assigned_to_station':
      return 'Assigned (Station)';
    case 'dispatched':
      return 'Dispatched';
    case 'on_scene':
      return 'On Scene';
    case 'resolved':
      return 'Resolved';
    case 'closed':
      return 'Closed';
    case 'unable_to_verify':
      return 'Unable to Verify';
    case 'accidental_cancelled':
      return 'Accidental / Cancelled';
    default:
      return state ? state.replace(/_/g, ' ') : 'Unknown';
  }
}

export function formatDeliveryLabel(status?: string | null): string {
  switch (status) {
    case 'captured':
      return 'Captured';
    case 'queued':
      return 'Queued';
    case 'forwarding_attempted':
      return 'Forwarding Attempted';
    case 'backend_received':
      return 'Backend Received';
    case 'acknowledged':
      return 'Delivery Ack';
    case 'failed':
      return 'Failed';
    default:
      return 'Unknown';
  }
}

export function formatConfidenceLabel(confidence?: string | null): string {
  switch (confidence) {
    case 'verified':
      return 'Verified';
    case 'high':
      return 'High (Unverified)';
    case 'medium':
      return 'Medium (Unverified)';
    case 'low':
      return 'Low (Unverified)';
    default:
      return 'Unverified';
  }
}

export function urgencyBadgeClass(urgency?: string | null): string {
  switch (urgency) {
    case 'critical':
      return 'bg-red-50 border-red-300 text-red-800 font-semibold';
    case 'high':
      return 'bg-amber-50 border-amber-300 text-amber-800 font-semibold';
    case 'medium':
      return 'bg-sky-50 border-sky-200 text-sky-800';
    case 'low':
      return 'bg-slate-100 border-slate-200 text-slate-700';
    default:
      return 'bg-slate-100 border-slate-200 text-slate-600';
  }
}

export function confidenceBadgeClass(confidence?: string | null, lifecycleState?: string | null): string {
  if (lifecycleState === 'accidental_cancelled') {
    return 'bg-slate-100 border-slate-300 text-slate-700';
  }
  if (lifecycleState === 'unable_to_verify') {
    return 'bg-amber-50 border-amber-300 text-amber-800';
  }
  if (confidence === 'verified' || lifecycleState === 'confirmed') {
    return 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold';
  }
  return 'bg-slate-100 border-slate-300 text-slate-700';
}

export function deliveryBadgeClass(status?: string | null): string {
  switch (status) {
    case 'acknowledged':
      return 'bg-sky-50 border-sky-200 text-sky-800';
    case 'backend_received':
      return 'bg-slate-100 border-slate-200 text-slate-700';
    case 'failed':
      return 'bg-red-50 border-red-200 text-red-700';
    default:
      return 'bg-slate-50 border-slate-200 text-slate-600';
  }
}

export function formatCoordsOrUnavailable(lat?: number | null, lng?: number | null): string {
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  ) {
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
  return 'Location unavailable';
}

export const ASSIGNMENT_TRANSITIONS: Record<AssignmentStatus, AssignmentStatus[]> = {
  pending: ['assigned', 'acknowledged', 'unavailable', 'cancelled'],
  assigned: [
    'acknowledged',
    'en_route',
    'on_scene',
    'assistance_provided',
    'unable_to_locate',
    'completed',
    'unavailable',
    'cancelled'
  ],
  acknowledged: [
    'en_route',
    'on_scene',
    'assistance_provided',
    'unable_to_locate',
    'completed',
    'unavailable',
    'cancelled'
  ],
  en_route: ['on_scene', 'assistance_provided', 'unable_to_locate', 'completed', 'unavailable', 'cancelled'],
  on_scene: ['assistance_provided', 'unable_to_locate', 'completed', 'cancelled'],
  assistance_provided: ['on_scene', 'completed', 'cancelled'],
  unable_to_locate: ['en_route', 'on_scene', 'completed', 'cancelled'],
  completed: [],
  unavailable: ['assigned', 'cancelled'],
  cancelled: []
};

export const ACTIVE_ASSIGNMENT_STATUSES: AssignmentStatus[] = [
  'pending',
  'assigned',
  'acknowledged',
  'en_route',
  'on_scene',
  'assistance_provided'
];

export function formatAssignmentStatusLabel(status?: string | null): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'assigned':
      return 'Assigned';
    case 'acknowledged':
      return 'Acknowledged';
    case 'en_route':
      return 'En Route';
    case 'on_scene':
      return 'On Scene';
    case 'assistance_provided':
      return 'Assistance Provided';
    case 'unable_to_locate':
      return 'Unable to Locate';
    case 'completed':
      return 'Completed';
    case 'unavailable':
      return 'Unavailable';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status ? status.replace(/_/g, ' ') : 'Unknown';
  }
}

export function assignmentBadgeClass(status?: string | null): string {
  switch (status) {
    case 'pending':
      return 'bg-slate-100 border-slate-300 text-slate-700';
    case 'assigned':
      return 'bg-sky-50 border-sky-300 text-sky-800';
    case 'acknowledged':
      return 'bg-indigo-50 border-indigo-300 text-indigo-800';
    case 'en_route':
      return 'bg-blue-50 border-blue-300 text-blue-900 font-semibold';
    case 'on_scene':
      return 'bg-teal-50 border-teal-300 text-teal-900 font-semibold';
    case 'assistance_provided':
      return 'bg-emerald-50 border-emerald-300 text-emerald-800';
    case 'unable_to_locate':
      return 'bg-amber-50 border-amber-300 text-amber-800 font-semibold';
    case 'completed':
      return 'bg-emerald-50 border-emerald-200 text-emerald-800';
    case 'unavailable':
      return 'bg-red-50 border-red-300 text-red-800';
    case 'cancelled':
      return 'bg-slate-100 border-slate-300 text-slate-600';
    default:
      return 'bg-slate-100 border-slate-200 text-slate-700';
  }
}

export function formatAssigneeTypeLabel(assigneeType?: string | null): string {
  switch (assigneeType) {
    case 'officer':
      return 'Field Officer';
    case 'team':
      return 'Response Team';
    case 'station':
      return 'Police Station';
    case 'unit':
      return 'Response Unit';
    default:
      return assigneeType || 'Resource';
  }
}

export function formatResourceAvailabilityLabel(availability?: string | null): string {
  switch (availability) {
    case 'available':
      return 'Available';
    case 'busy':
      return 'Busy / Assigned';
    case 'unavailable':
      return 'Unavailable';
    case 'unknown':
    default:
      return 'Availability Unknown';
  }
}

export function availabilityBadgeClass(availability?: string | null): string {
  switch (availability) {
    case 'available':
      return 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold';
    case 'busy':
      return 'bg-amber-50 border-amber-300 text-amber-800';
    case 'unavailable':
      return 'bg-red-50 border-red-300 text-red-800';
    default:
      return 'bg-slate-100 border-slate-300 text-slate-600';
  }
}

export function formatEscalationCategoryLabel(category?: string | null): string {
  switch (category) {
    case 'capacity_exceeded':
      return 'City Capacity Exceeded';
    case 'unresponsive_resources':
      return 'Resources Unresponsive / Unavailable';
    case 'critical_oversight':
      return 'Critical Incident Oversight';
    case 'multi_location':
      return 'Multi-Location Emergency';
    case 'major_disaster':
      return 'Major Disaster / Mass Relief';
    case 'cross_jurisdiction':
      return 'Cross-Jurisdiction Coordination';
    case 'acknowledgement_delay':
      return 'Prolonged Acknowledgement Delay';
    case 'other':
      return 'Other Operational Reason';
    default:
      return category ? category.replace(/_/g, ' ') : 'General Escalation';
  }
}

export function formatEscalationStatusLabel(status?: string | null): string {
  switch (status) {
    case 'created':
      return 'Created';
    case 'submitted':
      return 'Submitted (Awaiting District Ack)';
    case 'received':
      return 'Received by District';
    case 'acknowledged':
      return 'Acknowledged by District';
    case 'under_review':
      return 'Under District Review';
    case 'additional_info_requested':
      return 'Additional Info Requested';
    case 'assistance_approved':
      return 'Assistance Approved';
    case 'assistance_declined':
      return 'Assistance Declined';
    case 'assistance_provided':
      return 'Assistance Provided';
    case 'resolved':
      return 'Escalation Resolved';
    case 'closed':
      return 'Escalation Closed';
    case 'dismissed':
      return 'Dismissed';
    default:
      return status ? status.replace(/_/g, ' ') : 'Not Escalated';
  }
}

export function escalationBadgeClass(status?: string | null): string {
  switch (status) {
    case 'submitted':
    case 'received':
      return 'bg-amber-50 border-amber-300 text-amber-900 font-semibold';
    case 'additional_info_requested':
    case 'assistance_declined':
      return 'bg-red-50 border-red-300 text-red-800 font-semibold';
    case 'acknowledged':
    case 'under_review':
      return 'bg-sky-50 border-sky-300 text-sky-900 font-semibold';
    case 'assistance_approved':
    case 'assistance_provided':
    case 'resolved':
    case 'closed':
      return 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold';
    default:
      return 'bg-slate-100 border-slate-300 text-slate-600';
  }
}

export function formatDurationMs(ms?: number | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return 'Unavailable';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (totalMin < 60) return `${totalMin}m ${remSec}s`;
  const hrs = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  return `${hrs}h ${remMin}m`;
}

export const CAMPUS_TEST_WORKSPACE_ID = 'ps_kkd_aditya_hackathon';
export const CAMPUS_TEST_WORKSPACE_LABEL = 'Campus Test / Hackathon Workspace';

export function isCampusTestWorkspace(stationId?: string | null): boolean {
  return stationId === CAMPUS_TEST_WORKSPACE_ID;
}

export function formatJurisdictionTypeLabel(type?: string | null): string {
  switch (type) {
    case 'city':
      return 'City / Municipal';
    case 'campus':
      return 'Campus Jurisdiction';
    case 'unmapped':
      return 'Unmapped / Rural';
    default:
      return type || 'Unknown';
  }
}
