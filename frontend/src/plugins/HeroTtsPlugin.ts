import { registerPlugin } from '@capacitor/core';

export interface HeroTtsSpeakResult {
  ok: boolean;
  utteranceId: string;
  locale: string;
  offlinePackReady: boolean;
}

export interface HeroTtsLanguagesResult {
  initialized: boolean;
  supported: string[];
  details: Record<string, boolean>;
}

export interface HeroTtsPluginInterface {
  speak(options: { text: string; lang: string; rate?: number }): Promise<HeroTtsSpeakResult>;
  stop(): Promise<{ ok: boolean }>;
  getAvailableLanguages(): Promise<HeroTtsLanguagesResult>;
}

const HeroTts = registerPlugin<HeroTtsPluginInterface>('HeroTts');

export default HeroTts;
