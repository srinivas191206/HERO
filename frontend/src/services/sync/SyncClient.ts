import { clientEventBus } from '../events/EventBus';
import { localDb } from '../queue/OfflineDatabase';
import { safeRandomUUID } from '../../utils/uuid';

export type UnifiedSyncStatus =
  | 'locally_saved'
  | 'pending_sync'
  | 'sync_in_progress'
  | 'forwarding_attempted'
  | 'backend_received'
  | 'backend_acknowledged'
  | 'cloud_sync_pending'
  | 'cloud_synced'
  | 'failed'
  | 'conflict_detected'
  | 'outcome_unknown';

export interface OutboxOperation {
  operationId: string;
  entityId: string;
  entityType:
    | 'assignment_status'
    | 'assignment_note'
    | 'station_note'
    | 'city_settings';
  operationType: 'update' | 'status_transition' | 'note';
  sourceApp: 'hero_police' | 'city_portal' | 'district_portal' | 'station_portal';
  actorId: string;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  createdAt: number;
  updatedAt: number;
  serverAckAt?: number | null;
  baseVersion?: number | null;
  syncStatus: UnifiedSyncStatus;
  retryCount: number;
  nextRetryAt?: number;
  idempotencyKey: string;
  errorMessage?: string | null;
  conflictId?: string | null;
  serverState?: unknown;
  payload: Record<string, unknown>;
}

export interface CachedPortalSnapshot<T = any> {
  userId: string;
  scopeTag: string;
  cachedAt: number;
  data: T;
}

const SNAPSHOT_PREFIX = 'hero_portal_cache_';
const OUTBOX_PREFIX = 'hero_portal_outbox_';
const CHECKPOINT_PREFIX = 'hero_sync_checkpoint_';
const MAX_LOCAL_OUTBOX = 200;

function readStorageJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorageJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota exceptions
  }
}

export const SyncClient = {
  isLocalJwtExpired(token: string | null | undefined): boolean {
    if (!token) return true;
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return false;
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const jsonStr =
        typeof atob === 'function'
          ? atob(b64)
          : Buffer.from(b64, 'base64').toString('utf8');
      const payload = JSON.parse(jsonStr) as { exp?: number };
      if (!payload.exp) return false;
      return Date.now() >= payload.exp * 1000;
    } catch {
      return false;
    }
  },

  async revalidateSessionWithBackend(
    backendUrl: string,
    token: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<{ valid: boolean; unauthorized?: boolean }> {
    if (!token) return { valid: false, unauthorized: true };
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
    try {
      const res = await fetchImpl(`${backendUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        ...(controller ? { signal: controller.signal } : {})
      });
      if (res.status === 401 || res.status === 403) {
        return { valid: false, unauthorized: true };
      }
      return { valid: res.ok };
    } catch {
      // Network unreachable while offline -> preserve local session until online
      return { valid: true };
    } finally {
      if (timer) clearTimeout(timer);
    }
  },

  async clearAllLocalOperationalCaches(userId?: string | null): Promise<void> {
    if (typeof window !== 'undefined') {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (!k) continue;
          if (
            k.startsWith(SNAPSHOT_PREFIX) ||
            k.startsWith(OUTBOX_PREFIX) ||
            k.startsWith(CHECKPOINT_PREFIX) ||
            k.startsWith('hero_mission_cache_') ||
            k.startsWith('hero_mission_queue_') ||
            k === 'hero_officer_cached_incidents'
          ) {
            if (!userId || k.includes(userId) || k === 'hero_officer_cached_incidents') {
              keysToRemove.push(k);
            }
          }
        }
        keysToRemove.forEach(k => window.localStorage.removeItem(k));
      } catch {}
    }

    try {
      await Promise.all([
        localDb.outboundQueue.clear?.(),
        localDb.cachedMessages.clear?.(),
        localDb.cachedIncidents.clear?.(),
        localDb.cachedOfficers.clear?.(),
        localDb.cachedEvidence.clear?.(),
        localDb.cachedDevices.clear?.()
      ]);
    } catch {
      // Fallback tables may not expose clear() in custom mocks
    }
    clientEventBus.publish('queue:change', { size: 0 });
  },

  savePortalSnapshot<T>(portalKey: string, userId: string, scopeTag: string, data: T): CachedPortalSnapshot<T> {
    const entry: CachedPortalSnapshot<T> = {
      userId,
      scopeTag,
      cachedAt: Date.now(),
      data
    };
    writeStorageJson(`${SNAPSHOT_PREFIX}${portalKey}_${userId}`, entry);
    return entry;
  },

  loadPortalSnapshot<T>(portalKey: string, userId: string, scopeTag: string): CachedPortalSnapshot<T> | null {
    if (!userId) return null;
    const saved = readStorageJson<CachedPortalSnapshot<T> | null>(`${SNAPSHOT_PREFIX}${portalKey}_${userId}`, null);
    if (!saved || saved.userId !== userId || saved.scopeTag !== scopeTag) {
      return null;
    }
    return saved;
  },

  loadCheckpoint(scopeKey: string): number {
    return readStorageJson<number>(`${CHECKPOINT_PREFIX}${scopeKey}`, 0);
  },

  saveCheckpoint(scopeKey: string, timestamp: number): void {
    writeStorageJson(`${CHECKPOINT_PREFIX}${scopeKey}`, timestamp);
  },

  loadOutbox(userId: string): OutboxOperation[] {
    if (!userId) return [];
    return readStorageJson<OutboxOperation[]>(`${OUTBOX_PREFIX}${userId}`, []);
  },

  saveOutbox(userId: string, items: OutboxOperation[]): void {
    if (!userId) return;
    // Retention policy: never discard unacknowledged items automatically, cap confirmed/historical clutter
    const bounded = items.length > MAX_LOCAL_OUTBOX ? items.slice(-MAX_LOCAL_OUTBOX) : items;
    writeStorageJson(`${OUTBOX_PREFIX}${userId}`, bounded);
    clientEventBus.publish('sync:outbox_changed', { userId, items: bounded });
  },

  enqueueOperation(
    userId: string,
    input: {
      entityId: string;
      entityType: OutboxOperation['entityType'];
      operationType: OutboxOperation['operationType'];
      sourceApp: OutboxOperation['sourceApp'];
      districtId: string;
      cityId?: string | null;
      policeStationId?: string | null;
      baseVersion?: number | null;
      payload: Record<string, unknown>;
    }
  ): OutboxOperation[] {
    const existing = this.loadOutbox(userId);
    const opId = `op_${safeRandomUUID()}`;
    const now = Date.now();
    const op: OutboxOperation = {
      operationId: opId,
      entityId: input.entityId,
      entityType: input.entityType,
      operationType: input.operationType,
      sourceApp: input.sourceApp,
      actorId: userId,
      districtId: input.districtId,
      cityId: input.cityId || null,
      policeStationId: input.policeStationId || null,
      createdAt: now,
      updatedAt: now,
      baseVersion: input.baseVersion ?? null,
      syncStatus: 'pending_sync',
      retryCount: 0,
      idempotencyKey: `idem_${opId}`,
      payload: input.payload
    };
    const next = [...existing, op];
    this.saveOutbox(userId, next);
    return next;
  },

  dismissOutboxItem(userId: string, operationId: string): OutboxOperation[] {
    const next = this.loadOutbox(userId).filter(o => o.operationId !== operationId);
    this.saveOutbox(userId, next);
    return next;
  },

  async flushOutbox(
    userId: string,
    backendUrl: string,
    token: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<{ acked: number; conflicts: number; failed: number; remaining: OutboxOperation[] }> {
    const queue = this.loadOutbox(userId);
    if (queue.length === 0) {
      return { acked: 0, conflicts: 0, failed: 0, remaining: [] };
    }

    const now = Date.now();
    const runnable = queue.filter(
      o => o.syncStatus !== 'conflict_detected' && (!o.nextRetryAt || o.nextRetryAt <= now)
    );
    const held = queue.filter(
      o => o.syncStatus === 'conflict_detected' || (o.nextRetryAt && o.nextRetryAt > now)
    );

    if (runnable.length === 0) {
      return {
        acked: 0,
        conflicts: held.filter(h => h.syncStatus === 'conflict_detected').length,
        failed: held.filter(h => h.syncStatus === 'failed').length,
        remaining: queue
      };
    }

    try {
      const res = await fetchImpl(`${backendUrl}/api/sync/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ operations: runnable.slice(0, 50) })
      });

      if (res.status === 401 || res.status === 403) {
        return { acked: 0, conflicts: 0, failed: runnable.length, remaining: queue };
      }

      const body = await res.json().catch(() => ({}));
      const results = Array.isArray(body?.results) ? body.results : [];
      const resultMap = new Map<string, any>(results.map((r: any) => [r.operationId, r]));

      let acked = 0;
      let conflicts = held.filter(h => h.syncStatus === 'conflict_detected').length;
      let failed = held.filter(h => h.syncStatus === 'failed').length;
      const nextRemaining: OutboxOperation[] = [...held];

      for (const op of runnable) {
        const resItem = resultMap.get(op.operationId);
        if (!resItem) {
          nextRemaining.push({ ...op, syncStatus: 'outcome_unknown', updatedAt: now });
          continue;
        }
        if (resItem.ok) {
          acked += 1;
          continue;
        }
        if (resItem.conflict || resItem.syncStatus === 'conflict_detected') {
          conflicts += 1;
          nextRemaining.push({
            ...op,
            syncStatus: 'conflict_detected',
            conflictId: resItem.conflictId || null,
            errorMessage: resItem.error || 'Version conflict detected on server.',
            serverState: resItem.serverState,
            updatedAt: now
          });
          continue;
        }

        const nextRetry = op.retryCount + 1;
        const permanentlyRejected = resItem.statusCode >= 400 && resItem.statusCode < 500 && resItem.statusCode !== 408;
        const backoff = Math.min(180_000, 5_000 * Math.pow(2, Math.min(nextRetry - 1, 5))) + Math.floor(Math.random() * 1500);
        failed += 1;
        nextRemaining.push({
          ...op,
          syncStatus: permanentlyRejected || nextRetry >= 8 ? 'failed' : 'pending_sync',
          retryCount: nextRetry,
          nextRetryAt: permanentlyRejected ? Number.MAX_SAFE_INTEGER : now + backoff,
          errorMessage: resItem.error || `HTTP ${resItem.statusCode}`,
          updatedAt: now
        });
      }

      this.saveOutbox(userId, nextRemaining);
      return { acked, conflicts, failed, remaining: nextRemaining };
    } catch {
      // Network loss mid-batch -> outcome unknown, preserve safely with bounded backoff
      const updatedQueue = queue.map(op => {
        if (op.syncStatus === 'conflict_detected') return op;
        const nextRetry = op.retryCount + 1;
        const backoff = Math.min(180_000, 5_000 * Math.pow(2, Math.min(nextRetry - 1, 5)));
        return {
          ...op,
          syncStatus: 'outcome_unknown' as UnifiedSyncStatus,
          retryCount: nextRetry,
          nextRetryAt: now + backoff,
          errorMessage: 'Network dropped while synchronizing (outcome unknown)',
          updatedAt: now
        };
      });
      this.saveOutbox(userId, updatedQueue);
      return { acked: 0, conflicts: 0, failed: 0, remaining: updatedQueue };
    }
  },

  async fetchDeltaChanges(
    backendUrl: string,
    token: string,
    scopeKey: string,
    querySuffix = '',
    fetchImpl: typeof fetch = fetch
  ) {
    const since = this.loadCheckpoint(scopeKey);
    const sep = querySuffix ? `&${querySuffix.replace(/^[?&]/, '')}` : '';
    const res = await fetchImpl(`${backendUrl}/api/sync/changes?since=${since}${sep}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (data?.checkpointAt) {
      this.saveCheckpoint(scopeKey, data.checkpointAt);
    }
    return data;
  }
};
