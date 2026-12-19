import { localDb } from '../queue/OfflineDatabase';
import { clientPriorityEngine, ITransport } from '../priority/PriorityEngine';
import { clientEventBus } from '../events/EventBus';
import { Message, Incident, User, Evidence } from '../../types';
import { peerRelayService } from '../mesh/PeerRelayService';
import { SocketTransportProvider } from './SocketTransportProvider';

import { safeRandomUUID } from '../../utils/uuid';

export class CommunicationEngine {
  private transport: ITransport | null = null;
  private lastLocalCacheWriteByUser = new Map<string, number>();

  setTransport(transport: ITransport) {
    this.transport = transport;
    clientPriorityEngine.setTransport(transport);
  }

  getTransport(): ITransport | null {
    return this.transport;
  }

  isOnline(): boolean {
    return this.transport ? this.transport.isConnected() : false;
  }

  // P4 / P5: Send Message (Private / Team / Police Station)
  async sendMessage(msgInput: {
    senderId: string;
    recipientId: string | null;
    teamId: string | null;
    policeStationId?: string | null;
    body: string;
    isBroadcast: boolean;
  }): Promise<Message> {
    const id = safeRandomUUID();
    const timestamp = Date.now();
    const priority = msgInput.isBroadcast ? 5 : (msgInput.policeStationId ? 3 : msgInput.teamId ? 5 : 4); // P3 station, P4 private, P5 team/broadcast

    const message: Message = {
      id,
      senderId: msgInput.senderId,
      recipientId: msgInput.recipientId,
      teamId: msgInput.teamId,
      policeStationId: msgInput.policeStationId || null,
      body: msgInput.body,
      priority,
      timestamp,
      isBroadcast: msgInput.isBroadcast,
      deliveryStatus: 'queued',
      deliveredAt: null,
      readAt: null,
      readBy: null,
      syncStatus: 'queued'
    };

    // 1. Immediately cache in IndexedDB for local UI rendering
    await localDb.cachedMessages.put(message);

    // 2. Feed to Priority Engine
    await clientPriorityEngine.enqueue(
      'message',
      priority,
      message
    );

    // 3. Also relay over Nearby Connections if peer mesh is active
    void peerRelayService.relayChatMessage(message);

    // Publish internal message sent event
    clientEventBus.publish('message:local_created', message);

    return message;
  }

  async markMessagesRead(
    readerId: string,
    messageIds: string[],
    backendUrl?: string,
    token?: string | null
  ): Promise<void> {
    if (!messageIds.length) return;
    const now = Date.now();

    for (const id of messageIds) {
      await peerRelayService.applyReceiptLocally({
        id,
        deliveryStatus: 'read',
        deliveredAt: now,
        readAt: now,
        readBy: readerId
      });
      await peerRelayService.relayReceipt({
        id,
        deliveryStatus: 'read',
        deliveredAt: now,
        readAt: now,
        readBy: readerId
      });
    }

    if (this.transport && this.transport.isConnected() && this.transport instanceof SocketTransportProvider) {
      this.transport.sendReadReceipts(messageIds);
    }

    if (backendUrl && token) {
      fetch(`${backendUrl}/api/messages/read`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ messageIds })
      }).catch(() => {});
    }
  }

  // P1: Send SOS Beacon (Immediate Preemption — bypasses queue delay when online)
  async sendSOS(userId: string, lat: number | null, lng: number | null): Promise<void> {
    const payload = {
      id: safeRandomUUID(),
      userId,
      lat,
      lng,
      timestamp: Date.now()
    };

    // Publish local trigger immediately
    clientEventBus.publish('sos:local_triggered', payload);

    // Fast path: transmit directly over live Socket.IO immediately for <50ms Command Center alert
    if (this.transport && this.transport.isConnected()) {
      try {
        await this.transport.send(1, 'sos', payload);
        return;
      } catch (err) {
        console.warn('[CommunicationEngine] Fast-path SOS failed, falling back to offline queue:', err);
      }
    }

    // Offline fallback: enqueue at P1
    await clientPriorityEngine.enqueue('sos', 1, payload);
  }

  // P6: Send Location telemetry (GPS)
  async sendLocation(
    userId: string,
    battery: number,
    status: string,
    networkQuality: string,
    location?: {
      lat: number;
      lng: number;
      heading?: number;
      speed?: number;
      accuracy?: number;
    }
  ): Promise<void> {
    const packet = {
      userId,
      battery,
      status,
      networkQuality,
      location,
      timestamp: Date.now()
    };

    // Throttle local IndexedDB cache updates to avoid main-thread/disk churn on rapid GPS ticks
    const lastWrite = this.lastLocalCacheWriteByUser.get(userId) || 0;
    if (packet.timestamp - lastWrite >= 10_000) {
      this.lastLocalCacheWriteByUser.set(userId, packet.timestamp);
      localDb.cachedOfficers.get(userId).then((cachedUser: any) => {
        if (!cachedUser) return;
        return localDb.cachedOfficers.update(userId, {
          battery,
          status: status as any,
          lastHeartbeat: packet.timestamp,
          location: location ? {
            latitude: location.lat,
            longitude: location.lng,
            heading: location.heading,
            speed: location.speed,
            accuracy: location.accuracy,
            networkQuality,
            timestamp: packet.timestamp
          } : null
        });
      }).catch(() => {});
    }

    // Fast path: send directly over live Socket.IO without churning through IndexedDB outboundQueue
    if (this.transport && this.transport.isConnected()) {
      try {
        await this.transport.send(6, 'gps', packet);
        return;
      } catch {
        // Fall through to offline queue on send failure
      }
    }

    // Offline fallback: queue location update at P6
    await clientPriorityEngine.enqueue(
      'gps',
      6,
      packet,
      'dedup_gps_latest' // Deduplicate GPS to prevent backlog bloating
    );
  }

  // P3: Send Voice Chunk for Walkie-Talkie (Push-To-Talk)
  async sendVoiceChunk(
    senderId: string,
    audioData: string, // base64 string representation
    channel: string = 'Command'
  ): Promise<void> {
    const payload = { senderId, audioData, channel };
    
    // Voice chunks are treated as Priority 3. If online, send directly for real-time delivery
    if (this.transport && this.transport.isConnected()) {
      try {
        await this.transport.send(3, 'voice:chunk', payload);
      } catch (err) {
        console.error('[CommunicationEngine] Direct voice streaming failed:', err);
      }
    } else {
      console.log('[CommunicationEngine] Walkie-talkie muted: Client offline.');
    }
  }

  // Call management signals
  async initiateCall(callerId: string, calleeId: string, room: string): Promise<void> {
    if (this.transport && this.transport.isConnected()) {
      await this.transport.send(2, 'call:request', { callerId, calleeId, room });
    } else {
      throw new Error('Call failed: Host node unreachable.');
    }
  }

  async acceptCall(callerId: string, calleeId: string, room: string): Promise<void> {
    if (this.transport && this.transport.isConnected()) {
      await this.transport.send(2, 'call:accept', { callerId, calleeId, room });
    }
  }

  async rejectCall(callerId: string, calleeId: string): Promise<void> {
    if (this.transport && this.transport.isConnected()) {
      await this.transport.send(2, 'call:reject', { callerId, calleeId });
    }
  }

  async hangupCall(callerId: string, calleeId: string): Promise<void> {
    if (this.transport && this.transport.isConnected()) {
      await this.transport.send(2, 'call:hangup', { callerId, calleeId });
    }
  }
}

export const clientCommunicationEngine = new CommunicationEngine();
