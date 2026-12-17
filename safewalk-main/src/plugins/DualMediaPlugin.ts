import { registerPlugin } from '@capacitor/core';

export interface DualMediaCaptureResult {
  backPath?: string;
  frontPath?: string;
  mode: 'concurrent' | 'sequential';
  durationSec: number;
}

export interface DualMediaPluginInterface {
  captureDualEvidence(options: { alertId: string; durationMs?: number }): Promise<DualMediaCaptureResult>;
}

const DualMedia = registerPlugin<DualMediaPluginInterface>('DualMedia');

export default DualMedia;
