package com.ap.police.mesh;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.telephony.SmsManager;
import android.telephony.SubscriptionManager;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
        name = "HeroSmsGateway",
        permissions = {
                @Permission(strings = { Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS }, alias = "receiveSms"),
                @Permission(strings = { Manifest.permission.SEND_SMS }, alias = "sendSms"),
                @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
        })
public class HeroSmsGatewayPlugin extends Plugin {

    @PluginMethod
    public void getAppProfile(PluginCall call) {
        JSObject profile = new JSObject();
        profile.put("flavor", BuildConfig.APP_FLAVOR);
        profile.put("packageName", getContext().getPackageName());
        profile.put("versionName", BuildConfig.VERSION_NAME);
        call.resolve(profile);
    }

    private boolean isNotificationScraperEnabledInternal() {
        String pkg = getContext().getPackageName();
        Set<String> enabledPackages = NotificationManagerCompat.getEnabledListenerPackages(getContext());
        if (enabledPackages != null && enabledPackages.contains(pkg)) {
            return true;
        }
        try {
            String flat = Settings.Secure.getString(getContext().getContentResolver(), "enabled_notification_listeners");
            return flat != null && flat.contains(pkg + "/");
        } catch (Exception ignored) {
            return false;
        }
    }

    private JSArray toJsArray(JSONArray raw) {
        JSArray arr = new JSArray();
        if (raw == null) return arr;
        for (int i = 0; i < raw.length(); i++) {
            JSONObject obj = raw.optJSONObject(i);
            if (obj != null) {
                try {
                    arr.put(JSObject.fromJSONObject(obj));
                } catch (Exception e) {
                    arr.put(obj);
                }
            }
        }
        return arr;
    }

    private boolean isNotificationListenerBoundInternal() {
        if (!"receiver".equals(BuildConfig.APP_FLAVOR)) return false;
        try {
            Class<?> scraperCls = Class.forName("com.ap.police.mesh.HeroNotificationScraperService");
            Boolean res = (Boolean) scraperCls.getMethod("isConnected").invoke(null);
            return Boolean.TRUE.equals(res);
        } catch (Exception ignored) {
            return false;
        }
    }

    private void ensureNotificationScraperBound() {
        if (!"receiver".equals(BuildConfig.APP_FLAVOR)) return;
        if (isNotificationScraperEnabledInternal()) {
            try {
                Class<?> scraperCls = Class.forName("com.ap.police.mesh.HeroNotificationScraperService");
                scraperCls.getMethod("scrapeActiveNotificationsNow", Context.class).invoke(null, getContext());
            } catch (Exception ignored) {
            }
        }
    }

    private boolean isSmsPermissionGrantedInternal() {
        return getPermissionState("receiveSms") == PermissionState.GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void getNotificationAccessStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("notificationScraperEnabled", isNotificationScraperEnabledInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationAccessSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("notificationScraperEnabled", isNotificationScraperEnabledInternal());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Notification Access Settings: " + e.getMessage());
        }
    }

    private boolean hasGatewayPermissions() {
        boolean smsGranted = isSmsPermissionGrantedInternal();
        boolean notifGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || getPermissionState("notifications") == PermissionState.GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        return smsGranted && notifGranted;
    }

    @PluginMethod
    public void startGateway(PluginCall call) {
        if (!hasGatewayPermissions()) {
            requestPermissionForAliases(new String[] { "receiveSms", "sendSms", "notifications" }, call, "gatewayPermCallback");
            return;
        }
        startRelayService();
        call.resolve(buildStatusObject());
    }

    @PermissionCallback
    private void gatewayPermCallback(PluginCall call) {
        if (isSmsPermissionGrantedInternal()) {
            startRelayService();
            call.resolve(buildStatusObject());
        } else {
            call.reject("RECEIVE_SMS / READ_SMS permission denied.");
        }
    }

    @PluginMethod
    public void configureRelay(PluginCall call) {
        String backendUrl = call.getString("backendUrl");
        String gatewayKey = call.getString("gatewayKey");
        String cloudUrl = call.getString("cloudUrl");
        String cloudAnonKey = call.getString("cloudAnonKey");
        String cloudToken = call.getString("cloudToken");
        Boolean enabled = call.hasOption("enabled") ? call.getBoolean("enabled") : null;

        SharedPreferences prefs = getContext().getSharedPreferences(HeroSmsRelayService.PREFS_NAME, 0);
        SharedPreferences.Editor editor = prefs.edit();

        if (backendUrl != null && !backendUrl.trim().isEmpty()) {
            editor.putString(HeroSmsRelayService.KEY_BACKEND_URL, backendUrl.trim().replaceAll("/+$", ""));
        }
        if (gatewayKey != null && !gatewayKey.trim().isEmpty()) {
            editor.putString(HeroSmsRelayService.KEY_GATEWAY_KEY, gatewayKey.trim());
        }
        if (cloudUrl != null && !cloudUrl.trim().isEmpty()) {
            editor.putString(HeroSmsRelayService.KEY_CLOUD_URL, cloudUrl.trim().replaceAll("/+$", ""));
        }
        if (cloudAnonKey != null && !cloudAnonKey.trim().isEmpty()) {
            editor.putString(HeroSmsRelayService.KEY_CLOUD_ANON_KEY, cloudAnonKey.trim());
        }
        if (cloudToken != null) {
            editor.putString(HeroSmsRelayService.KEY_CLOUD_TOKEN, cloudToken.trim());
        }
        if (enabled != null) {
            editor.putBoolean(HeroSmsRelayService.KEY_ENABLED, enabled);
        }
        editor.apply();

        boolean shouldBeEnabled = enabled != null
                ? enabled
                : prefs.getBoolean(HeroSmsRelayService.KEY_ENABLED, true);
        if (shouldBeEnabled) {
            startRelayService();
        } else {
            stopRelayService();
        }
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void stopGateway(PluginCall call) {
        getContext().getSharedPreferences(HeroSmsRelayService.PREFS_NAME, 0)
                .edit()
                .putBoolean(HeroSmsRelayService.KEY_ENABLED, false)
                .apply();
        HeroRelayWorker.cancel(getContext());
        stopRelayService();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void flushQueue(PluginCall call) {
        HeroSosQueueDb.getInstance(getContext()).scheduleRetryForFailed(null);
        HeroRelayWorker.enqueue(getContext());
        startRelayService();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void retryFailedForwards(PluginCall call) {
        String alertId = call.getString("alertId", "");
        HeroSosQueueDb.getInstance(getContext()).scheduleRetryForFailed(alertId);
        HeroRelayWorker.enqueue(getContext());
        startRelayService();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void getRelayStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void getInboxAlerts(PluginCall call) {
        try {
            JSONArray raw = HeroSosQueueDb.getInstance(getContext()).getInboxAlertsJson();
            JSArray arr = toJsArray(raw);
            JSObject ret = new JSObject();
            ret.put("alerts", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read SMS inbox queue: " + e.getMessage());
        }
    }

    @PluginMethod
    public void scanDeviceSmsInbox(PluginCall call) {
        if (!isSmsPermissionGrantedInternal()) {
            requestPermissionForAliases(new String[] { "receiveSms" }, call, "scanInboxPermCallback");
            return;
        }
        runScanDeviceSmsInbox(call);
    }

    @PermissionCallback
    private void scanInboxPermCallback(PluginCall call) {
        if (isSmsPermissionGrantedInternal()) {
            runScanDeviceSmsInbox(call);
        } else {
            call.reject("READ_SMS permission denied.");
        }
    }

    @PluginMethod
    public void clearAllAlerts(PluginCall call) {
        HeroSosQueueDb.getInstance(getContext()).clearAllData();
        HeroRelayWorker.cancel(getContext());
        call.resolve(buildStatusObject());
    }

    private void runScanDeviceSmsInbox(PluginCall call) {
        if ("receiver".equals(BuildConfig.APP_FLAVOR)) {
            try {
                Class<?> scraperCls = Class.forName("com.ap.police.mesh.HeroNotificationScraperService");
                scraperCls.getMethod("scrapeActiveNotificationsNow", Context.class).invoke(null, getContext());
            } catch (Exception ignored) {
            }
        }

        HeroSosQueueDb queueDb = HeroSosQueueDb.getInstance(getContext());
        SharedPreferences prefs = getContext().getSharedPreferences(HeroSmsRelayService.PREFS_NAME, 0);
        long minScanTs = prefs.getLong(HeroSmsRelayService.KEY_MIN_SCAN_TS, 0L);
        int scanned = 0;
        int matched = 0;

        Cursor c = null;
        try {
            Uri uri = Uri.parse("content://sms/inbox");
            c = getContext().getContentResolver().query(
                    uri,
                    new String[] { "address", "body", "date" },
                    minScanTs > 0 ? "date >= ?" : null,
                    minScanTs > 0 ? new String[] { String.valueOf(minScanTs) } : null,
                    "date DESC LIMIT 60");

            if (c != null) {
                while (c.moveToNext()) {
                    scanned++;
                    String address = c.getString(0);
                    String body = c.getString(1);
                    long ts = c.getLong(2);
                    if (body == null) continue;
                    String trimmed = body.trim();

                    HeroSmsPayload parsed = HeroSmsPayload.parseHeroMessage(trimmed, address, ts);
                    if (parsed != null) {
                        if (queueDb.captureAndEnqueue(parsed, address) > 0) {
                            matched++;
                        }
                    } else if (queueDb.hasActiveAlertForPhone(address)) {
                        String upper = trimmed.toUpperCase();
                        if (upper.contains("SAFE") || upper.equals("OK") || upper.contains("I AM OK")) {
                            String matchedAlertId = queueDb.markRepliedSafeByPhone(address);
                            if (matchedAlertId != null) {
                                HeroSmsPayload stopPayload = HeroSmsPayload.parse(
                                        "HERO-STOP|" + matchedAlertId + "|" + (ts / 1000L),
                                        address);
                                if (stopPayload != null && queueDb.enqueue(stopPayload, address) > 0) {
                                    matched++;
                                }
                            }
                        }
                    }
                }
            }

            boolean relayEnabled = prefs.getBoolean(HeroSmsRelayService.KEY_ENABLED, true);
            if ((matched > 0 || queueDb.getPendingCount() > 0) && relayEnabled) {
                HeroRelayWorker.enqueue(getContext());
                startRelayService();
            }

            JSONArray raw = queueDb.getInboxAlertsJson();
            JSObject ret = new JSObject();
            ret.put("scanned", scanned);
            ret.put("matched", matched);
            ret.put("alerts", toJsArray(raw));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed scanning device SMS inbox: " + e.getMessage());
        } finally {
            if (c != null) c.close();
        }
    }

    @PluginMethod
    public void sendFollowUpSms(PluginCall call) {
        if (getPermissionState("sendSms") != PermissionState.GRANTED) {
            requestPermissionForAliases(new String[] { "sendSms" }, call, "sendFollowUpPermCallback");
            return;
        }
        executeSendFollowUpSms(call);
    }

    @PermissionCallback
    private void sendFollowUpPermCallback(PluginCall call) {
        if (getPermissionState("sendSms") == PermissionState.GRANTED) {
            executeSendFollowUpSms(call);
        } else {
            call.reject("SEND_SMS permission denied.");
        }
    }

    private void executeSendFollowUpSms(PluginCall call) {
        String phoneNumber = call.getString("phoneNumber", "").trim();
        String alertId = call.getString("alertId", "").trim();
        String message = call.getString(
                "message",
                "HERO SOS CHECK: We called regarding your emergency alert. Reply SAFE if you are okay, otherwise we are forwarding your location to Command Center.");

        if (phoneNumber.isEmpty()) {
            call.reject("Target phoneNumber is required.");
            return;
        }

        try {
            SmsManager smsManager;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                int subId = SmsManager.getDefaultSmsSubscriptionId();
                if (SubscriptionManager.isValidSubscriptionId(subId)) {
                    smsManager = getContext().getSystemService(SmsManager.class).createForSubscriptionId(subId);
                } else {
                    smsManager = getContext().getSystemService(SmsManager.class);
                }
            } else {
                smsManager = SmsManager.getDefault();
            }

            if (smsManager == null) {
                call.reject("SMS Manager unavailable on device.");
                return;
            }

            if (message.length() > 160) {
                ArrayList<String> parts = smsManager.divideMessage(message);
                smsManager.sendMultipartTextMessage(phoneNumber, null, parts, null, null);
            } else {
                smsManager.sendTextMessage(phoneNumber, null, message, null, null);
            }

            if (!alertId.isEmpty()) {
                HeroSosQueueDb.getInstance(getContext()).recordFollowUpSms(alertId);
            }

            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to send follow-up SMS: " + e.getMessage());
        }
    }

    @PluginMethod
    public void updateLocalAlertState(PluginCall call) {
        String alertId = call.getString("alertId", "");
        String localStatus = call.getString("localStatus", "calling");
        boolean incrementCall = call.getBoolean("incrementCall", false);
        if (alertId != null && !alertId.trim().isEmpty()) {
            HeroSosQueueDb.getInstance(getContext()).updateInboxState(alertId.trim(), localStatus, incrementCall);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void simulateIncomingSms(PluginCall call) {
        String body = call.getString("body", "");
        String sender = call.getString("sender", "+919876543210");
        HeroSmsPayload parsed = HeroSmsPayload.parseHeroMessage(body, sender, System.currentTimeMillis());
        if (parsed == null) {
            call.reject("Message ignored: missing SOS / HERO keyword or HERO-SOS| protocol");
            return;
        }
        HeroSosQueueDb db = HeroSosQueueDb.getInstance(getContext());
        db.captureAndEnqueue(parsed, sender);
        HeroRelayWorker.enqueue(getContext());
        startRelayService();
        call.resolve(buildStatusObject());
    }

    private void startRelayService() {
        getContext().getSharedPreferences(HeroSmsRelayService.PREFS_NAME, 0)
                .edit()
                .putBoolean(HeroSmsRelayService.KEY_ENABLED, true)
                .apply();
        Intent serviceIntent = new Intent(getContext(), HeroSmsRelayService.class);
        serviceIntent.setAction(HeroSmsRelayService.ACTION_START_LISTENING);
        ContextCompat.startForegroundService(getContext(), serviceIntent);
    }

    private void stopRelayService() {
        Intent serviceIntent = new Intent(getContext(), HeroSmsRelayService.class);
        getContext().stopService(serviceIntent);
        try {
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(4401);
        } catch (Exception ignored) {
        }
    }

    private JSObject buildStatusObject() {
        SharedPreferences prefs = getContext().getSharedPreferences(HeroSmsRelayService.PREFS_NAME, 0);
        HeroSosQueueDb queueDb = HeroSosQueueDb.getInstance(getContext());
        int pendingCount = queueDb.getPendingCount();

        JSObject ret = new JSObject();
        ret.put("enabled", prefs.getBoolean(HeroSmsRelayService.KEY_ENABLED, true));
        ret.put("serviceRunning", HeroSmsRelayService.isRunning());
        ret.put("backendUrl", prefs.getString(HeroSmsRelayService.KEY_BACKEND_URL, "http://localhost:5001"));
        ret.put("pendingCount", pendingCount);
        ret.put("relayedCount", prefs.getInt(HeroSmsRelayService.KEY_RELAYED_COUNT, 0));
        ret.put("forwardedTodayCount", queueDb.getForwardedTodayCount());
        ret.put("lastError", prefs.getString(HeroSmsRelayService.KEY_LAST_ERROR, ""));
        ret.put("smsPermissionGranted", isSmsPermissionGrantedInternal());
        boolean notifEnabled = isNotificationScraperEnabledInternal();
        boolean listenerBound = isNotificationListenerBoundInternal();
        if (notifEnabled && !listenerBound) {
            ensureNotificationScraperBound();
        }
        ret.put("notificationScraperEnabled", notifEnabled);
        ret.put("listenerBound", listenerBound);
        return ret;
    }
}
