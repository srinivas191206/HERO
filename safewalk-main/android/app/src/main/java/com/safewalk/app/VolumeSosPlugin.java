package com.safewalk.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "VolumeSos")
public class VolumeSosPlugin extends Plugin {
    public static final String EXTRA_VOLUME_SOS = "hero_volume_sos_trigger";
    private static final AtomicBoolean pendingTrigger = new AtomicBoolean(false);
    private static WeakReference<VolumeSosPlugin> activeInstance = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
    }

    public static void notifySosFromNative() {
        pendingTrigger.set(true);
        VolumeSosPlugin inst = activeInstance.get();
        if (inst != null) {
            JSObject data = new JSObject();
            data.put("triggered", true);
            data.put("timestamp", System.currentTimeMillis());
            inst.notifyListeners("volumeSosTriggered", data);
        }
    }

    @PluginMethod
    public void isAccessibilityEnabled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", isServiceEnabled(getContext()));
        ret.put("model", Build.MODEL != null ? Build.MODEL : "Android");
        call.resolve(ret);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open Accessibility settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void consumePendingSosTrigger(PluginCall call) {
        boolean triggered = pendingTrigger.getAndSet(false);
        JSObject ret = new JSObject();
        ret.put("triggered", triggered);
        call.resolve(ret);
    }

    private static boolean isServiceEnabled(Context ctx) {
        try {
            int enabled = Settings.Secure.getInt(ctx.getContentResolver(), Settings.Secure.ACCESSIBILITY_ENABLED, 0);
            if (enabled != 1) return false;
            String settingValue = Settings.Secure.getString(
                    ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (settingValue == null) return false;
            ComponentName expected = new ComponentName(ctx, VolumeSosAccessibilityService.class);
            TextUtils.SimpleStringSplitter splitter = new TextUtils.SimpleStringSplitter(':');
            splitter.setString(settingValue);
            while (splitter.hasNext()) {
                String compStr = splitter.next();
                ComponentName comp = ComponentName.unflattenFromString(compStr);
                if (expected.equals(comp) || compStr.contains(VolumeSosAccessibilityService.class.getName())) {
                    return true;
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }
}
