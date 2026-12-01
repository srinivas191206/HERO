'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  MapPin,
  RefreshCw,
  Search,
  Siren,
  WifiOff
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useCityPortal } from '../../../components/city/CityPortalContext';
import {
  CityEventQueryParams,
  CityPortalApiError,
  CityPortalService,
  EnrichedEventRecord
} from '../../../services/city/CityPortalService';
import { Incident } from '../../../types';
import { CitySosDetailDrawer } from '../../../components/city/CitySosDetailDrawer';
import {
  confidenceBadgeClass,
  deliveryBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatDeliveryLabel,
  formatSourceLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../../../components/city/cityStatusFormatters';

const PAGE_SIZE = 20;

export default function CityLiveSosMonitoringPage() {
  const { token, logout } = useAuth();
  const { city, socketState, subscribeCityEvent } = useCityPortal();

  const [events, setEvents] = useState<EnrichedEventRecord[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [existingIncidents, setExistingIncidents] = useState<Incident[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<EnrichedEventRecord | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);

  // Filters & search state
  const [searchText, setSearchText] = useState<string>('');
  const [ackFilter, setAckFilter] = useState<'all' | 'unacknowledged' | 'acknowledged'>('all');
  const [verFilter, setVerFilter] = useState<
    'all' | 'awaiting' | 'verified' | 'unable_to_verify' | 'cancelled'
  >('all');
  const [urgencyFilter, setUrgencyFilter] = useState<'all' | 'critical' | 'high' | 'medium' | 'low'>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [locationFilter, setLocationFilter] = useState<'all' | 'with' | 'without'>('all');
  const [linkedFilter, setLinkedFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [timeWindow, setTimeWindow] = useState<'all' | '1h' | '6h' | '24h' | '7d'>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'urgency' | 'oldest'>('newest');

  const deepLinkAppliedRef = useRef<boolean>(false);
  const prevSocketRef = useRef(socketState);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const buildQueryParams = useCallback((): CityEventQueryParams => {
    const now = Date.now();
    let fromTs: number | undefined;
    if (timeWindow === '1h') fromTs = now - 3600 * 1000;
    else if (timeWindow === '6h') fromTs = now - 6 * 3600 * 1000;
    else if (timeWindow === '24h') fromTs = now - 24 * 3600 * 1000;
    else if (timeWindow === '7d') fromTs = now - 7 * 24 * 3600 * 1000;

    return {
      search: searchText.trim() || undefined,
      ackState: ackFilter,
      verificationState: verFilter,
      urgency: urgencyFilter,
      sourceType: sourceFilter,
      hasLocation: locationFilter,
      linked: linkedFilter,
      fromTs,
      sort: sortOrder,
      page,
      pageSize: PAGE_SIZE
    };
  }, [
    searchText,
    ackFilter,
    verFilter,
    urgencyFilter,
    sourceFilter,
    locationFilter,
    linkedFilter,
    timeWindow,
    sortOrder,
    page
  ]);

  const loadQueue = useCallback(
    async (isBackground = false) => {
      if (!token || !city?.id) return;
      if (!isBackground && events.length === 0) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setLoadError(null);

      try {
        const [evRes, incList] = await Promise.all([
          CityPortalService.fetchCityEvents(token, buildQueryParams()),
          CityPortalService.fetchCityIncidents(token).catch(() => [])
        ]);

        setEvents(evRes.items);
        setTotal(evRes.total);
        setExistingIncidents(incList);

        // Keep selected event synced cleanly without duplicating rows
        setSelectedEvent(prev => {
          if (prev) {
            const refreshed = evRes.items.find(item => item.id === prev.id);
            return refreshed || prev;
          }
          return prev;
        });

        // Apply optional deep link once (?eventId=... or ?incidentId=...)
        if (!deepLinkAppliedRef.current && typeof window !== 'undefined') {
          deepLinkAppliedRef.current = true;
          const sp = new URLSearchParams(window.location.search);
          const qEv = sp.get('eventId');
          const qInc = sp.get('incidentId');
          if (qEv) {
            const match = evRes.items.find(i => i.id === qEv);
            if (match) setSelectedEvent(match);
          } else if (qInc) {
            const match = evRes.items.find(i => i.incidentId === qInc);
            if (match) setSelectedEvent(match);
          }
        }
      } catch (err: unknown) {
        if (err instanceof CityPortalApiError && err.isAuthError) {
          await logout();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Unable to load Live SOS event queue.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, city?.id, buildQueryParams, events.length, logout]
  );

  useEffect(() => {
    void loadQueue(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    city?.id,
    token,
    page,
    ackFilter,
    verFilter,
    urgencyFilter,
    sourceFilter,
    locationFilter,
    linkedFilter,
    timeWindow,
    sortOrder
  ]);

  // Trigger REST reload when search text changes (debounced)
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      void loadQueue(true);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText]);

  // Recover missed reports via REST whenever Socket.IO reconnects
  useEffect(() => {
    const prev = prevSocketRef.current;
    prevSocketRef.current = socketState;
    if (prev !== 'connected' && socketState === 'connected' && city?.id && token) {
      void loadQueue(true);
    }
  }, [socketState, city?.id, token, loadQueue]);

  // Subscribe cleanly to real-time city-scoped events
  useEffect(() => {
    if (!city?.id || !token) return;
    const triggerRefresh = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        void loadQueue(true);
      }, 200);
    };
    const unsubs = [
      'event:received',
      'event:updated',
      'incident:acknowledged',
      'verification:updated',
      'assignment:created',
      'assignment:updated',
      'timeline:updated',
      'incident:updated',
      'sos:received',
      'sos:escalated'
    ].map(ev => subscribeCityEvent(ev, triggerRefresh));

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      unsubs.forEach(u => u());
    };
  }, [city?.id, token, subscribeCityEvent, loadQueue]);

  const resetFilters = () => {
    setSearchText('');
    setAckFilter('all');
    setVerFilter('all');
    setUrgencyFilter('all');
    setSourceFilter('all');
    setLocationFilter('all');
    setLinkedFilter('all');
    setTimeWindow('all');
    setSortOrder('newest');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const isDisconnected = socketState === 'disconnected' || socketState === 'forced_offline';

  return (
    <div className="space-y-4">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <Siren className="w-4 h-4 text-red-600" />
            <h1 className="text-lg font-bold text-slate-900">Live SOS Monitoring Queue</h1>
            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-xs font-mono text-slate-700">
              {total} reports
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Real-time incoming reports scoped exclusively to <strong className="text-slate-700">{city?.name}</strong>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadQueue(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Syncing...' : 'Refresh Queue'}
        </button>
      </div>

      {/* Banners */}
      {actionToast && (
        <div
          role="status"
          className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-900"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            {actionToast}
          </span>
          <button
            type="button"
            onClick={() => setActionToast(null)}
            className="text-emerald-700 hover:underline font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {isDisconnected && (
        <div
          role="status"
          className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900"
        >
          <span className="inline-flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
            <strong>Socket disconnected — queue may be stale.</strong> Reports shown reflect your last REST sync; do not assume no new SOS arrived while disconnected.
          </span>
          <button
            type="button"
            onClick={() => void loadQueue(true)}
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
            <strong>Could not load SOS queue:</strong> {loadError}
          </span>
          <button
            type="button"
            onClick={() => void loadQueue(false)}
            className="px-2.5 py-1 rounded border border-red-300 bg-white font-semibold hover:bg-red-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Search & Filter Controls */}
      <section aria-label="SOS Queue Filters" className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={e => setSearchText(e.target.value)}
              placeholder="Search Event ID, Incident Ref, phone/reporter, or description..."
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

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
          <select
            aria-label="Acknowledgement filter"
            value={ackFilter}
            onChange={e => {
              setPage(1);
              setAckFilter(e.target.value as any);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Ack: All</option>
            <option value="unacknowledged">Unacknowledged</option>
            <option value="acknowledged">Acknowledged</option>
          </select>

          <select
            aria-label="Verification filter"
            value={verFilter}
            onChange={e => {
              setPage(1);
              setVerFilter(e.target.value as any);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Verification: All</option>
            <option value="awaiting">Awaiting Verification</option>
            <option value="verified">Verified / Confirmed</option>
            <option value="unable_to_verify">Unable to Verify</option>
            <option value="cancelled">Accidental / Cancelled</option>
          </select>

          <select
            aria-label="Urgency filter"
            value={urgencyFilter}
            onChange={e => {
              setPage(1);
              setUrgencyFilter(e.target.value as any);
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
            aria-label="Source filter"
            value={sourceFilter}
            onChange={e => {
              setPage(1);
              setSourceFilter(e.target.value);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Source: All</option>
            <option value="safewalk_app">SafeWalk App</option>
            <option value="sms_gateway">Receiver SMS</option>
            <option value="hero_receiver">Receiver Relay</option>
            <option value="lora_mesh">LoRa Mesh</option>
            <option value="operator_manual">Operator Entry</option>
            <option value="officer_field">Field Officer</option>
            <option value="voice_call">Voice Call</option>
          </select>

          <select
            aria-label="Location availability filter"
            value={locationFilter}
            onChange={e => {
              setPage(1);
              setLocationFilter(e.target.value as any);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">GPS: All</option>
            <option value="with">With GPS</option>
            <option value="without">Location Unavailable</option>
          </select>

          <select
            aria-label="Incident link filter"
            value={linkedFilter}
            onChange={e => {
              setPage(1);
              setLinkedFilter(e.target.value as any);
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
          >
            <option value="all">Incidents: All</option>
            <option value="linked">Linked to Incident</option>
            <option value="unlinked">Unlinked Events</option>
          </select>

          <select
            aria-label="Time window filter"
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
            <option value="newest">Sort: Newest</option>
            <option value="urgency">Sort: Urgency</option>
            <option value="oldest">Sort: Oldest</option>
          </select>
        </div>
      </section>

      {/* Main Split: Event Queue Table + Selected Report Detail Drawer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className={`${selectedEvent ? 'xl:col-span-7' : 'xl:col-span-12'} bg-white border border-slate-200 rounded-lg overflow-hidden`}>
          {loading && events.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading emergency events...</div>
          ) : events.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <Filter className="w-6 h-6 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">
                {loadError
                  ? 'Queue unavailable due to API error'
                  : isDisconnected
                    ? 'Disconnected — no cached queue items match'
                    : 'No matching emergency events in this jurisdiction'}
              </p>
              <p className="text-xs text-slate-500">
                Incoming SafeWalk, SMS relay, receiver, and operator reports scoped to {city?.name} appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {events.map(ev => {
                const effUrgency = ev.incidentUrgency || ev.urgencyHint || 'medium';
                const effConf = ev.incidentConfidence || ev.confidenceHint || 'unknown';
                const ackAt = ev.operatorAcknowledgedAt || ev.acknowledgedAt;
                const isSelected = selectedEvent?.id === ev.id;
                const isCritical = effUrgency === 'critical';

                return (
                  <div
                    key={ev.id}
                    onClick={() => setSelectedEvent(ev)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedEvent(ev);
                      }
                    }}
                    className={`px-4 py-3 cursor-pointer transition-colors border-l-4 ${
                      isSelected
                        ? 'bg-sky-50/70 border-l-sky-600'
                        : isCritical
                          ? 'hover:bg-red-50/30 border-l-red-500'
                          : 'hover:bg-slate-50 border-l-transparent'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        {/* Primary line */}
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`px-2 py-0.5 rounded border text-[10px] uppercase font-mono ${urgencyBadgeClass(effUrgency)}`}>
                            {effUrgency}
                          </span>
                          <span className="text-xs font-semibold text-slate-900">
                            {formatSourceLabel(ev.sourceType)}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">{ev.id}</span>
                          {ev.incidentId ? (
                            <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 font-mono text-[10px] font-semibold">
                              {ev.incidentReferenceNumber || ev.incidentId}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-medium">
                              Unlinked Event
                            </span>
                          )}
                        </div>

                        {/* Title / narrative preview */}
                        {(ev.incidentTitle || ev.title || ev.description) && (
                          <p className="text-xs text-slate-700 truncate">
                            {ev.incidentTitle || ev.title || ev.description}
                          </p>
                        )}

                        {/* Metadata line */}
                        <div className="flex items-center gap-3 text-[11px] text-slate-600 flex-wrap">
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Clock className="w-3 h-3 text-slate-400" />
                            {formatTimestamp(ev.receivedAt)}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono">
                            <MapPin className="w-3 h-3 text-slate-400" />
                            {formatCoordsOrUnavailable(ev.lat, ev.lng)}
                            {ev.locationAccuracy != null ? ` (±${Math.round(ev.locationAccuracy)}m)` : ''}
                          </span>
                          <span className="text-slate-500">
                            {ev.policeStationName || 'Station unresolved'}
                          </span>
                        </div>

                        {/* Status separation line */}
                        <div className="flex items-center gap-2 flex-wrap pt-0.5">
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${deliveryBadgeClass(ev.deliveryStatus)}`}>
                            {formatDeliveryLabel(ev.deliveryStatus)} ({ev.deliveryAttempts})
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] ${
                              ackAt
                                ? 'bg-sky-50 border-sky-200 text-sky-800'
                                : 'bg-slate-50 border-slate-200 text-slate-500'
                            }`}
                          >
                            {ackAt ? 'Operator Ack' : 'Unacknowledged'}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] ${confidenceBadgeClass(
                              effConf,
                              ev.incidentLifecycleState
                            )}`}
                          >
                            {formatConfidenceLabel(effConf)}
                          </span>
                        </div>
                      </div>

                      <span className="text-xs font-semibold text-sky-700 shrink-0 self-start sm:self-center">
                        {isSelected ? 'Selected' : 'Inspect →'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination Footer */}
          {total > 0 && (
            <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
              <span>
                Page <strong className="font-mono">{page}</strong> of{' '}
                <strong className="font-mono">{totalPages}</strong> • {total} matching events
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
        </div>

        {/* Detail Drawer */}
        {selectedEvent && token && (
          <div className="xl:col-span-5">
            <CitySosDetailDrawer
              token={token}
              event={selectedEvent}
              existingIncidents={existingIncidents}
              onClose={() => setSelectedEvent(null)}
              onActionSuccess={msg => {
                setActionToast(msg);
                void loadQueue(true);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
