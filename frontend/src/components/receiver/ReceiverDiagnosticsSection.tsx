import React, { useState } from 'react';
import { FileTerminal, RefreshCw, Shield } from 'lucide-react';
import { formatTimestamp, ReceiverDiagnosticLogEntry, redactDiagnosticText } from './receiverTypes';

interface Props {
  logs: ReceiverDiagnosticLogEntry[];
  isLoading: boolean;
  onRefresh: () => void;
}

export const ReceiverDiagnosticsSection: React.FC<Props> = ({ logs, isLoading, onRefresh }) => {
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');

  const filtered = logs.filter(l => levelFilter === 'all' || l.level === levelFilter);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Shield className="w-4 h-4 text-emerald-400" />
          <span>
            Redacted Diagnostic Stream (tokens, gateway keys, PINs, and raw payloads are stripped server- and client-side)
          </span>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={levelFilter}
            onChange={e => setLevelFilter(e.target.value as any)}
            className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
          >
            <option value="all">All Levels</option>
            <option value="info">Info</option>
            <option value="warn">Warnings</option>
            <option value="error">Errors</option>
          </select>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700 flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-xs text-slate-400">
          No redacted diagnostic events logged yet.
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-slate-950/90 divide-y divide-slate-800/70 max-h-[520px] overflow-y-auto">
          {filtered.map(log => {
            const levelBadge =
              log.level === 'error'
                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                : log.level === 'warn'
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-sky-500/15 text-sky-300 border-sky-500/40';
            return (
              <div key={log.id} className="px-3.5 py-2.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileTerminal className="w-3.5 h-3.5 text-slate-500" />
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] uppercase font-semibold ${levelBadge}`}>
                      {log.level}
                    </span>
                    <span className="font-mono text-[11px] text-slate-300">{log.category}</span>
                    {log.stage && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                        {log.stage}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 font-mono">{formatTimestamp(log.createdAt)}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-200 break-words">
                  {redactDiagnosticText(log.message)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
