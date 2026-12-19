# HERO — Hybrid Emergency Response & Operations

**HERO** is an offline-first, cloud-synchronized emergency response, citizen SOS relay, and disaster-intelligence platform. It keeps police command centers, stations, field officers, and citizens connected online, over a local LAN, via cellular SMS, or phone-to-phone using Google Nearby Connections.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Citizen["Citizen Layer"]
        SW["SafeWalk App (safewalk-main)"]
    end

    subgraph Mobile["Android Field & Relay APKs (frontend/android)"]
        RX["HERO Receiver (com.ap.police.receiver)"]
        PO["HERO Police (com.ap.police.mesh)"]
    end

    subgraph Web["Unified Portals (frontend/src/app, :3005)"]
        ST["/admin (State Portal)"]
        DT["/command (District Portal)"]
        CT["/city/* (City Ops & R2 Simulation)"]
        PS["/station (Police Station)"]
        GIS3D["/explorer-3d (CesiumJS 3D GIS)"]
    end

    subgraph Node["Local District Command Node (backend/, :5001)"]
        API["Express REST API + RBAC + Rate Limiters"]
        R2["R2 Priority & MILP Allocation Engine"]
        SOCK["Socket.IO (Scoped Rooms & Receipts)"]
        DB[("SQLite (better-sqlite3, WAL)")]
        SYNC["CloudSyncService (20s loop)"]
    end

    subgraph Cloud["State Cloud (supabase/)"]
        PG[("PostgreSQL + RLS")]
        EF["Edge Function: district-sync"]
    end

    SW -- "SMS: HERO-SOS| (offline)" --> RX
    SW -- "HTTPS POST /api/incidents/sos-ping" --> API
    RX -- "POST /api/incidents/sos-ping (LAN)" --> API
    RX -- "Cloud fallback (ingest_safewalk_sos)" --> PG
    PO <-- "Nearby Connections P2P_CLUSTER" --> PO
    PO -- "REST + Socket.IO + /api/sync/incidents" --> API
    ST & DT & CT & PS --> API
    API --> R2
    DT & CT & PS & PO <-- "Real-time rooms" --> SOCK
    API --> DB
    SOCK --> DB
    SYNC <-- "HTTPS" --> EF --> PG
    Web --> GIS3D
```

---

## Key Capabilities

- **Local-First Command Node (`backend/`, port `5001`):** Express + Socket.IO + SQLite (`better-sqlite3`) server with HS256 JWT authentication, server-side RBAC re-hydration (`403` enforcement), `express-rate-limit` (`429`), audit logging, After-Action Report PDF generation, and bidirectional sync with Supabase (`supabase/`).
- **R2 Prioritisation & Simulation (`R2PriorityService.ts` + `scripts/r2_engine.py`):** Dynamic priority scoring (`type + peopleAffected + waitingMinutes`), unit suitability & road-adjusted travel-time matching, spatiotemporal duplicate detection (`≤ 200 m` and `≤ 10 min`), and 30-incident / 6-unit FCFS vs. R2 benchmarking.
- **Multi-Portal Command UI (`frontend/`, port `3005`):** Next.js 16 + React 19 + Tailwind CSS 4 app (also packaged for Electron desktop and Capacitor Android) serving State (`/admin`), District (`/command`), City (`/city/*`), Station (`/station`), Officer (`/officer`), and Receiver (`/receiver`) workflows with EN/TE/HI localization, TTS (`en-IN`, `te-IN`, `hi-IN`), and 5-step replayable onboarding.
- **Dual-Path Citizen SOS (`safewalk-main/`):** React + Vite + Capacitor safety app with panic, crash, and voice triggers dispatching over HTTPS and cellular SMS (`HERO-SOS|`), bridged by **HERO Receiver**.
- **Offline Peer Relay (`frontend/android/`):** Officer Android app with `P2P_CLUSTER` Nearby Connections relay, offline incident reporting, ID-based merge, and 3-layer EN/TE/HI localization.
- **3D GIS & Disaster Intelligence (`gis-3d-explorer/`):** Standalone CesiumJS 3D explorer embedded via same-origin `<iframe>` plus 6 disaster-intelligence modules.

---

## Repository Structure

| Path | Description |
| :--- | :--- |
| [`backend/`](backend) | Express + Socket.IO + SQLite API server (`kurnool-police-backend`) |
| [`frontend/`](frontend) | Next.js 16 command & field UI, Electron shell, and Capacitor Android project |
| [`safewalk-main/`](safewalk-main) | SafeWalk citizen SOS web/Android app (`safe-walk`) |
| [`gis-3d-explorer/`](gis-3d-explorer) | CesiumJS 3D GIS viewer built into `frontend/public/gis-3d/` |
| [`supabase/`](supabase) | PostgreSQL schema, migrations, and `district-sync` Edge Function |
| [`apks/`](apks) | Prebuilt Android APKs (`HERO_Police_v1.6.apk`, `HERO_Receiver_v1.0.apk`, `SafeWalk_HERO.apk`) |
| [`scripts/`](scripts) | Build, offline static server (`serve-offline.js`), `perf-check.mjs`, and `r2_engine.py` |
| [`docs/`](docs) | Architecture, API reference, data flow, setup, security, and validation docs |
| [`ML_validation_algo.pdf`](ML_validation_algo.pdf) | R2 mathematical formulation & validation report |

---

## Quick Start

### 1. Development Mode (Full Stack)

```bash
npm run install:all
npm run dev
```

- Backend API: `http://localhost:5001`
- Frontend UI: `http://localhost:3005`

### 2. 100% Offline Node

```bash
npm run build:all
```

Then launch with the OS-specific script:
- **Windows:** `start_hero_offline.bat`
- **macOS:** `./start_hero_offline.command`

### 3. One-Command Docker Setup

```bash
docker compose up --build
```

Exposes ports `5001` (API) and `3005` (web UI) with persistent SQLite storage in `/data/hero.db`.

### 4. Electron Desktop & Standalone Subprojects

```bash
npm run build --prefix backend
npm run build --prefix frontend
npm run electron:start --prefix frontend

# Optional standalone subprojects:
npm install --prefix gis-3d-explorer
npm ci --prefix safewalk-main
```

---

## Environment Variables

Templates are provided in `backend/.env.example`, `frontend/.env.example`, and `safewalk-main/.env.example` (never commit real secrets).

| Scope | Variable | Purpose / Default |
| :--- | :--- | :--- |
| **Backend (`backend/.env`)** | `PORT` | HTTP / Socket.IO port (`5001`) |
| | `NODE_ENV` | `development` or `production` (enforces required secrets & `1000/15m` rate limit in prod) |
| | `JWT_SECRET` | HS256 JWT signing secret (**required in production**) |
| | `HERO_GATEWAY_KEY` | Shared key for `x-hero-gateway-key` receiver auth (**required in production**) |
| | `DISTRICT_ID` | Active district hub ID (e.g., `d_eluru`, `d_kkd`) |
| | `HERO_DB_PATH` | Optional SQLite file path override (`backend/eluru.db`) |
| | `HERO_ALLOWED_ORIGINS` | Optional comma-separated CORS allowlist override |
| | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DISTRICT_NODE_KEY` | Optional Supabase State Cloud sync credentials |
| **Frontend (`frontend/.env.local`)** | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Optional Supabase client credentials for State Portal cloud mode |
| | `NEXT_PUBLIC_DEV_LAN_IP` | Optional LAN host override for local development |
| | `HERO_ELECTRON_DEV` | Set to `1` to point Electron to live Next.js dev server (`:3005`) |
| **SafeWalk (`safewalk-main/.env`)** | `VITE_HERO_BACKEND_URL`, `VITE_HERO_GATEWAY_KEY`, `VITE_HERO_GATEWAY_NUMBER` | Direct HTTPS SOS endpoint, gateway key, and SMS gateway target number |
| | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Optional Supabase fallback |

---

## Testing, Simulation & Performance Commands

```bash
# One-command full test suite with backend coverage (99/99 tests, ~82.2% backend line coverage):
npm run test:all

# R2 30-incident / 6-unit benchmark simulation (Python):
python scripts/r2_engine.py

# Live API performance benchmark (target: p95 < 3000 ms):
npm run perf:check

# Static typecheck, lint & production builds:
npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json
npm run lint --prefix frontend
npm run lint --prefix safewalk-main
npm run build --prefix frontend
npm run build --prefix safewalk-main
```

---

## Phase-2 Requirements Traceability (R1–R5 & NFR)

| Requirement | Verified Implementation | Verification / Evidence |
| :--- | :--- | :--- |
| **R1: Offline Reporting & Peer Relay** | `frontend/src/components/officer/OfflineIncidentReportPanel.tsx`, `frontend/src/services/mesh/PeerRelayService.ts`, `frontend/android/app/src/main/java/com/ap/police/mesh/HeroNearbyPeerPlugin.java`, `IncidentService.upsertOfflineIncident`, `POST /api/sync/incidents`, `POST /api/messages/read` | `backend/src/tests/r1OfflinePeerSync.test.ts` (2/2), `frontend/tests/peerRelayService.test.mjs` (2/2), `apks/HERO_Police_v1.6.apk` |
| **R2: Prioritisation & Resource Allocation** | `backend/src/services/recommendations/R2PriorityService.ts`, `scripts/r2_engine.py`, `GET /api/r2/triage`, `POST /api/r2/simulate`, `frontend/src/components/city/R2PriorityAllocationPanel.tsx` (`S = W_type + 4*min(P,25) + 1.5*min(W,60)`, travel time + suitability matrix, `≤ 200 m & ≤ 10 min` duplicate flags) | `backend/src/tests/r2PriorityAllocation.test.ts` (5/5); `python scripts/r2_engine.py` (**41.75% faster than FCFS** on 30 incidents / 6 units) |
| **R3: Command Dashboard & Broadcasts** | `frontend/src/components/shared/RealLeafletMap.tsx`, `backend/src/sockets/socketManager.ts`, `frontend/src/components/shared/BroadcastPanel.tsx`, `GET /api/messages/:id/receipts`, `backend/src/services/incident/DispatchService.ts` timeline, `backend/src/services/incident/AfterActionPdfService.ts` (`GET /api/*/reports/after-action.pdf`) | `backend/src/tests/r3r4Validation.test.ts`, `backend/src/tests/dispatchManagement.test.ts` |
| **R4: RBAC, Validation, Rate Limits & Audit** | `backend/src/auth/permissions.ts` (`403` RBAC), `backend/src/middleware/authMiddleware.ts` (`HS256` + SQLite user hydration), `backend/src/index.ts` (`express-rate-limit` `429` + global error handler), `bcryptjs` + `.env`, `AuditService` + `StateGovernanceSection.tsx` | `backend/src/tests/authorization.test.ts`, `backend/src/tests/prompt19Security.test.ts`, `backend/src/tests/r3r4Validation.test.ts` |
| **R5: EN/TE/HI, TTS, 360 px & Onboarding** | `frontend/src/context/I18nContext.tsx`, `GlobalAccessibilityControls.tsx`, `HeroTtsPlugin.java`, `HeroOfflineTranslatePlugin.java`, `safewalk-main/src/context/LanguageContext.tsx` (EN/TE/HI switch, `en-IN`/`te-IN`/`hi-IN` TTS, 5-step replayable onboarding) | Chrome Lighthouse Accessibility **100/100** (`/login` & `/receiver`, 0 failing audits); 360 × 800 px mobile check **5/5 PASS** |
| **NFR: Performance, Tests & 1-Cmd Setup** | `scripts/perf-check.mjs`, `docker-compose.yml`, `Dockerfile`, `start_hero_offline.bat`, `start_hero_offline.command`, `backend/src/tests/prompt20Integration.test.ts` | `npm run test:all` **99/99** (`82.32%` backend line coverage); `perf-check.mjs` **p50 = 1.44 ms, p95 = 8.24 ms** (`2,712.8 req/s`, `< 3000 ms`) |

---

## Documentation

- [Project Architecture](docs/PROJECT_ARCHITECTURE.md)
- [Directory Structure](docs/DIRECTORY_STRUCTURE.md)
- [Feature Implementation Matrix](docs/FEATURE_IMPLEMENTATION.md)
- [Data Flow](docs/DATA_FLOW.md)
- [Technology Stack](docs/TECHNOLOGY_STACK.md)
- [Setup & Execution Guide](docs/SETUP_AND_EXECUTION.md)
- [API Reference](docs/API_REFERENCE.md)
- [Security & Compliance](docs/SECURITY_AND_COMPLIANCE.md)
- [Testing & Validation](docs/TESTING_AND_VALIDATION.md)
- [Contributing](CONTRIBUTING.md) • [Security Policy](SECURITY.md)
