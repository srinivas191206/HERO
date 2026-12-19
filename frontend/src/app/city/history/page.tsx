'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  GitMerge,
  Printer,
  RefreshCw,
  Search
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useI18n } from '../../../context/I18nContext';
import { useCityPortal } from '../../../components/city/CityPortalContext';
import {
  CityIncidentQueryParams,
  CityIncidentView,
  CityPortalApiError,
  CityPortalService,
  EnrichedIncidentRecord,
  getCityBackendUrl as getApiBase
} from '../../../services/city/CityPortalService';
import {
  confidenceBadgeClass,
  escalationBadgeClass,
  formatConfidenceLabel,
  formatCoordsOrUnavailable,
  formatEscalationStatusLabel,
  formatLifecycleLabel,
  formatTimestamp,
  urgencyBadgeClass
} from '../../../components/city/cityStatusFormatters';

const PAGE_SIZE = 20;

export default function CityHistoryPage() {
  const { token, logout } = useAuth();
  const { t } = useI18n();
  const { authoritativeUser, city, stations, subscribeCityEvent } = useCityPortal();

  const [items, setItems] = useState<EnrichedIncidentRecord[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [renderedAtMs] = useState<number>(() => Date.now());
  const [page, setPage] = useState<number>(1);
  const [viewCounts, setViewCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [view, setView] = useState<CityIncidentView>('all');
  const [search, setSearch] = useState<string>('');
  const [urgency, setUrgency] = useState<string>('all');
  const [category, setCategory] = useState<string>('all');
  const [verification, setVerification] = useState<string>('all');
  const [lifecycleState, setLifecycleState] = useState<string>('all');
  const [stationId, setStationId] = useState<string>('all');
  const [escalationStatus, setEscalationStatus] = useState<string>('all');
  const [assignmentStatus, setAssignmentStatus] = useState<string>('all');
  const [resolutionState, setResolutionState] = useState<string>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const queryParams = useMemo<CityIncidentQueryParams>(() => {
    const fromTs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : undefined;
    const toTs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : undefined;
    return {
      view,
      search,
      urgency,
      category,
      verification,
      lifecycleState,
      policeStationId: stationId,
      escalationStatus,
      assignmentStatus,
      resolutionState,
      fromTs: fromTs && Number.isFinite(fromTs) ? fromTs : undefined,
      toTs: toTs && Number.isFinite(toTs) ? toTs : undefined,
      sort: 'newest',
      page,
      pageSize: PAGE_SIZE
    };
  }, [
    view,
    search,
    urgency,
    category,
    verification,
    lifecycleState,
    stationId,
    escalationStatus,
    assignmentStatus,
    resolutionState,
    fromDate,
    toDate,
    page
  ]);

  const loadHistory = useCallback(
    async (opts?: { silent?: boolean; signal?: AbortSignal }) => {
      if (!token) return;
      if (!opts?.silent) setRefreshing(true);
      try {
        const res = await CityPortalService.fetchCityIncidentsPaginated(token, queryParams, opts?.signal);
        if (opts?.signal?.aborted) return;
        setItems(res.items || []);
        setTotal(res.total || 0);
        setViewCounts(res.viewCounts || {});
        setLoadError(null);
      } catch (err) {
        if (opts?.signal?.aborted) return;
        if (err instanceof CityPortalApiError && err.isAuthError) {
          logout();
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Failed to load incident history.');
      } finally {
        if (!opts?.signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token, queryParams, logout]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    loadHistory({ signal: ctrl.signal });
    return () => ctrl.abort();
  }, [loadHistory]);

  useEffect(() => {
    const schedule = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        loadHistory({ silent: true });
      }, 400);
    };
    const events = [
      'incident:updated',
      'incident:acknowledged',
      'verification:updated',
      'assignment:created',
      'assignment:updated',
      'escalation:created',
      'escalation:updated'
    ];
    const unsubs = events.map(e => subscribeCityEvent(e, schedule));
    return () => {
      unsubs.forEach(fn => fn());
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [subscribeCityEvent, loadHistory]);

  const handleExportCsv = async () => {
    if (!token) return;
    setExporting(true);
    try {
      const { filename, csvText } = await CityPortalService.exportCityHistoryCsv(token, queryParams);
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async () => {
    if (!token) return;
    setExporting(true);
    try {
      const qs = new URLSearchParams();
      if (queryParams.fromTs) qs.set('fromTs', String(queryParams.fromTs));
      if (queryParams.toTs) qs.set('toTs', String(queryParams.toTs));
      const res = await fetch(`${getApiBase()}/api/city/reports/after-action.pdf?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('After-Action PDF export failed.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hero-after-action-city-${city?.id || 'city'}-${Date.now()}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExporting(false);
    }
  };

  const resetFilters = () => {
    setView('all');
    setSearch('');
    setUrgency('all');
    setCategory('all');
    setVerification('all');
    setLifecycleState('all');
    setStationId('all');
    setEscalationStatus('all');
    setAssignmentStatus('all');
    setResolutionState('all');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-sky-700" />
            <h1 className="text-base font-bold text-slate-900">Incident History &amp; Archive</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {city?.name ? `${city.name} Archive` : 'Jurisdiction Archive'} — Server-paginated history including closed, resolved, escalated, and merged-out records
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Link
            href="/city/analytics"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <BarChart3 className="w-3.5 h-3.5 text-sky-700" />
            Operational Analytics
          </Link>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-[#0B2A5B] hover:bg-[#1557A6] text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            {exporting ? 'Generating...' : t.common.afterActionPdf}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5 text-emerald-700" />
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5 text-slate-600" />
            Printable Summary
          </button>
          <button
            type="button"
            onClick={() => loadHistory()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Print-only Summary Context */}
      <div className="hidden print:block border border-slate-300 p-3 rounded text-xs space-y-1">
        <div className="font-bold">HERO City Historical Incident Report — {city?.name}</div>
        <div>
          Operator: {authoritativeUser?.name} ({authoritativeUser?.role}) • Generated: {formatTimestamp(renderedAtMs)}
        </div>
        <div>
          Filters: View={view}, Urgency={urgency}, Resolution={resolutionState}, Escalation={escalationStatus}, Total Matched={total}
        </div>
      </div>

      {loadError && (
        <div className="px-4 py-3 rounded border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Historical View Tabs + Comprehensive Filters */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 print:hidden">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: 'All History' },
              { id: 'resolved', label: `Resolved (${viewCounts.resolved ?? 0})` },
              { id: 'closed', label: `Closed / Archive (${viewCounts.closed ?? 0})` },
              { id: 'merged', label: `Merged-Out Cases (${viewCounts.merged ?? 0})` },
              { id: 'active', label: `Still Open (${viewCounts.active ?? 0})` }
            ] as Array<{ id: CityIncidentView; label: string }>
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setView(tab.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded border text-xs font-semibold ${
                view === tab.id
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="relative sm:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search reference #, ID, title, category, or police station..."
              className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded bg-white text-slate-900"
            />
          </div>

          <select
            value={urgency}
            onChange={e => {
              setUrgency(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 border border-slate-300 rounded bg-white"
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
            className="px-2.5 py-2 border border-slate-300 rounded bg-white"
          >
            <option value="all">All Verification Outcomes</option>
            <option value="verified">Verified / Confirmed</option>
            <option value="unverified">Unverified</option>
            <option value="unable_to_verify">Unable to Verify</option>
            <option value="accidental_cancelled">Accidental Cancelled</option>
          </select>

          <select
            value={stationId}
            onChange={e => {
              setStationId(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 border border-slate-300 rounded bg-white"
          >
            <option value="all">All Police Stations</option>
            {stations.map(st => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
            <option value="unresolved">Unmapped Station</option>
          </select>

          <select
            value={escalationStatus}
            onChange={e => {
              setEscalationStatus(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 border border-slate-300 rounded bg-white"
          >
            <option value="all">All Escalation States</option>
            <option value="escalated">Has Any Escalation</option>
            <option value="awaiting_ack">Awaiting District Ack</option>
            <option value="acknowledged">Acknowledged by District</option>
            <option value="resolved_closed">Escalation Resolved/Closed</option>
            <option value="not_escalated">Never Escalated</option>
          </select>

          <select
            value={assignmentStatus}
            onChange={e => {
              setAssignmentStatus(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 border border-slate-300 rounded bg-white"
          >
            <option value="all">All Assignment Outcomes</option>
            <option value="has_active">Has Active Responder</option>
            <option value="completed">Has Completed Assignment</option>
            <option value="unable_to_locate">Unable to Locate</option>
            <option value="cancelled">Cancelled Assignment</option>
            <option value="unassigned">Never Dispatched</option>
          </select>

          <select
            value={resolutionState}
            onChange={e => {
              setResolutionState(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 border border-slate-300 rounded bg-white"
          >
            <option value="all">Resolved vs Open: All</option>
            <option value="resolved_only">Resolved Only</option>
            <option value="unresolved_only">Unresolved Active Only</option>
            <option value="closed_only">Closed / Cancelled Only</option>
            <option value="open_only">Open (Not Closed)</option>
          </select>

          <select
            value={lifecycleState}
            onChange={e => {
              setLifecycleState(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 border border-slate-300 rounded bg-white"
          >
            <option value="all">All Lifecycle States</option>
            <option value="received">Received</option>
            <option value="unverified">Unverified</option>
            <option value="pending_verification">Awaiting Verification</option>
            <option value="confirmed">Confirmed</option>
            <option value="dispatched">Dispatched</option>
            <option value="on_scene">On Scene</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
            <option value="unable_to_verify">Unable to Verify</option>
            <option value="accidental_cancelled">Accidental / Cancelled</option>
          </select>

          <input
            type="text"
            value={category === 'all' ? '' : category}
            onChange={e => {
              setCategory(e.target.value.trim() ? e.target.value : 'all');
              setPage(1);
            }}
            placeholder="Filter category (e.g., safewalk_sos)"
            className="px-2.5 py-2 border border-slate-300 rounded bg-white"
          />

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-500 shrink-0">From:</span>
            <input
              type="date"
              value={fromDate}
              onChange={e => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-500 shrink-0">To:</span>
            <input
              type="date"
              value={toDate}
              onChange={e => {
                setToDate(e.target.value);
                setPage(1);
              }}
              className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
            />
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
          <span>
            Showing page {page} of {totalPages} ({total} total matching incident records)
          </span>
          <button
            type="button"
            onClick={resetFilters}
            className="text-sky-700 font-semibold hover:underline"
          >
            Reset All Filters
          </button>
        </div>
      </section>

      {/* Historical Records Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading historical incident records...</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No historical incidents match these filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-bold">Reference / Incident</th>
                  <th className="px-4 py-2.5 font-bold">Urgency &amp; Verification</th>
                  <th className="px-4 py-2.5 font-bold">Lifecycle / Merge Status</th>
                  <th className="px-4 py-2.5 font-bold">Station &amp; Escalation</th>
                  <th className="px-4 py-2.5 font-bold">Timeline Dates</th>
                  <th className="px-4 py-2.5 font-bold text-right print:hidden">Workspace</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map(inc => (
                  <tr key={inc.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 align-top">
                      <Link
                        href={`/city/incidents/${inc.id}`}
                        className="font-mono font-bold text-sky-800 hover:underline"
                      >
                        {inc.referenceNumber || inc.id.slice(0, 8)}
                      </Link>
                      <div className="font-semibold text-slate-900 mt-0.5 line-clamp-2">{inc.title}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {inc.category || 'Uncategorized'} • {formatCoordsOrUnavailable(inc.locationLat, inc.locationLng)}
                      </div>
                    </td>

                    <td className="px-4 py-3 align-top space-y-1">
                      <div>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] uppercase ${urgencyBadgeClass(inc.urgency)}`}>
                          {inc.urgency || 'medium'}
                        </span>
                      </div>
                      <div>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] ${confidenceBadgeClass(inc.confidence, inc.lifecycleState)}`}>
                          {formatConfidenceLabel(inc.confidence)}
                        </span>
                      </div>
                    </td>

                    <td className="px-4 py-3 align-top space-y-1">
                      <div className="font-semibold text-slate-800">
                        {formatLifecycleLabel(inc.lifecycleState)}
                      </div>
                      {inc.mergedIntoIncidentId ? (
                        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-purple-200 bg-purple-50 text-[10px] font-semibold text-purple-900">
                          <GitMerge className="w-3 h-3 shrink-0" />
                          Merged into{' '}
                          <Link
                            href={`/city/incidents/${inc.mergedIntoIncidentId}`}
                            className="underline font-mono"
                          >
                            {inc.mergedIntoReferenceNumber || inc.mergedIntoIncidentId.slice(0, 8)}
                          </Link>
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-500">
                          Assignments: {inc.completedAssignmentCount ?? 0} completed / {inc.assignmentCount} total
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3 align-top space-y-1">
                      <div className="text-slate-700">{inc.policeStationName || 'City HQ / Unmapped'}</div>
                      {inc.escalationCount && inc.escalationCount > 0 ? (
                        <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] ${escalationBadgeClass(inc.latestEscalationStatus)}`}>
                          {formatEscalationStatusLabel(inc.latestEscalationStatus)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">No escalation</span>
                      )}
                    </td>

                    <td className="px-4 py-3 align-top text-[11px] text-slate-600 space-y-0.5">
                      <div>Created: {formatTimestamp(inc.timestamp)}</div>
                      {inc.resolvedAt && <div>Resolved: {formatTimestamp(inc.resolvedAt)}</div>}
                      {inc.closedAt && <div>Closed: {formatTimestamp(inc.closedAt)}</div>}
                    </td>

                    <td className="px-4 py-3 align-top text-right print:hidden">
                      <Link
                        href={`/city/incidents/${inc.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100"
                      >
                        Open
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {total > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs print:hidden">
            <span className="text-slate-600">
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white disabled:opacity-50"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white disabled:opacity-50"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
