package com.ap.police.mesh;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class HeroSosQueueDb extends SQLiteOpenHelper {
    private static final String DB_NAME = "hero_sms_gateway.db";
    private static final int DB_VERSION = 6;
    private static final String TABLE_QUEUE = "sos_relay_queue";
    private static final String TABLE_INBOX = "sms_inbox_alerts";

    public static final String STATUS_CAPTURED = "CAPTURED";
    public static final String STATUS_QUEUED = "QUEUED";
    public static final String STATUS_FORWARDING = "FORWARDING";
    public static final String STATUS_FORWARDED = "FORWARDED";
    public static final String STATUS_FAILED = "FAILED";
    public static final String STATUS_RETRY_PENDING = "RETRY_PENDING";

    public static class QueuedItem {
        public final long id;
        public final String alertId;
        public final String packetType;
        public final Double lat;
        public final Double lng;
        public final String trigger;
        public final String userPhone;
        public final long timestampMs;
        public final String rawPayload;
        public final String senderNumber;
        public final int retryCount;
        public final String deliveryStatus;
        public final String idempotencyKey;
        public final String rawJson;
        public final long nextRetryAt;
        public final long createdAt;

        public QueuedItem(
                long id,
                String alertId,
                String packetType,
                Double lat,
                Double lng,
                String trigger,
                String userPhone,
                long timestampMs,
                String rawPayload,
                String senderNumber,
                int retryCount,
                String deliveryStatus,
                String idempotencyKey,
                String rawJson,
                long nextRetryAt,
                long createdAt) {
            this.id = id;
            this.alertId = alertId;
            this.packetType = packetType;
            this.lat = lat;
            this.lng = lng;
            this.trigger = trigger;
            this.userPhone = userPhone;
            this.timestampMs = timestampMs;
            this.rawPayload = rawPayload;
            this.senderNumber = senderNumber;
            this.retryCount = retryCount;
            this.deliveryStatus = deliveryStatus;
            this.idempotencyKey = idempotencyKey;
            this.rawJson = rawJson;
            this.nextRetryAt = nextRetryAt;
            this.createdAt = createdAt;
        }
    }

    public static class UpsertOutcome {
        public final boolean modified;
        public final HeroSmsPayload resolvedPayload;

        public UpsertOutcome(boolean modified, HeroSmsPayload resolvedPayload) {
            this.modified = modified;
            this.resolvedPayload = resolvedPayload;
        }
    }

    private static HeroSosQueueDb instance;
    private final Context appContext;

    public static synchronized HeroSosQueueDb getInstance(Context context) {
        if (instance == null) {
            instance = new HeroSosQueueDb(context.getApplicationContext());
        }
        return instance;
    }

    private HeroSosQueueDb(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
        this.appContext = context.getApplicationContext();
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL(
                "CREATE TABLE IF NOT EXISTS " + TABLE_QUEUE + " ("
                        + "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                        + "alert_id TEXT NOT NULL, "
                        + "packet_type TEXT NOT NULL, "
                        + "lat REAL, "
                        + "lng REAL, "
                        + "trigger_type TEXT, "
                        + "user_phone TEXT NOT NULL, "
                        + "timestamp_ms INTEGER NOT NULL, "
                        + "raw_payload TEXT NOT NULL, "
                        + "sender_number TEXT, "
                        + "retry_count INTEGER NOT NULL DEFAULT 0, "
                        + "delivery_status TEXT NOT NULL DEFAULT '" + STATUS_QUEUED + "', "
                        + "idempotency_key TEXT, "
                        + "raw_json TEXT, "
                        + "next_retry_at INTEGER NOT NULL DEFAULT 0, "
                        + "last_error TEXT, "
                        + "backend_incident_id TEXT, "
                        + "acknowledged_at INTEGER, "
                        + "created_at INTEGER NOT NULL"
                        + ")");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_queue_alert ON " + TABLE_QUEUE + " (alert_id, created_at)");
        db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS idx_queue_idem ON " + TABLE_QUEUE + " (idempotency_key)");
        createInboxTable(db);
    }

    private void createInboxTable(SQLiteDatabase db) {
        db.execSQL(
                "CREATE TABLE IF NOT EXISTS " + TABLE_INBOX + " ("
                        + "alert_id TEXT PRIMARY KEY, "
                        + "sender TEXT, "
                        + "user_phone TEXT NOT NULL, "
                        + "trigger_type TEXT, "
                        + "lat REAL, "
                        + "lng REAL, "
                        + "is_stop INTEGER NOT NULL DEFAULT 0, "
                        + "ping_count INTEGER NOT NULL DEFAULT 1, "
                        + "call_attempts INTEGER NOT NULL DEFAULT 0, "
                        + "sms_sent_count INTEGER NOT NULL DEFAULT 0, "
                        + "reply_status TEXT NOT NULL DEFAULT 'none', "
                        + "local_status TEXT NOT NULL DEFAULT 'pending_call', "
                        + "delivery_status TEXT NOT NULL DEFAULT '" + STATUS_CAPTURED + "', "
                        + "backend_incident_id TEXT, "
                        + "last_relay_error TEXT, "
                        + "forwarded_at INTEGER, "
                        + "message_body TEXT, "
                        + "breadcrumbs_json TEXT NOT NULL DEFAULT '[]', "
                        + "first_seen_at INTEGER NOT NULL, "
                        + "last_updated_at INTEGER NOT NULL"
                        + ")");
    }

    private void ensureColumn(SQLiteDatabase db, String table, String colName, String def) {
        Cursor c = db.rawQuery("PRAGMA table_info(" + table + ")", null);
        boolean found = false;
        try {
            while (c.moveToNext()) {
                if (colName.equalsIgnoreCase(c.getString(1))) {
                    found = true;
                    break;
                }
            }
        } finally {
            c.close();
        }
        if (!found) {
            db.execSQL("ALTER TABLE " + table + " ADD COLUMN " + colName + " " + def);
        }
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) {
            createInboxTable(db);
        }
        if (oldVersion < 3) {
            ensureColumn(db, TABLE_INBOX, "sms_sent_count", "INTEGER NOT NULL DEFAULT 0");
            ensureColumn(db, TABLE_INBOX, "reply_status", "TEXT NOT NULL DEFAULT 'none'");
        }
        if (oldVersion < 4) {
            ensureColumn(db, TABLE_INBOX, "message_body", "TEXT");
        }
        if (oldVersion < 5) {
            ensureColumn(db, TABLE_QUEUE, "delivery_status", "TEXT NOT NULL DEFAULT '" + STATUS_QUEUED + "'");
            ensureColumn(db, TABLE_QUEUE, "idempotency_key", "TEXT");
            ensureColumn(db, TABLE_QUEUE, "raw_json", "TEXT");
            ensureColumn(db, TABLE_QUEUE, "next_retry_at", "INTEGER NOT NULL DEFAULT 0");
            ensureColumn(db, TABLE_QUEUE, "last_error", "TEXT");
            ensureColumn(db, TABLE_QUEUE, "backend_incident_id", "TEXT");
            ensureColumn(db, TABLE_QUEUE, "acknowledged_at", "INTEGER");
            db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS idx_queue_idem ON " + TABLE_QUEUE + " (idempotency_key)");

            ensureColumn(db, TABLE_INBOX, "delivery_status", "TEXT NOT NULL DEFAULT '" + STATUS_CAPTURED + "'");
            ensureColumn(db, TABLE_INBOX, "backend_incident_id", "TEXT");
            ensureColumn(db, TABLE_INBOX, "last_relay_error", "TEXT");
            ensureColumn(db, TABLE_INBOX, "forwarded_at", "INTEGER");
        }
        if (oldVersion < 6) {
            // Wipe legacy pre-redesign test/orphaned rows; allow alerts from the last 60s onwards
            db.execSQL("DELETE FROM " + TABLE_QUEUE);
            db.execSQL("DELETE FROM " + TABLE_INBOX);
            appContext.getSharedPreferences(HeroSmsRelayService.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putLong(HeroSmsRelayService.KEY_MIN_SCAN_TS, System.currentTimeMillis() - 60_000L)
                    .putInt(HeroSmsRelayService.KEY_RELAYED_COUNT, 0)
                    .remove(HeroSmsRelayService.KEY_LAST_ERROR)
                    .apply();
        }
    }

    public synchronized void clearAllData() {
        SQLiteDatabase db = getWritableDatabase();
        db.execSQL("DELETE FROM " + TABLE_QUEUE);
        db.execSQL("DELETE FROM " + TABLE_INBOX);
        appContext.getSharedPreferences(HeroSmsRelayService.PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putLong(HeroSmsRelayService.KEY_MIN_SCAN_TS, System.currentTimeMillis())
                .putInt(HeroSmsRelayService.KEY_RELAYED_COUNT, 0)
                .remove(HeroSmsRelayService.KEY_LAST_ERROR)
                .apply();
    }

    /**
     * Atomically captures/updates an SOS box and enqueues it for forwarding in one synchronized lock,
     * eliminating orphaned CAPTURED rows with no queue entry.
     */
    public synchronized long captureAndEnqueue(HeroSmsPayload payload, String senderNumber) {
        UpsertOutcome outcome = upsertInboxAlertWithResolution(payload, senderNumber);
        if (!outcome.modified) {
            return -1L;
        }
        return enqueue(outcome.resolvedPayload, senderNumber);
    }

    public static String last10Digits(String phone) {
        if (phone == null) return "";
        String digits = phone.replaceAll("\\D", "");
        return digits.length() > 10 ? digits.substring(digits.length() - 10) : digits;
    }

    public synchronized boolean hasActiveAlertForPhone(String phone) {
        String tail = last10Digits(phone);
        if (tail.length() < 7) return false;
        SQLiteDatabase db = getReadableDatabase();
        Cursor c = db.rawQuery(
                "SELECT alert_id, user_phone, sender FROM " + TABLE_INBOX
                        + " WHERE local_status IN ('pending_call', 'calling', 'escalated_state')",
                null);
        try {
            while (c.moveToNext()) {
                if (tail.equals(last10Digits(c.getString(1))) || tail.equals(last10Digits(c.getString(2)))) {
                    return true;
                }
            }
        } finally {
            c.close();
        }
        return false;
    }

    private String findActiveSessionAlertIdLocked(SQLiteDatabase db, HeroSmsPayload payload) {
        String id = payload.alertId;
        if (id == null || !(id.startsWith("notif-") || id.startsWith("sms-") || id.startsWith("phone-"))) {
            return id;
        }
        String tail = last10Digits(payload.userPhone);
        if (tail.length() < 7) {
            return id;
        }
        Cursor c = db.rawQuery(
                "SELECT alert_id, user_phone, sender FROM " + TABLE_INBOX
                        + " WHERE local_status NOT IN ('safe', 'resolved') ORDER BY last_updated_at DESC LIMIT 80",
                null);
        try {
            while (c.moveToNext()) {
                if (tail.equals(last10Digits(c.getString(1))) || tail.equals(last10Digits(c.getString(2)))) {
                    return c.getString(0);
                }
            }
        } finally {
            c.close();
        }
        return "phone-" + tail + "-" + (payload.timestampMs / 1000L);
    }

    public synchronized String markRepliedSafeByPhone(String phone) {
        String tail = last10Digits(phone);
        if (tail.length() < 7) return null;
        SQLiteDatabase db = getWritableDatabase();
        Cursor c = db.rawQuery(
                "SELECT alert_id, user_phone, sender FROM " + TABLE_INBOX
                        + " WHERE local_status IN ('pending_call', 'calling', 'escalated_state') ORDER BY last_updated_at DESC",
                null);
        String matchedId = null;
        try {
            while (c.moveToNext()) {
                if (tail.equals(last10Digits(c.getString(1))) || tail.equals(last10Digits(c.getString(2)))) {
                    matchedId = c.getString(0);
                    break;
                }
            }
        } finally {
            c.close();
        }
        if (matchedId != null) {
            db.execSQL(
                    "UPDATE " + TABLE_INBOX
                            + " SET local_status = 'safe', is_stop = 1, reply_status = 'replied_safe', last_updated_at = ? WHERE alert_id = ?",
                    new Object[] { System.currentTimeMillis(), matchedId });
        }
        return matchedId;
    }

    public synchronized void recordFollowUpSms(String alertId) {
        if (alertId == null || alertId.trim().isEmpty()) return;
        SQLiteDatabase db = getWritableDatabase();
        db.execSQL(
                "UPDATE " + TABLE_INBOX
                        + " SET sms_sent_count = sms_sent_count + 1, reply_status = 'awaiting_reply', last_updated_at = ? WHERE alert_id = ?",
                new Object[] { System.currentTimeMillis(), alertId.trim() });
    }

    public synchronized boolean upsertInboxAlert(HeroSmsPayload payload, String senderNumber) {
        return upsertInboxAlertWithResolution(payload, senderNumber).modified;
    }

    /**
     * Groups sequential SOS notifications from the same caller into one chronological box (A -> B -> C),
     * deduplicating duplicate notifications/inbox replays and preserving full message & map metadata.
     */
    public synchronized UpsertOutcome upsertInboxAlertWithResolution(HeroSmsPayload payload, String senderNumber) {
        SQLiteDatabase db = getWritableDatabase();
        String sessionAlertId = findActiveSessionAlertIdLocked(db, payload);
        HeroSmsPayload resolved = payload.withAlertId(sessionAlertId);
        boolean isStop = "stop".equals(resolved.packetType);

        Cursor c = db.rawQuery(
                "SELECT lat, lng, is_stop, ping_count, call_attempts, local_status, breadcrumbs_json, first_seen_at, user_phone, sender, message_body "
                        + "FROM " + TABLE_INBOX + " WHERE alert_id = ?",
                new String[] { resolved.alertId });

        try {
            if (!c.moveToFirst()) {
                JSONArray crumbs = new JSONArray();
                JSONObject first = new JSONObject();
                first.put("lat", resolved.lat != null ? resolved.lat : 0.0);
                first.put("lng", resolved.lng != null ? resolved.lng : 0.0);
                first.put("timestamp", resolved.timestampMs);
                first.put("isStop", isStop);
                if (resolved.rawPayload != null) first.put("messageBody", resolved.rawPayload);
                if (resolved.mapsUrl != null && !resolved.mapsUrl.isEmpty()) first.put("mapsUrl", resolved.mapsUrl);
                if (resolved.idempotencyKey != null) first.put("idempotencyKey", resolved.idempotencyKey);
                crumbs.put(first);

                ContentValues cv = new ContentValues();
                cv.put("alert_id", resolved.alertId);
                cv.put("sender", senderNumber != null ? senderNumber : resolved.userPhone);
                cv.put("user_phone", resolved.userPhone);
                cv.put("trigger_type", resolved.trigger);
                if (resolved.lat != null) cv.put("lat", resolved.lat);
                if (resolved.lng != null) cv.put("lng", resolved.lng);
                cv.put("is_stop", isStop ? 1 : 0);
                cv.put("ping_count", 1);
                cv.put("call_attempts", 0);
                cv.put("sms_sent_count", 0);
                cv.put("reply_status", "none");
                cv.put("local_status", isStop ? "safe" : "pending_call");
                cv.put("delivery_status", STATUS_CAPTURED);
                cv.put("message_body", resolved.rawPayload);
                cv.put("breadcrumbs_json", crumbs.toString());
                cv.put("first_seen_at", resolved.timestampMs);
                cv.put("last_updated_at", resolved.timestampMs);
                db.insert(TABLE_INBOX, null, cv);
                return new UpsertOutcome(true, resolved);
            }

            Double curLat = c.isNull(0) ? null : c.getDouble(0);
            Double curLng = c.isNull(1) ? null : c.getDouble(1);
            int curPingCount = c.getInt(3);
            String curStatus = c.getString(5);
            String crumbsStr = c.getString(6);
            String curPhone = c.getString(8);
            String curSender = c.getString(9);
            String curBody = c.getString(10);

            JSONArray rawCrumbs;
            try {
                rawCrumbs = new JSONArray(crumbsStr);
            } catch (Exception e) {
                rawCrumbs = new JSONArray();
            }

            double ptLat = resolved.lat != null ? resolved.lat : 0.0;
            double ptLng = resolved.lng != null ? resolved.lng : 0.0;
            String normalizedBodyPrefix = normalizePrefix(resolved.rawPayload);

            for (int i = 0; i < rawCrumbs.length(); i++) {
                JSONObject existingPt = rawCrumbs.optJSONObject(i);
                if (existingPt == null) continue;
                String existingIdem = existingPt.optString("idempotencyKey", "");
                if (resolved.idempotencyKey != null && !resolved.idempotencyKey.isEmpty()
                        && resolved.idempotencyKey.equals(existingIdem)) {
                    return new UpsertOutcome(false, resolved);
                }
                long exTs = existingPt.optLong("timestamp", -1L);
                boolean exStop = existingPt.optBoolean("isStop", false);
                double exLat = existingPt.optDouble("lat", 0.0);
                double exLng = existingPt.optDouble("lng", 0.0);
                String exPrefix = normalizePrefix(existingPt.optString("messageBody", ""));
                boolean closeTime = Math.abs(exTs - resolved.timestampMs) <= 25000L;
                boolean sameCoords = Math.abs(exLat - ptLat) < 0.00002 && Math.abs(exLng - ptLng) < 0.00002;
                if (exStop == isStop && sameCoords && (exTs == resolved.timestampMs || (closeTime && normalizedBodyPrefix.equals(exPrefix)))) {
                    return new UpsertOutcome(false, resolved);
                }
            }

            JSONObject pt = new JSONObject();
            pt.put("lat", ptLat);
            pt.put("lng", ptLng);
            pt.put("timestamp", resolved.timestampMs);
            pt.put("isStop", isStop);
            if (resolved.rawPayload != null) pt.put("messageBody", resolved.rawPayload);
            if (resolved.mapsUrl != null && !resolved.mapsUrl.isEmpty()) pt.put("mapsUrl", resolved.mapsUrl);
            if (resolved.idempotencyKey != null) pt.put("idempotencyKey", resolved.idempotencyKey);
            rawCrumbs.put(pt);

            JSONArray sortedCrumbs = sortBreadcrumbsChronologically(rawCrumbs);

            int nextPingCount = isStop ? curPingCount : curPingCount + 1;
            String nextStatus = curStatus;
            if (isStop && ("pending_call".equals(curStatus) || "calling".equals(curStatus))) {
                nextStatus = "safe";
            } else if (!isStop
                    && ("pending_call".equals(curStatus) || "calling".equals(curStatus))
                    && nextPingCount >= 3) {
                nextStatus = "escalated_state";
            }

            ContentValues cv = new ContentValues();
            if (resolved.lat != null) cv.put("lat", resolved.lat);
            else if (curLat != null) cv.put("lat", curLat);
            if (resolved.lng != null) cv.put("lng", resolved.lng);
            else if (curLng != null) cv.put("lng", curLng);
            cv.put("is_stop", isStop ? 1 : c.getInt(2));
            cv.put("ping_count", nextPingCount);
            cv.put("local_status", nextStatus);
            cv.put("delivery_status", STATUS_QUEUED);
            if (isStop) cv.put("reply_status", "replied_safe");
            if (resolved.rawPayload != null && (curBody == null || resolved.rawPayload.length() >= curBody.length() || !resolved.rawPayload.equals(curBody))) {
                cv.put("message_body", resolved.rawPayload);
            }
            cv.put("breadcrumbs_json", sortedCrumbs.toString());
            cv.put("last_updated_at", Math.max(resolved.timestampMs, c.getLong(7)));
            if ("anonymous".equals(curPhone) && !"anonymous".equals(resolved.userPhone)) {
                cv.put("user_phone", resolved.userPhone);
            }
            if ((curSender == null || !curSender.matches(".*\\d{7,}.*")) && senderNumber != null && senderNumber.matches(".*\\d{7,}.*")) {
                cv.put("sender", senderNumber);
            }
            db.update(TABLE_INBOX, cv, "alert_id = ?", new String[] { resolved.alertId });
            return new UpsertOutcome(true, resolved);
        } catch (Exception ignored) {
            return new UpsertOutcome(false, resolved);
        } finally {
            c.close();
        }
    }

    private static String normalizePrefix(String body) {
        if (body == null) return "";
        String norm = body.replaceAll("\\s+", " ").trim();
        if (norm.endsWith("...")) norm = norm.substring(0, norm.length() - 3).trim();
        return norm.length() > 36 ? norm.substring(0, 36) : norm;
    }

    private static JSONArray sortBreadcrumbsChronologically(JSONArray arr) {
        List<JSONObject> list = new ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj != null) list.add(obj);
        }
        Collections.sort(list, Comparator.comparingLong(o -> o.optLong("timestamp", 0L)));
        JSONArray sorted = new JSONArray();
        for (JSONObject o : list) sorted.put(o);
        return sorted;
    }

    public synchronized void updateInboxState(String alertId, String localStatus, boolean incrementCall) {
        SQLiteDatabase db = getWritableDatabase();
        if (incrementCall) {
            db.execSQL(
                    "UPDATE " + TABLE_INBOX + " SET local_status = ?, call_attempts = call_attempts + 1, last_updated_at = ? WHERE alert_id = ?",
                    new Object[] { localStatus, System.currentTimeMillis(), alertId });
        } else {
            db.execSQL(
                    "UPDATE " + TABLE_INBOX + " SET local_status = ?, last_updated_at = ? WHERE alert_id = ?",
                    new Object[] { localStatus, System.currentTimeMillis(), alertId });
        }
    }

    public synchronized void updateInboxDeliveryStatus(
            String alertId,
            String deliveryStatus,
            String backendIncidentId,
            String lastError,
            Long forwardedAt) {
        if (alertId == null || alertId.trim().isEmpty()) return;
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("delivery_status", deliveryStatus);
        if (backendIncidentId != null && !backendIncidentId.isEmpty()) {
            cv.put("backend_incident_id", backendIncidentId);
        }
        if (lastError != null) {
            cv.put("last_relay_error", lastError);
        } else if (STATUS_FORWARDED.equals(deliveryStatus)) {
            cv.putNull("last_relay_error");
        }
        if (forwardedAt != null) {
            cv.put("forwarded_at", forwardedAt);
        }
        db.update(TABLE_INBOX, cv, "alert_id = ?", new String[] { alertId.trim() });
    }

    public synchronized JSONArray getInboxAlertsJson() {
        JSONArray arr = new JSONArray();
        SQLiteDatabase db = getReadableDatabase();
        Cursor c = db.rawQuery(
                "SELECT alert_id, sender, user_phone, trigger_type, lat, lng, is_stop, ping_count, call_attempts, sms_sent_count, reply_status, local_status, delivery_status, backend_incident_id, last_relay_error, forwarded_at, message_body, breadcrumbs_json, first_seen_at, last_updated_at "
                        + "FROM " + TABLE_INBOX
                        + " ORDER BY CASE WHEN local_status = 'safe' THEN 1 ELSE 0 END ASC, last_updated_at DESC LIMIT 100",
                null);
        try {
            while (c.moveToNext()) {
                JSONObject obj = new JSONObject();
                obj.put("alertId", c.getString(0));
                obj.put("sender", c.getString(1));
                obj.put("userPhone", c.getString(2));
                obj.put("trigger", c.getString(3));
                obj.put("lat", c.isNull(4) ? 0.0 : c.getDouble(4));
                obj.put("lng", c.isNull(5) ? 0.0 : c.getDouble(5));
                obj.put("isStop", c.getInt(6) == 1);
                obj.put("pingCount", c.getInt(7));
                obj.put("callAttempts", c.getInt(8));
                obj.put("smsSentCount", c.getInt(9));
                obj.put("replyStatus", c.getString(10));
                obj.put("localStatus", c.getString(11));
                obj.put("deliveryStatus", c.isNull(12) ? STATUS_CAPTURED : c.getString(12));
                obj.put("backendIncidentId", c.isNull(13) ? "" : c.getString(13));
                obj.put("lastRelayError", c.isNull(14) ? "" : c.getString(14));
                obj.put("forwardedAt", c.isNull(15) ? 0L : c.getLong(15));
                obj.put("messageBody", c.isNull(16) ? "" : c.getString(16));
                obj.put("forwardingAttempts", getAttemptsForAlertLocked(db, c.getString(0)));
                try {
                    obj.put("breadcrumbs", new JSONArray(c.getString(17)));
                } catch (Exception e) {
                    obj.put("breadcrumbs", new JSONArray());
                }
                obj.put("firstSeenAt", c.getLong(18));
                obj.put("lastUpdatedAt", c.getLong(19));
                obj.put("relayedCount", STATUS_FORWARDED.equals(c.getString(12)) ? 1 : 0);
                obj.put("pendingRelayCount",
                        (STATUS_QUEUED.equals(c.getString(12))
                                || STATUS_RETRY_PENDING.equals(c.getString(12))
                                || STATUS_FORWARDING.equals(c.getString(12))) ? 1 : 0);
                arr.put(obj);
            }
        } catch (Exception ignored) {
        } finally {
            c.close();
        }
        return arr;
    }

    public synchronized long enqueue(HeroSmsPayload payload, String senderNumber) {
        SQLiteDatabase db = getWritableDatabase();

        if (payload.idempotencyKey != null && !payload.idempotencyKey.isEmpty()) {
            Cursor dup = db.rawQuery(
                    "SELECT id FROM " + TABLE_QUEUE + " WHERE idempotency_key = ? LIMIT 1",
                    new String[] { payload.idempotencyKey });
            try {
                if (dup.moveToFirst()) {
                    return -1L;
                }
            } finally {
                dup.close();
            }
        }

        ContentValues cv = new ContentValues();
        cv.put("alert_id", payload.alertId);
        cv.put("packet_type", payload.packetType);
        if (payload.lat != null) cv.put("lat", payload.lat);
        else cv.putNull("lat");
        if (payload.lng != null) cv.put("lng", payload.lng);
        else cv.putNull("lng");
        cv.put("trigger_type", payload.trigger);
        cv.put("user_phone", payload.userPhone);
        cv.put("timestamp_ms", payload.timestampMs);
        cv.put("raw_payload", payload.rawPayload);
        cv.put("sender_number", senderNumber != null ? senderNumber : payload.userPhone);
        cv.put("retry_count", 0);
        cv.put("delivery_status", STATUS_QUEUED);
        cv.put("idempotency_key", payload.idempotencyKey);
        try {
            cv.put("raw_json", payload.toJson().toString());
        } catch (Exception ignored) {
        }
        cv.put("next_retry_at", 0L);
        cv.put("created_at", System.currentTimeMillis());

        long rowId = db.insertWithOnConflict(TABLE_QUEUE, null, cv, SQLiteDatabase.CONFLICT_IGNORE);
        if (rowId > 0) {
            updateInboxDeliveryStatus(payload.alertId, STATUS_QUEUED, null, null, null);
        }
        return rowId;
    }

    public synchronized void recoverStuckForwardingItems() {
        recoverStuckForwardingItems(false);
    }

    public synchronized void recoverStuckForwardingItems(boolean includeRecentOnBoot) {
        SQLiteDatabase db = getWritableDatabase();
        if (includeRecentOnBoot) {
            db.execSQL(
                    "UPDATE " + TABLE_QUEUE + " SET delivery_status = ?, next_retry_at = 0, last_error = COALESCE(last_error, ?) WHERE delivery_status = ?",
                    new Object[] { STATUS_RETRY_PENDING, "Recovered interrupted forward on restart (outcome unknown)", STATUS_FORWARDING });
            db.execSQL(
                    "UPDATE " + TABLE_INBOX + " SET delivery_status = ? WHERE delivery_status = ?",
                    new Object[] { STATUS_RETRY_PENDING, STATUS_FORWARDING });
        } else {
            long staleBefore = System.currentTimeMillis() - 60000L;
            db.execSQL(
                    "UPDATE " + TABLE_QUEUE + " SET delivery_status = ?, next_retry_at = 0 WHERE delivery_status = ? AND created_at < ?",
                    new Object[] { STATUS_RETRY_PENDING, STATUS_FORWARDING, staleBefore });
        }
    }

    /**
     * Bounded retention policy: prunes ONLY backend-acknowledged FORWARDED rows older than 7 days
     * or beyond 250 acknowledged entries. Never deletes unacknowledged or failed items.
     */
    public synchronized int pruneConfirmedHistory() {
        SQLiteDatabase db = getWritableDatabase();
        long sevenDaysAgo = System.currentTimeMillis() - (7L * 24L * 60L * 60L * 1000L);
        int deletedOld = db.delete(
                TABLE_QUEUE,
                "delivery_status = ? AND acknowledged_at IS NOT NULL AND acknowledged_at < ?",
                new String[] { STATUS_FORWARDED, String.valueOf(sevenDaysAgo) });
        int deletedExcess = 0;
        Cursor cnt = db.rawQuery(
                "SELECT COUNT(*) FROM " + TABLE_QUEUE + " WHERE delivery_status = ?",
                new String[] { STATUS_FORWARDED });
        try {
            if (cnt.moveToFirst() && cnt.getInt(0) > 250) {
                db.execSQL(
                        "DELETE FROM " + TABLE_QUEUE + " WHERE id IN ("
                                + "SELECT id FROM " + TABLE_QUEUE + " WHERE delivery_status = ? "
                                + "ORDER BY id DESC LIMIT -1 OFFSET 250)",
                        new Object[] { STATUS_FORWARDED });
                deletedExcess = cnt.getInt(0) - 250;
            }
        } finally {
            cnt.close();
        }
        return deletedOld + Math.max(0, deletedExcess);
    }

    public synchronized List<QueuedItem> getPendingBatch(int limit) {
        recoverStuckForwardingItems();
        List<QueuedItem> items = new ArrayList<>();
        SQLiteDatabase db = getReadableDatabase();
        long now = System.currentTimeMillis();
        Cursor c = db.rawQuery(
                "SELECT id, alert_id, packet_type, lat, lng, trigger_type, user_phone, timestamp_ms, raw_payload, sender_number, retry_count, delivery_status, idempotency_key, raw_json, next_retry_at, created_at "
                        + "FROM " + TABLE_QUEUE
                        + " WHERE delivery_status IN (?, ?, ?) AND next_retry_at <= ? "
                        + "ORDER BY id ASC LIMIT ?",
                new String[] {
                        STATUS_CAPTURED,
                        STATUS_QUEUED,
                        STATUS_RETRY_PENDING,
                        String.valueOf(now),
                        String.valueOf(limit)
                });
        try {
            while (c.moveToNext()) {
                Double lat = c.isNull(3) ? null : c.getDouble(3);
                Double lng = c.isNull(4) ? null : c.getDouble(4);
                items.add(new QueuedItem(
                        c.getLong(0),
                        c.getString(1),
                        c.getString(2),
                        lat,
                        lng,
                        c.getString(5),
                        c.getString(6),
                        c.getLong(7),
                        c.getString(8),
                        c.getString(9),
                        c.getInt(10),
                        c.isNull(11) ? STATUS_QUEUED : c.getString(11),
                        c.isNull(12) ? "" : c.getString(12),
                        c.isNull(13) ? "" : c.getString(13),
                        c.getLong(14),
                        c.getLong(15)));
            }
        } finally {
            c.close();
        }
        return items;
    }

    public synchronized void markQueueItemForwarding(long rowId, String alertId) {
        SQLiteDatabase db = getWritableDatabase();
        db.execSQL(
                "UPDATE " + TABLE_QUEUE + " SET delivery_status = ? WHERE id = ?",
                new Object[] { STATUS_FORWARDING, rowId });
        updateInboxDeliveryStatus(alertId, STATUS_FORWARDING, null, null, null);
    }

    public synchronized void markQueueItemForwarded(long rowId, String alertId, String backendIncidentId) {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        ContentValues cv = new ContentValues();
        cv.put("delivery_status", STATUS_FORWARDED);
        cv.putNull("last_error");
        if (backendIncidentId != null && !backendIncidentId.isEmpty()) {
            cv.put("backend_incident_id", backendIncidentId);
        }
        cv.put("acknowledged_at", now);
        db.update(TABLE_QUEUE, cv, "id = ?", new String[] { String.valueOf(rowId) });

        // Mark inbox row FORWARDED only if no newer unsent items remain queued for this alertId
        Cursor rem = db.rawQuery(
                "SELECT COUNT(*) FROM " + TABLE_QUEUE
                        + " WHERE alert_id = ? AND delivery_status IN (?, ?, ?, ?)",
                new String[] { alertId, STATUS_CAPTURED, STATUS_QUEUED, STATUS_FORWARDING, STATUS_RETRY_PENDING });
        int pending = 0;
        try {
            if (rem.moveToFirst()) pending = rem.getInt(0);
        } finally {
            rem.close();
        }
        if (pending == 0) {
            updateInboxDeliveryStatus(alertId, STATUS_FORWARDED, backendIncidentId, null, now);
        }
    }

    public synchronized void markQueueItemRetry(long rowId, String alertId, int nextRetryCount, long nextRetryAtMs, String errorMsg, boolean permanentFail) {
        SQLiteDatabase db = getWritableDatabase();
        String status = permanentFail ? STATUS_FAILED : STATUS_RETRY_PENDING;
        ContentValues cv = new ContentValues();
        cv.put("delivery_status", status);
        cv.put("retry_count", nextRetryCount);
        cv.put("next_retry_at", nextRetryAtMs);
        cv.put("last_error", errorMsg != null ? errorMsg : "Network/Backend error");
        db.update(TABLE_QUEUE, cv, "id = ?", new String[] { String.valueOf(rowId) });
        updateInboxDeliveryStatus(alertId, status, null, errorMsg, null);
    }

    public synchronized int scheduleRetryForFailed(String alertIdOrNull) {
        SQLiteDatabase db = getWritableDatabase();
        if (alertIdOrNull != null && !alertIdOrNull.trim().isEmpty()) {
            db.execSQL(
                    "UPDATE " + TABLE_QUEUE
                            + " SET delivery_status = ?, next_retry_at = 0 WHERE alert_id = ? AND delivery_status IN (?, ?)",
                    new Object[] { STATUS_RETRY_PENDING, alertIdOrNull.trim(), STATUS_FAILED, STATUS_RETRY_PENDING });
            db.execSQL(
                    "UPDATE " + TABLE_INBOX
                            + " SET delivery_status = ? WHERE alert_id = ? AND delivery_status IN (?, ?)",
                    new Object[] { STATUS_RETRY_PENDING, alertIdOrNull.trim(), STATUS_FAILED, STATUS_RETRY_PENDING });
        } else {
            db.execSQL(
                    "UPDATE " + TABLE_QUEUE
                            + " SET delivery_status = ?, next_retry_at = 0 WHERE delivery_status IN (?, ?)",
                    new Object[] { STATUS_RETRY_PENDING, STATUS_FAILED, STATUS_RETRY_PENDING });
            db.execSQL(
                    "UPDATE " + TABLE_INBOX
                            + " SET delivery_status = ? WHERE delivery_status IN (?, ?)",
                    new Object[] { STATUS_RETRY_PENDING, STATUS_FAILED, STATUS_RETRY_PENDING });
        }
        return getPendingCount();
    }

    private int getAttemptsForAlertLocked(SQLiteDatabase db, String alertId) {
        Cursor c = db.rawQuery(
                "SELECT MAX(retry_count), COUNT(*) FROM " + TABLE_QUEUE + " WHERE alert_id = ?",
                new String[] { alertId });
        try {
            if (c.moveToFirst()) {
                int maxRetry = c.isNull(0) ? 0 : c.getInt(0);
                int jobs = c.isNull(1) ? 0 : c.getInt(1);
                return jobs > 0 ? Math.max(1, maxRetry + 1) : 0;
            }
            return 0;
        } finally {
            c.close();
        }
    }

    public synchronized int getForwardedTodayCount() {
        java.util.Calendar cal = java.util.Calendar.getInstance();
        cal.set(java.util.Calendar.HOUR_OF_DAY, 0);
        cal.set(java.util.Calendar.MINUTE, 0);
        cal.set(java.util.Calendar.SECOND, 0);
        cal.set(java.util.Calendar.MILLISECOND, 0);
        long midnightMs = cal.getTimeInMillis();

        SQLiteDatabase db = getReadableDatabase();
        Cursor c = db.rawQuery(
                "SELECT COUNT(*) FROM " + TABLE_QUEUE + " WHERE delivery_status = ? AND acknowledged_at >= ?",
                new String[] { STATUS_FORWARDED, String.valueOf(midnightMs) });
        try {
            return c.moveToFirst() ? c.getInt(0) : 0;
        } finally {
            c.close();
        }
    }

    public synchronized int getPendingCount() {
        SQLiteDatabase db = getReadableDatabase();
        Cursor c = db.rawQuery(
                "SELECT COUNT(*) FROM " + TABLE_QUEUE + " WHERE delivery_status IN (?, ?, ?, ?)",
                new String[] { STATUS_CAPTURED, STATUS_QUEUED, STATUS_FORWARDING, STATUS_RETRY_PENDING });
        try {
            return c.moveToFirst() ? c.getInt(0) : 0;
        } finally {
            c.close();
        }
    }
}
