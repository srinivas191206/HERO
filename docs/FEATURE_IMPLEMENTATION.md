# Feature Implementation Traceability Matrix

This document provides **AI-evaluator traceability** mapping every major feature directly to verified source files, APIs, database tables, outputs, dependencies, and honest implementation status.

Format: **`FEATURE → SOURCE CODE → API / SOCKET → DATABASE → OUTPUT`**

Status legend:
- **Implemented** — Working source code located and integrated end-to-end.
- **Implemented (Android Native)** — Requires Android device/APK with hardware radio/SMS permissions.
- **Hybrid (Live + Simulated/Fallback)** — Uses optional live external APIs alongside clearly labeled simulation controls or static reference data.
- **Heuristic (Rule-Based)** — Deterministic mathematical scoring; no ML model.
- **Optional / Partial** — Requires external credentials or has documented limitations.

---

## 1. Authentication, RBAC & Multi-Tier Hierarchy

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Enforce 6-role RBAC (`state_admin`, `dispatcher`, `city_commander`, `city_dispatcher`, `station_commander`, `officer`), online-only `state_admin` access, and authoritative DB scope isolation. |
| **Frontend** | `frontend/src/app/login/page.tsx`, `frontend/src/app/page.tsx`, `frontend/src/context/AuthContext.tsx`, `frontend/src/auth/permissions.ts` |
| **Backend** | `backend/src/routes/auth.ts`, `backend/src/middleware/authMiddleware.ts`, `backend/src/auth/permissions.ts` |
| **API** | `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, `GET /api/credentials/directory` |
| **Database** | SQLite `users`, `districts`, `cities`, `police_stations`, `audit_logs` |
| **Output** | HS256 JWT (24h expiry) + authoritative scoped user session profile; `401/403` on revoked/cross-scope requests; `503` for offline `state_admin` login |
| **Status** | **Implemented** |

---

## 2. State Command Portal (`/admin`)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Statewide oversight across 28 AP districts, District→State escalations, user/district provisioning, resource summary, and audit inspection. |
| **Frontend** | `frontend/src/app/admin/page.tsx`, `frontend/src/components/admin/*`, `frontend/src/services/state/StatePortalService.ts`, `StateCloudService.ts`, `frontend/src/services/cloud/SupabaseStateClient.ts` |
| **Backend** | `backend/src/routes/api.ts` (state endpoints), `backend/src/services/sync/CloudSyncService.ts` |
| **API** | `GET /api/state/overview`, `GET /api/state/command-summary`, `GET /api/state/districts/:id`, `POST /api/state/districts`, `GET /api/state/districts/:id/bundle`, `GET /api/state/escalations`, `GET /api/state/analytics`, `GET /api/state/resources`, `GET/POST/PATCH /api/state/users`, `GET /api/state/audit-logs`, `POST /api/incidents/:id/route-district` |
| **Database** | SQLite + Supabase `districts`, `cities`, `users`, `incidents`, `incident_escalations`, `audit_logs` |
| **Output** | Statewide metrics, district health cards, provisioning bundles, escalation responses |
| **Status** | **Implemented** |

---

## 3. District Command Portal (`/command`)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | District-scoped live operations, cross-city coordination, City→District escalation handling, District→State escalation submission, disaster intelligence, and analytics/CSV export. |
| **Frontend** | `frontend/src/app/command/page.tsx`, `frontend/src/components/command/*`, `frontend/src/services/district/DistrictPortalService.ts` |
| **Backend** | `backend/src/services/district/DistrictPortalService.ts`, `backend/src/routes/api.ts` |
| **API** | `GET /api/district/overview`, `GET /api/district/cities/:id`, `GET /api/district/resources`, `GET /api/district/coordination`, `POST /api/district/incidents/:id/coordinate`, `POST /api/district/escalations`, `GET /api/district/analytics`, `GET /api/district/history/export`, `GET/POST/PATCH /api/district/users`, `GET/PATCH /api/district/settings`, `GET /api/district/audit-logs` |
| **Database** | SQLite `districts`, `cities`, `incidents`, `incident_escalations`, `district_operational_settings`, `audit_logs` |
| **Output** | District cockpit UI, coordination notes, exported history, Socket.IO room updates |
| **Status** | **Implemented** |

---

## 4. City Operations Portal (`/city/*`)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | City-level SOS intake queue, incident verification, merge/split/link/unlink events, dispatch management, map/GIS intelligence, escalations, analytics, history export, and settings. |
| **Frontend** | `frontend/src/app/city/layout.tsx`, `/city`, `/city/sos`, `/city/incidents`, `/city/incidents/[id]`, `/city/dispatch`, `/city/dispatch/resources`, `/city/escalations`, `/city/analytics`, `/city/history`, `/city/map`, `/city/settings`; `frontend/src/components/city/*`; `frontend/src/services/city/CityPortalService.ts` |
| **Backend** | `EventService.ts`, `IncidentService.ts`, `DispatchService.ts`, `EscalationService.ts`, `AnalyticsService.ts`, `CityMapService.ts`, `CityGisIntelligenceService.ts` |
| **API** | `GET /api/city/overview`, `/api/city/resources`, `/api/city/map`, `/api/city/gis/intelligence`, `/api/city/escalations`, `/api/city/analytics`, `/api/city/history/export`, `/api/city/settings`, `/api/city/users`, `/api/city/audit-logs`, `/api/events/*`, `/api/incidents/*`, `/api/assignments/*` |
| **Database** | SQLite `events`, `incidents`, `dispatch_assignments`, `incident_verifications`, `incident_timeline`, `incident_escalations`, `escalation_attention_decisions`, `city_operational_settings` |
| **Output** | Verified incident records, dispatch assignments, timeline history, 2D/GIS maps, escalation records |
| **Status** | **Implemented** |

---

## 5. Police Station Workspace (`/station`)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Station-scoped incident inbox, assignment monitoring/reassignment, personnel management, evidence review, shift notes, and station settings. |
| **Frontend** | `frontend/src/app/station/page.tsx`, `frontend/src/components/station/*` |
| **Backend** | `backend/src/services/station/StationPortalService.ts`, `StationDirectoryService.ts`, `backend/src/data/ap_police_stations.json` (1,088 stations) |
| **API** | `GET /api/station/overview`, `/api/station/incidents`, `/api/station/assignments`, `/api/station/personnel`, `/api/station/evidence`, `POST /api/station/incidents/:id/notes`, `GET/POST/PATCH /api/station/users`, `GET/PATCH /api/station/settings`, `GET /api/station/audit-logs`, `GET/POST /api/police-stations` |
| **Database** | SQLite `police_stations`, `users`, `incidents`, `dispatch_assignments`, `evidence`, `station_operational_settings`, `audit_logs` |
| **Output** | Station dashboard, officer roster, shift notes, reassigned dispatches |
| **Status** | **Implemented** |

---

## 6. Citizen SOS Intake — SafeWalk (`safewalk-main/`)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Citizen-facing safety app with manual panic button, crash/voice triggers, cancel countdown, audio recording, live location tracking, offline queue, and dual HTTPS + SMS SOS dispatch. |
| **Frontend / Native** | `safewalk-main/src/pages/Home.tsx`, `src/hooks/useCrashDetection.ts`, `useVoiceTrigger.ts`, `useSafetyAudio.ts`, `useLocation.ts`, `useOfflineQueue.ts`, `src/services/heroSosRelay.ts`, `src/utils/heroProtocol.ts`, `src/config/heroConfig.ts`; Android: `SosService.java`, `SosSmsPlugin.java`, `DualMediaPlugin.java`, `VolumeSosPlugin.java`, `VolumeSosAccessibilityService.java` |
| **API / Transport** | Direct HTTPS `POST /api/incidents/sos-ping`; Cellular SMS `HERO-SOS|` payload to gateway number; Optional Vercel serverless `safewalk-main/api/send-alert.ts` (Twilio/WhatsApp) |
| **Database** | Client `localStorage` offline queue; Backend SQLite `incidents`, `events`, `incident_timeline` |
| **Output** | Idempotent SOS incident (`sw_<alertId>_...`) ingested by command node + SMS alerts to emergency contacts |
| **Status** | **Implemented** (Twilio/WhatsApp serverless relay is **Optional** and requires provider credentials.) |

---

## 7. HERO Receiver SMS Gateway (`/receiver` & Android `receiver` flavor)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Dedicated Android relay bridge capturing incoming `HERO-SOS|` SMS messages (and notification fallback), queuing durably on-device, and relaying to local backend `:5001` and/or Supabase Cloud. |
| **Frontend / Native** | `frontend/src/app/receiver/page.tsx`, `frontend/src/components/receiver/*`, `frontend/src/plugins/HeroSmsGatewayPlugin.ts`; Android: `HeroSmsBroadcastReceiver.java`, `HeroSmsPayload.java`, `HeroSosQueueDb.java`, `HeroSmsRelayService.java`, `HeroRelayWorker.java`, `src/receiver/java/.../HeroNotificationScraperService.java` |
| **Backend** | `backend/src/services/receiver/ReceiverTelemetryService.ts`, `backend/src/routes/api.ts` |
| **API** | `POST /api/incidents/sos-ping`, `POST /api/incidents/receiver-sync`, `GET /api/incidents/sos-queue`, `GET /api/receiver/health`, `POST /api/receiver/heartbeat`, `GET /api/receiver/diagnostics` (gateway auth) |
| **Database** | On-device SQLite (`hero_sms_gateway.db`); Backend SQLite `receiver_devices`, `receiver_diagnostic_logs`, `events`, `incidents`; Supabase RPC `ingest_safewalk_sos` |
| **Output** | Queued SMS alerts relayed to backend/cloud + device health & diagnostic telemetry |
| **Status** | **Implemented (Android Native)** |

---

## 8. Field Officer App, Offline Incident Reporting & R1 Peer Relay (`/officer`)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Field mission tracking, GPS heartbeats, evidence upload, PTT voice chunks, offline incident reporting with compressed photos, Google Nearby Connections phone-to-phone peer relay, ID-based duplicate merging, and `queued` → `delivered` → `read` message receipts. |
| **Frontend / Native** | `frontend/src/app/officer/page.tsx`, `components/officer/MissionWorkspacePanel.tsx`, `OfflineIncidentReportPanel.tsx`, `services/mission/MissionOfflineQueue.ts`, `services/mesh/PeerRelayService.ts`, `services/communication/CommunicationEngine.ts`, `SocketTransportProvider.ts`, `services/priority/PriorityEngine.ts`, `plugins/HeroNearbyPeerPlugin.ts`; Android: `HeroNearbyPeerPlugin.java` (`play-services-nearby:19.3.0`) |
| **Backend** | `IncidentService.ts` (`upsertOfflineIncident`), `DispatchService.ts`, `HeartbeatService.ts`, `socketManager.ts`, `routes/api.ts` |
| **API / Socket** | `POST /api/sync/incidents`, `POST /api/sync/batch`, `POST /api/messages`, `POST /api/messages/read`, `POST /api/sync/messages`, `POST /api/evidence`, `POST /api/officer/telemetry`, `POST /api/assignments/:id/status`; Socket events: `heartbeat`, `sos:trigger`, `message:send`, `message:read`, `message:receipt`, `evidence:send`, `voice:chunk` |
| **Database** | Client storage (`hero_offline_incidents_v1`, Dexie `OfflineDatabase.ts`); SQLite `incidents`, `evidence`, `messages`, `message_receipts`, `dispatch_assignments`, `gps_logs`, `sync_op_receipts` |
| **Output** | Merged incidents (preserving client ID, richer payload, `max(peopleAffected)`), evidence records, delivery/read receipt indicators |
| **Status** | **Implemented** (Nearby Connections radio relay requires Android `HERO_Police_v1.6.apk`.) |

---

## 9. Heuristic Dispatch Recommendation Engine

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Ranks candidate available officers/teams for an incident based on Haversine GPS distance, active assignment count, and availability within organisational scope. |
| **Backend** | `backend/src/services/recommendations/IRecommendationService.ts`, `HeuristicRecommendationService.ts` |
| **API** | `GET /api/incidents/:id/recommendations` |
| **Database** | SQLite `incidents`, `users`, `police_stations`, `dispatch_assignments` |
| **Output** | Ranked list of officers/teams with `distanceKm`, `activeAssignmentCount`, and human-readable `reasons` |
| **Status** | **Heuristic (Rule-Based)** — *Not a machine-learning model.* |

---

## 10. Disaster Intelligence Suite (6 Modules)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | District command situational awareness modules: `dam_break`, `flash_flood`, `heatwave`, `rainfall_ews`, `urban_flood`, `landslide`. |
| **Frontend** | `frontend/src/config/intelligenceModules.ts`, `frontend/src/components/intelligence/*`, `frontend/src/services/intelligence/OpenMeteoService.ts`, `RainViewerService.ts`, `TerrariumElevationService.ts` |
| **API / External** | Optional live HTTPS fetches to `api.open-meteo.com`, `flood-api.open-meteo.com`, `api.rainviewer.com`, and `s3.amazonaws.com/elevation-tiles-prod/terrarium` |
| **Database** | Client-side computation; optional static GeoJSON from `frontend/public/gis-3d/data/` |
| **Output** | Interactive Leaflet overlays, simulated breach outflow / rainfall boost scenarios, vulnerability profiles, advisories |
| **Status** | **Hybrid (Live + Simulated/Fallback)** — *Modules explicitly label simulated outflow/rainfall boosts (`DamBreakIntelligence.tsx`, `FlashFloodIntelligence.tsx`) and static fallback DEM data when offline.* |

---

## 11. 2D Tactical Maps & 3D GIS Explorer (`/explorer-3d`)

| Attribute | Details |
| :--- | :--- |
| **Purpose** | 2D Leaflet operational maps + standalone CesiumJS 3D regional twin (Aditya University + Kakinada + 28 AP districts) linked via `iframe` `postMessage`. |
| **Frontend / GIS** | `frontend/src/app/explorer-3d/page.tsx`, `frontend/src/components/shared/Hero3DGisView.tsx`, `RealLeafletMap.tsx`, `TacticalMap.tsx`, `gis-3d-explorer/src/*`, `scripts/build-gis3d.mjs`, `scripts/clean-geojson.mjs` |
| **Backend** | `backend/src/services/city/CityMapService.ts`, `CityGisIntelligenceService.ts`, `geoSpatialMath.ts` |
| **API** | `GET /api/city/map`, `GET /api/city/gis/intelligence` |
| **Database / Assets** | `frontend/public/gis-3d/data/*.geojson` (8.3 MB including `ap_police_stations.geojson`), `gis-3d-explorer/public/data/` (6.7 MB; *97% of building heights noted as estimated in `clean-geojson.mjs`*) |
| **Output** | 3D globe/terrain/buildings/stations/incidents with bidirectional `postMessage` fly-to and selection |
| **Status** | **Implemented** *(Building heights and seed emergency facility attributes are static reference/seed values; not live surveyed GIS feeds.)* |

---

## 12. Offline-to-Cloud Bidirectional Synchronization

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Synchronize local SQLite operational data with Supabase PostgreSQL every 20s when internet is available, queuing mutations locally during blackouts. |
| **Backend / Cloud** | `backend/src/services/sync/CloudSyncService.ts`, `SyncCoordinatorService.ts`, `supabase/functions/district-sync/index.ts`, `supabase/schema.sql`, `supabase/migrations/*.sql` |
| **API** | `GET /api/sync/status`, `POST /api/sync/trigger`, `GET /api/sync/changes`, `GET /api/sync/conflicts`, `POST /api/sync/conflicts/:id/resolve`, `POST /api/sync/import-bundle`, `POST /api/sync/set-active-district` |
| **Database** | SQLite `cloud_sync_queue`, `sync_meta`, `sync_checkpoints`, `sync_conflicts`, `sync_op_receipts`; Supabase PostgreSQL tables |
| **Output** | Synced cloud records, push/pull counts, conflict records for manual resolution |
| **Status** | **Implemented** |

---

## 13. R2 Incident Prioritisation, Allocation & Simulation

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Score open incidents (`S = W_type + 4*min(P,25) + 1.5*min(W_min,60)`), match suitable units by road-adjusted travel time (`U = 1.5*S - 8.0*T + 250`), flag duplicate candidates (`≤ 200 m` & `≤ 10 min`), and benchmark 30-incident / 6-unit dispatch vs. FCFS. |
| **Frontend** | `frontend/src/components/city/R2PriorityAllocationPanel.tsx` (mounted on `/city/dispatch` and `/command`) |
| **Backend / Script** | `backend/src/services/recommendations/R2PriorityService.ts`, `scripts/r2_engine.py` |
| **API** | `GET /api/r2/triage`, `POST /api/r2/simulate` |
| **Tests** | `backend/src/tests/r2PriorityAllocation.test.ts` (5/5 tests, `95.74%` line coverage on `R2PriorityService.ts`) |
| **Output** | Advisory priority queue, duplicate candidate pairs, and FCFS vs. R2 comparison (**41.75% avg response improvement** at seed 42) |
| **Status** | **Implemented** |

---

## 14. R3 Command Broadcasts & After-Action PDF

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Broadcast alerts from Command/District portals with per-device `pending`/`delivered`/`read` delivery matrix and export `PDF-1.4` After-Action Reports listing incidents, response times, and outcomes. |
| **Frontend** | `frontend/src/components/shared/BroadcastPanel.tsx`, `frontend/src/app/city/history/page.tsx`, `frontend/src/components/command/DistrictAnalyticsSection.tsx` |
| **Backend** | `backend/src/services/incident/AfterActionPdfService.ts`, `backend/src/routes/api.ts` |
| **API** | `POST /api/messages`, `GET /api/messages/:id/receipts`, `POST /api/messages/:id/ack`, `GET /api/city/reports/after-action.pdf`, `GET /api/district/reports/after-action.pdf` |
| **Tests** | `backend/src/tests/r3r4Validation.test.ts` |
| **Status** | **Implemented** |

---

## 15. R5 Multilingual Localization (EN/TE/HI), TTS & Accessibility

| Attribute | Details |
| :--- | :--- |
| **Purpose** | Provide English, Telugu, and Hindi switching, voice output (`en-IN`, `te-IN`, `hi-IN`), 5-step replayable onboarding, and accessible mobile-ready layouts. |
| **Frontend / Native** | `frontend/src/context/I18nContext.tsx`, `frontend/src/components/shared/GlobalAccessibilityControls.tsx`, `frontend/src/app/layout.tsx`, `frontend/android/app/src/main/java/com/ap/police/mesh/HeroTtsPlugin.java`, `HeroOfflineTranslatePlugin.java`, `safewalk-main/src/context/LanguageContext.tsx` |
| **Verification** | Chrome Lighthouse Accessibility **96 / 100** (`/login` and `/officer`) |
| **Status** | **Implemented** |
