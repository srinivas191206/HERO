'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Layers,
  MapPin,
  RefreshCw,
  Search,
  Truck,
  WifiOff
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useCityPortal } from '../../../components/city/CityPortalContext';
import {
  CityIncidentQueryParams,
  CityIncidentView,
  CityPortalApiError,
  CityPortalService,
  EnrichedIncidentRecord
} from '../../../services/city/CityPortalService';
import {
  confidenceBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../../../components/city/cityStatusFormatters';

const PAGE_SIZE = 20;

const INCIDENT_VIEWS: Array<{ id: CityIncidentView; label: string }> = [
  { id: 'active', label: 'Active Incidents' },
  { id: 'awaiting_verification', label: 'Awaiting Verification' },
  { id: 'confirmed', label: 'Confirmed Incidents' },
  { id: 'responding', label: 'Responding' },
  { id: 'on_scene', label: 'On Scene' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'closed', label: 'Closed' },
  { id: 'merged', label: 'Merged / Duplicate' }
];

export default function CityIncidentsQueuePage() {
  const { token, logout } = useAuth();
  const { city, stations, socketState, subscribeCityEvent } = useCityPortal();

  const [view, setView] = useState<CityIncidentView>('active');
  const [items, setItems] = useState<EnrichedIncidentRecord[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [viewCounts, setViewCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters & search
  const [searchText, setSearchText] = useState<string>('');
  const [urgencyFilter, setUrgencyFilter] = useState<string>('all');
  const [lifecycleFilter, setLifecycleFilter] = useState<string>('all');
  const [verificationFilter, setVerificationFilter] = useState<string>('all');
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [assignmentFilter, setAssignmentFilter] = useState<string>('all');
  const [timeWindow, setTimeWindow] = useState<'all' | '1h' | '6h' | '24h' | '7d'>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'updated' | 'urgency'>('newest');

  const prevSocketRef = useRef(socketState);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const buildParams = useCallback((): CityIncidentQueryParams => {
    const now = Date.now();
    let fromTs: number | undefined;
    if (timeWindow === '1h') fromTs = now - 3600 * 1000;
    else if (timeWindow === '6h') fromTs = now - 6 * 3600 * 1000;
    else if (timeWindow === '24h') fromTs = now - 24 * 3600 * 1000;
    else if (timeWindow === '7d') fromTs = now - 7 * 24 * 3600 * 1000;

    return {
      view,
      urgency: urgencyFilter,
      lifecycleState: lifecycleFilter,
      verification: verificationFilter,
      policeStationId: stationFilter,
      assignmentStatus: assignmentFilter,
      search: searchText.trim() || undefined,
      fromTs,
      sort: sortOrder,
      page,
      pageSize: PAGE_SIZE
    };
  }, [
    view,
    urgencyFilter,
    lifecycleFilter,
    verificationFilter,
    stationFilter,
    assignmentFilter,
    searchText,
    timeWindow,
    sortOrder,
    page
  ]);

  const loadIncidents = useCallback(
    async (isBackground = false) => {
      if (!token || !city?.id) return;
      if (!isBackground && items.length === 0) setLoading(true);
      else setRefreshing(true);
      setLoadError(null);

      try {
        const res = await CityPortalService.fetchCityIncidentsPaginated(token, buildParams());
        setItems(res.items);
        setTotal(res.total);
        setViewCounts(res.viewCounts || {});
      } catch (err: unknown) {
        if (err instanceof CityPortalApiError && err.isAuthError) {
          await logout();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Unable to load incident workspace queue.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, city?.id, buildParams, items.length, logout]
  );

  useEffect(() => {
    void loadIncidents(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    city?.id,
    token,
    view,
    urgencyFilter,
    lifecycleFilter,
    verificationFilter,
    stationFilter,
    assignmentFilter,
    timeWindow,
    sortOrder,
    page
  ]);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      void loadIncidents(true);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText]);

  useEffect(() => {
    const prev = prevSocketRef.current;
    prevSocketRef.current = socketState;
    if (prev !== 'connected' && socketState === 'connected' && city?.id && token) {
      void loadIncidents(true);
    }
  }, [socketState, city?.id, token, loadIncidents]);

  useEffect(() => {
    if (!city?.id || !token) return;
    const triggerRefresh = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => void loadIncidents(true), 250);
    };
    const unsubs = [
      'event:received',
      'event:updated',
      'incident:acknowledged',
      'verification:updated',
      'assignment:created',
      'assignment:updated',
      'timeline:updated',
      'incident:updated'
    ].map(ev => subscribeCityEvent(ev, triggerRefresh));

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      unsubs.forEach(u => u());
    };
  }, [city?.id, token, subscribeCityEvent, loadIncidents]);

  const resetFilters = () => {
    setSearchText('');
    setUrgencyFilter('all');
    setLifecycleFilter('all');
    setVerificationFilter('all');
    setStationFilter('all');
    setAssignmentFilter('all');
    setTimeWindow('all');
    setSortOrder('newest');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const isDisconnected = socketState === 'disconnected' || socketState === 'forced_offline';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-sky-700" />
            <h1 className="text-lg font-bold text-slate-900">Unified Incident Workspace</h1>
            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-xs font-mono text-slate-700">
              {total} in view
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Authoritative incident queue for <strong className="text-slate-700">{city?.name}</strong>. Merged-out records are separated cleanly.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadIncidents(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing...' : 'Refresh Queue'}
        </button>
      </div>

      {isDisconnected && (
        <div
          role="status"
          className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900"
        >
          <span className="inline-flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
            <strong>Socket disconnected — list may be stale.</strong> Reconnect or refresh manually via REST.
          </span>
          <button
            type="button"
            onClick={() => void loadIncidents(true)}
            className="px-2.5 py-1 rounded border border-amber-300 bg-white font-semibold hover:bg-amber-100 cursor-pointer shrink-0"
          >
            Sync REST
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-red-900"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
            <strong>Could not load incidents:</strong> {loadError}
          </span>
          <button
            type="button"
            onClick={() => void loadIncidents(false)}
            className="px-2.5 py-1 rounded border border-red-300 bg-white font-semibold hover:bg-red-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* 8 Operational View Tabs */}
      <div
        role="tablist"
        aria-label="Incident Operational Views"
        className="flex flex-wrap gap-1.5 bg-white border border-slate-200 rounded-lg p-2"
      >
        {INCIDENT_VIEWS.map(tab => {
          const active = view === tab.id;
          const cnt = viewCounts[tab.id];
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => {
                setPage(1);
                setView(tab.id);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              {typeof cnt === 'number' && (
                <span
                  className={`px-1.5 py-0.2 rounded font-mono text-[10px] ${
                    active ? 'bg-slate-700 text-slate-100' : 'bg-white text-slate-600 border border-slate-200'
                  }`}
                >
                  {cnt}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Filters & Search */}
      <section aria-label="Incident Search and Filters" className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={e => setSearchText(e.target.value)}
              placeholder="Search reference number, ID, category, location/station, or description..."
              className="w-full pl-9 pr-3 py-2 rounded-md border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600"
            />
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="px-3 py-2 rounded-md border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            Reset Filters
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
          <select
            aria-label="Urgency filter"
            value={urgencyFilter}
            onChange={e => {
              setPage(1);
              setUrgencyFilter(e.target.value);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Urgency: All</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            aria-label="Lifecycle state filter"
            value={lifecycleFilter}
            onChange={e => {
              setPage(1);
              setLifecycleFilter(e.target.value);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Lifecycle: All</option>
            <option value="received">Received</option>
            <option value="unverified">Unverified</option>
            <option value="pending_verification">Awaiting Verification</option>
            <option value="confirmed">Confirmed</option>
            <option value="triaged">Triaged</option>
            <option value="assigned_to_city">Assigned (City)</option>
            <option value="assigned_to_station">Assigned (Station)</option>
            <option value="dispatched">Dispatched</option>
            <option value="on_scene">On Scene</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
            <option value="unable_to_verify">Unable to Verify</option>
            <option value="accidental_cancelled">Accidental / Cancelled</option>
          </select>

          <select
            aria-label="Verification filter"
            value={verificationFilter}
            onChange={e => {
              setPage(1);
              setVerificationFilter(e.target.value);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Verification: All</option>
            <option value="unverified">Unverified</option>
            <option value="verified">Verified</option>
            <option value="unable_to_verify">Unable to Verify</option>
            <option value="accidental_cancelled">Accidental / Cancelled</option>
          </select>

          <select
            aria-label="Station filter"
            value={stationFilter}
            onChange={e => {
              setPage(1);
              setStationFilter(e.target.value);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Station: All</option>
            <option value="unresolved">Unresolved Station</option>
            {stations.map(st => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Assignment status filter"
            value={assignmentFilter}
            onChange={e => {
              setPage(1);
              setAssignmentFilter(e.target.value);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Assignments: All</option>
            <option value="unassigned">No Assignments</option>
            <option value="has_active">Has Active Unit</option>
            <option value="assigned">Assigned</option>
            <option value="acknowledged">Unit Ack</option>
            <option value="en_route">En Route</option>
            <option value="on_scene">Unit On Scene</option>
            <option value="completed">Has Completed Unit</option>
          </select>

          <select
            aria-label="Date range filter"
            value={timeWindow}
            onChange={e => {
              setPage(1);
              setTimeWindow(e.target.value as any);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Time: All</option>
            <option value="1h">Last 1 Hour</option>
            <option value="6h">Last 6 Hours</option>
            <option value="24h">Last 24 Hours</option>
            <option value="7d">Last 7 Days</option>
          </select>

          <select
            aria-label="Sort order"
            value={sortOrder}
            onChange={e => {
              setPage(1);
              setSortOrder(e.target.value as any);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="newest">Sort: Received</option>
            <option value="updated">Sort: Last Updated</option>
            <option value="urgency">Sort: Urgency</option>
          </select>
        </div>
      </section>

      {/* Incident List */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading jurisdiction incidents...</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <p className="text-sm font-semibold text-slate-800">
              {loadError ? 'Unable to display incidents due to API failure' : 'No incidents match this view and filter criteria'}
            </p>
            <p className="text-xs text-slate-500">
              Adjust tabs/filters above or monitor Live SOS Monitoring for incoming reports.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map(inc => {
              const effUrgency = inc.urgency || (inc.priority === 'P1' ? 'critical' : 'medium');
              const detailHref = `/city/incidents/${encodeURIComponent(inc.id)}`;
              return (
                <div
                  key={inc.id}
                  className={`px-4 py-3.5 hover:bg-slate-50/80 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-l-4 ${
                    effUrgency === 'critical' ? 'border-l-red-500' : 'border-l-transparent'
                  }`}
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`px-2 py-0.5 rounded border text-[10px] uppercase font-mono ${urgencyBadgeClass(effUrgency)}`}>
                        {effUrgency}
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {inc.referenceNumber || inc.id}
                      </span>
                      {inc.category && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono text-slate-700">
                          {inc.category}
                        </span>
                      )}
                      <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 text-[10px] font-medium">
                        {formatLifecycleLabel(inc.lifecycleState)}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] ${confidenceBadgeClass(
                          inc.confidence,
                          inc.lifecycleState
                        )}`}
                      >
                        {formatConfidenceLabel(inc.confidence)}
                      </span>
                      {inc.mergedIntoIncidentId && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-50 border border-purple-200 text-purple-800 text-[10px] font-medium">
                          Merged → {inc.mergedIntoReferenceNumber || inc.mergedIntoIncidentId}
                        </span>
                      )}
                    </div>

                    <p className="text-xs font-semibold text-slate-900">{inc.title}</p>
                    {inc.description && (
                      <p className="text-xs text-slate-600 line-clamp-1">{inc.description}</p>
                    )}

                    <div className="flex items-center gap-4 text-[11px] text-slate-600 flex-wrap">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <MapPin className="w-3 h-3 text-slate-400" />
                        {formatCoordsOrUnavailable(inc.locationLat, inc.locationLng)}
                      </span>
                      <span>
                        Station:{' '}
                        <strong className="font-medium text-slate-800">
                          {inc.policeStationName || 'Unresolved'}
                        </strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Layers className="w-3 h-3 text-slate-400" />
                        <strong className="font-mono text-slate-800">{inc.linkedEventsCount}</strong> events
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Truck className="w-3 h-3 text-slate-400" />
                        <strong className="font-mono text-slate-800">{inc.assignmentCount}</strong> assignments
                        {inc.activeAssignmentCount > 0 ? ` (${inc.activeAssignmentCount} active)` : ''}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-slate-500">
                        <Clock className="w-3 h-3 text-slate-400" />
                        Rx: {formatTimestamp(inc.timestamp)} • Upd: {formatTimestamp(inc.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-start lg:self-center">
                    {inc.mergedIntoIncidentId && (
                      <Link
                        href={`/city/incidents/${encodeURIComponent(inc.mergedIntoIncidentId)}`}
                        className="px-2.5 py-1.5 rounded border border-purple-300 bg-purple-50 text-purple-900 text-xs font-semibold hover:bg-purple-100"
                      >
                        Surviving Case →
                      </Link>
                    )}
                    <Link
                      href={detailHref}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                    >
                      Open Workspace
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {total > 0 && (
          <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page <strong className="font-mono">{page}</strong> of{' '}
              <strong className="font-mono">{totalPages}</strong> • {total} incidents
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white font-semibold hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white font-semibold hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
