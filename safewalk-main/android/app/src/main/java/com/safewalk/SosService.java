package com.safewalk;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.telephony.SmsManager;
import android.telephony.SubscriptionManager;
import android.util.Log;
import android.widget.Toast;
import androidx.core.app.NotificationCompat;
import com.safewalk.app.MainActivity;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

public class SosService extends Service {
    private static final String TAG = "SosService";
    private static final String CHANNEL_ID = "sos_sms_channel";
    private static final String SENT_ACTION = "com.safewalk.SMS_SENT";
    private static final int NOTIFICATION_ID = 9999;

    public static final String ACTION_SEND_SMS = "com.safewalk.action.SEND_SMS";
    public static final String ACTION_STOP_SOS = "com.safewalk.action.STOP_SOS";

    private ExecutorService smsExecutor;
    private final AtomicInteger pendingJobs = new AtomicInteger(0);
    private final AtomicInteger requestCounter = new AtomicInteger(100);
    private volatile String stoppedAlertId = null;

    private BroadcastReceiver smsSentReceiver;

    @Override
    public void onCreate() {
        super.onCreate();
        smsExecutor = Executors.newSingleThreadExecutor();
        createNotificationChannel();
        registerSmsReceiver();
        Log.d(TAG, "SosService created with sequential SMS executor");
    }

    private void showToast(String message) {
        new Handler(Looper.getMainLooper())
                .post(() -> Toast.makeText(getApplicationContext(), "SOS: " + message, Toast.LENGTH_LONG).show());
    }

    private void registerSmsReceiver() {
        smsSentReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String phoneNumber = intent.getStringExtra("phoneNumber");
                switch (getResultCode()) {
                    case Activity.RESULT_OK:
                        Log.i(TAG, "DELIVERY SUCCESS: SMS sent to " + phoneNumber);
                        break;
                    default:
                        String errorMsg = "Failed to send SMS to " + phoneNumber;
                        if (getResultCode() == SmsManager.RESULT_ERROR_NO_SERVICE)
                            errorMsg += " (No Network Service)";
                        else if (getResultCode() == SmsManager.RESULT_ERROR_RADIO_OFF)
                            errorMsg += " (Airplane Mode?)";
                        else if (getResultCode() == SmsManager.RESULT_ERROR_GENERIC_FAILURE) {
                            errorMsg += " (Carrier Block/No Balance)";
                        } else {
                            errorMsg += " (Error Code: " + getResultCode() + ")";
                        }
                        Log.e(TAG, "DELIVERY FAILURE: " + errorMsg + " code: " + getResultCode());
                        showToast(errorMsg);
                        break;
                }
            }
        };

        IntentFilter filter = new IntentFilter(SENT_ACTION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(smsSentReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(smsSentReceiver, filter);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            if (pendingJobs.get() == 0) stopSelf();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP_SOS.equals(action)) {
            String stopAlertId = intent.getStringExtra("alertId");
            String gatewayNumber = intent.getStringExtra("gatewayNumber");
            String stopMessage = intent.getStringExtra("stopMessage");

            if (stopAlertId != null && !stopAlertId.isEmpty()) {
                stoppedAlertId = stopAlertId;
            }

            if (gatewayNumber != null && !gatewayNumber.isEmpty() && stopMessage != null && !stopMessage.isEmpty()) {
                startForeground(NOTIFICATION_ID, createNotification("Sending final HERO-STOP signal..."));
                pendingJobs.incrementAndGet();
                smsExecutor.execute(() -> {
                    try {
                        sendSmsWithDelay(new String[] { gatewayNumber }, stopMessage);
                    } finally {
                        if (pendingJobs.decrementAndGet() <= 0) {
                            stopForegroundAndSelf();
                        }
                    }
                });
            } else if (pendingJobs.get() <= 0) {
                stopForegroundAndSelf();
            }
            return START_NOT_STICKY;
        }

        String[] phoneNumbers = intent.getStringArrayExtra("phoneNumbers");
        String message = intent.getStringExtra("message");
        String alertId = intent.getStringExtra("alertId");
        boolean isGatewayUpdate = intent.getBooleanExtra("isGatewayUpdate", false);

        if (phoneNumbers == null || phoneNumbers.length == 0 || message == null) {
            if (pendingJobs.get() == 0) stopSelf();
            return START_NOT_STICKY;
        }

        // Clear previous stop tombstone when a fresh alert starts
        if (!isGatewayUpdate && alertId != null && !alertId.equals(stoppedAlertId)) {
            stoppedAlertId = null;
        }

        String notifText = isGatewayUpdate
                ? "Transmitting HERO 30s location update..."
                : "Sending emergency alerts (" + phoneNumbers.length + " recipients)...";
        startForeground(NOTIFICATION_ID, createNotification(notifText));

        if (!isGatewayUpdate) {
            showToast("Sending emergency alerts to " + phoneNumbers.length + " contacts...");
        }

        pendingJobs.incrementAndGet();
        smsExecutor.execute(() -> {
            try {
                if (isGatewayUpdate && alertId != null && alertId.equals(stoppedAlertId)) {
                    Log.i(TAG, "Skipping queued periodic ping for stopped alert: " + alertId);
                    return;
                }
                sendSmsWithDelay(phoneNumbers, message);
            } finally {
                if (pendingJobs.decrementAndGet() <= 0) {
                    stopForegroundAndSelf();
                }
            }
        });

        return START_NOT_STICKY;
    }

    private void stopForegroundAndSelf() {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE);
                } else {
                    stopForeground(true);
                }
                stopSelf();
                Log.d(TAG, "SosService stopped cleanly");
            } catch (Exception e) {
                Log.e(TAG, "Error stopping SosService", e);
            }
        });
    }

    private void sendSmsWithDelay(String[] phoneNumbers, String message) {
        SmsManager smsManager = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            int subId = SmsManager.getDefaultSmsSubscriptionId();
            if (SubscriptionManager.isValidSubscriptionId(subId)) {
                smsManager = getApplicationContext().getSystemService(SmsManager.class).createForSubscriptionId(subId);
            } else {
                smsManager = getApplicationContext().getSystemService(SmsManager.class);
            }
        } else {
            smsManager = SmsManager.getDefault();
        }

        if (smsManager == null) {
            showToast("Critical Error: SIM Manager not accessible.");
            return;
        }

        for (String phoneNumber : phoneNumbers) {
            if (phoneNumber == null || phoneNumber.trim().isEmpty()) continue;
            try {
                Log.i(TAG, "Dispatching SMS to: " + phoneNumber);

                Intent sentIntent = new Intent(SENT_ACTION);
                sentIntent.setPackage(getPackageName());
                sentIntent.putExtra("phoneNumber", phoneNumber);
                int reqCode = requestCounter.incrementAndGet();
                PendingIntent pendingIntent = PendingIntent.getBroadcast(
                        this,
                        reqCode,
                        sentIntent,
                        PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

                if (message.length() > 160) {
                    ArrayList<String> parts = smsManager.divideMessage(message);
                    ArrayList<PendingIntent> sentIntents = new ArrayList<>();
                    for (int i = 0; i < parts.size(); i++)
                        sentIntents.add(pendingIntent);
                    smsManager.sendMultipartTextMessage(phoneNumber, null, parts, sentIntents, null);
                } else {
                    smsManager.sendTextMessage(phoneNumber, null, message, pendingIntent, null);
                }

                // Small delay between recipients to prevent radio congestion
                Thread.sleep(phoneNumbers.length > 1 ? 1200 : 250);
            } catch (Exception e) {
                Log.e(TAG, "Failed to dispatch to " + phoneNumber, e);
                showToast("System Error for " + phoneNumber + ": " + e.getMessage());
            }
        }
    }

    @Override
    public void onDestroy() {
        if (smsSentReceiver != null) {
            try {
                unregisterReceiver(smsSentReceiver);
            } catch (Exception ignored) {
            }
        }
        if (smsExecutor != null) {
            smsExecutor.shutdownNow();
        }
        super.onDestroy();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Emergency SOS Service",
                    NotificationManager.IMPORTANCE_LOW);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null)
                manager.createNotificationChannel(channel);
        }
    }

    private Notification createNotification(String contentText) {
        Intent notificationIntent = new Intent(this, MainActivity.class);
        PendingIntent pendingIntent = PendingIntent.getActivity(
                this, 0, notificationIntent, PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("SafeWalk SOS Active")
                .setContentText(contentText)
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentIntent(pendingIntent)
                .setOngoing(true)
                .build();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
