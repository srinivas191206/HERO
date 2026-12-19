# Setup and Execution

Verified prerequisites, environment variable names, and commands for running, building, testing, and deploying the HERO monorepo.

---

## 1. Prerequisites

- **Node.js** (v20+ recommended; `@types/node` `^20` across backend and frontend)
- **npm** (bundled with Node.js)
- **Optional (Android APK builds):** Android Studio / JDK + Gradle (`frontend/android/gradlew`, `safewalk-main/android/gradlew`)
- **Optional (iOS SafeWalk builds):** macOS + Xcode (`safewalk-main/ios/`)
- **Optional (Cloud sync):** Supabase project + Supabase CLI

---

## 2. Environment Variables (Names Only — Never Commit Values)

### Backend (`backend/.env`, gitignored)
Referenced in `backend/src/`:
- `PORT` — HTTP/Socket.IO port (default: `5001`)
- `NODE_ENV` — `development` or `production` (strict secret checks and `1000/15m` rate limit activate in `production`)
- `JWT_SECRET` — HS256 signing secret (**required in production**; dev fallback warns on boot)
- `HERO_GATEWAY_KEY` — Shared key for `x-hero-gateway-key` SMS receiver auth (**required in production**)
- `HERO_ALLOWED_ORIGINS` — Optional comma-separated CORS allowlist override
- `HERO_DB_PATH` — Optional SQLite database file path override (defaults to `backend/eluru.db`)
- `HERO_GIS_DATA_DIR` — Optional override for static GeoJSON directory
- `HERO_DEFAULT_PIN` — Optional default PIN reference used by `/api/credentials/directory`
- `HERO_PILOT_STATION_ID` / `HERO_KAKINADA_PILOT_STATION_ID` — Optional pilot station overrides
- `DISTRICT_ID` — Active district hub ID (e.g. `d_eluru`, `d_vzg`)
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DISTRICT_NODE_KEY` — Required only for Supabase State Cloud sync

### Frontend (`frontend/.env.local`, gitignored)
- `NEXT_PUBLIC_SUPABASE_URL` — Optional Supabase URL for State Portal cloud mode
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Optional Supabase anon key
- `NEXT_PUBLIC_DEV_LAN_IP` — Optional LAN IP override for local dev
- `HERO_ELECTRON_DEV` — Set to `1` to point Electron at the live Next.js dev server (`http://localhost:3005/login`)

### SafeWalk (`safewalk-main/.env`, see `safewalk-main/.env.example`)
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- `VITE_HERO_GATEWAY_NUMBER` — SMS gateway target number
- `VITE_HERO_BACKEND_URL` — Direct HTTPS backend base URL (default: `http://localhost:5001`)
- `VITE_HERO_GATEWAY_KEY` — Must match backend `HERO_GATEWAY_KEY`
- Optional Vercel serverless (`safewalk-main/api/send-alert.ts`): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `WHATSAPP_API_URL`, `WHATSAPP_API_KEY`, `WHATSAPP_GATEWAY_TOKEN`, `WHATSAPP_GATEWAY_INSTANCE`

---

## 3. Installation

```bash
# Root + backend + frontend
npm run install:all

# Standalone 3D GIS Explorer (needed only when editing/rebuilding gis-3d-explorer)
npm install --prefix gis-3d-explorer

# Standalone SafeWalk Citizen App
npm install --prefix safewalk-main
```

---

## 4. Development Commands

```bash
# Start backend (:5001) + frontend (:3005) concurrently
npm run dev

# Or run individually:
npm run dev --prefix backend          # nodemon src/index.ts on :5001
npm run dev --prefix frontend         # next dev -p 3005 -H 0.0.0.0
npm run dev --prefix gis-3d-explorer  # Vite dev server
npm run dev --prefix safewalk-main    # Vite dev server
```

---

## 5. Production Build Commands

```bash
# Build 3D GIS -> publish to frontend/public/gis-3d/ -> build backend -> export frontend
npm run build:all

# Individual builds:
npm run build:gis3d                   # node scripts/build-gis3d.mjs
npm run build --prefix backend        # tsc + copies ap_police_stations.json to dist/data/
npm run build --prefix frontend       # next build (static export to frontend/out/)
npm run build --prefix safewalk-main  # vite build (to safewalk-main/dist/)
```

---

## 6. Offline Command Node & Desktop Execution

After running `npm run build --prefix backend` and `npm run build --prefix frontend`:

- **macOS Offline Launcher:** `./start_hero_offline.command`
- **Windows Offline Launcher:** `start_hero_offline.bat`
- **Static Web Server Only:** `node scripts/serve-offline.js` (serves `frontend/out/` on `:3005`)
- **Backend Server Only:** `npm start --prefix backend` (runs `node dist/index.js` on `:5001`)
- **Electron Desktop App:** `npm run electron:start --prefix frontend` (auto-spawns `backend/dist/index.js` if `:5001` is free)
- **Package macOS Desktop Bundle:** `npm run electron:package --prefix frontend`

---

## 7. Automated Testing & Linting Commands

```bash
npm test --prefix backend         # Builds backend, then runs node --test dist/tests/*.test.js
npm test --prefix frontend        # Compiles selected TS modules to /tmp/hero-fe-test + node --test tests/*.test.mjs
npm test --prefix safewalk-main   # Runs vitest run
npm run lint --prefix frontend    # ESLint
npm run lint --prefix safewalk-main
```

---

## 8. Deployment Overview

- **Supabase State Cloud:** Follow [`supabase/README.md`](../supabase/README.md) — execute `supabase/schema.sql`, apply migrations in `supabase/migrations/`, and deploy `supabase functions deploy district-sync`.
- **Vercel Web Hosting:**
  - `frontend/` deploys as a static export (`npm run build`, output directory `out`).
  - `safewalk-main/` deploys as a Vite app with optional serverless function `api/send-alert.ts`.
- **Android APKs:** Prebuilt APKs are stored in `apks/`:
  - `apks/HERO_Police_v1.6.apk` (`police` flavor)
  - `apks/HERO_Receiver_v1.0.apk` (`receiver` flavor)
  - `apks/SafeWalk_HERO.apk` (`safewalk-main` app)
