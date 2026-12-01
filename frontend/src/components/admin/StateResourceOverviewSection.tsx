'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Building2, RefreshCw, Shield, Truck, Users } from 'lucide-react';
import type { DistrictFacilitySummary } from '../../types';
import {
  StatePortalService,
  StateResourcesResponse
} from '../../services/state/StatePortalService';

interface StateResourceOverviewSectionProps {
  token: string | null;
  districtFacilityRows: DistrictFacilitySummary[];
  refreshKey?: number;
}

export function StateResourceOverviewSection({
  token,
  districtFacilityRows,
  refreshKey = 0
}: StateResourceOverviewSectionProps) {
  const [resData, setResData] = useState<StateResourcesResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadResources = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      try {
        const res = await StatePortalService.fetchStateResources(token, signal);
        if (signal?.aborted) return;
        setResData(res);
        setErrorMsg(null);
      } catch (err) {
        if (!signal?.aborted) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load statewide resource summary.');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadResources(ctrl.signal);
    return () => ctrl.abort();
  }, [loadResources, refreshKey]);

  const totals = resData?.totals;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
        <div>
          <h2 className="text-sm font-extrabold uppercase tracking-tight text-[#0B1C3D] flex items-center gap-2">
            <Truck className="w-4 h-4 text-[#0E5AD6]" />
            Statewide Resource &amp; Force Availability Overview
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Read-only statewide distribution across districts, police stations (mapped vs unmapped), officers, teams &amp; facilities. Direct dispatch stays in District/City command.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadResources()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Resources
        </button>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Statewide Server-Derived Resource Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center justify-between">
            <span>Field Officers</span>
            <Users className="w-4 h-4 text-sky-700" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {totals ? totals.officersTotal : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {totals
              ? `${totals.officersAvailable} avail • ${totals.officersBusy} busy • ${totals.officersUnavailable} offline • ${totals.officersUnknown} unknown`
              : 'Loading...'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center justify-between">
            <span>Response Teams</span>
            <Shield className="w-4 h-4 text-indigo-700" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {totals ? totals.teamsTotal : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">District &amp; city tactical units</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center justify-between">
            <span>APSAC Police Stations</span>
            <Building2 className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {totals ? totals.stationsTotal : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {totals ? `${totals.stationsMapped} mapped to cities • ${totals.stationsActive} active` : 'Loading...'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[10px] font-bold uppercase text-slate-500">APSAC District Matrix</div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {districtFacilityRows.length || 28}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Districts tracked in facility matrix</div>
        </div>
      </div>

      {/* Provisioned District Resource & Officer Breakdown */}
      {!loading && resData && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              Active District Hubs — Officer Availability &amp; Facilities
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 px-4">District</th>
                  <th className="py-2.5 px-4">Available Officers</th>
                  <th className="py-2.5 px-4">Busy / Offline / Unknown</th>
                  <th className="py-2.5 px-4">Teams</th>
                  <th className="py-2.5 px-4">Stations (Active / Mapped / Total)</th>
                  <th className="py-2.5 px-4">Emergency Facilities</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {resData.districts.map(d => {
                  const policeFac = d.facilitiesByCategory.police?.count || 0;
                  const rescueFac = d.facilitiesByCategory.rescue?.count || 0;
                  const medFac = d.facilitiesByCategory.medical?.count || 0;
                  return (
                    <tr key={d.districtId}>
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {d.districtName} <span className="font-mono text-slate-400">({d.districtCode})</span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-emerald-800 font-bold">
                        {d.officers.available} / {d.officers.total}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        {d.officers.busy} busy • {d.officers.unavailable} offline • {d.officers.unknown} unknown
                      </td>
                      <td className="py-2.5 px-4 font-mono">{d.teamsCount}</td>
                      <td className="py-2.5 px-4 font-mono">
                        {d.stations.active} active / {d.stations.mappedToCities} mapped / {d.stations.total}
                      </td>
                      <td className="py-2.5 px-4 text-[11px] text-slate-600">
                        Police: {policeFac} • Rescue: {rescueFac} • Medical: {medFac}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Existing 28-District APSAC Station & Facilities Matrix (Preserved) */}
      {districtFacilityRows.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              28 Andhra Pradesh Districts — APSAC Station &amp; Facility Coverage Matrix
            </h3>
          </div>
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">District</th>
                  <th className="py-2.5 px-3">Stations</th>
                  <th className="py-2.5 px-3">Police Resources</th>
                  <th className="py-2.5 px-3">CRPF Units</th>
                  <th className="py-2.5 px-3">Rescue Teams</th>
                  <th className="py-2.5 px-3">Hospitals / Beds</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {districtFacilityRows.map(row => (
                  <tr key={row.districtId} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-bold text-[#0B1C3D]">
                      {row.districtName}{' '}
                      <span className="font-mono text-[10px] text-slate-400">({row.districtCode})</span>
                    </td>
                    <td className="py-2 px-3 font-mono font-bold text-slate-700">{row.policeStations}</td>
                    <td className="py-2 px-3 font-mono text-sky-800">
                      {row.policeFacilities} fac ({row.policePersonnel} staff)
                    </td>
                    <td className="py-2 px-3 font-mono text-indigo-800">
                      {row.crpfAvailable}/{row.crpfUnits} ({row.crpfPersonnel} troops)
                    </td>
                    <td className="py-2 px-3 font-mono text-emerald-800">
                      {row.rescueAvailable}/{row.rescueUnits} ({row.rescuePersonnel} rescuers)
                    </td>
                    <td className="py-2 px-3 font-mono text-rose-800">
                      {row.medicalHospitals} hosp • {row.medicalBedsAvailable}/{row.medicalBedsTotal} beds
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
