# SafeWalk — HERO Citizen SOS App (`safewalk-main/`)

**SafeWalk** is the citizen-facing emergency companion built with React 18, TypeScript, Vite, Tailwind CSS, and Capacitor 8. It dispatches structured distress signals (`HERO-SOS|` and `HERO-STOP|`) to the HERO command network over both HTTPS and cellular SMS.

## Capabilities

- **Multi-Trigger SOS Dispatch:** One-tap panic button with cancel countdown, accelerometer crash detection, and voice activation.
- **Dual-Path Delivery:** Sends direct `POST /api/incidents/sos-ping` requests when online and compact `<= 160`-character `HERO-SOS|` SMS frames bridged by **HERO Receiver** when mobile data is unavailable.
- **Multilingual Accessibility:** Full EN / TE (`తెలుగు`) / HI (`हिन्दी`) UI switching and localized voice feedback (`useVoiceFeedback.ts`).
- **Evidence & Offline Queue:** Captures GPS breadcrumbs and queues alerts locally (`useOfflineQueue.ts`) until transmission succeeds.

## Key Files

- `src/utils/heroProtocol.ts` — Canonical `HERO-SOS|` and `HERO-STOP|` payload encoder/parser
- `src/test/heroProtocol.test.ts` — Protocol serialization, clamping, and SMS filtering tests
- `src/pages/` — `Home.tsx`, `Contacts.tsx`, `History.tsx`, `Settings.tsx`, `Onboarding.tsx`
- `api/send-alert.ts` — Optional Vercel serverless Twilio/WhatsApp relay endpoint

## Commands

```bash
npm install
npm run dev       # Vite dev server
npm test          # Run Vitest unit suite (6/6)
npm run lint      # Run ESLint
npm run build     # Production build to dist/
```
