# R5 Validation — EN/TE/HI Localization, TTS, 360 px Mobile & Onboarding

**Requirement:** R5 (5 pts)  
**Team Code:** `HWA26-F5C9` · **Release Tag:** `phase2-final`  
**Status:** **PASS**

---

## 1. Acceptance Criteria & Evidence Matrix

| Check | Implementation | Verification Evidence |
| :--- | :--- | :--- |
| **1. EN / TE / HI language switch** | [`I18nContext.tsx`](../../frontend/src/context/I18nContext.tsx), [`OfflineIncidentReportPanel.tsx`](../../frontend/src/components/officer/OfflineIncidentReportPanel.tsx), [`LanguageContext.tsx`](../../safewalk-main/src/context/LanguageContext.tsx) | Full switch across `/login`, `/officer`, `/command`, `/station`, `/admin`, `/receiver`, `CityPortalShell`, `BroadcastPanel`, `R2PriorityAllocationPanel`, and SafeWalk; localized `t.common.afterActionPdf` buttons and offline report form errors/GPS labels. |
| **2. Text-to-speech (`te-IN` / `hi-IN` / `en-IN`)** | [`I18nContext.tsx`](../../frontend/src/context/I18nContext.tsx), [`HeroTtsPlugin.java`](../../frontend/android/app/src/main/java/com/ap/police/mesh/HeroTtsPlugin.java), [`useVoiceFeedback.ts`](../../safewalk-main/src/hooks/useVoiceFeedback.ts) | Native Android `TextToSpeech` + Web Speech API fallback on web/Electron. SafeWalk uses the selected `te-IN`/`hi-IN`/`en-IN` locale. |
| **3. 360 px mobile layout & Lighthouse ≥ 90** | [`GlobalAccessibilityControls.tsx`](../../frontend/src/components/shared/GlobalAccessibilityControls.tsx), [`officer/page.tsx`](../../frontend/src/app/officer/page.tsx), [`receiver/page.tsx`](../../frontend/src/app/receiver/page.tsx), [`login/page.tsx`](../../frontend/src/app/login/page.tsx) | **Lighthouse Accessibility:** `/login` = **100 / 100** (`FAILED: []`), `/receiver` = **100 / 100** (`FAILED: []`). **360 × 800 px viewport check:** **5 / 5 PASS** (`/login`, `/officer`, `/station`, `/command`, `/receiver`), mobile collapsed `EN` pill expands/collapses cleanly without covering bottom nav or SOS. |
| **4. ≤ 5-step replayable onboarding** | [`I18nContext.tsx`](../../frontend/src/context/I18nContext.tsx), [`GlobalAccessibilityControls.tsx`](../../frontend/src/components/shared/GlobalAccessibilityControls.tsx) | 5 localized EN/TE/HI steps with `Read Step Aloud`, progress dots, skip/back/next, `localStorage` persistence, and replay via the `Guide` button. |

---

## 2. Known Limitations

- Deep secondary analytics table cells retain some English operational terminology.
