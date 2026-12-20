# HERO – Technical Validation, Performance Testing & Operational Reliability Evaluation

**Project:** HERO – Hybrid Emergency Response & Operations  
**Team:** 404 TEAM NAME NOT FOUND (`HWA26-F5C9`)  
**Repository:** `https://github.com/srinivas191206/HERO` (audited at commit `52b232e`)  
**Audit Environment:** Windows (`Node v24.13.0`, `Python 3.13.0`; `node_modules` and `backend/dist` not installed in this local checkout)

---

## 1. Executive Summary

HERO is a local-first, cloud-synchronized emergency response, citizen SOS relay, and disaster-intelligence platform built as a multi-app monorepo. Direct source inspection confirms genuine implementations of offline SQLite persistence, Google Nearby Connections `P2P_CLUSTER` phone-to-phone relay (Android), mathematical incident prioritization & bipartite resource allocation (R2), Socket.IO command dashboards with per-device broadcast receipts and PDF-1.4 after-action reporting (R3), 6-role RBAC with `HS256` JWT + SQLite re-hydration and `express-rate-limit` (R4), and EN/TE/HI localization with native Android TTS & ML Kit translation (R5).

In this local audit environment, **10 independent R2 simulation trials** (`scripts/r2_engine.py --json`, `seed = 1..10`, 30 incidents and 6 units per trial) were executed directly, demonstrating a **30.36% mean response-time improvement** (`SD = 4.6%`, range `21.32%–41.73%`, `100%` pass rate against the `≥ 20%` target) over First-Come-First-Served (FCFS). Node/Vitest/HTTP/Socket.IO suites could not be executed locally because `node_modules` are absent in this checkout; prior results documented in [`EVIDENCE.md`](../EVIDENCE.md) are cited explicitly as **reported** rather than re-measured. **IPFS**, **Blockchain**, and **MANET routing protocols (AODV/OLSR/BATMAN-adv)** are **not implemented** in the codebase.

---

## 2. Project Overview & 3. System Architecture

| Component | Path | Technology | Role |
| :--- | :--- | :--- | :--- |
| **Command Node** | `backend/` | Node.js, Express 4.19, Socket.IO 4.7, `better-sqlite3` | REST API (`:5001`), scoped WebSockets, RBAC, R2 solver, PDF-1.4 export, 20s `CloudSyncService` |
| **Unified Command UI** | `frontend/` | Next.js 16.2.7 (`output: 'export'`), React 19, Tailwind 4, Leaflet, Dexie | 6 portals: `/admin`, `/command`, `/city/*`, `/station`, `/officer`, `/receiver` |
| **Desktop Shell** | `frontend/electron.js` | Electron 42.4.1 | Spawns local backend + static UI |
| **Android Field & Bridge** | `frontend/android/` | Capacitor 8.4, Java (`com.ap.police.mesh`) | `HeroNearbyPeerPlugin` (`P2P_CLUSTER`), `HeroTtsPlugin`, `HeroOfflineTranslatePlugin` (ML Kit `17.0.3`), `HERO Receiver` SMS/WorkManager |
| **Citizen SOS App** | `safewalk-main/` | React 18, Vite 5, Capacitor 8 | Panic, crash, and voice triggers; dual HTTPS + SMS (`HERO-SOS|`) |
| **3D GIS Explorer** | `gis-3d-explorer/` | CesiumJS 1.124, Vite 6 | Static bundle in `frontend/public/gis-3d/` embedded via `iframe` `postMessage` |
| **State Cloud** | `supabase/` | PostgreSQL, Deno Edge Function (`district-sync`) | Statewide relational store, RLS, `ingest_safewalk_sos` RPC |

---

## 4. Verified Implementation Inventory

| Capability | Classification | Evidence / Notes |
| :--- | :--- | :--- |
| **Citizen SOS (HTTPS + SMS)** | **IMPLEMENTED** | `safewalk-main/`, `POST /api/incidents/sos-ping`, `HERO Receiver` SMS gateway |
| **Offline Incident Capture & Nearby P2P Relay** | **IMPLEMENTED** | `PeerRelayService.ts`, `HeroNearbyPeerPlugin.java` (`Strategy.P2P_CLUSTER`, Wi-Fi Direct + BT/BLE, no internet required) |
| **MANET Mesh Routing (AODV/OLSR/BATMAN-adv)** | **NOT IMPLEMENTED** | Zero references in codebase; Nearby Connections is direct `P2P_CLUSTER` exchange, not multi-hop MANET routing |
| **Voice Communication (PTT)** | **PARTIALLY IMPLEMENTED** | `frontend/src/app/officer/page.tsx` (`getUserMedia` + `AudioContext` + Socket.IO `voice:stream_received`, plus `MOCK_SPEECH:` fallback); requires LAN/backend `:5001` |
| **Incident Prioritisation & R2 Allocation** | **IMPLEMENTED** | `R2PriorityService.ts`, `scripts/r2_engine.py` (verified live across 10 seeds) |
| **Command Map, Broadcasts, Receipts & PDF** | **IMPLEMENTED** | `RealLeafletMap.tsx`, `BroadcastPanel.tsx`, `AfterActionPdfService.ts` |
| **RBAC, Rate Limiting, Audit Logging** | **IMPLEMENTED** | `authMiddleware.ts`, `permissions.ts`, `index.ts`, `AuditService.ts` |
| **EN / TE / HI Localization, TTS & Onboarding** | **IMPLEMENTED** | `I18nContext.tsx`, `HeroTtsPlugin.java`, `HeroOfflineTranslatePlugin.java`, `GlobalAccessibilityControls.tsx` |
| **Image Compression & Local Storage** | **PARTIALLY IMPLEMENTED** | Compressed JPEG base64 Data URLs in SQLite/`localStorage` (5–10 MB WebView quota risk) |
| **IPFS Media Storage** | **NOT IMPLEMENTED** | Zero IPFS code or dependencies found anywhere in repository |
| **Blockchain Evidence Integrity** | **NOT IMPLEMENTED** | Zero blockchain/smart-contract code found; uses standard DB hashes/audit logs |

---

## 5. Testing Environment & 6. Testing Methodology

- **Executed in This Audit:**
  - `scripts/r2_engine.py --json` (`seed = 1..10`, 30 incidents, 6 units per trial; `n = 10` trials = 300 simulated incidents).
- **Blocked in This Checkout (Missing `node_modules`):**
  - `npm test --prefix backend`, `npm test --prefix frontend`, and `npm test --prefix safewalk-main` failed with `'tsc' is not recognized` / `'vitest' is not recognized`.
  - Live HTTP/Socket.IO load tests (`scripts/perf-check.mjs`) require `npm run install:all` and a running backend on `:5001`.
- **External Hardware Required:**
  - 2+ physical Android devices for Nearby `P2P_CLUSTER` range/throughput, `HERO Receiver` cellular SMS, audio PESQ/WER, and battery/RAM profiling.

---

## 7. Communication Performance Results (Category A)

- **A1–A2 (Message Latency & Reliability):** **NOT TESTED locally** (`node_modules` absent). `EVIDENCE.md` *reports* isolated loopback Socket.IO benchmarks (10–50 officers): telemetry `p50` `2.36–12.88 ms`, `p95` `5.74–28.03 ms`, P1 SOS `3.85–5.77 ms`, `0` duplicates.
- **A3–A8 (Voice PTT, Quality, Walkie-Talkie Comparison, Coverage):** **NOT TESTED**. PTT uses Socket.IO audio chunks over LAN/internet (`officer/page.tsx`), making it infrastructure-dependent compared to simplex RF walkie-talkies. No PESQ/POLQA/WER or physical range measurements exist.

![Reported Socket.IO Latency Scaling](assets/evidence_socketio_scaling.png)

---

## 8. Offline Resilience Results (Category B)

- **Verified by Code Inspection:**
  - **Without internet:** Local LAN `:5001` (SQLite + Express + Socket.IO), Android Nearby `P2P_CLUSTER` (`HeroNearbyPeerPlugin.java`), `HERO Receiver` SMS gateway (`HERO-SOS|`), and client `OfflineDatabase.ts` / `PeerRelayService.ts` continue operating.
  - **Requires local LAN:** Command dashboards, Socket.IO PTT voice, and real-time map updates.
  - **Requires internet:** `CloudSyncService` → Supabase Edge Function (`district-sync`), `state_admin` login, Open-Meteo / RainViewer / Terrarium live tiles, Twilio serverless SMS.
- **Live Network Degradation / Interruption Metrics:** **NOT TESTED** (requires `tc/netem` or physical Wi-Fi/cellular toggling against running devices).

---

## 9. Incident Management Results (Category C — Live R2 Execution)

Executed `scripts/r2_engine.py --json` across **10 independent random seeds (`1..10`)**, 30 incidents and 6 units per run (`solver: exact_bipartite`, `ortoolsAvailable: false`):

| Metric | FCFS Baseline | HERO R2 Optimal | Improvement |
| :--- | :---: | :---: | :---: |
| **Mean Avg Response Time (n=10)** | `83.36 min` (SD `6.11`) | `57.91 min` (SD `5.46`) | **30.36%** (Median `30.77%`) |
| **Min / Max / P95 Improvement** | — | — | `21.32%` / `41.73%` / `38.87%` |
| **Priority-Weighted Improvement** | — | — | **31.39%** |
| **Phase-2 ≥ 20% Target Pass Rate** | — | — | **100.0% (`10 / 10` seeds)** |

![R2 vs FCFS Average Response Time](assets/r2_fcfs_vs_optimal_latency.png)

![R2 Improvement Distribution](assets/r2_improvement_distribution.png)

- **Duplicate Detection (C7):** `findDuplicateCandidates()` enforces `<= 200 m` and `<= 10 min` (`SIM-12` ↔ `SIM-13` flagged at `111.2 m`, `4.0 min` in `seed=42`).
- **C1–C5, C8 (Live Reporting/Ack/Assignment Timings):** **NOT TESTED** at runtime due to missing `node_modules`.

---

## 10. GIS & Geolocation Results (Category D)

- **Implemented:** Leaflet 2D maps (`RealLeafletMap.tsx`, `CityOperationalMapCanvas.tsx`), Haversine + `1.30×` road tortuosity distance/ETA (`R2PriorityService.ts`), CesiumJS 3D explorer (`gis-3d-explorer/`), and RBAC-scoped telemetry (`api.ts`).
- **Limitation:** ~97% of 3D GIS building heights are estimated (`height_estimated`), and facility datasets include `data_status: 'seed'` demo records.
- **Measured GPS Error / Route Deviation:** **NOT TESTED** (requires physical GPS receivers against surveyed reference coordinates).

---

## 11. Evidence & Media Results (Category E)

- **Implemented:** Client-side JPEG canvas compression (`compressPhotoForPeerRelay`, 480×360 @ 0.5 quality) stored as base64 Data URLs in SQLite/`localStorage`.
- **Not Implemented:** **IPFS** (`E4`) and **Blockchain** (`E6`) do not exist in HERO.
- **Upload/Retrieval Latency & Compression Ratio:** **NOT TESTED** at runtime.

---

## 12. Security Assessment (Category F)

- **Verified Controls:** `HS256` JWT pinning, per-request SQLite re-hydration (`resolveAuthoritativeUser()`), `bcryptjs` PIN hashing, `helmet`, `express-rate-limit` (`429` on `/api` & `/api/auth/login`), sanitized global error handler, `AuditService` logging, `.env` gitignored.
- **Findings:**
  - **Medium:** Manual request-body checks in `api.ts` instead of schema validation (`zod`); dev fallback secrets when `NODE_ENV !== 'production'`.
  - **Low:** Broad `*.vercel.app` CORS regex in `backend/src/index.ts`; unencrypted base64 photo/GPS in WebView `localStorage`.
- **Runtime Penetration / `npm audit`:** **NOT TESTED** (`node_modules` absent).

---

## 13. Scalability, 14. Device Performance, 15. Usability & 16. Reliability (Categories G–J)

- **G (Load/Stress/Spike/DB):** **NOT TESTED** locally (`node_modules` absent). `EVIDENCE.md` *reports* `perf-check.mjs` `/health` at `2,712.8 req/s`, `p95 = 8.24 ms`.
- **H (Battery/RAM/CPU/Startup):** **NOT TESTED** (requires Android Studio Profiler + physical phones).
- **I (Usability / SUS):** `I18nContext.tsx` (EN/TE/HI), `GlobalAccessibilityControls.tsx` (5-step replayable onboarding, 360 px safe), and `HeroTtsPlugin.java` are implemented; `EVIDENCE.md` *reports* Lighthouse Accessibility `100/100` on `/login` and `/receiver`. **SUS survey not conducted** (requires real participants).
- **J (Crash/Restart/Backup/RPO/RTO):** **NOT TESTED** at runtime.

---

## 17. Disaster Scenario Simulations (Category K) & 18. Comparative Benchmarking (Category L)

- **K1–K10:** Only **K4 (Multiple simultaneous incidents)** was quantitatively simulated (`scripts/r2_engine.py`, 30 incidents / 6 units, 10 seeds). Scenarios K1–K3 and K5–K10 require live multi-device / backend execution and are marked **NOT TESTED**.
- **L (Comparative Benchmarking):** Quantitative comparison completed for **R2 vs. FCFS** (`30.36%` mean improvement). Comparisons against conventional walkie-talkies, manual registers, and SMS workflows remain **NOT TESTED** without field trials.

---

## 19. Consolidated Metrics, 20. Weaknesses, 21. Recommendations & 22. Final Conclusion

See [`TECHNICAL_IMPROVEMENTS.md`](TECHNICAL_IMPROVEMENTS.md) for the prioritized improvement roadmap and [`HERO_TEST_COVERAGE_MATRIX.md`](HERO_TEST_COVERAGE_MATRIX.md) for the full test coverage matrix.
