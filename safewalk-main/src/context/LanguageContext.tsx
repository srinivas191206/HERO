import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type SafeWalkLang = 'en' | 'te' | 'hi';

export interface SafeWalkTranslations {
  ttsLocale: string;
  speakLabel: string;
  appSubtitle: string;
  tapForSos: string;
  testMode: string;
  guardianActive: string;
  guardianOff: string;
  sosLive: string;
  stopSos: string;
  nav: {
    home: string;
    history: string;
    contacts: string;
    settings: string;
    about: string;
  };
  sosSpeechAnnouncement: string;
}

const DICT: Record<SafeWalkLang, SafeWalkTranslations> = {
  en: {
    ttsLocale: 'en-IN',
    speakLabel: 'Speak',
    appSubtitle: 'Secure Protocol',
    tapForSos: 'Tap to trigger SOS',
    testMode: 'TEST MODE',
    guardianActive: 'Guardian Active',
    guardianOff: 'Guardian Off',
    sosLive: 'SOS LIVE TRACKING',
    stopSos: 'I Am Safe — Stop SOS',
    nav: { home: 'Home', history: 'History', contacts: 'Contacts', settings: 'Settings', about: 'About' },
    sosSpeechAnnouncement: 'SafeWalk SOS ready. Tap the red SOS button in an emergency to alert police and your contacts.'
  },
  te: {
    ttsLocale: 'te-IN',
    speakLabel: 'వినండి',
    appSubtitle: 'భద్రతా ప్రోటోకాల్',
    tapForSos: 'SOS పంపడానికి నొక్కండి',
    testMode: 'పరీక్ష మోడ్',
    guardianActive: 'గార్డియన్ సక్రియం',
    guardianOff: 'గార్డియన్ ఆఫ్',
    sosLive: 'SOS లైవ్ ట్రాకింగ్',
    stopSos: 'నేను సురక్షితం — SOS ఆపు',
    nav: { home: 'హోమ్', history: 'చరిత్ర', contacts: 'కాంటాక్ట్స్', settings: 'సెట్టింగ్స్', about: 'గురించి' },
    sosSpeechAnnouncement: 'సేఫ్‌వాక్ సిద్ధంగా ఉంది. అత్యవసర సమయంలో ఎరుపు SOS బటన్‌ను నొక్కండి.'
  },
  hi: {
    ttsLocale: 'hi-IN',
    speakLabel: 'सुनें',
    appSubtitle: 'सुरक्षा प्रोटोकॉल',
    tapForSos: 'SOS भेजने के लिए दबाएं',
    testMode: 'टेस्ट मोड',
    guardianActive: 'गार्डियन सक्रिय',
    guardianOff: 'गार्डियन बंद',
    sosLive: 'SOS लाइव ट्रैकिंग',
    stopSos: 'मैं सुरक्षित हूँ — SOS रोकें',
    nav: { home: 'होम', history: 'इतिहास', contacts: 'संपर्क', settings: 'सेटिंग्स', about: 'जानकारी' },
    sosSpeechAnnouncement: 'सेफवॉक तैयार है। आपातकाल में पुलिस व संपर्कों को सूचित करने के लिए लाल SOS बटन दबाएं।'
  }
};

interface LanguageContextValue {
  lang: SafeWalkLang;
  setLang: (l: SafeWalkLang) => void;
  t: SafeWalkTranslations;
  speak: (text: string) => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<SafeWalkLang>(() => {
    try {
      const saved = localStorage.getItem('safewalk_language');
      if (saved === 'en' || saved === 'te' || saved === 'hi') return saved;
    } catch {
      // ignore storage errors
    }
    return 'en';
  });

  useEffect(() => {
    try {
      document.documentElement.lang = lang;
    } catch {
      // ignore DOM errors
    }
  }, [lang]);

  const setLang = useCallback((next: SafeWalkLang) => {
    setLangState(next);
    try {
      localStorage.setItem('safewalk_language', next);
      document.documentElement.lang = next;
    } catch {
      // ignore storage errors
    }
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (!text.trim() || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = DICT[lang].ttsLocale;
        u.rate = 0.95;
        window.speechSynthesis.speak(u);
      } catch {
        // ignore speech synthesis errors
      }
    },
    [lang]
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, t: DICT[lang], speak }}>
      {children}
    </LanguageContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export function useSafeWalkLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: 'en',
      setLang: () => {},
      t: DICT.en,
      speak: () => {}
    };
  }
  return ctx;
}
