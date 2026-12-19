
import { TextToSpeech } from '@capacitor-community/text-to-speech';

function resolveTtsLocale(): string {
    try {
        const lang = typeof window !== 'undefined' ? window.localStorage.getItem('safewalk_lang') || window.localStorage.getItem('hero_language') : null;
        if (lang === 'te') return 'te-IN';
        if (lang === 'hi') return 'hi-IN';
    } catch {
        // Ignore storage errors
    }
    return 'en-IN';
}

export const useVoiceFeedback = () => {
    const speak = async (text: string, langOverride?: string) => {
        try {
            console.log('AI Voice triggered:', text);
            await TextToSpeech.speak({
                text,
                lang: langOverride || resolveTtsLocale(),
                rate: 1.0,
                pitch: 1.0,
                volume: 1.0,
                category: 'ambient',
            });
        } catch (error) {
            console.error('TTS Error:', error);
        }
    };

    const stopSpeaking = async () => {
        try {
            await TextToSpeech.stop();
        } catch (error) {
            console.error('TTS Stop Error:', error);
        }
    };

    return { speak, stopSpeaking };
};
