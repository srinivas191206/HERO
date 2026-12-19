'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type AppLanguage = 'en' | 'te' | 'hi';

export interface OnboardingStep {
  title: string;
  body: string;
}

export interface TranslationBundle {
  langLabel: string;
  ttsLocale: string;
  speakLabel: string;
  stopLabel: string;
  tourLabel: string;
  alertSummaryDefault: string;
  onboardingNext: string;
  onboardingBack: string;
  onboardingDone: string;
  onboardingSkip: string;
  onboardingStepOf: string;
  onboardingListen: string;
  onboardingSteps: OnboardingStep[];
  common: {
    broadcast: string;
    afterActionPdf: string;
    delivered: string;
    read: string;
    pending: string;
    offline: string;
    online: string;
  };
}

export const TRANSLATIONS: Record<AppLanguage, TranslationBundle> = {
  en: {
    langLabel: 'English',
    ttsLocale: 'en-IN',
    speakLabel: 'Speak',
    stopLabel: 'Stop',
    tourLabel: 'Guide',
    alertSummaryDefault:
      'HERO Command ready. Use the navigation menu to monitor live incidents, broadcast alerts, or log offline field reports.',
    onboardingNext: 'Next',
    onboardingBack: 'Back',
    onboardingDone: 'Start Using HERO',
    onboardingSkip: 'Skip',
    onboardingStepOf: 'Step',
    onboardingListen: 'Read Step Aloud',
    onboardingSteps: [
      {
        title: '1. Sign In & Role Access',
        body: 'Log in with your badge ID or official email. HERO restricts screens and APIs strictly to your role (State, District, City, Station, or Field Officer).'
      },
      {
        title: '2. Live Map & SOS Intake',
        body: 'Monitor citizen SOS alerts from SafeWalk (HTTPS or SMS Receiver) and field units updating live on the tactical map within 3 seconds.'
      },
      {
        title: '3. Offline Reports & Peer Relay',
        body: 'With zero internet, field officers can still log incidents with photos and relay alerts phone-to-phone using Nearby Connections (Wi-Fi Direct + Bluetooth).'
      },
      {
        title: '4. Broadcasts & After-Action PDF',
        body: 'Commanders can broadcast alerts to all field devices with per-device pending, delivered, and read status, and export After-Action PDF reports.'
      },
      {
        title: '5. Language & Voice Assistance',
        body: 'Switch between English, Telugu, and Hindi at any time using the bottom-right accessibility bar. Tap Speak to hear alerts read aloud.'
      }
    ],
    common: {
      broadcast: 'Broadcast Alert',
      afterActionPdf: 'After-Action PDF',
      delivered: 'Delivered',
      read: 'Read',
      pending: 'Pending',
      offline: 'Offline',
      online: 'Online'
    }
  },
  te: {
    langLabel: 'తెలుగు',
    ttsLocale: 'te-IN',
    speakLabel: 'వినండి',
    stopLabel: 'ఆపండి',
    tourLabel: 'గైడ్',
    alertSummaryDefault:
      'హీరో కమాండ్ సిద్ధంగా ఉంది. లైవ్ సంఘటనలను చూడటానికి, హెచ్చరికలను పంపడానికి లేదా ఆఫ్‌లైన్ నివేదికలు నమోదు చేయడానికి మెనూ ఉపయోగించండి.',
    onboardingNext: 'తరువాత',
    onboardingBack: 'వెనుకకు',
    onboardingDone: 'హీరో ప్రారంభించండి',
    onboardingSkip: 'దాటవేయి',
    onboardingStepOf: 'దశ',
    onboardingListen: 'ఈ దశను వినండి',
    onboardingSteps: [
      {
        title: '1. లాగిన్ & పాత్ర ఆధారిత ప్రవేశం',
        body: 'మీ బ్యాడ్జ్ ID లేదా అధికారిక ఇమెయిల్‌తో లాగిన్ అవ్వండి. మీ పాత్రకు (రాష్ట్ర, జిల్లా, నగర, స్టేషన్, లేదా ఫీల్డ్ అధికారి) తగిన స్క్రీన్‌లు మాత్రమే అందుబాటులో ఉంటాయి.'
      },
      {
        title: '2. లైవ్ మ్యాప్ & SOS స్వీకరణ',
        body: 'సేఫ్‌వాక్ (HTTPS లేదా SMS రిసీవర్) నుండి వచ్చే పౌర SOS హెచ్చరికలు మరియు యూనిట్ల స్థితి 3 సెకన్లలో మ్యాప్‌పై లైవ్‌గా కనిపిస్తాయి.'
      },
      {
        title: '3. ఆఫ్‌లైన్ నివేదికలు & పీర్ రిలే',
        body: 'ఇంటర్నెట్ లేకపోయినా ఫీల్డ్ అధికారులు ఫోటోలతో సంఘటనలను నమోదు చేసి, వై-ఫై డైరెక్ట్ / బ్లూటూత్ ద్వారా ఫోన్-టు-ఫోన్ పంపగలరు.'
      },
      {
        title: '4. బ్రాడ్‌కాస్ట్ & ఆఫ్టర్-యాక్షన్ PDF',
        body: 'కమాండర్లు అన్ని ఫీల్డ్ పరికరాలకు హెచ్చరికలను పంపి, ప్రతి పరికరం డెలివరీ/చదివిన స్థితిని చూడవచ్చు మరియు PDF నివేదికను డౌన్‌లోడ్ చేయవచ్చు.'
      },
      {
        title: '5. భాష & వాయిస్ సహాయం',
        body: 'దిగువ కుడి వైపు బటన్‌లతో ఇంగ్లీష్, తెలుగు, హిందీ మధ్య మారండి. హెచ్చరికలను బిగ్గరగా వినడానికి వినండి నొక్కండి.'
      }
    ],
    common: {
      broadcast: 'హెచ్చరిక ప్రసారం',
      afterActionPdf: 'PDF నివేదిక',
      delivered: 'చేరింది',
      read: 'చదివారు',
      pending: 'పెండింగ్',
      offline: 'ఆఫ్‌లైన్',
      online: 'ఆన్‌లైన్'
    }
  },
  hi: {
    langLabel: 'हिन्दी',
    ttsLocale: 'hi-IN',
    speakLabel: 'सुनें',
    stopLabel: 'रोकें',
    tourLabel: 'गाइड',
    alertSummaryDefault:
      'हीरो कमांड तैयार है। लाइव घटनाएं देखने, अलर्ट प्रसारित करने या ऑफ़लाइन रिपोर्ट दर्ज करने के लिए मेनू का उपयोग करें।',
    onboardingNext: 'आगे',
    onboardingBack: 'पीछे',
    onboardingDone: 'हीरो शुरू करें',
    onboardingSkip: 'छोड़ें',
    onboardingStepOf: 'चरण',
    onboardingListen: 'इस चरण को सुनें',
    onboardingSteps: [
      {
        title: '1. लॉगिन और भूमिका-आधारित पहुँच',
        body: 'अपनी बैज आईडी या आधिकारिक ईमेल से लॉगिन करें। केवल आपकी भूमिका (राज्य, जिला, शहर, थाना, या फ़ील्ड अधिकारी) के अनुसार स्क्रीन और डेटा दिखेंगे।'
      },
      {
        title: '2. लाइव मैप और SOS अलर्ट',
        body: 'सेफवॉक (HTTPS या SMS रिसीवर) से आने वाले SOS अलर्ट और फ़ील्ड यूनिट की स्थिति 3 सेकंड के भीतर लाइव मैप पर अपडेट होती है।'
      },
      {
        title: '3. ऑफ़लाइन रिपोर्ट और पीयर रिले',
        body: 'बिना इंटरनेट के भी अधिकारी फोटो सहित घटना दर्ज कर सकते हैं और Nearby Connections (वाई-फाई डायरेक्ट + ब्लूटूथ) से फ़ोन-टू-फ़ोन भेज सकते हैं।'
      },
      {
        title: '4. ब्रॉडकास्ट और आफ्टर-एक्शन PDF',
        body: 'कमांडर सभी फ़ील्ड डिवाइस पर अलर्ट भेज सकते हैं, प्रति डिवाइस डिलीवरी/रीड स्थिति देख सकते हैं और PDF रिपोर्ट डाउनलोड कर सकते हैं।'
      },
      {
        title: '5. भाषा और वॉइस सहायता',
        body: 'नीचे दाईं ओर दिए गए बार से अंग्रेज़ी, तेलुगु और हिन्दी में बदलें। अलर्ट सुनने के लिए सुनें बटन दबाएं।'
      }
    ],
    common: {
      broadcast: 'अलर्ट प्रसारित करें',
      afterActionPdf: 'PDF रिपोर्ट',
      delivered: 'पहुँचा',
      read: 'पढ़ा गया',
      pending: 'लंबित',
      offline: 'ऑफ़लाइन',
      online: 'ऑनलाइन'
    }
  }
};

const LANG_STORAGE_KEY = 'hero_language';
const ONBOARDING_STORAGE_KEY = 'hero_onboarding_done_v1';

interface I18nContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: TranslationBundle;
  isSpeaking: boolean;
  speak: (text: string, overrideLang?: AppLanguage) => void;
  stopSpeaking: () => void;
  isOnboardingOpen: boolean;
  openOnboarding: () => void;
  closeOnboarding: () => void;
  completeOnboarding: () => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>('en');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'en' || saved === 'te' || saved === 'hi') {
        setLanguageState(saved);
        document.documentElement.lang = saved;
      }
      const done = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
      if (!done) {
        setIsOnboardingOpen(true);
      }
    } catch {
      // Ignore storage access errors in restricted WebViews
    }
  }, []);

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
      document.documentElement.lang = lang;
    } catch {
      // Ignore storage errors
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  const speak = useCallback(
    (text: string, overrideLang?: AppLanguage) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const targetLang = overrideLang || language;
        const locale = TRANSLATIONS[targetLang].ttsLocale;
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = locale;
        utterance.rate = 0.95;

        const voices = window.speechSynthesis.getVoices?.() || [];
        const matched =
          voices.find((v) => v.lang.toLowerCase() === locale.toLowerCase()) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(targetLang));
        if (matched) {
          utterance.voice = matched;
        }

        utterance.onstart = () => setIsSpeaking(true);
        utterance.onend = () => setIsSpeaking(false);
        utterance.onerror = () => setIsSpeaking(false);
        window.speechSynthesis.speak(utterance);
      } catch {
        setIsSpeaking(false);
      }
    },
    [language]
  );

  const openOnboarding = useCallback(() => setIsOnboardingOpen(true), []);
  const closeOnboarding = useCallback(() => setIsOnboardingOpen(false), []);
  const completeOnboarding = useCallback(() => {
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch {
      // Ignore storage errors
    }
    setIsOnboardingOpen(false);
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      setLanguage,
      t: TRANSLATIONS[language],
      isSpeaking,
      speak,
      stopSpeaking,
      isOnboardingOpen,
      openOnboarding,
      closeOnboarding,
      completeOnboarding
    }),
    [language, setLanguage, isSpeaking, speak, stopSpeaking, isOnboardingOpen, openOnboarding, closeOnboarding, completeOnboarding]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider.');
  }
  return ctx;
}
