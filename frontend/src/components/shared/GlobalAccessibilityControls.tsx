'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { HelpCircle, Volume2, VolumeX, X, ChevronLeft, ChevronRight, Globe } from 'lucide-react';
import { AppLanguage, useI18n } from '../../context/I18nContext';

const LANG_OPTIONS: Array<{ code: AppLanguage; short: string; label: string }> = [
  { code: 'en', short: 'EN', label: 'English' },
  { code: 'te', short: 'తె', label: 'తెలుగు (Telugu)' },
  { code: 'hi', short: 'हि', label: 'हिन्दी (Hindi)' }
];

export function GlobalAccessibilityControls() {
  const {
    language,
    setLanguage,
    t,
    isSpeaking,
    speak,
    stopSpeaking,
    isOnboardingOpen,
    openOnboarding,
    completeOnboarding
  } = useI18n();

  const [stepIdx, setStepIdx] = useState(0);
  const [mobileExpanded, setMobileExpanded] = useState(false);

  useEffect(() => {
    if (isOnboardingOpen) {
      setStepIdx(0);
    }
  }, [isOnboardingOpen]);

  useEffect(() => {
    if (!isOnboardingOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') completeOnboarding();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOnboardingOpen, completeOnboarding]);

  const pathname = usePathname();
  const hasBottomNav =
    pathname === '/officer' ||
    pathname?.startsWith('/officer/') ||
    pathname === '/receiver' ||
    pathname?.startsWith('/receiver/');
  const currentLangOpt = LANG_OPTIONS.find((opt) => opt.code === language) || LANG_OPTIONS[0];
  const currentStep = t.onboardingSteps[stepIdx] || t.onboardingSteps[0];
  const isLast = stepIdx >= t.onboardingSteps.length - 1;

  return (
    <>
      {/* 360px-safe global Language + TTS + Replay Onboarding bar:
          collapsed pill by default on mobile so it never covers bottom nav/SOS/cards; expanded toolbar on desktop */}
      <div
        role="region"
        aria-label="Language, voice assistance, and onboarding guide"
        className={`print:hidden fixed ${
          hasBottomNav ? 'bottom-[78px]' : 'bottom-2.5'
        } sm:bottom-3 right-2 sm:right-3 z-40 flex items-center justify-end max-w-[calc(100vw-16px)]`}
      >
        {/* Mobile collapsed trigger pill */}
        {!mobileExpanded && (
          <button
            type="button"
            onClick={() => setMobileExpanded(true)}
            aria-expanded={false}
            aria-label={`${currentLangOpt.short} — open language, voice, and guide controls`}
            className="sm:hidden inline-flex items-center gap-1 rounded-full bg-slate-900/95 text-white px-2.5 py-1.5 shadow-lg border border-slate-700/80 backdrop-blur text-[11px] font-bold cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>{currentLangOpt.short}</span>
          </button>
        )}

        {/* Full bar: always visible on sm+, toggleable on mobile */}
        <div
          className={`${
            mobileExpanded ? 'flex' : 'hidden sm:flex'
          } items-center justify-end gap-0.5 sm:gap-1 rounded-full bg-slate-900/95 text-white px-1.5 sm:px-2 py-0.5 sm:py-1 shadow-lg border border-slate-700/80 backdrop-blur max-w-[calc(100vw-16px)]`}
        >
          <Globe className="w-3.5 h-3.5 text-sky-400 hidden sm:inline ml-0.5" aria-hidden="true" />
          {LANG_OPTIONS.map((opt) => (
            <button
              key={opt.code}
              type="button"
              onClick={() => setLanguage(opt.code)}
              aria-pressed={language === opt.code}
              aria-label={`${opt.short} — ${opt.label}`}
              title={opt.label}
              className={`px-2 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                language === opt.code
                  ? 'bg-sky-500 text-white'
                  : 'text-slate-200 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {opt.short}
            </button>
          ))}

          <span className="h-4 w-px bg-slate-700 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => (isSpeaking ? stopSpeaking() : speak(t.alertSummaryDefault))}
            aria-label={isSpeaking ? t.stopLabel : t.speakLabel}
            title={isSpeaking ? t.stopLabel : t.speakLabel}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
              isSpeaking
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-emerald-700 hover:bg-emerald-600 text-white'
            }`}
          >
            {isSpeaking ? <VolumeX className="w-3.5 h-3.5" aria-hidden="true" /> : <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />}
            <span className="hidden sm:inline">{isSpeaking ? t.stopLabel : t.speakLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileExpanded(false);
              openOnboarding();
            }}
            aria-label={t.tourLabel}
            title={t.tourLabel}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-100 text-[11px] font-bold cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span className="hidden sm:inline">{t.tourLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileExpanded(false)}
            aria-label="Collapse language and voice controls"
            className="sm:hidden p-1 rounded-full text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* First-run / Replayable 5-step Onboarding Modal */}
      {isOnboardingOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="hero-onboarding-title"
          className="print:hidden fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden text-slate-900">
            <div className="bg-[#0B2A5B] text-white px-4 py-3 flex items-center justify-between gap-2">
              <div className="text-xs font-bold tracking-wide uppercase">
                HERO · {t.onboardingStepOf} {stepIdx + 1} / {t.onboardingSteps.length}
              </div>
              <div className="flex items-center gap-1">
                {LANG_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setLanguage(opt.code)}
                    aria-pressed={language === opt.code}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                      language === opt.code ? 'bg-sky-400 text-slate-950' : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    {opt.short}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={completeOnboarding}
                  aria-label="Close onboarding"
                  className="ml-1 p-1 rounded hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <h2 id="hero-onboarding-title" className="text-base font-black text-slate-900 leading-snug">
                {currentStep.title}
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">{currentStep.body}</p>

              <button
                type="button"
                onClick={() => speak(`${currentStep.title}. ${currentStep.body}`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-xs font-bold cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                {t.onboardingListen}
              </button>

              {/* Progress dots */}
              <div className="flex items-center justify-center gap-1.5 pt-1">
                {t.onboardingSteps.map((_, idx) => (
                  <span
                    key={idx}
                    className={`h-2 rounded-full transition-all ${
                      idx === stepIdx ? 'w-6 bg-[#1557A6]' : 'w-2 bg-slate-200'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={completeOnboarding}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                {t.onboardingSkip}
              </button>

              <div className="flex items-center gap-2">
                {stepIdx > 0 && (
                  <button
                    type="button"
                    onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    {t.onboardingBack}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => (isLast ? completeOnboarding() : setStepIdx((i) => i + 1))}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#0B2A5B] hover:bg-[#1557A6] text-xs font-bold text-white cursor-pointer"
                >
                  {isLast ? t.onboardingDone : t.onboardingNext}
                  {!isLast && <ChevronRight className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
