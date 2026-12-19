# HERO — Hybrid Emergency Response & Operations

> **Offline-first, multi-tier police emergency response, citizen SOS relay, and disaster-intelligence platform built for resilient operation across Andhra Pradesh (28 districts, 1,088 police stations).**

This repository contains the complete, working **HERO** monorepo: unified multi-portal web/desktop/mobile command apps, an Express/Socket.IO/SQLite local command node, a standalone citizen safety app (**SafeWalk**), a CesiumJS **3D GIS Explorer**, and a **Supabase** state-cloud sync schema and Edge Function.

---

## Problem Statement

Emergency response and policing systems depend heavily on continuous cellular and internet connectivity. During severe weather events (cyclones, floods, landslides), network blackouts, or remote-area emergencies:

- Citizens may lose data connectivity when triggering an SOS alert.
- Field officers lose live coordination with police stations and district control rooms.
- District command centers cannot rely solely on cloud-hosted databases or dashboards.
- Fragmented tools across citizen reporting, station dispatch, and statewide oversight delay verification and escalation.

## Proposed Solution

**HERO** implements a **local-first, cloud-synchronized** multi-tier architecture:

1. **Five-Tier Organisational Hierarchy:** State (`state_admin`) → District (`dispatcher`) → City/Jurisdiction (`city_commander`, `city_dispatcher`) → Police Station (`station_commander`) → Team/Field Officer (`officer`).
2. **Dual-Path Citizen SOS Intake (`SafeWalk`):** Sends alerts simultaneously over **HTTPS** (`POST /api/incidents/sos-ping`) and **cellular SMS** (`HERO-SOS|` payload) via a dedicated **HERO Receiver** Android relay app, plus offline queuing when neither is available.
3. **Offline Local Command Node (`backend/`):** Runs on a district laptop/mini-PC (`:5001`) using SQLite (`better-sqlite3`), Socket.IO, and local static web serving (`scripts/serve-offline.js` or Electron desktop shell) so District, City, Station, and Officer operations continue without internet.
4. **Device-to-Device Peer Relay (R1):** Android `HERO Police` field app integrates Google Nearby Connections (`Strategy.P2P_CLUSTER`, Wi-Fi Direct + Bluetooth/BLE) for offline incident reports (with compressed photos), chat messages, and delivered/read receipts with deterministic ID-based deduplication on sync.
5. **Cloud State Sync (`supabase/`):** Bidirectional 20-second sync (`CloudSyncService`) between local District Nodes and Supabase PostgreSQL/Edge Functions whenever internet connectivity is available.
6. **Integrated 2D & 3D GIS + Disaster Intelligence:** Leaflet tactical maps, a standalone CesiumJS 3D explorer embedded via `<iframe>` `postMessage`, and six disaster-intelligence modules combining optional live APIs (Open-Meteo, RainViewer, AWS Terrarium) with clearly labeled simulation/scenario controls and static reference GeoJSON.

---

## Project Objectives

- Maintain uninterrupted local command, dispatch, and field-officer operations during internet outages.
- Capture and ingest citizen SOS alerts via both IP networks and SMS relay with idempotent deduplication.
- Enforce strict server-side RBAC and organisational scope isolation across all six human roles plus gateway device auth.
- Preserve auditability through immutable timelines, audit logs, and offline-to-cloud sync conflict tracking.
- Support cross-platform delivery from a unified codebase (Web static export, macOS/Windows Electron desktop, Android APKs).

---

## Technology Stack (Summary)

| Layer | Technologies |
| :--- | :--- |
| **Unified Frontend (`frontend/`)** | Next.js `16.2.7` (`output: 'export'`), React `19.2.4`, TypeScript `5`, Tailwind CSS `4`, Leaflet `1.9.4`, Socket.IO Client `4.8.3`, Dexie `4.4.3`, Lucide React |
| **Desktop & Mobile Shells** | Electron `42.4.1` (`frontend/electron.js`), Capacitor `8.4.0` (`police` & `receiver` Android flavors; Nearby Connections `19.3.0`, WorkManager `2.9.1`) |
| **Backend Command Node (`backend/`)** | Node.js, Express `4.19.2`, TypeScript `5.4.3`, Socket.IO `4.7.5`, SQLite (`better-sqlite3` `11.8.0`), Helmet `8.3.0`, `express-rate-limit` `8.7.5`, `bcryptjs`, `jsonwebtoken` (HS256) |
| **Citizen App (`safewalk-main/`)** | React `18.3.1`, Vite `5.4.19`, TypeScript `5.8.3`, Tailwind CSS `3.4.17`, shadcn/ui, Capacitor `8.0.2`, Leaflet, Recharts, Supabase JS, optional Vercel Twilio/WhatsApp endpoint |
| **3D GIS Explorer (`gis-3d-explorer/`)** | Vite `6.0.0`, CesiumJS `1.124.0`, `vite-plugin-cesium` `1.2.23`, OpenStreetMap GeoJSON datasets |
| **State Cloud (`supabase/`)** | PostgreSQL (`schema.sql` + migrations), Row-Level Security helper functions, Supabase Edge Function (`district-sync`) |

For full dependency details and justifications, see [docs/TECHNOLOGY_STACK.md](docs/TECHNOLOGY_STACK.md).

---

## Key Implemented Capabilities

- **Multi-portal Role-Gated Web & Desktop UI:** `/admin` (State), `/command` (District), `/city/*` (City Operations), `/station` (Police Station), `/officer` (Field Officer), `/receiver` (SMS Gateway), `/explorer-3d` (3D GIS).
- **Server-Side RBAC & Scope Enforcement:** 6 human roles, 17 granular permissions (`backend/src/auth/permissions.ts`), authoritative SQLite user re-hydration on every request (`authMiddleware.ts`), separate gateway API key auth.
- **Unified Event → Incident → Dispatch → Escalation Pipeline:** 129 REST routes in `backend/src/routes/api.ts`, 3 auth routes in `backend/src/routes/auth.ts`, `GET /health`, and real-time Socket.IO rooms.
- **Offline Incident Reporting & Peer Relay (R1):** Local queue (`hero_offline_incidents_v1`), compressed photo capture, Google Nearby Connections chunked relay (`HeroNearbyPeerPlugin.java`), client-ID merge (`POST /api/sync/incidents`), and `queued` → `delivered` → `read` message receipts.
- **Dual-Path Citizen SOS:** `SafeWalk` panic button, crash/voice triggers, countdown cancel modal, audio recording, HTTPS ping + `HERO-SOS|` SMS dispatch, and `HERO Receiver` Android SMS BroadcastReceiver + NotificationListener + WorkManager relay.
- **Heuristic Dispatch Recommendations:** Haversine distance + active workload + availability scoring (`HeuristicRecommendationService.ts`). *(Heuristic, not ML.)*
- **Disaster Intelligence Suite:** 6 modules (`dam_break`, `flash_flood`, `heatwave`, `rainfall_ews`, `urban_flood`, `landslide`) mixing optional live Open-Meteo / RainViewer / AWS Terrarium calls with simulated scenario controls and static fallback data.
- **Prebuilt Android APKs:** Tracked in `apks/` (`HERO_Police_v1.6.apk`, `HERO_Receiver_v1.0.apk`, `SafeWalk_HERO.apk`).

---

## High-Level Architecture

```text
  ┌───────────────────┐       SMS (HERO-SOS|)       ┌─────────────────────┐
  │   SafeWalk App    │ ──────────────────────────► │   HERO Receiver     │
  │  (safewalk-main)  │                             │  (Android flavor)   │
  └─────────┬─────────┘                             └──────────┬──────────┘
            │ HTTPS POST /api/incidents/sos-ping               │ LAN HTTP / Cloud RPC
            ▼                                                  ▼
  ┌───────────────────────────────────────────────────────────────────────┐
  │         HERO Backend Command Node (backend/, Express :5001)           │
  │   REST (133 endpoints) • Socket.IO • RBAC • SQLite (better-sqlite3)   │
  └───▲───────────────────▲────────────────────────▲──────────────────▲───┘
      │ REST + Socket.IO  │ REST + Socket.IO       │ Nearby P2P sync  │ 20s Cloud Sync
      ▼                   ▼                        ▼                  ▼
  Web / Electron     Station & City          HERO Police        Supabase Cloud
  /admin, /command   /station, /city/*       (/officer APK)     (PostgreSQL +
  /explorer-3d       (frontend/)             + Peer Relay       district-sync Fn)
```

See [docs/PROJECT_ARCHITECTURE.md](docs/PROJECT_ARCHITECTURE.md) and [docs/DATA_FLOW.md](docs/DATA_FLOW.md) for complete diagrams and traceability.

---

## Main Entry Points

| Component | Entry Point |
| :--- | :--- |
| Backend Server | [`backend/src/index.ts`](backend/src/index.ts) (compiled: `backend/dist/index.js`) |
| Unified Frontend | [`frontend/src/app/page.tsx`](frontend/src/app/page.tsx) (static export: `frontend/out/`) |
| Desktop Shell (Electron) | [`frontend/electron.js`](frontend/electron.js) |
| Offline Web Static Server | [`scripts/serve-offline.js`](scripts/serve-offline.js) |
| Offline Launchers | [`start_hero_offline.command`](start_hero_offline.command) (macOS), [`start_hero_offline.bat`](start_hero_offline.bat) (Windows) |
| SafeWalk Citizen App | [`safewalk-main/src/main.tsx`](safewalk-main/src/main.tsx) → [`safewalk-main/src/App.tsx`](safewalk-main/src/App.tsx) |
| 3D GIS Explorer | [`gis-3d-explorer/src/main.js`](gis-3d-explorer/src/main.js) (published to `frontend/public/gis-3d/`) |
| Supabase Edge Function | [`supabase/functions/district-sync/index.ts`](supabase/functions/district-sync/index.ts) |

---

## Quick Start

### 1. Install Dependencies
```bash
npm run install:all
# Optional standalone subprojects:
npm install --prefix gis-3d-explorer
npm install --prefix safewalk-main
```

### 2. Run Development Servers (Backend `:5001` + Frontend `:3005`)
```bash
npm run dev
```

### 3. Build All Core Packages
```bash
npm run build:all
```

### 4. Run Offline Command Node (After Building)
- **macOS:** `./start_hero_offline.command`
- **Windows:** `start_hero_offline.bat`
- **Electron Desktop:** `npm run electron:start --prefix frontend`

See [docs/SETUP_AND_EXECUTION.md](docs/SETUP_AND_EXECUTION.md) for environment variable names, SafeWalk/GIS commands, and deployment steps.

---

## Documentation Index

| Document | Purpose |
| :--- | :--- |
| [docs/PROJECT_ARCHITECTURE.md](docs/PROJECT_ARCHITECTURE.md) | Actual system architecture, RBAC hierarchy, portal modules, backend services, and integrations |
| [docs/DIRECTORY_STRUCTURE.md](docs/DIRECTORY_STRUCTURE.md) | Complete annotated directory tree, entry points, and configuration locations |
| [docs/FEATURE_IMPLEMENTATION.md](docs/FEATURE_IMPLEMENTATION.md) | AI-evaluator traceability matrix: `FEATURE → SOURCE CODE → API → DATABASE → OUTPUT` |
| [docs/DATA_FLOW.md](docs/DATA_FLOW.md) | End-to-end data flows (SOS, dispatch, R1 peer relay, cloud sync, GIS, error handling) |
| [docs/TECHNOLOGY_STACK.md](docs/TECHNOLOGY_STACK.md) | Verified frameworks, libraries, versions, databases, and external APIs |
| [docs/SETUP_AND_EXECUTION.md](docs/SETUP_AND_EXECUTION.md) | Prerequisites, env var names, install/dev/build/test/deployment instructions |
| [docs/TESTING_AND_VALIDATION.md](docs/TESTING_AND_VALIDATION.md) | Actual test execution results, verification status, known limitations, and hygiene findings |
| [docs/reference/](docs/reference/) | Archived prior deep-audit docs (`HERO_COMPLETE_SYSTEM_ARCHITECTURE_DOCUMENT.md`, `HERO_COMPLETE_TECH_STACK_AND_ARCHITECTURE_AUDIT.md`, `R1_OFFLINE_PEER_RELAY_CHANGELOG.md`) |

> **Security Note:** Never expose secrets, `.env` files, or credentials in public repositories. See [docs/TESTING_AND_VALIDATION.md](docs/TESTING_AND_VALIDATION.md) for tracked credential-file hygiene notes.
