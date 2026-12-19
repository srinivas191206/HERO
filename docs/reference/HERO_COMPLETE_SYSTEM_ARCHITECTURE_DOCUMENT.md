# HERO — COMPLETE SYSTEM ARCHITECTURE DOCUMENT

**Project:** HERO — Hybrid Emergency Response & Operations  
**Repository Root:** `/Users/thaladasrinivas/Downloads/Eluru-police-main`  
**Audit Date:** 2026-12-17  
**Scope:** Evidence-based architectural reconstruction across all seven applications, shared backend, databases, real-time messaging, GIS/mapping, offline synchronization, and security trust boundaries. No source code, configurations, or databases were modified.

---

## 1. Executive Architecture Overview

HERO is a hybrid **local-first + cloud-synchronized** emergency response and incident management platform. Rather than deploying seven separate codebases, HERO is structured around:

- **One Unified Next.js 16 Frontend (`frontend/`)** serving **five** operational UIs via role-gated App Router routes (`/admin`, `/command`, `/city/*`, `/station`, `/officer`, `/receiver`), packaged for Web (Vercel static export), Desktop (Electron 42), and Android (`police` and `receiver` Capacitor 8 APK flavors).
- **One Standalone Citizen Application (`safewalk-main/`)** built with React 18 + Vite + Capacitor 8 (`com.safewalk.hero`) that initiates SOS alerts over two independent delivery transports: **Direct HTTPS** and **Native SMS**.
- **One Shared Node.js/Express/Socket.IO/SQLite Backend (`backend/`, port `5001`)** acting as the authoritative local operational command node, enforcing 6-role RBAC, organizational scoping, unified Event/Incident/Dispatch/Escalation lifecycles, and 20-second bidirectional synchronization with **Supabase State Cloud (`supabase/`)**.
- **One Standalone 3D GIS Viewer (`gis-3d-explorer/`)** compiled to `frontend/public/gis-3d/` and integrated via an `<iframe>` `postMessage` bridge.

---

## 2. Project Context

HERO enforces a five-tier organizational hierarchy:

```text
STATE (state_admin)
  └── DISTRICT (dispatcher)
        └── CITY / OPERATIONAL JURISDICTION (city_commander, city_dispatcher)
              └── POLICE STATION (station_commander)
                    └── TEAM / FIELD OFFICER (officer)
```

Citizen emergencies enter via two paths (`SafeWalk → HTTPS → Backend` and `SafeWalk → SMS/Notification → HERO Receiver → Backend/Supabase`) and converge into the shared `EventService` + `IncidentService` pipeline.

---

## 3. Complete System Inventory

| Component | Type | Location | Entry Point | Primary Responsibility | Communicates With |
|---|---|---|---|---|---|
| **State Portal** | Route module in unified web app | `frontend/src/app/admin/page.tsx` | `/admin` | Statewide oversight, 28-district health, District→State escalations, user/district provisioning | Supabase (`StateCloudService`, `SupabaseStateClient`) or `:5001` (`/api/state/*`) |
| **District Portal** | Route module in unified web app | `frontend/src/app/command/page.tsx` | `/command` | District coordination, City→District escalations, cross-city support, disaster intelligence | Backend `:5001` (`/api/district/*`) + Socket.IO |
| **City Portal** | Multi-page workspace in unified web app | `frontend/src/app/city/*` | `/city` | Local SOS intake, verification, incident merge/split, dispatch, city map/GIS, analytics | Backend `:5001` (`/api/city/*`, `/api/incidents/*`, `/api/dispatch/*`) + Socket.IO |
| **Station Workspace** | Route module in unified web app | `frontend/src/app/station/page.tsx` | `/station` | Station inbox, officer/team management, evidence verification, shift notes | Backend `:5001` (`/api/station/*`) + Socket.IO |
| **HERO Police** | Web route + Android `police` APK flavor | `frontend/src/app/officer/page.tsx` & `frontend/android/` (`police`) | `/officer` | Field mission execution, GPS heartbeats, evidence upload, field comms, offline mission queue | Backend `:5001` (`/api/assignments/*`, `/api/sync/batch`) + Socket.IO |
| **HERO Receiver** | Web route + Android `receiver` APK flavor | `frontend/src/app/receiver/page.tsx` & `frontend/android/` (`receiver`) | `/receiver` | SMS & notification capture, durable SQLite queue, WorkManager relay to `:5001` & Supabase | SafeWalk (SMS), Backend `:5001` (`/api/incidents/sos-ping`), Supabase (`ingest_safewalk_sos`) |
| **SafeWalk** | Standalone React/Vite + Capacitor Android app | `safewalk-main/` | `src/pages/Home.tsx` | Citizen SOS triggers (manual/crash/voice), GPS capture, dual HTTPS + SMS dispatch, 60s audio | Backend `:5001` (HTTPS), HERO Receiver (SMS), Supabase (OTP auth) |
| **Shared Backend** | Node.js + Express + Socket.IO + SQLite | `backend/src/index.ts` | `:5001` | Authoritative local command node, RBAC, unified domain services, cloud sync | All portals, SafeWalk, Receiver, Supabase |
| **3D GIS Explorer** | Standalone Vite + CesiumJS bundle | `gis-3d-explorer/` | `/gis-3d/viewer.html` | 3D terrain/district/station/incident visualization via `postMessage` | Unified frontend (`Hero3DGisView.tsx`) |
| **State Cloud** | Supabase (PostgreSQL + Auth + Realtime + Edge Fn) | `supabase/` | `schema.sql` / `seed.sql` | Statewide persistence, online auth, Receiver cloud fallback, district sync | State Portal, Receiver, Backend `CloudSyncService` |

---

## 4. High-Level Architecture

All inter-portal communication is **backend-mediated** (via `:5001` REST + Socket.IO) or **cloud-mediated** (via Supabase PostgREST + Phoenix WebSockets). There is no direct peer-to-peer portal communication; the only device-to-device out-of-band link is **SafeWalk → HERO Receiver via cellular SMS**.

---

## 5. Application-Wise Architecture

### A. State Portal (`/admin`)
- **Frontend:** `frontend/src/app/admin/page.tsx` + `components/admin/*`.
- **Dual Mode:** In `authMode === 'cloud'` (Vercel / State Cloud), `admin/page.tsx` loads `SupabaseStateClient.fetchStateOperationsSnapshot` + `StateCloudService.fetchCommandSummary`, and subscribes to `SupabaseStateClient.subscribeStateRealtime` (Phoenix WebSocket on `districts`, `incidents`, `users`, `audit_logs`). In local mode, `StatePortalService.ts` calls `/api/state/*`.
- **Gaps:** `fetchEscalationDetail`, `respondToEscalation`, and `updateStateUser` in `StatePortalService.ts` lack `StateCloudService` fallbacks.

### B. District Portal (`/command`)
- **Frontend:** `frontend/src/app/command/page.tsx` + `components/district/*` + `DistrictPortalService.ts`.
- **Scope:** Strictly restricted to `district:<districtId>:global` and `/api/district/*`. Handles City→District escalations, cross-city support notes (`/api/district/incidents/:id/coordinate`), District→State escalations (`POST /api/district/escalations`), and disaster intelligence panels.

### C. City Portal (`/city/*`)
- **Frontend:** `frontend/src/app/city/layout.tsx` (`CityPortalProvider`, `CityPortalShell`) and 10 sub-routes (`/city`, `/sos`, `/incidents`, `/incidents/[id]`, `/dispatch`, `/dispatch/resources`, `/escalations`, `/analytics`, `/history`, `/map`, `/settings`).
- **Backend Services Consumed:** `EventService`, `IncidentService`, `DispatchService`, `EscalationService`, `AnalyticsService`, `CityMapService`, `CityGisIntelligenceService`.

### D. Police Station Workspace (`/station`)
- **Frontend:** `frontend/src/app/station/page.tsx` + `components/station/*`.
- **Coordination:** Receives City/District assignments scoped to `police_station_id`, allows Station Commanders to reassign or monitor officers, verify evidence, and record shift notes. Officers **can** receive direct City assignments (`assignee_type = 'officer'`) without mandatory Station mediation, while Station Commanders still see all assignments targeting their station or station officers.
- **Identified Bug:** `station/page.tsx:325` creates a duplicate `SocketTransportProvider` and line `337` listens for `'message:receive'` instead of `'message:received'`.

### E. HERO Police (`/officer`)
- **Frontend + Native:** `frontend/src/app/officer/page.tsx` + `MissionOfflineQueue.ts` + `AppContext.tsx` (3s GPS heartbeat) wrapped in Capacitor `police` flavor (`com.ap.police.mesh`).
- **Authoritative State:** Backend `dispatch_assignments` is authoritative. Local `MissionOfflineQueue` stores queued status updates (`acknowledged`, `en_route`, `on_scene`, `assistance_provided`, `unable_to_locate`, `completed`, `unavailable`) in `localStorage` and flushes via `/api/assignments/:id/status` or `/api/sync/batch`, honoring `409 Conflict` rejections when an assignment was cancelled/reassigned concurrently.

### F. SafeWalk (`safewalk-main`)
- **Flow:** `Home.tsx` handles manual panic, 3.5G crash (`@capacitor/motion`), and voice (`@capacitor-community/speech-recognition`) triggers → 10s `CountdownModal` → generates `alertId = crypto.randomUUID()` and `idempotencyKey = sw_<alertId>_<status>_<unix>_<tag>` → records 60s `.wav` audio (`Directory.Data`) → sends human SMS to >=2 personal contacts + `HERO-SOS|` SMS (`<=160` chars) to gateway number via `SosService.java` (`SmsManager`) → sends HTTPS `POST /api/incidents/sos-ping` (or queues in `localStorage` `guardian_mode_offline_queue`). Runs a 30s tracking loop (`TRACKING_INTERVAL_MS = 30000`) while active.

### G. HERO Receiver (`/receiver`)
- **Bridge Role:** Technical communication bridge only (never creates incidents independently).
- **Capture:** `HeroSmsBroadcastReceiver.java` (`SMS_RECEIVED`, priority `999`) + `HeroNotificationScraperService.java` (`NotificationListenerService` + `content://sms/inbox` fallback) parse via `HeroSmsPayload.java` and persist to SQLite `hero_sms_gateway.db` (`sos_relay_queue` + `sms_inbox_alerts`).
- **Relay:** `HeroSmsRelayService` (Foreground Service `dataSync`) + `HeroRelayWorker` (WorkManager) drain the queue in parallel to LAN `:5001/api/incidents/sos-ping` (`1.5s` connect timeout) and Supabase State Cloud (`/rest/v1/incidents` or `/rest/v1/rpc/ingest_safewalk_sos`).

---

## 6. Organisational Hierarchy & Access Architecture

- **Human Roles (6):** `state_admin`, `dispatcher`, `city_commander`, `city_dispatcher`, `station_commander`, `officer` (`backend/src/auth/permissions.ts`).
- **Authoritative Resolution:** `authenticateJWT` in `authMiddleware.ts` verifies HS256 JWT (or Supabase Auth token via `/auth/v1/user` with 60s SHA-256 cache), then **re-queries SQLite `users`** (`resolveAuthoritativeUser`) to enforce `account_active === 1` and overwrite any stale JWT role/scope claims with DB values.
- **Gateway Auth:** `authenticateGatewayOnly` and `authenticateGatewayOrPermission` validate `x-hero-gateway-key` + `x-hero-device-id` separately from human JWTs.

### Role & Permission Matrix (Summary)

| Role | Scope | Incidents & Dispatch | Escalations | Admin / Users |
|---|---|---|---|---|
| `state_admin` | Statewide | Read-only oversight, route district (online) | Respond/resolve District→State | Provision districts & all 6 roles |
| `dispatcher` | `district_id` | Read/coordinate district, create District→State | Respond City→District, submit State | Manage district/city/station/officer |
| `city_commander` | `district_id` + `city_id` | Full local intake, verify, merge, dispatch | Submit City→District | Manage city/station/officer + settings |
| `city_dispatcher` | `district_id` + `city_id` | Intake, verify, dispatch | Submit City→District | Read-only users/settings |
| `station_commander` | `police_station_id` | Station incidents, assign/update station units | View station escalations | Manage station officers + settings |
| `officer` | `user.id` + `team_id` | View/progress own assignments, upload evidence, SOS | None | Self telemetry only |

---

## 7. Backend Architecture

Request pipeline in `backend/src/index.ts` → `routes/api.ts`:
```text
Client Request
  → helmet + custom security headers + cors + express.json(10mb) + rateLimiter
  → authenticateJWT / authenticateGatewayOrPermission
  → resolveAuthoritativeUser (SQLite users + active city/station check)
  → requirePermission(...) + resolveRequestScope(...)
  → Domain Service (EventService / IncidentService / DispatchService / EscalationService / etc.)
  → better-sqlite3 WAL (eluru.db) + cloud_sync_queue + AuditService
  → HTTP JSON Response + SocketManager.emitScopedEvent(...)
```

---

## 8. Domain and Data Architecture

1. **Event (`events` table):** Immutable/correlated intake record representing a single raw signal (`safewalk_app`, `hero_receiver`, `sms_gateway`, `citizen_call`, `officer_sos`). Tracks `idempotency_key`, `delivery_status`, `correlation_status`, and `incident_id`.
2. **Incident (`incidents` table):** Operational case record owning `lifecycle_state` (`received`, `unverified`, `pending_verification`, `confirmed`, `triaged`, `assigned_to_city`, `assigned_to_station`, `dispatched`, `on_scene`, `resolved`, `closed`, `unable_to_verify`, `accidental_cancelled`), `urgency`, `confidence`, `district_id`, `city_id`, `police_station_id`, and `merged_into_incident_id`. Multiple Events can link to one Incident; merging incidents preserves source records via `merged_into_incident_id`.
3. **Dispatch Assignment (`dispatch_assignments` table):** Authoritative unit tasking record (`pending` → `assigned` → `acknowledged` → `en_route` → `on_scene` → `assistance_provided` / `unable_to_locate` / `completed` / `unavailable` / `cancelled`). Completing an assignment **never** auto-closes the parent Incident.
4. **Escalation (`incident_escalations` table):** Coordination record (`city`→`district`, `district`→`state`) preserving incident ownership at the originating level (`submitted` → `acknowledged` → `under_review` → `additional_info_requested` → `assistance_approved`/`assistance_declined`/`assistance_provided` → `resolved` → `closed`).

---

## 9. Database & Cloud Architecture

- **Authoritative Local Store:** SQLite WAL (`backend/eluru.db` or Electron `userData/hero-district.db`), 26 tables, `PRAGMA foreign_keys = ON`.
- **State Cloud Store:** Supabase PostgreSQL (`supabase/schema.sql`, `seed.sql`, `migrations/20261130_prompt15_offline_sync.sql`), 14 core tables + 2 migration tables, RLS enabled on all tables, private `hero-evidence` Storage bucket.
- **Sync Bridge:** `CloudSyncService` pushes `cloud_sync_queue` items every 20s to Supabase Edge Function `district-sync` and pulls cloud updates back to SQLite.
- **Device Local Stores:** Receiver uses native Android SQLite (`hero_sms_gateway.db` v6); Web/Police use Dexie (`eluru_offline_db` v1) + `localStorage` (`SyncClient`, `MissionOfflineQueue`); SafeWalk uses `localStorage` (`guardian_mode_offline_queue`).

---

## 10. GIS, Mapping, Offline-First & Failure Resilience

- **City Map (`GET /api/city/map`):** `CityMapService` enforces strict jurisdiction scoping, separates Event vs Incident vs Telemetry markers, flags stale telemetry, and preserves unmapped/GPS-less records without fabricating coordinates.
- **Advanced GIS (`GET /api/city/gis/intelligence`):** `CityGisIntelligenceService` serves static GeoJSON hazard/environmental layers, suppresses concentration grids with `<3` samples, and attaches provenance metadata.
- **Routing (`offlineMapUtils.ts`):** Online OSRM → `localStorage` route cache (`hero_cached_rescue_routes_v2`) → offline Haversine bearing vector. `RealLeafletMap.tsx` keeps route focus inside HERO (`Focus Route on HERO Map`).

### Failure & Recovery Matrix

| Failure Scenario | Detecting Component | Data Retained? | Retry & Recovery | Known Limitation |
|---|---|---|---|---|
| **Citizen offline during SOS** | SafeWalk `Home.tsx` | Yes (`localStorage` + SMS sent via cellular) | 6s HTTP retry loop (`4s–180s` + jitter) + SMS to Receiver | 30s periodic pings do not enqueue to `useOfflineQueue`; WebView timers throttle when screen locked |
| **LAN `:5001` unreachable for Receiver** | `HeroSmsRelayService.java` | Yes (`hero_sms_gateway.db` SQLite) | `1.5s` LAN timeout; parallel Supabase RPC (`ingest_safewalk_sos`) + WorkManager `15s–300s` backoff | Permanent fail after 12 retries or HTTP 409 |
| **Duplicate HTTPS + SMS delivery** | `EventService` / `IncidentService` / `ingest_safewalk_sos` | Yes | Deduplicated by `idempotency_key`; conflicting payload rejected with HTTP `409` | — |
| **Socket.IO disconnect** | `SocketTransportProvider` / Portals | Yes (`SyncClient` / `MissionOfflineQueue`) | Infinite Socket.IO reconnect + REST recovery on reconnect/refresh | `station/page.tsx` has `'message:receive'` vs `'message:received'` typo |
| **Concurrent assignment edit** | `DispatchService` | Yes (authoritative DB preserved) | Optimistic concurrency check returns `409 Conflict` | Client surfaces conflict for manual refresh |

---

## 11. Complete Mermaid Diagram Set (14 Required Diagrams)

### 1. Complete HERO System Architecture
```mermaid
flowchart TB
  SW["SafeWalk Citizen App (React 18 + Capacitor 8)"]
  RX["HERO Receiver APK (SQLite + WorkManager)"]
  BE["Shared Backend (:5001 Express + Socket.IO + SQLite WAL)"]
  SB["Supabase State Cloud (PostgreSQL + RLS + Realtime + Edge Fn)"]
  GIS["3D GIS Explorer (CesiumJS iframe)"]
  subgraph WebDesktop["Unified Next.js 16 Portal (Web / Electron 42 / Police APK)"]
    ST["State HQ (/admin)"]
    DI["District (/command)"]
    CT["City (/city/*)"]
    PS["Station (/station)"]
    OF["Officer (/officer)"]
  end

  SW -->|HTTPS sos-ping| BE
  SW -->|Native SMS| RX
  RX -->|LAN / USB sos-ping| BE
  RX -->|Cloud RPC Fallback| SB
  BE <-->|CloudSyncService 20s| SB
  ST <-->|StateCloudService / WS| SB
  DI & CT & PS & OF <-->|REST + Socket.IO| BE
  WebDesktop <-->|postMessage| GIS
```

### 2. Organisational Hierarchy
```mermaid
flowchart TD
  S["STATE HQ (state_admin)"] --> D["DISTRICT (dispatcher)"]
  D --> C1["CITY JURISDICTION (city_commander / city_dispatcher)"]
  D --> C2["CAMPUS JURISDICTION (Aditya University)"]
  C1 --> PS1["POLICE STATION (station_commander)"]
  C2 --> PS2["CAMPUS WORKSPACE (ps_kkd_aditya_hackathon)"]
  PS1 --> T["TEAM (teams)"]
  T --> O["FIELD OFFICER (officer)"]
  PS1 --> O
```

### 3. Application Deployment Architecture
```mermaid
flowchart LR
  V["Vercel Static Hosting"] -->|Serves Next.js out/| WEB["Browser Portals (/admin, /command, /city, /station)"]
  V2["Vercel / Vite Dist"] -->|Serves SafeWalk| SWWEB["SafeWalk Web"]
  EL["macOS Electron App (HEROCommandCenter.app)"] -->|Serves out/ :3005 + spawns :5001| DESK["Offline Desktop Terminal + hero-district.db"]
  AND1["Gradle policeDebug APK (com.ap.police.mesh)"] -->|Capacitor 8| PH1["Officer Android Phone (/officer)"]
  AND2["Gradle receiverDebug APK (com.ap.police.receiver)"] -->|Capacitor 8| PH2["Receiver Android Phone (/receiver)"]
  AND3["SafeWalk Gradle APK (com.safewalk.hero)"] -->|Capacitor 8| PH3["Citizen Android Phone"]
```

### 4. Backend Component Architecture
```mermaid
flowchart LR
  REQ["HTTP / Socket.IO Client"] --> MW["Helmet + CORS + RateLimit + authMiddleware"]
  MW --> RBAC["permissions.ts (6 Roles, 17 Perms, Scope)"]
  RBAC --> SVC["Domain Services (Event, Incident, Dispatch, Escalation, Analytics, CityMap, Sync)"]
  SVC --> DB["better-sqlite3 WAL (26 Tables)"]
  SVC --> AUD["AuditService"]
  SVC --> IO["SocketManager (Scoped Rooms)"]
  DB <--> CS["CloudSyncService -> Supabase district-sync"]
```

### 5. Database ER Diagram
```mermaid
erDiagram
  districts ||--o{ cities : "has"
  districts ||--o{ police_stations : "contains"
  cities ||--o{ police_stations : "maps_optional"
  districts ||--o{ teams : "has"
  districts ||--o{ users : "belongs_to"
  cities ||--o{ users : "scoped_optional"
  police_stations ||--o{ users : "stationed_at"
  teams ||--o{ users : "member_of"
  incidents ||--o{ events : "correlates"
  incidents ||--o{ dispatch_assignments : "dispatches"
  incidents ||--o{ incident_verifications : "verifies"
  incidents ||--o{ incident_timeline : "logs"
  incidents ||--o{ incident_escalations : "escalates"
  incidents ||--o{ evidence : "attaches"
  users ||--o{ audit_logs : "performs"
  users ||--o{ gps_logs : "emits"
```

### 6. SafeWalk Direct SOS Sequence
```mermaid
sequenceDiagram
  actor Citizen
  participant SW as SafeWalk (Home.tsx)
  participant API as Backend /api/incidents/sos-ping
  participant ES as EventService & IncidentService
  participant City as City Portal (/city)

  Citizen->>SW: Press SOS / Crash (3.5G) / Voice Trigger
  SW->>SW: 10s Countdown -> UUID alertId + idempotencyKey + GPS
  SW->>API: POST sos-ping (x-hero-gateway-key)
  alt Online & Backend Reachable
    API->>ES: ingestEvent() + upsertSafeWalkSosPing()
    ES-->>City: Socket.IO sos:received / incident:updated
    API-->>SW: 200 OK { acknowledged: true, incidentId }
  else Offline / Network Failure
    SW->>SW: Store in localStorage guardian_mode_offline_queue
    loop Every 6s while online (4s-180s backoff + jitter)
      SW->>API: Retry with same alertId & idempotencyKey
    end
  end
```

### 7. Receiver SOS Sequence
```mermaid
sequenceDiagram
  participant SW as SafeWalk (SosService.java)
  participant CAP as HeroSmsBroadcastReceiver / NotificationScraper
  participant QDB as HeroSosQueueDb (SQLite)
  participant RELAY as HeroSmsRelayService + HeroRelayWorker
  participant BE as Backend (:5001)
  participant SB as Supabase ingest_safewalk_sos

  SW->>CAP: SMS HERO-SOS|alertId|lat|lng|trigger|phone|ts
  CAP->>QDB: captureAndEnqueue() (idempotency_key unique)
  RELAY->>QDB: getPendingBatch(25)
  par Parallel Relay
    RELAY->>BE: POST /api/incidents/sos-ping (1.5s connect timeout)
  and
    RELAY->>SB: POST /rest/v1/rpc/ingest_safewalk_sos
  end
  RELAY->>QDB: markQueueItemForwarded() on ack (else exponential backoff 15s-300s)
```

### 8. City Dispatch and Field Execution Sequence
```mermaid
sequenceDiagram
  participant City as City Portal (/city/dispatch)
  participant BE as DispatchService (:5001)
  participant IO as SocketManager
  participant Stn as Station (/station)
  participant Off as HERO Police (/officer)

  City->>BE: POST /api/incidents/:id/dispatch (station/team/officer)
  BE->>IO: Emit assignment:created -> city, station, user rooms
  IO-->>Stn: Assignment in Station Inbox
  IO-->>Off: Mission in Officer Inbox
  Off->>BE: POST /api/assignments/:id/status (acknowledged -> en_route -> on_scene -> completed)
  BE->>IO: Emit assignment:updated + incident:updated
  Note over City,Off: Completing assignment does NOT auto-close parent Incident
```

### 9. City-to-District-to-State Escalation Sequence
```mermaid
sequenceDiagram
  participant City as City Portal (/city/escalations)
  participant ESC as EscalationService (:5001)
  participant Dist as District Portal (/command)
  participant State as State Portal (/admin)

  City->>ESC: POST /api/city/escalations (authorityLevel: district)
  ESC-->>Dist: Socket.IO escalation:created (ownership stays with City)
  Dist->>ESC: POST /api/escalations/:id/respond (acknowledge / provide_assistance)
  Dist->>ESC: POST /api/district/escalations (authorityLevel: state)
  ESC-->>State: State Escalations queue
  State->>ESC: POST /api/escalations/:id/respond
```

### 10. Socket.IO Communication Architecture
```mermaid
flowchart LR
  CLI["Socket.IO Client (Auth Token)"] -->|io.use() JWT + DB hydration| SM["SocketManager"]
  SM --> R1["state_admins"]
  SM --> R2["district:&lt;id&gt;:global / :dispatchers"]
  SM --> R3["city:&lt;id&gt;"]
  SM --> R4["station:&lt;id&gt;"]
  SM --> R5["district:&lt;id&gt;:team:&lt;id&gt;"]
  SM --> R6["user:&lt;id&gt;"]
```

### 11. Offline-First Architecture
```mermaid
flowchart TB
  SWQ["SafeWalk localStorage Queue"] --> BE
  POLQ["Police MissionOfflineQueue + Dexie"] --> BE
  RXQ["Receiver SQLite hero_sms_gateway.db"] --> BE
  RXQ --> SB
  BE["Local Backend (:5001) SQLite WAL + cloud_sync_queue"] <--> SB["Supabase State Cloud"]
```

### 12. Synchronisation and Recovery Sequence
```mermaid
sequenceDiagram
  participant Dev as Offline Client (Police / Portal)
  participant Sync as SyncCoordinatorService (/api/sync/batch)
  participant DB as SQLite (sync_op_receipts / sync_conflicts)
  participant CS as CloudSyncService

  Dev->>Sync: POST /api/sync/batch (operationId, baseVersion, idempotencyKey)
  alt Duplicate operationId / idempotencyKey
    Sync-->>Dev: Return cached receipt (no duplicate write)
  else Version mismatch
    Sync->>DB: Record in sync_conflicts
    Sync-->>Dev: Conflict status for user resolution
  else Valid mutation
    Sync->>DB: Apply mutation + enqueue cloud_sync_queue
    Sync-->>Dev: Server ack + checkpoint
    CS->>DB: Push to Supabase district-sync (20s loop)
  end
```

### 13. GIS and Mapping Architecture
```mermaid
flowchart LR
  OPS["Incidents + Events + Stations + Facilities + Telemetry"] --> CMS["CityMapService (/api/city/map)"]
  GEO["APSAC GeoJSON + Hazard Layers"] --> GIS["CityGisIntelligenceService (/api/city/gis/intelligence)"]
  CMS & GIS --> MAP["Leaflet (RealLeafletMap / CityOperationalMapCanvas)"]
  TILES["OSM / ArcGIS / OpenTopo"] --> CACHE["Cache Storage (hero-offline-map-tiles-v1)"] --> MAP
  OSRM["OSRM Router"] --> RCACHE["localStorage Route Cache / Offline Bearing Vector"] --> MAP
  MAP -.->|postMessage| CES["Cesium 3D Explorer (/gis-3d/viewer.html)"]
```

### 14. Security Trust-Boundary Architecture
```mermaid
flowchart LR
  subgraph Untrusted["Device / Public Boundaries"]
    CIT["Citizen Device (SafeWalk)"]
    REC["Receiver Device (SMS/Notif)"]
    FLD["Officer Device (Capacitor)"]
  end
  subgraph AuthGates["Server Trust Boundaries"]
    GW["x-hero-gateway-key + x-hero-device-id"]
    JWT["HS256 JWT / Supabase JWT + DB Active Check"]
    RBAC["6-Role RBAC + Scope Isolation"]
    RLS["Supabase RLS + SECURITY DEFINER RPC"]
  end

  CIT & REC -->|SOS intake only| GW
  FLD -->|Human operations| JWT --> RBAC
  RBAC --> SQL["SQLite WAL"]
  JWT --> RLS
```

---

## 12. Architecture Findings & Gaps

| ID | Severity | Component | Evidence & Description | Operational Impact | Recommendation |
|---|---|---|---|---|---|
| **ARCH-01** | **High** | `backend/src/index.ts` | CORS `methods` allows `GET, POST, PUT, DELETE` but omits `PATCH`, while `api.ts` exposes `PATCH` routes (`/city/settings`, `/city/users/:id`, `/state/users/:id`, `/district/*`, `/station/*`). | Cross-origin browser `PATCH` requests fail CORS preflight. | Add `PATCH` to CORS `methods` in `backend/src/index.ts`. |
| **ARCH-02** | **High** | `backend/src/sockets/socketManager.ts` | `evidence:send` (`lines 609–646`) does not enforce the 5 MB limit or magic-byte MIME validation enforced by HTTP `POST /api/evidence` (`api.ts:1866–1887`). | Unvalidated/oversized base64 blobs could be sent over Socket.IO. | Reuse the HTTP evidence size and magic-byte validator inside `socketManager.ts`. |
| **ARCH-03** | **High** | `supabase/schema.sql` | `ingest_safewalk_sos` (`line 680`) checks `p_gateway_key` against a hardcoded dev key literal; `schema.sql` vs SQLite has table drift (`incident_escalations` only in `20261130` migration without non-admin scoped policies). | Production gateway key rotation requires SQL update; non-admin Supabase escalation reads are blocked. | Store gateway secret in Vault/config and align migration RLS policies. |
| **ARCH-04** | **Medium** | `frontend/src/app/station/page.tsx` | Subscribes to `'message:receive'` (`line 337`) instead of `'message:received'` (`SocketTransportProvider.ts:147`) and creates a duplicate `SocketTransportProvider` (`line 325`). | Station Workspace misses real-time inbound message UI refreshes. | Fix event name to `'message:received'` and reuse `AuthContext`'s socket provider. |
| **ARCH-05** | **Medium** | `frontend/src/services/state/StatePortalService.ts` | `fetchEscalationDetail`, `respondToEscalation`, and `updateStateUser` have no `StateCloudService` fallback when running on Vercel without `:5001`. | State Admin escalation responses and user edits fail on Vercel-only deployments. | Add `StateCloudService` implementations or Supabase RPCs for those actions. |
| **ARCH-06** | **Medium** | `safewalk-main/src/pages/Home.tsx` & `ios/` | 30s periodic HTTP pings do not enqueue to `useOfflineQueue` on failure; WebView JS timers pause under Android screen lock; `Settings.tsx` toggles are unpersisted; `ios/` lacks `Info.plist` usage strings and `SosSms` plugin. | Periodic location pings during brief drops rely solely on SMS; Android background tracking stops if WebView suspends; iOS build is non-functional for SOS. | Persist settings, enqueue failed periodic pings, and implement native iOS/background tracking if targeting iOS/background. |
| **ARCH-07** | **Low** | `frontend/package.json` & `next.config.ts` | `electron:package` omits `--extra-resource` for `../backend/dist`; `output: 'export'` pre-renders only `/city/incidents/placeholder`. | Electron packaging requires manual resource copy; hard browser refresh on `/city/incidents/<id>` 404s. | Bundle backend resources in package script and keep client-side routing for incident detail. |
| **ARCH-08** | **Low** | `backend/src/config/db.ts` | Duplicate `CREATE TABLE IF NOT EXISTS` statements for `district_operational_settings`, `station_operational_settings`, `receiver_devices`, `receiver_diagnostic_logs`. | Maintenance confusion (harmless at runtime due to `IF NOT EXISTS`). | Deduplicate table DDL blocks in `db.ts`. |

---

## 13. Current Architecture Readiness & Verification Status

- **Verified by code inspection:** Unified Next.js 16 portal architecture, Express/Socket.IO/SQLite backend, 6-role RBAC & authoritative DB hydration, Event/Incident/Dispatch/Escalation domain separation, SafeWalk dual HTTPS+SMS delivery, Receiver SQLite+WorkManager parallel relay, Leaflet/OSRM/Cesium GIS integration, and Electron desktop runtime.
- **Not verified in this read-only audit:** Execution of `backend` `node:test` suites, `safewalk-main` `vitest` suite, `npm audit`, and iOS device builds (`ios/` is incomplete).
