'use client';

import React, { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Cpu, GitMerge, Play, RefreshCw } from 'lucide-react';
import { getCityBackendUrl as getApiBase } from '../../services/city/CityPortalService';
import { useI18n } from '../../context/I18nContext';

interface R2SimulationData {
  incidentCount: number;
  unitCount: number;
  seed: number;
  solver: string;
  formula: string;
  fcfs: {
    avgResponseMinutes: number;
    priorityWeightedResponseMinutes: number;
    assignedCount: number;
  };
  r2: {
    avgResponseMinutes: number;
    priorityWeightedResponseMinutes: number;
    assignedCount: number;
  };
  improvementPct: number;
  weightedImprovementPct: number;
  targetMet: boolean;
  duplicateCandidates: Array<{
    incidentAId: string;
    incidentBId: string;
    distanceMeters: number;
    timeDiffMinutes: number;
    reason: string;
  }>;
  sampleAssignments: Array<{
    incidentId: string;
    unitId: string;
    priorityScore: number;
    waitMinutes: number;
    travelMinutes: number;
    responseMinutes: number;
  }>;
}

interface R2TriageData {
  advisoryOnly: boolean;
  formula: string;
  totalOpenIncidents: number;
  availableUnitsCount: number;
  prioritizedIncidents: Array<{
    id: string;
    referenceNumber?: string | null;
    title?: string;
    incidentType?: string | null;
    peopleAffected?: number | null;
    priorityScore: number;
    waitingMinutes: number;
  }>;
  proposedAssignments: Array<{
    unitId: string;
    unitName?: string;
    unitType: string;
    incidentId: string;
    incidentRef?: string | null;
    distanceMeters: number;
    travelTimeMinutes: number;
    utility: number;
  }>;
  duplicateCandidates: Array<{
    incidentAId: string;
    incidentARef?: string | null;
    incidentBId: string;
    incidentBRef?: string | null;
    distanceMeters: number;
    timeDiffMinutes: number;
    reason: string;
  }>;
}

interface R2PriorityAllocationPanelProps {
  token: string | null;
  districtId?: string | null;
  cityId?: string | null;
}

export function R2PriorityAllocationPanel({ token, districtId, cityId }: R2PriorityAllocationPanelProps) {
  const { t } = useI18n();
  const rt = t.portals.r2;
  const [simLoading, setSimLoading] = useState(false);
  const [triageLoading, setTriageLoading] = useState(false);
  const [simData, setSimData] = useState<R2SimulationData | null>(null);
  const [triageData, setTriageData] = useState<R2TriageData | null>(null);
  const [seed, setSeed] = useState<number>(42);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runSimulation = async () => {
    if (!token) return;
    setSimLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      if (districtId) qs.set('districtId', districtId);
      if (cityId) qs.set('cityId', cityId);
      const res = await fetch(`${getApiBase()}/api/r2/simulate?${qs.toString()}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ incidentCount: 30, unitCount: 6, seed })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Simulation failed.');
      setSimData(data as R2SimulationData);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run R2 simulation.');
    } finally {
      setSimLoading(false);
    }
  };

  const evaluateLiveQueue = async () => {
    if (!token) return;
    setTriageLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      if (districtId) qs.set('districtId', districtId);
      if (cityId) qs.set('cityId', cityId);
      const res = await fetch(`${getApiBase()}/api/r2/triage?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Triage evaluation failed.');
      setTriageData(data as R2TriageData);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to evaluate live triage.');
    } finally {
      setTriageLoading(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#1557A6]" />
            {rt.title}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Formula: <span className="font-mono text-[11px] text-slate-700">S = W_type + 4·min(P, 25) + 1.5·min(W_min, 60)</span> · Advisory &amp; benchmark only (never alters live data)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-slate-600 flex items-center gap-1.5">
            Seed:
            <input
              type="number"
              value={seed}
              onChange={(e) => setSeed(e.target.value === '' ? 42 : Number(e.target.value))}
              className="w-16 px-2 py-1 rounded-lg border border-slate-200 text-xs font-mono text-slate-900"
            />
          </label>
          <button
            type="button"
            onClick={runSimulation}
            disabled={simLoading || !token}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B2A5B] hover:bg-[#1557A6] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {simLoading ? rt.runningSimBtn : rt.runSimBtn}
          </button>
          <button
            type="button"
            onClick={evaluateLiveQueue}
            disabled={triageLoading || !token}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${triageLoading ? 'animate-spin' : ''}`} />
            {triageLoading ? rt.analyzingBtn : rt.evalQueueBtn}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {simData && (
        <div className="space-y-3 pt-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                {rt.fcfsLabel} ({simData.incidentCount} inc / {simData.unitCount} units)
              </div>
              <div className="mt-1 text-lg font-black text-slate-900">
                {simData.fcfs.avgResponseMinutes.toFixed(2)} min
              </div>
              <div className="text-[11px] text-slate-500">
                Priority-weighted: {simData.fcfs.priorityWeightedResponseMinutes.toFixed(2)} min
              </div>
            </div>

            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-sky-800">
                {rt.r2Label} ({simData.solver})
              </div>
              <div className="mt-1 text-lg font-black text-sky-950">
                {simData.r2.avgResponseMinutes.toFixed(2)} min
              </div>
              <div className="text-[11px] text-sky-800">
                Priority-weighted: {simData.r2.priorityWeightedResponseMinutes.toFixed(2)} min
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {rt.reductionLabel}
              </div>
              <div className="mt-1 text-lg font-black text-emerald-900">
                {simData.improvementPct.toFixed(2)}% faster
              </div>
              <div className="text-[11px] text-emerald-800">
                Target ≥ 20%: <strong>{simData.targetMet ? 'PASS' : 'FAIL'}</strong> · Weighted: {simData.weightedImprovementPct.toFixed(2)}%
              </div>
            </div>
          </div>

          {simData.duplicateCandidates.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs space-y-1">
              <div className="font-bold text-amber-950 flex items-center gap-1.5">
                <GitMerge className="w-3.5 h-3.5 text-amber-700" />
                {rt.duplicatesLabel}
              </div>
              {simData.duplicateCandidates.map((dup) => (
                <div key={`${dup.incidentAId}-${dup.incidentBId}`} className="text-amber-900 font-mono text-[11px]">
                  {dup.incidentAId} ↔ {dup.incidentBId}: {dup.reason}
                </div>
              ))}
            </div>
          )}

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2">Incident</th>
                  <th className="text-left px-3 py-2">Assigned Unit</th>
                  <th className="text-left px-3 py-2">Priority Score</th>
                  <th className="text-left px-3 py-2">Wait</th>
                  <th className="text-left px-3 py-2">Travel</th>
                  <th className="text-left px-3 py-2">Total Response</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {simData.sampleAssignments.map((row) => (
                  <tr key={`${row.incidentId}-${row.unitId}`}>
                    <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">{row.incidentId}</td>
                    <td className="px-3 py-1.5 font-mono text-sky-800">{row.unitId}</td>
                    <td className="px-3 py-1.5 font-semibold text-slate-800">{row.priorityScore.toFixed(1)}</td>
                    <td className="px-3 py-1.5 text-slate-600">{row.waitMinutes.toFixed(1)} min</td>
                    <td className="px-3 py-1.5 text-slate-600">{row.travelMinutes.toFixed(1)} min</td>
                    <td className="px-3 py-1.5 font-bold text-slate-900">{row.responseMinutes.toFixed(1)} min</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {triageData && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[#1557A6]" />
              Live Advisory Queue ({triageData.totalOpenIncidents} open incidents · {triageData.availableUnitsCount} free units)
            </div>
            <span className="text-[11px] text-slate-500">
              {triageData.duplicateCandidates.length} duplicate pair(s) flagged · {triageData.proposedAssignments.length} pairing(s) suggested
            </span>
          </div>

          {triageData.duplicateCandidates.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900 space-y-1.5">
              <div className="font-bold">Live Duplicate Candidates (≤ 200 m &amp; ≤ 10 min):</div>
              {triageData.duplicateCandidates.map((d) => (
                <div key={`${d.incidentAId}-${d.incidentBId}`} className="flex flex-wrap items-center justify-between gap-2 bg-white/70 border border-amber-200 rounded px-2 py-1">
                  <span className="font-mono">
                    {d.incidentARef || d.incidentAId} ↔ {d.incidentBRef || d.incidentBId} ({d.distanceMeters} m, {d.timeDiffMinutes.toFixed(1)} min)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={`/city/incidents/${encodeURIComponent(d.incidentAId)}`}
                      className="px-2 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold border border-amber-300"
                    >
                      Review / Merge
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}

          {triageData.proposedAssignments.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 overflow-x-auto">
              <div className="px-2.5 py-1.5 text-[11px] font-bold text-emerald-950 border-b border-emerald-200">
                Recommended Unit Assignments (Optimal by Priority &amp; Travel Time)
              </div>
              <table className="w-full text-[11px] text-left">
                <thead className="text-[10px] uppercase text-emerald-900 bg-emerald-50">
                  <tr>
                    <th className="px-2.5 py-1">Incident</th>
                    <th className="px-2.5 py-1">Unit (Class)</th>
                    <th className="px-2.5 py-1">Distance</th>
                    <th className="px-2.5 py-1">Travel ETA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-100 bg-white/80">
                  {triageData.proposedAssignments.slice(0, 8).map((a) => (
                    <tr key={`${a.incidentId}-${a.unitId}`}>
                      <td className="px-2.5 py-1 font-mono font-semibold text-slate-900">{a.incidentRef || a.incidentId}</td>
                      <td className="px-2.5 py-1 font-semibold text-emerald-900">
                        {a.unitName || a.unitId} <span className="text-[10px] font-normal text-slate-500">({a.unitType})</span>
                      </td>
                      <td className="px-2.5 py-1 text-slate-800">{Math.round(a.distanceMeters)} m</td>
                      <td className="px-2.5 py-1 text-slate-700">{a.travelTimeMinutes.toFixed(1)} min</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {triageData.prioritizedIncidents.length > 0 ? (
            <div className="space-y-1 max-h-44 overflow-y-auto">
              {triageData.prioritizedIncidents.slice(0, 6).map((inc) => (
                <div key={inc.id} className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-slate-900 mr-2">{inc.referenceNumber || inc.id}</span>
                    <span className="text-slate-700">{inc.title || inc.incidentType || 'Incident'}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] shrink-0">
                    <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-900 font-bold border border-sky-200">
                      Score: {inc.priorityScore.toFixed(1)}
                    </span>
                    <span className="text-slate-500">Wait: {inc.waitingMinutes.toFixed(0)}m</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-slate-500">No open incidents in current scope.</div>
          )}
        </div>
      )}
    </section>
  );
}
