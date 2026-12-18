'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { Compass, Globe2, Map as MapIcon } from 'lucide-react';
import type { City, Facility, Incident, PoliceStation, User } from '../../types';
import { TacticalMap } from '../shared/TacticalMap';
import { Hero3DGisView, FlyTo3DTarget } from '../shared/Hero3DGisView';
import { buildIncidentNavigationTarget } from '../../utils/dispatchNavigation';
import { getTacticalFacilitiesForDistrict } from '../../utils/apDistricts';
import {
  CAMPUS_TEST_WORKSPACE_LABEL,
  formatJurisdictionTypeLabel,
  isCampusTestWorkspace
} from '../city/cityStatusFormatters';

interface DistrictMapSectionProps {
  districtId: string;
  districtName: string;
  districtCode: string;
  districtLat: number;
  districtLng: number;
  cities: City[];
  officers: User[];
  incidents: Incident[];
  policeStations: PoliceStation[];
  facilities: Facility[];
  selectedStationId: string;
  onSelectStation: (id: string) => void;
  selectedIncidentId: string | null;
  onSelectIncidentId: (id: string | null) => void;
  onInspectIn3D?: (target: FlyTo3DTarget) => void;
  mode: '2d' | '3d';
  onChangeMode: (mode: '2d' | '3d') => void;
  pending3dFlyTo: FlyTo3DTarget | null;
}

export function DistrictMapSection({
  districtId,
  districtName,
  districtCode,
  districtLat,
  districtLng,
  cities,
  officers,
  incidents,
  policeStations,
  facilities,
  selectedStationId,
  onSelectStation,
  selectedIncidentId,
  onSelectIncidentId,
  onInspectIn3D,
  mode,
  onChangeMode,
  pending3dFlyTo
}: DistrictMapSectionProps) {
  const [jurisdictionFilter, setJurisdictionFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [showBoundaries, setShowBoundaries] = useState<boolean>(true);
  // 2D/3D Camera synchronization state
  const [cameraFrom3D, setCameraFrom3D] = useState<{
    lat: number;
    lng: number;
    zoom: number;
    heading?: number;
    pitch?: number;
  } | null>(null);

  const filteredStations = useMemo(() => {
    if (jurisdictionFilter === 'all') return policeStations;
    if (jurisdictionFilter === 'unmapped') return policeStations.filter(s => !s.cityId);
    return policeStations.filter(s => s.cityId === jurisdictionFilter);
  }, [policeStations, jurisdictionFilter]);

  const filteredIncidents = useMemo(() => {
    return incidents.filter(inc => {
      if (priorityFilter !== 'all' && inc.priority !== priorityFilter) return false;
      if (jurisdictionFilter === 'unmapped') return !inc.cityId;
      if (jurisdictionFilter !== 'all') return inc.cityId === jurisdictionFilter;
      return true;
    });
  }, [incidents, jurisdictionFilter, priorityFilter]);

  const filteredOfficers = useMemo(() => {
    if (jurisdictionFilter === 'all') return officers;
    if (jurisdictionFilter === 'unmapped') return officers.filter(o => !o.cityId);
    return officers.filter(o => o.cityId === jurisdictionFilter);
  }, [officers, jurisdictionFilter]);

  const selectedStation = useMemo(
    () => policeStations.find(s => s.id === selectedStationId) || null,
    [policeStations, selectedStationId]
  );

  const selectedIncident = useMemo(
    () => incidents.find(i => i.id === selectedIncidentId) || null,
    [incidents, selectedIncidentId]
  );

  return (
    <div className="space-y-3">
      <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs font-black text-slate-900 flex items-center gap-2">
            <MapIcon className="w-4 h-4 text-[#1557A6]" />
            District Situational Map — {districtName} ({districtCode})
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {filteredStations.length} Stations • {filteredIncidents.length} Active Incidents •{' '}
            {filteredOfficers.length} Personnel • {cities.length} Jurisdictions
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={jurisdictionFilter}
            onChange={e => {
              setJurisdictionFilter(e.target.value);
              onSelectStation('all');
            }}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
          >
            <option value="all">All Jurisdictions</option>
            {cities.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} ({formatJurisdictionTypeLabel(c.jurisdictionType)})
              </option>
            ))}
            <option value="unmapped">Unmapped Legacy Stations</option>
          </select>

          <select
            value={priorityFilter}
            onChange={e => setPriorityFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
          >
            <option value="all">All Urgencies</option>
            <option value="P1">P1 Critical</option>
            <option value="P2">P2 Urgent</option>
            <option value="P3">P3 Standard</option>
          </select>

          <label className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={showBoundaries}
              onChange={e => setShowBoundaries(e.target.checked)}
            />
            Station Boundaries
          </label>

          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 font-bold">
            <button
              type="button"
              onClick={() => onChangeMode('2d')}
              className={`px-3 py-1 rounded-lg cursor-pointer ${
                mode === '2d' ? 'bg-[#0B2348] text-white' : 'text-slate-700'
              }`}
            >
              2D Map
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('3d')}
              className={`px-3 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${
                mode === '3d' ? 'bg-indigo-700 text-white' : 'text-slate-700'
              }`}
            >
              <Globe2 className="w-3.5 h-3.5" />
              3D GIS
            </button>
          </div>
        </div>
      </div>

      {selectedStation && (
        <div className="px-4 py-2 rounded-xl bg-sky-50 border border-sky-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            Selected Station: <strong>{selectedStation.name}</strong>{' '}
            {isCampusTestWorkspace(selectedStation.id) && (
              <span className="ml-1 px-2 py-0.5 rounded bg-violet-100 border border-violet-300 text-violet-900 text-[10px] font-black uppercase">
                {CAMPUS_TEST_WORKSPACE_LABEL}
              </span>
            )}
            <span className="ml-2 text-slate-600">
              Jurisdiction: {selectedStation.cityName || 'Unmapped Legacy APSAC'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSelectStation('all')}
            className="text-sky-800 font-bold hover:underline cursor-pointer"
          >
            Clear Station Selection
          </button>
        </div>
      )}

      {mode === '2d' ? (
        <div className="h-[560px]">
          <TacticalMap
            officers={filteredOfficers}
            incidents={filteredIncidents}
            policeStations={filteredStations}
            facilities={facilities}
            selectedStationId={selectedStationId === 'all' ? null : selectedStationId}
            onSelectStation={stId => onSelectStation(stId)}
            showPoliceStationBoundaries={showBoundaries}
            stationFilterDistrictId={districtId}
            showOfflineDownload
            districtCenter={{ lat: districtLat, lng: districtLng }}
            selectedIncidentId={selectedIncidentId}
            navigationTarget={buildIncidentNavigationTarget(
              selectedIncident ||
                filteredIncidents.find(i => i.status !== 'Closed' && i.status !== 'Resolved' && i.assigneeId) ||
                null,
              filteredOfficers,
              filteredStations
            )}
            onSelectIncident={onSelectIncidentId}
            onInspectIn3D={onInspectIn3D}
            isCommandCenter
            onCameraChange={useCallback((cam: { lat: number; lng: number; zoom: number; heading?: number; pitch?: number }) => setCameraFrom3D(cam), [])}
            cameraFrom2D={cameraFrom3D}
          />
        </div>
      ) : (
        <div className="h-[calc(100vh-260px)] min-h-[580px] flex flex-col">
          <Hero3DGisView
            mode="district"
            districtName={districtName}
            districtCode={districtCode}
            centerLat={districtLat}
            centerLng={districtLng}
            officers={filteredOfficers}
            incidents={filteredIncidents}
            facilities={getTacticalFacilitiesForDistrict(districtName, districtLat, districtLng)}
            pendingFlyTo={pending3dFlyTo}
            className="flex-1"
            onEntitySelectedFrom3D={sel => {
              if (sel.kind === 'incident' && sel.id) {
                onSelectIncidentId(sel.id);
              }
            }}
            onCameraChange={useCallback((cam: { lat: number; lng: number; zoom: number; heading?: number; pitch?: number }) => setCameraFrom3D(cam), [])}
            cameraFrom2D={cameraFrom3D}
          />
        </div>
      )}
    </div>
  );
}
