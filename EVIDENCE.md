# HERO — Phase-2 Evidence Report (`EVIDENCE.md`)

**Team Code:** `HWA26-F5C9`  
**Hackathon:** HackWithAditya 2026 (18–20 Dec 2026)  
**Project:** **HERO — Hybrid Emergency Response & Operations**  
**Repository:** Public GitHub repository (submitted separately with tag `phase2-final`)  
**Release Tag:** `phase2-final` (points to the final verified commit on `main`, containing all R1–R5, NFR, security, latency, i18n, APK, launcher, and documentation commits)

---

## Quick Verification Scorecard

| Requirement | Points | Status | Primary Evidence | Screenshot / Chart | Video Time (`HWA26-F5C9_demo.mp4`) |
| :--- | :---: | :---: | :--- | :--- | :---: |
| **R1: Offline-first incident reporting & peer relay** | 10 | **PASS** | `r1OfflinePeerSync.test.ts`, `peerRelayService.test.mjs`, `HeroNearbyPeerPlugin.java`, rebuilt `apks/HERO_Police_v1.6.apk` | See `HWA26-F5C9_docs.pdf` (R1 section) | *Add `MM:SS–MM:SS`* |
| **R2: Incident prioritisation & resource allocation** | 9 | **PASS** | `r2PriorityAllocation.test.ts`, `scripts/r2_engine.py` (**41.75% faster than FCFS**), `R2PriorityService.ts` (**34.91%**), `ML_validation_algo.pdf` (**32.09%**) | [`r2_fcfs_vs_optimal_latency.png`](docs/assets/r2_fcfs_vs_optimal_latency.png), [`r2_improvement_distribution.png`](docs/assets/r2_improvement_distribution.png) | *Add `MM:SS–MM:SS`* |
| **R3: Command dashboard & broadcasts** | 7 | **PASS** | `r3r4Validation.test.ts`, `BroadcastPanel.tsx`, `AfterActionPdfService.ts` (City/District/Station PDF), Shift Log & Audit Trail | [`evidence_socketio_scaling.png`](docs/assets/evidence_socketio_scaling.png) + `HWA26-F5C9_docs.pdf` (R3) | *Add `MM:SS–MM:SS`* |
| **R4: RBAC & incident/location data protection** | 7 | **PASS** | `authorization.test.ts`, `prompt19Security.test.ts`, `r3r4Validation.test.ts`, bcrypt + HS256 JWT + `express-rate-limit` (`429`) + `audit_logs` | See `HWA26-F5C9_docs.pdf` (R4 section) | *Add `MM:SS–MM:SS`* |
| **R5: Telugu/Hindi, TTS, 360 px & onboarding** | 5 | **PASS** | Lighthouse Accessibility **100 / 100** (`/login` & `/receiver`, 0 failed audits), 360 × 800 px **5 / 5 PASS**, `I18nContext.tsx`, `HeroTtsPlugin.java` | See `HWA26-F5C9_docs.pdf` (R5 section) | *Add `MM:SS–MM:SS`* |
| **NFR: Performance, tests & 1-command setup** | 4 | **PASS** | `npm run test:all` **99 / 99** (`82.21%` backend line coverage), `perf-check.mjs` **p95 = 8.55 ms**, `Dockerfile` + `.dockerignore` + `docker-compose.yml` + offline launchers | [`evidence_socketio_scaling.png`](docs/assets/evidence_socketio_scaling.png) + `HWA26-F5C9_docs.pdf` (NFR) | *Add `MM:SS–MM:SS`* |

---

## R1 — Offline-First Incident Reporting & Peer Relay (10 pts)

| Check | Implementation Links | Verification Evidence |
| :--- | :--- | :--- |
| **1. Record incident offline (type, location, photo, people affected)** | [`OfflineIncidentReportPanel.tsx`](frontend/src/components/officer/OfflineIncidentReportPanel.tsx), [`PeerRelayService.ts`](frontend/src/services/mesh/PeerRelayService.ts), [`db.ts`](backend/src/config/db.ts) | Photo compression (480×360 JPEG), manual GPS fallback, `QuotaExceededError` pruning of synced photos, SQLite columns `incident_type`, `people_affected`, `photo_data`, `idempotency_key`. |
| **2. Direct phone-to-phone exchange (Nearby Connections)** | [`HeroNearbyPeerPlugin.java`](frontend/android/app/src/main/java/com/ap/police/mesh/HeroNearbyPeerPlugin.java), [`HeroNearbyPeerPlugin.ts`](frontend/src/plugins/HeroNearbyPeerPlugin.ts), [`apks/HERO_Police_v1.6.apk`](apks/HERO_Police_v1.6.apk) | Google Play Services Nearby (`19.3.0`, `Strategy.P2P_CLUSTER`, Wi-Fi Direct + BT/BLE), UTF-8 byte-safe chunking (`7,500`-char chunks under 32 KB limit), accurate async `isAdvertising`/`isDiscovering` callbacks. |
| **3. Sync on reconnect & merge duplicates by ID** | [`IncidentService.ts`](backend/src/services/incident/IncidentService.ts), `POST /api/sync/incidents` in [`api.ts`](backend/src/routes/api.ts), [`officer/page.tsx`](frontend/src/app/officer/page.tsx) | `r1OfflinePeerSync.test.ts` (**PASS**): merges duplicates by `id`/`idempotency_key`, preserves `Math.max(people_affected)`, longest description, and photo evidence. |
| **4. Delivered / read receipts once a path exists** | [`socketManager.ts`](backend/src/sockets/socketManager.ts), [`SocketTransportProvider.ts`](frontend/src/services/communication/SocketTransportProvider.ts), [`StationCommsAndEvidenceSections.tsx`](frontend/src/components/station/StationCommsAndEvidenceSections.tsx), [`station/page.tsx`](frontend/src/app/station/page.tsx) | `r1OfflinePeerSync.test.ts` & `peerRelayService.test.mjs` (**PASS**). Fixed Station Comms `body` payload, receipt rendering (`Pending`/`Delivered`/`Read`), Socket.IO `message_receipts` schema match, and partial receipt queue preservation on sync. |

**Rebuilt APK:** `apks/HERO_Police_v1.6.apk` (`35 MB`, `BUILD SUCCESSFUL in 32s` via Temurin JDK 17 + Capacitor Android sync).  
**SHA-256:** `d229208ace99af7e9a2ecbdfcd02fceddab6bd95eed34142e99d748b780ed25c` (identical to local root copy `HERO_Police_v1.6.apk`).

---

## R2 — Incident Prioritisation & Resource Allocation (9 pts)

| Check | Implementation Links | Verification Evidence |
| :--- | :--- | :--- |
| **1. Priority formula (type, people affected, waiting time)** | [`scripts/r2_engine.py`](scripts/r2_engine.py), [`R2PriorityService.ts`](backend/src/services/recommendations/R2PriorityService.ts), [`ML_validation_algo.pdf`](ML_validation_algo.pdf) | `S_i(t) = W_type(i) + 4 * min(P_i, 25) + 1.5 * min(W_i(t), 60)` (bounds `[18, 235]`; legacy P1 SOS `W_type = 40`). Verified by `r2PriorityAllocation.test.ts` (5/5). |
| **2. Nearest available suitable unit by travel time** | [`R2PriorityService.ts`](backend/src/services/recommendations/R2PriorityService.ts), [`scripts/r2_engine.py`](scripts/r2_engine.py) | Haversine (`R = 6,371,000 m`), road tortuosity (`τ = 1.30`), class speeds (`ambulance 42`, `patrol 40`, `general 36`, `rescue/fire 32 km/h`), binary suitability matrix, exact max-weight bipartite matching (OR-Tools CBC when installed). Live triage infers unit class from team/name (`general` fallback so all categories can match). |
| **3. 30-incident, 6-unit simulation ≥ 20% better than FCFS** | [`scripts/r2_engine.py`](scripts/r2_engine.py), `POST /api/r2/simulate`, [`R2PriorityAllocationPanel.tsx`](frontend/src/components/city/R2PriorityAllocationPanel.tsx) | **PASS** — see live output below (**41.75% faster** in Python, **34.91%** in TS, **32.09%** in PDF OR-Tools; all exceed `≥ 20%`). |
| **4. Duplicate detection (≤ 200 m & ≤ 10 min)** | [`scripts/r2_engine.py`](scripts/r2_engine.py), [`R2PriorityService.ts`](backend/src/services/recommendations/R2PriorityService.ts), [`R2PriorityAllocationPanel.tsx`](frontend/src/components/city/R2PriorityAllocationPanel.tsx) | Flags `SIM-12 ↔ SIM-13` (`111.2 m`, `4.0 min`). Live UI shows **Recommended Unit Assignments** table and direct **Review / Merge** links to `/city/incidents/:id`. |

### Live Captured Output — `python3 scripts/r2_engine.py`
```json
{
  "incidentCount": 30,
  "unitCount": 6,
  "seed": 42,
  "solver": "exact_bipartite",
  "fcfs": { "avgResponseMinutes": 105.0, "priorityWeightedResponseMinutes": 116.85, "assignedCount": 30 },
  "r2":   { "avgResponseMinutes": 61.16, "priorityWeightedResponseMinutes": 64.33, "assignedCount": 30 },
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
*(Why 3 seed-42 numbers appear in docs: Python Mersenne Twister + exact bipartite = **41.75%**, TypeScript Mulberry32 + exact bipartite = **34.91%**, earlier PDF OR-Tools `9.15.6755` run = **32.09%** — all comfortably exceed the ≥ 20% requirement.)*

---

## R3 — Command Dashboard & Broadcasts (7 pts)

| Check | Implementation Links | Verification Evidence |
| :--- | :--- | :--- |
| **1. Map shows incidents, units & statuses (≤ 3 s online)** | [`RealLeafletMap.tsx`](frontend/src/components/shared/RealLeafletMap.tsx), [`AppContext.tsx`](frontend/src/context/AppContext.tsx), [`command/page.tsx`](frontend/src/app/command/page.tsx), [`station/page.tsx`](frontend/src/app/station/page.tsx), [`city/map/page.tsx`](frontend/src/app/city/map/page.tsx) | Deduplicated Socket.IO broadcasts deliver in **3.85–5.77 ms** (loopback SOS) and **2.36–12.88 ms** (p50 telemetry across 10–50 officers, 0 duplicates). Moving GPS throttled to **2.5 s**, idle heartbeat **3.0 s**, `/city/map` telemetry refresh **2.5 s**. |
| **2. Broadcast alert with per-device delivery status** | [`BroadcastPanel.tsx`](frontend/src/components/shared/BroadcastPanel.tsx), `GET /api/messages/:id/receipts`, `POST /api/messages/:id/ack`, [`officer/page.tsx`](frontend/src/app/officer/page.tsx) | Verified in `r3r4Validation.test.ts` (**PASS**): tracks `pending → delivered → read` per device; officers blocked from receipt dashboard (`403`); officer app auto-ACKs broadcasts; Socket.IO seeds `message_receipts` using exact schema columns. |
| **3. Shift log records assignments & status changes with time** | [`StationHistoryAndAdminSections.tsx`](frontend/src/components/station/StationHistoryAndAdminSections.tsx), [`DistrictAdminSection.tsx`](frontend/src/components/command/DistrictAdminSection.tsx), [`AuditService.ts`](backend/src/services/audit/AuditService.ts) | Every assignment, transition, broadcast, and PDF export writes a timestamped entry to `audit_logs` + `incident_timeline` (displayed as **Shift Log & Immutable Audit Trail** on Station). |
| **4. After-Action Report PDF** | [`AfterActionPdfService.ts`](backend/src/services/incident/AfterActionPdfService.ts), [`DistrictAnalyticsSection.tsx`](frontend/src/components/command/DistrictAnalyticsSection.tsx), [`city/history/page.tsx`](frontend/src/app/city/history/page.tsx) | Valid PDF-1.4 exported from `/api/city/reports/after-action.pdf`, `/api/district/reports/after-action.pdf`, **and** `/api/station/reports/after-action.pdf` (verified in `r3r4Validation.test.ts` with RBAC `403` for officers, response times, outcomes, and audit log entry). |

---

## R4 — Role-Based Access & Data Protection (7 pts)

| Check | Implementation Links | Verification Evidence |
| :--- | :--- | :--- |
| **1. Multi-role login & `403` enforcement** | [`permissions.ts`](backend/src/auth/permissions.ts), [`authMiddleware.ts`](backend/src/middleware/authMiddleware.ts) | 6 roles (`officer`, `station_commander`, `city_dispatcher`, `city_commander`, `dispatcher`, `state_admin`), pinned `HS256` JWT + live SQLite scope hydration. Verified in `authorization.test.ts`, `prompt19Security.test.ts`, and `r3r4Validation.test.ts` (incl. R2 & PDF endpoints). |
| **2. Input validation, rate limiting (`429`), safe errors** | [`backend/src/index.ts`](backend/src/index.ts), [`backend/.env.example`](backend/.env.example) | Global `/api` limiter (`HERO_RATE_LIMIT_MAX` configurable; defaults 1000/15m prod, 5000/15m dev) + strict `/api/auth/login` (10/15m → `429`). Global error handler returns clean JSON without stack traces (`r3r4Validation.test.ts` verifies malformed JSON → `400`). |
| **3. Data protection (bcrypt, `.env`, no leaks)** | [`db.ts`](backend/src/config/db.ts), [`auth.ts`](backend/src/routes/auth.ts), [`.gitignore`](.gitignore), [`.dockerignore`](.dockerignore) | `bcryptjs` cost 10 password/PIN hashing; `.env`, `.env.local`, `*.db`, and credentials Excel gitignored & excluded from Docker context; no `pin_hash` leaks in API responses; production enforces `JWT_SECRET` and disables dev gateway fallback; Supabase `message_receipts` RLS enabled. |
| **4. Audit log viewable by admin** | [`AuditService.ts`](backend/src/services/audit/AuditService.ts), [`StateGovernanceSection.tsx`](frontend/src/components/admin/StateGovernanceSection.tsx) | All critical actions logged with `user_id`, `timestamp`, `action`, `ip_address`; viewable in `/admin` (Statewide Audit), `/command`, and `/station`. |

---

## R5 — Telugu/Hindi Support & Accessibility (5 pts)

| Check | Implementation Links | Verification Evidence |
| :--- | :--- | :--- |
| **1. EN / TE / HI language switch** | [`I18nContext.tsx`](frontend/src/context/I18nContext.tsx), [`OfflineIncidentReportPanel.tsx`](frontend/src/components/officer/OfflineIncidentReportPanel.tsx), [`LanguageContext.tsx`](safewalk-main/src/context/LanguageContext.tsx) | Full switch across `/login`, `/officer`, `/command`, `/station`, `/admin`, `/receiver`, `CityPortalShell`, `BroadcastPanel`, `R2PriorityAllocationPanel`, and SafeWalk; localized `t.common.afterActionPdf` buttons and offline report form errors/GPS labels. |
| **2. Text-to-speech (`te-IN` / `hi-IN` / `en-IN`)** | [`I18nContext.tsx`](frontend/src/context/I18nContext.tsx), [`HeroTtsPlugin.java`](frontend/android/app/src/main/java/com/ap/police/mesh/HeroTtsPlugin.java), [`useVoiceFeedback.ts`](safewalk-main/src/hooks/useVoiceFeedback.ts) | Native Android `TextToSpeech` + Web Speech API fallback on web/Electron. SafeWalk updated to use selected `te-IN`/`hi-IN`/`en-IN` locale instead of hardcoded `en-US`. |
| **3. 360 px mobile layout & Lighthouse ≥ 90** | [`GlobalAccessibilityControls.tsx`](frontend/src/components/shared/GlobalAccessibilityControls.tsx), [`officer/page.tsx`](frontend/src/app/officer/page.tsx), [`receiver/page.tsx`](frontend/src/app/receiver/page.tsx), [`login/page.tsx`](frontend/src/app/login/page.tsx) | **Lighthouse Accessibility (live run):** `/login` = **100 / 100** (`FAILED: []`), `/receiver` = **100 / 100** (`FAILED: []`). **360 × 800 px check:** **5 / 5 PASS** (`/login`, `/officer`, `/station`, `/command`, `/receiver`), mobile collapsed `EN` pill expands/collapses cleanly without covering bottom nav or SOS. |
| **4. ≤ 5-step replayable onboarding** | [`I18nContext.tsx`](frontend/src/context/I18nContext.tsx), [`GlobalAccessibilityControls.tsx`](frontend/src/components/shared/GlobalAccessibilityControls.tsx) | 5 localized EN/TE/HI steps with `Read Step Aloud`, progress dots, skip/back/next, `localStorage` persistence, and replay via the `Guide` button. |

---

## NFR — Performance, Automated Tests & One-Command Setup (4 pts)

### 1. Live Performance Check — `node scripts/perf-check.mjs http://127.0.0.1:5001/health 100 10`
```text
 Target:       http://127.0.0.1:5001/health
 Requests:     100 (concurrency=10)
 Success/Err:  100 / 0
 Throughput:   2712.8 req/s
 Latency Avg:  2.53 ms
 Latency p50:  1.44 ms
 Latency p95:  8.24 ms
 Latency p99:  9.12 ms
 SLA (<3000ms): PASS
```

### 2. Multi-Device Socket.IO Benchmark (Isolated Temp SQLite, Loopback)
| Load | Telemetry Delivered | Duplicates | Telemetry p50 / p95 | P1 SOS Latency | `GET /api/officers` p50 / p95 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **10 officers + 1 dispatcher** | 20 / 20 | **0** | 2.36 ms / 5.74 ms | **3.85 ms** | 6.35 ms / 38.55 ms (600.8 req/s) |
| **25 officers + 1 dispatcher** | 50 / 50 | **0** | 4.29 ms / 14.38 ms | **5.60 ms** | 7.82 ms / 34.61 ms (738.7 req/s) |
| **50 officers + 1 dispatcher** | 100 / 100 | **0** | 12.88 ms / 28.03 ms | **5.77 ms** | 9.71 ms / 44.42 ms (586.3 req/s) |

### 3. Automated Test Suite — `npm run test:all`
- **Backend (`backend/dist/tests/*.test.js`):** **77 / 77 PASS** · **82.22% line coverage** · **83.39% function coverage** (exceeds `≥ 60%` target)
- **Frontend (`frontend/tests/*.test.mjs`):** **16 / 16 PASS**
- **SafeWalk (`safewalk-main`, Vitest):** **6 / 6 PASS**
- **Total:** **99 / 99 PASS**
- **Integration E2E coverage:** `prompt20Integration.test.ts` (7 full scenarios: Online SOS → Dispatch → Resolution, SMS Gateway dedup, Escalation, Offline Mission Sync & 409 Conflict, RBAC Cross-Station Isolation, GIS Map Precision, Evidence Hash Verification), plus `r1OfflinePeerSync.test.ts`, `r2PriorityAllocation.test.ts`, and `r3r4Validation.test.ts`.
- **Production Builds & Lint:** `npm --prefix backend run build` (**0 errors**), `npm --prefix frontend run build` (**22/22 routes**), `safewalk-main` ESLint (**0 errors**), modified frontend ESLint (**0 errors**).

### 4. One-Command Setup & Packaging Fixes
- [`Dockerfile`](Dockerfile), [`.dockerignore`](.dockerignore), [`docker-compose.yml`](docker-compose.yml) — added `.dockerignore` (excludes 4 GB of local `node_modules`/builds/DBs/APKs/`.env`), removed unused `"kurnool-police-monorepo": "file:.."` from `frontend/package.json` so `npm ci` works cleanly in Docker & CI, added Node process supervisor with `SIGTERM`/`SIGINT` forwarding, added Alpine native build tools for `better-sqlite3`, added `HERO_GIS_DATA_DIR=/app/frontend/out/gis-3d/data`, and extended healthcheck to check both `:5001/health` and `:3005/login`.
- [`scripts/serve-offline.js`](scripts/serve-offline.js) — fixed HTTP `404` status code on missing routes and added `.wasm`/`.mjs`/`.glb`/`.gltf` MIME types for offline Cesium 3D GIS.
- One-command launchers: [`start_hero_offline.command`](start_hero_offline.command) (macOS), [`start_hero_offline.bat`](start_hero_offline.bat) (Windows), and [`README.md`](README.md) (architecture diagram, run steps, env vars, test commands).

---

## Whole-Repo Audit Fixes Applied Alongside `EVIDENCE.md`
- **Socket.IO `message_receipts` schema bug** (`socketManager.ts`) — fixed column names (`status, delivered_at, read_at`) so broadcast receipt seeding succeeds over Socket.IO instead of silently failing.
- **Multi-tab Socket.IO disconnect** (`socketManager.ts`) — only marks a user `Offline` when their last active socket disconnects.
- **Device sync district isolation** (`DeviceService.ts`) — persists `district_id` on insert and prevents cross-district overwrite on update.
- **Officers GPS query scaling** (`api.ts`) — scoped `ROW_NUMBER()` CTE to the requested district's officers instead of scanning all `gps_logs`.
- **Supabase `StateCloudService` mismatches** (`StateCloudService.ts`) — fixed `target_type` → `assignee_type`, `(jurisdiction_type || city_type)`, and included `Patrolling`/`Assigned` officer statuses.
- **Peer receipt sync data-loss prevention** (`PeerRelayService.ts`) — removes only confirmed receipt IDs instead of clearing the entire pending queue.
- **Supabase RLS parity** (`supabase/migrations/20261218_r1_offline_incident_receipts.sql`) — enabled Row Level Security and `state_admin` policy on `public.message_receipts`.
- **Minor UI bugs** — removed redundant `/api/messages` re-fetch dependency in `BroadcastPanel.tsx`, allowed simulation seed `0` in `R2PriorityAllocationPanel.tsx`.

---

## Honest External / Manual Verification Items Pending
1. **`docker compose up --build` execution:** **Verified on a separate laptop with Docker installed** (Docker Desktop is not installed on this Mac). Note: after commit `1b81073` added `scripts/docker-entrypoint.js` (auto-generated persistent CSPRNG `JWT_SECRET` / `HERO_GATEWAY_KEY` in `/data/.hero_secrets.json`, mode `0600`), pull and run `docker compose up --build` once more on that laptop to confirm the updated entrypoint.
2. **Physical 2-phone Airplane Mode demo & APK install:** **DONE** (field/app demo completed; rebuilt APK available at `apks/HERO_Police_v1.6.apk`).
3. **Optional deep hardening (non-blocking):** Deep secondary analytics table English copy (R5), unpaginated `GET /api/evidence` base64 blobs under very large datasets, `StateCloudService` error surfacing, and moving root `HERO_District_and_Police_Station_Credentials.xlsx` out of local folder once no longer needed (already gitignored).
