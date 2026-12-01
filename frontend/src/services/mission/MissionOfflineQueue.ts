import { AssignmentStatus, EnrichedAssignment } from '../../types';
import { safeRandomUUID } from '../../utils/uuid';

export interface PendingMissionAction {
  id: string;
  assignmentId: string;
  kind: 'status' | 'note';
  targetStatus?: AssignmentStatus;
  note?: string;
  expectedUpdatedAt: number;
  idempotencyKey: string;
  createdAt: number;
  status: 'pending' | 'syncing' | 'conflict' | 'failed';
  errorMessage?: string;
  conflictAssignment?: EnrichedAssignment | null;
}

export interface MissionFlushResult {
  syncedCount: number;
  conflictCount: number;
  failedCount: number;
  remaining: PendingMissionAction[];
}

const CACHE_KEY_PREFIX = 'hero_mission_cache_';
const QUEUE_KEY_PREFIX = 'hero_mission_queue_';

function readJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted WebViews
  }
}

export const MissionOfflineQueue = {
  loadCachedMissions(userId: string): EnrichedAssignment[] {
    if (!userId) return [];
    return readJsonStorage<EnrichedAssignment[]>(`${CACHE_KEY_PREFIX}${userId}`, []);
  },

  saveCachedMissions(userId: string, missions: EnrichedAssignment[]): void {
    if (!userId) return;
    writeJsonStorage(`${CACHE_KEY_PREFIX}${userId}`, missions);
  },

  loadPendingActions(userId: string): PendingMissionAction[] {
    if (!userId) return [];
    return readJsonStorage<PendingMissionAction[]>(`${QUEUE_KEY_PREFIX}${userId}`, []);
  },

  savePendingActions(userId: string, actions: PendingMissionAction[]): void {
    if (!userId) return;
    writeJsonStorage(`${QUEUE_KEY_PREFIX}${userId}`, actions);
  },

  enqueueAction(
    userId: string,
    input: {
      assignmentId: string;
      kind: 'status' | 'note';
      targetStatus?: AssignmentStatus;
      note?: string;
      expectedUpdatedAt: number;
    }
  ): PendingMissionAction[] {
    const existing = this.loadPendingActions(userId);
    const id = safeRandomUUID();
    const entry: PendingMissionAction = {
      id,
      assignmentId: input.assignmentId,
      kind: input.kind,
      targetStatus: input.targetStatus,
      note: input.note,
      expectedUpdatedAt: input.expectedUpdatedAt,
      idempotencyKey: `mob_${id}`,
      createdAt: Date.now(),
      status: 'pending'
    };
    const next = [...existing, entry];
    this.savePendingActions(userId, next);
    return next;
  },

  dismissConflictAction(userId: string, actionId: string): PendingMissionAction[] {
    const next = this.loadPendingActions(userId).filter(a => a.id !== actionId);
    this.savePendingActions(userId, next);
    return next;
  },

  async flushPendingActions(
    userId: string,
    backendUrl: string,
    token: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<MissionFlushResult> {
    const queue = this.loadPendingActions(userId);
    if (queue.length === 0) {
      return { syncedCount: 0, conflictCount: 0, failedCount: 0, remaining: [] };
    }

    let syncedCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    const remaining: PendingMissionAction[] = [];

    for (let i = 0; i < queue.length; i += 1) {
      const action = queue[i];
      if (action.status === 'conflict') {
        remaining.push(action);
        conflictCount += 1;
        continue;
      }

      try {
        const endpoint =
          action.kind === 'status'
            ? `${backendUrl}/api/assignments/${encodeURIComponent(action.assignmentId)}/status`
            : `${backendUrl}/api/assignments/${encodeURIComponent(action.assignmentId)}/notes`;
        const payload =
          action.kind === 'status'
            ? {
                status: action.targetStatus,
                notes: action.note,
                expectedUpdatedAt: action.expectedUpdatedAt,
                idempotencyKey: action.idempotencyKey
              }
            : {
                note: action.note,
                idempotencyKey: action.idempotencyKey
              };

        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });

        const body = await res.json().catch(() => ({}));
        if (res.ok) {
          syncedCount += 1;
          continue;
        }

        if (res.status === 409 || body?.conflict) {
          conflictCount += 1;
          remaining.push({
            ...action,
            status: 'conflict',
            errorMessage: body?.error || 'Assignment was modified or cancelled on command side.',
            conflictAssignment: body?.currentAssignment || null
          });
          // Any later queued offline status updates for the same superseded assignment should also stop overwriting
          for (let j = i + 1; j < queue.length; j += 1) {
            const later = queue[j];
            if (later.assignmentId === action.assignmentId) {
              remaining.push({
                ...later,
                status: 'conflict',
                errorMessage: 'Blocked by earlier conflict on this mission.',
                conflictAssignment: body?.currentAssignment || null
              });
              conflictCount += 1;
              i = j;
            } else {
              break;
            }
          }
          continue;
        }

        failedCount += 1;
        remaining.push({
          ...action,
          status: res.status >= 400 && res.status < 500 ? 'failed' : 'pending',
          errorMessage: body?.error || `HTTP ${res.status}`
        });
      } catch (err: any) {
        failedCount += 1;
        remaining.push({
          ...action,
          status: 'pending',
          errorMessage: err?.message || 'Network unavailable during sync'
        });
        // Preserve FIFO ordering by halting flush on connectivity drop
        for (let k = i + 1; k < queue.length; k += 1) {
          remaining.push(queue[k]);
        }
        break;
      }
    }

    this.savePendingActions(userId, remaining);
    return { syncedCount, conflictCount, failedCount, remaining };
  }
};
