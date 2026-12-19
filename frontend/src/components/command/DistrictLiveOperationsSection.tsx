'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Compass,
  Eye,
  FileText,
  Filter,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  X
} from 'lucide-react';
import type { City } from '../../types';
import { DistrictPortalService } from '../../services/district/DistrictPortalService';
import { BroadcastPanel } from '../shared/BroadcastPanel';
import { R2PriorityAllocationPanel } from '../city/R2PriorityAllocationPanel';
import {
  confidenceBadgeClass,
  escalationBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatTimestamp,
  isCampusTestWorkspace,
  CAMPUS_TEST_WORKSPACE_LABEL,
  urgencyBadgeClass
} from '../city/cityStatusFormatters';

interface DistrictLiveOperationsSectionProps {
  token: string | null;
  districtId?: string | null;
  cities: City[];
  refreshKey?: number;
  initialIncidentId?: string | null;
  onClearInitialIncidentId?: () => void;
  onInspectIn3D?: (target: { id?: string; name: string; lat: number; lng: number }) => void;
  onOpenCoordinate?: (incidentId: string) => void;
  onOpenEscalateState?: (incidentId: string) => void;
}

export function DistrictLiveOperationsSection({
  token,
  districtId,
  cities,
  refreshKey = 0,
  initialIncidentId,
  onClearInitialIncidentId,
  onInspectIn3D,
  onOpenCoordinate,
  onOpenEscalateState
}: DistrictLiveOperationsSectionProps) {
  const [view, setView] = useState<string>('active');
  const [cityFilterId, setCityFilterId] = useState<string>('all');
  const [urgency, setUrgency] = useState<string>('all');
  const [category, setCategory] = useState<string>('all');
  const [verification, setVerification] = useState<string>('all');
  const [escalationStatus, setEscalationStatus] = useState<string>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);

  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [viewCounts, setViewCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [dossierId, setDossierId] = useState<string | null>(initialIncidentId || null);
  const [dossier, setDossier] = useState<any | null>(null);
  const [loadingDossier, setLoadingDossier] = useState<boolean>(false);

  useEffect(() => {
    if (initialIncidentId) {
      setDossierId(initialIncidentId);
    }
  }, [initialIncidentId]);

  const loadIncidents = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      try {
        const fromTs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : undefined;
        const toTs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : undefined;
        const res = await DistrictPortalService.fetchLiveIncidents(
          token,
          {
            districtId,
            view,
            cityFilterId,
            urgency,
            category,
            verification,
            escalationStatus,
            search,
            fromTs: fromTs && Number.isFinite(fromTs) ? fromTs : undefined,
            toTs: toTs && Number.isFinite(toTs) ? toTs : undefined,
            sort: 'urgency',
            page,
            pageSize: 20
          },
          signal
        );
        if (signal?.aborted) return;
        setItems(res.items || []);
        setTotal(res.total || 0);
        setViewCounts(res.viewCounts || {});
        setErrorMsg(null);
      } catch (err: any) {
        if (!signal?.aborted) {
          setErrorMsg(err?.message || 'Failed to load district live operations queue.');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, districtId, view, cityFilterId, urgency, category, verification, escalationStatus, search, fromDate, toDate, page]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadIncidents(controller.signal);
    return () => controller.abort();
  }, [loadIncidents, refreshKey]);

  useEffect(() => {
    if (!dossierId || !token) {
      setDossier(null);
      return;
    }
    const controller = new AbortController();
    setLoadingDossier(true);
    DistrictPortalService.fetchIncidentDossier(token, dossierId, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setDossier(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setDossier(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDossier(false);
      });
    return () => controller.abort();
  }, [dossierId, token, refreshKey]);

  const views = [
    { id: 'active', label: `Active (${viewCounts.active ?? 0})` },
    { id: 'awaiting_verification', label: `Awaiting Verification (${viewCounts.awaiting_verification ?? 0})` },
    { id: 'confirmed', label: `Confirmed (${viewCounts.confirmed ?? 0})` },
    { id: 'responding', label: `Responding (${viewCounts.responding ?? 0})` },
    { id: 'on_scene', label: `On Scene (${viewCounts.on_scene ?? 0})` },
    { id: 'resolved', label: `Resolved (${viewCounts.resolved ?? 0})` },
    { id: 'all', label: 'All Operational' }
  ];

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-black text-slate-900">District Live Operations</h2>
            <p className="text-xs text-slate-500">
              Cross-jurisdiction incident oversight across your District. Local verification and routine dispatch remain anchored at City / Station portals.
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadIncidents()}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* Status Queue Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {views.map(v => (
            <button
              key={v.id}
              type="button"
              onClick={() => {
                setView(v.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                view === v.id
                  ? 'bg-[#0B2348] text-white border-[#0B2348]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>

        {/* Filters Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5 text-xs pt-1">
          <div className="relative xl:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search reference, title, station, phone..."
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-sky-500"
            />
          </div>

          <select
            value={cityFilterId}
            onChange={e => {
              setCityFilterId(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
          >
            <option value="all">All Jurisdictions</option>
            {cities.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.jurisdictionType})
              </option>
            ))}
            <option value="unmapped">Unmapped / Rural</option>
          </select>

          <select
            value={urgency}
            onChange={e => {
              setUrgency(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
          >
            <option value="all">All Urgencies</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={verification}
            onChange={e => {
              setVerification(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
          >
            <option value="all">All Verification</option>
            <option value="verified">Verified / Confirmed</option>
            <option value="unverified">Unverified / Pending</option>
            <option value="unable_to_verify">Unable to Verify</option>
          </select>

          <select
            value={escalationStatus}
            onChange={e => {
              setEscalationStatus(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
          >
            <option value="all">All Escalation States</option>
            <option value="escalated">Escalated</option>
            <option value="awaiting_ack">Awaiting Ack</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="not_escalated">Not Escalated</option>
          </select>

          <div className="flex gap-1.5">
            <input
              type="date"
              value={fromDate}
              onChange={e => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              className="w-1/2 px-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px]"
              title="From Date"
            />
            <input
              type="date"
              value={toDate}
              onChange={e => {
                setToDate(e.target.value);
                setPage(1);
              }}
              className="w-1/2 px-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px]"
              title="To Date"
            />
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Operational Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500 font-black">
              <tr>
                <th className="py-3 px-3">Ref / Incident</th>
                <th className="py-3 px-3">Urgency &amp; State</th>
                <th className="py-3 px-3">Verification</th>
                <th className="py-3 px-3">Jurisdiction &amp; Station</th>
                <th className="py-3 px-3">Dispatch / Escalation</th>
                <th className="py-3 px-3">Updated</th>
                <th className="py-3 px-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map(inc => (
                <tr key={inc.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-3">
                    <div className="font-mono font-bold text-[#0B2348]">{inc.referenceNumber}</div>
                    <div className="font-bold text-slate-900 mt-0.5">{inc.title}</div>
                    <div className="text-[11px] text-slate-500 line-clamp-1">{inc.description}</div>
                  </td>
                  <td className="py-3 px-3 space-y-1">
                    <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] ${urgencyBadgeClass(inc.urgency)}`}>
                      {inc.urgency?.toUpperCase()}
                    </span>
                    <div className="text-[11px] font-semibold text-slate-700">
                      {formatLifecycleLabel(inc.lifecycleState)}
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full border text-[10px] ${confidenceBadgeClass(
                        inc.confidence,
                        inc.lifecycleState
                      )}`}
                    >
                      {formatConfidenceLabel(inc.confidence)}
                    </span>
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-bold text-slate-800">{inc.cityName || 'Unmapped / Rural'}</div>
                    <div className="text-[11px] text-slate-500">
                      {inc.policeStationName || 'No Station'}
                      {isCampusTestWorkspace(inc.policeStationId) && (
                        <span className="ml-1 inline-block px-1.5 py-0.2 rounded bg-violet-100 text-violet-900 text-[9px] font-bold">
                          {CAMPUS_TEST_WORKSPACE_LABEL}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3 space-y-1">
                    <div className="text-[11px] text-slate-700">
                      Assignments: <strong>{inc.activeAssignmentCount ?? 0}</strong> active /{' '}
                      {inc.assignmentCount ?? 0} total
                    </div>
                    {inc.latestEscalationStatus && (
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full border text-[10px] ${escalationBadgeClass(
                          inc.latestEscalationStatus
                        )}`}
                      >
                        {formatEscalationStatusLabel(inc.latestEscalationStatus)}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-[11px] font-mono text-slate-500">
                    {formatTimestamp(inc.updatedAt || inc.timestamp)}
                  </td>
                  <td className="py-3 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => setDossierId(inc.id)}
                      className="px-2.5 py-1 rounded-lg bg-[#0B2348] hover:bg-[#1557A6] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      Dossier
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && items.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-500">
                    No incidents matched the selected District Live Operations filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>
            Showing {items.length} of {total} matched records
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span className="font-mono font-bold">Page {page}</span>
            <button
              type="button"
              disabled={page * 20 >= total}
              onClick={() => setPage(p => p + 1)}
              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Incident Dossier Modal (Oversight Read-Only + Authorized District Coordination/State Escalation Links) */}
      {dossierId && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-4xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0B2348] text-white flex items-center justify-between">
              <div>
                <div className="text-[10px] font-black uppercase tracking-wider text-sky-200">
                  District Incident Dossier (Oversight &amp; Coordination)
                </div>
                <div className="text-sm font-black">
                  {dossier?.incident?.referenceNumber || dossierId} — {dossier?.incident?.title || 'Loading...'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDossierId(null);
                  onClearInitialIncidentId?.();
                }}
                className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {loadingDossier && !dossier ? (
                <div className="py-12 text-center text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading incident dossier...
                </div>
              ) : dossier?.incident ? (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <div className="text-[10px] font-bold uppercase text-slate-400">State &amp; Verification</div>
                      <div className="font-bold text-slate-900">{formatLifecycleLabel(dossier.incident.lifecycleState)}</div>
                      <div>{formatConfidenceLabel(dossier.incident.confidence)}</div>
                      <div className="text-slate-500">Urgency: {dossier.incident.urgency?.toUpperCase()}</div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <div className="text-[10px] font-bold uppercase text-slate-400">Ownership Preserved</div>
                      <div className="font-bold text-slate-900">
                        {dossier.incident.cityName || 'Unmapped / Rural'}
                      </div>
                      <div className="text-slate-700">
                        Station: {dossier.incident.policeStationName || 'Unassigned'}
                        {isCampusTestWorkspace(dossier.incident.policeStationId) && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-violet-100 text-violet-900 text-[9px] font-bold">
                            {CAMPUS_TEST_WORKSPACE_LABEL}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <div className="text-[10px] font-bold uppercase text-slate-400">Coordinates &amp; Actions</div>
                      <div className="font-mono text-slate-800 flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-sky-600" />
                        {formatCoordsOrUnavailable(dossier.incident.locationLat, dossier.incident.locationLng)}
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {onOpenCoordinate && (
                          <button
                            type="button"
                            onClick={() => {
                              const id = dossier.incident.id;
                              setDossierId(null);
                              onOpenCoordinate(id);
                            }}
                            className="px-2 py-1 rounded-lg bg-[#0B2348] text-white text-[10px] font-bold cursor-pointer"
                          >
                            Coordinate Support
                          </button>
                        )}
                        {onOpenEscalateState && (
                          <button
                            type="button"
                            onClick={() => {
                              const id = dossier.incident.id;
                              setDossierId(null);
                              onOpenEscalateState(id);
                            }}
                            className="px-2 py-1 rounded-lg bg-indigo-700 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <ArrowUpRight className="w-3 h-3" />
                            Escalate to State
                          </button>
                        )}
                        {onInspectIn3D &&
                          dossier.incident.locationLat != null &&
                          dossier.incident.locationLng != null && (
                            <button
                              type="button"
                              onClick={() => {
                                onInspectIn3D({
                                  id: dossier.incident.id,
                                  name: dossier.incident.title,
                                  lat: dossier.incident.locationLat,
                                  lng: dossier.incident.locationLng
                                });
                                setDossierId(null);
                              }}
                              className="px-2 py-1 rounded-lg bg-sky-100 text-sky-900 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Compass className="w-3 h-3" />
                              3D GIS
                            </button>
                          )}
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Description</div>
                    <p className="text-slate-700 leading-relaxed">{dossier.incident.description || 'No description.'}</p>
                  </div>

                  {/* Linked Events, Assignments, Evidence Metadata */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="border border-slate-200 rounded-xl p-3 space-y-2">
                      <div className="font-black text-slate-800">
                        Dispatch Assignments ({dossier.assignments?.length || 0})
                      </div>
                      {(dossier.assignments || []).length === 0 ? (
                        <div className="text-slate-400">No assignments dispatched yet.</div>
                      ) : (
                        <div className="space-y-1.5 max-h-40 overflow-y-auto">
                          {dossier.assignments.map((a: any) => (
                            <div key={a.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
                              <div>
                                <div className="font-bold">{a.assigneeName || a.assigneeId}</div>
                                <div className="text-[10px] text-slate-500">
                                  {a.assigneeType} • {a.cityName || a.policeStationName || 'District'}
                                  {String(a.metadata || '').includes('"crossJurisdictionSupport":true') && (
                                    <span className="ml-1 text-indigo-700 font-bold">(Cross-City Support)</span>
                                  )}
                                </div>
                              </div>
                              <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-bold self-start">
                                {a.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="border border-slate-200 rounded-xl p-3 space-y-2">
                      <div className="font-black text-slate-800">
                        Linked Events ({dossier.events?.length || 0}) &amp; Evidence ({dossier.evidence?.length || 0})
                      </div>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {(dossier.events || []).map((ev: any) => (
                          <div key={ev.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                            <div className="font-bold">
                              {ev.sourceType} • {ev.eventType}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {formatTimestamp(ev.receivedAt)} • Delivery: {ev.deliveryStatus}
                            </div>
                          </div>
                        ))}
                        {(dossier.evidence || []).map((e: any) => (
                          <div key={e.id} className="p-2 rounded-lg bg-emerald-50/50 border border-emerald-200">
                            <div className="font-bold">Evidence: {e.description}</div>
                            <div className="text-[10px] font-mono text-slate-600">
                              Hash: {e.hash?.slice(0, 14)}... • {e.hashVerified ? 'Verified' : 'Mismatch'}
                            </div>
                          </div>
                        ))}
                        {(dossier.events?.length || 0) === 0 && (dossier.evidence?.length || 0) === 0 && (
                          <div className="text-slate-400">No linked events or evidence metadata recorded.</div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Timeline */}
                  <div className="border border-slate-200 rounded-xl p-3 space-y-2">
                    <div className="font-black text-slate-800 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[#1557A6]" />
                      Operational Timeline ({dossier.timeline?.length || 0})
                    </div>
                    <div className="space-y-1.5 max-h-44 overflow-y-auto">
                      {(dossier.timeline || []).map((t: any) => (
                        <div key={t.id} className="flex justify-between gap-2 py-1 border-b border-slate-100 last:border-0">
                          <div>
                            <span className="font-mono text-[10px] text-slate-500 mr-1.5">[{t.eventType}]</span>
                            <span className="text-slate-800">{t.summary}</span>
                          </div>
                          <span className="font-mono text-[10px] text-slate-400 whitespace-nowrap">
                            {formatTimestamp(t.occurredAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-8 text-center text-red-600">Failed to load incident dossier.</div>
              )}
            </div>
          </div>
        </div>
      )}
      <BroadcastPanel token={token} scopeLabel="District Field Officers" refreshKey={refreshKey} />
      <R2PriorityAllocationPanel
        token={token}
        districtId={districtId}
        cityId={cityFilterId !== 'all' ? cityFilterId : undefined}
      />
    </div>
  );
}
