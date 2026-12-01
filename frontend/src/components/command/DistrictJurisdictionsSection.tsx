'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Eye,
  GraduationCap,
  Loader2,
  MapPin,
  Shield,
  Users
} from 'lucide-react';
import {
  DistrictJurisdictionDetailResponse,
  DistrictOverviewResponse,
  DistrictPortalService,
  DistrictResourceDirectoryResponse
} from '../../services/district/DistrictPortalService';
import {
  availabilityBadgeClass,
  CAMPUS_TEST_WORKSPACE_LABEL,
  formatJurisdictionTypeLabel,
  formatLifecycleLabel,
  formatTimestamp,
  isCampusTestWorkspace,
  urgencyBadgeClass
} from '../city/cityStatusFormatters';

interface DistrictJurisdictionsSectionProps {
  token: string | null;
  districtId?: string | null;
  overviewData: DistrictOverviewResponse | null;
  resourcesData: DistrictResourceDirectoryResponse | null;
  selectedCityId: string | null;
  onSelectCityId: (cityId: string | null) => void;
}

export function DistrictJurisdictionsSection({
  token,
  districtId,
  overviewData,
  resourcesData,
  selectedCityId,
  onSelectCityId
}: DistrictJurisdictionsSectionProps) {
  const [detail, setDetail] = useState<DistrictJurisdictionDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const jurisdictions = overviewData?.jurisdictionSummaries || [];
  const allStations = resourcesData?.stations || [];
  const unmappedStations = allStations.filter(s => !s.isMapped);

  useEffect(() => {
    if (!selectedCityId || selectedCityId === 'unmapped' || !token) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    setLoadingDetail(true);
    DistrictPortalService.fetchJurisdictionDetail(token, selectedCityId, districtId, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setDetail(data);
          setErrorMsg(null);
        }
      })
      .catch((err: any) => {
        if (!controller.signal.aborted) {
          setErrorMsg(err?.message || 'Failed to load jurisdiction detail.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDetail(false);
      });
    return () => controller.abort();
  }, [selectedCityId, token, districtId]);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#1557A6]" />
            Cities &amp; Operational Jurisdictions Directory
          </h2>
          <p className="text-xs text-slate-500">
            Supervise municipal city jurisdictions, campus jurisdictions, and unmapped legacy APSAC police stations. Hierarchy IDs and District assignments remain read-only governance records.
          </p>
        </div>
        <div className="text-xs font-bold text-slate-600">
          Mapped Stations: <strong>{resourcesData?.summary.stations.mapped ?? 0}</strong> • Unmapped Legacy:{' '}
          <strong className="text-amber-700">{resourcesData?.summary.stations.unmapped ?? unmappedStations.length}</strong>
        </div>
      </div>

      {/* Jurisdiction Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {jurisdictions.map(j => {
          const isCampus = j.jurisdictionType === 'campus';
          const isSelected = selectedCityId === j.cityId;
          return (
            <div
              key={j.cityId}
              className={`bg-white border rounded-2xl p-4 shadow-xs space-y-3 transition ${
                isSelected ? 'border-sky-500 ring-2 ring-sky-100' : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    {isCampus ? (
                      <GraduationCap className="w-4 h-4 text-violet-700" />
                    ) : (
                      <Building2 className="w-4 h-4 text-sky-700" />
                    )}
                    <h3 className="text-sm font-black text-slate-900">{j.name}</h3>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                    ID: {j.cityId} • Code: {j.code}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    isCampus
                      ? 'bg-violet-50 border-violet-200 text-violet-800'
                      : 'bg-sky-50 border-sky-200 text-sky-800'
                  }`}
                >
                  {formatJurisdictionTypeLabel(j.jurisdictionType)}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border border-slate-200 rounded-xl p-2 text-xs">
                <div>
                  <div className="text-[10px] text-slate-500 font-bold uppercase">Stations</div>
                  <div className="font-black text-slate-900">{j.stationCount}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-bold uppercase">Active / Crit</div>
                  <div className="font-black text-slate-900">
                    {j.activeIncidents} / <span className={j.criticalIncidents > 0 ? 'text-red-600' : ''}>{j.criticalIncidents}</span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-bold uppercase">Officers</div>
                  <div className="font-black text-emerald-700">
                    {j.officerCounts.available}/{j.officerCounts.total}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                <span>
                  Recent Activity: {j.recentActivityAt ? formatTimestamp(j.recentActivityAt) : 'No incident traffic'}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectCityId(isSelected ? null : j.cityId)}
                  className="px-2.5 py-1 rounded-lg bg-[#0B2348] hover:bg-[#1557A6] text-white font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Eye className="w-3 h-3" />
                  {isSelected ? 'Close Detail' : 'Inspect Jurisdiction'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Selected Jurisdiction Deep Detail */}
      {selectedCityId && selectedCityId !== 'unmapped' && (
        <div className="bg-white border-2 border-sky-200 rounded-2xl p-5 shadow-sm space-y-4">
          {loadingDetail ? (
            <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading jurisdiction detail...
            </div>
          ) : errorMsg ? (
            <div className="text-xs text-red-600 font-semibold">{errorMsg}</div>
          ) : detail ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-black text-slate-900">{detail.city.name}</h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 border border-slate-200 text-slate-700">
                      {formatJurisdictionTypeLabel(detail.city.jurisdictionType)}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 border border-emerald-200 text-emerald-800 uppercase">
                      {detail.city.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-1 font-mono">
                    Immutable ID: {detail.city.id} • Code: {detail.city.code} • District: {detail.city.districtId}
                  </div>
                </div>
                <div className="text-xs text-slate-600">
                  Officers: <strong>{detail.resources.summary.officers.available}</strong> avail /{' '}
                  <strong>{detail.resources.summary.officers.total}</strong> total • Teams:{' '}
                  <strong>{detail.resources.summary.teams.total}</strong>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                {/* Mapped Stations */}
                <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="font-black text-slate-900 flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-[#1557A6]" />
                    Mapped Stations &amp; Workspaces ({detail.stations.length})
                  </div>
                  {detail.stations.length === 0 ? (
                    <div className="text-slate-500">No police stations explicitly mapped to this jurisdiction.</div>
                  ) : (
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {detail.stations.map(st => (
                        <div key={st.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">{st.name}</span>
                            <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-white border border-slate-200">
                              {st.status}
                            </span>
                          </div>
                          {isCampusTestWorkspace(st.id) && (
                            <div className="mt-1">
                              <span className="px-2 py-0.5 rounded bg-violet-100 border border-violet-300 text-violet-900 text-[10px] font-black uppercase">
                                {CAMPUS_TEST_WORKSPACE_LABEL}
                              </span>
                            </div>
                          )}
                          <div className="text-[10px] text-slate-500 mt-1 font-mono">
                            ID: {st.id} • Source: {st.source}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Jurisdiction Incidents & Officers */}
                <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="font-black text-slate-900 flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-amber-600" />
                    Operational Incidents ({detail.incidents.length})
                  </div>
                  {detail.incidents.length === 0 ? (
                    <div className="text-slate-500">No incidents recorded in this jurisdiction.</div>
                  ) : (
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {detail.incidents.slice(0, 12).map((inc: any) => (
                        <div key={inc.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex justify-between gap-2">
                          <div>
                            <div className="font-mono font-bold text-[#0B2348]">{inc.referenceNumber}</div>
                            <div className="font-semibold text-slate-900">{inc.title}</div>
                            <div className="text-[10px] text-slate-500">
                              {formatLifecycleLabel(inc.lifecycleState)} • {inc.policeStationName || 'Unassigned PS'}
                            </div>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] self-start ${urgencyBadgeClass(inc.urgency)}`}>
                            {inc.urgency?.toUpperCase()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Officers & Recent Audits */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="font-black text-slate-900 flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-emerald-700" />
                    Jurisdiction Personnel ({detail.resources.officers.length})
                  </div>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {detail.resources.officers.map(off => (
                      <div key={off.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
                        <div>
                          <span className="font-bold">{off.name}</span>{' '}
                          <span className="font-mono text-slate-500">({off.badgeNumber})</span>
                          <div className="text-[10px] text-slate-500">{off.policeStationName || 'City HQ'}</div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] self-start ${availabilityBadgeClass(off.availability)}`}>
                          {off.availability}
                        </span>
                      </div>
                    ))}
                    {detail.resources.officers.length === 0 && (
                      <div className="text-slate-400">No officers assigned to this jurisdiction.</div>
                    )}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="font-black text-slate-900">Recent Jurisdiction Activity ({detail.recentAudits.length})</div>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {detail.recentAudits.map(a => (
                      <div key={a.id} className="py-1 border-b border-slate-100 last:border-0">
                        <div className="text-slate-800">{a.action}</div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {a.actorName || a.userId || 'System'} • {formatTimestamp(a.timestamp)}
                        </div>
                      </div>
                    ))}
                    {detail.recentAudits.length === 0 && (
                      <div className="text-slate-400">No recent audit activity recorded for this jurisdiction.</div>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* Explicit Unmapped Legacy APSAC Stations Section */}
      <div className="bg-white border border-amber-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-amber-950 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-amber-700" />
              Unmapped Legacy APSAC Police Stations ({unmappedStations.length})
            </h3>
            <p className="text-xs text-amber-900/80">
              Preserved APSAC statutory stations belonging to this District without a City/Campus jurisdiction mapping. Displayed read-only without automatic jurisdiction assignment.
            </p>
          </div>
        </div>
        {unmappedStations.length === 0 ? (
          <div className="text-xs text-slate-500">All stations in this District are currently mapped to a jurisdiction.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1 text-xs">
            {unmappedStations.map(st => (
              <div key={st.id} className="p-2.5 rounded-xl bg-amber-50/50 border border-amber-200/80">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">{st.name}</span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-black uppercase">
                    Unmapped
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-500 mt-1">
                  ID: {st.id} • Circle: {st.circleName || '—'} • Source: {st.source}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
