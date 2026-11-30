'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  MapPin,
  Navigation,
  PhoneCall,
  Radio,
  ShieldOff,
  Siren,
  XCircle
} from 'lucide-react';
import { DistrictSummary, Incident, PoliceStation, User } from '../../types';
import {
  buildIncidentNavigationTarget,
  CredentialsDirectoryPayload,
  resolveIncidentCredentials
} from '../../utils/dispatchNavigation';
import { matchApDistrict, matchApDistrictByCoords } from '../../utils/apDistricts';
import {
  deriveSosVerificationState,
  extractReporterPhone,
  extractSosBreadcrumbs,
  hasCitizenStopSignal,
  isSafeWalkSosIncident
} from '../../utils/sosTrailUtils';

interface SafeWalkSosMonitorCardProps {
  incidents: Incident[];
  districts?: DistrictSummary[];
  stations?: PoliceStation[];
  officers?: User[];
  credentials?: CredentialsDirectoryPayload | null;
  selectedIncidentId?: string | null;
  onLocateIncident?: (incident: Incident) => void;
  onResolveStatus: (
    incidentId: string,
    status: 'Resolved' | 'Closed',
    reason: 'false_alarm' | 'assisted'
  ) => Promise<void> | void;
  onKeepTrackingOrDispatch: (incident: Incident) => void;
  onRouteToDistrict?: (incidentId: string, districtId: string) => Promise<void> | void;
  onQuickDispatchOfficer?: (officerId: string, incidentId: string, teamId?: string | null) => Promise<void> | void;
}

export const SafeWalkSosMonitorCard: React.FC<SafeWalkSosMonitorCardProps> = ({
  incidents,
  districts = [],
  stations = [],
  officers = [],
  credentials = null,
  selectedIncidentId,
  onLocateIncident,
  onResolveStatus,
  onKeepTrackingOrDispatch,
  onRouteToDistrict,
  onQuickDispatchOfficer
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [routeSelections, setRouteSelections] = useState<Record<string, string>>({});
  const [dispatchSelections, setDispatchSelections] = useState<Record<string, string>>({});

  const activeSosIncidents = incidents
    .filter(
      inc =>
        inc.priority === 'P1' &&
        inc.status !== 'Closed' &&
        inc.status !== 'Resolved'
    )
    .sort((a, b) => {
      const aSw = isSafeWalkSosIncident(a) ? 0 : 1;
      const bSw = isSafeWalkSosIncident(b) ? 0 : 1;
      if (aSw !== bSw) return aSw - bSw;
      return b.timestamp - a.timestamp;
    });

  if (activeSosIncidents.length === 0) {
    return null;
  }

  const handleAction = async (
    incidentId: string,
    status: 'Resolved' | 'Closed',
    reason: 'false_alarm' | 'assisted'
  ) => {
    setBusyId(incidentId);
    try {
      await onResolveStatus(incidentId, status, reason);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-label="SafeWalk Live Citizen SOS & Call-First Verification Queue"
      className="bg-white border-2 border-red-200 rounded-2xl shadow-sm p-4 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-red-100">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0">
            <Siren className="w-5 h-5 animate-pulse" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-black uppercase tracking-tight text-red-700 flex items-center gap-2">
              Active P1 Emergency SOS &amp; Call-First Verification ({activeSosIncidents.length})
            </h2>
            <p className="text-[11px] font-medium text-slate-500">
              Live 30s citizen GPS trails • Call reporter first to confirm False Alarm, Assisted, or Keep Tracking
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 border border-red-200 text-red-700 text-[10px] font-black uppercase shrink-0">
          <Radio className="w-3 h-3 animate-ping" aria-hidden="true" />
          30s Live Trail
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {activeSosIncidents.map(inc => {
          const breadcrumbs = extractSosBreadcrumbs(inc);
          const phone = extractReporterPhone(inc);
          const stopSignal = hasCitizenStopSignal(inc);
          const vState = deriveSosVerificationState(inc);
          const latestPoint = breadcrumbs[breadcrumbs.length - 1];
          const autoDistrict = matchApDistrictByCoords(
            latestPoint?.lat ?? inc.locationLat,
            latestPoint?.lng ?? inc.locationLng
          );
          const matchedDistrictRow =
            (autoDistrict
              ? districts.find(
                  d =>
                    d.code.toLowerCase() === autoDistrict.code.toLowerCase() ||
                    matchApDistrict(d.name)?.code === autoDistrict.code
                )
              : null) || districts.find(d => d.id === inc.districtId);

          const selectedRouteDist =
            routeSelections[inc.id] || inc.districtId || matchedDistrictRow?.id || districts[0]?.id || '';

          const sortedRescueOfficers = [...officers].sort((a, b) => {
            const aRescue = a.teamId === 't_rescue' || /rescue/i.test(a.teamName || '') ? 0 : 1;
            const bRescue = b.teamId === 't_rescue' || /rescue/i.test(b.teamName || '') ? 0 : 1;
            if (aRescue !== bRescue) return aRescue - bRescue;
            const aAvail = a.status === 'Available' || a.status === 'Patrolling' ? 0 : 1;
            const bAvail = b.status === 'Available' || b.status === 'Patrolling' ? 0 : 1;
            return aAvail - bAvail;
          });
          const selectedDispatchOfficerId =
            dispatchSelections[inc.id] || inc.assigneeId || sortedRescueOfficers[0]?.id || '';

          const isSelected = selectedIncidentId === inc.id;
          const isBusy = busyId === inc.id;
          const resolvedCreds = resolveIncidentCredentials(inc, credentials, districts, officers);
          const navPreview = buildIncidentNavigationTarget(inc, officers, stations);

          return (
            <article
              key={inc.id}
              className={`rounded-2xl border p-3.5 space-y-3 transition ${
                isSelected
                  ? 'border-sky-400 bg-sky-50/40 ring-1 ring-sky-200'
                  : 'border-red-200/80 bg-red-50/20 hover:border-red-300'
              }`}
            >
              {/* Top ID + Status Badges */}
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-black uppercase">
                      {inc.priority}
                    </span>
                    <span className="font-mono text-[10px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full">
                      ID: {inc.id.slice(0, 14)}{inc.id.length > 14 ? '…' : ''}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                        vState.verificationStatus === 'escalated_state'
                          ? 'bg-red-600 text-white border-red-700'
                          : vState.verificationStatus === 'dispatched_rescue'
                            ? 'bg-sky-100 text-sky-800 border-sky-300'
                            : vState.verificationStatus === 'assigned_district'
                              ? 'bg-indigo-100 text-indigo-800 border-indigo-300'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {vState.verificationStatus === 'escalated_state'
                        ? `AUTO-ESCALATED (${vState.pingCount} Pings)`
                        : `${vState.verificationStatus.replace('_', ' ')} (${vState.pingCount}p)`}
                    </span>
                    {(inc.policeStationName || autoDistrict) && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[9px] font-black">
                        AUTO-PUSHED → {matchedDistrictRow?.name || autoDistrict?.district || inc.districtId}
                        {inc.policeStationName ? ` • ${inc.policeStationName} PS` : ''}
                      </span>
                    )}
                    {stopSignal && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-[9px] font-black uppercase">
                        <ShieldOff className="w-3 h-3" aria-hidden="true" />
                        Safe Signal — Call to Verify
                      </span>
                    )}
                  </div>
                  <h3 className="text-xs sm:text-sm font-black text-slate-900 mt-1 truncate">
                    {inc.title}
                  </h3>
                </div>

                <span
                  className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border shrink-0 ${
                    inc.status === 'Dispatched'
                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : 'bg-red-50 text-red-700 border-red-200'
                  }`}
                >
                  {inc.status}
                </span>
              </div>

              {/* Telemetry & Caller Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono bg-white border border-slate-200/80 rounded-xl p-2.5">
                <div>
                  <span className="text-[9px] uppercase font-sans font-bold text-slate-400 block">Caller Phone</span>
                  <span className="font-bold text-slate-900">{phone || inc.reporterId}</span>
                </div>
                <div>
                  <span className="text-[9px] uppercase font-sans font-bold text-slate-400 block">Latest GPS</span>
                  <span className="font-bold text-slate-900">
                    {latestPoint
                      ? `${latestPoint.lat.toFixed(4)}, ${latestPoint.lng.toFixed(4)}`
                      : inc.locationLat != null && inc.locationLng != null
                        ? `${inc.locationLat.toFixed(4)}, ${inc.locationLng.toFixed(4)}`
                        : 'Pending'}
                  </span>
                </div>
                <div>
                  <span className="text-[9px] uppercase font-sans font-bold text-slate-400 block">Assigned Officer &amp; Route</span>
                  <span className="font-bold text-sky-700">
                    {resolvedCreds.officer
                      ? `${resolvedCreds.officer.label}${navPreview?.distanceLabel ? ` · ${navPreview.distanceLabel} (~${navPreview.etaMinutes}m)` : ''}`
                      : 'Awaiting PS Dispatch'}
                  </span>
                </div>
              </div>

              {/* Quick Portal & Officer Login Credentials Strip (for live verification switching) */}
              {(resolvedCreds.district || resolvedCreds.station || resolvedCreds.officer) && (
                <div className="bg-slate-900 text-slate-100 rounded-xl px-3 py-2 text-[10px] font-mono flex flex-wrap items-center gap-x-4 gap-y-1">
                  {resolvedCreds.district && (
                    <span>
                      <strong className="text-sky-300">District ({resolvedCreds.district.label}):</strong>{' '}
                      {resolvedCreds.district.badgeNumber} / <span className="text-emerald-300">{resolvedCreds.district.pin}</span>
                    </span>
                  )}
                  {resolvedCreds.station && (
                    <span>
                      <strong className="text-amber-300">PS ({resolvedCreds.station.label}):</strong>{' '}
                      {resolvedCreds.station.badgeNumber} / <span className="text-emerald-300">{resolvedCreds.station.pin}</span>
                    </span>
                  )}
                  {resolvedCreds.officer && (
                    <span>
                      <strong className="text-emerald-300">Officer ({resolvedCreds.officer.status || 'Assigned'}):</strong>{' '}
                      {resolvedCreds.officer.badgeNumber} / <span className="text-emerald-300">{resolvedCreds.officer.pin}</span>
                    </span>
                  )}
                </div>
              )}

              {/* Call Reporter + Map Locate Row */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {phone ? (
                  <a
                    href={`tel:${phone}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-black text-[11px] transition shadow-xs"
                  >
                    <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                    Call Reporter ({phone})
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-500 font-bold text-[11px]">
                    <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                    No Direct Phone ({inc.reporterId})
                  </span>
                )}

                {onLocateIncident && (
                  <button
                    type="button"
                    onClick={() => onLocateIncident(inc)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 font-bold text-[11px] cursor-pointer transition"
                  >
                    <MapPin className="w-3.5 h-3.5 text-red-600" aria-hidden="true" />
                    {resolvedCreds.officer ? 'Show Mapped Officer Route' : 'Show Live Trail'}
                  </button>
                )}
              </div>

              {/* Call-First Resolution Buttons */}
              <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleAction(inc.id, 'Closed', 'false_alarm')}
                  className="flex-1 min-w-[140px] py-1.5 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 transition"
                >
                  <XCircle className="w-3.5 h-3.5 text-slate-600 shrink-0" aria-hidden="true" />
                  Answered → False Alarm
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleAction(inc.id, 'Resolved', 'assisted')}
                  className="flex-1 min-w-[145px] py-1.5 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 transition"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Answered → Assisted
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onKeepTrackingOrDispatch(inc)}
                  className="flex-1 min-w-[155px] py-1.5 px-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-black flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 transition"
                >
                  <Navigation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  No Answer → Track / Dispatch
                </button>
              </div>

              {/* State Admin District Override (auto-pushes simultaneously to District + matching Police Station on change) */}
              {onRouteToDistrict && districts.length > 0 && (
                <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-black uppercase text-indigo-700 text-[10px]">Override District (+ Auto PS):</span>
                  <select
                    value={selectedRouteDist}
                    disabled={isBusy}
                    onChange={async e => {
                      const nextDist = e.target.value;
                      setRouteSelections(prev => ({
                        ...prev,
                        [inc.id]: nextDist
                      }));
                      if (!nextDist) return;
                      setBusyId(inc.id);
                      try {
                        await onRouteToDistrict(inc.id, nextDist);
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="flex-1 min-w-[170px] px-2 py-1 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
                  >
                    {districts.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* District Command Rescue Team / Police Officer Quick Dispatch */}
              {onQuickDispatchOfficer && sortedRescueOfficers.length > 0 && (
                <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-black uppercase text-sky-700 text-[10px]">Rescue Team:</span>
                  <select
                    value={selectedDispatchOfficerId}
                    onChange={e =>
                      setDispatchSelections(prev => ({
                        ...prev,
                        [inc.id]: e.target.value
                      }))
                    }
                    className="flex-1 min-w-[150px] px-2 py-1 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
                  >
                    {sortedRescueOfficers.map(off => (
                      <option key={off.id} value={off.id}>
                        {off.name} ({off.teamName || (off.teamId === 't_rescue' ? 'Rescue Squad' : off.badgeNumber)}) · {off.status}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isBusy || !selectedDispatchOfficerId}
                    onClick={async () => {
                      const targetOff = sortedRescueOfficers.find(o => o.id === selectedDispatchOfficerId);
                      setBusyId(inc.id);
                      try {
                        await onQuickDispatchOfficer(
                          selectedDispatchOfficerId,
                          inc.id,
                          targetOff?.teamId || 't_rescue'
                        );
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-black text-[10px] uppercase cursor-pointer disabled:opacity-50"
                  >
                    {inc.assigneeId ? 'Re-Assign Rescue' : 'Assign Police / Rescue'}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
};
