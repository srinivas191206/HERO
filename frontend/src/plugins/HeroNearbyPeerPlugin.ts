import { registerPlugin, PluginListenerHandle } from '@capacitor/core';

export interface NearbyPeerInfo {
  endpointId: string;
  endpointName: string;
  connectedAt: number;
}

export interface NearbyPeerStatus {
  advertising: boolean;
  discovering: boolean;
  permissionsGranted: boolean;
  connectedCount: number;
  connectedPeers: NearbyPeerInfo[];
  lastError: string;
}

export interface HeroNearbyPeerPlugin {
  requestNearbyPermissions(): Promise<NearbyPeerStatus>;
  startPeerMesh(options?: { deviceName?: string; serviceId?: string }): Promise<NearbyPeerStatus>;
  stopPeerMesh(): Promise<NearbyPeerStatus>;
  getPeerStatus(): Promise<NearbyPeerStatus>;
  broadcastEnvelope(options: { payloadJson: string }): Promise<{ sentCount: number }>;
  sendEnvelopeToPeer(options: { endpointId: string; payloadJson: string }): Promise<{ sentCount: number }>;
  addListener(
    eventName: 'peerConnected',
    listenerFunc: (event: { endpointId: string; endpointName: string; connectedCount: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'peerDisconnected',
    listenerFunc: (event: { endpointId: string; connectedCount: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'payloadReceived',
    listenerFunc: (event: { endpointId: string; payloadJson: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'meshStatusChanged',
    listenerFunc: (status: NearbyPeerStatus) => void
  ): Promise<PluginListenerHandle>;
}

const HeroNearbyPeer = registerPlugin<HeroNearbyPeerPlugin>('HeroNearbyPeer');

export default HeroNearbyPeer;
