'use client';

import React, { useEffect, useState } from 'react';
import { GitMerge, X } from 'lucide-react';
import { Incident } from '../../../types';
import {
  CityPortalService,
  EnrichedIncidentRecord,
  IncidentDetailResponse
} from '../../../services/city/CityPortalService';
import { formatConfidenceLabel, formatLifecycleLabel } from '../cityStatusFormatters';

interface IncidentMergeModalProps {
  token: string;
  sourceDetail: IncidentDetailResponse;
  onClose: () => void;
  onMerged: (targetIncidentId: string, reassignedEvents: number) => void;
  onError: (msg: string) => void;
}

export const IncidentMergeModal: React.FC<IncidentMergeModalProps> = ({
  token,
  sourceDetail,
  onClose,
  onMerged,
  onError
}) => {
  const [candidates, setCandidates] = useState<EnrichedIncidentRecord[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState<boolean>(true);
  const [targetId, setTargetId] = useState<string>('');
  const [targetPreview, setTargetPreview] = useState<IncidentDetailResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(false);
  const [reason, setReason] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);

  const source = sourceDetail.incident;

  useEffect(() => {
    const load = async () => {
      setLoadingCandidates(true);
      try {
        const res = await CityPortalService.fetchCityIncidentsPaginated(token, {
          view: 'active',
          page: 1,
          pageSize: 50
        });
        setCandidates(
          res.items.filter(
            i =>
              i.id !== source.id &&
              !i.mergedIntoIncidentId &&
              (!source.cityId || !i.cityId || i.cityId === source.cityId)
          )
        );
      } catch (err: unknown) {
        onError(err instanceof Error ? err.message : 'Unable to load merge candidates.');
      } finally {
        setLoadingCandidates(false);
      }
    };
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, source.id]);

  useEffect(() => {
    if (!targetId) {
      setTargetPreview(null);
      return;
    }
    const loadPreview = async () => {
      setLoadingPreview(true);
      try {
        const d = await CityPortalService.fetchIncidentDetails(token, targetId);
        setTargetPreview(d);
      } catch (err: unknown) {
        onError(err instanceof Error ? err.message : 'Failed to inspect target incident.');
        setTargetPreview(null);
      } finally {
        setLoadingPreview(false);
      }
    };
    void loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, targetId]);

  const executeMerge = async () => {
    if (!targetId || !reason.trim()) {
      onError('Select a surviving target incident and provide merge justification notes.');
      return;
    }
    setBusy(true);
    try {
      const res = await CityPortalService.mergeIncidents(token, source.id, targetId, reason.trim());
      onMerged(res.target.id, res.reassignedEventsCount);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Merge operation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Merge Duplicate Incident"
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-5 shadow-lg space-y-4 text-xs max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitMerge className="w-4 h-4 text-purple-700" />
            <h2 className="text-sm font-bold text-slate-900">Merge Duplicate Incident into Surviving Case</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-slate-600">
          This source incident will be preserved for audit traceability and linked via{' '}
          <span className="font-mono">merged_into_incident_id</span>, while its{' '}
          <strong>{sourceDetail.events.length}</strong> event(s) are re-attached to the selected surviving incident.
        </p>

        {/* Source Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="border border-amber-200 bg-amber-50/50 rounded p-3 space-y-1">
            <div className="font-semibold text-amber-950 uppercase text-[10px]">
              Source (Will Be Merged Out)
            </div>
            <div className="font-mono font-bold text-slate-900">
              {source.referenceNumber || source.id}
            </div>
            <div className="text-slate-800">{source.title}</div>
            <div className="text-slate-600">
              Lifecycle: {formatLifecycleLabel(source.lifecycleState)} •{' '}
              {formatConfidenceLabel(source.confidence)}
            </div>
            <div className="text-slate-600">
              Events: {sourceDetail.events.length} • Assignments: {sourceDetail.assignments.length} • Verifications:{' '}
              {sourceDetail.verifications.length}
            </div>
            <div className="text-slate-600">Jurisdiction: {source.cityName || source.districtId}</div>
          </div>

          <div className="border border-emerald-200 bg-emerald-50/50 rounded p-3 space-y-1">
            <div className="font-semibold text-emerald-950 uppercase text-[10px]">
              Target (Surviving Incident)
            </div>
            {loadingPreview ? (
              <div className="text-slate-500">Loading target preview...</div>
            ) : targetPreview ? (
              <>
                <div className="font-mono font-bold text-slate-900">
                  {targetPreview.incident.referenceNumber || targetPreview.incident.id}
                </div>
                <div className="text-slate-800">{targetPreview.incident.title}</div>
                <div className="text-slate-600">
                  Lifecycle: {formatLifecycleLabel(targetPreview.incident.lifecycleState)} •{' '}
                  {formatConfidenceLabel(targetPreview.incident.confidence)}
                </div>
                <div className="text-slate-600">
                  Events: {targetPreview.events.length} • Assignments: {targetPreview.assignments.length} • Verifications:{' '}
                  {targetPreview.verifications.length}
                </div>
                <div className="text-slate-600">
                  Jurisdiction: {targetPreview.incident.cityName || targetPreview.incident.districtId}
                </div>
              </>
            ) : (
              <div className="text-slate-500 italic">Select target incident below to compare.</div>
            )}
          </div>
        </div>

        {/* Select Surviving Target */}
        <div className="space-y-1.5">
          <label className="block font-semibold text-slate-700">Surviving Target Incident *</label>
          {loadingCandidates ? (
            <p className="text-slate-500">Loading active incidents in jurisdiction...</p>
          ) : candidates.length === 0 ? (
            <p className="text-amber-700">
              No eligible surviving incidents found in this jurisdiction.
            </p>
          ) : (
            <select
              value={targetId}
              onChange={e => setTargetId(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-2"
            >
              <option value="">Choose surviving target incident...</option>
              {candidates.map(c => (
                <option key={c.id} value={c.id}>
                  {(c.referenceNumber || c.id)} — {c.title} ({formatLifecycleLabel(c.lifecycleState)})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="block font-semibold text-slate-700">Merge Justification Reason *</label>
          <textarea
            rows={2}
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="Describe why these two incidents represent the same emergency..."
            className="w-full rounded border border-slate-300 px-2.5 py-1.5"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-3 py-1.5 rounded border border-slate-300 bg-white font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !targetId || !reason.trim()}
            onClick={() => void executeMerge()}
            className="px-4 py-1.5 rounded bg-purple-700 text-white font-semibold hover:bg-purple-800 cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Merging...' : 'Confirm Transactional Merge'}
          </button>
        </div>
      </div>
    </div>
  );
};
