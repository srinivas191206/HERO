import { useState, useEffect, useCallback } from 'react';
import type { EmergencyEvent } from '@/types/emergency';

const QUEUE_KEY = 'guardian_mode_offline_queue';

export const useOfflineQueue = () => {
  const [queue, setQueue] = useState<EmergencyEvent[]>(() => {
    if (typeof window === 'undefined') return [];
    const stored = window.localStorage.getItem(QUEUE_KEY);
    if (!stored) return [];
    try {
      const parsed = JSON.parse(stored);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch (e) {
      console.error('Failed to persist offline queue:', e);
    }
  }, [queue]);

  const upsertQueueItem = useCallback((event: EmergencyEvent) => {
    setQueue(prev => {
      const idx = prev.findIndex(
        e => e.id === event.id && (e.idempotencyKey || '') === (event.idempotencyKey || '')
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...event, offlineQueued: true };
        return next;
      }
      return [...prev, { ...event, offlineQueued: true }];
    });
  }, []);

  const addToQueue = useCallback(
    (event: EmergencyEvent) => {
      upsertQueueItem(event);
    },
    [upsertQueueItem]
  );

  const recordAttemptOutcome = useCallback(
    (
      eventId: string,
      idempotencyKey: string | undefined,
      outcome: {
        status: 'pending' | 'failed' | 'unknown';
        deliveryState: EmergencyEvent['deliveryState'];
        error?: string | null;
      }
    ) => {
      const now = Date.now();
      setQueue(prev =>
        prev.map(e => {
          if (e.id === eventId && (!idempotencyKey || (e.idempotencyKey || '') === idempotencyKey)) {
            const nextRetry = (e.retryCount ?? 0) + 1;
            const backoffMs = Math.min(180_000, 4_000 * Math.pow(2, Math.min(nextRetry - 1, 5)));
            const jitterMs = Math.floor(Math.random() * 1500);
            return {
              ...e,
              status: outcome.status,
              deliveryState: outcome.deliveryState,
              retryCount: nextRetry,
              nextRetryAt: now + backoffMs + jitterMs,
              lastError: outcome.error ?? null,
              offlineQueued: true
            };
          }
          return e;
        })
      );
    },
    []
  );

  const removeFromQueue = useCallback((eventId: string, idempotencyKey?: string) => {
    setQueue(prev =>
      prev.filter(
        e => !(e.id === eventId && (!idempotencyKey || (e.idempotencyKey || '') === idempotencyKey))
      )
    );
  }, []);

  const clearQueue = useCallback(() => {
    setQueue([]);
  }, []);

  const getPendingEvents = useCallback(() => {
    return queue.filter(e => e.status === 'pending' || e.status === 'failed' || e.status === 'unknown');
  }, [queue]);

  return {
    queue,
    pendingCount: queue.filter(e => e.status === 'pending' || e.status === 'failed' || e.status === 'unknown').length,
    addToQueue,
    upsertQueueItem,
    recordAttemptOutcome,
    removeFromQueue,
    clearQueue,
    getPendingEvents,
  };
};
