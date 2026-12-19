'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Camera,
  Clock,
  Compass,
  MapPin,
  MessageSquare,
  Navigation,
  PhoneCall,
  RefreshCw,
  Send,
  ShieldAlert,
  Siren,
  Users
} from 'lucide-react';
import {
  AssignmentStatus,
  EnrichedAssignment,
  Evidence,
  IncidentTimelineRecord,
  PoliceStation,
  User
} from '../../types';
import { useApp } from '../../context/AppContext';
import { useI18n } from '../../context/I18nContext';
import { PendingMissionAction } from '../../services/mission/MissionOfflineQueue';
import { computeNavigationVector } from '../../utils/offlineMapUtils';

const MISSION_NEXT_TRANSITIONS: Record<
  AssignmentStatus,
  Array<{ status: AssignmentStatus; label: string; style: string; requiresReason?: boolean }>
> = {
  pending: [
    { status: 'acknowledged', label: 'Acknowledge Mission', style: 'bg-sky-600 hover:bg-sky-700 text-white' },
    {
      status: 'unavailable',
      label: 'Mark Unavailable',
      style: 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300',
      requiresReason: true
    }
  ],
  assigned: [
    { status: 'acknowledged', label: 'Acknowledge Mission', style: 'bg-sky-600 hover:bg-sky-700 text-white' },
    { status: 'en_route', label: 'Mark En Route', style: 'bg-indigo-600 hover:bg-indigo-700 text-white' },
    {
      status: 'unavailable',
      label: 'Mark Unavailable',
      style: 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300',
      requiresReason: true
    }
  ],
  acknowledged: [
    { status: 'en_route', label: 'Mark En Route', style: 'bg-indigo-600 hover:bg-indigo-700 text-white' },
    { status: 'on_scene', label: 'Arrived On Scene', style: 'bg-amber-600 hover:bg-amber-700 text-white' },
    {
      status: 'unavailable',
      label: 'Mark Unavailable',
      style: 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300',
      requiresReason: true
    }
  ],
  en_route: [
    { status: 'on_scene', label: 'Arrived On Scene', style: 'bg-amber-600 hover:bg-amber-700 text-white' },
    { status: 'assistance_provided', label: 'Assistance Provided', style: 'bg-teal-600 hover:bg-teal-700 text-white' },
    {
      status: 'unable_to_locate',
      label: 'Unable to Locate',
      style: 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300',
      requiresReason: true
    },
    { status: 'completed', label: 'Complete Assignment', style: 'bg-emerald-600 hover:bg-emerald-700 text-white' }
  ],
  on_scene: [
    { status: 'assistance_provided', label: 'Assistance Provided', style: 'bg-teal-600 hover:bg-teal-700 text-white' },
    {
      status: 'unable_to_locate',
      label: 'Unable to Locate',
      style: 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300',
      requiresReason: true
    },
    { status: 'completed', label: 'Complete Assignment', style: 'bg-emerald-600 hover:bg-emerald-700 text-white' }
  ],
  assistance_provided: [
    { status: 'completed', label: 'Complete Assignment', style: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
    { status: 'on_scene', label: 'Remain On Scene', style: 'bg-slate-100 hover:bg-slate-200 text-slate-800' }
  ],
  unable_to_locate: [
    { status: 'en_route', label: 'Resume Search (En Route)', style: 'bg-indigo-600 hover:bg-indigo-700 text-white' },
    { status: 'on_scene', label: 'Re-check Scene', style: 'bg-amber-600 hover:bg-amber-700 text-white' },
    { status: 'completed', label: 'Complete Field Report', style: 'bg-emerald-600 hover:bg-emerald-700 text-white' }
  ],
  completed: [],
  unavailable: [],
  cancelled: []
};

const ACTIVE_STATUSES = new Set<AssignmentStatus>([
  'pending',
  'assigned',
  'acknowledged',
  'en_route',
  'on_scene',
  'assistance_provided',
  'unable_to_locate'
]);

function statusBadgeClasses(status: AssignmentStatus): string {
  switch (status) {
    case 'pending':
    case 'assigned':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'acknowledged':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    case 'en_route':
      return 'bg-indigo-100 text-indigo-800 border-indigo-200';
    case 'on_scene':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'assistance_provided':
      return 'bg-teal-100 text-teal-800 border-teal-200';
    case 'completed':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'unable_to_locate':
    case 'unavailable':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'cancelled':
      return 'bg-slate-200 text-slate-700 border-slate-300';
  }
}

function extractPhoneFromTimeline(timeline?: string | null | unknown[]): string | null {
  if (!timeline) return null;
  try {
    const parsed = typeof timeline === 'string' ? JSON.parse(timeline) : timeline;
    if (!Array.isArray(parsed)) return null;
    for (let i = parsed.length - 1; i >= 0; i -= 1) {
      const entry = parsed[i] as any;
      if (typeof entry?.userPhone === 'string' && entry.userPhone.trim() && entry.userPhone !== 'anonymous') {
        return entry.userPhone.trim();
      }
    }
  } catch {
    return null;
  }
  return null;
}

interface MissionWorkspacePanelProps {
  user: User;
  assignments: EnrichedAssignment[];
  selectedAssignmentId: string | null;
  onSelectAssignment: (assignmentId: string) => void;
  missionDetail?: {
    timeline: IncidentTimelineRecord[];
    evidence: Evidence[];
  } | null;
  pendingActions: PendingMissionAction[];
  busyAssignmentId: string | null;
  missionNotice: { type: 'info' | 'warning' | 'error'; message: string } | null;
  onDismissNotice: () => void;
  policeStations: PoliceStation[];
  onTransitionStatus: (assignment: EnrichedAssignment, nextStatus: AssignmentStatus, notes?: string) => Promise<void>;
  onAddNote: (assignment: EnrichedAssignment, note: string) => Promise<void>;
  onSyncOfflineQueue: () => Promise<void>;
  onDismissConflict: (actionId: string) => void;
  onNavigateIncident: (assignment: EnrichedAssignment) => void;
  onOpenEvidenceCapture: (assignment: EnrichedAssignment) => void;
  onOpenStationComms: (assignment: EnrichedAssignment) => void;
}

export const MissionWorkspacePanel: React.FC<MissionWorkspacePanelProps> = ({
  user,
  assignments,
  selectedAssignmentId,
  onSelectAssignment,
  missionDetail,
  pendingActions,
  busyAssignmentId,
  missionNotice,
  onDismissNotice,
  policeStations,
  onTransitionStatus,
  onAddNote,
  onSyncOfflineQueue,
  onDismissConflict,
  onNavigateIncident,
  onOpenEvidenceCapture,
  onOpenStationComms
}) => {
  const {
    isOnline,
    currentLocation,
    locationStatus,
    locationAccuracy,
    locationTimestamp,
    locationError
  } = useApp();
  const { t } = useI18n();
  const [filterView, setFilterView] = useState<'active' | 'history'>('active');
  const [noteInput, setNoteInput] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const activeMissions = useMemo(
    () => assignments.filter(a => ACTIVE_STATUSES.has(a.status)),
    [assignments]
  );
  const historyMissions = useMemo(
    () => assignments.filter(a => !ACTIVE_STATUSES.has(a.status)),
    [assignments]
  );

  const displayedMissions = filterView === 'active' ? activeMissions : historyMissions;
  const unackCount = activeMissions.filter(a => a.status === 'pending' || a.status === 'assigned').length;

  const selectedMission = useMemo(() => {
    if (selectedAssignmentId) {
      const exact = assignments.find(a => a.id === selectedAssignmentId);
      if (exact) return exact;
    }
    return activeMissions[0] || assignments[0] || null;
  }, [assignments, activeMissions, selectedAssignmentId]);

  const conflictActions = pendingActions.filter(p => p.status === 'conflict');
  const queuedCount = pendingActions.filter(p => p.status !== 'conflict').length;

  const handleActionClick = async (
    assignment: EnrichedAssignment,
    targetStatus: AssignmentStatus,
    requiresReason?: boolean
  ) => {
    setActionError(null);
    const trimmed = noteInput.trim();
    if (requiresReason && !trimmed) {
      setActionError(`Please enter a brief operational reason above before marking "${targetStatus.replace('_', ' ')}".`);
      return;
    }
    await onTransitionStatus(assignment, targetStatus, trimmed || undefined);
    if (trimmed) setNoteInput('');
  };

  const handleSubmitNote = async () => {
    if (!selectedMission || !noteInput.trim()) return;
    setActionError(null);
    await onAddNote(selectedMission, noteInput.trim());
    setNoteInput('');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
            <Siren className="w-4 h-4 text-red-600" />
            {t.officer.missionInboxTitle} ({activeMissions.length} {t.officer.activeLabel})
          </h2>
          <p className="text-[11px] text-slate-500 font-medium">
            {t.officer.missionInboxSubtitle} {user.name} ({user.badgeNumber})
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {unackCount > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-red-600 text-white text-[10px] font-black uppercase animate-pulse">
              {unackCount} NEW
            </span>
          )}
          <button
            type="button"
            onClick={() => setFilterView('active')}
            className={`px-3 py-1 rounded-xl text-[10px] font-black uppercase cursor-pointer ${
              filterView === 'active'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t.officer.activeLabel} ({activeMissions.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterView('history')}
            className={`px-3 py-1 rounded-xl text-[10px] font-black uppercase cursor-pointer ${
              filterView === 'history'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t.officer.closedCancelledLabel} ({historyMissions.length})
          </button>
        </div>
      </div>

      {missionNotice && (
        <div
          className={`rounded-2xl p-3 text-xs flex items-start justify-between gap-2 border ${
            missionNotice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : missionNotice.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <span className="font-bold">{missionNotice.message}</span>
          <button
            type="button"
            onClick={onDismissNotice}
            className="text-[10px] font-black uppercase underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {(queuedCount > 0 || conflictActions.length > 0) && (
        <div className="space-y-2">
          {queuedCount > 0 && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-bold">
                <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{queuedCount} offline mission update(s) pending server confirmation</span>
              </div>
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => void onSyncOfflineQueue()}
                className="px-3 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Sync Now
              </button>
            </div>
          )}

          {conflictActions.map(conflict => (
            <div
              key={conflict.id}
              className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-3 text-xs text-rose-950 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 font-black uppercase text-[10px] text-rose-700">
                <span className="flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" />
                  Sync Conflict Detected — Server Authority Preserved
                </span>
                <button
                  type="button"
                  onClick={() => onDismissConflict(conflict.id)}
                  className="underline cursor-pointer"
                >
                  Acknowledge &amp; Clear
                </button>
              </div>
              <p className="font-semibold">
                Queued action ({conflict.kind === 'status' ? conflict.targetStatus : 'field note'}) for{' '}
                <span className="font-mono">{conflict.assignmentId}</span> could not overwrite newer command state:{' '}
                {conflict.errorMessage}
              </p>
              {conflict.conflictAssignment && (
                <p className="text-[11px] font-mono text-rose-800">
                  Authoritative status: <strong>{conflict.conflictAssignment.status.toUpperCase()}</strong>
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* GPS Status Bar — Never Fabricates Position */}
      <div className="rounded-2xl bg-slate-50 border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 font-bold text-slate-700">
          <Compass className="w-3.5 h-3.5 text-sky-600 shrink-0" />
          <span>
            GPS:{' '}
            {currentLocation
              ? `${currentLocation.lat.toFixed(5)}, ${currentLocation.lng.toFixed(5)}`
              : locationStatus === 'denied'
                ? 'Permission Denied'
                : locationStatus === 'acquiring'
                  ? 'Acquiring GPS Signal...'
                  : 'Location Unavailable'}
          </span>
          {locationAccuracy != null && (
            <span className="text-[10px] font-mono text-slate-500">±{Math.round(locationAccuracy)}m</span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono">
          {locationTimestamp && (
            <span className="text-slate-500">Fix: {new Date(locationTimestamp).toLocaleTimeString()}</span>
          )}
          <span
            className={`px-2 py-0.5 rounded-full font-black uppercase ${
              locationStatus === 'live'
                ? 'bg-emerald-100 text-emerald-700'
                : locationStatus === 'stale'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-rose-100 text-rose-700'
            }`}
          >
            {locationStatus}
          </span>
        </div>
      </div>
      {locationError && (locationStatus === 'denied' || locationStatus === 'unavailable') && (
        <p className="text-[11px] text-rose-700 font-semibold px-1">
          Location telemetry notice: {locationError} (Command will see unavailable/stale status until device GPS is enabled.)
        </p>
      )}

      {/* Mission Selector List */}
      {displayedMissions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center text-xs text-slate-500 font-semibold">
          {filterView === 'active'
            ? t.officer.noActiveMissions
            : t.officer.noHistoryMissions}
        </div>
      ) : (
        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
          {displayedMissions.map(asn => {
            const isSelected = selectedMission?.id === asn.id;
            const pendingForAsn = pendingActions.filter(p => p.assignmentId === asn.id);
            const hasConflict = pendingForAsn.some(p => p.status === 'conflict');
            const hasPending = pendingForAsn.some(p => p.status !== 'conflict');

            return (
              <button
                key={asn.id}
                type="button"
                onClick={() => onSelectAssignment(asn.id)}
                className={`w-full text-left rounded-2xl border p-3 transition cursor-pointer ${
                  isSelected
                    ? 'border-sky-500 bg-sky-50/70 shadow-xs'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[9px] font-black">
                      {asn.priority}
                    </span>
                    <span className="text-xs font-black text-slate-900 truncate">
                      {asn.incidentTitle || `Incident ${asn.incidentId}`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {hasConflict && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[9px] font-black uppercase">
                        CONFLICT
                      </span>
                    )}
                    {hasPending && !hasConflict && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-black uppercase">
                        PENDING SYNC
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[9px] font-black uppercase ${statusBadgeClasses(asn.status)}`}
                    >
                      {asn.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-500">
                  <span>{asn.incidentReferenceNumber || asn.incidentId}</span>
                  <span>•</span>
                  <span className="uppercase">{asn.assigneeType === 'team' ? `TEAM: ${asn.assigneeName || asn.assigneeId}` : 'DIRECT'}</span>
                  <span>•</span>
                  <span>{asn.policeStationName || 'Assigned PS'}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Mission Workspace */}
      {selectedMission && (() => {
        const transitions = MISSION_NEXT_TRANSITIONS[selectedMission.status] || [];
        const isBusy = busyAssignmentId === selectedMission.id;
        const phone = extractPhoneFromTimeline(selectedMission.incidentTimeline as any);
        const destLat = selectedMission.incidentLat ?? null;
        const destLng = selectedMission.incidentLng ?? null;
        const stationFallback = policeStations.find(s => s.id === (selectedMission.policeStationId || user.policeStationId));
        const origin = currentLocation || (stationFallback ? { lat: stationFallback.lat, lng: stationFallback.lng } : null);
        const vec =
          destLat != null && destLng != null && origin
            ? computeNavigationVector(origin.lat, origin.lng, destLat, destLng)
            : null;
        const missionPendingQueue = pendingActions.filter(p => p.assignmentId === selectedMission.id);
        const isLockedTerminal =
          selectedMission.status === 'cancelled' ||
          selectedMission.status === 'completed' ||
          missionPendingQueue.some(p => p.status === 'conflict');

        return (
          <div className="rounded-2xl border-2 border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500">
                  <span className="font-black text-slate-800">
                    {selectedMission.incidentReferenceNumber || selectedMission.incidentId}
                  </span>
                  <span>•</span>
                  <span>Assignment {selectedMission.id}</span>
                  <span>•</span>
                  <span>Incident State: {(selectedMission.incidentLifecycleState || selectedMission.incidentStatus || 'Open').replace(/_/g, ' ')}</span>
                </div>
                <h3 className="text-sm font-black text-slate-900">
                  {selectedMission.incidentTitle || 'Emergency Dispatch Mission'}
                </h3>
                {selectedMission.incidentDescription && (
                  <p className="text-xs text-slate-700 leading-relaxed">
                    {selectedMission.incidentDescription}
                  </p>
                )}
              </div>

              <span
                className={`px-2.5 py-1 rounded-full border text-[10px] font-black uppercase shrink-0 ${statusBadgeClasses(selectedMission.status)}`}
              >
                {selectedMission.status.replace(/_/g, ' ')}
              </span>
            </div>

            {selectedMission.status === 'cancelled' && (
              <div className="rounded-xl border border-slate-300 bg-slate-200/70 p-2.5 text-xs text-slate-800 font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-slate-700 shrink-0" />
                This assignment was cancelled or reassigned by command. Execution actions are locked.
              </div>
            )}

            {selectedMission.status === 'completed' && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900 font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                Field assignment completed. Parent incident ({selectedMission.incidentLifecycleState || 'active'}) stays open for City/Station review &amp; formal closure.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-white border border-slate-200 rounded-xl p-3">
              <div>
                <span className="text-slate-400 font-bold uppercase text-[9px] block">Dispatch Instructions / Notes</span>
                <span className="text-slate-800 font-semibold">
                  {selectedMission.notes || 'Proceed to incident coordinates & report scene status.'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase text-[9px] block">Station &amp; Target Coordinates</span>
                <span className="font-mono text-slate-800 block">
                  {selectedMission.policeStationName || user.policeStationName || 'Assigned PS'} ({selectedMission.cityName || 'Jurisdiction'})
                </span>
                <span className="font-mono text-slate-700 block">
                  {destLat != null && destLng != null
                    ? `${destLat.toFixed(5)}, ${destLng.toFixed(5)}${vec ? ` • ${vec.distanceLabel} ${vec.compass} (~${vec.etaMinutes}m)` : ''}`
                    : 'Incident coordinates unavailable'}
                </span>
              </div>
            </div>

            {/* Quick Navigation, Call, Evidence & Comms Controls */}
            <div className="flex flex-wrap gap-2">
              {destLat != null && destLng != null && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigateIncident(selectedMission)}
                    className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-black uppercase flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    Navigate on Tactical Map
                  </button>
                  <a
                    href={`geo:${destLat},${destLng}?q=${destLat},${destLng}(${encodeURIComponent(selectedMission.incidentTitle || 'Incident')})`}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1.5"
                  >
                    <MapPin className="w-3.5 h-3.5 text-amber-400" />
                    External GPS App
                  </a>
                </>
              )}
              {phone && (
                <a
                  href={`tel:${phone}`}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1.5"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  Call Caller ({phone})
                </a>
              )}
              <button
                type="button"
                onClick={() => onOpenEvidenceCapture(selectedMission)}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-sky-600" />
                Attach Evidence
              </button>
              <button
                type="button"
                onClick={() => onOpenStationComms(selectedMission)}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5 text-indigo-600" />
                Station / Command Chat
              </button>
            </div>

            {/* Operational Note & Valid Status Transition Actions */}
            {selectedMission.status !== 'cancelled' && selectedMission.status !== 'completed' && (
              <div className="space-y-2.5 pt-2 border-t border-slate-200">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={noteInput}
                    onChange={e => setNoteInput(e.target.value)}
                    placeholder="Add operational field note / scene update / reason..."
                    className="flex-1 bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-sky-500 min-w-0"
                  />
                  <button
                    type="button"
                    disabled={isBusy || !noteInput.trim() || isLockedTerminal}
                    onClick={() => void handleSubmitNote()}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Send className="w-3 h-3" />
                    Post Note
                  </button>
                </div>

                {actionError && (
                  <p className="text-[11px] font-bold text-rose-700">{actionError}</p>
                )}

                {transitions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {transitions.map(t => (
                      <button
                        key={t.status}
                        type="button"
                        disabled={isBusy || isLockedTerminal}
                        onClick={() => void handleActionClick(selectedMission, t.status, t.requiresReason)}
                        className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wide transition disabled:opacity-45 cursor-pointer ${t.style}`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Mission Evidence & Timeline Summary */}
            {missionDetail && (missionDetail.evidence.length > 0 || missionDetail.timeline.length > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-[11px]">
                <div className="bg-white border border-slate-200 rounded-xl p-2.5 space-y-1">
                  <div className="text-[9px] font-black uppercase text-slate-500">
                    Incident / Mission Evidence ({missionDetail.evidence.length})
                  </div>
                  {missionDetail.evidence.length === 0 ? (
                    <p className="text-slate-400">No evidence uploaded yet.</p>
                  ) : (
                    missionDetail.evidence.slice(0, 4).map(ev => (
                      <div key={ev.id} className="flex items-center justify-between gap-2 text-[10px] font-mono">
                        <span className="truncate text-slate-700">{ev.description}</span>
                        <span className="text-emerald-700 font-bold shrink-0">
                          {ev.assignmentId === selectedMission.id ? 'MISSION' : 'INCIDENT'}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-2.5 space-y-1">
                  <div className="text-[9px] font-black uppercase text-slate-500 flex items-center gap-1">
                    <Users className="w-3 h-3" />
                    Recent Mission Timeline ({missionDetail.timeline.length})
                  </div>
                  {missionDetail.timeline.slice(-4).reverse().map(item => (
                    <div key={item.id} className="text-[10px] text-slate-700 truncate">
                      <span className="font-mono text-slate-400 mr-1">
                        {new Date(item.occurredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {item.summary}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
};
