package com.ap.police.mesh;

import android.Manifest;
import android.app.Notification;
import android.app.Person;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.core.content.ContextCompat;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Android Notification Scraper that monitors incoming notifications and captures ONLY
 * HERO / SOS / EMERGENCY tagged messages, ignoring unrelated app/personal notifications.
 */
public class HeroNotificationScraperService extends NotificationListenerService {
    private static final String TAG = "HeroNotifScraper";
    private static volatile WeakReference<HeroNotificationScraperService> activeInstance = new WeakReference<>(null);

    private static class ScrapedCandidate {
        final String sender;
        final String body;
        final long timestampMs;

        ScrapedCandidate(String sender, String body, long timestampMs) {
            this.sender = sender;
            this.body = body;
            this.timestampMs = timestampMs;
        }
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        activeInstance = new WeakReference<>(this);
        scrapeCurrentlyActiveNotifications();
    }

    @Override
    public void onListenerDisconnected() {
        super.onListenerDisconnected();
        activeInstance = new WeakReference<>(null);
    }

    public static boolean isConnected() {
        return activeInstance.get() != null;
    }

    public static void scrapeActiveNotificationsNow(Context context) {
        HeroNotificationScraperService svc = activeInstance.get();
        if (svc != null) {
            svc.scrapeCurrentlyActiveNotifications();
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                requestRebind(new ComponentName(context.getApplicationContext(), HeroNotificationScraperService.class));
            } catch (Exception ignored) {
            }
        }
    }

    private void scrapeCurrentlyActiveNotifications() {
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active == null) return;
            for (StatusBarNotification sbn : active) {
                processStatusBarNotification(sbn);
            }
        } catch (Exception e) {
            Log.w(TAG, "Unable to read active notifications", e);
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        activeInstance = new WeakReference<>(this);
        processStatusBarNotification(sbn);
    }

    private void processStatusBarNotification(StatusBarNotification sbn) {
        if (sbn == null) return;
        if (getPackageName().equals(sbn.getPackageName())) return;
        SharedPreferences prefs = getSharedPreferences(HeroSmsRelayService.PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(HeroSmsRelayService.KEY_ENABLED, true)) {
            return;
        }

        Notification notif = sbn.getNotification();
        if (notif == null || notif.extras == null) return;
        if ((notif.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;

        Bundle extras = notif.extras;
        CharSequence titleCs = extras.getCharSequence(Notification.EXTRA_TITLE);
        String defaultTitle = titleCs != null ? titleCs.toString().trim() : "";
        long postTime = sbn.getPostTime() > 0 ? sbn.getPostTime() : System.currentTimeMillis();
        long minScanTs = prefs.getLong(HeroSmsRelayService.KEY_MIN_SCAN_TS, 0L);

        List<ScrapedCandidate> candidates = extractNotificationBodies(extras, defaultTitle, postTime);
        HeroSosQueueDb queueDb = HeroSosQueueDb.getInstance(this);
        boolean relayedAny = false;

        for (ScrapedCandidate cand : candidates) {
            String senderTitle = cand.sender;
            String body = cand.body;
            long eventTs = cand.timestampMs;
            if (body == null || body.trim().isEmpty()) continue;
            if (minScanTs > 0 && eventTs < minScanTs) continue;
            body = body.trim();

            String resolvedSender = resolvePhoneFromSmsInboxIfNeeded(senderTitle, body, eventTs);
            HeroSmsPayload parsed = HeroSmsPayload.parseHeroMessage(body, resolvedSender, eventTs);
            if (parsed == null) {
                if (!resolvedSender.isEmpty() && queueDb.hasActiveAlertForPhone(resolvedSender)) {
                    String upper = body.toUpperCase(Locale.US);
                    if (upper.contains("SAFE") || upper.equals("OK") || upper.contains("I AM OK")) {
                        String matchedId = queueDb.markRepliedSafeByPhone(resolvedSender);
                        if (matchedId != null) {
                            HeroSmsPayload stopPayload = HeroSmsPayload.parse(
                                    "HERO-STOP|" + matchedId + "|" + (eventTs / 1000L),
                                    resolvedSender);
                            if (stopPayload != null && queueDb.enqueue(stopPayload, resolvedSender) > 0) {
                                relayedAny = true;
                            }
                        }
                    }
                }
                continue;
            }

            String senderLabel = !senderTitle.isEmpty() && !senderTitle.equals(parsed.userPhone)
                    && !"anonymous".equalsIgnoreCase(parsed.userPhone)
                            ? senderTitle + " (" + parsed.userPhone + ")"
                            : (senderTitle.isEmpty() ? parsed.userPhone : senderTitle);
            long rowId = queueDb.captureAndEnqueue(parsed, senderLabel);
            if (rowId > 0) {
                Log.i(TAG, "Scraped & queued HERO notification from=" + parsed.userPhone + " ts=" + eventTs);
                relayedAny = true;
            }
        }

        if (relayedAny) {
            HeroRelayWorker.enqueue(this);
            triggerRelay();
        }
    }

    private List<ScrapedCandidate> extractNotificationBodies(Bundle extras, String defaultTitle, long postTime) {
        List<ScrapedCandidate> list = new ArrayList<>();

        // 1. MessagingStyle messages array (SMS/Truecaller/WhatsApp/Messages — includes sender_person & exact msg time)
        extractMessagingStyleBundles(extras.getParcelableArray(Notification.EXTRA_MESSAGES), defaultTitle, postTime, list);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            extractMessagingStyleBundles(extras.getParcelableArray(Notification.EXTRA_HISTORIC_MESSAGES), defaultTitle, postTime, list);
        }

        // 2. Primary BIG_TEXT / TEXT
        CharSequence bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        if (bigText != null && !bigText.toString().trim().isEmpty()) {
            String fullBig = bigText.toString().trim();
            list.add(new ScrapedCandidate(defaultTitle, fullBig, postTime));
            for (String line : fullBig.split("\\r?\\n")) {
                String cleanLine = line.trim();
                if (!cleanLine.isEmpty() && !cleanLine.equals(fullBig)) {
                    list.add(new ScrapedCandidate(defaultTitle, cleanLine, postTime));
                }
            }
        }

        CharSequence plainText = extras.getCharSequence(Notification.EXTRA_TEXT);
        if (plainText != null && !plainText.toString().trim().isEmpty()) {
            String fullPlain = plainText.toString().trim();
            list.add(new ScrapedCandidate(defaultTitle, fullPlain, postTime));
        }

        // 3. InboxStyle text lines (common in grouped Truecaller notifications)
        CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (lines != null) {
            for (CharSequence line : lines) {
                if (line != null && !line.toString().trim().isEmpty()) {
                    list.add(new ScrapedCandidate(defaultTitle, line.toString().trim(), postTime));
                }
            }
        }

        return list;
    }

    private void extractMessagingStyleBundles(
            Parcelable[] parcels,
            String defaultTitle,
            long postTime,
            List<ScrapedCandidate> out) {
        if (parcels == null) return;
        for (Parcelable p : parcels) {
            if (!(p instanceof Bundle)) continue;
            Bundle mb = (Bundle) p;
            CharSequence msgText = mb.getCharSequence("text");
            if (msgText == null || msgText.toString().trim().isEmpty()) continue;

            String senderStr = defaultTitle;
            CharSequence senderCs = mb.getCharSequence("sender");
            if (senderCs != null && !senderCs.toString().trim().isEmpty()) {
                senderStr = senderCs.toString().trim();
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                Person person = mb.getParcelable("sender_person");
                if (person != null && person.getName() != null && !person.getName().toString().trim().isEmpty()) {
                    senderStr = person.getName().toString().trim();
                }
            }

            long msgTime = mb.getLong("time", 0L);
            out.add(new ScrapedCandidate(senderStr, msgText.toString().trim(), msgTime > 0 ? msgTime : postTime));
        }
    }

    private String resolvePhoneFromSmsInboxIfNeeded(String senderTitle, String body, long notifTsMs) {
        if (senderTitle != null && senderTitle.matches(".*\\d{7,}.*")) {
            return senderTitle;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
            return senderTitle != null ? senderTitle : "";
        }

        String normalizedPrefix = body.replace("...", "").trim().toLowerCase(Locale.US);
        if (normalizedPrefix.length() > 24) {
            normalizedPrefix = normalizedPrefix.substring(0, 24);
        }

        Cursor c = null;
        try {
            c = getContentResolver().query(
                    Uri.parse("content://sms/inbox"),
                    new String[] { "address", "body", "date" },
                    null,
                    null,
                    "date DESC LIMIT 15");
            if (c != null) {
                while (c.moveToNext()) {
                    String addr = c.getString(0);
                    String smsBody = c.getString(1);
                    long smsTs = c.getLong(2);
                    if (addr == null || smsBody == null) continue;
                    boolean closeInTime = Math.abs(notifTsMs - smsTs) <= 120_000L;
                    if (closeInTime && !normalizedPrefix.isEmpty()
                            && smsBody.trim().toLowerCase(Locale.US).contains(normalizedPrefix)) {
                        return addr.trim();
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
        return senderTitle != null ? senderTitle : "";
    }

    private void triggerRelay() {
        Intent relayIntent = new Intent(this, HeroSmsRelayService.class);
        relayIntent.setAction(HeroSmsRelayService.ACTION_FLUSH_QUEUE);
        try {
            ContextCompat.startForegroundService(this, relayIntent);
        } catch (Exception e) {
            Log.w(TAG, "Unable to trigger HeroSmsRelayService from notification scraper", e);
        }
    }
}
