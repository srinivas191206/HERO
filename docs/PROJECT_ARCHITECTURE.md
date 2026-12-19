# Project Architecture

This document describes the **actual implemented architecture** of the HERO monorepo, verified directly against the source code.

---

## 1. System Overview

HERO uses a **hub-and-spoke, local-first + cloud-synchronized** architecture composed of five top-level technical subsystems:

1. **Unified Next.js 16 Frontend (`frontend/`)** — Serves all operational command, station, field-officer, and SMS-receiver interfaces via App Router routes. Exports statically to `frontend/out/` for offline HTTP serving, **Electron 42** desktop packaging, **Vercel** hosting, and **Capacitor 8** Android builds (`police` and `receiver` product flavors).
2. **Authoritative Local Backend (`backend/`)** — Express 4 + Socket.IO 4 + `better-sqlite3` Node.js server on port `5001`. Enforces RBAC, organisational scoping, REST APIs (133 total endpoints), real-time rooms, audit logging, and 20-second cloud synchronization.
3. **Standalone Citizen Safety App (`safewalk-main/`)** — React 18 + Vite 5 + Capacitor 8 mobile/web app (`com.safewalk.hero`). Triggers SOS alerts via direct HTTPS and native cellular SMS, plus optional Vercel serverless Twilio/WhatsApp forwarding (`safewalk-main/api/send-alert.ts`).
4. **3D GIS Explorer (`gis-3d-explorer/`)** — Standalone Vite 6 + CesiumJS 1.124 viewer compiled into `frontend/public/gis-3d/` by `scripts/build-gis3d.mjs` and mounted inside `frontend/src/components/shared/Hero3DGisView.tsx` via `<iframe>` `postMessage`.
5. **Supabase State Cloud (`supabase/`)** — PostgreSQL schema (`schema.sql`), seed script (`seed.sql`), SQL migrations, and the `district-sync` Edge Function for statewide visibility, online-only `state_admin` access, and cloud-mediated SOS intake.

```mermaid
flowchart TB
    subgraph Citizen["Citizen Layer"]
        SW["SafeWalk App (safewalk-main)"]
    end

    subgraph Mobile["Android Field & Relay APKs (frontend/android)"]
        RX["HERO Receiver (flavor: receiver, com.ap.police.receiver)"]
        PO["HERO Police (flavor: police, com.ap.police.mesh)"]
    end

    subgraph Web["Unified Portals (frontend/src/app)"]
        ST["/admin (State Portal)"]
        DT["/command (District Portal)"]
        CT["/city/* (City Operations)"]
        PS["/station (Police Station)"]
        GIS3D["/explorer-3d (CesiumJS iframe)"]
    end

    subgraph Node["Local District Command Node (backend/, :5001)"]
        API["Express REST API (133 routes)"]
        SOCK["Socket.IO (SocketManager)"]
        AUTH["authMiddleware + permissions.ts"]
        DB[("SQLite (better-sqlite3)")]
        SYNC["CloudSyncService (20s loop)"]
    end

    subgraph Cloud["State Cloud (supabase/)"]
        PG[("PostgreSQL + RLS helpers")]
        EF["Edge Function: district-sync"]
    end

    SW -- "SMS: HERO-SOS| (offline)" --> RX
    SW -- "HTTPS POST /api/incidents/sos-ping" --> API
    RX -- "POST /api/incidents/sos-ping (LAN)" --> API
    RX -- "Cloud fallback (ingest_safewalk_sos)" --> PG
    PO <-- "Nearby Connections P2P_CLUSTER" --> PO
    PO -- "REST + Socket.IO + /api/sync/incidents" --> API
    ST & DT & CT & PS --> AUTH --> API
    ST -. "cloud mode" .-> PG
    DT & CT & PS & PO <-- "Real-time rooms" --> SOCK
    API --> DB
    SOCK --> DB
    SYNC <-- "HTTPS" --> EF --> PG
    Web --> GIS3D
```

---

## 2. Organisational Hierarchy & Access Control

Defined in [`backend/src/auth/permissions.ts`](../backend/src/auth/permissions.ts) and enforced server-side in [`backend/src/middleware/authMiddleware.ts`](../backend/src/middleware/authMiddleware.ts).

```text
STATE (state_admin)                      — statewide oversight, online-only login
  └── DISTRICT (dispatcher)              — district_id scope
        └── CITY (city_commander,        — district_id + city_id scope
                  city_dispatcher)
              └── POLICE STATION         — police_station_id scope
                    (station_commander)
                    └── TEAM / OFFICER   — user.id + team_id scope
                          (officer)
```

- **Human Roles (6):** `state_admin`, `dispatcher`, `city_commander`, `city_dispatcher`, `station_commander`, `officer`.
- **Permissions (17):** `dashboard:view`, `incidents:view`, `incidents:details`, `incidents:create`, `incidents:verify`, `incidents:manage_status`, `incidents:dispatch`, `incidents:update_progress`, `stations:view`, `stations:manage_resources`, `officers:view_telemetry`, `users:manage`, `evidence:view`, `evidence:verify`, `audit:view`, `admin:manage_hierarchy`, `messages:send`.
- **Authoritative Token Resolution:** `authenticateJWT` verifies HS256 JWTs (`jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })`) and calls `resolveAuthoritativeUser()` to re-query SQLite `users`, `cities`, and `police_stations` so deactivated accounts or reassigned roles cannot use stale claims.
- **Online-Only State Rule:** `POST /api/auth/login` blocks `state_admin` logins (`503`) if `CloudSyncService.checkCloudReachable(true)` fails, while District/City/Station/Officer roles remain usable offline.
- **Gateway Authentication:** `authenticateGatewayOnly` and `authenticateGatewayOrPermission` separate automated SMS-receiver ingestion (`x-hero-gateway-key` + `x-hero-device-id`) from human JWT auth.

---

## 3. Frontend Architecture (`frontend/`)

- **Framework:** Next.js `16.2.7` App Router with `output: 'export'` and `images: { unoptimized: true }` in [`frontend/next.config.ts`](../frontend/next.config.ts).
- **Routing Entry:** [`frontend/src/app/page.tsx`](../frontend/src/app/page.tsx) inspects `Capacitor.isNativePlatform()` and `HeroSmsGateway.getAppProfile()` to send `receiver` APKs to `/receiver`, `police` APKs to `/officer`, unauthenticated users to `/login`, and web/desktop users to `getDefaultRouteForRole(user?.role)`.
- **Portal Routes (18 page routes):**
  - `/` (router), `/login`, `/explorer-3d`
  - `/admin` — State Portal (`components/admin/*`, `services/state/*`, `services/cloud/SupabaseStateClient.ts`)
  - `/command` — District Portal (`components/command/*`, `components/intelligence/*`, `services/district/DistrictPortalService.ts`)
  - `/city`, `/city/sos`, `/city/incidents`, `/city/incidents/[id]`, `/city/dispatch`, `/city/dispatch/resources`, `/city/escalations`, `/city/analytics`, `/city/history`, `/city/map`, `/city/settings` (`components/city/*`, `services/city/CityPortalService.ts`)
  - `/station` — Police Station Workspace (`components/station/*`)
  - `/officer` — Field Officer App (`components/officer/MissionWorkspacePanel.tsx`, `OfflineIncidentReportPanel.tsx`, `services/mesh/PeerRelayService.ts`, `services/mission/MissionOfflineQueue.ts`)
  - `/receiver` — SMS Gateway Console (`components/receiver/*`, `plugins/HeroSmsGatewayPlugin.ts`)
- **State & Client Infrastructure:**
  - `context/AuthContext.tsx` & `context/AppContext.tsx`
  - `services/queue/OfflineDatabase.ts` (Dexie IndexedDB wrapper with in-memory fallback)
  - `services/sync/SyncClient.ts` (scoped cache snapshots + offline sync)
  - `services/communication/CommunicationEngine.ts` + `SocketTransportProvider.ts`
  - `services/priority/PriorityEngine.ts`, `services/evidence/EvidencePipeline.ts`, `services/events/EventBus.ts`, `services/network/autoBackendDiscovery.ts`
- **Desktop Packaging (`frontend/electron.js`):** Spawns `backend/dist/index.js` if port `5001` is free, serves `frontend/out/` on port `3005`, and opens a `BrowserWindow` with `contextIsolation: true` and `nodeIntegration: false`.
- **Android Native Flavors (`frontend/android/app/build.gradle`):**
  - `police` (`com.ap.police.mesh`, v1.6) — Registers `HeroNearbyPeerPlugin.java` (`play-services-nearby:19.3.0`, `Strategy.P2P_CLUSTER`).
  - `receiver` (`com.ap.police.receiver`, v1.0) — Adds `src/receiver/java/com/ap/police/mesh/HeroNotificationScraperService.java` alongside shared SMS receiver/queue/WorkManager classes (`HeroSmsBroadcastReceiver.java`, `HeroSmsPayload.java`, `HeroSosQueueDb.java`, `HeroSmsRelayService.java`, `HeroRelayWorker.java`, `HeroSmsGatewayPlugin.java`).

---

## 4. Backend Architecture (`backend/`)

Entry point [`backend/src/index.ts`](../backend/src/index.ts) constructs Express + HTTP + Socket.IO:

1. Loads `.env` from `backend/.env` or repo root.
2. Initializes SQLite (`initDatabase()` in [`backend/src/config/db.ts`](../backend/src/config/db.ts)).
3. Applies `helmet`, explicit `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CORS allowlist (loopback, RFC 1918 LAN IPs, `*.vercel.app`, Capacitor/Electron origins), `express.json({ limit: '10mb' })`, global rate limiter (`1000/15m` prod, `5000/15m` dev), and strict login rate limiter (`10/15m`).
4. Mounts `/api/auth` ([`backend/src/routes/auth.ts`](../backend/src/routes/auth.ts), 3 routes), `/api` ([`backend/src/routes/api.ts`](../backend/src/routes/api.ts), 129 routes), and `GET /health`.
5. Attaches [`SocketManager`](../backend/src/sockets/socketManager.ts) for real-time scoped rooms (`state_admins`, district dispatchers, district global, city, station, team, user).
6. Starts `CloudSyncService.startAutoSync(20000)` and performs an initial pull if cloud credentials are configured.

### Backend Service Modules (`backend/src/services/`)

| Domain | Files | Responsibility |
| :--- | :--- | :--- |
| Audit | `audit/AuditService.ts` | Persistent audit log writes |
| City & GIS | `city/CityMapService.ts`, `CityGisIntelligenceService.ts`, `geoSpatialMath.ts` | Scoped city maps, static GeoJSON loading/validation, haversine & exposure math |
| Device & Telemetry | `device/DeviceService.ts`, `heartbeat/HeartbeatService.ts`, `receiver/ReceiverTelemetryService.ts` | Device sync, officer GPS heartbeats, receiver health/diagnostics |
| District | `district/DistrictPortalService.ts` | District overview, cross-city coordination, analytics |
| Incident Lifecycle | `incident/EventService.ts`, `IncidentService.ts`, `DispatchService.ts`, `EscalationService.ts`, `AnalyticsService.ts` | Events, incident CRUD/merge/split/offline-upsert, dispatch assignments, escalations, metrics |
| Recommendations | `recommendations/IRecommendationService.ts`, `HeuristicRecommendationService.ts` | Rule/heuristic backup officer & team ranking (no ML) |
| Station | `station/StationDirectoryService.ts`, `StationPortalService.ts` | AP 1,088-station directory lookup & station workspace APIs |
| Sync | `sync/CloudSyncService.ts`, `SyncCoordinatorService.ts` | Local-to-Supabase queue/pull, offline batch sync & conflict receipts |

---

## 5. Database Architecture

### Local SQLite (`backend/src/config/db.ts`)
Core tables initialized via `CREATE TABLE IF NOT EXISTS`:
- **Hierarchy & Auth:** `districts`, `cities`, `teams`, `users`, `police_stations`, `facilities`
- **Operations:** `events`, `incidents`, `dispatch_assignments`, `incident_verifications`, `incident_timeline`, `incident_escalations`, `escalation_attention_decisions`
- **Comms & Evidence:** `messages`, `message_receipts`, `evidence`
- **Telemetry & Receiver:** `gps_logs`, `devices`, `receiver_devices`, `receiver_diagnostic_logs`
- **Settings & Audit:** `city_operational_settings`, `district_operational_settings`, `station_operational_settings`, `audit_logs`
- **Sync:** `sync_meta`, `cloud_sync_queue`, `sync_checkpoints`, `sync_conflicts`, `sync_op_receipts`

*(Hygiene note: `db.ts` contains duplicate `CREATE TABLE IF NOT EXISTS` definitions for `district_operational_settings`, `station_operational_settings`, `receiver_devices`, and `receiver_diagnostic_logs` — safe at runtime, documented in [TESTING_AND_VALIDATION.md](TESTING_AND_VALIDATION.md).)*

### State Cloud PostgreSQL (`supabase/`)
- [`supabase/schema.sql`](../supabase/schema.sql): `districts`, `cities`, `teams`, `users`, `police_stations`, `facilities`, `incidents`, `messages`, `evidence`, `audit_logs`, `events`, `dispatch_assignments`, `incident_verifications`, `incident_timeline`, plus RLS helper functions (`is_state_admin`, `current_hero_*`) and `ingest_safewalk_sos`.
- Migrations: `20261130_prompt15_offline_sync.sql` (`incident_escalations`, `sync_checkpoints`, etc.) and `20261218_r1_offline_incident_receipts.sql` (`message_receipts` + R1 column parity).
- Edge Function: [`supabase/functions/district-sync/index.ts`](../supabase/functions/district-sync/index.ts) (194 lines).

---

## 6. External Integrations

| Service | Location | Status |
| :--- | :--- | :--- |
| **Supabase (PostgreSQL, Auth, Realtime, Edge Fn)** | `backend/src/services/sync/CloudSyncService.ts`, `frontend/src/services/cloud/SupabaseStateClient.ts`, `safewalk-main/src/lib/supabase.ts` | Implemented; optional for offline local node |
| **Open-Meteo Weather & Flood API** | `frontend/src/services/intelligence/OpenMeteoService.ts` | Optional live HTTPS fetch with fallback |
| **RainViewer Radar API** | `frontend/src/services/intelligence/RainViewerService.ts` | Optional live radar tile index |
| **AWS Terrarium Elevation Tiles** | `frontend/src/services/intelligence/TerrariumElevationService.ts` | Optional live DEM fetch with static fallback |
| **Google Nearby Connections (`P2P_CLUSTER`)** | `frontend/android/.../HeroNearbyPeerPlugin.java` | Android-only native plugin (`police` APK) |
| **Twilio / WhatsApp Gateway (SafeWalk optional)** | `safewalk-main/api/send-alert.ts` | Optional Vercel serverless endpoint (requires env keys) |
| **Esri / OSM / Nominatim (3D GIS)** | `gis-3d-explorer/` | Optional online tiles/geocoding with local GeoJSON fallbacks |
