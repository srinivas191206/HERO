# API Reference (Verified Directly from Source)

Auto-extracted directly from [`backend/src/index.ts`](../backend/src/index.ts), [`backend/src/routes/auth.ts`](../backend/src/routes/auth.ts), and [`backend/src/routes/api.ts`](../backend/src/routes/api.ts).

- **Total HTTP Endpoints:** 133
- **System Health:** 1 (`GET /health`)
- **Authentication Routes:** 3 (`/api/auth/*`)
- **Operational API Routes:** 129 (`/api/*`)

---

## 1. System & Authentication Endpoints

| Method | Path | Auth | Roles | Permissions | Connectivity | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | — | — | Local/Offline OK | `backend/src/index.ts:107` |
| `POST` | `/api/auth/login` | Public | — | — | Local/Offline OK | `backend/src/routes/auth.ts:29` |
| `GET` | `/api/auth/me` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/auth.ts:152` |
| `POST` | `/api/auth/logout` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/auth.ts:185` |

---

## 2. Core Operational API Endpoints (`backend/src/routes/api.ts`)

| Method | Path | Auth | Roles | Permissions | Connectivity | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/officers` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:322` |
| `POST` | `/api/officers` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:370` |
| `POST` | `/api/officers/batch` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:455` |
| `GET` | `/api/teams` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:494` |
| `GET` | `/api/incidents` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:513` |
| `GET` | `/api/incidents/sos-queue` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:566` |
| `POST` | `/api/incidents` | JWT (HS256 + DB hydration) | — | incidents:create | Local/Offline OK | `backend/src/routes/api.ts:592` |
| `POST` | `/api/incidents/sos-ping` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:677` |
| `POST` | `/api/incidents/:id/verify-call` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:968` |
| `POST` | `/api/incidents/:id/route-district` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:1012` |
| `POST` | `/api/incidents/:id/transfer-station` | JWT (HS256 + DB hydration) | — | stations:manage_resources | Local/Offline OK | `backend/src/routes/api.ts:1038` |
| `POST` | `/api/incidents/:id/officer-progress` | JWT (HS256 + DB hydration) | — | incidents:update_progress | Local/Offline OK | `backend/src/routes/api.ts:1114` |
| `POST` | `/api/incidents/receiver-sync` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:1155` |
| `POST` | `/api/admin/share-sos` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:1226` |
| `POST` | `/api/incidents/:id/status` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:1306` |
| `GET` | `/api/incidents/:id/recommendations` | JWT (HS256 + DB hydration) | — | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:1338` |
| `POST` | `/api/incidents/:id/dispatch` | JWT (HS256 + DB hydration) | — | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:1367` |
| `POST` | `/api/devices/sync` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:1433` |
| `GET` | `/api/devices` | JWT (HS256 + DB hydration) | — | officers:view_telemetry | Local/Offline OK | `backend/src/routes/api.ts:1461` |
| `GET` | `/api/audit-logs` | JWT (HS256 + DB hydration) | — | audit:view | Local/Offline OK | `backend/src/routes/api.ts:1490` |
| `GET` | `/api/messages` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:1514` |
| `POST` | `/api/messages` | JWT (HS256 + DB hydration) | — | messages:send | Local/Offline OK | `backend/src/routes/api.ts:1626` |
| `POST` | `/api/messages/read` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:1733` |
| `POST` | `/api/sync/messages` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:1812` |
| `POST` | `/api/officers/:id/resolve-sos` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:1941` |
| `GET` | `/api/evidence` | JWT (HS256 + DB hydration) | — | evidence:view | Local/Offline OK | `backend/src/routes/api.ts:2013` |
| `POST` | `/api/evidence` | JWT (HS256 + DB hydration) | — | evidence:view | Local/Offline OK | `backend/src/routes/api.ts:2057` |
| `POST` | `/api/officer/telemetry` | JWT (HS256 + DB hydration) | officer, station_commander | — | Local/Offline OK | `backend/src/routes/api.ts:2284` |
| `POST` | `/api/evidence/:id/verify` | JWT (HS256 + DB hydration) | — | evidence:verify | Local/Offline OK | `backend/src/routes/api.ts:2348` |
| `GET` | `/api/credentials/directory` | JWT (HS256 + DB hydration) | state_admin, dispatcher, city_commander, station_commander | — | Local/Offline OK | `backend/src/routes/api.ts:2395` |
| `GET` | `/api/cities` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2484` |
| `GET` | `/api/cities/:id` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2504` |
| `GET` | `/api/cities/:id/police-stations` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2525` |
| `GET` | `/api/police-stations` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2550` |
| `POST` | `/api/police-stations` | JWT (HS256 + DB hydration) | — | admin:manage_hierarchy | Local/Offline OK | `backend/src/routes/api.ts:2653` |
| `POST` | `/api/police-stations/:id/commander` | JWT (HS256 + DB hydration) | state_admin, dispatcher, city_commander | — | Local/Offline OK | `backend/src/routes/api.ts:2736` |
| `GET` | `/api/facilities/district-summary` | JWT (HS256 + DB hydration) | state_admin, dispatcher | — | Local/Offline OK | `backend/src/routes/api.ts:2790` |
| `GET` | `/api/facilities` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2876` |
| `POST` | `/api/facilities` | JWT (HS256 + DB hydration) | — | stations:manage_resources | Local/Offline OK | `backend/src/routes/api.ts:2965` |
| `PUT` | `/api/facilities/:id` | JWT (HS256 + DB hydration) | — | stations:manage_resources | Local/Offline OK | `backend/src/routes/api.ts:3037` |
| `GET` | `/api/sync/status` | JWT (HS256 + DB hydration) | — | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:3099` |
| `GET` | `/api/admin/node-status` | JWT (HS256 + DB hydration) | — | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:3110` |
| `POST` | `/api/sync/incidents` | JWT (HS256 + DB hydration) | — | incidents:create | Local/Offline OK | `backend/src/routes/api.ts:3135` |
| `POST` | `/api/sync/batch` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:3194` |
| `GET` | `/api/sync/changes` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:3261` |
| `GET` | `/api/sync/conflicts` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:3274` |
| `POST` | `/api/sync/conflicts/:id/resolve` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:3292` |
| `POST` | `/api/sync/trigger` | JWT (HS256 + DB hydration) | — | admin:manage_hierarchy | Local/Offline OK | `backend/src/routes/api.ts:3306` |
| `POST` | `/api/sync/set-active-district` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:3330` |
| `POST` | `/api/sync/import-bundle` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:3347` |
| `GET` | `/api/state/overview` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:3358` |
| `POST` | `/api/state/districts` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:3477` |
| `POST` | `/api/state/users` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:3548` |
| `GET` | `/api/state/districts/:id/bundle` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:3627` |
| `POST` | `/api/events` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:3653` |
| `GET` | `/api/city/overview` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:3761` |
| `GET` | `/api/city/resources` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:3794` |
| `GET` | `/api/city/map` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:3813` |
| `GET` | `/api/city/gis/intelligence` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:3855` |
| `GET` | `/api/events` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:3921` |
| `GET` | `/api/events/:id` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4007` |
| `POST` | `/api/events/:id/delivery` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:4018` |
| `POST` | `/api/events/:id/link` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4057` |
| `POST` | `/api/events/:id/unlink` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4085` |
| `POST` | `/api/events/:id/split` | JWT (HS256 + DB hydration) | — | incidents:create | Local/Offline OK | `backend/src/routes/api.ts:4105` |
| `POST` | `/api/incidents/merge` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4132` |
| `GET` | `/api/incidents/:id` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4165` |
| `GET` | `/api/incidents/:id/timeline` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4281` |
| `POST` | `/api/incidents/:id/acknowledge` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4292` |
| `POST` | `/api/incidents/:id/lifecycle` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4322` |
| `POST` | `/api/incidents/:id/verify` | JWT (HS256 + DB hydration) | — | incidents:verify | Local/Offline OK | `backend/src/routes/api.ts:4360` |
| `GET` | `/api/incidents/:id/assignments` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4418` |
| `POST` | `/api/incidents/:id/assignments` | JWT (HS256 + DB hydration) | — | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:4541` |
| `GET` | `/api/assignments` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4614` |
| `GET` | `/api/assignments/:id` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4648` |
| `POST` | `/api/assignments/:id/reassign` | JWT (HS256 + DB hydration) | — | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:4702` |
| `POST` | `/api/assignments/:id/status` | JWT (HS256 + DB hydration) | — | incidents:update_progress | Local/Offline OK | `backend/src/routes/api.ts:4797` |
| `POST` | `/api/assignments/:id/notes` | JWT (HS256 + DB hydration) | — | incidents:update_progress | Local/Offline OK | `backend/src/routes/api.ts:4867` |
| `GET` | `/api/city/escalations` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4940` |
| `POST` | `/api/city/escalations` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4980` |
| `POST` | `/api/city/escalations/decisions` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:5046` |
| `POST` | `/api/escalations/:id/respond` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:5092` |
| `POST` | `/api/escalations/:id/provide-info` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:5153` |
| `GET` | `/api/city/analytics` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:5198` |
| `GET` | `/api/city/history/export` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:5225` |
| `GET` | `/api/city/settings` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:5379` |
| `PATCH` | `/api/city/settings` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:5431` |
| `GET` | `/api/city/users` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:5486` |
| `POST` | `/api/city/users` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:5530` |
| `PATCH` | `/api/city/users/:id` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:5648` |
| `GET` | `/api/city/audit-logs` | JWT (HS256 + DB hydration) | — | audit:view | Local/Offline OK | `backend/src/routes/api.ts:5776` |
| `GET` | `/api/state/command-summary` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:5802` |
| `GET` | `/api/state/districts/:id` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6036` |
| `POST` | `/api/district/escalations` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6137` |
| `GET` | `/api/state/escalations` | JWT (HS256 + DB hydration) | state_admin, dispatcher | — | Local/Offline OK | `backend/src/routes/api.ts:6191` |
| `GET` | `/api/escalations/:id` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:6221` |
| `GET` | `/api/state/analytics` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6236` |
| `GET` | `/api/state/resources` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6253` |
| `GET` | `/api/state/users` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6379` |
| `PATCH` | `/api/state/users/:id` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6428` |
| `GET` | `/api/state/audit-logs` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6503` |
| `GET` | `/api/district/overview` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6549` |
| `GET` | `/api/district/cities/:id` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6561` |
| `GET` | `/api/district/resources` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6573` |
| `GET` | `/api/district/coordination` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6593` |
| `POST` | `/api/district/incidents/:id/coordinate` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6605` |
| `GET` | `/api/district/analytics` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6657` |
| `GET` | `/api/district/history/export` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6681` |
| `GET` | `/api/district/users` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6827` |
| `POST` | `/api/district/users` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6885` |
| `PATCH` | `/api/district/users/:id` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7012` |
| `GET` | `/api/district/settings` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7138` |
| `PATCH` | `/api/district/settings` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7160` |
| `GET` | `/api/district/audit-logs` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7177` |
| `GET` | `/api/station/overview` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7262` |
| `GET` | `/api/station/incidents` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7273` |
| `GET` | `/api/station/assignments` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7297` |
| `GET` | `/api/station/personnel` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7320` |
| `GET` | `/api/station/evidence` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7331` |
| `POST` | `/api/station/incidents/:id/notes` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7342` |
| `GET` | `/api/station/users` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7376` |
| `POST` | `/api/station/users` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7387` |
| `PATCH` | `/api/station/users/:userId` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7404` |
| `GET` | `/api/station/settings` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7422` |
| `PATCH` | `/api/station/settings` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7435` |
| `GET` | `/api/station/audit-logs` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7452` |
| `GET` | `/api/receiver/health` | Gateway key | — | — | Local/Offline OK | `backend/src/routes/api.ts:7469` |
| `POST` | `/api/receiver/heartbeat` | Gateway key | — | — | Local/Offline OK | `backend/src/routes/api.ts:7490` |
| `GET` | `/api/receiver/diagnostics` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:7512` |

---

## 3. Real-Time Socket.IO Events (`backend/src/sockets/socketManager.ts`)

All socket connections authenticate via HS256 JWT during handshake and join server-derived scoped rooms (`state_admins`, district dispatchers, district global, city, station, team, user).

| Direction | Event | Purpose |
| :--- | :--- | :--- |
| Client → Server | `register` | Refresh room subscription |
| Client → Server | `dispatcher:switch_district` | Switch active district room (`state_admin` only) |
| Client → Server | `dispatcher:switch_city` | Switch active city room (scope-validated) |
| Client → Server | `dispatcher:switch_station` | Switch active station room (scope-validated) |
| Client → Server | `heartbeat` | Field officer GPS + battery telemetry |
| Client → Server | `sos:trigger` | Officer emergency SOS trigger |
| Client → Server | `message:send` | Scoped chat message delivery |
| Client → Server | `message:read` | Persist `read_at` / `read_by` & emit receipts (R1) |
| Client → Server | `evidence:send` | Field evidence upload with hash check |
| Client → Server | `voice:chunk` | Push-to-talk audio chunk streaming |
| Server → Client | `sos:ack`, `message:ack`, `message:receipt`, `message:receive`, `evidence:ack`, `voice:stream`, `auth:error` | Real-time acknowledgments, receipts, broadcasts, and authorization errors |
