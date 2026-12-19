# Data Flow

This document traces the **actual data movement** across HERO's implemented subsystems, including input processing, internal persistence, outputs, external communication, and error handling.

---

## 1. Dual-Path Citizen SOS Flow (`SafeWalk` → `Command Node` / `Cloud`)

```mermaid
sequenceDiagram
    participant C as SafeWalk (safewalk-main)
    participant RX as HERO Receiver (Android)
    participant BE as Backend (:5001)
    participant DB as SQLite (backend)
    participant SB as Supabase Cloud
    participant UI as City/District/Station Portals

    C->>C: Manual/Crash/Voice trigger -> CountdownModal
    C->>C: Generate alertId + idempotencyKey + GPS + audio
    par Path A: Direct HTTPS
        C->>BE: POST /api/incidents/sos-ping (x-hero-gateway-key)
    and Path B: Offline SMS
        C->>RX: Cellular SMS (HERO-SOS|...)
        RX->>RX: HeroSmsBroadcastReceiver / NotificationScraper
        RX->>RX: Persist to hero_sms_gateway.db (sos_relay_queue)
        RX->>BE: LAN POST /api/incidents/sos-ping (HeroRelayWorker)
        RX-->>SB: Cloud fallback RPC ingest_safewalk_sos
    end
    BE->>DB: Deduplicate by idempotencyKey; write events + incidents + incident_timeline
    BE->>UI: Socket.IO scoped room broadcast (city / station / district)
```

- **Error Handling & Offline Resilience:**
  - If `SafeWalk` has no data network, the HTTPS ping is queued in client `localStorage` (`useOfflineQueue.ts`) while the native SMS path runs independently via SIM card.
  - On `HERO Receiver`, `HeroSosQueueDb.java` durably stores parsed SMS payloads and `HeroRelayWorker.java` (WorkManager) retries both LAN `:5001` and Supabase Cloud until acknowledged.
  - Duplicate arrivals from HTTPS + SMS converge safely via idempotency checks inside the backend ingestion pipeline.

---

## 2. Offline Incident Reporting & R1 Peer-to-Peer Relay

```text
Field Officer A (Offline / Airplane Mode + Wi-Fi/BT)
  1. Submits report in OfflineIncidentReportPanel (/officer)
     - Fields: incidentType, GPS/manual coords, compressed JPEG photo, peopleAffected
  2. PeerRelayService generates deterministic id (inc_<uuid>) & idempotencyKey
     - Saved immediately to local storage (hero_offline_incidents_v1)
  3. HeroNearbyPeerPlugin (Google Nearby Connections, Strategy.P2P_CLUSTER)
     - Chunks JSON payload (18,000-char frames) over Payload.fromBytes
  4. Field Officer B receives chunked payload -> saves locally (relayed_from_peer)
  5. When Officer A OR Officer B reconnects to District Node (:5001):
     - Flushes queued local + peer-relayed reports -> POST /api/sync/incidents
  6. Backend IncidentService.upsertOfflineIncident():
     - Preserves client ID
     - Merges duplicates by id / idempotency_key (keeps richer description/photo/coords, max(peopleAffected))
     - Inserts idempotent evidence photo row & timeline merge entry
```

- **Message Receipt Flow (`queued` → `delivered` → `read`):**
  1. Sender writes message locally (`queued`) and attempts Socket.IO `message:send` / REST `POST /api/messages` + Nearby peer relay.
  2. Server persists `delivered_at` and emits `message:ack` + `message:receipt`.
  3. Recipient opens chat → emits `message:read` (Socket.IO) or `POST /api/messages/read` (REST) + P2P receipt relay.
  4. Backend persists `read_at` / `read_by` in `messages` and `message_receipts`, then notifies sender and district dispatchers via `message:receipt`.

---

## 3. Incident Dispatch & Field Execution Flow

1. **Intake & Verification:** City portal (`/city/sos`, `/city/incidents`) reads `GET /api/events` and `GET /api/incidents`, calls `POST /api/incidents/:id/verify` or `POST /api/incidents/merge`.
2. **Recommendation (Optional):** `GET /api/incidents/:id/recommendations` runs `HeuristicRecommendationService` (Haversine distance + active assignment count + availability).
3. **Dispatch:** `POST /api/incidents/:id/assignments` (or `/dispatch`) writes `dispatch_assignments` and `incident_timeline`, then emits scoped Socket.IO events to the target station, city, district, and officer/team rooms.
4. **Field Progress:** Officer app (`/officer`) updates status locally via `MissionOfflineQueue` and submits `POST /api/assignments/:id/status` or batch `POST /api/sync/batch`. Concurrent cancellation/reassignment conflicts return `409 Conflict` rather than silently overwriting authoritative server state.
5. **Escalation:** City submits City→District via `POST /api/city/escalations`; District responds via `POST /api/escalations/:id/respond` or escalates District→State via `POST /api/district/escalations`.

---

## 4. Bidirectional Local-to-Cloud Synchronization Flow

```text
SQLite Mutation (Local Node)
  → Enqueued into cloud_sync_queue (CloudSyncService.enqueue)
  → Every 20s (startAutoSync(20000)):
      1. checkCloudReachable() against Supabase /rest/v1/districts
      2. If reachable: POST batched queue to /functions/v1/district-sync
         & pull remote district/user updates back into SQLite
      3. If unreachable: keep items queued locally without blocking operations
  → Conflicts recorded in sync_conflicts for review via GET /api/sync/conflicts
```

- **State Portal Dual Mode:** When `authMode === 'cloud'`, `/admin` queries Supabase directly via `SupabaseStateClient` / `StateCloudService`; in local mode, it queries `/api/state/*` on `:5001`.

---

## 5. GIS & Disaster Intelligence Data Flow

- **3D GIS Bridge (`Hero3DGisView.tsx` ↔ `gis-3d-explorer`):**
  1. `Hero3DGisView.tsx` renders `/gis-3d/viewer.html` in a same-origin `<iframe>`.
  2. Live officers, incidents, districts, and facilities are pushed via `postMessage`.
  3. Clicking a 3D entity sends a `postMessage` selection event back to React, validated with `isTrustedSameOriginEvent()` (`frontend/src/utils/originValidation.ts`).
- **2D / Intelligence Weather Feeds:**
  - `OpenMeteoService.ts`, `RainViewerService.ts`, and `TerrariumElevationService.ts` issue client-side HTTPS `fetch()` calls with timeouts; when offline or blocked, modules fall back to static/demo values and explicitly indicate `FALLBACK` / `Static Fallback` state.

---

## 6. Error Handling & Security Controls in Pipeline

- **HTTP Validation & Limits:** `express.json({ limit: '10mb' })`, Helmet headers, strict CORS allowlist, rate limiting (`1000/15m` prod / `5000/15m` dev; login `10/15m`).
- **Auth & Scope Failure:** Invalid/expired JWT returns `401`; deactivated user or cross-district/city/station request throws `ScopeForbiddenError` (`403`); offline `state_admin` login returns `503`.
- **Audit Trail:** Login successes/failures, logouts, user mutations, and operational actions are recorded in SQLite `audit_logs` via `AuditService.log()`.
- **Offline Storage Fallback:** `OfflineDatabase.ts` gracefully activates an in-memory fallback when IndexedDB is unavailable (e.g., restricted WebView/Node test runner).
