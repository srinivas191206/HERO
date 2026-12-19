# Security & RBAC Compliance Audit

All security controls and permissions below are verified directly against the HERO source code.

---

## 1. Six-Role × 17-Permission Matrix

Source of truth: [`backend/src/auth/permissions.ts`](../backend/src/auth/permissions.ts)

| Permission | `state_admin` | `dispatcher` | `city_commander` | `city_dispatcher` | `station_commander` | `officer` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `dashboard:view` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `incidents:view` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `incidents:details` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `incidents:create` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `incidents:verify` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `incidents:manage_status` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `incidents:dispatch` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `incidents:update_progress` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `stations:view` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `stations:manage_resources` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `officers:view_telemetry` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `users:manage` | ✅ | ✅ | ✅ | — | ✅ | — |
| `evidence:view` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `evidence:verify` | ✅ | ✅ | ✅ | — | — | — |
| `audit:view` | ✅ | ✅ | ✅ | — | — | — |
| `admin:manage_hierarchy` | ✅ | ✅ | — | — | — | — |
| `messages:send` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

### Organisational Scope & User Management Rules
- **`state_admin`:** Statewide scope; **online-only login** enforced (`503` when Supabase is unreachable); can manage all roles except `state_admin`.
- **`dispatcher`:** Locked to `district_id`; cannot switch districts; can manage `city_commander`, `city_dispatcher`, `station_commander`, `officer`.
- **`city_commander` / `city_dispatcher`:** Locked to `district_id` + active `city_id`; commander can manage `city_dispatcher`, `station_commander`, `officer`.
- **`station_commander`:** Locked to assigned `police_station_id`; can manage `officer` accounts within station.
- **`officer`:** Restricted to own assignments, team assignments, and self-reported incidents.

---

## 2. Implemented Security Controls

| Control | Implementation | Location |
| :--- | :--- | :--- |
| **Algorithm-Pinned JWT Verification** | `jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })` prevents `alg: none` bypass | `backend/src/middleware/authMiddleware.ts:49` |
| **Authoritative DB Re-Hydration** | Every authenticated request re-queries SQLite `users`, `cities`, `police_stations` to block deactivated accounts and stale role/scope claims | `backend/src/middleware/authMiddleware.ts:56` |
| **Separate Gateway Auth** | Automated SMS relays authenticate via `x-hero-gateway-key` + `x-hero-device-id`, distinct from human JWTs | `backend/src/middleware/authMiddleware.ts` |
| **Password/PIN Hashing** | `bcryptjs` hash comparison on login | `backend/src/routes/auth.ts:53` |
| **HTTP Security Headers** | `helmet`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` | `backend/src/index.ts:47-56` |
| **CORS Origin Allowlist** | Configurable `HERO_ALLOWED_ORIGINS` + loopback, RFC 1918 LAN IPs, Capacitor, Electron, `*.vercel.app` | `backend/src/index.ts:59-79` |
| **Rate Limiting** | Global `/api` limiter (`1000/15m` prod, `5000/15m` dev) + strict `/api/auth/login` limiter (`10/15m`) | `backend/src/index.ts:84-101` |
| **Payload Cap** | `express.json({ limit: '10mb' })` | `backend/src/index.ts:81` |
| **Minimal `/health` Exposure** | Returns only `{ status, timestamp }` (no IPs, district IDs, or sync state) | `backend/src/index.ts:107-112` |
| **Scoped Socket.IO Rooms** | Cross-district, cross-city, and cross-station room switches & messages rejected server-side | `backend/src/sockets/socketManager.ts` |
| **Origin-Checked `iframe` Bridge** | 3D GIS `postMessage` events validated via `isTrustedSameOriginEvent()` | `frontend/src/components/shared/Hero3DGisView.tsx:8` |
| **Electron Process Isolation** | `nodeIntegration: false`, `contextIsolation: true` | `frontend/electron.js:171-175` |
| **Audit Logging** | Login attempts, logouts, incident/dispatch actions, and denied access recorded in SQLite `audit_logs` | `backend/src/services/audit/AuditService.ts` |

---

## 3. Production Hardening Checklist (Honest Pre-Deployment Items)

- [ ] Set strong `JWT_SECRET` and `HERO_GATEWAY_KEY` in production (`NODE_ENV=production` fails closed when omitted).
- [x] Untrack and gitignore `HERO_District_and_Police_Station_Credentials.xlsx` and `backend/src/data/hero_credentials.csv` (kept locally only).
- [ ] If those files were previously pushed to a public remote, purge them from Git history (e.g., `git filter-repo`) and rotate any real PINs/keys.
- [ ] Override `HERO_DEFAULT_PIN` and configure `HERO_ALLOWED_ORIGINS` explicitly for deployed origins.
- [ ] Run backend behind TLS (HTTPS/WSS) on public networks.
- [ ] Keep `backend/.env`, `frontend/.env.local`, and `safewalk-main/.env` untracked (already gitignored).
