'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Download,
  Eye,
  GraduationCap,
  Shield,
  ShieldAlert
} from 'lucide-react';
import type { DistrictSummary } from '../../types';
import {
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

interface StateDistrictOversightSectionProps {
  token: string | null;
  districts: DistrictSummary[];
  districtSummaries: StateDistrictOversightSummary[];
  selectedDistrictId: string | null;
  onSelectDistrictId: (id: string) => void;
  onExportBundle: (district: DistrictSummary) => Promise<void> | void;
  exportingDistrictId: string | null;
}

export function StateDistrictOversightSection({
  token,
  districts,
  districtSummaries,
  selectedDistrictId,
  onSelectDistrictId,
  onExportBundle,
  exportingDistrictId
}: StateDistrictOversightSectionProps) {
  const effectiveDistrictId = selectedDistrictId || districtSummaries[0]?.districtId || districts[0]?.id || null;
  const [detail, setDetail] = useState<StateDistrictDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !effectiveDistrictId) {
      setDetail(null);
      return;
    }
    const ctrl = new AbortController();
    setLoadingDetail(true);
    setDetailError(null);
    StatePortalService.fetchDistrictDetail(token, effectiveDistrictId, ctrl.signal)
      .then(res => {
        if (!ctrl.signal.aborted) setDetail(res);
      })
      .catch(err => {
        if (!ctrl.signal.aborted) {
          setDetailError(err instanceof Error ? err.message : 'Failed to load District oversight details.');
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingDetail(false);
      });
    return () => ctrl.abort();
  }, [token, effectiveDistrictId]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: District Directory */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0B1C3D]">
            District Directory ({districtSummaries.length || districts.length})
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Select a district to inspect situational status read-only
          </p>
        </div>

        <div className="divide-y divide-slate-100 max-h-[700px] overflow-y-auto">
          {(districtSummaries.length > 0
            ? districtSummaries
            : districts.map(dist => ({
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
                pressureLevel: dist.p1Count > 0 ? ('high' as const) : dist.activeIncidents > 0 ? ('elevated' as const) : ('normal' as const),
                _fromSupabaseFallback: true
              }))
          ).map(d => {
            const selected = d.districtId === effectiveDistrictId;
            return (
              <button
                key={d.districtId}
                type="button"
                onClick={() => onSelectDistrictId(d.districtId)}
                className={`w-full p-3.5 text-left transition cursor-pointer ${
                  selected ? 'bg-[#EAF2FC] border-l-4 border-l-[#0E5AD6]' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">{d.districtName}</span>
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
                  <span className="font-mono">{d.districtCode}</span>
                  <span>• {d.activeIncidents} active</span>
                  {'_fromSupabaseFallback' in d ? (
                    <span>• {d.officerCounts.available}/{d.officerCounts.total} officers online</span>
                  ) : (
                    <span>• {d.activeStateEscalations} State Esc</span>
                  )}
                </div>
                {'_fromSupabaseFallback' in d ? (
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    Supabase state snapshot • {d.criticalIncidents} P1 critical
                  </div>
                ) : (
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    {d.cityCount} jurisdictions • {d.mappedStations}/{d.totalStations} stations mapped
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right: Read-Only District Oversight Detail */}
      <section className="lg:col-span-8 space-y-4">
        {loadingDetail ? (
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
            Select a district on the left to inspect its operational oversight details.
          </div>
        ) : (
          <>
            {/* Header */}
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
                  Operational dispatch remains inside the District/City portals. Stations mapped: {detail.stationSummary.mapped} of {detail.stationSummary.total} ({detail.stationSummary.unmapped} unmapped preserved).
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

            {/* Jurisdictions & Timing Snapshot */}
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
                  District Performance &amp; Response Timings
                </h3>
                <div className="space-y-1.5 text-xs">
                  {detail.analytics.timingMetrics.slice(0, 4).map(tm => (
                    <div key={tm.key} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-b-0">
                      <span className="text-slate-700 truncate pr-2">{tm.label}</span>
                      <span className="font-mono text-[11px] font-semibold text-slate-900 shrink-0">
                        {tm.status === 'available'
                          ? `${formatDurationMs(tm.medianMs)} med (N=${tm.sampleCount})`
                          : `Insufficient data (${tm.missingCount} missing)`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* District Escalations & Recent Incidents */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                  District Escalations ({detail.escalations.length})
                </h3>
              </div>
              {detail.escalations.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">No escalations recorded in this district.</div>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {detail.escalations.slice(0, 8).map(esc => (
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
                        <th className="py-2 px-3">Lifecycle</th>
                        <th className="py-2 px-3">Created</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.incidents.slice(0, 12).map((inc: any) => (
                        <tr key={inc.id}>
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
                          <td className="py-2 px-3">{formatLifecycleLabel(inc.lifecycleState)}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                            {formatTimestamp(inc.timestamp)}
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
  );
}
