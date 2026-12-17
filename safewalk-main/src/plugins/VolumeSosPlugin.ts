import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface VolumeSosStatus {
  enabled: boolean;
  model: string;
}

export interface VolumeSosPluginInterface {
  isAccessibilityEnabled(): Promise<VolumeSosStatus>;
  openAccessibilitySettings(): Promise<void>;
  consumePendingSosTrigger(): Promise<{ triggered: boolean }>;
  addListener(
    eventName: 'volumeSosTriggered',
    listenerFunc: (data: { triggered: boolean; timestamp: number }) => void
  ): Promise<PluginListenerHandle>;
}

const VolumeSos = registerPlugin<VolumeSosPluginInterface>('VolumeSos');

export default VolumeSos;
