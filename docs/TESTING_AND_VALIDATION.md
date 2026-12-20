
# Testing, Validation, and Known Limitations

All build and test results below were **executed directly** after cross-platform Windows build/teardown fixes, R2 priority & simulation implementation (`R2PriorityService.ts`, `scripts/r2_engine.py`, `r2PriorityAllocation.test.ts`), R5 multi-portal localization, and Lighthouse accessibility verification.

---

## 1. Automated Verification Results Summary

| Check | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **One-Command Suite (`test:all`)** | `npm run test:all` | **PASS (99/99)** | Backend `77/77` + Frontend `16/16` + SafeWalk `6/6` with Node built-in coverage (`82.32%` backend lines, `83.37%` funcs, `> 60%` target) |
| **R2 Simulation (`r2_engine.py`)** | `python scripts/r2_engine.py` | **PASS** | 30 incidents / 6 units (seed 42): FCFS `105.0 min` vs. R2 `61.16 min` (**41.75% faster**, target `≥ 20%`); duplicate `SIM-12`/`SIM-13` flagged (`111.2 m`, `4.0 min`) |
| **Performance Benchmark** | `node scripts/perf-check.mjs <url> 100 10` | **PASS** | `100/100` OK, `2712.8 req/s`, avg `2.53 ms`, **p50 `1.44 ms`**, **p95 `8.24 ms`**, p99 `9.12 ms` (SLA `< 3000 ms`) |
| **Lighthouse Accessibility** | `npx lighthouse <url> --only-categories=accessibility` | **PASS (100 / 100)** | Verified against `scripts/serve-offline.js` static export on `/login` (**100**, 0 failing audits) and `/receiver` (**100**, 0 failing audits); 360 × 800 px check **5/5 PASS** |
| **Frontend Typecheck & Build** | `npx --prefix frontend tsc --noEmit` & `npm run build --prefix frontend` | **PASS** | Zero TypeScript errors; `22/22` static routes exported cleanly |
| **Frontend & SafeWalk ESLint** | `npm run lint --prefix frontend` & `npm run lint --prefix safewalk-main` | **PASS (0 errors)** | Both apps pass ESLint with 0 errors |
| **Docker Compose Setup** | `Dockerfile`, `docker-compose.yml` | **Configured** | Not built locally in this environment (no Docker daemon executed) |

**Total automated tests passing:** **99 / 99** (`77` backend + `16` frontend + `6` SafeWalk).

### R5 Accessibility & Localization Verification Notes
- **Implemented:** Global EN / TE (`తెలుగు`) / HI (`हिन्दी`) `I18nContext`, mobile-collapsible 360px-safe accessibility bar, Web Speech API TTS (`en-IN`, `te-IN`, `hi-IN`) + native Android `HeroTtsPlugin` / ML Kit `HeroOfflineTranslatePlugin`, 5-step replayable onboarding modal (`localStorage` persisted), `Noto_Sans_Devanagari` + `Noto_Sans_Telugu` fonts, `overflow-x-hidden` on root `body`, viewport zoom enabled, and localized headers/nav/controls across `/login`, `/officer`, `/command`, `/city/*`, `/station`, `/admin`, `/receiver`, `BroadcastPanel`, and `R2PriorityAllocationPanel`.
- **Lighthouse Accessibility Score:** **100 / 100** on `/login` and **100 / 100** on `/receiver` (0 failing audits, exceeds `≥ 90`). Deep secondary table cells still retain some English operational terminology.

---

## 2. Issues Resolved During Validation Hardening

1. **`prompt20Integration.test.ts` Scenario A & D (`409 !== 201`) — FIXED:**
   - **Root cause:** `IncidentService.ts` auto-assigns incoming campus SOS alerts (`asg_auto_<alertId>_ps_kkd_aditya_hackathon`) to the station's officer with the newest `last_heartbeat`, so manual `POST /api/incidents/:id/assignments` for that same officer legitimately triggered duplicate-prevention (`409`).
   - **Fix:** Added a dedicated `u_p20_auto_standby` fixture officer (`last_heartbeat = now + 10000`) in [`backend/src/tests/prompt20Integration.test.ts`](../backend/src/tests/prompt20Integration.test.ts) without weakening production duplicate-prevention or auto-routing.
2. **Stale compiled test artifact (`backend/dist/tests/r2PriorityAllocation.test.js`) — FIXED:**
   - Rebuilt `backend/dist/` from scratch (`rm -rf backend/dist && npm run build --prefix backend`).
3. **Station Workspace real-time chat listener typo — FIXED:**
   - Updated `clientEventBus.subscribe('message:receive', onRealtime)` → `'message:received'` in [`frontend/src/app/station/page.tsx`](../frontend/src/app/station/page.tsx) to match `SocketTransportProvider.ts`, `officer/page.tsx`, and `command/page.tsx`.
4. **Duplicate SQLite DDL blocks — FIXED:**
   - Removed redundant second `CREATE TABLE IF NOT EXISTS` definitions for `district_operational_settings`, `station_operational_settings`, `receiver_devices`, and `receiver_diagnostic_logs` (plus duplicate index) in [`backend/src/config/db.ts`](../backend/src/config/db.ts).
5. **Untracked SQLite migration backups — CLEANED:**
   - Removed the 5 untracked `backend/eluru.db.pre-city-migration-*.bak*` files.

---

## 3. Components Not Executed in This Automated Audit

The following exist in the repository but require external hardware, cloud credentials, or GUI/build toolchains not executed here:

- **Android Native Builds & Runtime:** `HERO_Police_v1.6.apk` (Nearby Connections `P2P_CLUSTER` Wi-Fi Direct/BLE), `HERO_Receiver_v1.0.apk` (`SMS_RECEIVED` priority 999, `NotificationListenerService`, `WorkManager`), `SafeWalk_HERO.apk` (native SIM SMS, accelerometer crash detection, microphone audio recording), and JUnit tests (`HeroAutoRelayUnitTest.java`).
- **iOS Native Project:** `safewalk-main/ios/` (requires macOS Xcode build/signing).
- **Electron Desktop Shell & Packaging:** `npm run electron:start` / `electron:package` (GUI runtime not launched).
- **Next.js Full Static Rebuild:** `npm run build --prefix frontend` — **PASS** (`22/22` static routes exported to `frontend/out/`).
- **3D GIS Rebuild:** `npm run build:gis3d` (skipped to avoid rewriting tracked files under `frontend/public/gis-3d/`).
- **Live Cloud & External APIs:** Supabase Edge Function (`district-sync`), live Open-Meteo / RainViewer / AWS Terrarium fetches, and optional Twilio/WhatsApp Vercel function (`safewalk-main/api/send-alert.ts`).

---

## 4. Existing Test Suites Inventory

- **Backend (`backend/src/tests/`, 22 files, 77 tests):** `authorization`, `cityDashboardIntake`, `cityHierarchy`, `dispatchManagement`, `districtPortalRestructuring`, `incidentWorkspace`, `phase4Verification`, `prompt09CityOps`, `prompt13Integration`, `prompt14Integration`, `prompt15Sync`, `prompt16CityMap`, `prompt17AdvancedGis`, `prompt19Security`, `prompt20Integration`, `r1OfflinePeerSync`, `r2PriorityAllocation`, `r3r4Validation`, `sosPing`, `statePortalRestructuring`, `stationAndReceiverRestructuring`, `unifiedArchitecture`.
- **Frontend (`frontend/tests/`, 6 files, 16 tests):** `cityMapUtils.test.mjs`, `gisAnalysisUtils.test.mjs`, `missionOfflineQueue.test.mjs`, `peerRelayService.test.mjs`, `sosTrailUtils.test.mjs`, `syncClient.test.mjs`.
- **SafeWalk (`safewalk-main/src/test/`, 2 test files, 6 tests):** `example.test.ts`, `heroProtocol.test.ts`.
- **Android Unit Tests:** `frontend/android/app/src/test/java/com/ap/police/mesh/HeroAutoRelayUnitTest.java`.

---

## 5. Honest Disclosures: Heuristics, Simulations & Static Data

1. **Dispatch Recommendation Engine (`HeuristicRecommendationService.ts` vs `R2PriorityService.ts`):** `HeuristicRecommendationService.ts` uses deterministic Haversine distance, workload count, and availability rules. `R2PriorityService.ts` and `scripts/r2_engine.py` implement the weighted priority formula, road-adjusted travel time, suitability matrix, exact bipartite/OR-Tools assignment, and 200 m / 10 min duplicate detection.
   - *Note on seed-42 simulation figures:* `ML_validation_algo.pdf` reports **32.09%** improvement (OR-Tools `9.15.6755`, earlier generator), `R2PriorityService.ts` reports **34.91%** (TypeScript Mulberry32 PRNG), and `scripts/r2_engine.py` reports **41.75%** (Python Mersenne Twister + exact bipartite). All three exceed the `≥ 20%` requirement.
2. **Disaster Intelligence Modules (`frontend/src/components/intelligence/`):**
   - `DamBreakIntelligence.tsx` explicitly models **simulated** peak outflow (`simulatedPeakCumecs`) and surge stage rise.
   - `FlashFloodIntelligence.tsx` supports a **simulated** 3-hour rainfall boost slider and falls back to static DEM metrics when AWS Terrarium is unreachable.
3. **3D GIS Reference Datasets (`gis-3d-explorer/public/data/`, `frontend/public/gis-3d/data/`):** As documented in `scripts/clean-geojson.mjs`, OpenStreetMap building heights are ~97% estimated (flagged by `height_estimated`), and emergency facility entries include `data_status: 'seed'` demo records alongside the AP police-station dataset.

---

## 6. Remaining Open Items & Hygiene Notes

- **Credential files untracked & gitignored:** `HERO_District_and_Police_Station_Credentials.xlsx` and `backend/src/data/hero_credentials.csv` were removed from Git tracking (`git rm --cached`) and added to `.gitignore` (preserved locally only). **Important:** If already pushed to older commits on a public remote, purge them from Git history (e.g., `git filter-repo`) and rotate any real PINs/keys. `.env` files are gitignored and `.env.example` templates are provided for all 3 apps.
- **Development fallback secrets:** `backend/src/middleware/authMiddleware.ts` falls back to dev values for `JWT_SECRET` and `HERO_GATEWAY_KEY` when `NODE_ENV !== 'production'` (fails closed in production).
- **Duplicate artifacts (preserved, not deleted):**
  - Root gitignored `HERO_Police_v1.6.apk` and `HERO_Receiver_v1.0.apk` are byte-identical (SHA-256) to copies in `apks/`; `SafeWalk_HERO_Standalone.apk` is an older distinct build.
  - `docs/assets/hero_bg.png` is byte-identical to `frontend/public/hero-bg.png`.
- **Legacy naming across monorepo:** Root/backend package names still use `kurnool-police-*`, folder is `Eluru-police-main`, default hub is `Eluru District Hub` (`d_eluru`), and 3D GIS demo covers Aditya University / Kakinada.
- **License:** Project source is licensed under the **MIT License** ([`LICENSE`](../LICENSE)), with open-source components and OSM geospatial datasets attributed in [`NOTICE`](../NOTICE).
