package com.safewalk.app;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityEvent;

public class VolumeSosAccessibilityService extends AccessibilityService {
    private static final String TAG = "SafeWalkVolumeSos";
    private static final long WINDOW_MS = 2000L;
    private static final long COOLDOWN_MS = 5000L;

    private int pressCount = 0;
    private long firstPressTime = 0L;
    private long lastTriggerTime = 0L;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        AccessibilityServiceInfo info = getServiceInfo();
        if (info != null) {
            info.flags |= AccessibilityServiceInfo.FLAG_REQUEST_FILTER_KEY_EVENTS;
            setServiceInfo(info);
        }
        Log.i(TAG, "VolumeSosAccessibilityService connected");
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // Not used; key events are handled via onKeyEvent
    }

    @Override
    public void onInterrupt() {
        // No-op
    }

    @Override
    protected boolean onKeyEvent(KeyEvent event) {
        if (event == null) return false;
        int code = event.getKeyCode();
        if (code != KeyEvent.KEYCODE_VOLUME_UP && code != KeyEvent.KEYCODE_VOLUME_DOWN) {
            return false;
        }
        if (event.getAction() != KeyEvent.ACTION_DOWN || event.getRepeatCount() > 0) {
            return false;
        }

        long now = System.currentTimeMillis();
        if (now - lastTriggerTime < COOLDOWN_MS) {
            return false;
        }

        if (pressCount == 0 || (now - firstPressTime) > WINDOW_MS) {
            pressCount = 1;
            firstPressTime = now;
        } else {
            pressCount++;
        }

        if (pressCount >= 3) {
            pressCount = 0;
            firstPressTime = 0L;
            lastTriggerTime = now;
            triggerEmergencySos();
        }

        return false; // Preserve normal volume adjustment
    }

    @SuppressWarnings("deprecation")
    private void triggerEmergencySos() {
        Log.w(TAG, "3x Volume press detected — activating SafeWalk HERO SOS");
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(
                        PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                        "SafeWalk:VolumeSosWake");
                wl.acquire(4000L);
            }
        } catch (Exception e) {
            Log.w(TAG, "WakeLock failed", e);
        }

        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createOneShot(300, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    v.vibrate(300);
                }
            }
        } catch (Exception ignored) {
        }

        VolumeSosPlugin.notifySosFromNative();

        try {
            Intent launch = new Intent(this, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launch.putExtra(VolumeSosPlugin.EXTRA_VOLUME_SOS, true);
            startActivity(launch);
        } catch (Exception e) {
            Log.e(TAG, "Failed to launch MainActivity for Volume SOS", e);
        }
    }
}
