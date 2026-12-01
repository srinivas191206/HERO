'use client';

import React, { useMemo, useState } from 'react';
import { Building2, HeartPulse, MapPin, Shield, Users } from 'lucide-react';
import type { City, Facility, FacilitiesSummary, FacilityCategory, PoliceStation } from '../../types';
import type { DistrictResourceDirectoryResponse } from '../../services/district/DistrictPortalService';
import { FacilitiesAndStationsPanel } from '../shared/FacilitiesAndStationsPanel';
import {
  availabilityBadgeClass,
  CAMPUS_TEST_WORKSPACE_LABEL,
  formatTimestamp,
  isCampusTestWorkspace
} from '../city/cityStatusFormatters';

interface DistrictResourcesSectionProps {
  districtId: string;
  districtName: string;
  cities: City[];
  resourcesData: DistrictResourceDirectoryResponse | null;
  policeStations: PoliceStation[];
  facilities: Facility[];
  facilitySummary: FacilitiesSummary | null;
  onCreateStation?: (input: any) => Promise<void>;
  onCreateCommander?: (stationId: string) => Promise<any>;
  onCreateFacility?: (input: any) => Promise<void>;
  onUpdateFacility?: (facilityId: string, patch: any) => Promise<void>;
  onFocusStationOnMap?: (station: PoliceStation) => void;
  onGoToCoordination?: () => void;
}

export function DistrictResourcesSection({
  districtId,
  districtName,
  cities,
  resourcesData,
  policeStations,
  facilities,
  facilitySummary,
  onCreateStation,
  onCreateCommander,
  onCreateFacility,
  onUpdateFacility,
  onFocusStationOnMap,
  onGoToCoordination
}: DistrictResourcesSectionProps) {
  const [cityFilter, setCityFilter] = useState<string>('all');
  const [resourceView, setResourceView] = useState<'officers' | 'teams' | 'facilities' | 'stations'>('officers');

  const filteredOfficers = useMemo(() => {
    const list = resourcesData?.officers || [];
    if (cityFilter === 'all') return list;
    if (cityFilter === 'unmapped') return list.filter(o => !o.cityId);
    return list.filter(o => o.cityId === cityFilter);
  }, [resourcesData, cityFilter]);

  const filteredTeams = useMemo(() => {
    const list = resourcesData?.teams || [];
    if (cityFilter === 'all') return list;
    if (cityFilter === 'unmapped') return list.filter(t => !t.cityId);
    return list.filter(t => t.cityId === cityFilter);
  }, [resourcesData, cityFilter]);

  const sum = resourcesData?.summary;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1557A6]" />
            District Resource Overview &amp; Coordination Directory
          </h2>
          <p className="text-xs text-slate-500">
            Real-time availability across stations, field officers, tactical teams, and emergency facilities. Stale or missing heartbeats are classified strictly as Unknown.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={cityFilter}
            onChange={e => setCityFilter(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
          >
            <option value="all">All Jurisdictions</option>
            {cities.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.jurisdictionType})
              </option>
            ))}
            <option value="unmapped">Unmapped / District HQ</option>
          </select>

          {onGoToCoordination && (
            <button
              type="button"
              onClick={onGoToCoordination}
              className="px-3 py-1.5 rounded-xl bg-[#0B2348] hover:bg-[#1557A6] text-white font-bold cursor-pointer"
            >
              Cross-City Coordination
            </button>
          )}
        </div>
      </div>

      {/* Availability Summary Strip */}
      {sum && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[10px] font-bold uppercase text-slate-500">Officers Available / Total</div>
            <div className="text-xl font-black text-emerald-700 mt-0.5">
              {sum.officers.available} / {sum.officers.total}
            </div>
            <div className="text-[10px] text-slate-500">
              {sum.officers.busy} busy • {sum.officers.unavailable} unavail • {sum.officers.unknown} unknown
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[10px] font-bold uppercase text-slate-500">Stations (Mapped / Unmapped)</div>
            <div className="text-xl font-black text-slate-900 mt-0.5">{sum.stations.total}</div>
            <div className="text-[10px] text-slate-500">
              {sum.stations.mapped} mapped • {sum.stations.unmapped} legacy unmapped
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[10px] font-bold uppercase text-slate-500">Tactical Teams</div>
            <div className="text-xl font-black text-slate-900 mt-0.5">{sum.teams.total}</div>
            <div className="text-[10px] text-slate-500">
              {sum.teams.available} available • {sum.teams.busy} busy
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[10px] font-bold uppercase text-slate-500">Support Facilities / Units</div>
            <div className="text-xl font-black text-slate-900 mt-0.5">{sum.facilities.total}</div>
            <div className="text-[10px] text-slate-500">
              {sum.facilities.available} avail • {sum.facilities.unavailable} unavail
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[10px] font-bold uppercase text-slate-500">Active Assignments</div>
            <div className="text-xl font-black text-indigo-800 mt-0.5">{sum.activeAssignmentsCount}</div>
            <div className="text-[10px] text-slate-500">
              {sum.crossJurisdictionAssignmentsCount} cross-jurisdiction support
            </div>
          </div>
        </div>
      )}

      {/* Distribution by Jurisdiction */}
      {(resourcesData?.distributionByJurisdiction || []).length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-black uppercase tracking-wider text-slate-600 mb-2.5">
            Resource Distribution Across Jurisdictions
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            {resourcesData!.distributionByJurisdiction.map(d => (
              <div key={d.cityId} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="font-bold text-slate-900">{d.name}</div>
                <div className="text-[10px] text-slate-500 font-mono">{d.code}</div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-700">
                  <span>Stations: <strong>{d.stations}</strong></span>
                  <span>Officers: <strong>{d.availableOfficers}/{d.officers}</strong></span>
                  <span>Facilities: <strong>{d.facilities}</strong></span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* View Switcher */}
      <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 text-xs font-bold shadow-xs">
        {[
          { id: 'officers', label: `Officers (${filteredOfficers.length})` },
          { id: 'teams', label: `Teams (${filteredTeams.length})` },
          { id: 'stations', label: `Stations & Facilities Directory (${policeStations.length})` },
          { id: 'facilities', label: `Active Assignments (${resourcesData?.activeAssignments.length ?? 0})` }
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setResourceView(t.id as any)}
            className={`px-3 py-1.5 rounded-lg cursor-pointer transition ${
              resourceView === t.id ? 'bg-[#0B2348] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {resourceView === 'officers' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500 font-black">
                <tr>
                  <th className="py-2.5 px-3">Badge &amp; Officer</th>
                  <th className="py-2.5 px-3">Jurisdiction &amp; Station</th>
                  <th className="py-2.5 px-3">Availability</th>
                  <th className="py-2.5 px-3">Active Assignment</th>
                  <th className="py-2.5 px-3">Telemetry / Heartbeat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredOfficers.map(o => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-900">{o.name}</div>
                      <div className="font-mono text-[10px] text-sky-700">{o.badgeNumber}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-800">{o.cityName || 'Unmapped / District HQ'}</div>
                      <div className="text-[11px] text-slate-500">
                        {o.policeStationName || 'No Station'}
                        {isCampusTestWorkspace(o.policeStationId) && (
                          <span className="ml-1 px-1.5 py-0.2 rounded bg-violet-100 text-violet-900 text-[9px] font-bold">
                            {CAMPUS_TEST_WORKSPACE_LABEL}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] uppercase ${availabilityBadgeClass(o.availability)}`}>
                        {o.availability}
                      </span>
                      <div className="text-[10px] text-slate-400 mt-0.5">Raw status: {o.status}</div>
                    </td>
                    <td className="py-2.5 px-3 text-[11px]">
                      {o.currentAssignment ? (
                        <div>
                          <div className="font-bold text-slate-800">
                            {o.currentAssignment.incidentReferenceNumber || o.currentAssignment.incidentId}
                          </div>
                          <div className="text-slate-500">{o.currentAssignment.status}</div>
                        </div>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] font-mono text-slate-500">
                      <div>
                        {o.location ? `${o.location.latitude.toFixed(4)}, ${o.location.longitude.toFixed(4)}` : 'Location unknown'}
                      </div>
                      <div className="text-[10px]">
                        {o.lastHeartbeat ? formatTimestamp(o.lastHeartbeat) : 'No heartbeat recorded'}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredOfficers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      No officers found for the selected filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {resourceView === 'teams' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {filteredTeams.map(t => (
            <div key={t.id} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-black text-slate-900">{t.name}</div>
                <span className={`px-2 py-0.5 rounded-full border text-[10px] uppercase ${availabilityBadgeClass(t.availability)}`}>
                  {t.availability}
                </span>
              </div>
              <div className="text-slate-500">{t.description || 'District Tactical Unit'}</div>
              <div className="text-[11px] text-slate-600 flex justify-between pt-2 border-t border-slate-100">
                <span>Jurisdiction: {t.cityName || 'District Wide'}</span>
                <span>
                  {t.memberCount} members • {t.activeAssignmentCount} active
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {resourceView === 'stations' && (
        <FacilitiesAndStationsPanel
          districtId={districtId}
          districtName={districtName}
          policeStations={policeStations}
          facilities={facilities}
          facilitySummary={facilitySummary}
          canManageStations
          onCreateStation={onCreateStation}
          onCreateCommander={onCreateCommander}
          onCreateFacility={onCreateFacility}
          onUpdateFacility={onUpdateFacility}
          onFocusStationOnMap={onFocusStationOnMap}
        />
      )}

      {resourceView === 'facilities' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2 text-xs">
          <div className="font-black text-slate-900">
            Active Dispatch Assignments Across District ({resourcesData?.activeAssignments.length || 0})
          </div>
          {(resourcesData?.activeAssignments || []).length === 0 ? (
            <div className="py-6 text-center text-slate-400">No active dispatch assignments right now.</div>
          ) : (
            <div className="space-y-2">
              {resourcesData!.activeAssignments.map((a: any) => (
                <div key={a.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">
                      {a.assigneeName} ({a.assigneeType}) → {a.incidentReferenceNumber || a.incidentId}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {a.incidentTitle} • {a.cityName || a.policeStationName || 'District Rural'}
                      {String(a.metadata || '').includes('"crossJurisdictionSupport":true') && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold text-[10px]">
                          Cross-Jurisdiction Mutual Aid
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-bold text-[10px] self-start uppercase">
                    {a.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
