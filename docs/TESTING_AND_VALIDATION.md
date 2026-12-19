# Testing, Validation, and Known Limitations

All build and test results below were **executed directly during this validation audit** with zero modifications to application source code.

---

## 1. Automated Verification Results Summary

| Check | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **Backend Build** | `npm run build --prefix backend` | **PASS** | `tsc` compiled cleanly and copied `ap_police_stations.json` to `dist/data/` (exit code `0`) |
| **Backend Test Suite** | `node --test backend/dist/tests/*.test.js` | **PARTIAL (68/71 pass, 3 fail)** | See breakdown below (`2` failures in `prompt20Integration.test.js`; `1` stale compiled file `r2PriorityAllocation.test.js` not present in `src/tests/`) |
| **Frontend Typecheck** | `npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json` | **PASS** | Zero TypeScript errors (`TSC_OK`, exit code `0`) |
| **Frontend Unit Tests** | `npm test --prefix frontend` | **PASS (16/16)** | `cityMapUtils`, `gisAnalysisUtils`, `missionOfflineQueue`, `peerRelayService`, `sosTrailUtils`, `syncClient` (`50.5ms`, 0 failures) |
| **SafeWalk Unit Tests** | `npm test --prefix safewalk-main` | **PASS (6/6)** | `example.test.ts` (1), `heroProtocol.test.ts` (5) via Vitest `3.2.4` (0 failures) |

*(Note: No code was modified to fix failing backend tests, in compliance with the repository code freeze.)*

---

## 2. Backend Test Failure Details

### A. Active Source Test Failures (2 failures in 1 file)
In `backend/src/tests/prompt20Integration.test.ts` (compiled to `backend/dist/tests/prompt20Integration.test.js`):
1. **`Scenario A: Full Online SOS -> City Ack & Verify -> Dispatch -> Station & Officer Execution -> Resolution & Audit`**
   - Failed assertion at `backend/dist/tests/prompt20Integration.test.js:213`: `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: 409 !== 201`.
2. **`Scenario D: Offline Field Mission batch sync, idempotency replay, and conflict detection`**
   - Failed assertion at `backend/dist/tests/prompt20Integration.test.js:476`: `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: 409 !== 201`.

### B. Stale Compiled Build Artifact (1 failure)
- `backend/dist/tests/r2PriorityAllocation.test.js` **does not have a corresponding file in `backend/src/tests/`**.
- It failed with `Error: R2 OR-Tools optimizer directory not found.` because `npm run build --prefix backend` invokes `tsc` without cleaning `dist/` first.
- Counting only active source tests in `backend/src/tests/*.ts`, the result is **68 passed, 2 failed (70 tests)**.

*(Sandbox note: Backend HTTP tests require binding and connecting to `127.0.0.1` ephemeral ports; they initially hit `EPERM` inside network-isolated sandboxes and were re-executed with loopback access enabled.)*

---

## 3. Components Not Executed in This Automated Audit

The following exist in the repository but require external hardware, cloud credentials, or GUI/build toolchains not executed here:

- **Android Native Builds & Runtime:** `HERO_Police_v1.6.apk` (Nearby Connections `P2P_CLUSTER` Wi-Fi Direct/BLE), `HERO_Receiver_v1.0.apk` (`SMS_RECEIVED` priority 999, `NotificationListenerService`, `WorkManager`), `SafeWalk_HERO.apk` (native SIM SMS, accelerometer crash detection, microphone audio recording), and JUnit tests (`HeroAutoRelayUnitTest.java`).
- **iOS Native Project:** `safewalk-main/ios/` (requires macOS Xcode build/signing).
- **Electron Desktop Shell & Packaging:** `npm run electron:start` / `electron:package` (GUI runtime not launched).
- **Next.js Full Static Rebuild:** `npm run build --prefix frontend` (existing `frontend/out/` verified present; skipped rebuild to avoid altering pre-existing output artifacts).
- **3D GIS Rebuild:** `npm run build:gis3d` (skipped to avoid rewriting tracked files under `frontend/public/gis-3d/`).
- **Live Cloud & External APIs:** Supabase Edge Function (`district-sync`), live Open-Meteo / RainViewer / AWS Terrarium fetches, and optional Twilio/WhatsApp Vercel function (`safewalk-main/api/send-alert.ts`).

---

## 4. Existing Test Suites Inventory

- **Backend (`backend/src/tests/`, 20 files):** `authorization`, `cityDashboardIntake`, `cityHierarchy`, `dispatchManagement`, `districtPortalRestructuring`, `incidentWorkspace`, `phase4Verification`, `prompt09CityOps`, `prompt13Integration`, `prompt14Integration`, `prompt15Sync`, `prompt16CityMap`, `prompt17AdvancedGis`, `prompt19Security`, `prompt20Integration`, `r1OfflinePeerSync`, `sosPing`, `statePortalRestructuring`, `stationAndReceiverRestructuring`, `unifiedArchitecture` (plus `backend/tests/verify-all.ts`).
- **Frontend (`frontend/tests/`, 6 files):** `cityMapUtils.test.mjs`, `gisAnalysisUtils.test.mjs`, `missionOfflineQueue.test.mjs`, `peerRelayService.test.mjs`, `sosTrailUtils.test.mjs`, `syncClient.test.mjs`.
- **SafeWalk (`safewalk-main/src/test/`, 2 test files):** `example.test.ts`, `heroProtocol.test.ts`.
- **Android Unit Tests:** `frontend/android/app/src/test/java/com/ap/police/mesh/HeroAutoRelayUnitTest.java`.

---

## 5. Honest Disclosures: Heuristics, Simulations & Static Data

1. **Dispatch Recommendation Engine (`HeuristicRecommendationService.ts`):** Uses deterministic Haversine distance, workload count, and availability rules. It is **not** a machine-learning or OR-Tools optimization model.
2. **Disaster Intelligence Modules (`frontend/src/components/intelligence/`):**
   - `DamBreakIntelligence.tsx` explicitly models **simulated** peak outflow (`simulatedPeakCumecs`) and surge stage rise.
   - `FlashFloodIntelligence.tsx` supports a **simulated** 3-hour rainfall boost slider and falls back to static DEM metrics when AWS Terrarium is unreachable.
3. **3D GIS Reference Datasets (`gis-3d-explorer/public/data/`, `frontend/public/gis-3d/data/`):** As documented in `scripts/clean-geojson.mjs`, OpenStreetMap building heights are ~97% estimated (flagged by `height_estimated`), and emergency facility entries include `data_status: 'seed'` demo records alongside the AP police-station dataset.

---

## 6. Known Limitations & Repository Hygiene Findings

### Pre-Existing Uncommitted Working Tree State (Left Untouched)
Prior to this documentation/organization task, the repository already had:
- **Modified tracked files:** `backend/src/services/sync/CloudSyncService.ts`, `frontend/src/app/command/page.tsx`, `frontend/src/services/sync/SyncClient.ts` (37 insertions, 4 deletions).
- **Untracked SQLite backup files:** `backend/eluru.db.pre-city-migration-*.bak*` (5 files).

### Security & Secrets Hygiene (Action Recommended Before Public Release)
- **`HERO_District_and_Police_Station_Credentials.xlsx`** (root) and **`backend/src/data/hero_credentials.csv`** are **tracked in Git**. They were not opened, copied, or exposed in documentation; maintainers should review whether they contain sensitive or real operational credentials before public sharing.
- **Development Fallback Secrets:** `backend/src/middleware/authMiddleware.ts` falls back to dev values for `JWT_SECRET` and `HERO_GATEWAY_KEY` when `NODE_ENV !== 'production'` (throws/disables in production). `backend/src/routes/api.ts` (`/credentials/directory`) also uses a dev fallback if `HERO_DEFAULT_PIN` is unset. `safewalk-main/src/config/heroConfig.ts` and `.env.example` contain default dev values.
- **`backend/.env` and `frontend/.env.local`** are properly **gitignored** (not tracked in Git).

### Duplicate & Clutter Artifacts Detected (Preserved, Not Deleted)
- **Root-level gitignored APKs:**
  - `HERO_Police_v1.6.apk` (root) is **byte-identical** to `apks/HERO_Police_v1.6.apk` (SHA-256 `f5d66aff97f83e91d3ee02a3618e9d84ac3a69b4539a634bc9643a18a9b8f8a0`).
  - `HERO_Receiver_v1.0.apk` (root) is **byte-identical** to `apks/HERO_Receiver_v1.0.apk` (SHA-256 `af4d44896b3342be7178188d90ccb8d135ef08fd7ad418f1aa790107f3309d3d`).
  - `SafeWalk_HERO_Standalone.apk` (root, Nov 29, 6.3 MB) is an older distinct build compared to `apks/SafeWalk_HERO.apk` (Dec 18, 7.2 MB).
- **Duplicate image:** `docs/assets/hero_bg.png` (moved from root) is **byte-identical** to `frontend/public/hero-bg.png` (SHA-256 `b745cc2917b06847320665b0041f680c60b3ab1e62d62ef2c7e44511c840130d`).
- **Stale compiled backend files:** `backend/dist/tests/r2PriorityAllocation.test.js` and `backend/dist/services/incident/R2PriorityService.js` remain in gitignored `backend/dist/`.
- **Legacy naming across monorepo:** Root/backend package names still use `kurnool-police-*`, folder is `Eluru-police-main`, default hub is `Eluru District Hub` (`d_eluru`), and 3D GIS demo covers Aditya University / Kakinada.
- **Duplicate SQLite DDL:** `backend/src/config/db.ts` repeats `CREATE TABLE IF NOT EXISTS` statements for `district_operational_settings`, `station_operational_settings`, `receiver_devices`, and `receiver_diagnostic_logs`.
- **Previously noted UI/service bugs (from archived audit `docs/reference/HERO_COMPLETE_SYSTEM_ARCHITECTURE_DOCUMENT.md`):**
  - `frontend/src/app/station/page.tsx` creates a duplicate `SocketTransportProvider` and listens for `'message:receive'` instead of `'message:received'`.
  - `StatePortalService.ts` lacks `StateCloudService` cloud-mode fallbacks for `fetchEscalationDetail`, `respondToEscalation`, and `updateStateUser`.
