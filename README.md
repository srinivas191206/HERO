# HERO — Hybrid Emergency Response & Operations

**HERO** is an offline-first, cloud-synchronized emergency response, citizen SOS relay, and disaster-intelligence platform. It keeps police command centers, stations, field officers, and citizens connected online, over a local LAN, via cellular SMS, or phone-to-phone using Google Nearby Connections.

---

## Key Capabilities

- **Local-First Command Node (`backend/`, port `5001`):** Express + Socket.IO + SQLite (`better-sqlite3`) server with JWT authentication, server-side RBAC re-hydration, rate limiting, and automatic bidirectional sync with Supabase (`supabase/`) when internet connectivity is available.
- **Multi-Portal Command UI (`frontend/`, port `3005`):** Next.js 16 + React 19 + Tailwind CSS 4 web app (also packaged for Electron desktop and Capacitor Android) serving State (`/admin`), District (`/command`), City (`/city/*`), Station (`/station`), Officer (`/officer`), and Receiver (`/receiver`) workflows.
- **Dual-Path Citizen SOS (`safewalk-main/`):** React + Vite + Capacitor safety app with panic, crash, and voice triggers that dispatches alerts over HTTPS and cellular SMS (`HERO-SOS|`), bridged into the local command node by the **HERO Receiver** Android SMS gateway.
- **Offline Peer Relay & Multilingual Field App (`frontend/android/`):** Officer Android app with `P2P_CLUSTER` Nearby Connections relay, offline incident reporting, and 3-layer EN/TE/HI localization (UI i18n, native TTS, and on-device ML Kit translation).
- **3D GIS & Disaster Intelligence (`gis-3d-explorer/`):** Standalone CesiumJS 3D explorer embedded via same-origin `<iframe>` plus disaster-intelligence and Haversine-based dispatch modules.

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
| [`scripts/`](scripts) | Build, offline static server (`serve-offline.js`), and performance check (`perf-check.mjs`) scripts |
| [`docs/`](docs) | Architecture, API reference, data flow, setup, security, and validation docs |
| [`ML_validation_algo.pdf`](ML_validation_algo.pdf) | Validation report |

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

### 3. Docker Compose

```bash
docker compose up --build
```

Exposes ports `5001` (API) and `3005` (web UI) with persistent SQLite storage in `/data/hero.db`.

### 4. Electron Desktop Shell

```bash
npm run build --prefix backend
npm run build --prefix frontend
npm run electron:start --prefix frontend
```

### 5. Standalone Subprojects

```bash
npm install --prefix gis-3d-explorer
npm install --prefix safewalk-main
```

---

## Testing & Verification

Run the full workspace test suite (backend build + tests with coverage, frontend unit tests, and SafeWalk Vitest suite):

```bash
npm run test:all
```

Additional checks:

```bash
npm run perf:check
npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json
npm run lint --prefix frontend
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
