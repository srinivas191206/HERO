# HERO — Complete Codebase Audit, System Validation & Feasibility Assessment

**Project:** HERO – Hybrid Emergency Response & Operations  
**Team:** 404 TEAM NAME NOT FOUND (`HWA26-F5C9`)  
**Evaluation:** Hack With Aditya 2026 – Phase 2  
**Audit Mode:** Read-only inspection (no repository files modified)  
**Environment Checked:** Windows (`Node v24.13.0`, `Python 3.13.0`; `node_modules` and `backend/dist` not installed in this checkout)

---

## 1. Executive Summary

### Project Overview
HERO is a multi-platform, offline-first emergency response, citizen SOS relay, and disaster-intelligence monorepo (~147,831 tracked source lines across `frontend/`, `backend/`, `safewalk-main/`, `gis-3d-explorer/`, `supabase/`, and `scripts/`, including 18,348 lines in bundled `Cesium.js`). It pairs a local Express + Socket.IO + SQLite command node (`:5001`) with a 6-role Next.js 16 command UI (`:3005`, also packaged for Electron and Capacitor Android), a SafeWalk citizen SOS app, an Android SMS gateway (`HERO Receiver`), and optional Supabase cloud synchronization.

### Current Technical Maturity
**Functional Prototype / Controlled-Pilot Candidate** — core backend logic, database persistence, R2 optimization, PDF generation, RBAC middleware, and multilingual UI are genuinely implemented in source code, while native Android radio/SMS hardware paths (`HeroNearbyPeerPlugin`, `HeroTtsPlugin`, `HeroOfflineTranslatePlugin`, `HERO Receiver`) and multi-device field conditions remain unexecuted in automated checks.

### Major Strengths
- **Genuine local-first architecture:** Embedded SQLite (`better-sqlite3`) on the command node, `localStorage` + IndexedDB/Dexie (`OfflineDatabase.ts`) on clients, and Google Nearby Connections (`Strategy.P2P_CLUSTER`, 18,000-char chunking) in `HeroNearbyPeerPlugin.java`.
- **Verified R2 optimization math & simulation:** `R2PriorityService.ts` and `scripts/r2_engine.py` implement the documented priority formula, Haversine + road-tortuosity travel time, suitability matrix, exact bipartite/MILP matching, and 200 m / 10 min duplicate detection. Live execution of `scripts/r2_engine.py` (`seed=42`) achieved **41.75% average response-time improvement** over FCFS (target ≥ 20%).
- **Strong backend RBAC & hardening:** HS256 JWT algorithm pinning, per-request SQLite user/scope re-hydration (`resolveAuthoritativeUser()`), `bcryptjs` PIN hashing, `helmet`, `express-rate-limit` (global + strict `/api/auth/login`), and persistent `AuditService`.
- **Zero-dependency After-Action PDF:** `AfterActionPdfService.ts` builds valid PDF-1.4 documents with exact `xref` byte offsets without external PDF binary dependencies.

### Major Weaknesses & Gaps
- **Uninstalled local dependencies in this checkout:** `npm run test:all` and `scripts/perf-check.mjs` could not run live here because `node_modules` and `backend/dist` are absent; prior `98/98` test results in `docs/TESTING_AND_VALIDATION.md` are treated as **reported**, not re-verified in this session.
- **Monolithic backend routing & services:** `backend/src/routes/api.ts` (7,900 lines) and `IncidentService.ts` (3,369 lines) concentrate most business logic, increasing regression risk.
- **No IPFS implementation:** Despite the audit checklist checking for IPFS, zero IPFS code or dependencies exist; photos/evidence are stored as base64 Data URLs in SQLite/localStorage.
- **Unverified "43 ms" claim:** No `43 ms` or `60 ms` benchmark exists in source code; the closest match is a reported `p95 43.90 ms` localhost `/health` benchmark in `docs/TESTING_AND_VALIDATION.md`.
- **Simulated/heuristic modules:** Disaster intelligence flood/outflow sliders and ~97% estimated 3D GIS building heights are simulated/reference data, not live physical sensors.

---

## 2. System Architecture

### Actual Architecture & Component Descriptions
| Layer | Path | Runtime / Stack | Actual Role |
| :--- | :--- | :--- | :--- |
| **Command Node** | `backend/src/index.ts` | Express 4.19 + Socket.IO 4.7 + SQLite (`better-sqlite3`) | REST API (`:5001`), room-scoped WebSockets, auth/RBAC, R2 solver, PDF export, 20s `CloudSyncService` |
| **Unified UI** | `frontend/src/app/` | Next.js 16.2.7 (`output: 'export'`) + React 19 + Tailwind 4 + Leaflet | 6 portals: `/admin`, `/command`, `/city/*`, `/station`, `/officer`, `/receiver` |
| **Desktop Shell** | `frontend/electron.js` | Electron 42.4.1 | Spawns local backend + static UI |
| **Android Field & Bridge** | `frontend/android/` | Capacitor 8.4 + Java (`com.ap.police.mesh`) | Nearby Connections `P2P_CLUSTER`, native TTS, ML Kit Translate (`17.0.3`), `HERO Receiver` SMS/WorkManager |
| **Citizen SOS App** | `safewalk-main/` | React 18 + Vite 5 + Capacitor 8 | Panic/crash/voice triggers, dual HTTPS + SMS (`HERO-SOS|`) |
| **3D GIS Viewer** | `gis-3d-explorer/` | CesiumJS 1.124 + Vite 6 | Static bundle in `frontend/public/gis-3d/`, `iframe` `postMessage` bridge |
| **State Cloud** | `supabase/` | PostgreSQL + Deno Edge Function (`district-sync`) | Statewide sync & `ingest_safewalk_sos` RPC |

### Architecture & Data Flow Diagram

```mermaid
flowchart LR
    Citizen["Citizen (SafeWalk)"] -- "HTTPS POST /sos-ping" --> API["Backend (:5001)\nExpress + Socket.IO"]
    Citizen -- "Cellular SMS (HERO-SOS|)" --> Receiver["HERO Receiver APK\nSQLite + WorkManager"]
    Receiver -- "LAN POST /sos-ping" --> API
    Officer1["Officer App (Offline)"] <-- "Nearby P2P_CLUSTER\n18KB Chunks (No Internet)" --> Officer2["Officer App (Relay)"]
    Officer2 -- "REST Sync / WebSocket" --> API
    API <--> DB[("SQLite DB")]
    API <--> Portals["Command Portals (:3005)\n/admin /command /city /station /officer"]
    API <-- "20s CloudSyncService" --> Supa["Supabase Edge + Postgres"]
```

---

## 3. Requirement-by-Requirement Validation (Phase 2 — 42 Points)

### R1 – Offline-First Incident Reporting and Peer Relay (10 pts)
- **Findings:**
  - **Offline capture & local storage:** `PeerRelayService.ts` (`OfflineIncidentRecord`) captures `incidentType`, `locationLat`/`locationLng`, compressed JPEG `photoData` (`compressPhotoForPeerRelay`), and `peopleAffected`, persisting to `localStorage` (`hero_offline_incidents_v1`). `OfflineDatabase.ts` provides Dexie IndexedDB (`eluru_offline_db`) with an `InMemoryTable` fallback, and `SyncClient.ts` maintains an outbox (`hero_portal_outbox_`).
  - **Peer-to-peer without internet:** `HeroNearbyPeerPlugin.java` uses Google Nearby Connections (`Strategy.P2P_CLUSTER`, Wi-Fi Direct + Bluetooth/BLE) with runtime permission checks (`ACCESS_FINE_LOCATION`, `BLUETOOTH_*`, `NEARBY_WIFI_DEVICES`) and `18,000`-character chunked payload framing (`ChunkBuffer`). Web browsers without Capacitor cannot use Nearby Connections and fall back to local queueing only.
  - **Sync & ID-based merge:** Queued incidents sync when connectivity returns; `IncidentService.upsertOfflineIncident()` merges duplicate IDs/idempotency keys (`max(peopleAffected)`, preserving richer fields).
  - **Delivery/read receipts:** `PeerRelayService.ts` (`QueuedMessageReceipt`) and backend `message_receipts` + `CommunicationEngine.ts` track `queued` → `delivered` → `read`.
- **Evidence:** `frontend/src/services/mesh/PeerRelayService.ts`, `frontend/android/app/src/main/java/com/ap/police/mesh/HeroNearbyPeerPlugin.java`, `frontend/src/services/queue/OfflineDatabase.ts`, `frontend/src/services/sync/SyncClient.ts`, `backend/src/tests/r1OfflinePeerSync.test.ts` (exists, not executed here).
- **Compliance Status:** **Partially Verified** (TypeScript queue/merge logic implemented; physical 2-phone Nearby `P2P_CLUSTER` exchange and JUnit/backend tests not executed in this session).
- **Gaps & Improvements:** `PeerRelayService` relies on `localStorage` (5–10 MB quota risk with base64 photos); migrate binary photo blobs to IndexedDB/Capacitor Filesystem.

### R2 – Incident Prioritisation and Resource Allocation (9 pts)
- **Findings:**
  - **Documented & implemented formula:** `R2PriorityService.ts` (`R2_FORMULA_DOC`) implements:
    $$S_i(t) = W_{\text{type}}(i) + 4 \cdot \min(\text{peopleAffected}, 25) + 1.5 \cdot \min(\text{waitingMinutes}, 60)$$
    with type weights (`medical: 45`, `collapse: 42`, `fire: 40`, `flood: 35`, `landslide: 34`, `accident: 30`, `law_order: 24`, `other: 18`) and legacy `P1` SOS fallback (`40`).
  - **Travel time & suitability:** Haversine distance (`R = 6,371,000 m`), road tortuosity `1.30`, class speeds (`ambulance: 42`, `patrol: 40`, `general: 36`, `rescue: 32`, `fire: 32` km/h), and `UNIT_SUITABILITY` matrix.
  - **Simulation (30 incidents, 6 units) & FCFS baseline:** Implemented in both `R2PriorityService.ts` and `scripts/r2_engine.py` (uses OR-Tools CBC if installed, exact bipartite solver fallback).
  - **Duplicate detection:** `findDuplicateCandidates()` enforces `distance <= 200 m` and `|tA - tB| <= 10 min`.
- **Executed Test Result (Direct Run):**
  - Command: `echo '{"action":"simulate","seed":42}' | python scripts/r2_engine.py`
  - Result: `incidentCount: 30`, `unitCount: 6`, `solver: "exact_bipartite"`, FCFS avg `105.0 min` vs. R2 avg `61.16 min` (**41.75% improvement**, `targetMet: true` ≥ 20%; priority-weighted improvement **44.95%**). Duplicate pair `SIM-12` / `SIM-13` flagged (`111.2 m`, `4.0 min`).
- **Compliance Status:** **Verified** (formula, simulation, and duplicate thresholds verified by direct code inspection and live `r2_engine.py` execution; `r2PriorityAllocation.test.ts` not run due to missing `node_modules`).
- **Gaps & Improvements:** Travel time is Haversine × 1.30 rather than live road-network routing; OR-Tools is optional (`ortoolsAvailable: false` in this environment).

### R3 – Command Dashboard and Broadcasts (7 pts)
- **Findings:**
  - **Map & real-time updates:** Leaflet (`RealLeafletMap.tsx`, `CityOperationalMapCanvas.tsx`) + Socket.IO (`socketManager.ts`, `SocketTransportProvider.ts`) push scoped incident/unit updates via `broadcastIncidentToHierarchy()`.
  - **Broadcasts & per-device delivery receipts:** `BroadcastPanel.tsx` posts `isBroadcast: true` to `POST /api/messages` and fetches per-recipient `pending` / `delivered` / `read` status via `GET /api/messages/:id/receipts`.
  - **Shift log & assignments:** `dispatch_assignments` and `incident_timeline` record timestamps (`assigned_at`, `acknowledged_at`, `on_scene_at`, `resolved_at`, `closed_at`).
  - **After-Action PDF:** `AfterActionPdfService.ts` generates pure TypeScript PDF-1.4 reports including incident counts, response times, and outcomes.
- **Compliance Status:** **Partially Verified** (source code & PDF builder verified; live < 3 s dashboard latency and `r3r4Validation.test.ts` not executed here).
- **Gaps & Improvements:** `AfterActionPdfService.ts` strips non-ASCII characters (`[^\x20-\x7E]`), so Telugu/Hindi text in incident titles becomes spaces in the PDF.

### R4 – Role-Based Access and Data Protection (7 pts)
- **Findings:**
  - **Roles & backend auth:** 6 roles (`state_admin`, `dispatcher`, `city_commander`, `city_dispatcher`, `station_commander`, `officer`) with 17 granular permissions in `permissions.ts`, enforced by `authenticateJWT` + `requirePermission()` returning HTTP `403`. `resolveAuthoritativeUser()` re-queries SQLite on every request to block deactivated or out-of-scope tokens.
  - **Validation, rate limiting & errors:** `express-rate-limit` on `/api` (`1000/15m` prod, `5000/15m` dev) and `/api/auth/login` (`10/15m`) returns HTTP `429`. Global error handler returns clean JSON without stack traces.
  - **Hashing & secrets:** `bcryptjs` for PINs; `JWT_SECRET` required in production (`NODE_ENV === 'production'`), with dev fallback warnings in non-prod. `.env` files are gitignored with `.env.example` templates.
  - **Audit logging:** `AuditService.log()` records user, timestamp, and action; `GET /api/audit-logs` requires `audit:view`.
- **Compliance Status:** **Partially Verified** (controls verified in `authMiddleware.ts`, `index.ts`, `permissions.ts`, `api.ts`; `prompt19Security.test.ts` and `r3r4Validation.test.ts` not executed here).
- **Gaps & Improvements:** No schema-validation library (e.g., `zod`) on Express request bodies (manual `if` checks in `api.ts`); dev fallback secrets exist when `NODE_ENV !== 'production'`.

### R5 – Telugu and Hindi Support and Accessibility (5 pts)
- **Findings:**
  - **3-layer localization:** `I18nContext.tsx` provides EN / TE (`తెలుగు`) / HI (`हिन्दी`) UI dictionaries across portals, plus `HeroOfflineTranslatePlugin.java` (Google ML Kit `translate:17.0.3`) for offline free-text translation.
  - **TTS:** `GlobalAccessibilityControls.tsx` and `I18nContext.tsx` use Web Speech API (`en-IN`, `te-IN`, `hi-IN`) on web and `HeroTtsPlugin.java` (`android.speech.tts.TextToSpeech`) natively on Android.
  - **360 px & accessibility:** Floating control bar uses `max-w-[calc(100vw-16px)]`, `aria-label`, `aria-pressed`, `role="region"`, and `Escape` key support.
  - **Onboarding:** 5-step onboarding modal in `GlobalAccessibilityControls.tsx` with replay button (`openOnboarding`).
- **Compliance Status:** **Partially Verified** (implementation verified in code; Lighthouse score `96/100` is reported in `docs/TESTING_AND_VALIDATION.md` but not re-run here, and some secondary table cells/PDF text remain English-only).

### NFR – Performance, Automated Tests and One-Command Setup (4 pts)
- **Findings:**
  - **One-command setup & tests:** Root `package.json` defines `install:all`, `build:all`, `test:all`, `perf:check`; `Dockerfile` and `docker-compose.yml` configure ports `5001` and `3005` with `/data/hero.db` volume and healthcheck; `start_hero_offline.bat` / `.command` provide offline launch.
  - **Execution status here:** `npm test --prefix backend`, `frontend`, and `safewalk-main` failed immediately with `'tsc' is not recognized` / `'vitest' is not recognized` because `node_modules` are not installed in this checkout.
- **Compliance Status:** **Unable to Verify** (scripts and test files exist—22 backend, 6 frontend, 2 SafeWalk, 1 Android JUnit—but could not execute without installing dependencies).

---

## 4. Performance Assessment

### Investigation of the Reported "43 ms" Measurement
A full repository search for `43 ms` and `60 ms` found **zero occurrences in source code or benchmark scripts**. The only matching figure is in `docs/TESTING_AND_VALIDATION.md`:
> `node scripts/perf-check.mjs <url> 100 10` → `100/100 OK, 557.8 req/s, avg 13.16 ms, p50 8.17 ms, p95 43.90 ms, p99 49.69 ms (SLA < 3000 ms)`

1. **What was measured:** Loopback HTTP `GET /health` response time (`{ status: 'Operational', timestamp }`) via `scripts/perf-check.mjs`.
2. **Timing boundaries:** Client `fetch(url)` start to `await res.text()` completion on `127.0.0.1:5001` (100 requests, concurrency 10).
3. **Devices & network:** Single machine (localhost), **not** two physical devices and **not** P2P or end-to-end Socket.IO message latency.
4. **60 ms threshold:** No 60 ms benchmark exists in code; `perf-check.mjs` enforces `p95 < 3000 ms`.
5. **Verdict:** **Unverified as end-to-end latency** — valid only as a reported local `/health` HTTP `p95` metric.

### Performance Experiments Status
| Experiment | Status in This Audit | Reason / Result |
| :--- | :--- | :--- |
| **R2 Simulation (30 inc / 6 units)** | **Executed** | `41.75%` avg response-time improvement (`105.0m` FCFS → `61.16m` R2) |
| **API `/health` (`perf-check.mjs`)** | **Not Executed** | `backend/node_modules` and `backend/dist` not installed |
| **2-Device Nearby P2P / Dashboard Latency** | **Not Executed** | Requires 2 physical Android devices + running LAN node |

---

## 5. Network Resilience Assessment

| Condition | Behavior | Auto-Recovery | Gap |
| :--- | :--- | :--- | :--- |
| **Complete internet loss** | Local LAN node (`:5001`), SQLite, Nearby P2P (Android), and SafeWalk SMS (`HERO-SOS|`) continue operating | Yes (`CloudSyncService` queues in `cloud_sync_queue`) | Web-only clients cannot use Nearby P2P |
| **Weak / intermittent connectivity** | `SyncClient.ts` outbox retries with backoff; `WorkManager` (`HeroRelayWorker.java`) retries SMS relay | Yes | `localStorage` outbox capped at `MAX_LOCAL_OUTBOX = 200` |
| **Backend `:5001` unavailable** | `OfflineDatabase.ts` + `PeerRelayService.ts` save locally; SafeWalk falls back to SMS/Supabase RPC | Yes on reconnect | `state_admin` login requires online/cloud |
| **Duplicate messages / incidents** | Idempotent `idempotencyKey` + `upsertOfflineIncident()` merge | Automatic | Needs conflict UI if two commanders edit simultaneously |

---

## 6. Data Storage and Integrity Assessment

- **Primary store:** SQLite (`better-sqlite3`) on the command node; PostgreSQL (`supabase/schema.sql`) in cloud mode.
- **Client cache:** `localStorage` + IndexedDB (`Dexie`, `eluru_offline_db`) with `InMemoryTable` fallback.
- **Media / Photos:** Compressed JPEG base64 Data URLs (`compressPhotoForPeerRelay`, 480×360 @ 0.5 quality) stored inline in SQLite/localStorage.
- **IPFS Integration:** **Not Implemented** (0 references in codebase). Content-addressed permanent storage does not exist; media availability depends on local SQLite backups and Supabase sync.
- **Risks:** Inline base64 photos in `localStorage` risk hitting browser WebView quota (`~5–10 MB`) during prolonged outages.

---

## 7. Security and Privacy Assessment

| Severity | Finding | Component | Mitigation |
| :--- | :--- | :--- | :--- |
| **Medium** | No schema-based input validation (e.g., `zod`) on Express routes | `backend/src/routes/api.ts` | Add `zod` validation middleware on `POST`/`PATCH` payloads |
| **Medium** | Dev fallback secrets (`tactical_secret_key`, `hero-gateway-dev-key`) when `NODE_ENV !== 'production'` | `backend/src/middleware/authMiddleware.ts` | Fail fast or generate ephemeral random secrets in dev |
| **Low** | CORS allows all `*.vercel.app` origins | `backend/src/index.ts` | Restrict `HERO_ALLOWED_ORIGINS` to exact production domains |
| **Low** | Inline base64 photo/GPS payloads without per-record encryption at rest on device | `PeerRelayService.ts` | Use encrypted SQLite/IndexedDB or Android Keystore wrapping |
| **Info** | Historical credential files were previously tracked (now gitignored) | `.gitignore` | Ensure Git history is purged & PINs rotated if ever public |

Positive controls verified: `HS256` algorithm pinning, `bcryptjs` hashing, `resolveAuthoritativeUser()` DB re-hydration, `helmet`, `express-rate-limit` (429), sanitized error handler, and `AuditService`.

---

## 8. Scalability & 9. Operational Feasibility Assessment

- **Prototype:** **Feasible** — runs on a single laptop (`node` + SQLite) + Android APKs.
- **Controlled Pilot (1 district / station):** **Feasible with prerequisites** — requires `npm run install:all`, `.env` configuration, physical Android testing of Nearby P2P & SMS Receiver, and splitting `api.ts` for maintainability.
- **Larger Operational Deployment (Statewide, 28 districts / 1,088 stations):** **Not yet production-ready** — single-file SQLite (`better-sqlite3`) and single-process Socket.IO will bottleneck under high concurrent writes and large base64 photo payloads; requires PostgreSQL primary, object storage (S3/MinIO) for media, and horizontal Socket.IO adapter (Redis).

---

## 10. Automated Testing Assessment

- **Existing inventory:** 22 backend test files (`node:test`), 6 frontend test files (`node:test`), 2 SafeWalk test files (`vitest`), 1 Android JUnit file (`HeroAutoRelayUnitTest.java`).
- **Gap:** None of the Node/Vitest/JUnit suites could execute in this audit because dependencies (`node_modules`) are not installed locally, and no Playwright/Cypress browser E2E or physical-device Nearby P2P instrumentation tests exist.

---

## 11. Technical Limitations and Risks

1. **Uninstalled dependencies** prevent immediate test/build verification in this checkout.
2. **Large monolithic files** (`api.ts` 7,900 lines; `IncidentService.ts` 3,369 lines) increase maintenance risk.
3. **PDF non-ASCII stripping** drops Telugu/Hindi characters in `AfterActionPdfService.ts`.
4. **Estimated/simulated data** in 3D GIS (~97% estimated heights) and disaster-intelligence modules.
5. **No IPFS** and inline base64 photo storage risks WebView `localStorage` quota exhaustion.

---

## 12. Recommended Improvements

| Priority | Title | Weakness | Proposed Solution | Affected Files |
| :--- | :--- | :--- | :--- | :--- |
| **P0** | Install deps & verify `test:all` + `perf-check` | `node_modules` absent; unverified local runtime | Run `npm run install:all`, `npm run test:all`, and `perf-check.mjs` | Root workspace |
| **P0** | Two-device physical Nearby P2P & SMS field test | Radio/SMS paths untested in CI | Capture ADB logs & screen recordings for R1 & R3 | `HeroNearbyPeerPlugin.java`, `HERO Receiver` |
| **P1** | Move offline photos from `localStorage` to IndexedDB/Filesystem | 5–10 MB `localStorage` quota risk | Store photo blobs in `OfflineDatabase.ts` (Dexie) | `PeerRelayService.ts`, `OfflineDatabase.ts` |
| **P1** | Add `zod` request validation & strict CORS | Manual validation; broad `*.vercel.app` regex | Add `zod` middleware + exact `HERO_ALLOWED_ORIGINS` | `backend/src/routes/api.ts`, `index.ts` |
| **P2** | Modularize `api.ts` (7,900 lines) | Hard to review and test in isolation | Split into domain routers (`incidents`, `dispatch`, `messages`, `audit`) | `backend/src/routes/` |
| **P2** | Support UTF-8 / transliteration in After-Action PDF | Telugu/Hindi stripped to spaces | Embed Unicode font or include ASCII fallback | `AfterActionPdfService.ts` |
| **P3** | Externalize media storage (S3/MinIO) for scale | Base64 photos bloat SQLite | Store object keys in DB, serve signed URLs | `IncidentService.ts`, `EvidencePipeline.ts` |

---

## 13. Final Validation Matrix

| Requirement | Status | Evidence | Test Result | Gap | Recommended Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **R1 – Offline Reporting & Peer Relay** | **Partially Verified** | `PeerRelayService.ts`, `HeroNearbyPeerPlugin.java`, `OfflineDatabase.ts` | `r1OfflinePeerSync.test.ts` not run (`node_modules` missing) | Physical 2-phone Nearby P2P & `localStorage` quota | Run `test:all` + 2-phone airplane-mode test; move photos to Dexie |
| **R2 – Prioritisation & Allocation** | **Verified** | `R2PriorityService.ts`, `scripts/r2_engine.py` | **PASS:** `r2_engine.py` (`seed=42`) **41.75%** > FCFS; duplicate flagged | Road travel uses `1.30×` Haversine; OR-Tools optional | Run `r2PriorityAllocation.test.ts` after `install:all` |
| **R3 – Command Dashboard & Broadcasts** | **Partially Verified** | `BroadcastPanel.tsx`, `AfterActionPdfService.ts`, `socketManager.ts` | `r3r4Validation.test.ts` not run | Live < 3s latency unmeasured here; PDF strips non-ASCII | Measure WebSocket broadcast latency; add Unicode PDF support |
| **R4 – RBAC & Data Protection** | **Partially Verified** | `authMiddleware.ts`, `permissions.ts`, `index.ts`, `AuditService.ts` | `prompt19Security.test.ts` not run | No `zod` schema validation; dev fallback secrets | Add `zod` validation; run security tests |
| **R5 – TE/HI Support & Accessibility** | **Partially Verified** | `I18nContext.tsx`, `GlobalAccessibilityControls.tsx`, `HeroTtsPlugin.java`, `HeroOfflineTranslatePlugin.java` | Reported Lighthouse `96/100` (not re-run here) | Secondary table cells & PDF remain English | Re-run Lighthouse & native TTS verification |
| **NFR – Perf, Tests & 1-Cmd Setup** | **Unable to Verify** | `package.json`, `docker-compose.yml`, `perf-check.mjs` | `npm test` failed (`tsc`/`vitest` not installed) | `node_modules` not installed in checkout | Run `npm run install:all && npm run test:all` |

---

## 14. Final Technical Verdict

- **Functional Completeness:** Strong across core Phase-2 requirements in source code (R1–R5), with IPFS absent and R2 simulation directly verified.
- **Performance:** R2 simulation solver verified fast and effective (**41.75%** improvement); HTTP/WebSocket latency (including the reported `43 ms` metric) remains **unverified** in this environment until dependencies are installed and benchmarked.
- **Reliability:** Solid local-first queuing and idempotent merge design; requires physical multi-device interruption testing.
- **Security:** Well-structured JWT/RBAC/rate-limiting/audit foundation; add `zod` input validation and tighten production CORS/secrets.
- **Scalability & Operational Feasibility:** Ready for **prototype** and **controlled pilot** once dependencies are installed and field-tested; **not ready** for statewide multi-district production without PostgreSQL primary + external media storage.

### Evidence Collection Checklist (For Team Execution)
1. `npm run install:all`
2. `npm run test:all` (capture full pass count & coverage output)
3. Start backend (`npm run start --prefix backend`) and run `node scripts/perf-check.mjs http://127.0.0.1:5001/health 100 10`
4. Run `npx lighthouse http://127.0.0.1:3005/officer --only-categories=accessibility`
5. Record 2-phone Android airplane-mode Nearby `P2P_CLUSTER` relay + `HERO Receiver` SMS gateway ADB logs
