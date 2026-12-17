export interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  relationship: string;
}

export interface UserProfile {
  id: string;
  name: string;
  phone: string;
  emergencyContacts: EmergencyContact[];
  createdAt: string;
}

export type EmergencyTrigger = 'accident' | 'voice' | 'manual';

export type SafeWalkDeliveryState =
  | 'prepared'
  | 'sending'
  | 'submitted_to_sms'
  | 'awaiting_backend_confirmation'
  | 'backend_received'
  | 'failed'
  | 'unknown';

export interface LogEntry {
  timestamp: string;
  latitude: number | null;
  longitude: number | null;
  event: string;
}

export interface EmergencyEvent {
  id: string;
  userId: string;
  userPhone?: string;
  trigger: EmergencyTrigger;
  latitude: number | null;
  longitude: number | null;
  locationAccuracy?: number | null;
  locationStatus?: string;
  timestamp: string;
  capturedAtMs?: number;
  idempotencyKey?: string;
  sosStatus?: 'ping' | 'stop';
  retryCount?: number;
  nextRetryAt?: number;
  lastError?: string | null;
  deliveryState?: SafeWalkDeliveryState;
  status: 'pending' | 'sent' | 'failed' | 'cancelled' | 'unknown';
  offlineQueued: boolean;
  message: string;
  recordingPath?: string;
  audioDurationSec?: number;
  videoPaths?: {
    front?: string;
    back?: string;
    mode?: 'concurrent' | 'sequential';
  };
  logEntries?: LogEntry[];
}

export interface AppPermissions {
  location: boolean;
  microphone: boolean;
  motionSensors: boolean;
  sms: boolean;
  notifications: boolean;
}

export interface NetworkStatus {
  isOnline: boolean;
  connectionType: 'wifi' | 'cellular' | 'none';
}
