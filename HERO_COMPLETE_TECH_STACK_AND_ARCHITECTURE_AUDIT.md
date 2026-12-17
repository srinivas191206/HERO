# HERO — COMPLETE TECHNOLOGY STACK DISCOVERY & REPOSITORY AUDIT

**Project:** HERO — Hybrid Emergency Response & Operations  
**Repository Root:** `/Users/thaladasrinivas/Downloads/Eluru-police-main`  
**Audit Date:** 2026-12-17  
**Audit Scope:** Read-only verification of source code, dependency manifests, lockfiles, build configurations, native Android projects, Electron desktop packaging, SQLite & Supabase schemas, GIS/3D assets, and automated test suites.  
**Verification Policy:** Only technologies, versions, files, symbols, and behaviors directly observed in the repository are reported. Unverified items are explicitly marked **Not Verified**. No source code, dependencies, or databases were modified, and no secrets or credentials are included.

---

## 1. Executive Summary

HERO (Hybrid Emergency Response & Operations) is a multi-tier emergency response, SOS intake, dispatch, and field-operations ecosystem built around a **single-repo monorepo** containing five deployable/buildable units:

1. **Unified Web & Desktop Command/Field Portal (`frontend/`)** — A single **Next.js 16.2.7** (App Router, static export `output: 'export'`) + **React 19.2.4** + **TypeScript 5.9.3** + **Tailwind CSS v4** application that serves **five** distinct operational interfaces via role-gated routes:
   - **State Portal** (`/admin`)
   - **District Portal** (`/command`)
   - **City Portal** (`/city`, `/city/*`)
   - **Police Station Workspace** (`/station`)
   - **HERO Police Field UI** (`/officer`) and **HERO Receiver UI** (`/receiver`)
   - Also packaged as an **Electron 42.4.1** desktop application (`frontend/electron.js`) and as two **Capacitor 8.4.0** Android APK flavors (`police` and `receiver`) from `frontend/android/`.
2. **Shared Backend & Real-Time Server (`backend/`)** — A **Node.js v22.19.0** + **Express 4.22.3** + **TypeScript 5.9.3** + **Socket.IO 4.8.3** + **better-sqlite3 11.10.0** (SQLite WAL) server (`port 5001`) implementing RBAC, jurisdictional scoping, unified Event/Incident/Dispatch/Escalation/Analytics/GIS/Sync services, and bidirectional cloud synchronization.
3. **SafeWalk Citizen Application (`safewalk-main/`)** — A separate **React 18.3.1** + **Vite 5.4.19** + **TypeScript 5.8.3** + **Tailwind CSS 3.4.17** + **Capacitor 8.0.2** mobile/web application (`com.safewalk.hero`) with a custom native Android `SosSms` plugin and foreground `SosService` for dual-path SOS delivery (Direct HTTPS + Native SMS).
4. **3D GIS Explorer (`gis-3d-explorer/`)** — A standalone **Vite 6.4.6** + **CesiumJS 1.147.0** (`^1.124.0` declared) static bundle built into `frontend/public/gis-3d/` via `scripts/build-gis3d.mjs` and embedded inside `/explorer-3d` and portal views via an `<iframe>` `postMessage` bridge.
5. **State Cloud Infrastructure (`supabase/`)** — **Supabase** (PostgreSQL + PostgREST + GoTrue Auth + Realtime Phoenix WebSockets + Storage + Edge Functions) defined via `supabase/schema.sql`, `supabase/seed.sql`, and `supabase/migrations/20261130_prompt15_offline_sync.sql`.

---

## 2. Complete Repository Structure

```text
/Users/thaladasrinivas/Downloads/Eluru-police-main/
├── package.json                          # Monorepo root scripts (concurrently dev, build:all, build:gis3d)
├── package-lock.json
├── scripts/
│   ├── build-gis3d.mjs                   # Builds gis-3d-explorer/ and copies dist/ to frontend/public/gis-3d/
│   └── clean-geojson.mjs                 # GeoJSON preprocessing utility
├── frontend/                             # Unified Next.js 16 web app + Electron + Capacitor Android (Police & Receiver)
│   ├── package.json                      # Next 16.2.7, React 19.2.4, Capacitor 8.4.0, Electron 42.4.1, Dexie 4.4.3, Leaflet 1.9.4
│   ├── next.config.ts                    # output: 'export', images.unoptimized: true
│   ├── tsconfig.json                     # strict: true
│   ├── capacitor.config.ts               # appId: com.ap.police.mesh, webDir: out, androidScheme: http
│   ├── electron.js                       # Desktop Electron shell + static out/ server (:3005) + embedded backend (:5001)
│   ├── src/
│   │   ├── app/                          # App Router pages: /, /login, /admin, /command, /city/*, /station, /officer, /receiver, /explorer-3d
│   │   ├── components/                   # Portal sections (admin, district, city, station, receiver, intelligence, shared)
│   │   ├── context/                      # AuthContext.tsx, AppContext.tsx
│   │   ├── plugins/                      # HeroSmsGatewayPlugin.ts
│   │   ├── services/                     # StatePortalService, StateCloudService, DistrictPortalService, CityPortalService,
│   │   │                                 # SupabaseStateClient, SocketTransportProvider, OfflineDatabase (Dexie), SyncClient, etc.
│   │   └── utils/                        # offlineMapUtils.ts, apDistricts.ts, sosTrailUtils.ts, dispatchNavigation.ts
│   ├── public/gis-3d/                    # Compiled Cesium 3D GIS bundle + AP GeoJSON datasets
│   └── android/                          # Gradle 8.14.3 / AGP 8.13.0 Android wrapper with `police` & `receiver` flavors
│       └── app/src/
│           ├── main/java/com/ap/police/mesh/      # MainActivity, HeroSmsPayload, HeroSosQueueDb, HeroSmsBroadcastReceiver,
│           │                                      # HeroRelayWorker, HeroSmsRelayService, HeroSmsGatewayPlugin
│           ├── police/res/                        # Police flavor strings (HERO Police, com.ap.police.mesh)
│           └── receiver/                          # Receiver manifest, strings (com.ap.police.receiver), HeroNotificationScraperService
├── backend/                              # Express + Socket.IO + SQLite shared backend (:5001)
│   ├── package.json                      # Express 4.22.3, Socket.IO 4.8.3, better-sqlite3 11.10.0, TS 5.9.3
│   ├── tsconfig.json                     # ES2022, CommonJS, strict: true
│   └── src/
│       ├── index.ts                      # Express + Helmet + CORS + RateLimit + SocketManager + CloudSync startup
│       ├── auth/permissions.ts           # 6 roles, 17 permissions, scope resolution
│       ├── config/db.ts                  # SQLite WAL schema (26 tables), backups, migrations, APSAC & pilot seeding
│       ├── data/ap_police_stations.json  # 1,088 APSAC police station boundaries & coordinates
│       ├── middleware/authMiddleware.ts  # HS256 JWT, Supabase token fallback, gateway key auth, authoritative DB hydration
│       ├── routes/                       # auth.ts, api.ts
│       ├── services/                     # 19 domain services (Incident, Event, Dispatch, Escalation, Analytics, CityMap, etc.)
│       ├── sockets/socketManager.ts      # Socket.IO auth, room isolation, real-time events, heartbeat timeout sweep
│       └── tests/                        # 19 node:test suites (*.test.ts) + legacy tests/verify-all.ts
├── safewalk-main/                        # SafeWalk Citizen App (React 18 + Vite 5 + Capacitor 8)
│   ├── package.json                      # React 18.3.1, Vite 5.4.19, Capacitor 8.0.2, Supabase JS 2.93.3, Vitest 3.2.4
│   ├── vite.config.ts                    # Dev server ::8080
│   ├── capacitor.config.ts               # appId: com.safewalk.hero, webDir: dist
│   ├── api/send-alert.ts                 # Vercel serverless Twilio handler (declared/present, unused by Home.tsx)
│   ├── src/                              # Home.tsx, Onboarding.tsx, heroProtocol.ts, heroSosRelay.ts, useLocation.ts, useOfflineQueue.ts
│   ├── android/                          # Gradle 8.13 / AGP 8.13.0, SosSmsPlugin.java, SosService.java
│   └── ios/                              # Stock Capacitor iOS Xcode project (incomplete Info.plist & no SosSms plugin)
├── gis-3d-explorer/                      # Standalone Vite 6 + Cesium 3D viewer project
│   ├── package.json                      # cesium ^1.124.0, vite ^6.0.0, vite-plugin-cesium ^1.2.23
│   └── src/                              # main.js, cesium.js, etc.
└── supabase/                             # Cloud PostgreSQL schema, RLS, RPCs, seed, and sync migration
    ├── schema.sql
    ├── seed.sql
    └── migrations/20261130_prompt15_offline_sync.sql
```

### Deployable Applications vs. Shared Modules

| Project / Component | Type | Location | Entry Point | Language | Framework | Build / Package Tool |
|---|---|---|---|---|---|---|
| **HERO Unified Web App** | Static Web App | `frontend/` | `src/app/page.tsx` | TypeScript | Next.js 16.2.7 + React 19.2.4 | `next build` (`npm`) |
| **HERO Desktop App** | Desktop Shell | `frontend/electron.js` | `frontend/electron.js` | JavaScript | Electron 42.4.1 | `electron-packager` 17.1.2 |
| **HERO Police Android** | Hybrid Android APK | `frontend/android/` (`police` flavor) | `MainActivity.java` → `/` → `/officer` | Java 17 + TS | Capacitor 8.4.0 + Next.js | Gradle 8.14.3 / AGP 8.13.0 |
| **HERO Receiver Android** | Hybrid Android APK | `frontend/android/` (`receiver` flavor) | `MainActivity.java` → `/` → `/receiver` | Java 17 + TS | Capacitor 8.4.0 + Next.js | Gradle 8.14.3 / AGP 8.13.0 |
| **HERO Shared Backend** | REST + WebSocket API | `backend/` | `backend/src/index.ts` | TypeScript | Express 4.22.3 + Socket.IO 4.8.3 | `tsc` (`npm`) |
| **SafeWalk Citizen App** | Web + Hybrid Android | `safewalk-main/` | `src/main.tsx` / `MainActivity.java` | TS + Java 17 | React 18.3.1 + Vite 5.4.19 + Capacitor 8.0.2 | Vite + Gradle 8.13 |
| **3D GIS Explorer** | Embedded Web Bundle | `gis-3d-explorer/` | `src/main.js` → `public/gis-3d/viewer.html` | JavaScript | CesiumJS 1.147.0 + Vite 6.4.6 | `vite build` + `scripts/build-gis3d.mjs` |
| **State Cloud Database** | Managed Cloud BaaS | `supabase/` | `schema.sql` / `seed.sql` | PostgreSQL / PL/pgSQL | Supabase | Supabase SQL / CLI |

---

## 3. All Applications & Their Technology Stacks

### A. State Portal (`/admin`)
- **Implementation:** Route module inside `frontend/src/app/admin/page.tsx` + `frontend/src/components/admin/*`.
- **Frontend Stack:** Next.js 16.2.7 (App Router, `'use client'`), React 19.2.4, TypeScript 5.9.3, Tailwind CSS 4.3.0, `lucide-react` 1.17.0.
- **Data & APIs:** Dual-mode transport:
  - **Cloud mode / Vercel (`shouldUseStateCloud()`):** `SupabaseStateClient.ts` + `StateCloudService.ts` querying Supabase PostgREST (`/rest/v1/*`) and Auth (`/auth/v1/token`), plus Supabase Realtime Phoenix WebSockets (`subscribeStateRealtime`).
  - **Local backend mode (`:5001`):** `StatePortalService.ts` calling `/api/state/*` and `/api/escalations/*`.
- **Maps:** `TacticalMap.tsx` → `RealLeafletMap.tsx` (Leaflet 1.9.4) + `Hero3DGisView.tsx` (Cesium 3D iframe).
- **Gap:** `fetchEscalationDetail`, `respondToEscalation`, and `updateStateUser` in `StatePortalService.ts` only target `:5001` and have no `StateCloudService` fallback.

### B. District Portal (`/command`)
- **Implementation:** Route module inside `frontend/src/app/command/page.tsx` + `frontend/src/components/district/*`.
- **Data & APIs:** `DistrictPortalService.ts` consuming `/api/district/*`, `/api/incidents/*`, `/api/escalations/*`, `/api/state/escalations` on `:5001`.
- **Real-Time:** `SocketTransportProvider.ts` (`socket.io-client` 4.8.3) subscribing to `district:<districtId>:global` / `dispatchers`.
- **Maps & Intelligence:** `RealLeafletMap.tsx`, `Hero3DGisView.tsx`, and disaster intelligence components (`frontend/src/components/intelligence/*`, e.g. `FlashFloodIntelligence.tsx`, `HeatwaveIntelligence.tsx`).

### C. City Portal (`/city` and `/city/*`)
- **Implementation:** Multi-page workspace inside `frontend/src/app/city/` wrapped by `CityLayout` (`CityPortalProvider` + `CityPortalShell`), covering Dashboard (`/city`), Live SOS (`/city/sos`), Incidents (`/city/incidents`, `/city/incidents/[id]`), Dispatch (`/city/dispatch`), Resources (`/city/dispatch/resources`), Escalations (`/city/escalations`), Analytics (`/city/analytics`), History (`/city/history`), Map (`/city/map`), and Settings (`/city/settings`).
- **Data & APIs:** `CityPortalService.ts` calling `/api/city/*`, `/api/events/*`, `/api/incidents/*`, `/api/assignments/*`, `/api/escalations/*`, `/api/evidence/*`.
- **Maps & GIS:** Dedicated `CityOperationalMap.tsx` → `CityOperationalMapCanvas.tsx` (Leaflet 1.9.4) consuming `GET /api/city/map` and `GET /api/city/gis/intelligence`.
- **Offline Queue:** `SyncClient.ts` (`localStorage` outbox) + `OfflineDatabase.ts` (Dexie 4.4.3).
- **Static Export Limitation:** `/city/incidents/[id]` pre-renders only `placeholder.html` under `output: 'export'`.

### D. Police Station Workspace (`/station`)
- **Implementation:** Route module inside `frontend/src/app/station/page.tsx` + `frontend/src/components/station/*` (NOT a separate deployable app).
- **Features:** Station dashboard, scoped incidents, assignments, personnel & team management, evidence verification, shift notes, station map, and audit logs via `/api/station/*`.
- **Identified Bug/Gap:** `station/page.tsx:325` instantiates a second `SocketTransportProvider` instead of reusing `AuthContext`, and line `337` subscribes to `'message:receive'` while `SocketTransportProvider` publishes `'message:received'`.

### E. HERO Police Android Application (`frontend/android/`, `police` flavor)
- **Wrapper & Runtime:** Capacitor `^8.4.0` (`androidScheme: 'http'`) loading Next.js static export (`out/`) and routing to `/officer`.
- **Native Language & SDK:** Java 17 (`sourceCompatibility` / `targetCompatibility` overridden to `VERSION_17` in root `build.gradle`), `minSdk 24`, `compileSdk 36`, `targetSdk 36`.
- **Build Tooling:** Gradle `8.14.3`, AGP `8.13.0`, `applicationId: com.ap.police.mesh`, `versionCode 6`, `versionName "1.6"`.
- **Offline & Telemetry:** `MissionOfflineQueue.ts` (`localStorage` mission action outbox), `OfflineDatabase.ts` (Dexie 4.4.3), HTML5 `geolocation.watchPosition` in `AppContext.tsx` emitting 3s heartbeats.
- **Native Android Differences vs Receiver:** `src/police/` has no flavor `AndroidManifest.xml` and excludes `HeroNotificationScraperService.java`. Runtime permissions requested in `MainActivity.java`: `CAMERA`, `RECORD_AUDIO`, `POST_NOTIFICATIONS` (API 33+).

### F. SafeWalk Citizen Application (`safewalk-main/`)
- **Frontend Stack:** React `^18.3.1`, TypeScript `^5.8.3`, Vite `^5.4.19` (`@vitejs/plugin-react-swc` `^3.11.0`), Tailwind CSS `^3.4.17`, React Router `^6.30.1`, TanStack Query `^5.83.0`, `@supabase/supabase-js` `^2.93.3`.
- **Native Wrapper:** Capacitor `^8.0.2`, `appId: com.safewalk.hero`, `webDir: dist`.
- **Android Build:** Gradle `8.13`, AGP `8.13.0`, `minSdk 24`, `compileSdk 36`, `targetSdk 36`, `applicationId: com.safewalk.hero`, `versionCode 2`, `versionName "2.0-hero"`.
- **Custom Native Android Code:** `MainActivity.java`, `SosSmsPlugin.java` (`@CapacitorPlugin(name = "SosSms")`), and `SosService.java` (Foreground Service with `foregroundServiceType="specialUse"` using `SmsManager` for multi-recipient and multipart SMS).
- **SOS & Offline Logic:** `Home.tsx` triggers manual/crash(`3.5G` via `@capacitor/motion`)/voice(`@capacitor-community/speech-recognition`), sends personal + `HERO-SOS|` SMS via `SosSms`, posts HTTPS JSON to `/api/incidents/sos-ping`, records 60s audio (`capacitor-voice-recorder` + `@capacitor/filesystem`), and buffers failed initial/stop HTTPS pings in `localStorage` (`useOfflineQueue.ts`).
- **iOS Status:** `safewalk-main/ios/` is an incomplete stock Capacitor template (`PRODUCT_BUNDLE_IDENTIFIER` mismatches as `com.safewalk.app`, `Info.plist` lacks privacy usage descriptions, and no `SosSms` iOS plugin exists).

### G. HERO Receiver Android Application (`frontend/android/`, `receiver` flavor)
- **Wrapper & Runtime:** Capacitor `^8.4.0` routing `/` → `/receiver` (`frontend/src/app/receiver/page.tsx` + `components/receiver/*`).
- **Flavor Identity:** `applicationId: com.ap.police.receiver`, `versionCode 1`, `versionName "1.0"`, `app_name: "HERO SOS Receiver"`.
- **Native Android Components:**
  - `HeroSmsBroadcastReceiver.java`: Priority `999` `SMS_RECEIVED` receiver (`BROADCAST_SMS`), concatenates multipart SMS, parses via `HeroSmsPayload`, detects `SAFE`/`OK`/`I AM OK` replies.
  - `HeroNotificationScraperService.java` (receiver-flavor only): `NotificationListenerService` (`BIND_NOTIFICATION_LISTENER_SERVICE`) scraping messaging/SMS notifications + `content://sms/inbox` fallback.
  - `HeroSosQueueDb.java`: Native Android `SQLiteOpenHelper` (`hero_sms_gateway.db`, v6) with tables `sos_relay_queue` and `sms_inbox_alerts`.
  - `HeroRelayWorker.java`: AndroidX WorkManager `2.9.1` (`NetworkType.CONNECTED`, `BackoffPolicy.EXPONENTIAL`, 15s initial backoff).
  - `HeroSmsRelayService.java`: Foreground Service (`foregroundServiceType="dataSync"`) with `ConnectivityManager.NetworkCallback`, 15s periodic flush, parallel LAN `:5001` (`1.5s` connect timeout) + Supabase State Cloud (`ingest_safewalk_sos` RPC / authenticated REST), and queue-level exponential backoff (`15s`→`300s`, max 12 retries).
  - `HeroSmsGatewayPlugin.java`: Capacitor bridge exposing queue inspection, health/status, manual flush/retry, and follow-up SMS sending (`SmsManager`).

---

## 4. Frontend Technology

| Technology | Version | Usage |
|---|---|---|
| Next.js | `16.2.7` | Unified web portal framework (`output: 'export'`, App Router) |
| React / React DOM | `19.2.4` (Web/Electron) / `18.3.1` (SafeWalk) | UI rendering across portals and SafeWalk |
| TypeScript | `5.9.3` (Frontend) / `5.8.3` (SafeWalk) | Type safety (`strict: true` in `frontend`, `strict: false` in `safewalk-main`) |
| Tailwind CSS | `4.3.0` (`@tailwindcss/postcss`) / `3.4.17` (SafeWalk) | Utility-first styling |
| Lucide React | `1.17.0` | Iconography |
| Socket.IO Client | `4.8.3` | Real-time portal/officer/dispatch event transport (`SocketTransportProvider.ts`) |
| Dexie | `4.4.3` | IndexedDB wrapper (`OfflineDatabase.ts`) with in-memory fallback |
| React Router DOM | `6.30.1` | SafeWalk SPA routing |
| TanStack React Query | `5.83.0` | Declared/used in SafeWalk (`safewalk-main`) |

---

## 5. Backend Technology

| Technology | Version (Lockfile) | File(s) | Purpose |
|---|---|---|---|
| Node.js | `v22.19.0` | Runtime | Backend execution + built-in `node:test` runner |
| Express | `4.22.3` (`^4.19.2`) | `backend/src/index.ts`, `routes/*.ts` | REST API routing & JSON body parsing (`10mb` limit) |
| Socket.IO | `4.8.3` (`^4.7.5`) | `backend/src/sockets/socketManager.ts` | Authenticated, room-isolated real-time WebSocket/polling server |
| better-sqlite3 | `11.10.0` (`^11.8.0`) | `backend/src/config/db.ts` | Synchronous SQLite WAL database access (26 tables) |
| jsonwebtoken | `9.0.3` (`^9.0.2`) | `authMiddleware.ts`, `routes/auth.ts` | HS256 JWT signing (24h) & verification |
| bcryptjs | `2.4.3` (`^2.4.3`) | `db.ts`, `routes/auth.ts`, `routes/api.ts`, `StationPortalService.ts` | PIN hashing & verification |
| helmet | `8.3.0` (`^8.3.0`) | `backend/src/index.ts` | HTTP security headers |
| cors | `2.8.6` (`^2.8.5`) | `backend/src/index.ts` | Origin allowlist + LAN/Capacitor handling |
| express-rate-limit | `8.7.5` (`^8.7.5`) | `backend/src/index.ts` | Global `/api` limiter & `/api/auth/login` brute-force limiter |
| dotenv | `16.6.1` (`^16.4.5`) | `backend/src/index.ts` | `.env` loading |
| `zod`, `multer`, `tsx` | **Not Installed** | — | Validation is manual; evidence uses base64 JSON payloads (not multipart `multer`) |

### Backend Service Modules (`backend/src/services/`)
All 19 services are active:
- `IncidentService.ts` (SOS intake, lifecycle state machine, merge/split, verification)
- `EventService.ts` (raw event ingestion, idempotency, correlation, linking)
- `DispatchService.ts` (authoritative `dispatch_assignments`, `409 Conflict` concurrency checks)
- `EscalationService.ts` (City→District→State escalations & attention decisions)
- `AnalyticsService.ts` (timing metrics, volume, verification, resolution analytics)
- `CityMapService.ts` & `CityGisIntelligenceService.ts` & `geoSpatialMath.ts` (City Map & spatial hazard intelligence)
- `StationDirectoryService.ts` & `StationPortalService.ts` (1,088 APSAC stations, polygon matching, Aditya campus workspace)
- `DistrictPortalService.ts` (district oversight, coordination, exports)
- `ReceiverTelemetryService.ts` (receiver device health & redacted diagnostics)
- `CloudSyncService.ts` & `SyncCoordinatorService.ts` (Supabase Edge Function push/pull & offline client batch sync)
- `HeartbeatService.ts`, `AuditService.ts`, `DeviceService.ts`, `HeuristicRecommendationService.ts`, `IRecommendationService.ts`

---

## 6. Android Technology

| Component | `frontend/android` (Police & Receiver) | `safewalk-main/android` (SafeWalk) |
|---|---|---|
| Native Language | Java 17 (no Kotlin files) | Java 17 (no Kotlin files) |
| Gradle Wrapper | `8.14.3` | `8.13` |
| Android Gradle Plugin | `8.13.0` | `8.13.0` |
| `minSdk` / `compileSdk` / `targetSdk` | `24` / `36` / `36` | `24` / `36` / `36` |
| Capacitor | `^8.4.0` (`androidScheme: 'http'`) | `^8.0.2` |
| WorkManager | `androidx.work:work-runtime:2.9.1` (`HeroRelayWorker`) | Not used |
| AndroidX | `appcompat:1.7.1`, `coordinatorlayout:1.3.0`, `core-splashscreen:1.2.0` | `appcompat:1.7.1`, `core:1.17.0` |
| Local Native DB | `HeroSosQueueDb` (`SQLiteOpenHelper`, `hero_sms_gateway.db` v6) | WebView `localStorage` only |
| Background Service | `HeroSmsRelayService` (`dataSync`), `HeroNotificationScraperService` (`receiver` flavor) | `SosService` (`specialUse` FGS for SMS sending) |
| Signing | Debug keystore only (`release` has `minifyEnabled false`, no release `signingConfig`) | Debug keystore only |

---

## 7. Desktop Technology (Electron)

- **Framework:** Electron `^42.4.1` (`frontend/electron.js`), packaged with `electron-packager` `^17.1.2`.
- **Architecture:** Launches an embedded HTTP server on `127.0.0.1:3005` serving `frontend/out/` when `HERO_ELECTRON_DEV !== '1'`, and spawns the compiled Node backend (`backend/dist/index.js` on `:5001` via system `node` or `ELECTRON_RUN_AS_NODE=1`) with `HERO_DB_PATH` pointing to Electron `userData/hero-district.db` when packaged.
- **Security Config:** `nodeIntegration: false`, `contextIsolation: true`, `sandbox: false`.
- **Packaging Gap:** `electron:package` in `frontend/package.json` targets `darwin/x64` only and does not pass `--extra-resource` for `../backend/dist` + `node_modules` (packaged builds require manual resource bundling, e.g., as done for `HEROCommandCenter.app`).

---

## 8. Database and Storage Technologies

| Technology | Version | Used By | Purpose | Location | Access Method | Schema / Stores | Migrations | Sync | Security |
|---|---|---|---|---|---|---|---|---|---|
| **SQLite** (`better-sqlite3`) | `11.10.0` (WAL mode) | `backend/` | Authoritative local node operational DB | Local disk (`eluru.db` / `hero-district.db`) | Direct parameterized SQL | 26 tables (`users`, `districts`, `cities`, `teams`, `police_stations`, `facilities`, `events`, `incidents`, `dispatch_assignments`, `incident_verifications`, `incident_timeline`, `incident_escalations`, `escalation_attention_decisions`, `evidence`, `messages`, `gps_logs`, `devices`, `audit_logs`, `cloud_sync_queue`, `sync_*`, `receiver_*`, `*_operational_settings`) | `initDatabase()` in `db.ts` + `.bak` pre-migration snapshot | `CloudSyncService` (`cloud_sync_queue`) + `SyncCoordinatorService` (`/api/sync/batch`) | `PRAGMA foreign_keys = ON`, bcrypt PIN hashes, RBAC in middleware/services |
| **Supabase PostgreSQL** | Managed Cloud | State Portal (`StateCloudService`, `SupabaseStateClient`), Receiver RPC, `CloudSyncService` | State Cloud persistence, auth, realtime, evidence bucket | Cloud (`supabase.co`) | PostgREST, Auth REST, RPC, Phoenix WS | 14 tables in `schema.sql` (`districts`, `cities`, `teams`, `users`, `police_stations`, `facilities`, `incidents`, `messages`, `evidence`, `audit_logs`, `events`, `dispatch_assignments`, `incident_verifications`, `incident_timeline`) + `20261130` migration (`incident_escalations`, `sync_checkpoints`) | `supabase/schema.sql`, `seed.sql`, `migrations/20261130_prompt15_offline_sync.sql` | `ingest_safewalk_sos` RPC + `district-sync` Edge Function | RLS enabled on all tables, `is_state_admin()` & scoped `SELECT` policies, `private` `hero-evidence` bucket |
| **Android SQLite** | Android SDK `SQLiteOpenHelper` | `HERO Receiver` (`HeroSosQueueDb.java`) | Durable native SMS/notification capture & relay queue | Android app private storage (`hero_sms_gateway.db` v6) | Raw `SQLiteDatabase` SQL | `sos_relay_queue`, `sms_inbox_alerts` | `onUpgrade()` in `HeroSosQueueDb.java` | Drained by `HeroSmsRelayService` & `HeroRelayWorker` | Android app sandbox |
| **IndexedDB** (`dexie`) | `4.4.3` | Web portals & Police UI (`OfflineDatabase.ts`) | Offline message/incident/device cache & outbound queue | Browser / WebView (`eluru_offline_db` v1) | Dexie ORM (with `InMemoryTable` fallback) | `outboundQueue`, `cachedMessages`, `cachedIncidents`, `cachedOfficers`, `cachedEvidence`, `cachedDevices` | Dexie `.version(1)` | `PriorityEngine` / `CommunicationEngine` | Origin-scoped browser storage |
| **Web `localStorage` & Cache Storage** | Browser API | All web apps & SafeWalk | Auth tokens, server IP, `SyncClient` outbox, `MissionOfflineQueue`, SafeWalk `guardian_mode_offline_queue`, cached OSRM routes, Leaflet tiles (`hero-offline-map-tiles-v1`) | Browser / WebView | `window.localStorage` / `caches.open` | Key-value JSON + HTTP tile cache | N/A | `SyncClient`, `useOfflineQueue`, `precacheDistrictAreaTiles` | Origin-scoped (tokens stored in `localStorage`) |
| **Local Filesystem** | Node `fs` / Capacitor `Filesystem` | `backend/` (`evidence` uploads) & `safewalk-main/` (60s `.wav` audio) | Binary evidence files (`evidence/<id>`) & audio recordings (`emergency_<alertId>.wav`) | Local disk / Android `Directory.Data` | `fs.writeFileSync` / `@capacitor/filesystem` `8.1.0` | SHA-256 hash verified in backend `evidence` table | N/A | Uploaded via base64 JSON (`POST /api/evidence`) | 5MB cap + magic-byte MIME validation on HTTP `POST /api/evidence` |

---

## 9. Mapping and GIS Technologies

| Technology | Version | Used By | Displays | Internet Required? | Offline Supported? | Data Origin | Status |
|---|---|---|---|---|---|---|---|
| **Leaflet** | `1.9.4` | `RealLeafletMap.tsx` (State/District/Station/Officer), `CityOperationalMapCanvas.tsx` (City), `HeatwaveIntelligence.tsx`, `IntelligenceLeafletInner.tsx` | Incidents, Events, Districts, Stations, Officers, Facilities, SOS trails, routes | Only for live OSRM road routing & uncached basemap tiles | **Yes** (`createCachedTileLayer` via Cache Storage + `OfflineGridLayer` + bundled GeoJSON + offline bearing vector) | Backend APIs, Supabase, `/gis-3d/data/*.geojson`, OSM/ArcGIS/OpenTopo tiles | **Active** |
| **CesiumJS** | `1.147.0` (`^1.124.0`) | `gis-3d-explorer/` embedded via `Hero3DGisView.tsx` (`iframe` at `/gis-3d/viewer.html`) | 3D AP districts, stations, incidents, campus 3D viewports | Optional (uses `Cesium.Ion.defaultAccessToken = ''` + local GeoJSON) | Partial (local GeoJSON/3D assets work; online imagery needs internet) | `/gis-3d/data/*` + `postMessage` sync from portals | **Active** |
| **APSAC Dataset** | Static JSON | `StationDirectoryService.ts` (`ap_police_stations.json`) | 1,088 AP police station polygons, bounding boxes, and coordinates | No | **Yes** (bundled in `backend/dist/data/`) | APSAC baseline static dataset | **Active** |
| **OSRM Public Router** | External HTTP | `offlineMapUtils.ts` (`computeRescueRoute`) | Road polyline & turn-by-turn steps | Yes (live fetch) | **Yes** (cached in `localStorage` `'hero_cached_rescue_routes_v2'`, falls back to Haversine/bearing `offline-vector`) | `router.project-osrm.org` | **Active** |
| **Browser / Capacitor Geolocation** | `@capacitor/geolocation` `^8.0.0` (SafeWalk) / `navigator.geolocation` (Police/Web) | `useLocation.ts`, `AppContext.tsx` | Citizen & Officer GPS + accuracy | No (GPS hardware) | **Yes** | Device GNSS / browser location API | **Active** |

---

## 10. Offline-First & Synchronization Technologies

| Application | Local Storage | Queue Mechanism | Sync Method | Offline Capabilities |
|---|---|---|---|---|
| **State Portal (`/admin`)** | `localStorage` (session/IP) | None (online-only by policy) | `StateCloudService` / `SupabaseStateClient` + Phoenix WS | **Online-only** (`onlineOnlyBlocked` gate when offline) |
| **District (`/command`) & City (`/city`)** | `localStorage` + Dexie (`eluru_offline_db`) + Cache Storage tiles | `SyncClient` outbox (`localStorage`) + Dexie `outboundQueue` | `POST /api/sync/batch`, `GET /api/sync/changes`, Socket.IO | Full local LAN operation against `:5001`, cached map tiles, queued mutations |
| **Police Station (`/station`)** | `localStorage` + Dexie | `SyncClient` outbox | `POST /api/sync/batch` + REST recovery | Full local LAN operation against `:5001` |
| **HERO Police (`/officer`)** | `localStorage` + Dexie | `MissionOfflineQueue` (`localStorage`) + Dexie `outboundQueue` | `POST /api/sync/batch`, `SyncClient`, Socket.IO | Offline mission cache, queued status updates, offline map vector/tiles |
| **HERO Receiver (`/receiver`)** | Android SQLite (`hero_sms_gateway.db` v6) + `SharedPreferences` | `sos_relay_queue` (`idempotency_key` unique index) | `HeroSmsRelayService` (FGS) + `HeroRelayWorker` (WorkManager 2.9.1) → `:5001` & Supabase RPC | Captures SMS & notifications completely offline; durable queue survives reboots |
| **SafeWalk (`safewalk-main`)** | `localStorage` + Android `Directory.Data` (audio `.wav`) | `guardian_mode_offline_queue` (`useOfflineQueue.ts`) | Native `SmsManager` (`SosService`) + 6s HTTP retry loop to `/api/incidents/sos-ping` | Sends `HERO-SOS|` SMS with zero internet; queues initial & stop HTTPS pings |
| **Shared Backend (`backend/`)** | SQLite WAL (`eluru.db` / `hero-district.db`) | `cloud_sync_queue` + `sync_op_receipts` + `sync_conflicts` | `CloudSyncService` (20s interval → Supabase Edge Function `district-sync`) | Fully functional standalone local command node; syncs to State Cloud on reconnect |

---

## 11. Communication and Integration Technologies

```mermaid
flowchart LR
  SW["SafeWalk Citizen App<br/>(React 18 + Capacitor 8)"] -->|Path A: HTTPS POST /api/incidents/sos-ping<br/>x-hero-gateway-key| BE["HERO Shared Backend (:5001)<br/>Express 4.22 + Socket.IO 4.8 + SQLite WAL"]
  SW -->|Path B: Native SmsManager<br/>HERO-SOS / HERO-STOP <= 160 chars| RX["HERO Receiver APK<br/>SMS Receiver + NotificationListenerService<br/>SQLite Queue + WorkManager 2.9.1"]
  RX -->|LAN Wi-Fi / USB adb reverse<br/>POST /api/incidents/sos-ping| BE
  RX -->|4G/5G Internet Fallback & Mirror<br/>POST /rest/v1/rpc/ingest_safewalk_sos| SB["Supabase State Cloud<br/>PostgreSQL + RLS + Realtime + Edge Fn"]
  BE <-->|CloudSyncService (20s)<br/>district-sync Edge Function| SB
  BE <-->|REST + Socket.IO Rooms<br/>district / city / station / team / user| PORTALS["District (/command) • City (/city/*)<br/>Station (/station) • Officer (/officer)"]
  SB <-->|PostgREST + Auth + Phoenix WS<br/>StateCloudService / SupabaseStateClient| ADMIN["State Portal (/admin)<br/>Vercel / Electron"]
```

---

## 12. Authentication and Security Technologies

- **Human Authentication:** Badge + bcrypt PIN (`bcryptjs` `2.4.3`, cost 10) on local backend (`/api/auth/login`) issuing 24h `HS256` JWTs (`jsonwebtoken` `9.0.3`); Supabase GoTrue email/password JWTs on State Cloud (`authMiddleware.ts` validates Supabase tokens via `/auth/v1/user` + 60s SHA-256 cache and rejects `alg=none`).
- **Authoritative DB Re-resolution:** Every authenticated request in `authMiddleware.ts` re-queries `users` (`account_active`, `role`, `district_id`, `city_id`, `police_station_id`), immediately locking out deactivated users.
- **RBAC & Scope Enforcement:** 6 roles (`state_admin`, `dispatcher`, `city_commander`, `city_dispatcher`, `station_commander`, `officer`), 17 permissions (`permissions.ts`), and Socket.IO room isolation (`socketManager.ts`).
- **Gateway / Device Auth:** Separate `x-hero-gateway-key` + `x-hero-device-id` middleware (`authenticateGatewayOnly` / `authenticateGatewayOrPermission`), disabled in production if `HERO_GATEWAY_KEY` is unset.
- **HTTP Hardening:** `helmet` `8.3.0`, `cors` `2.8.6` (note: `PATCH` is omitted from CORS `methods` in `backend/src/index.ts`), `express-rate-limit` `8.7.5` (10 login attempts / 15m; 1000–5000 API req / 15m).
- **Evidence Validation:** HTTP `POST /api/evidence` enforces 5 MB cap, magic-byte MIME verification (JPEG/PNG/WebP/GIF/PDF), and SHA-256 integrity hash (**Gap:** `socketManager.ts` `evidence:send` lacks the 5 MB / magic-byte check).
- **Supabase Security:** RLS enabled on all 14 `schema.sql` tables + 2 migration tables; `public.ingest_safewalk_sos` uses `SECURITY DEFINER` with a hardcoded dev gateway key check.

---

## 13. DevOps, Build and Deployment

- **Node.js:** `v22.19.0` (verified in environment); `@types/node` `^20` declared.
- **Package Manager:** `npm` across all subprojects (`package-lock.json` present in root, `frontend`, `backend`, `safewalk-main`, `gis-3d-explorer`).
- **Web Deployment:** `frontend/next.config.ts` uses `output: 'export'` (`out/`), deployed to **Vercel** (static export) and served offline by `frontend/electron.js` (`:3005`). `safewalk-main/vercel.json` configures Vite SPA deployment on Vercel.
- **Android Build Outputs:**
  - `frontend/android/app/build/outputs/apk/police/debug/app-police-debug.apk`
  - `frontend/android/app/build/outputs/apk/receiver/debug/app-receiver-debug.apk`
  - `safewalk-main/android/app/build/outputs/apk/debug/app-debug.apk`
- **CI/CD & Containers:** No `.github/workflows`, `Dockerfile`, `docker-compose`, or `nginx`/`Caddyfile` files exist in the repository.

---

## 14. Testing Frameworks

| Project | Framework | Test Files Present | Coverage & Scope | Execution Status in This Audit |
|---|---|---|---|---|
| **Backend (`backend/`)** | Built-in `node:test` + `node:assert/strict` (compiled via `tsc`) | 19 `*.test.ts` files in `backend/src/tests/` (`authorization`, `cityDashboardIntake`, `cityHierarchy`, `dispatchManagement`, `districtPortalRestructuring`, `incidentWorkspace`, `phase4Verification`, `prompt09CityOps`, `prompt13Integration`, `prompt14Integration`, `prompt15Sync`, `prompt16CityMap`, `prompt17AdvancedGis`, `prompt19Security`, `prompt20Integration`, `sosPing`, `statePortalRestructuring`, `stationAndReceiverRestructuring`, `unifiedArchitecture`) + legacy `backend/tests/verify-all.ts` | Isolated temp SQLite DBs + live HTTP + `socket.io-client` integration tests across RBAC, SOS intake, Dispatch, GIS, Sync, and Security | Not re-executed during this read-only documentation audit |
| **SafeWalk (`safewalk-main/`)** | `vitest` `^3.2.4` + JUnit4 (`android`) | `src/test/heroProtocol.test.ts` (5 protocol unit tests), `src/test/example.test.ts`, stock `ExampleUnitTest.java` & `ExampleInstrumentedTest.java` | Protocol string formatting/parsing only; `Home.tsx`, `useOfflineQueue.ts`, `SosService.java` untested | Not executed during this audit |
| **Frontend (`frontend/`)** | ESLint `^9` + `tsc --noEmit` (`npm test` runs `tsc --noEmit`) | `frontend/android/app/src/test/.../HeroAutoRelayUnitTest.java` (JUnit `4.13.2`); no Jest/Vitest/Playwright suite in `frontend/src/` | Type-checking & Android unit test for relay payload/dedup | `next build` / `tsc` verified in prior session; not re-run in this read-only audit |

---

## 15. Dependency and Version Inventory (Summary)

- **Root (`package.json`):** `concurrently` (`^8.2.2`, dev).
- **Frontend (`frontend/package.json`):** `next` (`16.2.7`), `react` (`19.2.4`), `react-dom` (`19.2.4`), `leaflet` (`^1.9.4`), `dexie` (`^4.4.3`), `socket.io-client` (`^4.8.3`), `lucide-react` (`^1.17.0`), `@capacitor/core` / `cli` / `android` (`^8.4.0`), `tailwindcss` (`^4`→`4.3.0`), `electron` (`^42.4.1`, dev), `electron-packager` (`^17.1.2`, dev), `typescript` (`^5`→`5.9.3`, dev), `eslint` (`^9`→`9.39.4`, dev).
- **Backend (`backend/package.json`):** `express` (`^4.19.2`→`4.22.3`), `socket.io` (`^4.7.5`→`4.8.3`), `better-sqlite3` (`^11.8.0`→`11.10.0`), `jsonwebtoken` (`^9.0.2`→`9.0.3`), `bcryptjs` (`^2.4.3`), `helmet` (`^8.3.0`), `cors` (`^2.8.5`→`2.8.6`), `dotenv` (`^16.4.5`→`16.6.1`), `express-rate-limit` (`^8.7.5`), `typescript` (`^5.4.3`→`5.9.3`, dev), `nodemon` (`^3.1.0`→`3.1.14`, dev), `ts-node` (`^10.9.2`, dev).
- **SafeWalk (`safewalk-main/package.json`):** `react` (`^18.3.1`), `react-dom` (`^18.3.1`), `react-router-dom` (`^6.30.1`), `@tanstack/react-query` (`^5.83.0`), `@supabase/supabase-js` (`^2.93.3`), `vite` (`^5.4.19`), `tailwindcss` (`^3.4.17`), `vitest` (`^3.2.4`), `@capacitor/*` (`^8.0.0`/`^8.0.2`/`^8.1.0`/`^7.*`), `twilio` (`^5.12.0` — only in unused `api/send-alert.ts`).
- **3D GIS (`gis-3d-explorer/package.json`):** `cesium` (`^1.124.0`→`1.147.0`), `vite` (`^6.0.0`→`6.4.6`), `vite-plugin-cesium` (`^1.2.23`).
- **Vulnerability Audit:** `npm audit` was **not** executed during this read-only audit (**Not Verified**).

---

## 16. Application-to-Backend Integration Matrix

| Application | Primary Backend Endpoint(s) / Transport | Auth Mechanism | Fallback / Cloud Path |
|---|---|---|---|
| **State Portal (`/admin`)** | `/api/state/*`, `/api/escalations/*` (local) | Supabase JWT / HS256 JWT | `StateCloudService` + `SupabaseStateClient` (Supabase REST + Phoenix WS) |
| **District Portal (`/command`)** | `/api/district/*`, `/api/state/escalations`, `/api/incidents/*`, Socket.IO | HS256 JWT | `SyncClient` offline cache |
| **City Portal (`/city/*`)** | `/api/city/*`, `/api/events/*`, `/api/incidents/*`, `/api/assignments/*`, `/api/escalations/*`, Socket.IO | HS256 JWT | `SyncClient` + Dexie |
| **Station Workspace (`/station`)** | `/api/station/*`, `/api/assignments/*`, `/api/evidence`, Socket.IO | HS256 JWT | `SyncClient` + Dexie |
| **HERO Police (`/officer`)** | `/api/assignments/*`, `/api/officers/*`, `/api/evidence`, `/api/messages`, Socket.IO | HS256 JWT | `MissionOfflineQueue` + Dexie |
| **HERO Receiver (`/receiver`)** | `POST /api/incidents/sos-ping`, `/api/receiver/*` | `x-hero-gateway-key` + `x-hero-device-id` | `HeroSmsRelayService` → Supabase REST / `ingest_safewalk_sos` RPC |
| **SafeWalk (`safewalk-main`)** | `POST /api/incidents/sos-ping` | `x-hero-gateway-key` + `x-hero-device-id` | Native SMS (`HERO-SOS|` / `HERO-STOP|`) via `SosService` → HERO Receiver; `useOfflineQueue` |

---

## 17. Application-to-Database Integration Matrix

| Application | Local SQLite (`eluru.db`) | Supabase PostgreSQL | Android SQLite (`hero_sms_gateway.db`) | Browser IndexedDB (Dexie) | `localStorage` |
|---|---|---|---|---|---|
| **State Portal (`/admin`)** | Via `:5001` (local) | Direct REST + Realtime (`cloud`) | No | Yes (in-memory/IDB) | Session, IP |
| **District / City / Station** | Via `:5001` | Indirect via `CloudSyncService` | No | Yes | Session, `SyncClient` outbox |
| **HERO Police (`/officer`)** | Via `:5001` | Indirect via `CloudSyncService` | Compiled in APK, unused by flavor | Yes | Session, `MissionOfflineQueue` |
| **HERO Receiver (`/receiver`)** | Via `:5001` | Direct REST/RPC fallback | **Primary durable queue** | Yes | Backend URL / diagnostics |
| **SafeWalk (`safewalk-main`)** | Via `:5001` | Auth OTP only | No | No | `guardian_mode_offline_queue`, history, contacts |

---

## 18. Complete System Architecture Diagram

```mermaid
flowchart TB
  subgraph Citizen["Citizen Layer"]
    SW["SafeWalk App (React 18 + Vite + Capacitor 8)"]
  end
  subgraph Bridge["SMS / Notification Bridge"]
    RX["HERO Receiver APK (Capacitor 8 + WorkManager + SQLite)"]
  end
  subgraph LocalNode["Local Command Node (:5001)"]
    API["Express 4.22 + Socket.IO 4.8"]
    SQL["SQLite WAL (better-sqlite3, 26 tables)"]
    SYNC["CloudSyncService (20s loop)"]
    API --> SQL
    SYNC <--> SQL
  end
  subgraph Cloud["State Cloud (Supabase)"]
    PG["PostgreSQL + RLS + ingest_safewalk_sos RPC"]
    RT["Supabase Realtime (Phoenix WS)"]
    EF["district-sync Edge Function"]
    PG --- RT
    EF --> PG
  end
  subgraph Portals["Unified Next.js 16 Portal (Web / Electron 42 / Police APK)"]
    ST["State HQ (/admin)"]
    DI["District (/command)"]
    CT["City (/city/*)"]
    PS["Station (/station)"]
    OF["Officer (/officer)"]
  end

  SW -->|HTTPS sos-ping| API
  SW -->|Native SMS| RX
  RX -->|LAN/USB sos-ping| API
  RX -->|Cloud RPC Fallback| PG
  SYNC <-->|HTTPS| EF
  ST <-->|PostgREST + WS| PG
  DI & CT & PS & OF <-->|REST + Socket.IO| API
```

---

## 19. End-to-End Communication Flow Diagram

```mermaid
sequenceDiagram
  participant C as Citizen (SafeWalk)
  participant R as HERO Receiver APK
  participant B as Shared Backend (:5001)
  participant S as Supabase (State Cloud)
  participant P as City / Station / Officer

  C->>C: Generate alertId (UUID) + idempotencyKey + GPS fix
  par Path A: Direct HTTPS
    C->>B: POST /api/incidents/sos-ping (x-hero-gateway-key)
    B->>B: EventService + IncidentService + StationDirectoryService
  and Path B: Native SMS
    C->>R: SmsManager sends HERO-SOS|... (<=160 chars)
    R->>R: HeroSmsBroadcastReceiver / NotificationScraper -> SQLite queue
    R->>B: Parallel POST /api/incidents/sos-ping
    R->>S: Parallel POST /rest/v1/rpc/ingest_safewalk_sos
  end
  B-->>P: Socket.IO sos:received / incident:updated (scoped rooms)
  P->>B: POST /api/incidents/:id/dispatch -> DispatchService
  B-->>P: Socket.IO assignment:created -> Station & Officer
```

---

## 20. Offline Synchronisation Diagram

```mermaid
flowchart LR
  subgraph OfflineDevice["Offline Device (SafeWalk / Police / Receiver)"]
    Q1["SafeWalk localStorage Queue<br/>(4s-180s backoff + jitter)"]
    Q2["Police MissionOfflineQueue<br/>+ Dexie outboundQueue"]
    Q3["Receiver SQLite sos_relay_queue<br/>+ WorkManager (15s-300s backoff)"]
  end
  subgraph LocalServer["Local Backend (:5001)"]
    BATCH["SyncCoordinatorService<br/>POST /api/sync/batch<br/>(sync_op_receipts + sync_conflicts)"]
    CSQ["cloud_sync_queue"]
  end
  subgraph SupabaseCloud["Supabase State Cloud"]
    EDGE["district-sync Edge Function"]
  end

  Q1 -->|On reconnect| BATCH
  Q2 -->|On reconnect| BATCH
  Q3 -->|On network restored| BATCH
  Q3 -->|4G/5G without LAN| EDGE
  BATCH --> CSQ -->|20s CloudSyncService| EDGE
```

---

## 21. Technology Gaps and Unverified Components

1. **CORS `PATCH` omission (`backend/src/index.ts`):** CORS `methods` lists `GET, POST, PUT, DELETE` without `PATCH`, despite multiple `PATCH` routes in `api.ts`.
2. **State Cloud partial parity (`StatePortalService.ts`):** `fetchEscalationDetail`, `respondToEscalation`, and `updateStateUser` lack `StateCloudService` implementations.
3. **Socket.IO evidence validation gap (`socketManager.ts`):** `evidence:send` skips the 5 MB size cap and magic-byte MIME verification enforced on HTTP `POST /api/evidence`.
4. **Station portal socket bugs (`frontend/src/app/station/page.tsx`):** Subscribes to `'message:receive'` instead of `'message:received'` and opens a duplicate `SocketTransportProvider`.
5. **Electron packaging script (`frontend/package.json`):** `electron:package` omits `--extra-resource` for `../backend/dist` and targets `darwin/x64` only.
6. **Next.js static export dynamic route (`/city/incidents/[id]`):** Only `placeholder.html` is pre-rendered; hard browser reloads on real IDs fail without client navigation.
7. **SafeWalk gaps (`safewalk-main/`):** `sendPeriodicPing` (30s loop) does not enqueue failed HTTP pings into `useOfflineQueue`; `Settings.tsx` toggles are non-persistent local state; `api/send-alert.ts` (Twilio) is unused; `ios/` lacks privacy `Info.plist` keys and native `SosSms` plugin; `npm audit` was **Not Verified**.
8. **Backend `db.ts` & `schema.sql` drift:** `db.ts` has duplicate `CREATE TABLE IF NOT EXISTS` blocks (`district_operational_settings`, `station_operational_settings`, `receiver_devices`, `receiver_diagnostic_logs`); `supabase/schema.sql` uses a hardcoded dev gateway key in `ingest_safewalk_sos`.

---

## 22. Final Consolidated Technology Stack Table

| Layer | Primary Technologies & Exact Versions |
|---|---|
| **Unified Web Portals** | Next.js `16.2.7`, React `19.2.4`, TypeScript `5.9.3`, Tailwind CSS `4.3.0`, Lucide React `1.17.0` |
| **Desktop Shell** | Electron `42.4.1`, `electron-packager` `17.1.2` |
| **SafeWalk Citizen App** | React `18.3.1`, Vite `5.4.19`, TypeScript `5.8.3`, Tailwind CSS `3.4.17`, React Router `6.30.1`, TanStack Query `5.83.0` |
| **Mobile Bridge** | Capacitor `8.4.0` (`frontend`), Capacitor `8.0.2` (`safewalk-main`), Java 17, Gradle `8.14.3`/`8.13`, AGP `8.13.0`, Android SDK `24`–`36` |
| **Android Background/Queue** | AndroidX WorkManager `2.9.1`, Android `SQLiteOpenHelper`, `NotificationListenerService`, `SmsManager`, Foreground Services (`dataSync`, `specialUse`) |
| **Backend API & Real-Time** | Node.js `v22.19.0`, Express `4.22.3`, Socket.IO `4.8.3` / `socket.io-client` `4.8.3`, `better-sqlite3` `11.10.0` |
| **Security** | `jsonwebtoken` `9.0.3` (`HS256`), `bcryptjs` `2.4.3`, `helmet` `8.3.0`, `cors` `2.8.6`, `express-rate-limit` `8.7.5`, Supabase RLS |
| **Databases & Offline** | SQLite WAL (26 tables), Supabase PostgreSQL (14+2 tables), Dexie `4.4.3` (IndexedDB), `localStorage`, Cache Storage |
| **Maps & 3D GIS** | Leaflet `1.9.4`, CesiumJS `1.147.0` (`vite-plugin-cesium` `1.2.23`, Vite `6.4.6`), APSAC GeoJSON (`1,088` stations), OSRM HTTP |
| **Testing** | Node `node:test` (19 backend suites), Vitest `3.2.4` (SafeWalk), JUnit `4.13.2` (Android), ESLint `9.39.4`, `tsc` |

---

## 23. Exact Build and Execution Commands

### 1. Monorepo Root (`/Users/thaladasrinivas/Downloads/Eluru-police-main`)
- **Install all:** `npm run install:all`
- **Run backend + frontend dev:** `npm run dev`
- **Build 3D GIS + backend + frontend:** `npm run build:all`
- **Build 3D GIS only:** `npm run build:gis3d`

### 2. Backend (`backend/`)
- **Install:** `npm --prefix backend install`
- **Run locally (dev):** `npm --prefix backend run dev` (`nodemon src/index.ts`)
- **Build:** `npm --prefix backend run build` (`tsc` + copies `ap_police_stations.json`)
- **Run built:** `npm --prefix backend start` (`node dist/index.js`)
- **Test:** `npm --prefix backend test` (`npm run build && node --test dist/tests/*.test.js`)

### 3. Frontend & Desktop (`frontend/`)
- **Install:** `npm --prefix frontend install`
- **Run locally (dev):** `npm --prefix frontend run dev`
- **Build static export (`out/`):** `npm --prefix frontend run build` (`next build`)
- **Typecheck / Lint:** `npm --prefix frontend test` (`tsc --noEmit`), `npm --prefix frontend run lint`
- **Run Electron desktop:** `npm --prefix frontend run electron:start` (or `electron:offline`)
- **Package Electron (macOS x64):** `npm --prefix frontend run electron:package`

### 4. HERO Police & Receiver Android (`frontend/android/`)
- **Sync web assets:** `cd frontend && npx cap sync android`
- **Build Police Debug APK:** `cd frontend/android && ./gradlew assemblePoliceDebug`  
  *(Output: `frontend/android/app/build/outputs/apk/police/debug/app-police-debug.apk`)*
- **Build Receiver Debug APK:** `cd frontend/android && ./gradlew assembleReceiverDebug`  
  *(Output: `frontend/android/app/build/outputs/apk/receiver/debug/app-receiver-debug.apk`)*
- **Android Unit Tests:** `cd frontend/android && ./gradlew testPoliceDebugUnitTest testReceiverDebugUnitTest`

### 5. SafeWalk Citizen App (`safewalk-main/`)
- **Install:** `npm --prefix safewalk-main install`
- **Run locally (dev):** `npm --prefix safewalk-main run dev` (`vite` on port `8080`)
- **Build:** `npm --prefix safewalk-main run build` (`vite build` → `dist/`)
- **Test:** `npm --prefix safewalk-main test` (`vitest run`)
- **Build Android Debug APK:** `cd safewalk-main && npx cap sync android && cd android && ./gradlew assembleDebug`  
  *(Output: `safewalk-main/android/app/build/outputs/apk/debug/app-debug.apk`)*
