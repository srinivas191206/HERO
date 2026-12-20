# Phase-2 Validation Index — Team `HWA26-F5C9`

**Project:** HERO — Hybrid Emergency Response & Operations  
**Team Code:** `HWA26-F5C9`  
**Release Tag:** `phase2-final`  
**Evaluation Basis:** Blind-review safe technical evidence (no team name, member names, or institution name). Every claim maps to exact repository files, automated tests, reproducible commands, and measured metrics.

---

## Validation Documents

| Document | Requirement | Points | Status | Key Measured Evidence |
| :--- | :--- | :---: | :--- | :--- |
| [R1_VALIDATION.md](R1_VALIDATION.md) | R1 — Offline-first incident reporting & peer relay | 10 | **PASS** | `r1OfflinePeerSync.test.ts` (2/2), `peerRelayService.test.mjs` (2/2), `HeroNearbyPeerPlugin.java`, APK SHA-256 verified |
| [R2_VALIDATION.md](R2_VALIDATION.md) | R2 — Incident prioritisation & resource allocation | 9 | **PASS** | `r2PriorityAllocation.test.ts` (5/5), `scripts/r2_engine.py` **41.75% faster than FCFS** (`seed=42`), 10-seed mean **30.36%** |
| [R3_VALIDATION.md](R3_VALIDATION.md) | R3 — Command dashboard, broadcasts, shift log & PDF | 7 | **PASS** | `r3r4Validation.test.ts` (R3 checks PASS), P1 SOS **3.85–5.77 ms**, 3 PDF-1.4 endpoints, per-device receipt matrix |
| [R4_VALIDATION.md](R4_VALIDATION.md) | R4 — RBAC, rate limiting, data protection & audit | 7 | **PASS** | `authorization.test.ts` (8/8), `prompt19Security.test.ts` (12/12), `r3r4Validation.test.ts` (400/403/429), bcrypt + HS256 |
| [R5_VALIDATION.md](R5_VALIDATION.md) | R5 — EN/TE/HI, TTS, 360 px mobile & onboarding | 5 | **PASS** | Lighthouse Accessibility **100 / 100** (`/login`, `/receiver`), 360×800 **5/5 PASS**, 5-step replayable onboarding |
| [NFR_VALIDATION.md](NFR_VALIDATION.md) | NFR — Performance, automated tests & 1-command setup | 4 | **PASS** | `npm run test:all` **99 / 99 PASS** (`82.21%` line / `83.39%` fn cov.), `perf-check.mjs` **p95 = 8.55 ms** (`2,808.2 req/s`) |

## Verification Transparency Policy

Each report separates:
- **Directly verified live** on the current checkout (automated tests, builds, `perf-check.mjs`, `scripts/r2_engine.py`, APK SHA-256, lint, static-export HTTP checks).
- **Previously recorded / external** (Lighthouse, 360×800 viewport check, Socket.IO multi-device scaling benchmark, OR-Tools PDF run, physical 2-phone Airplane Mode demo, Docker Compose run on a separate host).
- **Known limitations & honest caveats** (model assumptions, dev fallbacks, secondary analytics English strings, and missing manual artifacts like demo video timestamps).

## Reproducing All Checks

```bash
# Full automated test suite with backend coverage (99/99)
npm run test:all

# R2 30-incident / 6-unit simulation benchmark (seed=42)
python3 scripts/r2_engine.py

# Backend HTTP latency check (requires running backend on :5001)
node scripts/perf-check.mjs http://127.0.0.1:5001/health 100 10

# Production builds & lint
npm run build --prefix backend
npm run build --prefix frontend
npm run lint --prefix frontend
npm run lint --prefix safewalk-main
```
