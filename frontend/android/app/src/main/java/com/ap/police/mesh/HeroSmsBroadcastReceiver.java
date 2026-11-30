package com.ap.police.mesh;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import android.util.Log;
import androidx.core.content.ContextCompat;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Backup SMS_RECEIVED listener alongside HeroNotificationScraperService.
 * Strictly filters for HERO-SOS| / HERO-STOP| / SOS / HERO tagged alerts and "SAFE" replies.
 */
public class HeroSmsBroadcastReceiver extends BroadcastReceiver {
    private static final String TAG = "HeroSmsReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) {
            return;
        }
        if (!context.getSharedPreferences(HeroSmsRelayService.PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(HeroSmsRelayService.KEY_ENABLED, true)) {
            return;
        }

        SmsMessage[] messages = Telephony.Sms.Intents.getMessagesFromIntent(intent);
        if (messages == null || messages.length == 0) {
            return;
        }

        Map<String, StringBuilder> bodiesBySender = new LinkedHashMap<>();
        long messageTs = System.currentTimeMillis();
        for (SmsMessage msg : messages) {
            if (msg == null) continue;
            String sender = msg.getOriginatingAddress();
            String senderKey = sender != null ? sender : "unknown";
            String part = msg.getMessageBody();
            if (part == null) continue;
            if (msg.getTimestampMillis() > 0) {
                messageTs = msg.getTimestampMillis();
            }

            StringBuilder sb = bodiesBySender.get(senderKey);
            if (sb == null) {
                sb = new StringBuilder();
                bodiesBySender.put(senderKey, sb);
            }
            sb.append(part);
        }

        HeroSosQueueDb queueDb = HeroSosQueueDb.getInstance(context);
        int enqueued = 0;

        for (Map.Entry<String, StringBuilder> entry : bodiesBySender.entrySet()) {
            String sender = entry.getKey();
            String fullBody = entry.getValue().toString().trim();

            HeroSmsPayload parsed = HeroSmsPayload.parseHeroMessage(fullBody, sender, messageTs);
            if (parsed != null) {
                long rowId = queueDb.captureAndEnqueue(parsed, sender);
                if (rowId > 0) {
                    enqueued++;
                    Log.i(TAG, "Captured & queued HERO SMS caller=" + parsed.userPhone);
                }
                continue;
            }

            if (queueDb.hasActiveAlertForPhone(sender)) {
                String upper = fullBody.toUpperCase();
                if (upper.contains("SAFE") || upper.equals("OK") || upper.contains("I AM OK")) {
                    String matchedAlertId = queueDb.markRepliedSafeByPhone(sender);
                    if (matchedAlertId != null) {
                        HeroSmsPayload stopPayload = HeroSmsPayload.parse(
                                "HERO-STOP|" + matchedAlertId + "|" + (messageTs / 1000L),
                                sender);
                        if (stopPayload != null && queueDb.enqueue(stopPayload, sender) > 0) {
                            enqueued++;
                        }
                    }
                }
            }
        }

        if (enqueued > 0) {
            HeroRelayWorker.enqueue(context);
            Intent relayIntent = new Intent(context, HeroSmsRelayService.class);
            relayIntent.setAction(HeroSmsRelayService.ACTION_FLUSH_QUEUE);
            try {
                ContextCompat.startForegroundService(context, relayIntent);
            } catch (Exception e) {
                Log.e(TAG, "Failed to start HeroSmsRelayService from receiver", e);
            }
        }
    }
}
