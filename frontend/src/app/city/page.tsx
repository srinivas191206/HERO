'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Siren,
  Truck,
  WifiOff
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCityPortal } from '../../components/city/CityPortalContext';
import { SyncClient } from '../../services/sync/SyncClient';
import { clientEventBus } from '../../services/events/EventBus';
import { SyncStatusBanner } from '../../components/shared/SyncStatusBanner';
import {
  CityOperationalOverview,
  CityPortalApiError,
  CityPortalService
} from '../../services/city/CityPortalService';
import {
  confidenceBadgeClass,
  deliveryBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatDeliveryLabel,
  formatLifecycleLabel,
  formatRelativeAge,
  formatSourceLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../../components/city/cityStatusFormatters';

const LIFECYCLE_ORDER = [
  'received',
  'unverified',
  'pending_verification',
  'confirmed',
  'triaged',
  'assigned_to_city',
  'assigned_to_station',
  'dispatched',
  'on_scene',
  'resolved',
  'closed',
  'unable_to_verify',
  'accidental_cancelled'
];

export default function CityDashboardPage() {
  const { user, token, logout } = useAuth();
  const { city, socketState, subscribeCityEvent, refreshContext } = useCityPortal();

  const [overview, setOverview] = useState<CityOperationalOverview | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [isCachedSnapshot, setIsCachedSnapshot] = useState<boolean>(false);
  const [pendingOutboxCount, setPendingOutboxCount] = useState<number>(0);
  const [conflictOutboxCount, setConflictOutboxCount] = useState<number>(0);

  const prevSocketStateRef = useRef(socketState);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getCityApiBase = () => {
    if (typeof window === 'undefined') return 'http://localhost:5001';
    const savedIp = localStorage.getItem('tactical_server_ip');
    return savedIp ? `http://${savedIp}:5001` : `http://${window.location.hostname || 'localhost'}:5001`;
  };

  useEffect(() => {
    if (!user?.id || !city?.id) return;
    const cached = SyncClient.loadPortalSnapshot<CityOperationalOverview>('city_overview', user.id, city.id);
    if (cached && !overview) {
      setOverview(cached.data);
      setLastSyncedAt(cached.cachedAt);
      setIsCachedSnapshot(true);
      setLoading(false);
    }
    const items = SyncClient.loadOutbox(user.id);
    setPendingOutboxCount(items.filter(o => o.syncStatus !== 'conflict_detected').length);
    setConflictOutboxCount(items.filter(o => o.syncStatus === 'conflict_detected').length);
  }, [user?.id, city?.id]);

  const loadOverview = useCallback(
    async (isBackground = false) => {
      if (!token) return;
      if (!isBackground && !overview) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setLoadError(null);

      try {
        if (user?.id) {
          await SyncClient.flushOutbox(user.id, getCityApiBase(), token).catch(() => null);
          const remaining = SyncClient.loadOutbox(user.id);
          setPendingOutboxCount(remaining.filter(o => o.syncStatus !== 'conflict_detected').length);
          setConflictOutboxCount(remaining.filter(o => o.syncStatus === 'conflict_detected').length);
        }
        const data = await CityPortalService.fetchCityOverview(token);
        setOverview(data);
        const now = Date.now();
        setLastSyncedAt(now);
        setIsCachedSnapshot(false);
        if (user?.id && city?.id) {
          SyncClient.savePortalSnapshot('city_overview', user.id, city.id, data);
          void SyncClient.fetchDeltaChanges(getCityApiBase(), token, `city:${city.id}`).catch(() => null);
        }
      } catch (err: unknown) {
        if (err instanceof CityPortalApiError && err.isAuthError) {
          await logout();
          return;
        }
        if (user?.id && city?.id) {
          const cached = SyncClient.loadPortalSnapshot<CityOperationalOverview>('city_overview', user.id, city.id);
          if (cached) {
            setOverview(cached.data);
            setLastSyncedAt(cached.cachedAt);
            setIsCachedSnapshot(true);
          }
        }
        setLoadError(err instanceof Error ? err.message : 'Unable to load city operational overview.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, logout, overview, user?.id, city?.id]
  );

  // Initial load once city context is ready
  useEffect(() => {
    if (city?.id && token) {
      void loadOverview(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city?.id, token]);

  // Trigger REST recovery automatically when Socket.IO reconnects
  useEffect(() => {
    const prev = prevSocketStateRef.current;
    prevSocketStateRef.current = socketState;
    if (prev !== 'connected' && socketState === 'connected' && city?.id && token) {
      void loadOverview(true);
    }
  }, [socketState, city?.id, token, loadOverview]);

  // Real-time city-scoped subscription with burst debouncing
  useEffect(() => {
    if (!city?.id || !token) return;

    const scheduleRefresh = () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        void loadOverview(true);
      }, 250);
    };

    const eventsToWatch = [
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
    ];

    const unsubscribers = eventsToWatch.map(ev => subscribeCityEvent(ev, scheduleRefresh));
    const unsubReconn = clientEventBus.subscribe('socket:reconnected', scheduleRefresh);
    const unsubNet = clientEventBus.subscribe('network:online', scheduleRefresh);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      unsubscribers.forEach(unsub => unsub());
      unsubReconn();
      unsubNet();
    };
  }, [city?.id, token, subscribeCityEvent, loadOverview]);

  const isDisconnected = socketState === 'disconnected' || socketState === 'forced_offline';
  const kpis = overview?.kpis;

  const kpiCards = [
    {
      label: 'Active Incidents',
      value: kpis ? kpis.activeIncidents : null,
      detail: kpis ? `Excludes closed, cancelled & merged cases` : 'Data unavailable',
      accent: 'border-l-sky-600'
    },
    {
      label: 'New / Unverified',
      value: kpis ? kpis.newOrUnverified : null,
      detail: 'Received or awaiting initial triage',
      accent: 'border-l-amber-500'
    },
    {
      label: 'Critical Incidents',
      value: kpis ? kpis.criticalIncidents : null,
      detail: 'Active P1 / critical urgency reports',
      accent: 'border-l-red-600'
    },
    {
      label: 'Incidents Responding',
      value: kpis ? kpis.respondingIncidents : null,
      detail: 'Dispatched or currently on scene',
      accent: 'border-l-indigo-600'
    },
    {
      label: 'Awaiting Verification',
      value: kpis ? kpis.awaitingVerification : null,
      detail: 'Delivery ack never implies verified',
      accent: 'border-l-slate-500'
    },
    {
      label: 'Resolved Today',
      value: kpis ? kpis.resolvedToday : null,
      detail: kpis
        ? `${kpis.resolvedCount} resolved • ${kpis.closedCount} closed (all-time)`
        : 'Data unavailable',
      accent: 'border-l-emerald-600'
    }
  ];

  const lifecycleTotal = overview
    ? Object.values(overview.lifecycleBreakdown).reduce((sum, n) => sum + n, 0)
    : 0;

  return (
    <div className="space-y-6">
      {/* Operational Subheader & Sync State */}
      <SyncStatusBanner
        isOnline={!isDisconnected}
        isCachedData={isCachedSnapshot}
        lastSyncedAt={lastSyncedAt}
        pendingCount={pendingOutboxCount}
        conflictCount={conflictOutboxCount}
        isSyncing={refreshing}
        onSyncNow={() => {
          void refreshContext();
          void loadOverview(true);
        }}
      />

      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            {city?.name} — Operational Overview
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Last REST Sync:{' '}
            <span className="font-mono text-slate-700">
              {lastSyncedAt ? formatTimestamp(lastSyncedAt) : 'Not synced yet'}
            </span>
            {overview && (
              <>
                {' '}
                • Scoped Non-Merged Incidents:{' '}
                <span className="font-mono text-slate-700">{overview.kpis.totalScopedIncidents}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              void refreshContext();
              void loadOverview(true);
            }}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Syncing...' : 'Refresh Data'}
          </button>
          <Link
            href="/city/sos"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
          >
            <Siren className="w-3.5 h-3.5 text-red-400" />
            Live SOS Queue
          </Link>
        </div>
      </div>

      {/* Disconnected / Stale / Error Notices */}
      {isDisconnected && (
        <div
          role="status"
          className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-900"
        >
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>Real-time link disconnected.</strong> Dashboard counts may be stale until Socket.IO reconnects or you run a manual refresh.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview(true)}
            className="px-2.5 py-1 rounded border border-amber-300 bg-white text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer shrink-0"
          >
            Recover via REST
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex items-center justify-between gap-3 text-xs text-red-900"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
            <span>
              <strong>Failed to load operational overview:</strong> {loadError}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview(false)}
            className="px-2.5 py-1 rounded border border-red-300 bg-white text-red-900 font-semibold hover:bg-red-100 cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* B. Operational KPI Cards */}
      <section aria-label="Operational Key Indicators">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          {kpiCards.map(card => (
            <div
              key={card.label}
              className={`bg-white border border-slate-200 border-l-4 ${card.accent} rounded-lg p-3.5 flex flex-col justify-between gap-1`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {card.label}
              </span>
              {loading && !overview ? (
                <div className="h-7 w-14 rounded bg-slate-100 animate-pulse my-0.5" />
              ) : (
                <span className="text-2xl font-bold font-mono text-slate-900">
                  {card.value !== null ? card.value : '—'}
                </span>
              )}
              <span className="text-[11px] text-slate-500 leading-snug">{card.detail}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Main Operational Split: C. Live SOS Activity & D. Priority Incidents */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* C. Live SOS Activity */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Siren className="w-4 h-4 text-red-600" />
              <h2 className="text-sm font-semibold text-slate-900">Latest Incoming SOS Activity</h2>
            </div>
            <Link
              href="/city/sos"
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-900"
            >
              Open Full SOS Queue
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {loading && !overview ? (
            <div className="p-5 text-xs text-slate-500">Loading latest SOS events...</div>
          ) : !overview ? (
            <div className="p-5 text-xs text-slate-500">
              {loadError ? 'Events could not be loaded.' : 'Event feed unavailable.'}
            </div>
          ) : overview.latestEvents.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No incoming SOS or emergency events recorded for {city?.name} yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {overview.latestEvents.map(ev => {
                const effUrgency = ev.incidentUrgency || ev.urgencyHint || 'medium';
                const effConfidence = ev.incidentConfidence || ev.confidenceHint || 'unknown';
                const locText = formatCoordsOrUnavailable(ev.lat, ev.lng);
                return (
                  <div
                    key={ev.id}
                    className="px-4 py-3 hover:bg-slate-50/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] uppercase font-mono ${urgencyBadgeClass(
                            effUrgency
                          )}`}
                        >
                          {effUrgency}
                        </span>
                        <span className="text-xs font-semibold text-slate-900">
                          {formatSourceLabel(ev.sourceType)}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 truncate">
                          {ev.id}
                        </span>
                        {ev.incidentId ? (
                          <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 font-mono text-[10px]">
                            {ev.incidentReferenceNumber || ev.incidentId}
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-medium">
                            Unlinked Event
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-600 flex-wrap">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {formatTimestamp(ev.receivedAt)}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono">
                          <MapPin className="w-3 h-3 text-slate-400" />
                          {locText}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap pt-0.5">
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] ${deliveryBadgeClass(
                            ev.deliveryStatus
                          )}`}
                        >
                          {formatDeliveryLabel(ev.deliveryStatus)}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] ${confidenceBadgeClass(
                            effConfidence,
                            ev.incidentLifecycleState
                          )}`}
                        >
                          {formatConfidenceLabel(effConfidence)}
                        </span>
                      </div>
                    </div>

                    <Link
                      href={`/city/sos?eventId=${encodeURIComponent(ev.id)}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 shrink-0 self-start sm:self-center"
                    >
                      Review
                      <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* D. Priority Incidents */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              <h2 className="text-sm font-semibold text-slate-900">Priority Incidents</h2>
            </div>
            <Link
              href="/city/incidents"
              className="text-xs font-semibold text-sky-700 hover:text-sky-900"
            >
              Workspace →
            </Link>
          </div>

          {loading && !overview ? (
            <div className="p-5 text-xs text-slate-500">Loading priority incidents...</div>
          ) : !overview ? (
            <div className="p-5 text-xs text-slate-500">Priority queue unavailable.</div>
          ) : overview.priorityIncidents.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No active incidents currently open in this jurisdiction.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {overview.priorityIncidents.map(inc => {
                const effUrgency = inc.urgency || (inc.priority === 'P1' ? 'critical' : 'medium');
                return (
                  <div key={inc.id} className="px-4 py-3 space-y-1.5 hover:bg-slate-50/70">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] uppercase font-mono ${urgencyBadgeClass(
                              effUrgency
                            )}`}
                          >
                            {effUrgency}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-slate-700">
                            {inc.referenceNumber || inc.id}
                          </span>
                          {inc.escalatedAt && (
                            <span className="px-1.5 py-0.5 rounded bg-red-100 border border-red-200 text-red-800 text-[10px] font-semibold">
                              Escalated
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-slate-900 mt-1 truncate">
                          {inc.title}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                        {formatRelativeAge(inc.timestamp)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
                          {formatLifecycleLabel(inc.lifecycleState)}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border ${confidenceBadgeClass(
                            inc.confidence,
                            inc.lifecycleState
                          )}`}
                        >
                          {formatConfidenceLabel(inc.confidence)}
                        </span>
                      </div>
                      <Link
                        href={`/city/sos?incidentId=${encodeURIComponent(inc.id)}`}
                        className="text-sky-700 font-semibold hover:underline"
                      >
                        Inspect →
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Lower Analytics & Operational Activity Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* E. Incident Status Overview */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Incident Status Breakdown</h2>
            <span className="text-[11px] font-mono text-slate-500">
              {lifecycleTotal} non-merged
            </span>
          </div>

          {!overview ? (
            <p className="text-xs text-slate-500">Status distribution unavailable.</p>
          ) : lifecycleTotal === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No incidents recorded in this jurisdiction yet.
            </p>
          ) : (
            <div className="space-y-2">
              {LIFECYCLE_ORDER.filter(st => (overview.lifecycleBreakdown[st] || 0) > 0).map(st => {
                const count = overview.lifecycleBreakdown[st] || 0;
                const pct = Math.round((count / lifecycleTotal) * 100);
                return (
                  <div key={st} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-700 font-medium">{formatLifecycleLabel(st)}</span>
                      <span className="font-mono text-slate-600">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          st === 'resolved' || st === 'confirmed'
                            ? 'bg-emerald-600'
                            : st === 'dispatched' || st === 'on_scene'
                              ? 'bg-sky-600'
                              : st === 'unable_to_verify' || st === 'accidental_cancelled'
                                ? 'bg-amber-500'
                                : 'bg-slate-600'
                        }`}
                        style={{ width: `${Math.max(pct, 4)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* F. Response Overview (dispatch_assignments) */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-sky-700" />
              <h2 className="text-sm font-semibold text-slate-900">Response Assignments</h2>
            </div>
            <Link href="/city/dispatch" className="text-xs font-semibold text-sky-700 hover:underline">
              Dispatch →
            </Link>
          </div>

          {!overview ? (
            <p className="text-xs text-slate-500">Assignment metrics unavailable.</p>
          ) : overview.assignmentSummary.total === 0 ? (
            <div className="py-6 text-center space-y-1">
              <p className="text-xs font-medium text-slate-700">No dispatch assignments recorded</p>
              <p className="text-[11px] text-slate-500">
                Unit assignments appear here when operators dispatch responders.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                  <dt className="text-slate-500 text-[11px]">Pending / Assigned</dt>
                  <dd className="text-base font-bold font-mono text-slate-900">
                    {overview.assignmentSummary.pending + overview.assignmentSummary.assigned}
                  </dd>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                  <dt className="text-slate-500 text-[11px]">Acknowledged</dt>
                  <dd className="text-base font-bold font-mono text-slate-900">
                    {overview.assignmentSummary.acknowledged}
                  </dd>
                </div>
                <div className="bg-sky-50 border border-sky-200 rounded p-2.5">
                  <dt className="text-sky-800 text-[11px]">En Route</dt>
                  <dd className="text-base font-bold font-mono text-sky-900">
                    {overview.assignmentSummary.en_route}
                  </dd>
                </div>
                <div className="bg-indigo-50 border border-indigo-200 rounded p-2.5">
                  <dt className="text-indigo-800 text-[11px]">On Scene</dt>
                  <dd className="text-base font-bold font-mono text-indigo-900">
                    {overview.assignmentSummary.on_scene}
                  </dd>
                </div>
                <div className="col-span-2 bg-emerald-50 border border-emerald-200 rounded p-2.5 flex items-center justify-between">
                  <span className="text-emerald-900 font-medium inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Completed Assignments
                  </span>
                  <span className="text-base font-bold font-mono text-emerald-900">
                    {overview.assignmentSummary.completed}
                  </span>
                </div>
              </dl>
              <p className="text-[11px] text-slate-500">
                Unit assignment completion is tracked separately and never auto-closes incidents.
              </p>
            </div>
          )}
        </section>

        {/* G. Recent Operational Activity */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-900">Recent Operational Activity</h2>
          </div>

          {!overview ? (
            <p className="text-xs text-slate-500">Activity log unavailable.</p>
          ) : overview.recentActivity.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No timeline events recorded for this jurisdiction yet.
            </p>
          ) : (
            <ul className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {overview.recentActivity.map(act => (
                <li
                  key={act.id}
                  className="text-xs border-l-2 border-slate-200 pl-3 py-0.5 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="font-mono">{act.eventType}</span>
                    <span className="font-mono shrink-0">{formatRelativeAge(act.occurredAt)}</span>
                  </div>
                  <p className="text-slate-800 leading-snug">{act.summary}</p>
                  <div className="text-[11px] text-slate-500">
                    {act.incidentReferenceNumber || act.incidentId}
                    {act.actorName ? ` • ${act.actorName}` : ''}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
