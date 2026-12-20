<div align="center">

<img src="docs/assets/ap.png" alt="HERO Emblem" width="84" />

# HERO — Hybrid Emergency Response & Operations

**Resilient Offline-First Emergency Dispatch, Citizen SOS Relay & Multi-Tier Disaster Command Platform**

[![Test Suite](https://img.shields.io/badge/Tests-99%2F99%20Passing-16a34a?style=for-the-badge)](#verification--benchmarks)
[![Backend Coverage](https://img.shields.io/badge/Line%20Coverage-82.21%25-0284c7?style=for-the-badge)](#verification--benchmarks)
[![R2 Dispatch](https://img.shields.io/badge/R2%20vs%20FCFS-41.75%25%20Faster-7c3aed?style=for-the-badge)](#r2-triage--allocation-engine)
[![Offline Modes](https://img.shields.io/badge/Transport-HTTPS%20%7C%20LAN%20%7C%20SMS%20%7C%20P2P-ea580c?style=for-the-badge)](#interactive-architecture-explorer)
[![License: MIT](https://img.shields.io/badge/License-MIT-eab308?style=for-the-badge)](LICENSE)

[Architecture](#-interactive-architecture-explorer) •
[Portals](#-interactive-portal-explorer) •
[R2 Engine](#-r2-triage--allocation-engine) •
[Quick Start](#-launch-runbook) •
[Benchmarks](#-verification--benchmarks) •
[Certificates](#-validation-certificates) •
[License](#-license--third-party-attribution) •
[Docs](#-documentation-index)

</div>

---

## Why HERO?

Public-safety and disaster networks rarely fail gently—cell towers saturate, upstream fiber drops, and field responders lose server reachability at the exact moment incident volume peaks. **HERO** keeps emergency coordination operational across every connectivity tier:

- **Zero-Internet Command Hub:** A self-contained Node.js + SQLite command node (`backend/`, port `5001`) sustains authentication, live dispatch, audit trails, and real-time maps over local Wi-Fi/LAN even during total WAN outages.
- **Four-Path SOS Ingestion:** Citizen distress signals from **SafeWalk** travel over direct HTTPS when online, fall back to compact `HERO-SOS|` cellular SMS bursts bridged by **HERO Receiver**, sync via Supabase when cloud-connected, and propagate officer-to-officer over **Google Nearby Connections (`P2P_CLUSTER`)**.
- **Optimization-Driven Triage (R2):** Replaces naive first-come-first-served queues with urgency scoring, road-tortuosity travel estimation, unit-class suitability matching, and spatiotemporal duplicate flagging.
- **Statewide to Street-Level Hierarchy:** Enforces strict server-side isolation across 6 roles spanning State, District, City, Station, and Field Officer boundaries.

---

## 🧭 Interactive Architecture Explorer

```mermaid
flowchart LR
    Citizen["Citizen App<br/>(SafeWalk / safewalk-main)"]
    Receiver["Android SMS Bridge<br/>(HERO Receiver APK)"]
    Officer["Field Mesh Nodes<br/>(HERO Police APK)"]
    Node["District Command Node<br/>(Express + Socket.IO + SQLite :5001)"]
    Portals["Next.js 16 Command UI<br/>(:3005 / Electron)"]
    GIS["CesiumJS 3D Twin<br/>(/explorer-3d)"]
    Cloud["State Cloud<br/>(Supabase PG + district-sync)"]

    Citizen -- "HTTPS SOS" --> Node
    Citizen -- "Offline SMS (HERO-SOS|)" --> Receiver
    Receiver -- "LAN Relay / Cloud Fallback" --> Node
    Officer <-- "P2P_CLUSTER Wi-Fi Direct / BLE" --> Officer
    Officer -- "Sync & Telemetry" --> Node
    Portals <--> Node
    Portals --> GIS
    Node <-- "20s Auto-Sync" --> Cloud
```

<details>
<summary><strong>🔍 Click to expand: Multi-Path SOS & Offline Sync Sequence</strong></summary>

```mermaid
sequenceDiagram
    autonumber
    participant C as Citizen (SafeWalk)
    participant R as HERO Receiver (Android)
    participant O as Field Officer (P2P Mesh)
    participant B as District Node (:5001)
    participant S as State Cloud (Supabase)

    alt Internet / LAN Reachable
        C->>B: POST /api/incidents/sos-ping (direct HTTPS)
    else Cellular Voice/SMS Only
        C->>R: SMS "HERO-SOS|id|lat|lng|trigger|phone|ts" (<=160 chars)
        R->>B: Forward via x-hero-gateway-key (or queue in SQLite/WorkManager)
    end

    alt Field Officer Offline
        O->>O: Queue report + photo (IndexedDB / PeerRelayService)
        O-->>O: Exchange JSON chunks over Nearby Connections P2P_CLUSTER
    end

    O->>B: POST /api/sync/incidents (idempotent merge on reconnect)
    B-->>Portals: Scoped Socket.IO room broadcast + delivery/read receipts
    B->>S: CloudSyncService pushes backlog to Edge Function district-sync
```

</details>

<details>
<summary><strong>📦 Click to expand: Monorepo Layout & Responsibility Map</strong></summary>

| Workspace Path | Runtime / Stack | Role in Platform |
| :--- | :--- | :--- |
| [`backend/`](backend) | Node 20, Express 4, Socket.IO 4, `better-sqlite3` | Local-first REST API, HS256 JWT + RBAC, R2 engine, After-Action PDFs, cloud sync |
| [`frontend/`](frontend) | Next.js 16, React 19, Tailwind 4, Electron 42, Capacitor 8 | Multi-portal web UI, desktop shell, and Android `police` / `receiver` builds |
| [`safewalk-main/`](safewalk-main) | React 18, Vite 5, Capacitor 8, Vitest | Citizen SOS app with panic button, crash/voice triggers, EN/TE/HI TTS, SMS protocol |
| [`gis-3d-explorer/`](gis-3d-explorer) | Vite 6, CesiumJS 1.124, Vanilla JS | Standalone 3D urban/terrain explorer compiled into `frontend/public/gis-3d/` |
| [`supabase/`](supabase) | PostgreSQL, RLS Policies, Deno Edge Functions | Statewide persistence, row-level isolation, and `district-sync` replication |
| [`scripts/`](scripts) | Node.js ESM, Python 3 | `r2_engine.py`, `serve-offline.js`, `perf-check.mjs`, `build-gis3d.mjs` |
| [`apks/`](apks) | Android APK Artifacts | `HERO_Police_v1.6.apk`, `HERO_Receiver_v1.0.apk`, `SafeWalk_HERO.apk` |
| [`docs/`](docs) | Technical Specs & Assets | Architecture, API reference, data flow, security, and test documentation |

</details>

---

## 🖥️ Interactive Portal Explorer

Every user tier boots into a dedicated operational surface scoped by server-verified claims. Expand any role below to inspect its routes and capabilities.

<details>
<summary><strong>🏛️ State Command (<code>/admin</code>) — Statewide Governance & Audit</strong></summary>

- **Role:** `state_admin` (requires live cloud reachability during login)
- **Key Workflows:** Cross-district oversight, hierarchy provisioning, `district-sync` node key management, and statewide immutable audit inspection (`StateGovernanceSection.tsx`).

</details>

<details>
<summary><strong>🗺️ District Hub (<code>/command</code>) — Multi-City Coordination & Disaster Intelligence</strong></summary>

- **Role:** `dispatcher`
- **Key Workflows:** District-wide live incident map, inter-city resource coordination, rainfall/heatwave/dam-break/flash-flood intelligence modules, and District After-Action PDF exports (`/api/district/reports/after-action.pdf`).

</details>

<details>
<summary><strong>🏙️ City Operations (<code>/city/*</code>) — Triage, R2 Simulation & Escalations</strong></summary>

- **Roles:** `city_commander`, `city_dispatcher`
- **Routes:** `/city`, `/city/sos`, `/city/incidents`, `/city/incidents/[id]`, `/city/dispatch`, `/city/dispatch/resources`, `/city/escalations`, `/city/analytics`, `/city/history`, `/city/map`, `/city/settings`
- **Key Workflows:** R2 priority triage and simulation workbench (`R2PriorityAllocationPanel.tsx`), duplicate merge review, escalation handling, 3D GIS launch (`/explorer-3d`), and City After-Action PDF generation.

</details>

<details>
<summary><strong>🚓 Police Station (<code>/station</code>) &amp; Field Officer (<code>/officer</code>) — Tactical Execution &amp; P2P Mesh</strong></summary>

- **Roles:** `station_commander`, `officer`
- **Station Features:** Station-scoped incident feed, shift log & audit trail, broadcast alerts with per-device `pending → delivered → read` receipt tracking, and Station After-Action PDF export.
- **Officer Features:** Offline incident capture with compressed JPEG evidence (`480×360`), manual GPS fallback, `MissionOfflineQueue` conflict preservation (`409`), and phone-to-phone JSON relay via `HeroNearbyPeerPlugin.java` (`Strategy.P2P_CLUSTER`).

</details>

<details>
<summary><strong>📡 Citizen SafeWalk (<code>safewalk-main/</code>) &amp; SMS Gateway Console (<code>/receiver</code>)</strong></summary>

- **SafeWalk Triggers:** Manual panic button, accelerometer crash detection, and voice activation in EN / TE (`తెలుగు`) / HI (`हिन्दी`) with localized TTS feedback.
- **Gateway Bridge (`/receiver`):** Captures incoming `HERO-SOS|` and `HERO-STOP|` SMS payloads at broadcast priority `999`, forwards them to the LAN node with `x-hero-gateway-key`, or falls back to Supabase `ingest_safewalk_sos`.

</details>

---

## 🧠 R2 Triage & Allocation Engine

HERO implements the **R2 decision-support formulation** consistently in TypeScript ([`R2PriorityService.ts`](backend/src/services/recommendations/R2PriorityService.ts)) and Python ([`scripts/r2_engine.py`](scripts/r2_engine.py)), documented in [`ML_validation_algo.pdf`](ML_validation_algo.pdf).

$$S_i(t) = W_{\text{type}}(i) + 4 \cdot \min(P_i, 25) + 1.5 \cdot \min(W_i(t), 60)$$

- **Distance & Road Delay:** Great-circle Haversine distance ($R = 6{,}371{,}000\text{ m}$) scaled by a $\tau = 1.30$ road-tortuosity factor and unit-class speeds (`ambulance` 42 km/h, `patrol` 40 km/h, `general` 36 km/h, `rescue`/`fire` 32 km/h).
- **Suitability & Matching:** Binary category eligibility matrix paired with exact bipartite optimization (or Google OR-Tools CBC when installed).
- **Duplicate Detection:** Flags candidate duplicate reports within `≤ 200 m` and `≤ 10 min` for operator review and merge.

<details>
<summary><strong>📊 Click to inspect live 30-incident / 6-unit simulation output (<code>python scripts/r2_engine.py</code>)</strong></summary>

```json
{
  "incidentCount": 30,
  "unitCount": 6,
  "seed": 42,
  "solver": "exact_bipartite",
  "fcfs": {
    "avgResponseMinutes": 105.0,
    "priorityWeightedResponseMinutes": 116.85,
    "assignedCount": 30
  },
  "r2": {
    "avgResponseMinutes": 61.16,
    "priorityWeightedResponseMinutes": 64.33,
    "assignedCount": 30
  },
  "improvementPct": 41.75,
  "weightedImprovementPct": 44.95,
  "targetMet": true,
  "duplicateCandidates": [
    {
      "incidentAId": "SIM-12",
      "incidentBId": "SIM-13",
      "distanceMeters": 111.2,
      "timeDiffMinutes": 4.0,
      "reason": "Within 111.2 m (<= 200 m) and 4.0 min (<= 10 min)"
    }
  ]
}
```

</details>

---

## 🚀 Launch Runbook

Choose the deployment mode that fits your environment:

<details open>
<summary><strong>💻 Option A — Local Full-Stack Development</strong></summary>

```bash
npm run install:all
npm run dev
```

- **Backend API & Socket.IO:** `http://localhost:5001`
- **Unified Web UI:** `http://localhost:3005`

</details>

<details>
<summary><strong>🔌 Option B — 100% Offline Command Node (Zero Internet)</strong></summary>

```bash
npm run build:all
```

Start the local SQLite server and static frontend bundle:
- **Windows:** `start_hero_offline.bat`
- **macOS:** `./start_hero_offline.command`

</details>

<details>
<summary><strong>🖥️ Option C — Electron Desktop &amp; Standalone Subprojects</strong></summary>

```bash
# Electron desktop app
npm run build --prefix backend
npm run build --prefix frontend
npm run electron:start --prefix frontend

# Optional standalone subproject installs
npm install --prefix gis-3d-explorer
npm ci --prefix safewalk-main
```

</details>

<details>
<summary><strong>🔐 Option E — Environment Configuration Reference</strong></summary>

Copy `.env.example` templates before editing (`backend/.env.example`, `frontend/.env.example`, `safewalk-main/.env.example`). Real credentials must never be committed.

| Module | Key Variables | Notes |
| :--- | :--- | :--- |
| **Backend (`backend/.env`)** | `PORT`, `NODE_ENV`, `JWT_SECRET`, `HERO_GATEWAY_KEY`, `DISTRICT_ID`, `HERO_DB_PATH`, `HERO_ALLOWED_ORIGINS` | `JWT_SECRET` and `HERO_GATEWAY_KEY` are strictly required when `NODE_ENV=production` |
| **Cloud Sync (Optional)** | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DISTRICT_NODE_KEY` | Enables 20s bidirectional sync with `district-sync` |
| **Frontend (`frontend/.env.local`)** | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_DEV_LAN_IP`, `HERO_ELECTRON_DEV` | Set `HERO_ELECTRON_DEV=1` to attach Electron to Next.js dev server |
| **SafeWalk (`safewalk-main/.env`)** | `VITE_HERO_BACKEND_URL`, `VITE_HERO_GATEWAY_KEY`, `VITE_HERO_GATEWAY_NUMBER`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Configures direct HTTPS dispatch, SMS gateway target, and cloud fallback |

</details>

---

## ✅ Verification & Benchmarks

All automated suites below were executed directly against the synced `main` codebase:

| Check | Command | Verified Result |
| :--- | :--- | :--- |
| **Monorepo Automated Tests** | `npm run test:all` | **99 / 99 PASS** (`77` backend + `16` frontend + `6` SafeWalk) |
| **Backend Test Coverage** | `node --test --experimental-test-coverage backend/dist/tests/*.test.js` | **82.21% line coverage** · **83.39% function coverage** |
| **R2 Simulation Benchmark** | `python scripts/r2_engine.py` | **41.75% faster** avg response vs FCFS (`61.16` vs `105.0 min`) |
| **HTTP Load Benchmark** | `npm run perf:check` | Target SLA `< 3000 ms` (see [`EVIDENCE.md`](EVIDENCE.md) for loopback run) |

<details>
<summary><strong>🧪 Click to expand: Quality &amp; Build Verification Commands</strong></summary>

```bash
# Full automated suite with Node built-in coverage
npm run test:all

# R2 30-incident / 6-unit simulation
python scripts/r2_engine.py

# Live API latency benchmark (requires running backend on :5001)
npm run perf:check

# Typecheck, lint, and production static/bundle builds
npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json
npm run lint --prefix frontend
npm run lint --prefix safewalk-main
npm run build --prefix frontend
npm run build --prefix safewalk-main
```

</details>

---

## 📜 Validation Certificates

| Artifact | Scope | File / Link |
| :--- | :--- | :--- |
| **R2 Algorithm Validation** | Priority scoring, MILP/bipartite formulation & benchmark report | [`ML_validation_algo.pdf`](ML_validation_algo.pdf) |
| **Phase-2 Evidence Report** | R1–R5 & NFR audit matrix, Lighthouse, Socket.IO & APK SHA-256 | [`EVIDENCE.md`](EVIDENCE.md) |

### Independent Academic Validation

HERO was independently reviewed (documentation, architecture, and prototype demo) by:

| Reviewer | Affiliation | Date | Focus | Links |
| :--- | :--- | :--- | :--- | :--- |
| **Dr. Munaga H. M. Krishna Prasad** | Professor, Dept. of CSE, UCEK (A), JNTU Kakinada | 16 Dec 2026 | Data mining, incident management, GIS, distributed systems | [Profile](https://sites.google.com/view/munaga71) · [Certificate](mhm.png) |
| **Dr. T. Suryanarayana** | Former Professor, Dept. of Geology, Wollo University, Ethiopia | 2 Dec 2026 | GIS integration, disaster management, practical applicability | [Scholar](https://scholar.google.com/citations?user=xUlo6D4AAAAJ&hl=en) · [Certificate](drsurya.png) |
| **Dr. Regonda Nagaraju** | Associate Professor (Gr. 2), SCOPE, VIT-AP University | 2 Dec 2026 | Software architecture, data management, technical feasibility | [Scholar](https://scholar.google.com/citations?user=0ArIhSUAAAAJ&hl=en) · [Certificate](vitap.png) |

*Note: Each letter reflects an independent academic assessment and does not constitute institutional certification or operational deployment approval.*

---

## 📚 Documentation Index

- [System Architecture](docs/PROJECT_ARCHITECTURE.md) · [Directory Map](docs/DIRECTORY_STRUCTURE.md) · [Data Flow](docs/DATA_FLOW.md)
- [Feature Matrix](docs/FEATURE_IMPLEMENTATION.md) · [API Reference](docs/API_REFERENCE.md) · [Technology Stack](docs/TECHNOLOGY_STACK.md)
- [Setup & Execution](docs/SETUP_AND_EXECUTION.md) · [Security & Compliance](docs/SECURITY_AND_COMPLIANCE.md) · [Testing & Validation](docs/TESTING_AND_VALIDATION.md)
- [R1–R5 & NFR Validation Reports](docs/validation/README.md) · [Evidence Report](EVIDENCE.md)
- [Contributing](CONTRIBUTING.md) · [Security Policy](SECURITY.md)

---

## ⚖️ License & Third-Party Attribution

- **Project License:** Released under the [MIT License](LICENSE).
- **Third-Party Notices:** CesiumJS (`Apache-2.0`), OpenStreetMap data (`ODbL`), Leaflet, Radix/shadcn UI primitives, and runtime external feeds are explicitly credited in [NOTICE](NOTICE).
