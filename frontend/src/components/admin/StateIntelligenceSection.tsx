'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, BarChart3, Clock, Info, RefreshCw } from 'lucide-react';
import type { DistrictSummary } from '../../types';
import {
  StateAnalyticsResponse,
  StatePortalService
} from '../../services/state/StatePortalService';
import {
  formatDurationMs,
  formatEscalationCategoryLabel,
  formatLifecycleLabel,
  formatTimestamp
} from '../city/cityStatusFormatters';

interface StateIntelligenceSectionProps {
  token: string | null;
  districts: DistrictSummary[];
  refreshKey?: number;
}

export function StateIntelligenceSection({
  token,
  districts,
  refreshKey = 0
}: StateIntelligenceSectionProps) {
  const [districtId, setDistrictId] = useState<string>('all');
  const [windowPreset, setWindowPreset] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [urgency, setUrgency] = useState<string>('all');

  const [data, setData] = useState<StateAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      try {
        const now = Date.now();
        const days = windowPreset === '7d' ? 7 : windowPreset === '30d' ? 30 : windowPreset === '90d' ? 90 : null;
        const res = await StatePortalService.fetchStateAnalytics(
          token,
          {
            districtId,
            fromTs: days ? now - days * 86_400_000 : undefined,
            urgency
          },
          signal
        );
        if (signal?.aborted) return;
        setData(res);
        setErrorMsg(null);
      } catch (err) {
        if (!signal?.aborted) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load statewide intelligence metrics.');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, districtId, windowPreset, urgency]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadAnalytics(ctrl.signal);
    return () => ctrl.abort();
  }, [loadAnalytics, refreshKey]);

  return (
    <div className="space-y-5">
      {/* Header & Filter Strip */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shadow-xs">
        <div>
          <h2 className="text-sm font-extrabold uppercase tracking-tight text-[#0B1C3D] flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#0E5AD6]" />
            Statewide Incident Intelligence &amp; Performance Analytics
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Powered by shared backend AnalyticsService — real timestamps only, merged duplicates excluded from resolved operational totals
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={districtId}
            onChange={e => setDistrictId(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Districts (Statewide)</option>
            {districts.map(d => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>

          <select
            value={windowPreset}
            onChange={e => setWindowPreset(e.target.value as any)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
          >
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="90d">Last 90 Days</option>
            <option value="all">All Recorded Time</option>
          </select>

          <select
            value={urgency}
            onChange={e => setUrgency(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Urgencies</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <button
            type="button"
            onClick={() => loadAnalytics()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B1C3D] text-white font-bold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading || !data ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          Calculating statewide operational intelligence...
        </div>
      ) : (
        <>
          {/* Summary KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Operational Incidents</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{data.volume.totalOperationalIncidents}</div>
              <div className="text-[11px] text-slate-500">Excludes {data.resolution.mergedOut} merged-out</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Verified / Confirmed</div>
              <div className="text-2xl font-black text-emerald-800 mt-1">{data.verification.verifiedConfirmed}</div>
              <div className="text-[11px] text-slate-500">{data.verification.pendingVerification} awaiting review</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Dispatch Assignments</div>
              <div className="text-2xl font-black text-sky-800 mt-1">{data.response.totalAssignments}</div>
              <div className="text-[11px] text-slate-500">
                {data.response.completedAssignments} completed (assignments only)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Escalations Total</div>
              <div className="text-2xl font-black text-amber-800 mt-1">{data.escalations.submitted}</div>
              <div className="text-[11px] text-slate-500">
                {data.escalations.acknowledged} acknowledged • {data.escalations.awaitingResponse} awaiting
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Resolved &amp; Closed</div>
              <div className="text-2xl font-black text-[#0B1C3D] mt-1">
                {data.resolution.resolved + data.resolution.closed}
              </div>
              <div className="text-[11px] text-slate-500">{data.resolution.unresolved} unresolved active</div>
            </div>
          </div>

          {/* District-wise Breakdown Table */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
              <h3 className="font-extrabold uppercase tracking-wider text-slate-800">
                District Comparison Breakdown
              </h3>
              <span className="text-slate-500 font-mono">Generated {formatTimestamp(data.generatedAt)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">District</th>
                    <th className="py-2.5 px-4">Operational Cases</th>
                    <th className="py-2.5 px-4">Critical Active</th>
                    <th className="py-2.5 px-4">Unresolved</th>
                    <th className="py-2.5 px-4">Resolved / Closed</th>
                    <th className="py-2.5 px-4">Merged Excluded</th>
                    <th className="py-2.5 px-4">State Escalations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.districtBreakdown.map(row => (
                    <tr key={row.districtId} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {row.districtName} <span className="font-mono text-slate-400">({row.districtCode})</span>
                      </td>
                      <td className="py-2.5 px-4 font-mono">{row.totalOperationalIncidents}</td>
                      <td className="py-2.5 px-4 font-mono text-red-700 font-semibold">{row.criticalActive}</td>
                      <td className="py-2.5 px-4 font-mono">{row.unresolved}</td>
                      <td className="py-2.5 px-4 font-mono text-emerald-800 font-semibold">{row.resolvedOrClosed}</td>
                      <td className="py-2.5 px-4 font-mono text-purple-800">{row.mergedOut}</td>
                      <td className="py-2.5 px-4 font-mono">
                        {row.stateEscalations} ({row.pendingStateAck} pending ack)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Breakdown Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-xs">
              <h3 className="font-extrabold uppercase tracking-wider text-slate-700">By Lifecycle State</h3>
              {Object.entries(data.volume.byLifecycleState).length === 0 ? (
                <p className="text-slate-400">No incident data in filter.</p>
              ) : (
                Object.entries(data.volume.byLifecycleState).map(([k, v]) => (
                  <div key={k} className="flex justify-between border-b border-slate-100 pb-1 last:border-b-0">
                    <span>{formatLifecycleLabel(k)}</span>
                    <span className="font-mono font-bold">{v}</span>
                  </div>
                ))
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-xs">
              <h3 className="font-extrabold uppercase tracking-wider text-slate-700">By Urgency &amp; Category</h3>
              {Object.entries(data.volume.byUrgency).map(([k, v]) => (
                <div key={k} className="flex justify-between border-b border-slate-100 pb-1">
                  <span className="uppercase">{k}</span>
                  <span className="font-mono font-bold">{v}</span>
                </div>
              ))}
              {Object.entries(data.volume.byCategory).slice(0, 5).map(([k, v]) => (
                <div key={k} className="flex justify-between text-slate-600">
                  <span>{k}</span>
                  <span className="font-mono">{v}</span>
                </div>
              ))}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-xs">
              <h3 className="font-extrabold uppercase tracking-wider text-slate-700">Escalations by Category</h3>
              {Object.entries(data.escalations.byCategory).length === 0 ? (
                <p className="text-slate-400">No escalations recorded in range.</p>
              ) : (
                Object.entries(data.escalations.byCategory).map(([k, v]) => (
                  <div key={k} className="flex justify-between border-b border-slate-100 pb-1 last:border-b-0">
                    <span>{formatEscalationCategoryLabel(k)}</span>
                    <span className="font-mono font-bold">{v}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Timing Metrics */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
              <h3 className="font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#0E5AD6]" />
                Response &amp; Resolution Timing Intervals
              </h3>
              <span className="text-slate-500">Missing timestamps explicitly accounted</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">Interval</th>
                    <th className="py-2.5 px-4">Samples</th>
                    <th className="py-2.5 px-4">Missing</th>
                    <th className="py-2.5 px-4">Mean</th>
                    <th className="py-2.5 px-4">Median</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.timingMetrics.map(tm => (
                    <tr key={tm.key}>
                      <td className="py-2.5 px-4">
                        <div className="font-bold text-slate-900">{tm.label}</div>
                        <div className="text-[11px] text-slate-500">{tm.definition}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono font-bold">{tm.sampleCount}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">{tm.missingCount}</td>
                      <td className="py-2.5 px-4 font-mono">
                        {tm.status === 'available' ? formatDurationMs(tm.meanMs) : 'Insufficient data'}
                      </td>
                      <td className="py-2.5 px-4 font-mono">
                        {tm.status === 'available' ? formatDurationMs(tm.medianMs) : 'Insufficient data'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-start gap-2">
            <Info className="w-4 h-4 text-[#0E5AD6] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {Object.entries(data.definitions).map(([k, v]) => (
                <div key={k}>{v}</div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
