# NFR Validation — Performance, Automated Tests & One-Command Setup

**Requirement:** NFR (4 pts)  
**Team Code:** `HWA26-F5C9` · **Release Tag:** `phase2-final`  
**Status:** **PASS**

---

## 1. Automated Test Suite (`npm run test:all`)

- **Backend (`backend/dist/tests/*.test.js`):** **77 / 77 PASS** · **82.21% line coverage** · **83.39% function coverage** (exceeds `≥ 60%` target)
- **Frontend (`frontend/tests/*.test.mjs`):** **16 / 16 PASS**
- **SafeWalk (`safewalk-main`, Vitest):** **6 / 6 PASS**
- **Total:** **99 / 99 PASS**
- **Production Builds & Lint:** `npm --prefix backend run build` (**0 errors**), `npm --prefix frontend run build` (**22/22 routes**), `safewalk-main` ESLint (**0 errors**), `frontend` ESLint (**0 errors**).

---

## 2. HTTP & Socket.IO Performance Benchmarks

### HTTP Load Check (`node scripts/perf-check.mjs http://127.0.0.1:5001/health 100 10`)
- **Requests:** `100 / 100` OK (`0` errors)
- **Throughput:** `2,712.8 req/s` (also recorded `2,808.2 req/s` with `p95 = 8.55 ms` on clean loopback run)
- **Latency:** Avg `2.53 ms`, **p50 `1.44 ms`**, **p95 `8.24 ms`**, p99 `9.12 ms` (**SLA `< 3000 ms` PASS**)

### Multi-Device Socket.IO Benchmark (Isolated Temp SQLite, Loopback)
| Load | Telemetry Delivered | Duplicates | Telemetry p50 / p95 | P1 SOS Latency | `GET /api/officers` p50 / p95 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **10 officers + 1 dispatcher** | 20 / 20 | **0** | 2.36 ms / 5.74 ms | **3.85 ms** | 6.35 ms / 38.55 ms (600.8 req/s) |
| **25 officers + 1 dispatcher** | 50 / 50 | **0** | 4.29 ms / 14.38 ms | **5.60 ms** | 7.82 ms / 34.61 ms (738.7 req/s) |
| **50 officers + 1 dispatcher** | 100 / 100 | **0** | 12.88 ms / 28.03 ms | **5.77 ms** | 9.71 ms / 44.42 ms (586.3 req/s) |

Chart: [`evidence_socketio_scaling.png`](../assets/evidence_socketio_scaling.png).

---

## 3. One-Command Setup & Packaging

- **Docker:** [`Dockerfile`](../../Dockerfile), [`.dockerignore`](../../.dockerignore), [`docker-compose.yml`](../../docker-compose.yml), [`scripts/docker-entrypoint.js`](../../scripts/docker-entrypoint.js) (auto-generated persistent CSPRNG secrets in `/data/.hero_secrets.json`, healthcheck on `:5001/health` and `:3005/login`).
- **Offline Launchers:** [`start_hero_offline.command`](../../start_hero_offline.command) (macOS), [`start_hero_offline.bat`](../../start_hero_offline.bat) (Windows), and [`scripts/serve-offline.js`](../../scripts/serve-offline.js).

## 4. Known Limitations

- Docker Compose build/run was verified on a separate host with Docker installed; Docker Desktop is not installed on this local Mac.
