package com.ap.police.mesh;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Background + Foreground relay service that automatically drains HeroSosQueueDb whenever
 * a new SOS is captured or network connectivity returns, persisting explicit delivery states
 * (CAPTURED -> QUEUED -> FORWARDING -> FORWARDED / RETRY_PENDING / FAILED).
 */
public class HeroSmsRelayService extends Service {
    private static final String TAG = "HeroSmsRelayService";
    private static final String CHANNEL_ID = "hero_sms_gateway_channel";
    private static final int NOTIFICATION_ID = 4401;

    public static final String ACTION_START_LISTENING = "com.ap.police.mesh.action.START_RELAY";
    public static final String ACTION_FLUSH_QUEUE = "com.ap.police.mesh.action.FLUSH_QUEUE";
    public static final String ACTION_STOP_SERVICE = "com.ap.police.mesh.action.STOP_RELAY";
    public static final String ACTION_RELAY_EVENT = "com.ap.police.mesh.SOS_RELAY_EVENT";

    public static final String PREFS_NAME = "hero_gateway_prefs";
    public static final String KEY_BACKEND_URL = "backend_url";
    public static final String KEY_GATEWAY_KEY = "gateway_key";
    public static final String KEY_CLOUD_URL = "cloud_url";
    public static final String KEY_CLOUD_ANON_KEY = "cloud_anon_key";
    public static final String KEY_CLOUD_TOKEN = "cloud_token";
    public static final String KEY_ENABLED = "relay_enabled";
    public static final String KEY_RELAYED_COUNT = "relayed_count";
    public static final String KEY_LAST_ERROR = "last_error";
    public static final String KEY_MIN_SCAN_TS = "min_scan_ts_ms";
    public static final String KEY_DEVICE_ID = "receiver_device_id";

    private static final String DEFAULT_BACKEND_URL = "http://localhost:5001";
    private static final String DEFAULT_GATEWAY_KEY = "hero-gateway-dev-key";
    private static final String DEFAULT_CLOUD_URL = "https://xjkcrzgpkdgnyvdegdau.supabase.co";
    private static final String DEFAULT_CLOUD_ANON_KEY =
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhqa2Nyemdwa2Rnbnl2ZGVnZGF1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc0MzUzODQsImV4cCI6MjExMzAxMTM4NH0.6tpXn4zednOmo69ljkXfBZbxvkQI-sTnbaQTPr3z53o";

    private static final AtomicBoolean drainingLock = new AtomicBoolean(false);
    private static volatile boolean serviceRunning = false;

    public static boolean isRunning() {
        return serviceRunning;
    }

    private ExecutorService executor;
    private Handler mainHandler;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;

    private final Runnable periodicFlushRunnable = new Runnable() {
        @Override
        public void run() {
            scheduleFlush();
            if (mainHandler != null) {
                mainHandler.postDelayed(this, 15000L);
            }
        }
    };

    private static class HttpAckResult {
        final int httpCode;
        final String body;
        final String incidentId;
        final boolean acknowledged;

        HttpAckResult(int httpCode, String body, String incidentId, boolean acknowledged) {
            this.httpCode = httpCode;
            this.body = body;
            this.incidentId = incidentId;
            this.acknowledged = acknowledged;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        executor = Executors.newSingleThreadExecutor();
        mainHandler = new Handler(Looper.getMainLooper());
        HeroSosQueueDb queueDb = HeroSosQueueDb.getInstance(this);
        queueDb.recoverStuckForwardingItems(true);
        queueDb.pruneConfirmedHistory();
        createNotificationChannel();
        registerNetworkMonitor();
        mainHandler.postDelayed(periodicFlushRunnable, 15000L);
        Log.i(TAG, "HeroSmsRelayService initialized");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);

        if (ACTION_STOP_SERVICE.equals(action)) {
            prefs.edit().putBoolean(KEY_ENABLED, false).apply();
            HeroRelayWorker.cancel(this);
            stopServiceAndNotification();
            return START_NOT_STICKY;
        }

        if (ACTION_START_LISTENING.equals(action)) {
            prefs.edit().putBoolean(KEY_ENABLED, true).apply();
        } else if (!prefs.getBoolean(KEY_ENABLED, true)) {
            stopServiceAndNotification();
            return START_NOT_STICKY;
        }

        serviceRunning = true;
        int pendingCount = HeroSosQueueDb.getInstance(this).getPendingCount();
        startForeground(
                NOTIFICATION_ID,
                buildNotification(pendingCount > 0
                        ? "Auto-Forwarding • " + pendingCount + " SOS queued"
                        : "HERO Auto-Relay Active (SOS / HERO)"));

        scheduleFlush();
        return START_STICKY;
    }

    private void stopServiceAndNotification() {
        serviceRunning = false;
        if (mainHandler != null) {
            mainHandler.removeCallbacks(periodicFlushRunnable);
        }
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.cancel(NOTIFICATION_ID);
        }
        stopSelf();
    }

    private void registerNetworkMonitor() {
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (connectivityManager == null) return;

        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                Log.i(TAG, "Network restored; draining pending HERO SOS queue");
                HeroSosQueueDb.getInstance(HeroSmsRelayService.this).scheduleRetryForFailed(null);
                scheduleFlush();
            }
        };

        try {
            NetworkRequest request = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            connectivityManager.registerNetworkCallback(request, networkCallback);
        } catch (Exception e) {
            Log.w(TAG, "Could not register NetworkCallback", e);
        }
    }

    private static boolean isNetworkAvailable(Context ctx) {
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        Network active = cm.getActiveNetwork();
        if (active == null) return false;
        NetworkCapabilities caps = cm.getNetworkCapabilities(active);
        return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    public void scheduleFlush() {
        if (executor == null) return;
        executor.execute(() -> {
            int remaining = drainQueueSynchronously(getApplicationContext());
            updateForegroundNotification(remaining);
        });
    }

    /**
     * Thread-safe queue drainer shared by HeroSmsRelayService and HeroRelayWorker.
     * Returns count of pending/retryable items remaining after this pass.
     */
    public static int drainQueueSynchronously(Context ctx) {
        HeroSosQueueDb db = HeroSosQueueDb.getInstance(ctx);
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, true)) {
            return db.getPendingCount();
        }
        if (!drainingLock.compareAndSet(false, true)) {
            return db.getPendingCount();
        }

        try {
            List<HeroSosQueueDb.QueuedItem> batch = db.getPendingBatch(25);
            if (batch.isEmpty()) {
                return db.getPendingCount();
            }

            if (!isNetworkAvailable(ctx)) {
                Log.d(TAG, "Network unavailable; " + batch.size() + " HERO SOS item(s) retained in SQLite");
                long retryAt = System.currentTimeMillis() + 15000L;
                for (HeroSosQueueDb.QueuedItem item : batch) {
                    db.markQueueItemRetry(item.id, item.alertId, item.retryCount, retryAt, "Offline — waiting for network", false);
                }
                HeroRelayWorker.enqueue(ctx);
                return db.getPendingCount();
            }

            String backendUrl = prefs.getString(KEY_BACKEND_URL, DEFAULT_BACKEND_URL).replaceAll("/+$", "");
            String gatewayKey = prefs.getString(KEY_GATEWAY_KEY, DEFAULT_GATEWAY_KEY);
            String cloudUrl = prefs.getString(KEY_CLOUD_URL, DEFAULT_CLOUD_URL).replaceAll("/+$", "");
            String cloudAnonKey = prefs.getString(KEY_CLOUD_ANON_KEY, DEFAULT_CLOUD_ANON_KEY);
            if (cloudUrl.isEmpty() || cloudUrl.contains("fwfkiyuclcvjrtmhthls")) {
                cloudUrl = DEFAULT_CLOUD_URL;
                cloudAnonKey = DEFAULT_CLOUD_ANON_KEY;
                prefs.edit()
                        .putString(KEY_CLOUD_URL, cloudUrl)
                        .putString(KEY_CLOUD_ANON_KEY, cloudAnonKey)
                        .apply();
            }
            String cloudToken = prefs.getString(KEY_CLOUD_TOKEN, "");
            String endpoint = backendUrl + "/api/incidents/sos-ping";

            int deliveredThisRun = 0;
            for (HeroSosQueueDb.QueuedItem item : batch) {
                try {
                    db.markQueueItemForwarding(item.id, item.alertId);
                    JSONObject payloadJson = buildPayloadJson(item);
                    if (payloadJson == null) {
                        db.markQueueItemRetry(item.id, item.alertId, item.retryCount + 1, Long.MAX_VALUE, "Invalid SOS payload", true);
                        continue;
                    }

                    boolean acknowledged = false;
                    String ackIncidentId = item.alertId;
                    String lastErr = "";

                    // 1 & 2/3. Fire LAN :5001 (fast 1.5s connect timeout) and State Cloud in parallel
                    // so a missing/offline LAN node never delays State Cloud SOS delivery.
                    String deviceId = getOrCreateDeviceId(prefs);
                    boolean conflictRejected = false;
                    java.util.concurrent.FutureTask<HttpAckResult> lanFuture = null;
                    if (!backendUrl.isEmpty()) {
                        final String reqBody = payloadJson.toString();
                        lanFuture = new java.util.concurrent.FutureTask<>(() ->
                                postJsonForAck(endpoint, reqBody, "x-hero-gateway-key", gatewayKey, deviceId));
                        Thread lanThread = new Thread(lanFuture, "hero-lan-relay");
                        lanThread.setDaemon(true);
                        lanThread.start();
                    }

                    // 2. State Cloud authenticated REST upsert (works over 4G/5G whenever admin session token is active)
                    boolean cloudPushed = false;
                    if (!cloudUrl.isEmpty() && !cloudAnonKey.isEmpty() && cloudToken != null && !cloudToken.isEmpty()) {
                        HttpAckResult restAck = pushToSupabaseAuthenticatedRest(cloudUrl, cloudAnonKey, cloudToken, payloadJson);
                        if (restAck.acknowledged) {
                            acknowledged = true;
                            cloudPushed = true;
                            if (restAck.incidentId != null && !restAck.incidentId.isEmpty()) {
                                ackIncidentId = restAck.incidentId;
                            }
                        } else if (restAck.httpCode > 0 && restAck.httpCode != 401) {
                            lastErr = "State Cloud HTTP " + restAck.httpCode;
                        }
                    }

                    // 3. State Cloud public RPC (ingest_safewalk_sos)
                    if (!cloudPushed && !cloudUrl.isEmpty() && !cloudAnonKey.isEmpty()) {
                        HttpAckResult cloudAck = pushToSupabaseRpc(cloudUrl, cloudAnonKey, gatewayKey, payloadJson);
                        if (cloudAck.acknowledged) {
                            acknowledged = true;
                            if (cloudAck.incidentId != null && !cloudAck.incidentId.isEmpty()) {
                                ackIncidentId = cloudAck.incidentId;
                            }
                        } else if (lastErr.isEmpty()) {
                            lastErr = cloudAck.httpCode > 0 ? "State Cloud HTTP " + cloudAck.httpCode : "Cloud relay unreachable";
                        }
                    }

                    if (lanFuture != null) {
                        try {
                            HttpAckResult lanAck = lanFuture.get(1800, java.util.concurrent.TimeUnit.MILLISECONDS);
                            if (lanAck.acknowledged) {
                                acknowledged = true;
                                if (lanAck.incidentId != null && !lanAck.incidentId.isEmpty()) {
                                    ackIncidentId = lanAck.incidentId;
                                }
                            } else if (lanAck.httpCode == 409) {
                                conflictRejected = true;
                                lastErr = "HTTP 409 Conflict (original incident preserved)";
                            } else if (!acknowledged && !backendUrl.contains("localhost") && !backendUrl.contains("127.0.0.1")) {
                                lastErr = lanAck.httpCode > 0 ? "Backend HTTP " + lanAck.httpCode : "Backend unreachable";
                            }
                        } catch (Exception ignored) {
                            // LAN timed out; State Cloud result stands
                        }
                    }

                    if (acknowledged) {
                        db.markQueueItemForwarded(item.id, item.alertId, ackIncidentId);
                        db.pruneConfirmedHistory();
                        deliveredThisRun++;
                        prefs.edit()
                                .putInt(KEY_RELAYED_COUNT, prefs.getInt(KEY_RELAYED_COUNT, 0) + 1)
                                .remove(KEY_LAST_ERROR)
                                .apply();
                        emitUiBroadcast(ctx, item.alertId, item.packetType, item.userPhone);
                    } else {
                        int nextRetry = item.retryCount + 1;
                        long backoffMs = Math.min(300_000L, 15_000L * (1L << Math.min(nextRetry - 1, 4)));
                        boolean permanentFail = conflictRejected || nextRetry >= 12;
                        db.markQueueItemRetry(
                                item.id,
                                item.alertId,
                                nextRetry,
                                System.currentTimeMillis() + backoffMs,
                                lastErr,
                                permanentFail);
                        prefs.edit().putString(KEY_LAST_ERROR, lastErr).apply();
                    }
                } catch (Exception e) {
                    int nextRetry = item.retryCount + 1;
                    long backoffMs = Math.min(300_000L, 15_000L * (1L << Math.min(nextRetry - 1, 4)));
                    db.markQueueItemRetry(
                            item.id,
                            item.alertId,
                            nextRetry,
                            System.currentTimeMillis() + backoffMs,
                            e.getMessage(),
                            nextRetry >= 12);
                    prefs.edit().putString(KEY_LAST_ERROR, e.getMessage()).apply();
                    Log.w(TAG, "Relay exception; buffering alertId=" + item.alertId + ": " + e.getMessage());
                }
            }

            int remaining = db.getPendingCount();
            if (remaining > 0) {
                HeroRelayWorker.enqueue(ctx);
            }
            if (deliveredThisRun > 0) {
                Log.i(TAG, "Auto-forwarded & acked " + deliveredThisRun + " SOS item(s); remaining: " + remaining);
            }
            return remaining;
        } finally {
            drainingLock.set(false);
        }
    }

    private static JSONObject buildPayloadJson(HeroSosQueueDb.QueuedItem item) {
        try {
            if (item.rawJson != null && !item.rawJson.trim().isEmpty()) {
                JSONObject obj = new JSONObject(item.rawJson);
                obj.put("alertId", item.alertId);
                if (item.idempotencyKey != null && !item.idempotencyKey.isEmpty()) {
                    obj.put("idempotencyKey", item.idempotencyKey);
                }
                return obj;
            }
        } catch (Exception ignored) {
        }
        HeroSmsPayload parsed = HeroSmsPayload.parseHeroMessage(item.rawPayload, item.senderNumber, item.timestampMs);
        if (parsed == null) return null;
        try {
            return parsed.withAlertId(item.alertId).toJson();
        } catch (Exception e) {
            return null;
        }
    }

    private static HttpAckResult pushToSupabaseAuthenticatedRest(
            String cloudUrl,
            String anonKey,
            String cloudToken,
            JSONObject payloadJson) {
        try {
            String alertId = payloadJson.optString("alertId", "");
            String userPhone = payloadJson.optString("userPhone", "anonymous");
            String trigger = payloadJson.optString("trigger", "sms-notif");
            long ts = payloadJson.optLong("timestamp", System.currentTimeMillis());
            boolean isStop = "stop".equals(payloadJson.optString("status", "ping"));

            JSONObject row = new JSONObject();
            row.put("id", alertId);
            row.put("district_id", "d_eluru");
            row.put("title", "SafeWalk SOS (" + trigger.toUpperCase() + "): " + userPhone);
            row.put("description", payloadJson.optString("rawMessage", "Receiver Mobile Relay [" + alertId + "] from " + userPhone));
            row.put("priority", "P1");
            row.put("status", "Open");
            if (payloadJson.has("lat") && !payloadJson.isNull("lat")) row.put("location_lat", payloadJson.getDouble("lat"));
            if (payloadJson.has("lng") && !payloadJson.isNull("lng")) row.put("location_lng", payloadJson.getDouble("lng"));
            row.put("reporter_id", userPhone);
            row.put("timestamp", ts);

            JSONArray tl = new JSONArray();
            JSONObject entry = new JSONObject();
            entry.put("timestamp", ts);
            if (payloadJson.has("lat") && !payloadJson.isNull("lat")) entry.put("lat", payloadJson.getDouble("lat"));
            if (payloadJson.has("lng") && !payloadJson.isNull("lng")) entry.put("lng", payloadJson.getDouble("lng"));
            entry.put("userPhone", userPhone);
            entry.put("trigger", trigger);
            entry.put("isStopSignal", isStop);
            if (payloadJson.has("rawMessage")) entry.put("rawMessage", payloadJson.optString("rawMessage", ""));
            if (payloadJson.has("mapsUrl")) entry.put("mapsUrl", payloadJson.optString("mapsUrl", ""));
            if (payloadJson.has("idempotencyKey")) entry.put("idempotencyKey", payloadJson.optString("idempotencyKey", ""));
            entry.put("event", isStop
                    ? "Citizen Stop SOS (HERO-STOP): Reporter marked Safe"
                    : "Receiver Auto-Relay (" + trigger + ")");
            tl.put(entry);
            row.put("timeline", tl);

            JSONArray arr = new JSONArray();
            arr.put(row);
            return postJsonWithSupabaseHeaders(
                    cloudUrl + "/rest/v1/incidents?on_conflict=id",
                    arr.toString(),
                    anonKey,
                    cloudToken,
                    "resolution=merge-duplicates,return=representation");
        } catch (Exception e) {
            return new HttpAckResult(-1, e.getMessage(), "", false);
        }
    }

    private static HttpAckResult pushToSupabaseRpc(
            String cloudUrl,
            String anonKey,
            String gatewayKey,
            JSONObject payloadJson) {
        try {
            JSONObject baseRpc = new JSONObject();
            baseRpc.put("p_gateway_key", gatewayKey);
            baseRpc.put("p_alert_id", payloadJson.optString("alertId", ""));
            if (payloadJson.has("lat") && !payloadJson.isNull("lat")) {
                baseRpc.put("p_lat", payloadJson.getDouble("lat"));
            }
            if (payloadJson.has("lng") && !payloadJson.isNull("lng")) {
                baseRpc.put("p_lng", payloadJson.getDouble("lng"));
            }
            baseRpc.put("p_trigger", payloadJson.optString("trigger", "sms-notif"));
            baseRpc.put("p_user_phone", payloadJson.optString("userPhone", "anonymous"));
            baseRpc.put("p_timestamp", payloadJson.optLong("timestamp", System.currentTimeMillis()));
            baseRpc.put("p_status", payloadJson.optString("status", "ping"));

            JSONObject extendedRpc = new JSONObject(baseRpc.toString());
            if (payloadJson.has("rawMessage")) {
                extendedRpc.put("p_raw_message", payloadJson.optString("rawMessage", ""));
            }
            if (payloadJson.has("mapsUrl")) {
                extendedRpc.put("p_maps_url", payloadJson.optString("mapsUrl", ""));
            }
            if (payloadJson.has("idempotencyKey")) {
                extendedRpc.put("p_idempotency_key", payloadJson.optString("idempotencyKey", ""));
            }

            String rpcEndpoint = cloudUrl + "/rest/v1/rpc/ingest_safewalk_sos";
            HttpAckResult extRes = postJsonWithSupabaseHeaders(
                    rpcEndpoint,
                    extendedRpc.toString(),
                    anonKey,
                    anonKey,
                    null);
            if (extRes.acknowledged || extRes.httpCode != 404) {
                return extRes;
            }

            // Fallback to live 10-arg ingest_safewalk_sos signature when 13-arg migration isn't applied yet
            return postJsonWithSupabaseHeaders(
                    rpcEndpoint,
                    baseRpc.toString(),
                    anonKey,
                    anonKey,
                    null);
        } catch (Exception e) {
            return new HttpAckResult(-1, e.getMessage(), "", false);
        }
    }

    private static String getOrCreateDeviceId(SharedPreferences prefs) {
        String existing = prefs.getString(KEY_DEVICE_ID, "");
        if (existing != null && !existing.trim().isEmpty()) {
            return existing.trim();
        }
        String generated = "rx_and_" + java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        prefs.edit().putString(KEY_DEVICE_ID, generated).apply();
        return generated;
    }

    private static HttpAckResult postJsonForAck(String endpoint, String jsonBody, String hdrName, String hdrVal, String deviceId) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(1500);
            conn.setReadTimeout(4000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            if (hdrName != null && hdrVal != null) conn.setRequestProperty(hdrName, hdrVal);
            if (deviceId != null && !deviceId.isEmpty()) conn.setRequestProperty("x-hero-device-id", deviceId);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(jsonBody.getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            String respBody = readResponseStream(conn, code >= 200 && code < 300);
            return parseAckResponse(code, respBody);
        } catch (Exception e) {
            return new HttpAckResult(-1, e.getMessage(), "", false);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static HttpAckResult postJsonWithSupabaseHeaders(
            String endpoint,
            String jsonBody,
            String apiKey,
            String bearerToken,
            String prefer) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(1500);
            conn.setReadTimeout(4000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("apikey", apiKey);
            conn.setRequestProperty("Authorization", "Bearer " + bearerToken);
            if (prefer != null) conn.setRequestProperty("Prefer", prefer);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(jsonBody.getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            String respBody = readResponseStream(conn, code >= 200 && code < 300);
            return parseAckResponse(code, respBody);
        } catch (Exception e) {
            return new HttpAckResult(-1, e.getMessage(), "", false);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String readResponseStream(HttpURLConnection conn, boolean ok) {
        try (BufferedReader br = new BufferedReader(new InputStreamReader(
                ok ? conn.getInputStream() : conn.getErrorStream(), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line);
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static HttpAckResult parseAckResponse(int code, String respBody) {
        if (code < 200 || code >= 300) {
            return new HttpAckResult(code, respBody, "", false);
        }
        String trimmed = respBody != null ? respBody.trim() : "";
        try {
            if (trimmed.startsWith("[")) {
                JSONArray arr = new JSONArray(trimmed);
                if (arr.length() > 0) {
                    JSONObject first = arr.optJSONObject(0);
                    String id = first != null ? first.optString("id", first.optString("incidentId", "")) : "";
                    return new HttpAckResult(code, respBody, id, true);
                }
            }
            JSONObject obj = new JSONObject(trimmed);
            boolean ackOk = obj.optBoolean("ok", true) || obj.optBoolean("acknowledged", false);
            String incId = obj.optString("incidentId", obj.optString("alertId", ""));
            if (incId.isEmpty() && obj.has("incident")) {
                JSONObject inc = obj.optJSONObject("incident");
                if (inc != null) incId = inc.optString("id", "");
            }
            return new HttpAckResult(code, respBody, incId, ackOk);
        } catch (Exception e) {
            return new HttpAckResult(code, respBody, "", false);
        }
    }

    private static void emitUiBroadcast(Context ctx, String alertId, String packetType, String userPhone) {
        Intent evt = new Intent(ACTION_RELAY_EVENT);
        evt.setPackage(ctx.getPackageName());
        evt.putExtra("alertId", alertId);
        evt.putExtra("packetType", packetType);
        evt.putExtra("userPhone", userPhone);
        ctx.sendBroadcast(evt);
    }

    private void updateForegroundNotification(int pendingCount) {
        if (!serviceRunning) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            String msg = pendingCount > 0
                    ? "Auto-Forwarding • " + pendingCount + " buffered SOS awaiting ack"
                    : "HERO Auto-Relay Active (SOS / HERO)";
            manager.notify(NOTIFICATION_ID, buildNotification(msg));
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "HERO SMS SOS Gateway",
                    NotificationManager.IMPORTANCE_LOW);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
    }

    private Notification buildNotification(String text) {
        Intent launchIntent = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, launchIntent, PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(this, HeroSmsRelayService.class);
        stopIntent.setAction(ACTION_STOP_SERVICE);
        PendingIntent stopPi = PendingIntent.getService(
                this,
                1,
                stopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("HERO Disaster SMS Relay")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.stat_sys_warning)
                .setContentIntent(pi)
                .setOngoing(true)
                .addAction(android.R.drawable.ic_media_pause, "Stop App", stopPi)
                .build();
    }

    @Override
    public void onDestroy() {
        serviceRunning = false;
        if (mainHandler != null) {
            mainHandler.removeCallbacks(periodicFlushRunnable);
        }
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
            }
        }
        if (executor != null) {
            executor.shutdownNow();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
