# API Reference (Verified Directly from Source)

Auto-extracted directly from [`backend/src/index.ts`](../backend/src/index.ts), [`backend/src/routes/auth.ts`](../backend/src/routes/auth.ts), and [`backend/src/routes/api.ts`](../backend/src/routes/api.ts).

- **Total HTTP Endpoints:** 137
- **System Health:** 1 (`GET /health`)
- **Authentication Routes:** 3 (`/api/auth/*`)
- **Operational API Routes:** 133 (`/api/*`)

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
| `GET` | `/api/officers` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:323` |
| `POST` | `/api/officers` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:371` |
| `POST` | `/api/officers/batch` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:456` |
| `GET` | `/api/teams` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:495` |
| `GET` | `/api/incidents` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:514` |
| `GET` | `/api/incidents/sos-queue` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:567` |
| `POST` | `/api/incidents` | JWT (HS256 + DB hydration) | — | incidents:create | Local/Offline OK | `backend/src/routes/api.ts:593` |
| `POST` | `/api/incidents/sos-ping` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:678` |
| `POST` | `/api/incidents/:id/verify-call` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:969` |
| `POST` | `/api/incidents/:id/route-district` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:1013` |
| `POST` | `/api/incidents/:id/transfer-station` | JWT (HS256 + DB hydration) | — | stations:manage_resources | Local/Offline OK | `backend/src/routes/api.ts:1039` |
| `POST` | `/api/incidents/:id/officer-progress` | JWT (HS256 + DB hydration) | — | incidents:update_progress | Local/Offline OK | `backend/src/routes/api.ts:1115` |
| `POST` | `/api/incidents/receiver-sync` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:1156` |
| `POST` | `/api/admin/share-sos` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:1227` |
| `POST` | `/api/incidents/:id/status` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:1307` |
| `GET` | `/api/incidents/:id/recommendations` | JWT (HS256 + DB hydration) | — | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:1339` |
| `POST` | `/api/incidents/:id/dispatch` | JWT (HS256 + DB hydration) | — | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:1368` |
| `POST` | `/api/devices/sync` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:1434` |
| `GET` | `/api/devices` | JWT (HS256 + DB hydration) | — | officers:view_telemetry | Local/Offline OK | `backend/src/routes/api.ts:1462` |
| `GET` | `/api/audit-logs` | JWT (HS256 + DB hydration) | — | audit:view | Local/Offline OK | `backend/src/routes/api.ts:1491` |
| `GET` | `/api/messages` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:1515` |
| `POST` | `/api/messages` | JWT (HS256 + DB hydration) | — | messages:send | Local/Offline OK | `backend/src/routes/api.ts:1627` |
| `POST` | `/api/messages/read` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:1765` |
| `POST` | `/api/sync/messages` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:1844` |
| `POST` | `/api/officers/:id/resolve-sos` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:1973` |
| `GET` | `/api/evidence` | JWT (HS256 + DB hydration) | — | evidence:view | Local/Offline OK | `backend/src/routes/api.ts:2045` |
| `POST` | `/api/evidence` | JWT (HS256 + DB hydration) | — | evidence:view | Local/Offline OK | `backend/src/routes/api.ts:2089` |
| `POST` | `/api/officer/telemetry` | JWT (HS256 + DB hydration) | officer, station_commander | — | Local/Offline OK | `backend/src/routes/api.ts:2316` |
| `POST` | `/api/evidence/:id/verify` | JWT (HS256 + DB hydration) | — | evidence:verify | Local/Offline OK | `backend/src/routes/api.ts:2380` |
| `GET` | `/api/credentials/directory` | JWT (HS256 + DB hydration) | state_admin, dispatcher, city_commander, station_commander | — | Local/Offline OK | `backend/src/routes/api.ts:2427` |
| `GET` | `/api/cities` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2516` |
| `GET` | `/api/cities/:id` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2536` |
| `GET` | `/api/cities/:id/police-stations` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2557` |
| `GET` | `/api/police-stations` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2582` |
| `POST` | `/api/police-stations` | JWT (HS256 + DB hydration) | — | admin:manage_hierarchy | Local/Offline OK | `backend/src/routes/api.ts:2685` |
| `POST` | `/api/police-stations/:id/commander` | JWT (HS256 + DB hydration) | state_admin, dispatcher, city_commander | — | Local/Offline OK | `backend/src/routes/api.ts:2768` |
| `GET` | `/api/facilities/district-summary` | JWT (HS256 + DB hydration) | state_admin, dispatcher | — | Local/Offline OK | `backend/src/routes/api.ts:2822` |
| `GET` | `/api/facilities` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:2908` |
| `POST` | `/api/facilities` | JWT (HS256 + DB hydration) | — | stations:manage_resources | Local/Offline OK | `backend/src/routes/api.ts:2997` |
| `PUT` | `/api/facilities/:id` | JWT (HS256 + DB hydration) | — | stations:manage_resources | Local/Offline OK | `backend/src/routes/api.ts:3069` |
| `GET` | `/api/sync/status` | JWT (HS256 + DB hydration) | — | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:3131` |
| `GET` | `/api/admin/node-status` | JWT (HS256 + DB hydration) | — | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:3142` |
| `POST` | `/api/sync/incidents` | JWT (HS256 + DB hydration) | — | incidents:create | Local/Offline OK | `backend/src/routes/api.ts:3167` |
| `POST` | `/api/sync/batch` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:3226` |
| `GET` | `/api/sync/changes` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:3293` |
| `GET` | `/api/sync/conflicts` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:3306` |
| `POST` | `/api/sync/conflicts/:id/resolve` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:3324` |
| `POST` | `/api/sync/trigger` | JWT (HS256 + DB hydration) | — | admin:manage_hierarchy | Local/Offline OK | `backend/src/routes/api.ts:3338` |
| `POST` | `/api/sync/set-active-district` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:3362` |
| `POST` | `/api/sync/import-bundle` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:3379` |
| `GET` | `/api/state/overview` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:3390` |
| `POST` | `/api/state/districts` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:3509` |
| `POST` | `/api/state/users` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:3580` |
| `GET` | `/api/state/districts/:id/bundle` | JWT (HS256 + DB hydration) | state_admin | — | Online-only | `backend/src/routes/api.ts:3659` |
| `POST` | `/api/events` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:3685` |
| `GET` | `/api/city/overview` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:3793` |
| `GET` | `/api/city/resources` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:3826` |
| `GET` | `/api/city/map` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:3845` |
| `GET` | `/api/city/gis/intelligence` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:3887` |
| `GET` | `/api/events` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:3953` |
| `GET` | `/api/events/:id` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4039` |
| `POST` | `/api/events/:id/delivery` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:4050` |
| `POST` | `/api/events/:id/link` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4089` |
| `POST` | `/api/events/:id/unlink` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4117` |
| `POST` | `/api/events/:id/split` | JWT (HS256 + DB hydration) | — | incidents:create | Local/Offline OK | `backend/src/routes/api.ts:4137` |
| `POST` | `/api/incidents/merge` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4164` |
| `GET` | `/api/incidents/:id` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4197` |
| `GET` | `/api/incidents/:id/timeline` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4313` |
| `POST` | `/api/incidents/:id/acknowledge` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4324` |
| `POST` | `/api/incidents/:id/lifecycle` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:4354` |
| `POST` | `/api/incidents/:id/verify` | JWT (HS256 + DB hydration) | — | incidents:verify | Local/Offline OK | `backend/src/routes/api.ts:4392` |
| `GET` | `/api/incidents/:id/assignments` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4450` |
| `POST` | `/api/incidents/:id/assignments` | JWT (HS256 + DB hydration) | — | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:4573` |
| `GET` | `/api/assignments` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4646` |
| `GET` | `/api/assignments/:id` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4680` |
| `POST` | `/api/assignments/:id/reassign` | JWT (HS256 + DB hydration) | — | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:4734` |
| `POST` | `/api/assignments/:id/status` | JWT (HS256 + DB hydration) | — | incidents:update_progress | Local/Offline OK | `backend/src/routes/api.ts:4829` |
| `POST` | `/api/assignments/:id/notes` | JWT (HS256 + DB hydration) | — | incidents:update_progress | Local/Offline OK | `backend/src/routes/api.ts:4899` |
| `GET` | `/api/city/escalations` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:4972` |
| `POST` | `/api/city/escalations` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:5012` |
| `POST` | `/api/city/escalations/decisions` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:5078` |
| `POST` | `/api/escalations/:id/respond` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:5124` |
| `POST` | `/api/escalations/:id/provide-info` | JWT (HS256 + DB hydration) | — | incidents:manage_status | Local/Offline OK | `backend/src/routes/api.ts:5185` |
| `GET` | `/api/city/analytics` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:5230` |
| `GET` | `/api/city/history/export` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:5257` |
| `GET` | `/api/city/settings` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:5411` |
| `PATCH` | `/api/city/settings` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:5463` |
| `GET` | `/api/city/users` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | dashboard:view | Local/Offline OK | `backend/src/routes/api.ts:5518` |
| `POST` | `/api/city/users` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:5562` |
| `PATCH` | `/api/city/users/:id` | JWT (HS256 + DB hydration) | — | users:manage | Local/Offline OK | `backend/src/routes/api.ts:5680` |
| `GET` | `/api/city/audit-logs` | JWT (HS256 + DB hydration) | — | audit:view | Local/Offline OK | `backend/src/routes/api.ts:5808` |
| `GET` | `/api/state/command-summary` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:5834` |
| `GET` | `/api/state/districts/:id` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6068` |
| `POST` | `/api/district/escalations` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6169` |
| `GET` | `/api/state/escalations` | JWT (HS256 + DB hydration) | state_admin, dispatcher | — | Local/Offline OK | `backend/src/routes/api.ts:6223` |
| `GET` | `/api/escalations/:id` | JWT (HS256 + DB hydration) | — | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:6253` |
| `GET` | `/api/state/analytics` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6268` |
| `GET` | `/api/state/resources` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6285` |
| `GET` | `/api/state/users` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6411` |
| `PATCH` | `/api/state/users/:id` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6460` |
| `GET` | `/api/state/audit-logs` | JWT (HS256 + DB hydration) | state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6535` |
| `GET` | `/api/district/overview` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6581` |
| `GET` | `/api/district/cities/:id` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6593` |
| `GET` | `/api/district/resources` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6605` |
| `GET` | `/api/district/coordination` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6625` |
| `POST` | `/api/district/incidents/:id/coordinate` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6637` |
| `GET` | `/api/district/analytics` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6689` |
| `GET` | `/api/district/history/export` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6713` |
| `GET` | `/api/district/users` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6859` |
| `POST` | `/api/district/users` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:6917` |
| `PATCH` | `/api/district/users/:id` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7044` |
| `GET` | `/api/district/settings` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7170` |
| `PATCH` | `/api/district/settings` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7192` |
| `GET` | `/api/district/audit-logs` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7209` |
| `GET` | `/api/station/overview` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7294` |
| `GET` | `/api/station/incidents` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7305` |
| `GET` | `/api/station/assignments` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7329` |
| `GET` | `/api/station/personnel` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7352` |
| `GET` | `/api/station/evidence` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7363` |
| `POST` | `/api/station/incidents/:id/notes` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7374` |
| `GET` | `/api/station/users` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7408` |
| `POST` | `/api/station/users` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7419` |
| `PATCH` | `/api/station/users/:userId` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7436` |
| `GET` | `/api/station/settings` | JWT (HS256 + DB hydration) | station_commander, city_commander, city_dispatcher, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7454` |
| `PATCH` | `/api/station/settings` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7467` |
| `GET` | `/api/station/audit-logs` | JWT (HS256 + DB hydration) | station_commander, city_commander, dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7484` |
| `GET` | `/api/receiver/health` | Gateway key | — | — | Local/Offline OK | `backend/src/routes/api.ts:7501` |
| `POST` | `/api/receiver/heartbeat` | Gateway key | — | — | Local/Offline OK | `backend/src/routes/api.ts:7522` |
| `GET` | `/api/receiver/diagnostics` | Gateway key or JWT | — | — | Local/Offline OK | `backend/src/routes/api.ts:7544` |
| `GET` | `/api/messages/:id/receipts` | JWT (HS256 + DB hydration) | state_admin, dispatcher, city_commander, city_dispatcher, station_commander | — | Local/Offline OK | `backend/src/routes/api.ts:7571` |
| `POST` | `/api/messages/:id/ack` | JWT (HS256 + DB hydration) | — | — | Local/Offline OK | `backend/src/routes/api.ts:7694` |
| `GET` | `/api/city/reports/after-action.pdf` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, state_admin | incidents:view | Local/Offline OK | `backend/src/routes/api.ts:7735` |
| `GET` | `/api/district/reports/after-action.pdf` | JWT (HS256 + DB hydration) | dispatcher, state_admin | — | Local/Offline OK | `backend/src/routes/api.ts:7782` |
| `GET` | `/api/r2/triage` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, station_commander, state_admin | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:7847` |
| `POST` | `/api/r2/simulate` | JWT (HS256 + DB hydration) | city_commander, city_dispatcher, dispatcher, station_commander, state_admin | incidents:dispatch | Local/Offline OK | `backend/src/routes/api.ts:7863` |

---

## 3. Real-Time Socket.IO Events (`backend/src/sockets/socketManager.ts`)

| Direction | Event | Purpose |
| :--- | :--- | :--- |
| Client → Server | `register`, `dispatcher:switch_district`, `dispatcher:switch_city`, `dispatcher:switch_station` | Scoped room management |
| Client → Server | `heartbeat`, `sos:trigger`, `message:send`, `message:read`, `evidence:send`, `voice:chunk` | Telemetry, SOS, chat, receipts, evidence, PTT voice |
| Server → Client | `sos:ack`, `message:ack`, `message:receipt`, `message:receive`, `evidence:ack`, `voice:stream`, `auth:error` | Acknowledgments, receipts, broadcasts, errors |
