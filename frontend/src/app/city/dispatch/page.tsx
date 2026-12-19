'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Layers,
  MapPin,
  Plus,
  RefreshCw,
  Shield,
  Truck,
  UserCheck,
  Users,
  WifiOff
} from 'lucide-react';
import type { AssignmentStatus, AssignmentType } from '../../../types';
import { useAuth } from '../../../context/AuthContext';
import { hasPermission } from '../../../auth/permissions';
import { useCityPortal } from '../../../components/city/CityPortalContext';
import {
  CityOperationalOverview,
  CityPortalApiError,
  CityPortalService,
  CityResourceDirectory,
  EnrichedAssignmentRecord,
  EnrichedIncidentRecord
} from '../../../services/city/CityPortalService';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  assignmentBadgeClass,
  confidenceBadgeClass,
  formatAssigneeTypeLabel,
  formatAssignmentStatusLabel,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatLifecycleLabel,
  formatRelativeAge,
  formatTimestamp,
  urgencyBadgeClass
} from '../../../components/city/cityStatusFormatters';
import { CreateAssignmentModal } from '../../../components/city/dispatch/CreateAssignmentModal';
import { AssignmentDetailDrawer } from '../../../components/city/dispatch/AssignmentDetailDrawer';
import { R2PriorityAllocationPanel } from '../../../components/city/R2PriorityAllocationPanel';

type AssignmentBoardFilter =
  | 'active'
  | 'pending_assigned'
  | 'ack_enroute'
  | 'on_scene'
  | 'unable_to_locate'
  | 'history';

const ACTIVE_CHECK_SET = new Set<AssignmentStatus>(ACTIVE_ASSIGNMENT_STATUSES);

export default function CityDispatchPage() {
  const { token, logout } = useAuth();
  const { authoritativeUser, city, socketState, subscribeCityEvent } = useCityPortal();

  const canManageDispatch = hasPermission(authoritativeUser?.role, 'incidents:dispatch');
  const canUpdateProgress = hasPermission(authoritativeUser?.role, 'incidents:update_progress');

  const [incidents, setIncidents] = useState<EnrichedIncidentRecord[]>([]);
  const [assignments, setAssignments] = useState<EnrichedAssignmentRecord[]>([]);
  const [resources, setResources] = useState<CityResourceDirectory | null>(null);
  const [overview, setOverview] = useState<CityOperationalOverview | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [incidentQueueFilter, setIncidentQueueFilter] = useState<'needs_dispatch' | 'all_active'>('needs_dispatch');
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentBoardFilter>('active');

  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [modalIncidentId, setModalIncidentId] = useState<string | null>(null);
  const [modalInitialAssignee, setModalInitialAssignee] = useState<{ type: AssignmentType; id: string } | null>(null);
  const [selectedAssignment, setSelectedAssignment] = useState<EnrichedAssignmentRecord | null>(null);

  const prevSocketRef = useRef(socketState);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryAppliedRef = useRef(false);

  const loadData = useCallback(
    async (opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!token) return;
      if (!opts?.silent) setRefreshing(true);
      try {
        const [incRes, asnRes, resDir, ovRes] = await Promise.all([
          CityPortalService.fetchCityIncidentsPaginated(
            token,
            { view: 'active', sort: 'urgency', page: 1, pageSize: 50 },
            opts?.signal
          ),
          CityPortalService.fetchCityAssignmentsEnriched(token, { limit: 250 }, opts?.signal),
          CityPortalService.fetchCityResources(token, opts?.signal),
          CityPortalService.fetchCityOverview(token, opts?.signal)
        ]);
        if (opts?.signal?.aborted) return;
        setIncidents(incRes.items || []);
        setAssignments(asnRes || []);
        setResources(resDir);
        setOverview(ovRes);
        setLoadError(null);
      } catch (err) {
        if (opts?.signal?.aborted) return;
        if (err instanceof CityPortalApiError && err.isAuthError) {
          logout();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Failed to load dispatch console data.');
      } finally {
        if (!opts?.signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token, logout]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadData({ signal: ctrl.signal });
    return () => ctrl.abort();
  }, [loadData]);

  // Honor optional URL parameters (?incidentId=... or ?assigneeType=...&assigneeId=...) after initial load
  useEffect(() => {
    if (queryAppliedRef.current || loading || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const incId = params.get('incidentId');
    const aType = params.get('assigneeType') as AssignmentType | null;
    const aId = params.get('assigneeId');
    if (incId || (aType && aId)) {
      queryAppliedRef.current = true;
      if (incId) setModalIncidentId(incId);
      if (aType && aId && ['officer', 'team', 'station', 'unit'].includes(aType)) {
        setModalInitialAssignee({ type: aType, id: aId });
      }
      if (canManageDispatch) setModalOpen(true);
    }
  }, [loading, canManageDispatch]);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      loadData({ silent: true });
    }, 300);
  }, [loadData]);

  useEffect(() => {
    const events = [
      'assignment:created',
      'assignment:updated',
      'officer:status_change',
      'incident:updated',
      'incident:acknowledged',
      'verification:updated',
      'timeline:updated'
    ];
    const unsubs = events.map(ev => subscribeCityEvent(ev, () => scheduleRefresh()));
    return () => {
      unsubs.forEach(fn => fn());
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [subscribeCityEvent, scheduleRefresh]);

  // REST recovery on WebSocket reconnect
  useEffect(() => {
    if (prevSocketRef.current !== 'connected' && socketState === 'connected') {
      loadData({ silent: true });
    }
    prevSocketRef.current = socketState;
  }, [socketState, loadData]);

  const activeAssignmentCountByIncident = useMemo(() => {
    const map = new Map<string, number>();
    for (const asn of assignments) {
      if (ACTIVE_CHECK_SET.has(asn.status)) {
        map.set(asn.incidentId, (map.get(asn.incidentId) || 0) + 1);
      }
    }
    return map;
  }, [assignments]);

  const filteredIncidents = useMemo(() => {
    const activeOnly = incidents.filter(
      i => !i.mergedIntoIncidentId && !['resolved', 'closed', 'accidental_cancelled'].includes(i.lifecycleState || '')
    );
    if (incidentQueueFilter === 'needs_dispatch') {
      return activeOnly.filter(i => (activeAssignmentCountByIncident.get(i.id) || 0) === 0);
    }
    return activeOnly;
  }, [incidents, incidentQueueFilter, activeAssignmentCountByIncident]);

  const assignmentCounts = useMemo(() => {
    const active = assignments.filter(a => ACTIVE_CHECK_SET.has(a.status)).length;
    const pendingAssigned = assignments.filter(a => a.status === 'pending' || a.status === 'assigned').length;
    const ackEnRoute = assignments.filter(a => a.status === 'acknowledged' || a.status === 'en_route').length;
    const onScene = assignments.filter(a => a.status === 'on_scene' || a.status === 'assistance_provided').length;
    const unableToLocate = assignments.filter(a => a.status === 'unable_to_locate').length;
    const history = assignments.filter(a => ['completed', 'cancelled', 'unavailable'].includes(a.status)).length;
    return { active, pendingAssigned, ackEnRoute, onScene, unableToLocate, history };
  }, [assignments]);

  const filteredAssignments = useMemo(() => {
    switch (assignmentFilter) {
      case 'active':
        return assignments.filter(a => ACTIVE_CHECK_SET.has(a.status));
      case 'pending_assigned':
        return assignments.filter(a => a.status === 'pending' || a.status === 'assigned');
      case 'ack_enroute':
        return assignments.filter(a => a.status === 'acknowledged' || a.status === 'en_route');
      case 'on_scene':
        return assignments.filter(a => a.status === 'on_scene' || a.status === 'assistance_provided');
      case 'unable_to_locate':
        return assignments.filter(a => a.status === 'unable_to_locate');
      case 'history':
        return assignments.filter(a => ['completed', 'cancelled', 'unavailable'].includes(a.status));
    }
  }, [assignments, assignmentFilter]);

  const dispatchTimeline = useMemo(() => {
    const entries = overview?.recentActivity || [];
    return entries
      .filter(
        e =>
          e.eventType.startsWith('assignment.') ||
          e.eventType.startsWith('dispatch.') ||
          Boolean(e.assignmentId)
      )
      .slice(0, 12);
  }, [overview]);

  const openNewDispatchModal = (incidentId?: string | null) => {
    setModalIncidentId(incidentId || null);
    setModalInitialAssignee(null);
    setModalOpen(true);
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-sky-700" />
            <h1 className="text-base font-bold text-slate-900 tracking-tight">
              City Dispatch &amp; Resource Management
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {city?.name ? `${city.name} Command` : 'City Jurisdiction'} — Explicit responder dispatch, multi-unit assignment supervision, and controlled reassignment
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/city/dispatch/resources"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Users className="w-3.5 h-3.5 text-slate-600" />
            Resource Directory
          </Link>
          <button
            type="button"
            onClick={() => loadData()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Sync Now
          </button>
          {canManageDispatch && (
            <button
              type="button"
              onClick={() => openNewDispatchModal(null)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-sky-700 text-xs font-semibold text-white hover:bg-sky-800 shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Dispatch Assignment
            </button>
          )}
        </div>
      </div>

      {/* Live Socket & Error Banners */}
      {socketState !== 'connected' && (
        <div className="px-4 py-2.5 rounded border border-amber-300 bg-amber-50 text-xs text-amber-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Live socket transport is {socketState}. Assignments can still be created safely via REST and will resync automatically on reconnect.
            </span>
          </div>
          <button
            type="button"
            onClick={() => loadData()}
            className="px-2.5 py-1 rounded border border-amber-400 bg-white text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
          >
            Refresh REST
          </button>
        </div>
      )}

      {loadError && (
        <div className="px-4 py-3 rounded border border-red-200 bg-red-50 text-xs text-red-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadData()}
            className="px-2.5 py-1 rounded border border-red-300 bg-white text-[11px] font-semibold text-red-800"
          >
            Retry
          </button>
        </div>
      )}

      {/* Server-Derived Resource Availability Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Officers Ready</span>
            <UserCheck className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">
            {resources ? resources.summary.availableOfficers : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {resources
              ? `${resources.summary.busyOfficers} busy • ${resources.summary.unavailableOfficers} offline • ${resources.summary.unknownOfficers} unknown`
              : 'Loading officer pool...'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Teams &amp; Active Units</span>
            <Users className="w-4 h-4 text-sky-700" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">
            {resources ? resources.summary.availableTeams : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {resources
              ? `${resources.summary.busyTeams} busy • Units: ${resources.unitDirectoryModeled ? `${resources.summary.availableUnits ?? 0} avail.` : 'Not modeled'}`
              : 'Loading team pool...'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Jurisdiction Stations</span>
            <Building2 className="w-4 h-4 text-indigo-700" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">
            {resources ? `${resources.summary.activeStations}/${resources.summary.totalStations}` : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Active dispatchable stations vs seeded standby
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Active Assignments</span>
            <Shield className="w-4 h-4 text-amber-700" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">
            {assignmentCounts.active}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {assignmentCounts.unableToLocate > 0
              ? `${assignmentCounts.unableToLocate} unable to locate • ${assignmentCounts.history} closed/cancelled`
              : `${assignmentCounts.onScene} on scene • ${assignmentCounts.history} closed/cancelled`}
          </div>
        </div>
      </div>

      {/* Main Split Workspace: Incidents Requiring Response | Active & Historical Assignments */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Incidents Requiring Dispatch */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                Incidents Requiring Response
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Select an incident to initiate manual dispatch
              </p>
            </div>
            <div className="flex rounded border border-slate-300 bg-white overflow-hidden text-[11px]">
              <button
                type="button"
                onClick={() => setIncidentQueueFilter('needs_dispatch')}
                className={`px-2.5 py-1 font-semibold ${
                  incidentQueueFilter === 'needs_dispatch'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Unassigned
              </button>
              <button
                type="button"
                onClick={() => setIncidentQueueFilter('all_active')}
                className={`px-2.5 py-1 font-semibold border-l border-slate-300 ${
                  incidentQueueFilter === 'all_active'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                All Active
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-500">Loading active incidents...</div>
            ) : filteredIncidents.length === 0 ? (
              <div className="p-6 text-center space-y-1">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
                <div className="text-xs font-semibold text-slate-800">
                  {incidentQueueFilter === 'needs_dispatch'
                    ? 'All active incidents already have active assignments'
                    : 'No active incidents in jurisdiction'}
                </div>
                <div className="text-[11px] text-slate-500">
                  Switch to &ldquo;All Active&rdquo; to attach additional backup responders.
                </div>
              </div>
            ) : (
              filteredIncidents.map(inc => {
                const activeCount = activeAssignmentCountByIncident.get(inc.id) || 0;
                return (
                  <div key={inc.id} className="p-3.5 hover:bg-slate-50/70 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Link
                            href={`/city/incidents/${inc.id}`}
                            className="font-mono text-[11px] font-bold text-sky-800 hover:underline"
                          >
                            {inc.referenceNumber || inc.id.slice(0, 8)}
                          </Link>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] uppercase ${urgencyBadgeClass(inc.urgency)}`}>
                            {inc.urgency || 'medium'}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${confidenceBadgeClass(inc.confidence, inc.lifecycleState)}`}>
                            {formatConfidenceLabel(inc.confidence)}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900 mt-1 line-clamp-2">
                          {inc.title}
                        </div>
                      </div>
                      {canManageDispatch && (
                        <button
                          type="button"
                          onClick={() => openNewDispatchModal(inc.id)}
                          className="px-2.5 py-1.5 rounded bg-sky-700 text-[11px] font-semibold text-white hover:bg-sky-800 shrink-0"
                        >
                          {activeCount > 0 ? 'Add Unit' : 'Dispatch'}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-400" />
                        {formatCoordsOrUnavailable(inc.locationLat, inc.locationLng)}
                      </span>
                      <span>
                        {formatLifecycleLabel(inc.lifecycleState)} • {activeCount} active unit{activeCount === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right: Active & Historical Dispatch Assignments */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-sky-700" />
                Dispatch Assignments Board
              </h2>
              <span className="text-[11px] text-slate-500">
                Showing {filteredAssignments.length} of {assignments.length} assignments
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'active', label: `All Active (${assignmentCounts.active})` },
                  { id: 'pending_assigned', label: `Pending / Assigned (${assignmentCounts.pendingAssigned})` },
                  { id: 'ack_enroute', label: `Ack / En Route (${assignmentCounts.ackEnRoute})` },
                  { id: 'on_scene', label: `On Scene (${assignmentCounts.onScene})` },
                  { id: 'unable_to_locate', label: `Unable to Locate (${assignmentCounts.unableToLocate})` },
                  { id: 'history', label: `History (${assignmentCounts.history})` }
                ] as Array<{ id: AssignmentBoardFilter; label: string }>
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAssignmentFilter(tab.id)}
                  className={`px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors ${
                    assignmentFilter === tab.id
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-500">Loading dispatch assignments...</div>
            ) : filteredAssignments.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No assignments match this filter right now.
              </div>
            ) : (
              filteredAssignments.map(asn => {
                const siblingCount = activeAssignmentCountByIncident.get(asn.incidentId) || 0;
                return (
                  <div key={asn.id} className="p-3.5 hover:bg-slate-50/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`px-2 py-0.5 rounded border text-[10px] ${assignmentBadgeClass(asn.status)}`}>
                          {formatAssignmentStatusLabel(asn.status)}
                        </span>
                        <span className="text-xs font-bold text-slate-900">
                          {asn.assigneeName || asn.assigneeId}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          ({formatAssigneeTypeLabel(asn.assigneeType)})
                        </span>
                        {siblingCount > 1 && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[10px] font-semibold text-indigo-800">
                            {siblingCount} active on incident
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-700 truncate">
                        <Link
                          href={`/city/incidents/${asn.incidentId}`}
                          className="font-mono font-semibold text-sky-800 hover:underline"
                        >
                          {asn.incidentReferenceNumber || asn.incidentId.slice(0, 8)}
                        </Link>{' '}
                        — {asn.incidentTitle || 'Incident Record'}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span>Station: {asn.policeStationName || 'City HQ'}</span>
                        <span>Priority: {asn.priority}</span>
                        <span>Assigned by: {asn.assignedByName || asn.assignedBy}</span>
                        <span>Updated {formatRelativeAge(asn.updatedAt)}</span>
                      </div>
                      {asn.notes && (
                        <div className="text-[11px] text-slate-600 italic truncate">
                          &ldquo;{asn.notes}&rdquo;
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedAssignment(asn)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100"
                      >
                        Manage
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Recent Dispatch Activity Stream */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
            <ClipboardList className="w-3.5 h-3.5 text-slate-700" />
            Recent Dispatch Activity
          </h2>
          <span className="text-[11px] text-slate-500">Audit-backed chronological log</span>
        </div>
        {dispatchTimeline.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">
            No dispatch assignment activity recorded yet in current city scope.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {dispatchTimeline.map(item => (
              <div key={item.id} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900">{item.summary}</span>
                  <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                    <Link href={`/city/incidents/${item.incidentId}`} className="font-mono text-sky-800 hover:underline">
                      {item.incidentReferenceNumber || item.incidentId.slice(0, 8)}
                    </Link>
                    <span>• Actor: {item.actorName || item.actorId || 'System'}</span>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500 flex items-center gap-1 shrink-0">
                  <Clock className="w-3 h-3" />
                  {formatTimestamp(item.occurredAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* R2 Priority Scoring & 30-Incident Simulation (Advisory & Benchmark Only) */}
      <R2PriorityAllocationPanel
        token={token}
        districtId={city?.districtId || authoritativeUser?.districtId}
        cityId={city?.id || authoritativeUser?.cityId}
      />

      {/* Create Assignment Modal (Explicit Confirmation Workflow) */}
      <CreateAssignmentModal
        isOpen={modalOpen}
        token={token}
        incidents={incidents}
        initialIncidentId={modalIncidentId}
        initialAssignee={modalInitialAssignee}
        resources={resources}
        existingAssignments={assignments}
        onClose={() => setModalOpen(false)}
        onSuccess={() => {
          loadData({ silent: true });
        }}
      />

      {/* Assignment Detail, Status Progression & Controlled Reassignment Drawer */}
      <AssignmentDetailDrawer
        assignment={selectedAssignment}
        resources={resources}
        token={token}
        canManageDispatch={canManageDispatch}
        canUpdateProgress={canUpdateProgress}
        onClose={() => setSelectedAssignment(null)}
        onUpdated={() => {
          loadData({ silent: true });
        }}
      />
    </div>
  );
}
