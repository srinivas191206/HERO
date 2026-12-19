# HERO R1 Enhancement & Implementation Changelog

**Base Commit Pulled:** `1758783` (`origin/main`)  
**Feature Scope:** R1 — Offline-first incident reporting, direct phone-to-phone peer relay (Google Nearby Connections: Wi-Fi Direct + Bluetooth), multi-phone ID-based merge on sync, and message delivered/read receipts.

---

## 1. Summary of Enhancements

1. **Offline-First Field Incident Reporting (`/officer` -> Report tab)**
   - Added a dedicated offline incident reporting form and queue view in the field officer app (`HERO Police`).
   - Supports **Incident Type** (`flood`, `fire`, `accident`, `collapse`, `medical`, `landslide`, `law_order`, `other`), **Location** (auto GPS + manual coordinate fallback), **Photo** (camera/file picker + offline telemetry stamp compressed to JPEG), and **People Affected** (`>= 0` stepper/input).
   - Saves immediately to local browser/WebView storage (`hero_offline_incidents_v1`) with a deterministic client-generated ID (`inc_<uuid>`) and `idempotencyKey` (`idem_inc_<uuid>`), requiring zero network or cellular connectivity.

2. **Direct Phone-to-Phone Peer Relay (Google Nearby Connections)**
   - Integrated `com.google.android.gms:play-services-nearby:19.3.0` into the Android `HERO_Police` app using `Strategy.P2P_CLUSTER` (Wi-Fi Direct + Bluetooth + BLE).
   - Supports automatic chunked framing (`18,000`-char chunks over `Payload.fromBytes`) so incidents with compressed base64 photos transfer reliably in **Airplane Mode (Wi-Fi + Bluetooth ON)**.
   - Automatically exchanges queued incidents, chat messages, and message receipts (`delivered` / `read`) whenever peers connect or new items are created.

3. **Multi-Phone Sync & Duplicate Merging by ID**
   - Any phone receiving a peer-relayed incident stores it locally (`relayed_from_peer`) and syncs all pending local + peer-relayed incidents to `POST /api/sync/incidents` once connected to a District Node (`:5001`) or internet.
   - Backend `IncidentService.upsertOfflineIncident` preserves client IDs and merges duplicate submissions by `id` / `idempotency_key` (retaining richer description, photo, coordinates, `max(peopleAffected)`, and appending a merge timeline entry + idempotent `evidence` photo record).

4. **Delivered & Read Receipts on Chat Messages**
   - Upgraded chat messages from server-ACK-only (`delivered`) to full `queued` -> `delivered` -> `read` lifecycle with `deliveredAt`, `readAt`, `readBy`, and per-user `message_receipts` persistence.
   - Emits and propagates receipts over Socket.IO (`message:read` / `message:receipt`), REST (`POST /api/messages/read`, `POST /api/sync/messages`), and offline Nearby Connections peer relay.

---

## 2. Files Modified & Added

### Backend (`backend/` & `supabase/`)
| File | Change Type | Details |
| :--- | :--- | :--- |
| `backend/src/config/db.ts` | Modified | Added `incident_type`, `people_affected`, `photo_data`, `idempotency_key` columns + index on `incidents`; added `delivery_status`, `delivered_at`, `read_at`, `read_by` on `messages`; created `message_receipts` table. |
| `backend/src/types/index.ts` | Modified | Extended `Incident` (`incidentType`, `peopleAffected`, `photoData`, `idempotencyKey`) and `Message` (`deliveryStatus`, `deliveredAt`, `readAt`, `readBy`). |
| `backend/src/services/incident/IncidentService.ts` | Modified | Updated `INCIDENT_SELECT_COLUMNS`; added `upsertOfflineIncident` for client-ID preservation, duplicate merging by ID, and automatic `evidence` photo insertion. |
| `backend/src/routes/api.ts` | Modified | Extended `POST /api/incidents` for offline fields & ID upsert; added `POST /api/sync/incidents`; updated `GET /api/messages` & `POST /api/messages` with receipt fields; added `POST /api/messages/read` and `POST /api/sync/messages`. |
| `backend/src/sockets/socketManager.ts` | Modified | Updated `message:send` to persist `delivered_at` and emit `message:receipt`; added `message:read` listener to persist `read_at`/`read_by` and notify the sender. |
| `backend/src/tests/r1OfflinePeerSync.test.ts` | Added | Unit + HTTP integration tests covering offline incident ID merge, `/api/sync/incidents`, `/api/messages/read`, and `GET /api/messages` receipt parity. |
| `supabase/migrations/20261218_r1_offline_incident_receipts.sql` | Added | PostgreSQL schema parity migration for Supabase (`incidents`, `messages`, `message_receipts`). |

### Android Native (`frontend/android/`)
| File | Change Type | Details |
| :--- | :--- | :--- |
| `frontend/android/app/build.gradle` | Modified | Added `com.google.android.gms:play-services-nearby:19.3.0`. |
| `frontend/android/app/src/main/AndroidManifest.xml` | Modified | Added `ACCESS_WIFI_STATE`, `CHANGE_WIFI_STATE`, `BLUETOOTH`, `BLUETOOTH_ADMIN`, `BLUETOOTH_SCAN`, `BLUETOOTH_ADVERTISE`, `BLUETOOTH_CONNECT`, and `NEARBY_WIFI_DEVICES` permissions. |
| `frontend/android/app/src/main/java/com/ap/police/mesh/HeroNearbyPeerPlugin.java` | Added | Capacitor plugin implementing Nearby Connections (`Strategy.P2P_CLUSTER`) advertising, discovery, auto-connect, chunked `BYTES` payload transfer, and runtime permission handling. |
| `frontend/android/app/src/main/java/com/ap/police/mesh/MainActivity.java` | Modified | Registered `HeroNearbyPeerPlugin.class`. |

### Frontend (`frontend/`)
| File | Change Type | Details |
| :--- | :--- | :--- |
| `frontend/src/types/index.ts` | Modified | Added `incidentType`, `peopleAffected`, `photoData`, `idempotencyKey` on `Incident`; `deliveryStatus`, `deliveredAt`, `readAt`, `readBy`, and `'read'` `syncStatus` on `Message`. |
| `frontend/src/plugins/HeroNearbyPeerPlugin.ts` | Added | TypeScript Capacitor plugin wrapper & listener types for `HeroNearbyPeer`. |
| `frontend/src/services/mesh/PeerRelayService.ts` | Added | Offline incident storage, photo compression, Nearby Connections relay orchestration, ID-based duplicate merging, batch incident/message/receipt sync, and read-receipt propagation. |
| `frontend/src/services/communication/SocketTransportProvider.ts` | Modified | Added `message:receipt` listener and `sendReadReceipts()` method. |
| `frontend/src/services/communication/CommunicationEngine.ts` | Modified | Integrated `peerRelayService.relayChatMessage()` on send and added `markMessagesRead()` (REST + Socket.IO + P2P receipt relay). |
| `frontend/src/services/priority/PriorityEngine.ts` | Modified | Preserves `'read'` status when draining queued messages and sets `deliveryStatus: 'delivered'` + `deliveredAt`. |
| `frontend/src/components/officer/OfflineIncidentReportPanel.tsx` | Added | UI for starting/stopping Nearby Peer Mesh, viewing connected peers, recording offline incidents (type, location, photo, people affected), and triggering/monitoring sync. |
| `frontend/src/app/officer/page.tsx` | Modified | Added **Report** tab, initialized `PeerRelayService`, auto-synced on reconnect, auto-marked incoming messages as read when viewing Chat, and rendered `Queued` / `Delivered` / `Read` receipt indicators. |
| `frontend/package.json` | Modified | Added `PeerRelayService.ts`, `HeroNearbyPeerPlugin.ts`, `OfflineDatabase.ts`, and `EventBus.ts` to the `test` script compilation list. |
| `frontend/tests/peerRelayService.test.mjs` | Added | Tests for offline incident recording, ID-based peer merge, batch sync, and `delivered`/`read` receipt transitions. |

---

## 3. Verification & Build Status

- **Frontend Typecheck & Unit Tests:** `tsc --noEmit` and `node --test tests/*.test.mjs` — **16/16 passed**.
- **Backend R1 & Prompt 15 Sync Tests:** `node --test dist/tests/r1OfflinePeerSync.test.js dist/tests/prompt15Sync.test.js` — **5/5 passed**.
- **Next.js Export & Capacitor Sync:** `npm run build` (`22/22` static pages) + `npx cap sync android` — **Succeeded**.
- **Android APK Build:** `gradlew.bat assemblePoliceDebug` — **Succeeded** (`frontend/android/app/build/outputs/apk/police/debug/app-police-debug.apk`).
