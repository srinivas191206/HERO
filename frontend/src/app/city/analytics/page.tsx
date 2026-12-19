'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  BarChart3,
  Clock,
  Info,
  RefreshCw,
  ShieldAlert,
  TrendingUp
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useCityPortal } from '../../../components/city/CityPortalContext';
import {
  CityAnalyticsResponse,
  CityPortalApiError,
  CityPortalService
} from '../../../services/city/CityPortalService';
import {
  formatDurationMs,
  formatEscalationCategoryLabel,
  formatLifecycleLabel,
  formatTimestamp
} from '../../../components/city/cityStatusFormatters';

function DistributionList({
  title,
  entries,
  total,
  labelFormatter,
  barColor = 'bg-sky-700'
}: {
  title: string;
  entries: Array<[string, number]>;
  total: number;
  labelFormatter?: (key: string) => string;
  barColor?: string;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">{title}</h3>
        <span className="text-[11px] text-slate-500">Total: {total}</span>
      </div>
      {entries.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500">
          No records available in selected range.
        </div>
      ) : (
        <div className="space-y-2.5">
          {entries.map(([key, count]) => {
            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
            return (
              <div key={key} className="space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 truncate">
                    {labelFormatter ? labelFormatter(key) : key}
                  </span>
                  <span className="font-mono text-[11px] text-slate-600 shrink-0">
                    {count} ({pct}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${barColor}`}
                    style={{ width: `${Math.max(pct, count > 0 ? 4 : 0)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function CityAnalyticsPage() {
  const { token, logout } = useAuth();
  const { city, stations, subscribeCityEvent } = useCityPortal();

  const [analytics, setAnalytics] = useState<CityAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [windowPreset, setWindowPreset] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [urgencyFilter, setUrgencyFilter] = useState<string>('all');
  const [stationFilter, setStationFilter] = useState<string>('all');

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [windowAnchorMs] = useState<number>(() => Date.now());
  const filterPayload = useMemo(() => {
    const days = windowPreset === '7d' ? 7 : windowPreset === '30d' ? 30 : windowPreset === '90d' ? 90 : null;
    return {
      fromTs: days ? windowAnchorMs - days * 86_400_000 : undefined,
      urgency: urgencyFilter,
      policeStationId: stationFilter
    };
  }, [windowPreset, urgencyFilter, stationFilter, windowAnchorMs]);

  const loadAnalytics = useCallback(
    async (opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!token) return;
      if (!opts?.silent) setRefreshing(true);
      try {
        const res = await CityPortalService.fetchCityAnalytics(token, filterPayload, opts?.signal);
        if (opts?.signal?.aborted) return;
        setAnalytics(res);
        setLoadError(null);
      } catch (err) {
        if (opts?.signal?.aborted) return;
        if (err instanceof CityPortalApiError && err.isAuthError) {
          logout();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Failed to load city operational analytics.');
      } finally {
        if (!opts?.signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token, filterPayload, logout]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadAnalytics({ signal: ctrl.signal });
    return () => ctrl.abort();
  }, [loadAnalytics]);

  useEffect(() => {
    const schedule = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => loadAnalytics({ silent: true }), 400);
    };
    const events = [
      'incident:updated',
      'verification:updated',
      'assignment:created',
      'assignment:updated',
      'escalation:created',
      'escalation:updated'
    ];
    const unsubs = events.map(e => subscribeCityEvent(e, schedule));
    return () => {
      unsubs.forEach(fn => fn());
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [subscribeCityEvent, loadAnalytics]);

  const maxDailyCount = useMemo(() => {
    const trend = analytics?.volume.dailyTrend || [];
    return Math.max(1, ...trend.map(t => t.count));
  }, [analytics]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-sky-700" />
            <h1 className="text-base font-bold text-slate-900">City Operational Analytics</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {city?.name || 'Jurisdiction'} — Timestamp-accurate volume, verification, dispatch, and escalation performance metrics
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/city/history"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Clock className="w-3.5 h-3.5 text-slate-600" />
            Browse History &amp; Export
          </Link>
          <button
            type="button"
            onClick={() => loadAnalytics()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Recalculate
          </button>
        </div>
      </div>

      {loadError && (
        <div className="px-4 py-3 rounded border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Filter Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: '7d', label: 'Last 7 Days' },
              { id: '30d', label: 'Last 30 Days' },
              { id: '90d', label: 'Last 90 Days' },
              { id: 'all', label: 'All Recorded History' }
            ] as const
          ).map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setWindowPreset(opt.id)}
              className={`px-3 py-1.5 rounded border font-semibold ${
                windowPreset === opt.id
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={urgencyFilter}
            onChange={e => setUrgencyFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
          >
            <option value="all">All Urgencies</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={stationFilter}
            onChange={e => setStationFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
          >
            <option value="all">All City Stations</option>
            {stations.map(st => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading || !analytics ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
          Computing jurisdiction analytics from backend records...
        </div>
      ) : (
        <>
          {/* Headline Operational Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Operational Cases</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                {analytics.volume.totalOperationalIncidents}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Excludes merged duplicates</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Resolved / Closed</div>
              <div className="text-2xl font-bold text-emerald-800 mt-1">
                {analytics.resolution.resolved + analytics.resolution.closed}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {analytics.resolution.resolved} resolved • {analytics.resolution.closed} closed
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Unresolved Active</div>
              <div className="text-2xl font-bold text-amber-800 mt-1">
                {analytics.resolution.unresolved}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Active non-terminal cases</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Merged-Out Duplicates</div>
              <div className="text-2xl font-bold text-purple-800 mt-1">
                {analytics.resolution.mergedOut}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Tracked separately (never resolved)</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Escalations</div>
              <div className="text-2xl font-bold text-sky-800 mt-1">
                {analytics.escalations.submitted}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {analytics.escalations.acknowledged} District ack • {analytics.escalations.awaitingResponse} awaiting
              </div>
            </div>
          </div>

          {/* Daily Trend (Strict Real Data) */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-sky-700" />
                Daily Incident Trend (Recorded Dates Only)
              </h2>
              <span className="text-[11px] text-slate-500">
                Updated {formatTimestamp(analytics.generatedAt)}
              </span>
            </div>

            {analytics.volume.dailyTrend.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded">
                No incidents recorded inside this time window. No synthetic trend bars generated.
              </div>
            ) : (
              <div className="space-y-2">
                {analytics.volume.dailyTrend.map(point => {
                  const pct = Math.round((point.count / maxDailyCount) * 100);
                  return (
                    <div key={point.date} className="grid grid-cols-12 items-center gap-3 text-xs">
                      <span className="col-span-3 sm:col-span-2 font-mono text-slate-700">{point.date}</span>
                      <div className="col-span-7 sm:col-span-8 h-3 rounded bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-sky-700 rounded"
                          style={{ width: `${Math.max(pct, 4)}%` }}
                        />
                      </div>
                      <span className="col-span-2 text-right font-mono font-semibold text-slate-900">
                        {point.count}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Distributions Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <DistributionList
              title="Incidents by Urgency"
              entries={Object.entries(analytics.volume.byUrgency)}
              total={analytics.volume.totalOperationalIncidents}
              labelFormatter={k => k.toUpperCase()}
              barColor="bg-amber-600"
            />
            <DistributionList
              title="Lifecycle Distribution"
              entries={Object.entries(analytics.volume.byLifecycleState)}
              total={analytics.volume.totalOperationalIncidents}
              labelFormatter={k => formatLifecycleLabel(k)}
              barColor="bg-sky-700"
            />
            <DistributionList
              title="Verification Outcomes"
              entries={[
                ['Verified / Confirmed', analytics.verification.verifiedConfirmed],
                ['Pending Verification', analytics.verification.pendingVerification],
                ['Unable to Verify', analytics.verification.unableToVerify],
                ['Accidental Cancelled', analytics.verification.accidentalCancelled]
              ]}
              total={analytics.verification.totalRequiringReview}
              barColor="bg-emerald-700"
            />
            <DistributionList
              title="Incidents by Category"
              entries={Object.entries(analytics.volume.byCategory)}
              total={analytics.volume.totalOperationalIncidents}
              barColor="bg-indigo-700"
            />
            <DistributionList
              title="Dispatch Coverage & Outcomes"
              entries={[
                ['Incidents With Assignments', analytics.response.incidentsWithAssignments],
                ['Incidents Without Assignments', analytics.response.incidentsWithoutAssignments],
                ['Completed Assignments (Assignments Only)', analytics.response.completedAssignments],
                ['Unable to Locate Assignments', analytics.response.unableToLocateAssignments],
                ['Cancelled Assignments', analytics.response.cancelledAssignments]
              ]}
              total={Math.max(
                analytics.volume.totalOperationalIncidents,
                analytics.response.totalAssignments
              )}
              barColor="bg-teal-700"
            />
            <DistributionList
              title="Escalations by Category"
              entries={Object.entries(analytics.escalations.byCategory)}
              total={analytics.escalations.submitted}
              labelFormatter={k => formatEscalationCategoryLabel(k)}
              barColor="bg-amber-700"
            />
          </div>

          {/* Honest Timestamp-Derived Duration Metrics */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-700" />
                Operational Timing Intervals (Verified Timestamps Only)
              </h2>
              <span className="text-[11px] text-slate-500">
                Missing timestamps are never interpolated; ETAs are excluded
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">Interval &amp; Definition</th>
                    <th className="px-4 py-2.5 font-bold">Recorded Samples</th>
                    <th className="px-4 py-2.5 font-bold">Missing Timestamps</th>
                    <th className="px-4 py-2.5 font-bold">Mean</th>
                    <th className="px-4 py-2.5 font-bold">Median</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {analytics.timingMetrics.map(tm => (
                    <tr key={tm.key}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{tm.label}</div>
                        <div className="text-[11px] text-slate-500">{tm.definition}</div>
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-slate-800">{tm.sampleCount}</td>
                      <td className="px-4 py-3 font-mono text-slate-600">{tm.missingCount}</td>
                      <td className="px-4 py-3 font-mono">
                        {tm.status === 'available' ? (
                          <span className="font-semibold text-slate-900">{formatDurationMs(tm.meanMs)}</span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Insufficient data</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono">
                        {tm.status === 'available' ? (
                          <span className="font-semibold text-slate-900">{formatDurationMs(tm.medianMs)}</span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Insufficient data</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Authoritative Metric Definitions */}
          <section className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
            <div className="font-bold text-slate-800 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-sky-700" />
              Analytics Metric Definitions (Single Shared Backend Formula)
            </div>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] text-slate-600 list-disc pl-4">
              {Object.entries(analytics.definitions).map(([k, desc]) => (
                <li key={k}>{desc}</li>
              ))}
            </ul>
            <div className="text-[11px] text-slate-500 pt-1">
              <ShieldAlert className="w-3 h-3 inline mr-1 text-amber-700" />
              Dispatched responder type totals: Officer ({analytics.response.assignmentsByType.officer || 0}), Team ({analytics.response.assignmentsByType.team || 0}), Station ({analytics.response.assignmentsByType.station || 0}), Unit ({analytics.response.assignmentsByType.unit || 0}).
            </div>
          </section>
        </>
      )}
    </div>
  );
}
