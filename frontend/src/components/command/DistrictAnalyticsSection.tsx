'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Download, FileText, Loader2, RefreshCw } from 'lucide-react';
import { useI18n } from '../../context/I18nContext';
import type { City } from '../../types';
import {
  DistrictAnalyticsResponse,
  DistrictPortalService,
  getDistrictBackendUrl as getApiBase
} from '../../services/district/DistrictPortalService';
import {
  formatDurationMs,
  formatJurisdictionTypeLabel,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../city/cityStatusFormatters';

interface DistrictAnalyticsSectionProps {
  token: string | null;
  districtId?: string | null;
  districtName: string;
  cities: City[];
  refreshKey?: number;
}

export function DistrictAnalyticsSection({
  token,
  districtId,
  districtName,
  cities,
  refreshKey = 0
}: DistrictAnalyticsSectionProps) {
  const { t } = useI18n();
  const [cityFilterId, setCityFilterId] = useState<string>('all');
  const [urgency, setUrgency] = useState<string>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [search, setSearch] = useState<string>('');

  const [analytics, setAnalytics] = useState<DistrictAnalyticsResponse | null>(null);
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAnalyticsAndHistory = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      try {
        const fromTs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : undefined;
        const toTs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : undefined;
        const validFrom = fromTs && Number.isFinite(fromTs) ? fromTs : undefined;
        const validTo = toTs && Number.isFinite(toTs) ? toTs : undefined;

        const [anRes, histRes] = await Promise.all([
          DistrictPortalService.fetchAnalytics(
            token,
            { districtId, cityFilterId, fromTs: validFrom, toTs: validTo, urgency },
            signal
          ),
          DistrictPortalService.fetchLiveIncidents(
            token,
            {
              districtId,
              view: 'all',
              cityFilterId,
              urgency,
              search,
              fromTs: validFrom,
              toTs: validTo,
              sort: 'newest',
              page: 1,
              pageSize: 30
            },
            signal
          )
        ]);
        if (signal?.aborted) return;
        setAnalytics(anRes);
        setHistoryItems(histRes.items || []);
        setErrorMsg(null);
      } catch (err: any) {
        if (!signal?.aborted) setErrorMsg(err?.message || 'Failed to compute district analytics.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, districtId, cityFilterId, urgency, fromDate, toDate, search]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadAnalyticsAndHistory(controller.signal);
    return () => controller.abort();
  }, [loadAnalyticsAndHistory, refreshKey]);

  const handleExportCsv = async () => {
    if (!token) return;
    setExporting(true);
    try {
      const fromTs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : undefined;
      const toTs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : undefined;
      const csv = await DistrictPortalService.exportHistoryCsv(token, {
        districtId,
        view: 'all',
        cityFilterId,
        urgency,
        search,
        fromTs: fromTs && Number.isFinite(fromTs) ? fromTs : undefined,
        toTs: toTs && Number.isFinite(toTs) ? toTs : undefined
      });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hero-district-history-${districtId || 'district'}-${Date.now()}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to export district CSV.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async () => {
    if (!token) return;
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (districtId) params.set('districtId', districtId);
      if (cityFilterId && cityFilterId !== 'all') params.set('cityId', cityFilterId);
      const fromTs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : undefined;
      const toTs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : undefined;
      if (fromTs && Number.isFinite(fromTs)) params.set('fromTs', String(fromTs));
      if (toTs && Number.isFinite(toTs)) params.set('toTs', String(toTs));
      const res = await fetch(`${getApiBase()}/api/district/reports/after-action.pdf?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to generate After-Action PDF.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hero-after-action-district-${districtId || 'district'}-${Date.now()}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to export district PDF.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#1557A6]" />
              District History &amp; Operational Analytics — {districtName}
            </h2>
            <p className="text-xs text-slate-500">
              Authoritative timestamp metrics scoped strictly to your authenticated District. Merged duplicates and completed assignments are counted separately from resolved operational incidents.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={exporting}
              className="px-3 py-1.5 rounded-xl bg-[#0B2A5B] hover:bg-[#1557A6] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              {exporting ? 'Generating...' : t.common.afterActionPdf}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exporting}
              className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? 'Exporting...' : 'Export CSV'}
            </button>
            <button
              type="button"
              onClick={() => loadAnalyticsAndHistory()}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <select
            value={cityFilterId}
            onChange={e => setCityFilterId(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
          >
            <option value="all">All Jurisdictions</option>
            {cities.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.jurisdictionType})
              </option>
            ))}
            <option value="unmapped">Unmapped / Rural</option>
          </select>

          <select
            value={urgency}
            onChange={e => setUrgency(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
          >
            <option value="all">All Urgencies</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={e => setFromDate(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            title="Start Date"
          />

          <input
            type="date"
            value={toDate}
            onChange={e => setToDate(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            title="End Date"
          />

          <input
            type="text"
            placeholder="Filter history search..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
          />
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">{errorMsg}</div>
      )}

      {loading && !analytics ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Computing District metrics...
        </div>
      ) : analytics ? (
        <>
          {/* Summary KPI Row */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Operational Incidents</div>
              <div className="text-2xl font-black text-slate-900 mt-1">
                {analytics.volume.totalOperationalIncidents}
              </div>
              <div className="text-[10px] text-slate-500">
                Merged out separately: {analytics.volume.mergedOutIncidents}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Resolved / Closed</div>
              <div className="text-2xl font-black text-emerald-700 mt-1">
                {analytics.resolution.resolved} / {analytics.resolution.closed}
              </div>
              <div className="text-[10px] text-slate-500">
                Unresolved active: {analytics.resolution.unresolved}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Dispatch Coverage</div>
              <div className="text-2xl font-black text-sky-800 mt-1">
                {analytics.response.incidentsWithAssignments}
              </div>
              <div className="text-[10px] text-slate-500">
                {analytics.response.totalAssignments} assignments ({analytics.response.completedAssignments} completed)
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Escalations</div>
              <div className="text-2xl font-black text-indigo-800 mt-1">{analytics.escalations.submitted}</div>
              <div className="text-[10px] text-slate-500">
                City→Dist: {analytics.escalations.cityToDistrictTotal} • Dist→State: {analytics.escalations.districtToStateTotal}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">Cross-City Coordination</div>
              <div className="text-2xl font-black text-slate-900 mt-1">
                {analytics.coordinationSummary.coordinationActionsCount}
              </div>
              <div className="text-[10px] text-slate-500">
                Mutual-aid assignments: {analytics.coordinationSummary.crossJurisdictionAssignmentsCount}
              </div>
            </div>
          </div>

          {/* Jurisdiction Breakdown */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs">
            <div className="font-black text-slate-900">Jurisdiction-Wise Breakdown</div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 font-black">
                  <tr>
                    <th className="py-2 px-3">Jurisdiction</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3 text-right">Operational</th>
                    <th className="py-2 px-3 text-right">Critical Active</th>
                    <th className="py-2 px-3 text-right">Unresolved</th>
                    <th className="py-2 px-3 text-right">Resolved/Closed</th>
                    <th className="py-2 px-3 text-right">Merged Out</th>
                    <th className="py-2 px-3 text-right">Escalations (City / State)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {analytics.jurisdictionBreakdown.map(j => (
                    <tr key={j.cityId}>
                      <td className="py-2 px-3 font-bold text-slate-900">{j.name}</td>
                      <td className="py-2 px-3 text-slate-600">{formatJurisdictionTypeLabel(j.jurisdictionType)}</td>
                      <td className="py-2 px-3 text-right font-mono">{j.totalOperationalIncidents}</td>
                      <td className="py-2 px-3 text-right font-mono text-red-600">{j.criticalActive}</td>
                      <td className="py-2 px-3 text-right font-mono">{j.unresolved}</td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-700">{j.resolvedOrClosed}</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-500">{j.mergedOut}</td>
                      <td className="py-2 px-3 text-right font-mono">
                        {j.cityEscalations} / {j.stateEscalations}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Honest Response & Resolution Timing Metrics */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs">
            <div className="font-black text-slate-900">Response &amp; Resolution Timing (Measured Samples Only)</div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {analytics.timingMetrics.map(tm => (
                <div key={tm.key} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="font-bold text-slate-800">{tm.label}</div>
                  {tm.status === 'available' ? (
                    <div className="text-sm font-black text-[#0B2348]">
                      Median: {formatDurationMs(tm.medianMs)} • Mean: {formatDurationMs(tm.meanMs)}
                    </div>
                  ) : (
                    <div className="text-xs font-bold text-slate-500 italic">Insufficient timestamp data</div>
                  )}
                  <div className="text-[10px] text-slate-500">
                    Samples: {tm.sampleCount} • Missing timestamps: {tm.missingCount}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Historical Incident Log */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs">
            <div className="font-black text-slate-900">District Incident History ({historyItems.length} recent shown)</div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 font-black">
                  <tr>
                    <th className="py-2 px-3">Ref</th>
                    <th className="py-2 px-3">Title &amp; Category</th>
                    <th className="py-2 px-3">Urgency</th>
                    <th className="py-2 px-3">Lifecycle State</th>
                    <th className="py-2 px-3">Jurisdiction</th>
                    <th className="py-2 px-3">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {historyItems.map((h: any) => (
                    <tr key={h.id}>
                      <td className="py-2 px-3 font-mono font-bold text-[#0B2348]">{h.referenceNumber}</td>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-900">{h.title}</div>
                        <div className="text-[10px] text-slate-500">{h.category || 'uncategorized'}</div>
                      </td>
                      <td className="py-2 px-3">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] ${urgencyBadgeClass(h.urgency)}`}>
                          {h.urgency}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-semibold">{formatLifecycleLabel(h.lifecycleState)}</td>
                      <td className="py-2 px-3">{h.cityName || 'Unmapped / Rural'}</td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-500">{formatTimestamp(h.timestamp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
