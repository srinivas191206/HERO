# HERO — Technical Improvements & Verified Findings

This document summarizes the strongest verified technical results from the Phase-2 validation audit alongside prioritized engineering improvements for reliability, security, and operational scalability.

---

## 1. Strongest Verified Results (Executed Live)

1. **30.36% Mean Faster Emergency Response (R2 vs. FCFS):** Across **10 independent 30-incident / 6-unit simulations** (`scripts/r2_engine.py --json`, `seed = 1..10`, 300 incidents total), HERO's priority + bipartite assignment engine reduced average response time from **`83.36 min`** (FCFS) to **`57.91 min`**, meeting the `≥ 20%` target in **10 out of 10 runs (`100%`)** (`21.32%–41.73%` range).
2. **31.39% Priority-Weighted Improvement:** Critical incidents (medical, collapse, fire) and larger affected populations are prioritized mathematically (`S_i(t) = W_type + 4·min(P_i, 25) + 1.5·min(W_i, 60)`).
3. **100% Deterministic Duplicate Flagging:** Spatiotemporal clustering (`≤ 200 m` and `≤ 10 min`) reliably flags duplicate emergency calls for commander merge.

![R2 vs FCFS Average Response Time](assets/r2_fcfs_vs_optimal_latency.png)

![R2 Improvement Distribution](assets/r2_improvement_distribution.png)

---

## 2. Prioritized Technical Improvements

| Priority | Improvement Title | Existing Weakness | Proposed Solution | Affected Files / Modules | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **P0** | **Install Dependencies & Verify Full Suite** | `node_modules` and `backend/dist` absent in fresh checkout; local HTTP/Socket.IO load tests unexecuted | Run `npm run install:all`, `npm run test:all`, and `npm run perf:check` against `:5001` | Root workspace, `scripts/perf-check.mjs` | Low |
| **P0** | **2-Phone Physical Field Test (Nearby P2P & SMS)** | Radio/SMS hardware paths untested in automated CI | Capture ADB logs and throughput/range metrics for `P2P_CLUSTER` and `HERO Receiver` | `HeroNearbyPeerPlugin.java`, `apks/HERO_Police_v1.6.apk` | Low |
| **P1** | **Migrate Offline Photos to IndexedDB / Filesystem** | Base64 JPEG photos in `localStorage` risk hitting WebView `5–10 MB` quota during extended outages | Store photo blobs in `OfflineDatabase.ts` (Dexie IndexedDB) or Capacitor Filesystem | `frontend/src/services/mesh/PeerRelayService.ts`, `OfflineDatabase.ts` | Medium |
| **P1** | **Add `zod` Schema Validation & Tighten CORS/Secrets** | Manual `if`-checks on request bodies; broad `*.vercel.app` CORS regex; dev fallback secrets | Add `zod` validation middleware on `POST`/`PATCH` routes and restrict `HERO_ALLOWED_ORIGINS` | `backend/src/routes/api.ts`, `backend/src/index.ts`, `authMiddleware.ts` | Medium |
| **P2** | **Modularize Monolithic `api.ts` (7,900 lines)** | High cognitive load and regression risk in a single route file | Split into domain routers (`incidents`, `dispatch`, `messages`, `audit`, `r2`) | `backend/src/routes/` | Medium |
| **P2** | **Unicode Font Support in After-Action PDF** | `AfterActionPdfService.ts` strips non-ASCII characters (`[^\x20-\x7E]`), dropping Telugu/Hindi text | Embed UTF-8 font or include transliterated ASCII fallback | `backend/src/services/incident/AfterActionPdfService.ts` | Medium |
| **P3** | **Externalize Media Storage for Statewide Scale** | Inline base64 photos bloat SQLite under multi-district concurrent load | Store object keys in DB and serve signed URLs from S3/MinIO/Supabase Storage | `IncidentService.ts`, `EvidencePipeline.ts` | High |

---

## 3. Honest Scope Disclosures

- **Not Implemented:** IPFS media storage, blockchain evidence anchoring, and multi-hop MANET routing protocols (AODV, OLSR, BATMAN-adv). Nearby Connections (`Strategy.P2P_CLUSTER`) performs direct phone-to-phone exchange.
- **Infrastructure-Dependent Voice:** Officer PTT (`frontend/src/app/officer/page.tsx`) streams audio via Socket.IO over LAN/internet, unlike simplex RF walkie-talkies.
- **Simulated/Estimated Datasets:** 3D GIS building heights are ~97% estimated (`height_estimated`), and disaster-intelligence outflow/rainfall sliders are scenario simulations.
