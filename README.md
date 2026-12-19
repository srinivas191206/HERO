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
# One-command full test suite with backend coverage (98/98 tests, ~82% backend line coverage):
npm run test:all

# R2 30-incident / 6-unit benchmark simulation (Python):
python scripts/r2_engine.py

# Live API performance benchmark (target: p95 < 3000 ms):
npm run perf:check

# Frontend static typecheck & build:
npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json
npm run build --prefix frontend
```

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
