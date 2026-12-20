# R1 Validation — Offline-First Incident Reporting & Peer Relay

**Requirement:** R1 (10 pts)  
**Team Code:** `HWA26-F5C9` · **Release Tag:** `phase2-final`  
**Status:** **PASS**

---

## 1. Acceptance Criteria & Evidence Matrix

| Check | Implementation | Verification Evidence |
| :--- | :--- | :--- |
| **1. Record incident offline (type, location, photo, people affected)** | [`OfflineIncidentReportPanel.tsx`](../../frontend/src/components/officer/OfflineIncidentReportPanel.tsx), [`PeerRelayService.ts`](../../frontend/src/services/mesh/PeerRelayService.ts), [`db.ts`](../../backend/src/config/db.ts) | 480×360 JPEG photo compression, auto GPS + manual coordinate fallback, `QuotaExceededError` pruning of synced photos, SQLite columns `incident_type`, `people_affected`, `photo_data`, `idempotency_key`. |
| **2. Direct phone-to-phone exchange (Nearby Connections)** | [`HeroNearbyPeerPlugin.java`](../../frontend/android/app/src/main/java/com/ap/police/mesh/HeroNearbyPeerPlugin.java), [`HeroNearbyPeerPlugin.ts`](../../frontend/src/plugins/HeroNearbyPeerPlugin.ts), [`apks/HERO_Police_v1.6.apk`](../../apks/HERO_Police_v1.6.apk) | Google Play Services Nearby (`19.3.0`, `Strategy.P2P_CLUSTER`, Wi-Fi Direct + BT/BLE), UTF-8 byte-safe chunking (`7,500`-char chunks under 32 KB limit), async `isAdvertising`/`isDiscovering` callbacks. |
| **3. Sync on reconnect & merge duplicates by ID** | [`IncidentService.ts`](../../backend/src/services/incident/IncidentService.ts), `POST /api/sync/incidents` in [`api.ts`](../../backend/src/routes/api.ts), [`officer/page.tsx`](../../frontend/src/app/officer/page.tsx) | `r1OfflinePeerSync.test.ts` (**2/2 PASS**): merges duplicates by `id`/`idempotency_key`, preserves `Math.max(people_affected)`, longest description, and photo evidence. |
| **4. Delivered / read receipts once a path exists** | [`socketManager.ts`](../../backend/src/sockets/socketManager.ts), [`SocketTransportProvider.ts`](../../frontend/src/services/communication/SocketTransportProvider.ts), [`StationCommsAndEvidenceSections.tsx`](../../frontend/src/components/station/StationCommsAndEvidenceSections.tsx), [`station/page.tsx`](../../frontend/src/app/station/page.tsx) | `r1OfflinePeerSync.test.ts` & `peerRelayService.test.mjs` (**2/2 PASS**). Tracks `Pending` / `Delivered` / `Read` via `message_receipts` and preserves unconfirmed receipt IDs on partial sync. |

---

## 2. APK & Build Verification

- **Rebuilt APK:** `apks/HERO_Police_v1.6.apk` (`35 MB`, Temurin JDK 17 + Capacitor Android sync).
- **SHA-256:** `d229208ace99af7e9a2ecbdfcd02fceddab6bd95eed34142e99d748b780ed25c`.
- **Previously recorded external verification:** Physical 2-phone Airplane Mode demo & APK install completed.

## 3. Known Limitations

- Multi-hop MANET routing protocols (AODV, OLSR, BATMAN-adv) are not implemented; Google Nearby Connections (`Strategy.P2P_CLUSTER`) performs direct peer-to-peer exchange.
- Base64 JPEG photos stored in `localStorage` under extended outages can approach WebView storage quotas (mitigated by pruning already-synced photos on `QuotaExceededError`).
