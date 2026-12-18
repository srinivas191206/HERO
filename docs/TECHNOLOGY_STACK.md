# Technology Stack

Every dependency and technology listed below was verified directly from the repository's `package.json` manifests, `build.gradle`, `Dockerfile`, `docker-compose.yml`, and source imports.

---

## 1. Unified Frontend (`frontend/`)

| Technology | Version | Actual Purpose in Project |
| :--- | :--- | :--- |
| **Next.js** | `16.2.7` | App Router framework; configured with `output: 'export'` for static offline/Electron/Capacitor/Vercel deployment |
| **React / React DOM** | `19.2.4` | UI rendering across all 6 portals (`/admin`, `/command`, `/city/*`, `/station`, `/officer`, `/receiver`) |
| **TypeScript** | `^5` | Static typing across components, services, and plugin wrappers |
| **Tailwind CSS** | `^4` (`@tailwindcss/postcss`) | Utility-first styling across dashboards and mobile views |
| **Leaflet** | `^1.9.4` | 2D tactical maps, incident trails, facilities, and disaster overlays |
| **Socket.IO Client** | `^4.8.3` | Real-time scoped WebSocket connection to `backend/` `:5001` |
| **Dexie** | `^4.4.3` | IndexedDB wrapper (`OfflineDatabase.ts`) with in-memory fallback for client caching |
| **Lucide React** | `^1.17.0` | Icon library |
| **Electron** | `^42.4.1` | Standalone desktop shell (`frontend/electron.js`) launching embedded backend + static server |
| **electron-packager** | `^17.1.2` | Packaging macOS desktop application bundle (`EluruPoliceCommandCenter`) |
| **Capacitor (`core`, `cli`, `android`)** | `^8.4.0` | Wraps `frontend/out/` into `police` and `receiver` Android APK flavors |
| **Google Nearby Connections** | `19.3.0` (`play-services-nearby`) | Android `P2P_CLUSTER` Wi-Fi Direct + Bluetooth/BLE peer relay (`HeroNearbyPeerPlugin.java`) |
| **Google ML Kit Translate** | `17.0.3` (`com.google.mlkit:translate`) | On-device offline EN/TE/HI translation (`HeroOfflineTranslatePlugin.java`) |
| **Android TextToSpeech** | Android SDK (`HeroTtsPlugin.java`) | Native offline multilingual voice readout (EN/TE/HI) |
| **AndroidX WorkManager** | `2.9.1` (`work-runtime`) | Durable background retry worker (`HeroRelayWorker.java`) for `HERO Receiver` SMS queue |
| **ESLint** | `^9` (`eslint-config-next` `16.2.7`) | Linting |

---

## 2. Backend Command Node (`backend/`)

| Technology | Version | Actual Purpose in Project |
| :--- | :--- | :--- |
| **Node.js / Express** | `^4.19.2` | REST API server on port `5001` (129 routes in `api.ts`, 3 in `auth.ts`, `/health`) |
| **TypeScript** | `^5.4.3` | Compiled via `tsc` to `backend/dist/` |
| **Socket.IO** | `^4.7.5` | Real-time room-scoped events (SOS, messages, receipts, evidence, PTT voice chunks) |
| **better-sqlite3** | `^11.8.0` | Embedded synchronous SQLite engine for zero-dependency offline persistence |
| **jsonwebtoken** | `^9.0.2` | HS256 JWT signing/verification (explicit algorithm pinning in `authMiddleware.ts`) |
| **bcryptjs** | `^2.4.3` | PIN/password hashing and verification |
| **helmet** | `^8.3.0` | HTTP security headers |
| **express-rate-limit** | `^8.7.5` | Global `/api` rate limiting and strict `/api/auth/login` throttling |
| **cors** | `^2.8.5` | Origin allowlist supporting loopback, RFC 1918 LAN IPs, Capacitor, Electron, and `*.vercel.app` |
| **dotenv** | `^16.4.5` | Loads `backend/.env` independent of CWD |
| **nodemon / ts-node** | `^3.1.0` / `^10.9.2` | Development hot-reload |

---

## 3. Standalone Citizen App (`safewalk-main/`)

| Technology | Version | Actual Purpose in Project |
| :--- | :--- | :--- |
| **React / React DOM** | `^18.3.1` | Citizen safety mobile/web UI |
| **Vite** | `^5.4.19` | Dev server and production bundle (`dist/`) |
| **TypeScript** | `^5.8.3` | Type safety |
| **React Router DOM** | `^6.30.1` | Client-side routing (8 routes) |
| **Tailwind CSS + shadcn/ui (Radix)** | `^3.4.17` | UI component library |
| **TanStack React Query** | `^5.83.0` | Async state management |
| **Capacitor (Android & iOS)** | `^8.0.2` | Native mobile runtime (`com.safewalk.hero`) + geolocation, motion, filesystem, haptics, network, notifications, keep-awake, speech recognition, TTS, voice recorder, barometer, contacts |
| **Leaflet / React-Leaflet** | `^1.9.4` / `^4.2.1` | Citizen location map |
| **Recharts** | `^2.15.4` | UI charts |
| **@supabase/supabase-js** | `^2.93.3` | Supabase client |
| **Twilio** | `^5.12.0` | Optional Vercel serverless SMS/WhatsApp alert relay (`api/send-alert.ts`) |
| **Vitest + Testing Library** | `^3.2.4` | Unit test runner |

---

## 4. 3D GIS Explorer (`gis-3d-explorer/`)

| Technology | Version | Actual Purpose in Project |
| :--- | :--- | :--- |
| **CesiumJS** | `^1.124.0` | 3D globe, building extrusions, roads, district boundaries, entity fly-to |
| **Vite** | `^6.0.0` | ES module build pipeline |
| **vite-plugin-cesium** | `^1.2.23` | Bundles Cesium workers, widgets, and assets for offline serving under `frontend/public/gis-3d/` |
| **Vanilla JavaScript (ES Modules)** | — | Modular layer, panel, service, and utility scripts |

---

## 5. Cloud, Containers & Tooling

| Technology | Location | Purpose |
| :--- | :--- | :--- |
| **Supabase PostgreSQL** | `supabase/schema.sql`, `migrations/` | Statewide relational store, RLS helper functions, `ingest_safewalk_sos` RPC |
| **Supabase Edge Functions (Deno/TS)** | `supabase/functions/district-sync/index.ts` | Authenticated District Node ↔ State Cloud bidirectional sync endpoint |
| **Docker & Docker Compose** | `Dockerfile`, `docker-compose.yml` | Containerized command node (`5001` API + `3005` web UI) with persistent `/data/hero.db` volume |
| **Vercel** | `frontend/vercel.json`, `safewalk-main/vercel.json` | Optional static web & serverless hosting |
| **concurrently** | Root `package.json` (`^8.2.2`) | Runs `backend` and `frontend` dev servers together via `npm run dev` |

---

## 6. External Data & Tile Providers (Optional Live Network)

| Provider | Used By | Fallback When Offline |
| :--- | :--- | :--- |
| **Open-Meteo Forecast & Flood API** | `frontend/src/services/intelligence/OpenMeteoService.ts` | Graceful timeout/fallback values |
| **RainViewer Public Weather Maps** | `frontend/src/services/intelligence/RainViewerService.ts` | Unavailable indicator when offline |
| **AWS Terrarium Elevation Tiles** | `frontend/src/services/intelligence/TerrariumElevationService.ts` | Static fallback DEM metrics |
| **Esri World Imagery / OSM / Nominatim** | `gis-3d-explorer/` | Pre-bundled local GeoJSON files in `public/gis-3d/data/` |
