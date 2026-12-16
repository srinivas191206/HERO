'use client';

import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  Map as MapIcon,
  ShieldAlert,
  Users
} from 'lucide-react';
import type { AuditLog, DistrictSummary, Incident, StateInfrastructureHealth, User } from '../../types';
import type {
  StateCommandSummaryResponse,
  StateMajorIncidentItem
} from '../../services/state/StatePortalService';
import {
  confidenceBadgeClass,
  escalationBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../city/cityStatusFormatters';
import { TacticalMap } from '../shared/TacticalMap';
import { RecentActivityPanel } from './RecentActivityPanel';
import { IncidentTrendsCard } from './IncidentTrendsCard';
import { InfrastructureHealthCard } from './InfrastructureHealthCard';
import { buildIncidentNavigationTarget } from '../../utils/dispatchNavigation';

interface StateDashboardSectionProps {
  commandSummary: StateCommandSummaryResponse | null;
  districts: DistrictSummary[];
  incidents: Incident[];
  officers: User[];
  auditLogs: AuditLog[];
  health: StateInfrastructureHealth | null;
  snapshotTimestamp: number;
  loading: boolean;
  isOnline: boolean;
  authMode: 'local' | 'cloud';
  stateLinkHealthy: boolean;
  selectedIncidentId: string | null;
  onSelectIncidentId: (id: string | null) => void;
  onInspectDistrict: (districtId: string) => void;
  onInspectIncident: (inc: StateMajorIncidentItem) => void;
  onOpenEscalationsTab: () => void;
  onOpen3DForTarget: (target: { lat: number; lng: number; name: string; districtName?: string }) => void;
}

export function StateDashboardSection({
  commandSummary,
  districts,
  incidents,
  officers,
  auditLogs,
  health,
  snapshotTimestamp,
  loading,
  isOnline,
  authMode,
  stateLinkHealthy,
  selectedIncidentId,
  onSelectIncidentId,
  onInspectDistrict,
  onInspectIncident,
  onOpenEscalationsTab,
  onOpen3DForTarget
}: StateDashboardSectionProps) {
  const ov = commandSummary?.overview;
  const distSummaries = commandSummary?.districtSummaries || [];
  const majorIncidents = commandSummary?.majorIncidents || [];
  const recentEscs = commandSummary?.recentEscalations || [];

  return (
    <div className="space-y-5">
      {/* Statewide Situation KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Districts &amp; Jurisdictions
          </div>
          <div className="mt-1 text-2xl font-black text-[#0B1C3D]">
            {ov ? ov.totalDistricts : districts.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov
              ? `${ov.totalCities} jurisdictions (${ov.campusJurisdictions} campus)`
              : 'Loading jurisdictions...'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Police Stations (AP)
          </div>
          <div className="mt-1 text-2xl font-black text-[#0B1C3D]">
            {ov ? ov.totalStations : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov
              ? `${ov.mappedStations} mapped • ${ov.unmappedStations} unmapped`
              : 'APSAC baseline'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Active Incidents
          </div>
          <div className="mt-1 text-2xl font-black text-sky-800">
            {ov ? ov.activeIncidents : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov ? `${ov.criticalIncidents} critical • ${ov.awaitingVerification} unverified` : 'Real counts'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Awaiting Response
          </div>
          <div className="mt-1 text-2xl font-black text-amber-800">
            {ov ? ov.awaitingResponse : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Active incidents without responders
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenEscalationsTab}
          className="text-left bg-white border border-amber-200 hover:border-amber-400 rounded-xl p-3.5 shadow-xs transition cursor-pointer"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800 flex items-center justify-between">
            <span>State Escalations</span>
            <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
          </div>
          <div className="mt-1 text-2xl font-black text-amber-900">
            {ov ? ov.activeStateEscalations : '—'}
          </div>
          <div className="text-[11px] text-amber-800 mt-0.5">
            {ov
              ? `${ov.unacknowledgedStateEscalations} unack • ${ov.activeCityEscalations} City->Dist`
              : 'Click to manage'}
          </div>
        </button>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Resolved / Closed
          </div>
          <div className="mt-1 text-2xl font-black text-emerald-800">
            {ov ? ov.resolvedIncidents : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {ov ? `${ov.mergedOutIncidents} merged-out excluded` : 'Verified outcomes'}
          </div>
        </div>
      </div>

      {/* District Situation Table & Major Incident / Escalation Oversight */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* District Situation Overview */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0B1C3D] flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-[#0E5AD6]" />
                District Operational Situation Overview
              </h2>
              <p className="text-[11px] text-slate-500">
                Read-only supervision across active District Hubs (State Portal does not hijack district dispatch)
              </p>
            </div>
          </div>

          {loading && distSummaries.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading district situation...</div>
          ) : distSummaries.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No districts registered in database yet.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 sticky top-0 z-10 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                  <tr>
                    <th className="py-2.5 px-3 font-bold">District</th>
                    <th className="py-2.5 px-3 font-bold">Pressure</th>
                    <th className="py-2.5 px-3 font-bold">Active / Critical</th>
                    <th className="py-2.5 px-3 font-bold">Awaiting Resp.</th>
                    <th className="py-2.5 px-3 font-bold">Escalations</th>
                    <th className="py-2.5 px-3 font-bold">Officers Avail.</th>
                    <th className="py-2.5 px-3 font-bold text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {distSummaries.map(d => (
                    <tr key={d.districtId} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">{d.districtName}</div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {d.districtCode} • {d.cityCount} cities • {d.mappedStations}/{d.totalStations} stns mapped
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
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
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        <span className="font-bold text-slate-900">{d.activeIncidents}</span>
                        <span className="text-slate-400"> / </span>
                        <span className={d.criticalIncidents > 0 ? 'font-bold text-red-700' : 'text-slate-600'}>
                          {d.criticalIncidents} crit
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700">
                        {d.awaitingResponse} unassigned
                      </td>
                      <td className="py-2.5 px-3">
                        {d.activeStateEscalations > 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-900 font-semibold text-[10px]">
                            {d.activeStateEscalations} State ({d.unacknowledgedStateEscalations} unack)
                          </span>
                        ) : d.activeCityEscalations > 0 ? (
                          <span className="text-[11px] text-sky-800 font-medium">
                            {d.activeCityEscalations} City-&gt;Dist
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                        {d.officerCounts.available}/{d.officerCounts.total}
                        {d.officerCounts.unknown > 0 && (
                          <span className="text-slate-400"> ({d.officerCounts.unknown} unk)</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => onInspectDistrict(d.districtId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-bold text-[#0E5AD6] hover:bg-sky-50 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          Oversight
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Major Incident & Escalation Oversight */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div>
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0B1C3D] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                Major Incidents &amp; State Attention Queue
              </h2>
              <p className="text-[11px] text-slate-500">
                Critical, disaster-tagged, and escalated incidents across districts
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-500">{majorIncidents.length} active</span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto flex-1">
            {majorIncidents.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 space-y-1">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
                <div className="font-semibold text-slate-800">No high-severity or escalated incidents active statewide</div>
              </div>
            ) : (
              majorIncidents.slice(0, 15).map(inc => (
                <div key={inc.id} className="p-3.5 hover:bg-slate-50/70 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] uppercase ${urgencyBadgeClass(inc.urgency)}`}>
                          {inc.urgency}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-slate-800">
                          {inc.referenceNumber}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] ${confidenceBadgeClass(inc.confidence, inc.lifecycleState)}`}>
                          {formatConfidenceLabel(inc.confidence)}
                        </span>
                        {inc.openEscalationStatus && (
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${escalationBadgeClass(inc.openEscalationStatus)}`}>
                            {inc.openEscalationAuthority === 'state' ? 'State Esc: ' : 'Dist Esc: '}
                            {formatEscalationStatusLabel(inc.openEscalationStatus)}
                          </span>
                        )}
                      </div>
                      <div className="font-semibold text-slate-900 mt-1 line-clamp-1">{inc.title}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onInspectIncident(inc)}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-bold text-slate-800 hover:bg-slate-100 shrink-0 cursor-pointer"
                    >
                      Inspect
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                    <span>{inc.districtName || inc.districtId}{inc.cityName ? ` / ${inc.cityName}` : ''}</span>
                    <span>{formatLifecycleLabel(inc.lifecycleState)}</span>
                    <span>{inc.activeAssignmentCount} active responder(s)</span>
                    <span>{formatCoordsOrUnavailable(inc.locationLat, inc.locationLng)}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          {recentEscs.length > 0 && (
            <div className="px-4 py-2.5 border-t border-slate-200 bg-amber-50/60 flex items-center justify-between text-xs">
              <span className="text-amber-900 font-semibold">
                {recentEscs.length} recent escalation record(s) tracked across districts
              </span>
              <button
                type="button"
                onClick={onOpenEscalationsTab}
                className="inline-flex items-center gap-1 font-bold text-amber-900 hover:underline cursor-pointer"
              >
                Open Escalations
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Lower Statewide Situational Intelligence Row (Preserved 2D Map + Activity + Trends + Infra Health) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <section
          aria-label="Andhra Pradesh Operational Map"
          className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col gap-3 min-h-[340px]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <MapIcon className="w-4 h-4 text-[#0E5AD6] flex-shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#0B1C3D] truncate">
                Andhra Pradesh – Statewide Situational Map
              </h2>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                stateLinkHealthy
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-amber-50 border-amber-200 text-amber-700'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  stateLinkHealthy ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              />
              <span>{stateLinkHealthy ? 'Live' : 'Cached'}</span>
            </span>
          </div>

          <div className="flex-1 min-h-[270px] rounded-xl overflow-hidden">
            <TacticalMap
              districts={districts}
              incidents={incidents.filter(i => i.status !== 'Closed' && i.status !== 'Resolved')}
              officers={officers}
              selectedIncidentId={selectedIncidentId}
              navigationTarget={(() => {
                const targetInc =
                  incidents.find(i => i.id === selectedIncidentId) ||
                  incidents.find(i => i.status !== 'Closed' && i.status !== 'Resolved' && i.assigneeId) ||
                  null;
                const distObj = targetInc ? districts.find(d => d.id === targetInc.districtId) : null;
                return buildIncidentNavigationTarget(
                  targetInc,
                  officers,
                  [],
                  distObj ? { lat: distObj.centerLat, lng: distObj.centerLng, label: `${distObj.name} Command` } : null
                );
              })()}
              strictRealCoordinates
              showApDistrictGeoJson
              defaultBasemap="satellite"
              isExpandable
              isCommandCenter
              onOpenDistrictHub={distId => onInspectDistrict(distId)}
              onOpenIncident={inc => onSelectIncidentId(inc.id)}
              onInspectIn3D={onOpen3DForTarget}
            />
          </div>
        </section>

        <div className="xl:col-span-4">
          <RecentActivityPanel
            districts={districts}
            incidents={incidents}
            auditLogs={auditLogs}
            referenceTimestamp={snapshotTimestamp}
            loading={loading}
            onOpenDistrict={distId => onInspectDistrict(distId)}
            onOpenIncident={inc => onSelectIncidentId(inc.id)}
          />
        </div>

        <div className="xl:col-span-3 flex flex-col gap-4 justify-between">
          <IncidentTrendsCard
            incidents={incidents}
            referenceTimestamp={snapshotTimestamp}
            loading={loading}
          />
          <InfrastructureHealthCard
            districts={districts}
            health={health}
            isOnline={isOnline}
            authMode={authMode}
          />
        </div>
      </div>

      {/* Quick Audit Trail Bar for Administrative Visibility */}
      {commandSummary && commandSummary.recentAudits.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              Latest Statewide Governance &amp; Escalation Events
            </h3>
            <span className="text-[11px] text-slate-400">Read-only snapshot</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {commandSummary.recentAudits.slice(0, 6).map(log => (
              <div key={log.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-0.5">
                <div className="font-semibold text-slate-900 line-clamp-1">{log.action}</div>
                <div className="text-[10px] text-slate-500 flex items-center justify-between gap-2">
                  <span>{log.actorName || log.userId || 'SYSTEM'} • {log.districtId}</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-2.5 h-2.5" />
                    {formatTimestamp(log.timestamp)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
