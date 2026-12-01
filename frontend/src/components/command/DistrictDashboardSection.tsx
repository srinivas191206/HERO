'use client';

import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Layers,
  ShieldAlert,
  Users
} from 'lucide-react';
import type { DistrictOverviewResponse } from '../../services/district/DistrictPortalService';
import {
  escalationBadgeClass,
  formatEscalationCategoryLabel,
  formatEscalationStatusLabel,
  formatJurisdictionTypeLabel,
  formatRelativeAge,
  formatTimestamp
} from '../city/cityStatusFormatters';

interface DistrictDashboardSectionProps {
  overviewData: DistrictOverviewResponse | null;
  loading: boolean;
  onNavigateTab: (tab: string) => void;
  onInspectJurisdiction: (cityId: string) => void;
  onInspectIncidentId: (incidentId: string) => void;
  onOpenEscalationId: (escalationId: string, tab?: 'incoming' | 'state') => void;
}

export function DistrictDashboardSection({
  overviewData,
  loading,
  onNavigateTab,
  onInspectJurisdiction,
  onInspectIncidentId,
  onOpenEscalationId
}: DistrictDashboardSectionProps) {
  if (!overviewData && loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs font-bold uppercase tracking-wider text-slate-400">
        Loading authenticated District operational picture...
      </div>
    );
  }

  if (!overviewData) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs font-semibold text-slate-500">
        District overview data is currently unavailable. Refresh to retry.
      </div>
    );
  }

  const { district, overview: ov, jurisdictionSummaries, unmappedRuralSummary, responseOverview, escalationOverview, recentActivity } =
    overviewData;

  const pressureBadge = (level: 'high' | 'elevated' | 'normal') => {
    if (level === 'high') return 'bg-red-50 border-red-200 text-red-800';
    if (level === 'elevated') return 'bg-amber-50 border-amber-200 text-amber-800';
    return 'bg-emerald-50 border-emerald-200 text-emerald-800';
  };

  return (
    <div className="space-y-5">
      {/* Identity & Top KPI Grid */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-[#0B2348] text-white text-[10px] font-black uppercase tracking-wider">
              {district.code} DISTRICT COMMAND
            </span>
            <h2 className="text-base font-black text-slate-900">{district.name}</h2>
            <span className="text-xs text-slate-500 font-semibold">({district.stateName})</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Last telemetry aggregation: {formatTimestamp(overviewData.generatedAt)} •{' '}
            {ov.cityJurisdictions} City / Municipal &amp; {ov.campusJurisdictions} Campus Jurisdiction(s)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab('operations')}
            className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
          >
            Live Operations
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('escalations')}
            className="px-3 py-1.5 rounded-xl bg-[#0B2348] hover:bg-[#1557A6] text-white text-xs font-bold cursor-pointer"
          >
            Escalation Console ({ov.pendingCityEscalations + ov.activeStateEscalations})
          </button>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Jurisdictions
          </div>
          <div className="mt-1 text-2xl font-black text-[#0B1C3D]">{ov.totalCities}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov.cityJurisdictions} City • {ov.campusJurisdictions} Campus
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Police Stations
          </div>
          <div className="mt-1 text-2xl font-black text-[#0B1C3D]">{ov.totalStations}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov.mappedStations} Mapped • {ov.unmappedStations} Unmapped
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Active / Critical
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900">{ov.activeIncidents}</span>
            <span className={`text-xs font-black ${ov.criticalIncidents > 0 ? 'text-red-600' : 'text-slate-400'}`}>
              ({ov.criticalIncidents} Critical)
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Excludes merged duplicates</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Awaiting Action
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-black text-amber-700">{ov.awaitingResponse}</span>
            <span className="text-xs font-semibold text-slate-500">unassigned</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov.awaitingVerification} awaiting verification
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            City Escalations
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-black text-[#0B1C3D]">{ov.pendingCityEscalations}</span>
            {ov.unacknowledgedCityEscalations > 0 && (
              <span className="text-xs font-black text-red-600">
                {ov.unacknowledgedCityEscalations} Unack
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov.awaitingInfoCityEscalations} awaiting City info
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            State Escalations &amp; Resolved
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-black text-indigo-800">{ov.escalationsAwaitingStateResponse}</span>
            <span className="text-xs font-bold text-emerald-700">/ {ov.resolvedIncidents} Res</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov.stateResponsesAwaitingDistrictAction} State response(s) needing review
          </div>
        </div>
      </div>

      {/* Jurisdiction Overview Matrix */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#1557A6]" />
              Jurisdiction Operational Overview
            </h3>
            <p className="text-xs text-slate-500">
              Live breakdown across municipal cities, campus jurisdictions, and unmapped rural sectors
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('jurisdictions')}
            className="text-xs font-bold text-[#1557A6] hover:underline flex items-center gap-1 cursor-pointer"
          >
            Open Jurisdiction Directory <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500 font-black">
              <tr>
                <th className="py-2.5 px-3">Jurisdiction</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3 text-right">Stations</th>
                <th className="py-2.5 px-3 text-right">Active</th>
                <th className="py-2.5 px-3 text-right">Critical</th>
                <th className="py-2.5 px-3 text-right">Unverified</th>
                <th className="py-2.5 px-3 text-right">No Dispatch</th>
                <th className="py-2.5 px-3 text-right">Escalations</th>
                <th className="py-2.5 px-3 text-right">Officers (Avail/Tot)</th>
                <th className="py-2.5 px-3">Pressure</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[...jurisdictionSummaries, unmappedRuralSummary].map(j => (
                <tr key={j.cityId} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3">
                    <div className="font-bold text-slate-900">{j.name}</div>
                    <div className="text-[10px] font-mono text-slate-400">{j.code}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        j.jurisdictionType === 'campus'
                          ? 'bg-violet-50 border-violet-200 text-violet-800'
                          : j.jurisdictionType === 'city'
                            ? 'bg-sky-50 border-sky-200 text-sky-800'
                            : 'bg-slate-100 border-slate-200 text-slate-700'
                      }`}
                    >
                      {formatJurisdictionTypeLabel(j.jurisdictionType)}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold">{j.stationCount}</td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">{j.activeIncidents}</td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono font-bold ${
                      j.criticalIncidents > 0 ? 'text-red-600' : 'text-slate-400'
                    }`}
                  >
                    {j.criticalIncidents}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">{j.awaitingVerification}</td>
                  <td className="py-2.5 px-3 text-right font-mono">{j.awaitingResponse}</td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    {j.pendingCityEscalations > 0 ? (
                      <span className="text-amber-700 font-bold">{j.pendingCityEscalations} City</span>
                    ) : (
                      <span className="text-slate-400">0</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    {j.officerCounts.available}/{j.officerCounts.total}
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${pressureBadge(
                        j.pressureLevel
                      )}`}
                    >
                      {j.pressureLevel}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {j.cityId !== 'unmapped' ? (
                      <button
                        type="button"
                        onClick={() => onInspectJurisdiction(j.cityId)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-sky-50 hover:text-sky-800 border border-slate-200 text-[11px] font-bold cursor-pointer"
                      >
                        Inspect
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNavigateTab('jurisdictions')}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[11px] font-bold cursor-pointer"
                      >
                        View Unmapped
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Response & Escalation Overview Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Response Overview */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#1557A6]" />
              District Response &amp; Resource Readiness
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('resources')}
              className="text-xs font-bold text-[#1557A6] hover:underline cursor-pointer"
            >
              Manage Resources
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-[10px] font-bold uppercase text-emerald-700">Available</div>
              <div className="text-lg font-black text-emerald-900">
                {responseOverview.officerCounts.available}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200">
              <div className="text-[10px] font-bold uppercase text-sky-700">Busy / Assigned</div>
              <div className="text-lg font-black text-sky-900">{responseOverview.officerCounts.busy}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-red-50 border border-red-200">
              <div className="text-[10px] font-bold uppercase text-red-700">Unavailable</div>
              <div className="text-lg font-black text-red-900">
                {responseOverview.officerCounts.unavailable}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-100 border border-slate-200">
              <div className="text-[10px] font-bold uppercase text-slate-600">Unknown</div>
              <div className="text-lg font-black text-slate-800">{responseOverview.officerCounts.unknown}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
            <span>
              Active Assignments: <strong className="text-slate-900">{responseOverview.activeAssignmentsCount}</strong>
            </span>
            <span>•</span>
            <span>
              Cross-City Support Assignments:{' '}
              <strong className="text-indigo-800">{responseOverview.crossJurisdictionAssignmentsCount}</strong>
            </span>
            <span>•</span>
            <span>
              Completed:{' '}
              <strong className="text-emerald-700">{responseOverview.assignmentsByStatus.completed || 0}</strong>
            </span>
          </div>

          {responseOverview.shortageIndicators.length > 0 ? (
            <div className="space-y-2">
              <div className="text-[10px] font-black uppercase tracking-wider text-amber-800 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                Operational Pressure / Resource Shortages
              </div>
              {responseOverview.shortageIndicators.map(sh => (
                <div
                  key={sh.cityId}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs"
                >
                  <div>
                    <span className="font-bold text-slate-900">{sh.jurisdictionName}</span>
                    <span className="text-amber-900 ml-2">
                      {sh.awaitingResponse} awaiting dispatch • {sh.availableOfficers}/{sh.totalOfficers} available
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('coordination')}
                    className="px-2 py-1 rounded-lg bg-amber-700 text-white text-[10px] font-bold cursor-pointer"
                  >
                    Coordinate
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-500 flex items-center gap-1.5 py-1">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              No acute response shortage flags triggered across district jurisdictions.
            </div>
          )}
        </div>

        {/* Escalation Overview */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-red-600" />
              City &amp; State Escalation Queue
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('escalations')}
              className="text-xs font-bold text-[#1557A6] hover:underline cursor-pointer"
            >
              Open Full Console
            </button>
          </div>

          <div className="space-y-2">
            <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">
              Incoming City → District Escalations ({escalationOverview.incomingCityEscalations.length})
            </div>
            {escalationOverview.incomingCityEscalations.length === 0 ? (
              <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-3">
                Zero active City-to-District escalations awaiting response.
              </div>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {escalationOverview.incomingCityEscalations.slice(0, 5).map(esc => (
                  <button
                    key={esc.id}
                    type="button"
                    onClick={() => onOpenEscalationId(esc.id, 'incoming')}
                    className="w-full text-left p-2.5 rounded-xl border border-slate-200 hover:border-sky-300 bg-slate-50/60 hover:bg-white transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {esc.cityName || 'Jurisdiction'} • {formatEscalationCategoryLabel(esc.category)}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] ${escalationBadgeClass(esc.status)}`}>
                        {formatEscalationStatusLabel(esc.status)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 truncate mt-1">{esc.reason}</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">
              District → State HQ Escalations ({escalationOverview.districtToStateEscalations.length})
            </div>
            {escalationOverview.districtToStateEscalations.length === 0 ? (
              <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-3">
                No active escalations submitted to State Command HQ.
              </div>
            ) : (
              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {escalationOverview.districtToStateEscalations.slice(0, 5).map(esc => (
                  <button
                    key={esc.id}
                    type="button"
                    onClick={() => onOpenEscalationId(esc.id, 'state')}
                    className="w-full text-left p-2.5 rounded-xl border border-indigo-200 hover:border-indigo-400 bg-indigo-50/40 transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-indigo-950 truncate">
                        State Escalation • {formatEscalationCategoryLabel(esc.category)}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] ${escalationBadgeClass(esc.status)}`}>
                        {formatEscalationStatusLabel(esc.status)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 truncate mt-1">
                      {esc.districtResponse || esc.additionalInfoRequest || esc.reason}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Activity */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#1557A6]" />
            Recent District Activity
          </h3>
          <span className="text-[11px] text-slate-400 font-semibold flex items-center gap-1">
            <Layers className="w-3.5 h-3.5" />
            Live Operational &amp; Audit Events
          </span>
        </div>

        {recentActivity.length === 0 ? (
          <div className="text-xs text-slate-500 py-4 text-center">No recent activity recorded yet.</div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
            {recentActivity.slice(0, 15).map(item => (
              <div key={item.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                        item.source === 'timeline'
                          ? 'bg-sky-50 text-sky-800 border border-sky-200'
                          : 'bg-slate-100 text-slate-700 border border-slate-200'
                      }`}
                    >
                      {item.eventType}
                    </span>
                    <span className="font-bold text-slate-800">{item.actorName}</span>
                    {item.incidentRef && item.incidentId && (
                      <button
                        type="button"
                        onClick={() => onInspectIncidentId(item.incidentId!)}
                        className="font-mono text-[11px] font-bold text-[#1557A6] hover:underline cursor-pointer"
                      >
                        {item.incidentRef}
                      </button>
                    )}
                  </div>
                  <p className="text-slate-600 mt-0.5 break-words">{item.summary}</p>
                </div>
                <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {formatRelativeAge(item.timestamp)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
