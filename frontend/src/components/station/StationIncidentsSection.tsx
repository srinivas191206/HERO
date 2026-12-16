import React from 'react';
import { ExternalLink, FileText, MapPin, Search, ShieldAlert } from 'lucide-react';
import { assignmentBadgeClass, formatTimeAgo, StationIncidentRow } from './stationTypes';

interface Props {
  incidents: StationIncidentRow[];
  viewFilter: 'active' | 'responding' | 'on_scene' | 'all';
  urgencyFilter: string;
  search: string;
  onChangeViewFilter: (v: 'active' | 'responding' | 'on_scene' | 'all') => void;
  onChangeUrgencyFilter: (u: string) => void;
  onChangeSearch: (q: string) => void;
  onOpenDossier: (incidentId: string) => void;
  onCreateAssignmentForIncident: (incident: StationIncidentRow) => void;
}

export const StationIncidentsSection: React.FC<Props> = ({
  incidents,
  viewFilter,
  urgencyFilter,
  search,
  onChangeViewFilter,
  onChangeUrgencyFilter,
  onChangeSearch,
  onOpenDossier,
  onCreateAssignmentForIncident
}) => {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['active', 'Active Assigned'],
              ['responding', 'Responding'],
              ['on_scene', 'On Scene'],
              ['all', 'All Station']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeViewFilter(id)}
              className={`px-2.5 py-1 rounded-lg text-xs border ${
                viewFilter === id
                  ? 'bg-[#0E5AD6] text-white border-sky-500'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={urgencyFilter}
            onChange={e => onChangeUrgencyFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800"
          >
            <option value="">All Urgencies</option>
            <option value="critical">Critical / P1</option>
            <option value="high">High / P2</option>
            <option value="medium">Medium / P3</option>
            <option value="low">Low / P4</option>
          </select>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
            <input
              type="text"
              value={search}
              onChange={e => onChangeSearch(e.target.value)}
              placeholder="Search reference or title…"
              className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-500"
            />
          </div>
        </div>
      </div>

      {incidents.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-8 text-center text-xs text-slate-500">
          No incidents currently assigned to this police station under these filters.
        </div>
      ) : (
        <div className="space-y-2.5">
          {incidents.map(inc => {
            const isCritical = inc.priority === 'P1' || inc.urgency === 'critical';
            return (
              <div
                key={inc.id}
                className="rounded-xl border border-slate-200 bg-white shadow-xs p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1.5 flex-1 min-w-[260px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#0E5AD6]">
                      {inc.referenceNumber || inc.id}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded border font-semibold uppercase ${
                        isCritical
                          ? 'bg-rose-500/20 text-red-700 border-rose-500/40'
                          : 'bg-slate-100 text-slate-700 border-slate-300'
                      }`}
                    >
                      {inc.urgency || inc.priority}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                      Lifecycle: {inc.lifecycleState || inc.status}
                    </span>
                    {inc.latestStationAssignmentStatus && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded border ${assignmentBadgeClass(
                          inc.latestStationAssignmentStatus
                        )}`}
                      >
                        Assignment: {inc.latestStationAssignmentStatus}
                      </span>
                    )}
                    {inc.mergedIntoIncidentId && (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-amber-700 border border-amber-500/30">
                        Merged Duplicate → {inc.mergedIntoIncidentId}
                      </span>
                    )}
                  </div>

                  <div className="text-sm font-semibold text-slate-900">{inc.title}</div>
                  {inc.description && (
                    <div className="text-xs text-slate-500 line-clamp-2">{inc.description}</div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    {inc.lat != null && inc.lng != null && (
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-[#0E5AD6]" />
                        {Number(inc.lat).toFixed(4)}, {Number(inc.lng).toFixed(4)}
                      </span>
                    )}
                    <span>Assignments at Station: {inc.stationAssignmentCount}</span>
                    <span>Evidence: {inc.evidenceCount}</span>
                    <span>Reported {formatTimeAgo(inc.timestamp)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenDossier(inc.id)}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-900 border border-slate-300 flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Inspect Dossier
                  </button>
                  <button
                    type="button"
                    onClick={() => onCreateAssignmentForIncident(inc)}
                    className="px-3 py-1.5 rounded-lg bg-[#0E5AD6] hover:bg-[#0B49B0] text-xs text-white font-medium flex items-center gap-1.5"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Coordinate Unit
                  </button>
                  {inc.lat != null && inc.lng != null && (Math.abs(inc.lat) >= 0.0001 || Math.abs(inc.lng) >= 0.0001) && (
                    <a
                      href={`/explorer-3d?lat=${inc.lat}&lng=${inc.lng}&select=${encodeURIComponent(
                        inc.referenceNumber || inc.title
                      )}`}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 text-xs text-slate-700 border border-slate-200 flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      3D GIS
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
