'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Building2,
  Clock,
  Download,
  Eye,
  GraduationCap,
  Info,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  X
} from 'lucide-react';
import type { DistrictSummary } from '../../types';
import {
  StateAnalyticsResponse,
  StateCommandSummaryResponse,
  StateDistrictDetailResponse,
  StateDistrictOversightSummary,
  StatePortalService
} from '../../services/state/StatePortalService';
import {
  escalationBadgeClass,
  formatDurationMs,
  formatEscalationCategoryLabel,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../city/cityStatusFormatters';

interface StateDistrictCommandIntelligenceSectionProps {
  token: string | null;
  districts: DistrictSummary[];
  commandSummary: StateCommandSummaryResponse | null;
  selectedDistrictId: string | null;
  onSelectDistrictId: (id: string | null) => void;
  onExportBundle: (district: DistrictSummary) => Promise<void> | void;
  exportingDistrictId: string | null;
  onOpenEscalations: () => void;
  onRefreshState: () => Promise<void> | void;
  refreshKey?: number;
}

export function StateDistrictCommandIntelligenceSection({
  token,
  districts,
  commandSummary,
  selectedDistrictId,
  onSelectDistrictId,
  onExportBundle,
  exportingDistrictId,
  onOpenEscalations,
  onRefreshState,
  refreshKey = 0
}: StateDistrictCommandIntelligenceSectionProps) {
  // Directory filters
  const [dirSearch, setDirSearch] = useState<string>('');
  const [dirStatusFilter, setDirStatusFilter] = useState<'all' | 'normal' | 'elevated' | 'high'>('all');

  // Intelligence filters
  const [intelScope, setIntelScope] = useState<'statewide' | 'selected'>('statewide');
  const [windowPreset, setWindowPreset] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [urgency, setUrgency] = useState<string>('all');
  const [compSortKey, setCompSortKey] = useState<'incidents' | 'critical' | 'escalations' | 'name'>('incidents');

  // Statewide & scoped analytics
  const [statewideAnalytics, setStatewideAnalytics] = useState<StateAnalyticsResponse | null>(null);
  const [scopedAnalytics, setScopedAnalytics] = useState<StateAnalyticsResponse | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState<boolean>(true);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Selected district detail
  const [detail, setDetail] = useState<StateDistrictDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Read-only incident modal
  const [inspectedIncident, setInspectedIncident] = useState<any | null>(null);

  const districtSummaries: StateDistrictOversightSummary[] = useMemo(() => {
    if (commandSummary?.districtSummaries && commandSummary.districtSummaries.length > 0) {
      return commandSummary.districtSummaries;
    }
    return districts.map(dist => ({
      districtId: dist.id,
      districtCode: dist.code,
      districtName: dist.name,
      status: dist.status,
      cityCount: 0,
      totalStations: 0,
      mappedStations: 0,
      unmappedStations: 0,
      activeIncidents: dist.activeIncidents,
      criticalIncidents: dist.p1Count,
      awaitingVerification: 0,
      awaitingResponse: 0,
      resolvedOrClosed: 0,
      mergedOut: 0,
      activeStateEscalations: 0,
      unacknowledgedStateEscalations: 0,
      activeCityEscalations: 0,
      officerCounts: {
        total: dist.totalOfficers,
        available: dist.onlineOfficers,
        busy: 0,
        unavailable: Math.max(0, dist.totalOfficers - dist.onlineOfficers),
        unknown: 0
      },
      pressureLevel: dist.p1Count > 0 ? 'high' : dist.activeIncidents > 0 ? 'elevated' : 'normal'
    }));
  }, [commandSummary, districts]);

  const filteredDirectory = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return districtSummaries.filter(d => {
      if (dirStatusFilter !== 'all' && d.pressureLevel !== dirStatusFilter) return false;
      if (!q) return true;
      return (
        d.districtName.toLowerCase().includes(q) ||
        d.districtCode.toLowerCase().includes(q) ||
        d.districtId.toLowerCase().includes(q)
      );
    });
  }, [districtSummaries, dirSearch, dirStatusFilter]);

  const effectiveIntelDistrictId =
    intelScope === 'selected' && selectedDistrictId ? selectedDistrictId : 'all';

  const loadAnalytics = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoadingAnalytics(true);
      try {
        const now = Date.now();
        const days = windowPreset === '7d' ? 7 : windowPreset === '30d' ? 30 : windowPreset === '90d' ? 90 : null;
        const fromTs = days ? now - days * 86_400_000 : undefined;

        const [stateRes, scopedRes] = await Promise.all([
          StatePortalService.fetchStateAnalytics(token, { districtId: 'all', fromTs, urgency }, signal),
          effectiveIntelDistrictId !== 'all'
            ? StatePortalService.fetchStateAnalytics(token, { districtId: effectiveIntelDistrictId, fromTs, urgency }, signal)
            : Promise.resolve(null)
        ]);
        if (signal?.aborted) return;
        setStatewideAnalytics(stateRes);
        setScopedAnalytics(scopedRes || stateRes);
        setAnalyticsError(null);
      } catch (err) {
        if (!signal?.aborted) {
          setAnalyticsError(err instanceof Error ? err.message : 'Failed to load incident intelligence.');
        }
      } finally {
        if (!signal?.aborted) setLoadingAnalytics(false);
      }
    },
    [token, effectiveIntelDistrictId, windowPreset, urgency]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadAnalytics(ctrl.signal);
    return () => ctrl.abort();
  }, [loadAnalytics, refreshKey]);

  useEffect(() => {
    if (!token || !selectedDistrictId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    const ctrl = new AbortController();
    setLoadingDetail(true);
    setDetailError(null);
    StatePortalService.fetchDistrictDetail(token, selectedDistrictId, ctrl.signal)
      .then(res => {
        if (!ctrl.signal.aborted) setDetail(res);
      })
      .catch(err => {
        if (!ctrl.signal.aborted) {
          setDetailError(err instanceof Error ? err.message : 'Failed to load district operational overview.');
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingDetail(false);
      });
    return () => ctrl.abort();
  }, [token, selectedDistrictId, refreshKey]);

  const handleSelectDistrict = (id: string | null) => {
    onSelectDistrictId(id);
    if (id) {
      setIntelScope('selected');
    } else {
      setIntelScope('statewide');
    }
  };

  const handleResetFilters = () => {
    setDirSearch('');
    setDirStatusFilter('all');
    setWindowPreset('30d');
    setUrgency('all');
    setIntelScope('statewide');
    onSelectDistrictId(null);
  };

  const activeData = scopedAnalytics || statewideAnalytics;
  const sortedComparison = useMemo(() => {
    const rows = [...(statewideAnalytics?.districtBreakdown || [])];
    rows.sort((a, b) => {
      if (compSortKey === 'name') return a.districtName.localeCompare(b.districtName);
      if (compSortKey === 'critical') return b.criticalActive - a.criticalActive;
      if (compSortKey === 'escalations') return b.stateEscalations - a.stateEscalations;
      return b.totalOperationalIncidents - a.totalOperationalIncidents;
    });
    return rows;
  }, [statewideAnalytics, compSortKey]);

  const selectedSummary = useMemo(
    () => districtSummaries.find(d => d.districtId === selectedDistrictId) || null,
    [districtSummaries, selectedDistrictId]
  );

  const statewideActiveCount = useMemo(
    () => districtSummaries.reduce((sum, d) => sum + (d.activeIncidents || 0), 0),
    [districtSummaries]
  );
  const statewideCriticalCount = useMemo(
    () => districtSummaries.reduce((sum, d) => sum + (d.criticalIncidents || 0), 0),
    [districtSummaries]
  );

  return (
    <div className="space-y-5">
      {/* SECTION A — PAGE HEADER */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shadow-xs">
        <div>
          <h1 className="text-base sm:text-lg font-black uppercase tracking-tight text-[#0B1C3D] flex items-center gap-2">
            <Eye className="w-5 h-5 text-[#0E5AD6]" />
            DISTRICT COMMAND &amp; INTELLIGENCE
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Statewide district oversight, operational visibility and incident intelligence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {statewideAnalytics?.generatedAt && (
            <span className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-600">
              Updated {formatTimestamp(statewideAnalytics.generatedAt)}
            </span>
          )}
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Filters
          </button>
          <button
            type="button"
            onClick={() => {
              void onRefreshState();
              void loadAnalytics();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B1C3D] text-white font-bold hover:bg-[#142A54] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* SECTION B — STATEWIDE OVERVIEW KPI ROW */}
      <section aria-label="Statewide Operational Overview" className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-slate-500">Total Districts</div>
          <div className="text-2xl font-black text-[#0B1C3D] mt-1">{districts.length}</div>
          <div className="text-[11px] text-slate-500">Andhra Pradesh hubs</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-slate-500">Active Operational</div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {commandSummary?.overview.activeIncidents ?? statewideActiveCount}
          </div>
          <div className="text-[11px] text-slate-500">
            {statewideAnalytics ? `${statewideAnalytics.volume.totalOperationalIncidents} in window` : 'Live statewide'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-slate-500">Critical Active</div>
          <div className="text-2xl font-black text-red-700 mt-1">
            {commandSummary?.overview.criticalIncidents ?? statewideCriticalCount}
          </div>
          <div className="text-[11px] text-slate-500">P1 / critical urgency</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-slate-500">Unresolved Incidents</div>
          <div className="text-2xl font-black text-amber-800 mt-1">
            {statewideAnalytics ? statewideAnalytics.resolution.unresolved : '—'}
          </div>
          <div className="text-[11px] text-slate-500">Excludes merged-out</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-slate-500">State Escalations</div>
          <div className="text-2xl font-black text-amber-700 mt-1">
            {statewideAnalytics
              ? statewideAnalytics.escalations.submitted
              : commandSummary?.overview.activeStateEscalations ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">
            {statewideAnalytics
              ? `${statewideAnalytics.escalations.awaitingResponse} pending ack`
              : `${commandSummary?.overview.unacknowledgedStateEscalations ?? 0} pending ack`}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase text-slate-500">Resolved / Closed</div>
          <div className="text-2xl font-black text-emerald-800 mt-1">
            {statewideAnalytics
              ? statewideAnalytics.resolution.resolved + statewideAnalytics.resolution.closed
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500">
            {statewideAnalytics ? `${statewideAnalytics.resolution.mergedOut} merged excluded` : 'Verified outcomes'}
          </div>
        </div>
      </section>

      {/* SECTION C + D — DISTRICT DIRECTORY + SELECTED DISTRICT OPERATIONAL OVERVIEW */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* SECTION C — DISTRICT DIRECTORY */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="p-3.5 border-b border-slate-200 bg-slate-50 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0B1C3D]">
                District Directory ({filteredDirectory.length})
              </h2>
              <button
                type="button"
                onClick={() => handleSelectDistrict(null)}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                  selectedDistrictId === null
                    ? 'bg-[#0E5AD6] text-white border-[#0E5AD6]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                All Districts
              </button>
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={dirSearch}
                  onChange={e => setDirSearch(e.target.value)}
                  placeholder="Search district or code..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <select
                value={dirStatusFilter}
                onChange={e => setDirStatusFilter(e.target.value as any)}
                className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Status</option>
                <option value="normal">Normal</option>
                <option value="elevated">Elevated</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
            {filteredDirectory.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No districts match the current search or status filter.
              </div>
            ) : (
              filteredDirectory.map(d => {
                const selected = d.districtId === selectedDistrictId;
                return (
                  <button
                    key={d.districtId}
                    type="button"
                    onClick={() => handleSelectDistrict(d.districtId)}
                    className={`w-full p-3.5 text-left transition cursor-pointer ${
                      selected ? 'bg-[#EAF2FC] border-l-4 border-l-[#0E5AD6]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        {d.districtName}{' '}
                        <span className="font-mono text-[11px] text-slate-500">({d.districtCode})</span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                          d.pressureLevel === 'high'
                            ? 'bg-red-50 border-red-300 text-red-800'
                            : d.pressureLevel === 'elevated'
                              ? 'bg-amber-50 border-amber-300 text-amber-800'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        }`}
                      >
                        {d.pressureLevel}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600 flex flex-wrap gap-2">
                      <span>{d.activeIncidents} active</span>
                      <span>• {d.criticalIncidents} critical</span>
                      <span>• {d.activeStateEscalations} esc</span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      {d.cityCount} jurisdictions • {d.mappedStations}/{d.totalStations} stations mapped
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* SECTION D — SELECTED DISTRICT OPERATIONAL OVERVIEW */}
        <section className="lg:col-span-8 space-y-4">
          {!selectedDistrictId ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-sm font-extrabold uppercase tracking-tight text-[#0B1C3D]">
                    Statewide Operational Context (All Districts)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select any district in the directory on the left to inspect its jurisdictions, station mapping, offline node pack, recent incidents, and escalations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenEscalations}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-xs font-bold text-amber-900 hover:bg-amber-100 shrink-0 cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Open State Escalations ({commandSummary?.overview.activeStateEscalations ?? 0})
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Jurisdictions</div>
                  <div className="text-lg font-black text-slate-900 mt-0.5">
                    {commandSummary?.overview.totalCities ?? 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Stations Mapped</div>
                  <div className="text-lg font-black text-emerald-800 mt-0.5">
                    {commandSummary?.overview.mappedStations ?? 0} / {commandSummary?.overview.totalStations ?? 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Awaiting Response</div>
                  <div className="text-lg font-black text-amber-800 mt-0.5">
                    {commandSummary?.overview.awaitingResponse ?? 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">State Oversight</div>
                  <div className="text-sm font-bold text-sky-900 mt-1">Read-Only Mode</div>
                </div>
              </div>
            </div>
          ) : loadingDetail ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
              Loading read-only District oversight snapshot...
            </div>
          ) : detailError ? (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-5 text-xs text-red-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{detailError}</span>
            </div>
          ) : !detail ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
              No detail available for this district.
            </div>
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Eye className="w-4 h-4 text-[#0E5AD6]" />
                    <h2 className="text-base font-extrabold text-[#0B1C3D]">{detail.district.name}</h2>
                    <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[11px] text-slate-700">
                      {detail.district.code} ({detail.district.id})
                    </span>
                    <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-[10px] font-bold text-sky-900 uppercase">
                      Read-Only State Oversight
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Operational dispatch remains inside District/City/Station portals. Stations mapped: {detail.stationSummary.mapped} of {detail.stationSummary.total} ({detail.stationSummary.unmapped} unmapped preserved).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={exportingDistrictId === detail.district.id}
                  onClick={() => {
                    const matched = districts.find(d => d.id === detail.district.id) || detail.district;
                    void onExportBundle(matched);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600" />
                  {exportingDistrictId === detail.district.id ? 'Exporting...' : 'Offline Node Pack'}
                </button>
              </div>

              {/* District Quick KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Active / Critical</div>
                  <div className="text-lg font-black text-slate-900 mt-0.5">
                    {selectedSummary?.activeIncidents ?? detail.incidents.length}{' '}
                    <span className="text-xs font-bold text-red-700">
                      ({selectedSummary?.criticalIncidents ?? 0} crit)
                    </span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Jurisdictions</div>
                  <div className="text-lg font-black text-slate-900 mt-0.5">{detail.cities.length}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Stations Mapped</div>
                  <div className="text-lg font-black text-emerald-800 mt-0.5">
                    {detail.stationSummary.mapped} / {detail.stationSummary.total}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Escalations</div>
                  <div className="text-lg font-black text-amber-800 mt-0.5">{detail.escalations.length}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-xs">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                    Cities &amp; Campus Jurisdictions ({detail.cities.length})
                  </h3>
                  {detail.cities.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No city/campus jurisdictions registered under this district yet.
                    </p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {detail.cities.map(c => (
                        <div key={c.id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {c.jurisdictionType === 'campus' ? (
                              <GraduationCap className="w-4 h-4 text-indigo-600" />
                            ) : (
                              <Building2 className="w-4 h-4 text-sky-700" />
                            )}
                            <div>
                              <div className="font-bold text-slate-900">{c.name}</div>
                              <div className="font-mono text-[10px] text-slate-500">{c.id} • {c.jurisdictionType}</div>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-[10px] font-bold uppercase">
                            {c.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-xs">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                    District Response Timings
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    {detail.analytics.timingMetrics.slice(0, 4).map(tm => (
                      <div key={tm.key} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-b-0">
                        <span className="text-slate-700 truncate pr-2">{tm.label}</span>
                        <span className="font-mono text-[11px] font-semibold text-slate-900 shrink-0">
                          {tm.status === 'available'
                            ? `${formatDurationMs(tm.medianMs)} med (N=${tm.sampleCount})`
                            : `Unavailable (${tm.missingCount} missing)`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Escalation Visibility */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                    District Escalation Summary ({detail.escalations.length})
                  </h3>
                  <button
                    type="button"
                    onClick={onOpenEscalations}
                    className="text-[11px] font-bold text-[#0E5AD6] hover:underline cursor-pointer"
                  >
                    Open State Escalations →
                  </button>
                </div>
                {detail.escalations.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">No escalations recorded in this district.</div>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {detail.escalations.slice(0, 6).map(esc => (
                      <div key={esc.id} className="p-3.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono text-[10px] uppercase">
                              {esc.authorityLevel === 'state' ? 'District -> State' : 'City -> District'}
                            </span>
                            <span className={`px-2 py-0.5 rounded border text-[10px] ${escalationBadgeClass(esc.status)}`}>
                              {formatEscalationStatusLabel(esc.status)}
                            </span>
                            <span className="font-semibold text-slate-900">
                              {formatEscalationCategoryLabel(esc.category)}
                            </span>
                          </div>
                          <div className="text-slate-700 mt-1">{esc.reason}</div>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {formatTimestamp(esc.submittedAt)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Operational Incidents */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-sky-700" />
                    Recent Operational Incidents ({detail.incidents.length})
                  </h3>
                </div>
                {detail.incidents.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">No incidents recorded in this district.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                        <tr>
                          <th className="py-2 px-3">Ref</th>
                          <th className="py-2 px-3">Title &amp; Jurisdiction</th>
                          <th className="py-2 px-3">Urgency</th>
                          <th className="py-2 px-3">Verification</th>
                          <th className="py-2 px-3">Lifecycle</th>
                          <th className="py-2 px-3">Created</th>
                          <th className="py-2 px-3">Inspect</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detail.incidents.slice(0, 12).map((inc: any) => (
                          <tr key={inc.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono font-bold text-slate-800">{inc.referenceNumber}</td>
                            <td className="py-2 px-3">
                              <div className="font-semibold text-slate-900">{inc.title}</div>
                              <div className="text-[11px] text-slate-500">
                                {inc.cityName || 'District HQ'} • {inc.policeStationName || 'Unmapped station'}
                              </div>
                            </td>
                            <td className="py-2 px-3">
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] uppercase ${urgencyBadgeClass(inc.urgency)}`}>
                                {inc.urgency}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                              {inc.verificationStatus || 'pending'}
                            </td>
                            <td className="py-2 px-3">{formatLifecycleLabel(inc.lifecycleState)}</td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                              {formatTimestamp(inc.timestamp)}
                            </td>
                            <td className="py-2 px-3">
                              <button
                                type="button"
                                onClick={() => setInspectedIncident(inc)}
                                className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Details
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* SECTION E — INCIDENT INTELLIGENCE & ANALYTICS */}
      <section className="space-y-4 pt-2 border-t border-slate-200">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shadow-xs">
          <div>
            <h2 className="text-sm font-extrabold uppercase tracking-tight text-[#0B1C3D] flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#0E5AD6]" />
              Incident Intelligence &amp; Performance Analytics
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {effectiveIntelDistrictId === 'all'
                ? 'Showing Statewide Intelligence across all districts.'
                : `Filtered to ${selectedSummary?.districtName || selectedDistrictId}. Switch scope anytime without leaving the workspace.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setIntelScope('statewide')}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                  intelScope === 'statewide' ? 'bg-white text-[#0E5AD6] shadow-xs' : 'text-slate-600'
                }`}
              >
                Statewide
              </button>
              <button
                type="button"
                disabled={!selectedDistrictId}
                onClick={() => setIntelScope('selected')}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer disabled:opacity-40 ${
                  intelScope === 'selected' && selectedDistrictId
                    ? 'bg-white text-[#0E5AD6] shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {selectedSummary ? selectedSummary.districtCode : 'Selected District'}
              </button>
            </div>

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
          </div>
        </div>

        {analyticsError && (
          <div className="px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{analyticsError}</span>
          </div>
        )}

        {loadingAnalytics || !activeData ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
            Calculating operational intelligence...
          </div>
        ) : (
          <>
            {/* E2. Incident KPI Breakdown */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-slate-500">Operational Incidents</div>
                <div className="text-2xl font-black text-slate-900 mt-1">{activeData.volume.totalOperationalIncidents}</div>
                <div className="text-[11px] text-slate-500">Excludes {activeData.resolution.mergedOut} merged-out</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-slate-500">Verified / Confirmed</div>
                <div className="text-2xl font-black text-emerald-800 mt-1">{activeData.verification.verifiedConfirmed}</div>
                <div className="text-[11px] text-slate-500">{activeData.verification.pendingVerification} awaiting review</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-slate-500">Dispatch Assignments</div>
                <div className="text-2xl font-black text-sky-800 mt-1">{activeData.response.totalAssignments}</div>
                <div className="text-[11px] text-slate-500">
                  {activeData.response.completedAssignments} completed (assignments only)
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-slate-500">Escalations Total</div>
                <div className="text-2xl font-black text-amber-800 mt-1">{activeData.escalations.submitted}</div>
                <div className="text-[11px] text-slate-500">
                  {activeData.escalations.acknowledged} ack • {activeData.escalations.awaitingResponse} pending
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase text-slate-500">Resolved &amp; Closed</div>
                <div className="text-2xl font-black text-[#0B1C3D] mt-1">
                  {activeData.resolution.resolved + activeData.resolution.closed}
                </div>
                <div className="text-[11px] text-slate-500">{activeData.resolution.unresolved} unresolved active</div>
              </div>
            </div>

            {/* E3. District Comparison Table */}
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
                <h3 className="font-extrabold uppercase tracking-wider text-slate-800">
                  District Comparison Breakdown
                </h3>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500">Sort by:</span>
                  <select
                    value={compSortKey}
                    onChange={e => setCompSortKey(e.target.value as any)}
                    className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px]"
                  >
                    <option value="incidents">Operational Cases</option>
                    <option value="critical">Critical Active</option>
                    <option value="escalations">State Escalations</option>
                    <option value="name">District Name</option>
                  </select>
                </div>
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
                    {sortedComparison.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-500">
                          No district comparison data for the selected filters.
                        </td>
                      </tr>
                    ) : (
                      sortedComparison.map(row => (
                        <tr
                          key={row.districtId}
                          onClick={() => handleSelectDistrict(row.districtId)}
                          className={`hover:bg-slate-50 cursor-pointer ${
                            row.districtId === selectedDistrictId ? 'bg-[#EAF2FC]' : ''
                          }`}
                        >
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
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* E4. Response Timing & Breakdowns */}
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                <h3 className="font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#0E5AD6]" />
                  Response &amp; Resolution Timing Intervals
                </h3>
                <span className="text-slate-500">Real backend timestamps only</span>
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
                    {activeData.timingMetrics.map(tm => (
                      <tr key={tm.key}>
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-slate-900">{tm.label}</div>
                          <div className="text-[11px] text-slate-500">{tm.definition}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono font-bold">{tm.sampleCount}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-500">{tm.missingCount}</td>
                        <td className="py-2.5 px-4 font-mono">
                          {tm.status === 'available' ? formatDurationMs(tm.meanMs) : 'Unavailable'}
                        </td>
                        <td className="py-2.5 px-4 font-mono">
                          {tm.status === 'available' ? formatDurationMs(tm.medianMs) : 'Unavailable'}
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
                {Object.entries(activeData.definitions).map(([k, v]) => (
                  <div key={k}>{v}</div>
                ))}
              </div>
            </div>
          </>
        )}
      </section>

      {/* Read-Only Incident Detail Modal */}
      {inspectedIncident && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-5 space-y-3 shadow-xl text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-mono text-[11px] font-bold text-[#0E5AD6]">
                  {inspectedIncident.referenceNumber || inspectedIncident.id}
                </div>
                <h3 className="text-sm font-black text-[#0B1C3D] mt-0.5">{inspectedIncident.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedIncident(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <span className="text-slate-500">Jurisdiction:</span>{' '}
                <span className="font-bold text-slate-900">{inspectedIncident.cityName || 'District HQ'}</span>
              </div>
              <div>
                <span className="text-slate-500">Station:</span>{' '}
                <span className="font-bold text-slate-900">{inspectedIncident.policeStationName || 'Unmapped'}</span>
              </div>
              <div>
                <span className="text-slate-500">Lifecycle:</span>{' '}
                <span className="font-bold text-slate-900">{formatLifecycleLabel(inspectedIncident.lifecycleState)}</span>
              </div>
              <div>
                <span className="text-slate-500">Created:</span>{' '}
                <span className="font-mono">{formatTimestamp(inspectedIncident.timestamp)}</span>
              </div>
              {inspectedIncident.locationLat != null && inspectedIncident.locationLng != null && (
                <div className="col-span-2 flex items-center gap-1 font-mono text-slate-700">
                  <MapPin className="w-3.5 h-3.5 text-[#0E5AD6]" />
                  {Number(inspectedIncident.locationLat).toFixed(5)}, {Number(inspectedIncident.locationLng).toFixed(5)}
                </div>
              )}
            </div>
            <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">
              {inspectedIncident.description || 'No narrative recorded.'}
            </p>
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setInspectedIncident(null)}
                className="px-3.5 py-1.5 rounded-lg bg-[#0B1C3D] text-white font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
