import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import HeroNearbyPeer, { NearbyPeerStatus } from '../../plugins/HeroNearbyPeerPlugin';
import { clientEventBus } from '../events/EventBus';
import { localDb } from '../queue/OfflineDatabase';
import { Message } from '../../types';
import { safeRandomUUID } from '../../utils/uuid';

export type OfflineIncidentType =
  | 'flood'
  | 'fire'
  | 'accident'
  | 'collapse'
  | 'medical'
  | 'landslide'
  | 'law_order'
  | 'other';

export interface OfflineIncidentRecord {
  id: string;
  idempotencyKey: string;
  incidentType: OfflineIncidentType | string;
  title: string;
  description: string;
  priority: 'P1' | 'P2' | 'P3' | 'P4';
  locationLat: number | null;
  locationLng: number | null;
  photoData: string | null;
  peopleAffected: number;
  reporterId: string;
  reporterName: string;
  districtId: string;
  timestamp: number;
  originDeviceId: string;
  relayedByPeers: string[];
  syncStatus: 'local_only' | 'relayed_to_peer' | 'relayed_from_peer' | 'synced';
  serverReferenceNumber?: string | null;
  mergedAt?: number | null;
}

export interface QueuedMessageReceipt {
  id: string;
  deliveryStatus: 'delivered' | 'read';
  deliveredAt: number;
  readAt?: number | null;
  readBy?: string | null;
}

type PeerEnvelope =
  | {
      kind: 'incident_bundle';
      senderDeviceId: string;
      senderName: string;
      incidents: OfflineIncidentRecord[];
    }
  | {
      kind: 'chat_message';
      senderDeviceId: string;
      senderName: string;
      message: Message;
    }
  | {
      kind: 'message_receipt';
      senderDeviceId: string;
      receipt: QueuedMessageReceipt;
    };

const OFFLINE_INCIDENTS_KEY = 'hero_offline_incidents_v1';
const PENDING_RECEIPTS_KEY = 'hero_pending_msg_receipts_v1';
const DEVICE_ID_KEY = 'hero_peer_device_id';

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // On storage quota pressure, prune embedded photos from already-synced offline incidents first
    if (key === OFFLINE_INCIDENTS_KEY && Array.isArray(value)) {
      try {
        const compacted = (value as OfflineIncidentRecord[]).map((item) =>
          item.syncStatus === 'synced' && item.photoData ? { ...item, photoData: null } : item
        );
        window.localStorage.setItem(key, JSON.stringify(compacted));
        console.warn('[PeerRelayService] Storage quota hit: pruned photos from already-synced incidents.');
      } catch {
        console.warn('[PeerRelayService] Local storage quota exceeded; unable to persist peer cache.');
      }
    }
  }
}

export function getOrCreatePeerDeviceId(): string {
  if (typeof window === 'undefined') return 'device_ssr';
  const existing = window.localStorage.getItem(DEVICE_ID_KEY);
  if (existing && existing.trim()) return existing.trim();
  const next = `dev_${safeRandomUUID().slice(0, 12)}`;
  window.localStorage.setItem(DEVICE_ID_KEY, next);
  return next;
}

export function compressPhotoForPeerRelay(
  rawDataUrl: string,
  maxWidth = 480,
  maxHeight = 360,
  quality = 0.5
): Promise<string> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(rawDataUrl);
  }
  return new Promise(resolve => {
    const img = new Image();
    img.src = rawDataUrl;
    img.onload = () => {
      let width = img.width || maxWidth;
      let height = img.height || maxHeight;
      if (width > height && width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      } else if (height >= width && height > maxHeight) {
        width = Math.round((width * maxHeight) / height);
        height = maxHeight;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(rawDataUrl);
  });
}

class PeerRelayManager {
  private initialized = false;
  private listeners: PluginListenerHandle[] = [];
  private activeUserId = 'unknown';
  private activeUserName = 'HERO-Officer';
  private meshStatus: NearbyPeerStatus = {
    advertising: false,
    discovering: false,
    permissionsGranted: false,
    connectedCount: 0,
    connectedPeers: [],
    lastError: ''
  };

  isNativeAndroid(): boolean {
    try {
      return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    } catch {
      return false;
    }
  }

  getStatus(): NearbyPeerStatus {
    return this.meshStatus;
  }

  loadOfflineIncidents(): OfflineIncidentRecord[] {
    return readJson<OfflineIncidentRecord[]>(OFFLINE_INCIDENTS_KEY, []).sort((a, b) => b.timestamp - a.timestamp);
  }

  saveOfflineIncidents(items: OfflineIncidentRecord[]): void {
    writeJson(OFFLINE_INCIDENTS_KEY, items);
    clientEventBus.publish('peer_relay:incidents_changed', items);
  }

  loadPendingReceipts(): QueuedMessageReceipt[] {
    return readJson<QueuedMessageReceipt[]>(PENDING_RECEIPTS_KEY, []);
  }

  savePendingReceipts(items: QueuedMessageReceipt[]): void {
    writeJson(PENDING_RECEIPTS_KEY, items);
  }

  queueReceipt(receipt: QueuedMessageReceipt): void {
    const existing = this.loadPendingReceipts();
    const idx = existing.findIndex(r => r.id === receipt.id);
    if (idx >= 0) {
      const prev = existing[idx];
      const merged: QueuedMessageReceipt = {
        id: receipt.id,
        deliveryStatus: prev.deliveryStatus === 'read' || receipt.deliveryStatus === 'read' ? 'read' : 'delivered',
        deliveredAt: prev.deliveredAt || receipt.deliveredAt,
        readAt: prev.readAt || receipt.readAt || null,
        readBy: prev.readBy || receipt.readBy || null
      };
      existing[idx] = merged;
      this.savePendingReceipts(existing);
    } else {
      this.savePendingReceipts([...existing, receipt]);
    }
  }

  async init(userId: string, userName: string): Promise<void> {
    this.activeUserId = userId || 'unknown';
    this.activeUserName = userName || 'HERO-Officer';

    if (!this.isNativeAndroid() || this.initialized) return;
    this.initialized = true;

    try {
      const h1 = await HeroNearbyPeer.addListener('meshStatusChanged', status => {
        this.meshStatus = status;
        clientEventBus.publish('peer_relay:status', status);
      });

      const h2 = await HeroNearbyPeer.addListener('peerConnected', async ev => {
        const status = await HeroNearbyPeer.getPeerStatus().catch(() => this.meshStatus);
        this.meshStatus = status;
        clientEventBus.publish('peer_relay:status', status);
        await this.syncWithConnectedPeer(ev.endpointId);
      });

      const h3 = await HeroNearbyPeer.addListener('peerDisconnected', async () => {
        const status = await HeroNearbyPeer.getPeerStatus().catch(() => this.meshStatus);
        this.meshStatus = status;
        clientEventBus.publish('peer_relay:status', status);
      });

      const h4 = await HeroNearbyPeer.addListener('payloadReceived', async ev => {
        await this.handleIncomingPayload(ev.endpointId, ev.payloadJson);
      });

      this.listeners.push(h1, h2, h3, h4);
      this.meshStatus = await HeroNearbyPeer.getPeerStatus().catch(() => this.meshStatus);
      clientEventBus.publish('peer_relay:status', this.meshStatus);
    } catch (err) {
      console.warn('[PeerRelayService] Native Nearby plugin unavailable:', err);
    }
  }

  async startMesh(userName?: string): Promise<NearbyPeerStatus> {
    if (userName) this.activeUserName = userName;
    if (!this.isNativeAndroid()) {
      return this.meshStatus;
    }
    const label = `${this.activeUserName.slice(0, 18)} (${getOrCreatePeerDeviceId().slice(-4)})`;
    const status = await HeroNearbyPeer.startPeerMesh({ deviceName: label });
    this.meshStatus = status;
    clientEventBus.publish('peer_relay:status', status);
    return status;
  }

  async stopMesh(): Promise<NearbyPeerStatus> {
    if (!this.isNativeAndroid()) return this.meshStatus;
    const status = await HeroNearbyPeer.stopPeerMesh();
    this.meshStatus = status;
    clientEventBus.publish('peer_relay:status', status);
    return status;
  }

  async recordOfflineIncident(input: {
    incidentType: OfflineIncidentType | string;
    title: string;
    description: string;
    locationLat: number | null;
    locationLng: number | null;
    photoData: string | null;
    peopleAffected: number;
    reporterId: string;
    reporterName: string;
    districtId: string;
  }): Promise<OfflineIncidentRecord> {
    const id = `inc_${safeRandomUUID()}`;
    const compressedPhoto = input.photoData ? await compressPhotoForPeerRelay(input.photoData) : null;
    const peopleAffected = Math.max(0, Math.round(Number(input.peopleAffected) || 0));
    const priority: OfflineIncidentRecord['priority'] =
      peopleAffected >= 10 || input.incidentType === 'collapse' || input.incidentType === 'fire'
        ? 'P1'
        : peopleAffected >= 3 || input.incidentType === 'medical' || input.incidentType === 'accident' || input.incidentType === 'flood'
          ? 'P2'
          : 'P3';

    const record: OfflineIncidentRecord = {
      id,
      idempotencyKey: `idem_${id}`,
      incidentType: input.incidentType || 'other',
      title: input.title.trim() || `${input.incidentType} Incident`,
      description: input.description.trim(),
      priority,
      locationLat: input.locationLat,
      locationLng: input.locationLng,
      photoData: compressedPhoto,
      peopleAffected,
      reporterId: input.reporterId,
      reporterName: input.reporterName,
      districtId: input.districtId,
      timestamp: Date.now(),
      originDeviceId: getOrCreatePeerDeviceId(),
      relayedByPeers: [],
      syncStatus: 'local_only'
    };

    const existing = this.loadOfflineIncidents();
    this.saveOfflineIncidents([record, ...existing]);

    // Immediately broadcast to any Nearby Connections peers (Wi-Fi Direct / Bluetooth)
    await this.broadcastIncidentBundle([record]);
    return record;
  }

  mergeIncomingIncident(incoming: OfflineIncidentRecord, fromPeerName: string): { record: OfflineIncidentRecord; isNew: boolean } {
    const list = this.loadOfflineIncidents();
    const idx = list.findIndex(
      item => item.id === incoming.id || (incoming.idempotencyKey && item.idempotencyKey === incoming.idempotencyKey)
    );

    const peerTag = fromPeerName || incoming.originDeviceId || 'peer';
    if (idx >= 0) {
      const current = list[idx];
      const mergedPeers = Array.from(new Set([...(current.relayedByPeers || []), ...(incoming.relayedByPeers || []), peerTag]));
      const merged: OfflineIncidentRecord = {
        ...current,
        description:
          current.description && current.description.length >= (incoming.description || '').length
            ? current.description
            : incoming.description || current.description,
        photoData: current.photoData || incoming.photoData || null,
        locationLat: current.locationLat ?? incoming.locationLat ?? null,
        locationLng: current.locationLng ?? incoming.locationLng ?? null,
        peopleAffected: Math.max(current.peopleAffected || 0, incoming.peopleAffected || 0),
        relayedByPeers: mergedPeers,
        syncStatus: current.syncStatus === 'synced' || incoming.syncStatus === 'synced' ? 'synced' : current.syncStatus,
        serverReferenceNumber: current.serverReferenceNumber || incoming.serverReferenceNumber || null,
        mergedAt: Date.now()
      };
      const next = [...list];
      next[idx] = merged;
      this.saveOfflineIncidents(next);
      return { record: merged, isNew: false };
    }

    const added: OfflineIncidentRecord = {
      ...incoming,
      relayedByPeers: Array.from(new Set([...(incoming.relayedByPeers || []), peerTag])),
      syncStatus: incoming.syncStatus === 'synced' ? 'synced' : 'relayed_from_peer'
    };
    this.saveOfflineIncidents([added, ...list]);
    return { record: added, isNew: true };
  }

  private async broadcastIncidentBundle(incidents: OfflineIncidentRecord[]): Promise<void> {
    if (!this.isNativeAndroid() || this.meshStatus.connectedCount === 0 || incidents.length === 0) return;
    const env: PeerEnvelope = {
      kind: 'incident_bundle',
      senderDeviceId: getOrCreatePeerDeviceId(),
      senderName: this.activeUserName,
      incidents
    };
    try {
      const res = await HeroNearbyPeer.broadcastEnvelope({ payloadJson: JSON.stringify(env) });
      if (res.sentCount > 0) {
        const ids = new Set(incidents.map(i => i.id));
        const updated = this.loadOfflineIncidents().map(item =>
          ids.has(item.id) && item.syncStatus === 'local_only'
            ? { ...item, syncStatus: 'relayed_to_peer' as const }
            : item
        );
        this.saveOfflineIncidents(updated);
      }
    } catch (err) {
      console.warn('[PeerRelayService] Broadcast incident failed:', err);
    }
  }

  async relayChatMessage(message: Message): Promise<void> {
    if (!this.isNativeAndroid() || this.meshStatus.connectedCount === 0) return;
    const env: PeerEnvelope = {
      kind: 'chat_message',
      senderDeviceId: getOrCreatePeerDeviceId(),
      senderName: this.activeUserName,
      message
    };
    try {
      await HeroNearbyPeer.broadcastEnvelope({ payloadJson: JSON.stringify(env) });
    } catch (err) {
      console.warn('[PeerRelayService] Relay chat message failed:', err);
    }
  }

  async relayReceipt(receipt: QueuedMessageReceipt): Promise<void> {
    this.queueReceipt(receipt);
    if (!this.isNativeAndroid() || this.meshStatus.connectedCount === 0) return;
    const env: PeerEnvelope = {
      kind: 'message_receipt',
      senderDeviceId: getOrCreatePeerDeviceId(),
      receipt
    };
    try {
      await HeroNearbyPeer.broadcastEnvelope({ payloadJson: JSON.stringify(env) });
    } catch (err) {
      console.warn('[PeerRelayService] Relay receipt failed:', err);
    }
  }

  private async syncWithConnectedPeer(endpointId: string): Promise<void> {
    if (!this.isNativeAndroid()) return;
    const incidents = this.loadOfflineIncidents().slice(0, 30);
    if (incidents.length > 0) {
      const env: PeerEnvelope = {
        kind: 'incident_bundle',
        senderDeviceId: getOrCreatePeerDeviceId(),
        senderName: this.activeUserName,
        incidents
      };
      await HeroNearbyPeer.sendEnvelopeToPeer({
        endpointId,
        payloadJson: JSON.stringify(env)
      }).catch(() => {});
      const updated = this.loadOfflineIncidents().map(item =>
        item.syncStatus === 'local_only' ? { ...item, syncStatus: 'relayed_to_peer' as const } : item
      );
      this.saveOfflineIncidents(updated);
    }

    // Exchange recent cached messages & receipts over Nearby Connections
    try {
      const msgs = (await localDb.cachedMessages.orderBy('timestamp').toArray()) as Message[];
      for (const msg of msgs.slice(-25)) {
        const msgEnv: PeerEnvelope = {
          kind: 'chat_message',
          senderDeviceId: getOrCreatePeerDeviceId(),
          senderName: this.activeUserName,
          message: msg
        };
        await HeroNearbyPeer.sendEnvelopeToPeer({
          endpointId,
          payloadJson: JSON.stringify(msgEnv)
        }).catch(() => {});
      }
      for (const rcpt of this.loadPendingReceipts().slice(-40)) {
        const rcptEnv: PeerEnvelope = {
          kind: 'message_receipt',
          senderDeviceId: getOrCreatePeerDeviceId(),
          receipt: rcpt
        };
        await HeroNearbyPeer.sendEnvelopeToPeer({
          endpointId,
          payloadJson: JSON.stringify(rcptEnv)
        }).catch(() => {});
      }
    } catch {}
  }

  private async handleIncomingPayload(endpointId: string, payloadJson: string): Promise<void> {
    try {
      const env = JSON.parse(payloadJson) as PeerEnvelope;
      if (!env || typeof env !== 'object') return;

      if (env.kind === 'incident_bundle' && Array.isArray(env.incidents)) {
        let addedAny = false;
        for (const inc of env.incidents) {
          if (!inc?.id) continue;
          const res = this.mergeIncomingIncident(inc, env.senderName || endpointId);
          if (res.isNew) addedAny = true;
        }
        if (addedAny) {
          clientEventBus.publish('peer_relay:incident_received', { from: env.senderName });
        }
      } else if (env.kind === 'chat_message' && env.message?.id) {
        const existing = await localDb.cachedMessages.get(env.message.id);
        const now = Date.now();
        if (!existing) {
          const msgToStore: Message = {
            ...env.message,
            deliveryStatus: env.message.deliveryStatus === 'read' ? 'read' : 'delivered',
            deliveredAt: env.message.deliveredAt || now,
            syncStatus: env.message.deliveryStatus === 'read' ? 'read' : 'delivered'
          };
          await localDb.cachedMessages.put(msgToStore);
          clientEventBus.publish('message:received', msgToStore);
        }
        // Send delivered receipt back to peer path immediately
        if (env.message.senderId !== this.activeUserId) {
          await this.relayReceipt({
            id: env.message.id,
            deliveryStatus: 'delivered',
            deliveredAt: env.message.deliveredAt || now
          });
        }
      } else if (env.kind === 'message_receipt' && env.receipt?.id) {
        await this.applyReceiptLocally(env.receipt);
      }
    } catch (err) {
      console.warn('[PeerRelayService] Failed to parse incoming peer payload:', err);
    }
  }

  async applyReceiptLocally(receipt: QueuedMessageReceipt): Promise<void> {
    this.queueReceipt(receipt);
    try {
      const existing = (await localDb.cachedMessages.get(receipt.id)) as Message | null;
      if (existing) {
        const isRead = existing.deliveryStatus === 'read' || receipt.deliveryStatus === 'read';
        const nextStatus: 'delivered' | 'read' = isRead ? 'read' : 'delivered';
        await localDb.cachedMessages.update(receipt.id, {
          deliveryStatus: nextStatus,
          deliveredAt: existing.deliveredAt || receipt.deliveredAt,
          readAt: isRead ? existing.readAt || receipt.readAt || Date.now() : existing.readAt || null,
          readBy: isRead ? existing.readBy || receipt.readBy || null : existing.readBy || null,
          syncStatus: nextStatus
        });
      }
    } catch {}
    clientEventBus.publish('message:receipt', receipt);
  }

  async syncAllPendingIncidents(
    backendUrl: string,
    token: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<{ syncedCount: number; mergedCount: number; remainingCount: number }> {
    const all = this.loadOfflineIncidents();
    const pending = all.filter(i => i.syncStatus !== 'synced');
    if (pending.length === 0) {
      return { syncedCount: 0, mergedCount: 0, remainingCount: 0 };
    }

    const res = await fetchImpl(`${backendUrl}/api/sync/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ incidents: pending.slice(0, 50) })
    });

    if (!res.ok) {
      throw new Error(`Sync failed (HTTP ${res.status})`);
    }

    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const byId = new Map<string, any>(results.map((r: any) => [r.id, r]));

    const next = all.map(item => {
      const r = byId.get(item.id);
      if (!r) return item;
      return {
        ...item,
        syncStatus: 'synced' as const,
        serverReferenceNumber: r.incident?.referenceNumber || item.serverReferenceNumber || null
      };
    });
    this.saveOfflineIncidents(next);

    // Notify connected peers that these IDs are synced
    const syncedItems = next.filter(i => byId.has(i.id));
    await this.broadcastIncidentBundle(syncedItems);

    return {
      syncedCount: Number(data?.createdCount || 0) + Number(data?.mergedCount || 0),
      mergedCount: Number(data?.mergedCount || 0),
      remainingCount: next.filter(i => i.syncStatus !== 'synced').length
    };
  }

  async syncPendingMessagesAndReceipts(
    backendUrl: string,
    token: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<void> {
    const receipts = this.loadPendingReceipts();
    let messages: Message[] = [];
    try {
      messages = ((await localDb.cachedMessages.toArray()) as Message[]).filter(
        m => m.id !== 'm1' && (m.syncStatus === 'queued' || m.deliveryStatus === 'queued' || Boolean(m.readAt))
      );
    } catch {}

    if (messages.length === 0 && receipts.length === 0) return;

    const receiptsToSend = receipts.slice(0, 150);
    const res = await fetchImpl(`${backendUrl}/api/sync/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ messages: messages.slice(0, 100), receipts: receiptsToSend })
    });
    if (!res.ok) return;

    const data = await res.json().catch(() => ({}));
    if (Array.isArray(data?.syncedReceipts)) {
      const ackedIds = new Set<string>();
      for (const r of data.syncedReceipts) {
        await this.applyReceiptLocally(r);
        if (r?.id) ackedIds.add(String(r.id));
      }
      // Remove only receipts confirmed in this sync so queued items >150 or added mid-flight are preserved
      const remaining = this.loadPendingReceipts().filter(r => !ackedIds.has(String(r.id)));
      this.savePendingReceipts(remaining);
    }
  }
}

export const peerRelayService = new PeerRelayManager();
