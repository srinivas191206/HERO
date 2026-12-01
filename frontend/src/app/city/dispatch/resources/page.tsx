'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  HeartPulse,
  MapPin,
  Phone,
  RefreshCw,
  Shield,
  Truck,
  UserCheck,
  Users
} from 'lucide-react';
import { useAuth } from '../../../../context/AuthContext';
import { hasPermission } from '../../../../auth/permissions';
import { useCityPortal } from '../../../../components/city/CityPortalContext';
import {
  CityPortalApiError,
  CityPortalService,
  CityResourceDirectory,
  ResourceAvailability
} from '../../../../services/city/CityPortalService';
import {
  availabilityBadgeClass,
  formatAssignmentStatusLabel,
  formatCoordsOrUnavailable,
  formatRelativeAge,
  formatResourceAvailabilityLabel
} from '../../../../components/city/cityStatusFormatters';

type DirectoryTab = 'officers' | 'teams' | 'stations' | 'units' | 'facilities';

export default function CityResourceDirectoryPage() {
  const { token, logout } = useAuth();
  const { authoritativeUser, city, subscribeCityEvent } = useCityPortal();
  const canManageDispatch = hasPermission(authoritativeUser?.role, 'incidents:dispatch');

  const [directory, setDirectory] = useState<CityResourceDirectory | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DirectoryTab>('officers');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | ResourceAvailability>('all');

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadDirectory = useCallback(
    async (opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!token) return;
      if (!opts?.silent) setRefreshing(true);
      try {
        const res = await CityPortalService.fetchCityResources(token, opts?.signal);
        if (opts?.signal?.aborted) return;
        setDirectory(res);
        setLoadError(null);
      } catch (err) {
        if (opts?.signal?.aborted) return;
        if (err instanceof CityPortalApiError && err.isAuthError) {
          logout();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Failed to load resource directory.');
      } finally {
        if (!opts?.signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token, logout]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadDirectory({ signal: ctrl.signal });
    return () => ctrl.abort();
  }, [loadDirectory]);

  useEffect(() => {
    const triggerRefresh = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        loadDirectory({ silent: true });
      }, 300);
    };
    const unsubs = [
      subscribeCityEvent('officer:status_change', triggerRefresh),
      subscribeCityEvent('assignment:created', triggerRefresh),
      subscribeCityEvent('assignment:updated', triggerRefresh)
    ];
    return () => {
      unsubs.forEach(fn => fn());
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [subscribeCityEvent, loadDirectory]);

  const filteredOfficers = useMemo(() => {
    const list = directory?.officers || [];
    if (availabilityFilter === 'all') return list;
    return list.filter(o => o.availability === availabilityFilter);
  }, [directory, availabilityFilter]);

  const filteredTeams = useMemo(() => {
    const list = directory?.teams || [];
    if (availabilityFilter === 'all') return list;
    return list.filter(t => t.availability === availabilityFilter);
  }, [directory, availabilityFilter]);

  const supportingFacilities = useMemo(
    () => (directory?.facilities || []).filter(f => !f.isDispatchable),
    [directory]
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Link
              href="/city/dispatch"
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Dispatch Console
            </Link>
            <span className="text-slate-300">/</span>
            <h1 className="text-base font-bold text-slate-900">Resource Directory</h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {city?.name ? `${city.name} Jurisdiction` : 'Jurisdiction'} — Live server-derived availability across officers, teams, police stations, units, and supporting medical facilities
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadDirectory()}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh Directory
        </button>
      </div>

      {loadError && (
        <div className="px-4 py-3 rounded border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Tabs & Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'officers', label: `Officers (${directory?.officers.length ?? 0})`, icon: UserCheck },
              { id: 'teams', label: `Teams (${directory?.teams.length ?? 0})`, icon: Users },
              { id: 'stations', label: `Police Stations (${directory?.stations.length ?? 0})`, icon: Building2 },
              { id: 'units', label: `Response Units (${directory?.units.length ?? 0})`, icon: Truck },
              { id: 'facilities', label: `Supporting Facilities (${supportingFacilities.length})`, icon: HeartPulse }
            ] as const
          ).map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {(activeTab === 'officers' || activeTab === 'teams') && (
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[11px] font-semibold uppercase text-slate-500">Availability:</span>
            <select
              value={availabilityFilter}
              onChange={e => setAvailabilityFilter(e.target.value as 'all' | ResourceAvailability)}
              className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs text-slate-800"
            >
              <option value="all">All</option>
              <option value="available">Available</option>
              <option value="busy">Busy / Assigned</option>
              <option value="unavailable">Unavailable</option>
              <option value="unknown">Availability Unknown</option>
            </select>
          </div>
        )}
      </div>

      {/* Tab Content */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading city resource directory...</div>
        ) : activeTab === 'officers' ? (
          filteredOfficers.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No officers match this filter in your jurisdiction.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">Officer</th>
                    <th className="px-4 py-2.5 font-bold">Station / Team</th>
                    <th className="px-4 py-2.5 font-bold">Server Availability</th>
                    <th className="px-4 py-2.5 font-bold">Telemetry / Heartbeat</th>
                    <th className="px-4 py-2.5 font-bold">Active Assignment</th>
                    <th className="px-4 py-2.5 font-bold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOfficers.map(off => (
                    <tr key={off.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{off.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{off.badgeNumber}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        <div>{off.policeStationName || 'Unmapped station'}</div>
                        <div className="text-[11px] text-slate-500">{off.teamName || 'No team assigned'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded border text-[10px] ${availabilityBadgeClass(off.availability)}`}>
                          {formatResourceAvailabilityLabel(off.availability)}
                        </span>
                        <div className="text-[10px] text-slate-500 mt-1">Raw device status: {off.status}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <div>{off.lastHeartbeat ? `Seen ${formatRelativeAge(off.lastHeartbeat)}` : 'No heartbeat recorded'}</div>
                        <div className="text-[11px] text-slate-400">Battery: {off.battery ?? '—'}%</div>
                      </td>
                      <td className="px-4 py-3">
                        {off.currentAssignment ? (
                          <div>
                            <Link
                              href={`/city/incidents/${off.currentAssignment.incidentId}`}
                              className="font-mono font-semibold text-sky-800 hover:underline"
                            >
                              {off.currentAssignment.incidentReferenceNumber || off.currentAssignment.incidentId.slice(0, 8)}
                            </Link>
                            <div className="text-[11px] text-slate-500">
                              {formatAssignmentStatusLabel(off.currentAssignment.status)} ({off.activeAssignmentCount} active)
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">None</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canManageDispatch && off.availability === 'available' ? (
                          <Link
                            href={`/city/dispatch?assigneeType=officer&assigneeId=${encodeURIComponent(off.id)}`}
                            className="inline-block px-2.5 py-1.5 rounded bg-sky-700 text-[11px] font-semibold text-white hover:bg-sky-800"
                          >
                            Dispatch Officer
                          </Link>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {off.availability === 'busy' ? 'On Active Mission' : 'Not Eligible'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : activeTab === 'teams' ? (
          filteredTeams.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No response teams match this filter in your jurisdiction.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredTeams.map(tm => (
                <div key={tm.id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: tm.color || '#0284c7' }}
                      />
                      <span className="text-sm font-bold text-slate-900">{tm.name}</span>
                      <span className={`px-2 py-0.5 rounded border text-[10px] ${availabilityBadgeClass(tm.availability)}`}>
                        {formatResourceAvailabilityLabel(tm.availability)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{tm.description}</p>
                    <div className="text-[11px] text-slate-500">
                      Roster: {tm.availableMemberCount} available / {tm.memberCount} officers
                      {tm.members.length > 0 && ` (${tm.members.map(m => `${m.name} [${m.availability}]`).join(', ')})`}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {canManageDispatch && tm.availability !== 'unavailable' ? (
                      <Link
                        href={`/city/dispatch?assigneeType=team&assigneeId=${encodeURIComponent(tm.id)}`}
                        className="inline-block px-3 py-1.5 rounded bg-sky-700 text-xs font-semibold text-white hover:bg-sky-800"
                      >
                        Dispatch Team
                      </Link>
                    ) : (
                      <span className="text-xs text-slate-400">Unavailable</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : activeTab === 'stations' ? (
          !directory || directory.stations.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No police stations mapped to this jurisdiction.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {directory.stations.map(st => (
                <div key={st.id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Shield className="w-4 h-4 text-indigo-700" />
                      <span className="text-sm font-bold text-slate-900">{st.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] uppercase font-semibold ${
                          st.status === 'active'
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                            : 'bg-slate-100 border-slate-300 text-slate-600'
                        }`}
                      >
                        {st.status}
                      </span>
                      {st.isCampusDemoWorkspace && (
                        <span className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[10px] font-semibold text-indigo-800">
                          Campus / Demo Workspace (Non-statutory)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                      <span className="font-mono text-[11px]">Code: {st.code || st.id}</span>
                      <span>Source: {st.source || 'apsac_seed'}</span>
                      <span>
                        Officers: {st.availableOfficerCount} avail. / {st.officerCount} total
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-400" />
                        {formatCoordsOrUnavailable(st.lat, st.lng)}
                      </span>
                    </div>
                    {st.status !== 'active' && (
                      <div className="text-[11px] text-amber-800">
                        Station status is &ldquo;{st.status}&rdquo; (APSAC boundary reference). Activate station status before dispatching directly to station command.
                      </div>
                    )}
                  </div>
                  <div className="shrink-0">
                    {canManageDispatch && st.status === 'active' ? (
                      <Link
                        href={`/city/dispatch?assigneeType=station&assigneeId=${encodeURIComponent(st.id)}`}
                        className="inline-block px-3 py-1.5 rounded bg-sky-700 text-xs font-semibold text-white hover:bg-sky-800"
                      >
                        Dispatch Station
                      </Link>
                    ) : (
                      <span className="text-[11px] font-medium text-slate-500">
                        {st.status === 'active' ? 'View Only' : 'Standby (Not Active)'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : activeTab === 'units' ? (
          !directory || !directory.unitDirectoryModeled || directory.units.length === 0 ? (
            <div className="p-8 text-center space-y-2 max-w-lg mx-auto">
              <Truck className="w-7 h-7 text-slate-400 mx-auto" />
              <div className="text-sm font-bold text-slate-800">
                No Independent Unit Inventory Configured
              </div>
              <p className="text-xs text-slate-500">
                This jurisdiction does not currently store separate police vehicle/patrol unit records (only police/rescue facilities are eligible as unit assignees). Use the Officers, Teams, or Active Police Stations tabs for live dispatch. Supporting medical hospitals cannot be dispatched as tactical units.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {directory.units.map(unit => (
                <div key={unit.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{unit.name}</span>
                      <span className={`px-2 py-0.5 rounded border text-[10px] ${availabilityBadgeClass(unit.availability)}`}>
                        {formatResourceAvailabilityLabel(unit.availability)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      {unit.category.toUpperCase()} {unit.subType ? `• ${unit.subType}` : ''} • Station:{' '}
                      {unit.policeStationName || 'City HQ'} • Available: {unit.availableCount}/{unit.totalCapacity}
                    </div>
                  </div>
                  {canManageDispatch && unit.availability === 'available' && (
                    <Link
                      href={`/city/dispatch?assigneeType=unit&assigneeId=${encodeURIComponent(unit.id)}`}
                      className="px-3 py-1.5 rounded bg-sky-700 text-xs font-semibold text-white hover:bg-sky-800"
                    >
                      Dispatch Unit
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )
        ) : supportingFacilities.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No supporting medical/relief facilities registered for this jurisdiction.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {supportingFacilities.map(fac => (
              <div key={fac.id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <HeartPulse className="w-4 h-4 text-rose-600" />
                    <span className="text-sm font-bold text-slate-900">{fac.name}</span>
                    <span className="px-2 py-0.5 rounded border border-slate-300 bg-slate-100 text-[10px] font-semibold text-slate-700">
                      Supporting Medical Facility — Not Dispatchable as Police Unit
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                    <span>Category: {fac.category}{fac.subType ? ` (${fac.subType})` : ''}</span>
                    <span>Capacity: {fac.availableCount}/{fac.totalCapacity}</span>
                    {fac.contactNo && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3 h-3 text-slate-400" />
                        {fac.contactNo}
                      </span>
                    )}
                    {fac.address && <span>{fac.address}</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
