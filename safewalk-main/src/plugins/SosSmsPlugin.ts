import { registerPlugin } from '@capacitor/core';

export interface SosSmsSendOptions {
  phoneNumbers: string[];
  message: string;
  alertId?: string;
  isGatewayUpdate?: boolean;
}

export interface SosStopOptions {
  alertId?: string;
  gatewayNumber?: string;
  stopMessage?: string;
}

export interface SosSmsPlugin {
  sendEmergencySms(options: SosSmsSendOptions): Promise<void>;
  stopEmergencyService(options?: SosStopOptions): Promise<void>;
  checkPermissions(): Promise<Record<string, string>>;
  requestPermissions(): Promise<Record<string, string>>;
}

const SosSms = registerPlugin<SosSmsPlugin>('SosSms');

export default SosSms;
