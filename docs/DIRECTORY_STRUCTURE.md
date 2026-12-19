# Directory Structure

Complete annotated structure of the **HERO** repository (excluding generated/vendor folders such as `node_modules/`, `.next/`, `dist/`, `build/`, `.gradle/`, and `.git/`).

---

## 1. Repository Root Tree

```text
Eluru-police-main/
├── README.md                                   # Primary project overview and quick start
├── package.json                                # Root monorepo orchestrator scripts (dev, build:all, build:gis3d)
├── package-lock.json                           # Root lockfile (concurrently)
├── .gitignore                                  # Ignores node_modules, build outputs, *.db, .env*, root *.apk (!apks/*.apk)
├── start_hero_offline.command                  # macOS offline launcher (:5001 backend + :3005 static web)
├── start_hero_offline.bat                      # Windows offline launcher (:5001 backend + :3005 static web)
├── HERO_District_and_Police_Station_Credentials.xlsx  # [Tracked file - see security hygiene notes]
├── apks/                                       # Tracked prebuilt Android APKs (whitelisted in .gitignore)
│   ├── HERO_Police_v1.6.apk                    # Field officer APK (com.ap.police.mesh, R1 Nearby relay)
│   ├── HERO_Receiver_v1.0.apk                  # SMS gateway relay APK (com.ap.police.receiver)
│   └── SafeWalk_HERO.apk                       # Citizen safety APK (com.safewalk.hero)
├── backend/                                    # Shared Node.js/Express/Socket.IO/SQLite command node
├── frontend/                                   # Unified Next.js 16 + Electron 42 + Capacitor 8 web/desktop/mobile app
├── gis-3d-explorer/                            # Standalone Vite 6 + CesiumJS 1.124 3D GIS explorer
├── safewalk-main/                              # Standalone React 18 + Vite 5 + Capacitor 8 citizen SOS app
├── supabase/                                   # State Cloud PostgreSQL schema, seed, migrations, Edge Function
├── scripts/                                    # Monorepo build, GeoJSON cleaning, and offline static server scripts
│   ├── build-gis3d.mjs                         # Builds gis-3d-explorer and publishes to frontend/public/gis-3d/
│   ├── clean-geojson.mjs                       # Cleans/rounds GeoJSON and builds emergency_facilities.geojson
│   └── serve-offline.js                        # Zero-dependency HTTP server for frontend/out/ on :3005
└── docs/                                       # Structured technical documentation & validation artifacts
    ├── PROJECT_ARCHITECTURE.md                 # System architecture, RBAC, subsystems, integrations
    ├── DIRECTORY_STRUCTURE.md                  # This file
    ├── FEATURE_IMPLEMENTATION.md               # Feature-to-code/API/DB traceability matrix
    ├── DATA_FLOW.md                            # End-to-end runtime data flows
    ├── TECHNOLOGY_STACK.md                     # Verified dependencies and external services
    ├── SETUP_AND_EXECUTION.md                  # Prerequisites, env var names, run/build/deploy commands
    ├── TESTING_AND_VALIDATION.md               # Verified test results, limitations, hygiene audit
    ├── assets/                                 # Loose root screenshots/logos relocated without code impact
    │   ├── Screenshot 2026-09-02 at 11.43.51 PM.png
    │   ├── ap.png
    │   ├── hero_bg.png                         # Note: byte-identical to frontend/public/hero-bg.png
    │   └── safewalklogo.jpeg
    └── reference/                              # Pre-existing deep audit docs relocated intact
        ├── HERO_COMPLETE_SYSTEM_ARCHITECTURE_DOCUMENT.md
        ├── HERO_COMPLETE_TECH_STACK_AND_ARCHITECTURE_AUDIT.md
        └── R1_OFFLINE_PEER_RELAY_CHANGELOG.md
```

---

## 2. Backend (`backend/`)

```text
backend/
├── package.json                                # Express, Socket.IO, better-sqlite3, helmet, JWT, scripts
├── package-lock.json
├── tsconfig.json
├── eluru.db                                    # [Local SQLite DB - gitignored]
├── kurnool.db                                  # [Legacy local SQLite DB - gitignored]
├── tests/
│   └── verify-all.ts                           # Additional verification runner script
└── src/
    ├── index.ts                                # ENTRY POINT: HTTP, Express, Helmet, CORS, rate limits, Socket.IO, auto-sync
    ├── auth/
    │   └── permissions.ts                      # 6 roles, 17 permissions, hierarchy & scope enforcement
    ├── config/
    │   └── db.ts                               # SQLite init, migrations, seeding, backup creation
    ├── data/
    │   ├── apDistrictsMeta.ts                  # AP_28_DISTRICTS coordinates and metadata
    │   ├── ap_police_stations.json             # 1,088 Andhra Pradesh police stations dataset (1.4 MB)
    │   └── hero_credentials.csv                # [Tracked credentials file - see security hygiene notes]
    ├── middleware/
    │   └── authMiddleware.ts                   # HS256 JWT verification, authoritative DB hydration, gateway key auth
    ├── routes/
    │   ├── auth.ts                             # POST /login, GET /me, POST /logout
    │   └── api.ts                              # 129 REST routes across state/district/city/station/officer/receiver/sync/GIS
    ├── sockets/
    │   └── socketManager.ts                    # Scoped Socket.IO rooms, heartbeats, SOS, messages, receipts, evidence, PTT voice
    ├── services/
    │   ├── audit/AuditService.ts
    │   ├── city/
    │   │   ├── CityGisIntelligenceService.ts
    │   │   ├── CityMapService.ts
    │   │   └── geoSpatialMath.ts
    │   ├── device/DeviceService.ts
    │   ├── district/DistrictPortalService.ts
    │   ├── heartbeat/HeartbeatService.ts
    │   ├── incident/
    │   │   ├── AnalyticsService.ts
    │   │   ├── DispatchService.ts
    │   │   ├── EscalationService.ts
    │   │   ├── EventService.ts
    │   │   └── IncidentService.ts
    │   ├── receiver/ReceiverTelemetryService.ts
    │   ├── recommendations/
    │   │   ├── HeuristicRecommendationService.ts
    │   │   └── IRecommendationService.ts
    │   ├── station/
    │   │   ├── StationDirectoryService.ts
    │   │   └── StationPortalService.ts
    │   └── sync/
    │       ├── CloudSyncService.ts
    │       └── SyncCoordinatorService.ts
    ├── types/index.ts                          # Shared backend TypeScript types
    └── tests/                                  # 20 automated node:test suites (isolated temp SQLite DBs)
```

---

## 3. Unified Frontend (`frontend/`)

```text
frontend/
├── package.json                                # Next.js 16, React 19, Electron 42, Capacitor 8, Dexie, Leaflet
├── next.config.ts                              # output: 'export', unoptimized images, dev security headers
├── tsconfig.json
├── eslint.config.mjs
├── postcss.config.mjs
├── capacitor.config.ts                         # appId: com.ap.police.mesh, webDir: out
├── electron.js                                 # ENTRY POINT (Desktop): spawns backend/dist/index.js + serves out/
├── vercel.json                                 # Vercel static export configuration
├── hero-icon.icns / mac-info.plist             # macOS Electron packaging resources
├── public/
│   ├── gis-3d/                                 # Published CesiumJS 3D bundle (index.html, viewer.html, cesium/, data/)
│   ├── ap-police-crest.{png,webp}, ap-police-logo.png
│   ├── hero-bg.{png,webp}, hero-logo.{png,webp}
│   └── manifest.json
├── src/
│   ├── app/                                    # Next.js App Router pages (18 page routes)
│   │   ├── page.tsx, layout.tsx, globals.css   # Root flavor/role redirector
│   │   ├── login/page.tsx
│   │   ├── admin/page.tsx                      # State Portal
│   │   ├── command/page.tsx                    # District Portal + Disaster Intelligence
│   │   ├── city/                               # City Portal (layout + 11 sub-routes incl. incidents/[id])
│   │   ├── station/page.tsx                    # Police Station Workspace
│   │   ├── officer/page.tsx                    # HERO Police Field App
│   │   ├── receiver/page.tsx                   # HERO Receiver Console
│   │   └── explorer-3d/page.tsx                # Embedded 3D GIS route
│   ├── auth/permissions.ts                     # Client-side route mapping & RBAC helpers
│   ├── components/                             # Role-grouped UI: admin/, city/, command/, intelligence/, officer/, receiver/, shared/, station/, ui/
│   ├── config/intelligenceModules.ts           # 6 disaster intelligence module definitions
│   ├── context/                                # AuthContext.tsx, AppContext.tsx
│   ├── plugins/                                # Capacitor bridges: HeroNearbyPeerPlugin.ts, HeroSmsGatewayPlugin.ts
│   ├── services/                               # city/, cloud/, communication/, district/, events/, evidence/, intelligence/, mesh/, mission/, network/, priority/, queue/, state/, sync/
│   ├── types/index.ts
│   └── utils/                                  # apDistricts.ts, dispatchNavigation.ts, gisAnalysisUtils.ts, mapGeoUtils.ts, offlineMapUtils.ts, originValidation.ts, sosTrailUtils.ts, uuid.ts
├── android/                                    # Capacitor Android project (flavors: police v1.6, receiver v1.0)
│   └── app/src/
│       ├── main/java/com/ap/police/mesh/       # HeroNearbyPeerPlugin, HeroRelayWorker, HeroSmsBroadcastReceiver, HeroSmsGatewayPlugin, HeroSmsPayload, HeroSmsRelayService, HeroSosQueueDb, MainActivity
│       ├── receiver/java/com/ap/police/mesh/   # HeroNotificationScraperService.java (receiver flavor only)
│       └── test/java/com/ap/police/mesh/       # HeroAutoRelayUnitTest.java
└── tests/                                      # 6 node:test suites (cityMapUtils, gisAnalysisUtils, missionOfflineQueue, peerRelayService, sosTrailUtils, syncClient)
```

---

## 4. SafeWalk Citizen App (`safewalk-main/`)

```text
safewalk-main/
├── package.json                                # React 18, Vite 5, Capacitor 8, Supabase JS, Twilio, Vitest
├── vite.config.ts / vitest.config.ts
├── capacitor.config.ts                         # appId: com.safewalk.hero, webDir: dist
├── .env.example                                # Template env vars (VITE_SUPABASE_*, VITE_HERO_*)
├── vercel.json
├── api/send-alert.ts                           # Optional Vercel serverless Twilio SMS / WhatsApp relay
├── android/                                    # Native Android (SosService, DualMediaPlugin, SosSmsPlugin, VolumeSosPlugin, VolumeSosAccessibilityService)
├── ios/                                        # Native iOS Xcode project (Capacitor)
├── public/                                     # Static icons/logo
└── src/
    ├── main.tsx / App.tsx                      # ENTRY POINT: 8 client routes (/, /contacts, /contacts/select, /history, /settings, /about, /test, /auth)
    ├── config/heroConfig.ts                    # Gateway number, backend URL, gateway key helpers
    ├── pages/                                  # Home, Index, Contacts, ContactSelector, History, Onboarding, Settings, About, TestMode, NotFound
    ├── components/                             # PanicButton, CountdownModal, MapComponent, EmergencyHelplines, OfflineIndicator, ui/ (shadcn)
    ├── hooks/                                  # useCrashDetection, useDirectSMS, useEmergencyContacts, useLocation, useOfflineQueue, useSafetyAudio, useSensors, useVoiceTrigger, etc.
    ├── plugins/                                # DualMediaPlugin.ts, SosSmsPlugin.ts, VolumeSosPlugin.ts
    ├── services/heroSosRelay.ts                # Dual-channel HTTPS + SMS relay orchestration
    ├── utils/heroProtocol.ts                   # HERO-SOS| protocol formatting & idempotency keys
    ├── lib/supabase.ts, utils.ts
    └── test/                                   # example.test.ts, heroProtocol.test.ts, setup.ts
```

---

## 5. 3D GIS Explorer (`gis-3d-explorer/`) & State Cloud (`supabase/`)

```text
gis-3d-explorer/
├── package.json / vite.config.js / index.html  # Vite 6 + CesiumJS 1.124
├── public/data/                                # Source GeoJSON/JSON datasets (6.7 MB; Aditya + Kakinada + AP districts)
├── scripts/                                    # OSM/unified dataset fetch & build scripts (5 files)
└── src/
    ├── main.js / cesium.js                     # ENTRY POINT: Cesium Viewer bootstrap
    ├── config/mapConfig.js
    ├── components/                             # buildingPanel, layerPanel, levelSelector, mapControls, parcelContextPanel, searchPanel
    ├── layers/                                 # amenities, apDistricts, buildings, disasterLayers, heroEntities, imagery, parcels, roads, terrain, transit, water
    ├── services/                               # geocodingService.js, osmService.js
    ├── styles/main.css
    └── utils/                                  # cameraUtils.js, geoUtils.js, textureGenerator.js

supabase/
├── README.md                                   # Supabase + Vercel setup notes
├── schema.sql                                  # Core tables, RLS helpers, ingest_safewalk_sos() RPC
├── seed.sql                                    # Initial cloud seed SQL
├── migrations/
│   ├── 20261130_prompt15_offline_sync.sql      # events, dispatch_assignments, incident_verifications, incident_escalations, sync_checkpoints
│   └── 20261218_r1_offline_incident_receipts.sql # R1 message_receipts & column parity
└── functions/district-sync/index.ts            # Edge Function handling District Node push/pull sync
```

---

## 6. Configuration Locations

| File | Purpose |
| :--- | :--- |
| `backend/.env` *(gitignored)* | Local backend port, JWT secret, active district ID, Supabase & gateway env vars |
| `frontend/.env.local` *(gitignored)* | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| `safewalk-main/.env.example` | SafeWalk environment template |
| `frontend/next.config.ts` | Next.js static export (`output: 'export'`) and dev security headers |
| `frontend/capacitor.config.ts` | Capacitor ID (`com.ap.police.mesh`) and `out` webDir |
| `safewalk-main/capacitor.config.ts` | Capacitor ID (`com.safewalk.hero`) and `dist` webDir |
| `frontend/android/app/build.gradle` | Android `police` / `receiver` product flavors & native dependencies |
| `frontend/vercel.json`, `safewalk-main/vercel.json` | Vercel deployment settings |
