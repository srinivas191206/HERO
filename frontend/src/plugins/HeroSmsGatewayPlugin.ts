import { registerPlugin } from '@capacitor/core';

export interface HeroGatewayStatus {
  enabled: boolean;
  serviceRunning?: boolean;
  backendUrl: string;
  pendingCount: number;
  relayedCount: number;
  forwardedTodayCount?: number;
  lastError: string;
  smsPermissionGranted: boolean;
  notificationScraperEnabled?: boolean;
  listenerBound?: boolean;
}

export type DeliveryStatus =
  | 'CAPTURED'
  | 'QUEUED'
  | 'FORWARDING'
  | 'FORWARDED'
  | 'FAILED'
  | 'RETRY_PENDING';

export interface NativeSmsAlertRow {
  alertId: string;
  sender: string;
  userPhone: string;
  trigger: string;
  lat: number;
  lng: number;
  isStop: boolean;
  pingCount: number;
  callAttempts: number;
  smsSentCount?: number;
  replyStatus?: string;
  localStatus: string; // 'pending_call' | 'calling' | 'safe' | 'escalated_state'
  deliveryStatus?: DeliveryStatus;
  backendIncidentId?: string;
  lastRelayError?: string;
  forwardedAt?: number;
  forwardingAttempts?: number;
  messageBody?: string;
  firstSeenAt: number;
  lastUpdatedAt: number;
  relayedCount: number;
  pendingRelayCount: number;
  breadcrumbs: Array<{ lat: number; lng: number; timestamp: number; isStop?: boolean; messageBody?: string; mapsUrl?: string }>;
}

export interface HeroAppProfile {
  flavor: 'police' | 'receiver';
  packageName: string;
  versionName: string;
}

export interface HeroSmsGatewayPlugin {
  getAppProfile(): Promise<HeroAppProfile>;
  getNotificationAccessStatus(): Promise<{ notificationScraperEnabled: boolean }>;
  openNotificationAccessSettings(): Promise<{ opened: boolean; notificationScraperEnabled: boolean }>;
  startGateway(): Promise<HeroGatewayStatus>;
  stopGateway(): Promise<HeroGatewayStatus>;
  configureRelay(options: {
    backendUrl?: string;
    gatewayKey?: string;
    cloudUrl?: string;
    cloudAnonKey?: string;
    cloudToken?: string;
    enabled?: boolean;
  }): Promise<HeroGatewayStatus>;
  flushQueue(): Promise<HeroGatewayStatus>;
  retryFailedForwards(options?: { alertId?: string }): Promise<HeroGatewayStatus>;
  clearAllAlerts(): Promise<HeroGatewayStatus>;
  getRelayStatus(): Promise<HeroGatewayStatus>;
  getInboxAlerts(): Promise<{ alerts: NativeSmsAlertRow[] }>;
  scanDeviceSmsInbox(): Promise<{ scanned: number; matched: number; alerts: NativeSmsAlertRow[] }>;
  sendFollowUpSms(options: { phoneNumber: string; alertId?: string; message?: string }): Promise<{ ok: boolean }>;
  updateLocalAlertState(options: { alertId: string; localStatus: string; incrementCall?: boolean }): Promise<{ ok: boolean }>;
  simulateIncomingSms(options: { body: string; sender?: string }): Promise<HeroGatewayStatus>;
}

const HeroSmsGateway = registerPlugin<HeroSmsGatewayPlugin>('HeroSmsGateway');

export default HeroSmsGateway;
