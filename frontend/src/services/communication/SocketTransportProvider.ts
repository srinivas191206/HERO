import { io, Socket } from 'socket.io-client';
import { ITransport } from '../priority/PriorityEngine';
import { clientEventBus } from '../events/EventBus';
import { localDb } from '../queue/OfflineDatabase';
import { UserRole } from '../../types';

const getBackendUrl = () => {
  if (typeof window !== 'undefined') {
    const savedIp = localStorage.getItem('tactical_server_ip');
    if (savedIp) {
      return `http://${savedIp}:5001`;
    }
    const hostname = window.location.hostname;
    return `http://${hostname}:5001`;
  }
  return 'http://localhost:5001';
};

export class SocketTransportProvider implements ITransport {
  private socket: Socket | null = null;
  private connected = false;
  private hasConnectedOnce = false;
  private serverUrl: string;
  private lastTelemetryCacheWrite = new Map<string, number>();

  constructor(serverUrl?: string) {
    this.serverUrl = serverUrl || getBackendUrl();
  }

  connect(userId: string, role: UserRole, teamId: string | null, token?: string | null) {
    if (this.socket) {
      this.socket.disconnect();
    }

    const authToken = token || (typeof window !== 'undefined' ? localStorage.getItem('tactical_token') : null);
    console.log(`[SocketTransport] Connecting to command node at: ${this.serverUrl}`);
    this.socket = io(this.serverUrl, {
      auth: { token: authToken },
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 30000,
      randomizationFactor: 0.4,
      timeout: 7000
    });

    this.socket.on('connect', () => {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      console.log('[SocketTransport] WebSocket link established.');
      this.connected = true;

      this.socket?.emit('register', { userId, role, teamId });
      clientEventBus.publish('network:online');
      if (isReconnect) {
        clientEventBus.publish('socket:reconnected');
      }
    });

    this.socket.on('disconnect', () => {
      console.log('[SocketTransport] WebSocket link severed.');
      this.connected = false;
      clientEventBus.publish('network:offline');
    });

    this.socket.on('connect_error', (err) => {
      console.warn('[SocketTransport] Connection error:', err?.message);
      if (this.connected) {
        this.connected = false;
        clientEventBus.publish('network:offline');
      }
    });

    this.initSocketListeners();
  }

  sendReadReceipts(messageIds: string[]) {
    if (this.socket && this.connected && messageIds.length > 0) {
      this.socket.emit('message:read', { messageIds });
    }
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
      this.connected = false;
    }
  }

  switchDistrict(districtId: string) {
    if (this.socket && this.connected && districtId) {
      this.socket.emit('dispatcher:switch_district', { districtId });
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  send(priority: number, type: string, payload: any): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.socket || !this.connected) {
        return reject(new Error('Transport disconnected. Item buffered.'));
      }

      let socketEvent = '';
      if (type === 'message') socketEvent = 'message:send';
      else if (type === 'sos') socketEvent = 'sos:trigger';
      else if (type === 'gps') socketEvent = 'heartbeat';
      else if (type === 'evidence') socketEvent = 'evidence:send';
      else socketEvent = type;

      const supportsAck = type === 'message' || type === 'evidence' || type === 'sos';
      if (supportsAck) {
        const ackEvent = `${type}:ack`;
        const timeoutHandle = setTimeout(() => {
          this.socket?.off(ackEvent, ackHandler);
          reject(new Error(`ACK Timeout: Server response lagged for ${type}.`));
        }, 10000);

        const ackHandler = (ack: { id?: string; status: string; error?: string }) => {
          if (!payload.id || !ack.id || ack.id === payload.id) {
            clearTimeout(timeoutHandle);
            this.socket?.off(ackEvent, ackHandler);
            if (ack.status === 'delivered') {
              resolve({ success: true });
            } else {
              reject(new Error(ack.error || `Server rejected ${type}.`));
            }
          }
        };
        this.socket.on(ackEvent, ackHandler);
      }

      this.socket.emit(socketEvent, payload);

      if (!supportsAck) {
        resolve({ success: true });
      }
    });
  }

  private initSocketListeners() {
    if (!this.socket) return;

    // Listen for incoming messages
    this.socket.on('message:receive', async (msg: any) => {
      console.log(`[SocketTransport] Received message from ${msg.senderId}`);
      const status = msg.deliveryStatus === 'read' ? 'read' : 'delivered';
      await localDb.cachedMessages.put({
        ...msg,
        deliveryStatus: status,
        deliveredAt: msg.deliveredAt || Date.now(),
        syncStatus: status
      });
      clientEventBus.publish('message:received', {
        ...msg,
        deliveryStatus: status,
        deliveredAt: msg.deliveredAt || Date.now(),
        syncStatus: status
      });
    });

    // Listen for delivered / read message receipts
    this.socket.on('message:receipt', async (receipt: { id: string; deliveryStatus: 'delivered' | 'read'; deliveredAt?: number | null; readAt?: number | null; readBy?: string | null }) => {
      if (!receipt?.id) return;
      const existing = await localDb.cachedMessages.get(receipt.id).catch(() => null);
      const isRead = existing?.deliveryStatus === 'read' || receipt.deliveryStatus === 'read';
      const nextStatus: 'delivered' | 'read' = isRead ? 'read' : 'delivered';
      if (existing) {
        await localDb.cachedMessages.update(receipt.id, {
          deliveryStatus: nextStatus,
          deliveredAt: existing.deliveredAt || receipt.deliveredAt || Date.now(),
          readAt: isRead ? (existing.readAt || receipt.readAt || Date.now()) : (existing.readAt || null),
          readBy: isRead ? (existing.readBy || receipt.readBy || null) : (existing.readBy || null),
          syncStatus: nextStatus
        }).catch(() => {});
      }
      clientEventBus.publish('message:receipt', {
        ...receipt,
        deliveryStatus: nextStatus
      });
    });

    // Listen for critical SOS broadcasts (P1 alerts) — publish immediately for zero-latency alarm
    this.socket.on('sos:broadcast', (data: any) => {
      console.log('[SocketTransport] CRITICAL SOS BEACON BROADCAST RECEIVED', data);
      clientEventBus.publish('sos:received', data);

      localDb.cachedIncidents.put(data.incident).catch(() => {});
      localDb.cachedOfficers.update(data.officerId, { status: 'Emergency' }).catch(() => {});
    });

    // Listen for incoming evidence broadcasts and delivery ACKs
    this.socket.on('evidence:receive', async (ev: any) => {
      console.log(`[SocketTransport] Received evidence from ${ev.officerId}`);
      await localDb.cachedEvidence.put({
        ...ev,
        syncStatus: 'delivered'
      });
      clientEventBus.publish('evidence:received', ev);
    });

    this.socket.on('evidence:ack', async (ack: { id?: string; status: string; hash?: string; hashVerified?: boolean; error?: string }) => {
      if (ack?.id) {
        await localDb.cachedEvidence.update(ack.id, {
          syncStatus: ack.status === 'delivered' ? 'delivered' : 'failed',
          ...(ack.hash ? { hash: ack.hash } : {}),
          ...(typeof ack.hashVerified === 'boolean' ? { hashVerified: ack.hashVerified } : {})
        });
      }
      clientEventBus.publish('evidence:ack', ack);
    });

    // Listen for telemetry updates: publish immediately for low-latency UI, throttle IndexedDB persistence
    this.socket.on('officer:telemetry', (data: any) => {
      if (!data?.userId) return;
      clientEventBus.publish('officer:updated', data.userId);
      clientEventBus.publish('officer:telemetry', data);

      const now = Date.now();
      const lastWrite = this.lastTelemetryCacheWrite.get(data.userId) || 0;
      if (now - lastWrite < 10_000) return;
      this.lastTelemetryCacheWrite.set(data.userId, now);

      localDb.cachedOfficers.get(data.userId).then((officer: any) => {
        if (!officer) return;
        return localDb.cachedOfficers.update(data.userId, {
          battery: data.battery,
          status: data.status,
          lastHeartbeat: data.lastHeartbeat,
          location: data.location ? {
            latitude: data.location.lat,
            longitude: data.location.lng,
            heading: data.location.heading,
            speed: data.location.speed,
            accuracy: data.location.accuracy,
            timestamp: data.lastHeartbeat
          } : null
        });
      }).catch(() => {});
    });

    // Listen for status changes (Online, Offline, Lost Connection)
    this.socket.on('officer:status_change', async (data: { userId: string; status: any; lastHeartbeat: number }) => {
      const officer = await localDb.cachedOfficers.get(data.userId);
      if (officer) {
        await localDb.cachedOfficers.update(data.userId, {
          status: data.status,
          lastHeartbeat: data.lastHeartbeat
        });
      }
      clientEventBus.publish('officer:status_changed', data);
      clientEventBus.publish('officer:status_change', data);
    });

    // Listen for walkie-talkie audio streaming chunks
    this.socket.on('voice:stream', (data: any) => {
      clientEventBus.publish('voice:stream_received', data);
    });

    // WebRTC call negotiations
    this.socket.on('call:incoming', (data: any) => {
      clientEventBus.publish('call:incoming_received', data);
    });

    this.socket.on('call:accepted', (data: any) => {
      clientEventBus.publish('call:accepted_received', data);
    });

    this.socket.on('call:rejected', (data: any) => {
      clientEventBus.publish('call:rejected_received', data);
    });

    this.socket.on('call:ended', () => {
      clientEventBus.publish('call:ended_received');
    });

    // General alarm notifications for dispatchers
    this.socket.on('incident:warning', (data: any) => {
      clientEventBus.publish('incident:warning_received', data);
    });

    // Live incident status, escalation & assignment broadcasts (District Command + State Admins + Rescue)
    this.socket.on('incident:updated', (data: any) => {
      clientEventBus.publish('incident:updated', data);
    });

    this.socket.on('sos:escalated', (data: any) => {
      clientEventBus.publish('sos:escalated', data);
      clientEventBus.publish('incident:updated', data);
    });

    // Unified Event, Lifecycle, Verification, Dispatch Assignment & Timeline broadcasts
    this.socket.on('sos:received', (data: any) => {
      clientEventBus.publish('sos:received', data);
    });

    this.socket.on('event:received', (data: any) => {
      clientEventBus.publish('event:received', data);
    });

    this.socket.on('event:updated', (data: any) => {
      clientEventBus.publish('event:updated', data);
    });

    this.socket.on('incident:acknowledged', (data: any) => {
      clientEventBus.publish('incident:acknowledged', data);
    });

    this.socket.on('verification:updated', (data: any) => {
      clientEventBus.publish('verification:updated', data);
    });

    this.socket.on('assignment:created', (data: any) => {
      clientEventBus.publish('assignment:created', data);
    });

    this.socket.on('assignment:updated', (data: any) => {
      clientEventBus.publish('assignment:updated', data);
    });

    this.socket.on('timeline:updated', (data: any) => {
      clientEventBus.publish('timeline:updated', data);
    });

    this.socket.on('escalation:created', (data: any) => {
      clientEventBus.publish('escalation:created', data);
    });

    this.socket.on('escalation:updated', (data: any) => {
      clientEventBus.publish('escalation:updated', data);
    });

    this.socket.on('city:settings_updated', (data: any) => {
      clientEventBus.publish('city:settings_updated', data);
    });

    this.socket.on('city:users_updated', (data: any) => {
      clientEventBus.publish('city:users_updated', data);
    });
  }
}
