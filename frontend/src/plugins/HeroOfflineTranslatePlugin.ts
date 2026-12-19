import { registerPlugin } from '@capacitor/core';

export interface HeroOfflineTranslateResult {
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  engine: 'mlkit_on_device' | 'passthrough';
}

export interface HeroOfflineTranslatePluginInterface {
  isModelDownloaded(options: { lang: string }): Promise<{ lang: string; downloaded: boolean }>;
  downloadModel(options: { lang: string }): Promise<{ lang: string; downloaded: boolean }>;
  translate(options: {
    text: string;
    sourceLang: string;
    targetLang: string;
  }): Promise<HeroOfflineTranslateResult>;
}

const HeroOfflineTranslate = registerPlugin<HeroOfflineTranslatePluginInterface>('HeroOfflineTranslate');

export default HeroOfflineTranslate;
