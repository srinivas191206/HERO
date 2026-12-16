import React from 'react';
import {
  Activity,
  AlertCircle,
  Building2,
  CheckCircle2,
  Clock,
  ClipboardCheck,
  Radio,
  Shield,
  Users
} from 'lucide-react';
import {
  assignmentBadgeClass,
  formatTimeAgo,
  StationOverviewData,
  StationSectionTab
} from './stationTypes';

interface Props {
  overview: StationOverviewData;
  onSelectTab: (tab: StationSectionTab) => void;
  onOpenIncident: (incidentId: string) => void;
  onAcknowledgeAssignment: (assignmentId: string) => void;
}

export const StationDashboardSection: React.FC<Props> = ({
  overview,
  onSelectTab,
  onOpenIncident,
  onAcknowledgeAssignment
}) => {
  const { station, summary, recentIncidents, pendingAssignments, recentActivity, assignmentsByStatus } = overview;
  const isUnmappedLegacyStation = !station.cityId && !station.isCampusHackathonWorkspace;

  return (
    <div className="space-y-4">
      {/* Station Profile Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Building2 className="w-5 h-5 text-[#0E5AD6]" />
            <h2 className="text-base font-extrabold text-[#0B1C3D]">{station.name}</h2>
            {station.code && (
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                {station.code}
              </span>
            )}
            {station.isCampusHackathonWorkspace && (
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-semibold">
                Campus Test / Hackathon Workspace
              </span>
            )}
            {isUnmappedLegacyStation && (
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-semibold">
                Unmapped Legacy APSAC Station
              </span>
            )}
          </div>
          <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
            <span>District: <strong className="text-slate-900">{station.districtName || station.districtId}</strong></span>
            <span>Jurisdiction: <strong className="text-slate-900">{station.cityName || (station.isCampusHackathonWorkspace ? 'Aditya University' : 'Unmapped Legacy APSAC Station')}</strong></span>
            {station.circleName && <span>Circle: <strong className="text-slate-900">{station.circleName}</strong></span>}
            {station.phoneNo && <span>Duty Desk: <strong className="text-slate-900">{station.phoneNo}</strong></span>}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onSelectTab('assignments')}
            className="px-3.5 py-2 rounded-xl bg-[#0E5AD6] hover:bg-[#0B49B0] text-white text-xs font-semibold cursor-pointer transition"
          >
            Manage Assignments ({summary.totalActiveAssignments})
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('personnel')}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold border border-slate-200 cursor-pointer transition"
          >
            Officers &amp; Teams ({summary.totalOfficers})
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Active Station Incidents</span>
            <Activity className="w-4 h-4 text-[#0E5AD6]" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-[#0B1C3D]">{summary.activeIncidents}</div>
          <div className="text-[11px] text-red-700 font-medium mt-0.5">
            {summary.criticalIncidents} critical / P1
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Pending Ack / Attention</span>
            <AlertCircle className={`w-4 h-4 ${summary.pendingAcknowledgement > 0 ? 'text-amber-600' : 'text-slate-500'}`} />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-amber-700">{summary.pendingAcknowledgement}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.delayedAttentionCount} exceeding ack SLA
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Field Progress</span>
            <ClipboardCheck className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-[#0B1C3D]">
            {summary.enRouteAssignments + summary.onSceneAssignments}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.enRouteAssignments} en route · {summary.onSceneAssignments} on scene
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs p-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Officer Readiness</span>
            <Users className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-emerald-700">
            {summary.availableOfficers} / {summary.totalOfficers}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.busyOfficers} busy · {summary.unavailableOfficers + summary.unknownOfficers} offline/unknown
          </div>
        </div>
      </div>

      {/* Response Progress & Pending Acknowledgements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Radio className="w-4 h-4 text-amber-600" />
              Assignments Awaiting Acknowledgement
            </h3>
            <button
              type="button"
              onClick={() => onSelectTab('assignments')}
              className="text-xs text-[#0E5AD6] hover:text-[#0E5AD6]"
            >
              Open Queue →
            </button>
          </div>

          {pendingAssignments.length === 0 ? (
            <div className="text-xs text-slate-500 py-4 text-center border border-slate-200 rounded-lg bg-slate-50">
              No unacknowledged incoming assignments right now.
            </div>
          ) : (
            <div className="space-y-2">
              {pendingAssignments.map(a => (
                <div
                  key={a.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-[200px]">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {a.incidentReferenceNumber || a.incidentId}
                      </span>
                      <span className={`text-[10px] px-2 py-0.5 rounded border ${assignmentBadgeClass(a.status)}`}>
                        {a.status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-700 truncate max-w-xs">
                      {a.incidentTitle || 'Emergency Assignment'} · Target: {a.assigneeName || a.assigneeId}
                    </div>
                    <div className="text-[11px] text-slate-500">Assigned {formatTimeAgo(a.assignedAt)}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onAcknowledgeAssignment(a.id)}
                      className="px-2.5 py-1 rounded bg-[#0E5AD6] hover:bg-[#0B49B0] text-white text-xs font-medium"
                    >
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenIncident(a.incidentId)}
                      className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs"
                    >
                      Inspect
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Assignment Breakdown + Personnel Readiness */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#0E5AD6]" />
            Response Breakdown &amp; Readiness
          </h3>

          <div className="grid grid-cols-3 gap-2 text-xs">
            {[
              ['Assigned', (assignmentsByStatus.pending || 0) + (assignmentsByStatus.assigned || 0)],
              ['Acknowledged', assignmentsByStatus.acknowledged || 0],
              ['En Route', assignmentsByStatus.en_route || 0],
              ['On Scene', (assignmentsByStatus.on_scene || 0) + (assignmentsByStatus.assistance_provided || 0)],
              ['Completed', assignmentsByStatus.completed || 0],
              ['Attention', (assignmentsByStatus.unable_to_locate || 0) + (assignmentsByStatus.unavailable || 0)]
            ].map(([label, count]) => (
              <div key={String(label)} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">{label}</div>
                <div className="text-lg font-bold text-slate-900">{count}</div>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-700">
              Teams: <strong>{summary.teamsCount}</strong> · Station Facilities/Units: <strong>{summary.facilitiesCount}</strong>
            </span>
            <button
              type="button"
              onClick={() => onSelectTab('incidents')}
              className="text-[#0E5AD6] hover:text-[#0E5AD6]"
            >
              View Live Incidents ({recentIncidents.length}) →
            </button>
          </div>
        </div>
      </div>

      {/* Recent Station Activity */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            Recent Station Timeline Activity
          </h3>
          <button
            type="button"
            onClick={() => onSelectTab('history')}
            className="text-xs text-slate-500 hover:text-slate-800"
          >
            Station History →
          </button>
        </div>
        {recentActivity.length === 0 ? (
          <div className="text-xs text-slate-500 py-3">No recent timeline events for this station yet.</div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {recentActivity.slice(0, 6).map(ev => (
              <div key={ev.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#0E5AD6] shrink-0" />
                  <span className="font-mono text-[11px] text-[#0E5AD6] shrink-0">
                    {ev.incidentReferenceNumber || ev.incidentId}
                  </span>
                  <span className="text-slate-800 truncate">{ev.summary}</span>
                </div>
                <span className="text-[11px] text-slate-500 shrink-0">
                  {ev.actorName || 'System'} · {formatTimeAgo(ev.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
