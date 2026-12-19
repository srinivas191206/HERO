'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCheck, Clock, Radio, RefreshCw, Send, Users, Volume2 } from 'lucide-react';
import { getCityBackendUrl as getApiBase } from '../../services/city/CityPortalService';
import { useI18n } from '../../context/I18nContext';

interface BroadcastMessage {
  id: string;
  body: string;
  senderName?: string;
  priority?: number;
  timestamp: number;
  isBroadcast?: boolean | number;
  policeStationName?: string | null;
}

interface BroadcastReceiptRow {
  userId: string;
  name: string;
  badgeNumber: string;
  policeStationName: string | null;
  status: 'pending' | 'delivered' | 'read';
  deliveredAt: number | null;
  readAt: number | null;
  online: boolean;
}

interface BroadcastReceiptsResponse {
  messageId: string;
  isBroadcast: boolean;
  summary: {
    total: number;
    pending: number;
    delivered: number;
    read: number;
  };
  recipients: BroadcastReceiptRow[];
}

interface BroadcastPanelProps {
  token: string | null;
  scopeLabel?: string;
  refreshKey?: number;
}

export function BroadcastPanel({ token, scopeLabel = 'All Field Officers in Scope', refreshKey = 0 }: BroadcastPanelProps) {
  const { t, speak } = useI18n();
  const bt = t.portals.broadcast;
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [broadcasts, setBroadcasts] = useState<BroadcastMessage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<BroadcastReceiptsResponse | null>(null);
  const [loadingReceipts, setLoadingReceipts] = useState(false);

  const loadBroadcasts = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`${getApiBase()}/api/messages`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      const rows: BroadcastMessage[] = (Array.isArray(data) ? data : data?.messages || [])
        .filter((m: any) => Boolean(m.isBroadcast))
        .sort((a: any, b: any) => (b.timestamp || 0) - (a.timestamp || 0))
        .slice(0, 10);
      setBroadcasts(rows);
      if (rows.length > 0 && !selectedId) {
        setSelectedId(rows[0].id);
      }
    } catch {
      // Offline / unreachable
    }
  }, [token, selectedId]);

  const loadReceipts = useCallback(
    async (msgId: string) => {
      if (!token || !msgId) return;
      setLoadingReceipts(true);
      try {
        const res = await fetch(`${getApiBase()}/api/messages/${encodeURIComponent(msgId)}/receipts`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const data: BroadcastReceiptsResponse = await res.json();
          setReceipts(data);
        }
      } catch {
        // Ignore transient network errors
      } finally {
        setLoadingReceipts(false);
      }
    },
    [token]
  );

  useEffect(() => {
    void loadBroadcasts();
  }, [loadBroadcasts, refreshKey]);

  useEffect(() => {
    if (selectedId) void loadReceipts(selectedId);
  }, [selectedId, loadReceipts, refreshKey]);

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !draft.trim()) return;
    setSending(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`${getApiBase()}/api/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          body: draft.trim(),
          isBroadcast: true,
          priority: 1
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data?.error || 'Failed to send broadcast.');
        return;
      }
      setDraft('');
      setStatusMsg('Broadcast transmitted to field devices.');
      await loadBroadcasts();
      if (data?.id) {
        setSelectedId(data.id);
        await loadReceipts(data.id);
      }
    } catch (err: any) {
      setStatusMsg(err?.message || 'Network error sending broadcast.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#1557A6]" />
            {bt.title}
          </h3>
          <p className="text-xs text-slate-500">Target: {scopeLabel}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            void loadBroadcasts();
            if (selectedId) void loadReceipts(selectedId);
          }}
          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingReceipts ? 'animate-spin' : ''}`} />
          {bt.refreshBtn}
        </button>
      </div>

      <form onSubmit={handleSendBroadcast} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={bt.placeholder}
          className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#1557A6]"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          className="px-4 py-2 rounded-xl bg-[#0B2A5B] hover:bg-[#1557A6] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
          {sending ? bt.sendingBtn : bt.sendBtn}
        </button>
      </form>

      {statusMsg && <div className="text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-1.5">{statusMsg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Recent Broadcasts List */}
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{bt.recentTitle}</div>
          {broadcasts.length === 0 ? (
            <div className="text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl p-3">
              {bt.noBroadcasts}
            </div>
          ) : (
            <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
              {broadcasts.map((b) => (
                <div
                  key={b.id}
                  className={`w-full p-2.5 rounded-xl border text-xs transition ${
                    selectedId === b.id
                      ? 'border-[#1557A6] bg-sky-50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(b.id)}
                    className="w-full text-left cursor-pointer"
                  >
                    <div className="font-semibold text-slate-900 line-clamp-2">{b.body}</div>
                    <div className="text-[10px] text-slate-500 mt-1">
                      {new Date(b.timestamp).toLocaleString()}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => speak(b.body)}
                    className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold cursor-pointer hover:bg-emerald-100"
                  >
                    <Volume2 className="w-3 h-3" />
                    {bt.listenBtn}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Per-Device Delivery Matrix */}
        <div className="lg:col-span-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              {bt.matrixTitle}
            </div>
            {receipts && (
              <div className="flex items-center gap-2 text-[11px] font-bold">
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                  Total: {receipts.summary.total}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                  Pending: {receipts.summary.pending}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200">
                  Delivered: {receipts.summary.delivered}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                  Read: {receipts.summary.read}
                </span>
              </div>
            )}
          </div>

          {!receipts || receipts.recipients.length === 0 ? (
            <div className="text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl p-3">
              Select a broadcast or deploy field officers to inspect per-device receipts.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-60 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2">Officer / Device</th>
                    <th className="text-left px-3 py-2">Station</th>
                    <th className="text-left px-3 py-2">Status</th>
                    <th className="text-left px-3 py-2">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {receipts.recipients.map((r) => (
                    <tr key={r.userId}>
                      <td className="px-3 py-2 font-semibold text-slate-900">
                        <span className={`inline-block w-2 h-2 rounded-full mr-1.5 ${r.online ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                        {r.name} <span className="text-slate-400 font-normal">({r.badgeNumber})</span>
                      </td>
                      <td className="px-3 py-2 text-slate-600">{r.policeStationName || '—'}</td>
                      <td className="px-3 py-2">
                        {r.status === 'read' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10px]">
                            <CheckCheck className="w-3 h-3" /> READ
                          </span>
                        ) : r.status === 'delivered' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 font-bold text-[10px]">
                            <CheckCheck className="w-3 h-3" /> DELIVERED
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[10px]">
                            <Clock className="w-3 h-3" /> PENDING
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-500 text-[11px]">
                        {r.readAt
                          ? new Date(r.readAt).toLocaleTimeString()
                          : r.deliveredAt
                            ? new Date(r.deliveredAt).toLocaleTimeString()
                            : 'Awaiting device'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
