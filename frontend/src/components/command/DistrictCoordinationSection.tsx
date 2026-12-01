'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert
} from 'lucide-react';
import type { City } from '../../types';
import {
  DistrictCoordinationResponse,
  DistrictPortalService,
  DistrictResourceDirectoryResponse
} from '../../services/district/DistrictPortalService';
import {
  availabilityBadgeClass,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../city/cityStatusFormatters';

interface DistrictCoordinationSectionProps {
  token: string | null;
  districtId?: string | null;
  cities: City[];
  resourcesData: DistrictResourceDirectoryResponse | null;
  initialIncidentId?: string | null;
  refreshKey?: number;
  onChanged?: () => void;
}

export function DistrictCoordinationSection({
  token,
  districtId,
  cities,
  resourcesData,
  initialIncidentId,
  refreshKey = 0,
  onChanged
}: DistrictCoordinationSectionProps) {
  const [data, setData] = useState<DistrictCoordinationResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedIncidentId, setSelectedIncidentId] = useState<string>(initialIncidentId || '');
  const [coordAction, setCoordAction] = useState<'coordination_note' | 'request_cross_city_support' | 'coordination_decision'>(
    'request_cross_city_support'
  );
  const [supportingCityId, setSupportingCityId] = useState<string>('');
  const [coordNote, setCoordNote] = useState<string>('');
  const [submittingNote, setSubmittingNote] = useState<boolean>(false);

  // Explicit cross-city mutual-aid assignment controls (advisory / human-authorized)
  const [supportType, setSupportType] = useState<'officer' | 'team' | 'unit'>('officer');
  const [supportResourceId, setSupportResourceId] = useState<string>('');
  const [supportDispatchNote, setSupportDispatchNote] = useState<string>('');
  const [submittingDispatch, setSubmittingDispatch] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (initialIncidentId) setSelectedIncidentId(initialIncidentId);
  }, [initialIncidentId]);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) return;
      setLoading(true);
      try {
        const res = await DistrictPortalService.fetchCoordinationOverview(token, districtId, signal);
        if (signal?.aborted) return;
        setData(res);
        if (!selectedIncidentId && res.incidents?.length > 0) {
          setSelectedIncidentId(res.incidents[0].id);
        }
        setErrorMsg(null);
      } catch (err: any) {
        if (!signal?.aborted) setErrorMsg(err?.message || 'Failed to load coordination workspace.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [token, districtId, selectedIncidentId]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadData(controller.signal);
    return () => controller.abort();
  }, [loadData, refreshKey]);

  const selectedIncident = useMemo(
    () => (data?.incidents || []).find(i => i.id === selectedIncidentId) || null,
    [data, selectedIncidentId]
  );

  const eligibleResources = useMemo(() => {
    if (!resourcesData) return [];
    if (supportType === 'officer') {
      return resourcesData.officers.filter(o => o.availability === 'available');
    }
    if (supportType === 'team') {
      return resourcesData.teams;
    }
    return resourcesData.facilities.filter(f => ['police', 'crpf', 'rescue'].includes(f.category) && f.availability === 'available');
  }, [resourcesData, supportType]);

  const handleRecordCoordination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedIncidentId || !coordNote.trim()) return;
    setSubmittingNote(true);
    setFeedback(null);
    try {
      await DistrictPortalService.recordCoordinationAction(
        token,
        selectedIncidentId,
        {
          action: coordAction,
          note: coordNote.trim(),
          supportingCityId: supportingCityId || null
        },
        districtId
      );
      setCoordNote('');
      setFeedback('Audited coordination record appended to incident timeline.');
      loadData();
      onChanged?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to record coordination action.');
    } finally {
      setSubmittingNote(false);
    }
  };

  const handleDispatchSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedIncidentId || !supportResourceId) return;
    setSubmittingDispatch(true);
    setFeedback(null);
    try {
      await DistrictPortalService.createCrossJurisdictionAssignment(token, selectedIncidentId, {
        assigneeType: supportType,
        assigneeId: supportResourceId,
        notes:
          supportDispatchNote.trim() ||
          `District Command mutual-aid support assigned (home incident ownership preserved)`,
        crossJurisdictionSupport: true
      });
      setSupportDispatchNote('');
      setSupportResourceId('');
      setFeedback('Cross-jurisdiction support assignment created without altering primary incident ownership.');
      loadData();
      onChanged?.();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to dispatch mutual-aid support.');
    } finally {
      setSubmittingDispatch(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-[#1557A6]" />
            Cross-Jurisdiction Incident Coordination
          </h2>
          <p className="text-xs text-slate-500">
            Coordinate cross-city assistance, record audited District command decisions, and track mutual-aid assignments without silently transferring ownership or auto-merging cases.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadData()}
          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">{errorMsg}</div>
      )}

      {feedback && (
        <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-sky-700" />
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Active / Multi-Jurisdiction Incident Selector */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="text-xs font-black uppercase tracking-wider text-slate-600">
            Active Incidents Requiring Oversight ({data?.incidents?.length || 0})
          </div>
          {loading && !data ? (
            <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading...
            </div>
          ) : (data?.incidents || []).length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No active incidents in this District right now.
            </div>
          ) : (
            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {(data?.incidents || []).map((inc: any) => {
                const selected = inc.id === selectedIncidentId;
                return (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => setSelectedIncidentId(inc.id)}
                    className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                      selected
                        ? 'border-sky-500 bg-sky-50/70'
                        : 'border-slate-200 bg-slate-50/50 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-[#0B2348]">
                        {inc.referenceNumber}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] ${urgencyBadgeClass(inc.urgency)}`}>
                        {inc.urgency?.toUpperCase()}
                      </span>
                    </div>
                    <div className="font-bold text-xs text-slate-900 mt-1">{inc.title}</div>
                    <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-2">
                      <span>Jurisdiction: {inc.cityName || 'Unmapped / Rural'}</span>
                      <span>•</span>
                      <span>{formatLifecycleLabel(inc.lifecycleState)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Explicit Coordination Actions & Cross-City Resource Assignment */}
        <div className="lg:col-span-7 space-y-4">
          {selectedIncident ? (
            <>
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <div className="text-[10px] font-black uppercase text-slate-400">Selected Incident (Ownership Preserved)</div>
                    <h3 className="text-sm font-black text-slate-900">
                      {selectedIncident.referenceNumber} — {selectedIncident.title}
                    </h3>
                    <div className="text-xs text-slate-500">
                      Home Jurisdiction: <strong>{selectedIncident.cityName || 'Unmapped / Rural'}</strong> • Station:{' '}
                      <strong>{selectedIncident.policeStationName || 'Unassigned'}</strong>
                    </div>
                  </div>
                </div>

                {/* Coordination Note / Decision Form */}
                <form onSubmit={handleRecordCoordination} className="space-y-2.5 text-xs">
                  <div className="font-bold text-slate-800 flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 text-[#1557A6]" />
                    Record District Coordination Decision or Mutual-Aid Request
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select
                      value={coordAction}
                      onChange={e => setCoordAction(e.target.value as any)}
                      className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      <option value="request_cross_city_support">Cross-City Support Request</option>
                      <option value="coordination_decision">District Command Decision</option>
                      <option value="coordination_note">Coordination Briefing Note</option>
                    </select>
                    <select
                      value={supportingCityId}
                      onChange={e => setSupportingCityId(e.target.value)}
                      className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      <option value="">Supporting Jurisdiction (optional)</option>
                      {cities.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.jurisdictionType})
                        </option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    rows={2}
                    required
                    placeholder="Enter explicit coordination directive, mutual-aid instruction, or command rationale..."
                    value={coordNote}
                    onChange={e => setCoordNote(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={submittingNote || !coordNote.trim()}
                    className="px-4 py-2 rounded-xl bg-[#0B2348] hover:bg-[#1557A6] text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {submittingNote ? 'Recording...' : 'Record Audited Coordination Action'}
                  </button>
                </form>
              </div>

              {/* Authorized Cross-City Support Dispatch */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs">
                <div>
                  <div className="font-bold text-slate-900">
                    Authorize Mutual-Aid / Cross-Jurisdiction Resource Support
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Requires explicit human authorization. Adds a support dispatch assignment while keeping primary jurisdiction ownership untouched.
                  </p>
                </div>

                <form onSubmit={handleDispatchSupport} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={supportType}
                    onChange={e => {
                      setSupportType(e.target.value as any);
                      setSupportResourceId('');
                    }}
                    className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                  >
                    <option value="officer">Available Field Officer</option>
                    <option value="team">Response Team</option>
                    <option value="unit">Response Facility / Unit</option>
                  </select>

                  <select
                    value={supportResourceId}
                    onChange={e => setSupportResourceId(e.target.value)}
                    className="sm:col-span-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    required
                  >
                    <option value="">Select eligible resource...</option>
                    {eligibleResources.map((r: any) => (
                      <option key={r.id} value={r.id}>
                        {r.name} {r.badgeNumber ? `(${r.badgeNumber})` : ''} —{' '}
                        {r.cityName || r.policeStationName || 'District HQ'}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    placeholder="Support tasking note (optional)..."
                    value={supportDispatchNote}
                    onChange={e => setSupportDispatchNote(e.target.value)}
                    className="sm:col-span-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                  <button
                    type="submit"
                    disabled={submittingDispatch || !supportResourceId}
                    className="px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {submittingDispatch ? 'Assigning...' : 'Assign Mutual Aid'}
                  </button>
                </form>
              </div>
            </>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
              Select an incident from the left list to coordinate District support.
            </div>
          )}

          {/* Cross-Jurisdiction Assignments & Coordination Audit Log */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs">
            <div className="font-black text-slate-900 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-[#1557A6]" />
              Cross-City Support Assignments ({data?.crossJurisdictionAssignments?.length || 0}) &amp; Coordination History (
              {data?.coordinationLogs?.length || 0})
            </div>

            {(data?.crossJurisdictionAssignments || []).length > 0 && (
              <div className="space-y-1.5">
                {data!.crossJurisdictionAssignments.slice(0, 6).map((a: any) => (
                  <div key={a.id} className="p-2.5 rounded-xl bg-indigo-50/50 border border-indigo-200 flex justify-between">
                    <div>
                      <span className="font-bold text-indigo-950">{a.assigneeName}</span>{' '}
                      <span className="text-slate-600">supporting {a.incidentReferenceNumber || a.incidentId}</span>
                      <div className="text-[10px] text-slate-500">{a.notes}</div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full border text-[10px] self-start ${availabilityBadgeClass(a.status === 'completed' ? 'available' : 'busy')}`}>
                      {a.status}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {(data?.coordinationLogs || []).map(log => (
                <div key={log.id} className="py-2 flex justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800">
                      {log.incidentRef} • {log.actorName || 'District Command'}
                    </div>
                    <div className="text-slate-600">{log.summary}</div>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400 whitespace-nowrap">
                    {formatTimestamp(log.occurredAt)}
                  </span>
                </div>
              ))}
              {(data?.coordinationLogs || []).length === 0 && (
                <div className="py-3 text-slate-400 text-center">No District coordination notes recorded yet.</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
