package com.safewalk.app;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.safewalk.SosService;
import org.json.JSONException;

@CapacitorPlugin(name = "SosSms", permissions = {
        @Permission(strings = { Manifest.permission.SEND_SMS }, alias = "sms"),
        @Permission(strings = { Manifest.permission.READ_PHONE_STATE }, alias = "phone"),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
})
public class SosSmsPlugin extends Plugin {

    private boolean hasSmsSendPermission() {
        return getPermissionState("sms") == PermissionState.GRANTED;
    }

    private boolean hasAllRequiredPermissions() {
        boolean smsOk = hasSmsSendPermission();
        boolean phoneOk = getPermissionState("phone") == PermissionState.GRANTED;
        boolean notifOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || getPermissionState("notifications") == PermissionState.GRANTED;
        return smsOk && phoneOk && notifOk;
    }

    @PluginMethod
    public void sendEmergencySms(PluginCall call) {
        JSArray phoneNumbersArray = call.getArray("phoneNumbers");
        String message = call.getString("message");

        if (phoneNumbersArray == null || message == null) {
            call.reject("Missing phoneNumbers or message");
            return;
        }

        if (!hasSmsSendPermission()) {
            requestPermissionForAliases(new String[] { "sms", "phone", "notifications" }, call,
                    "smsPermissionCallback");
            return;
        }

        executeSmsService(call, phoneNumbersArray, message);
    }

    @PluginMethod
    public void stopEmergencyService(PluginCall call) {
        String alertId = call.getString("alertId", "");
        String gatewayNumber = call.getString("gatewayNumber", "");
        String stopMessage = call.getString("stopMessage", "");

        Intent serviceIntent = new Intent(getContext(), SosService.class);
        serviceIntent.setAction(SosService.ACTION_STOP_SOS);
        serviceIntent.putExtra("alertId", alertId);
        serviceIntent.putExtra("gatewayNumber", gatewayNumber);
        serviceIntent.putExtra("stopMessage", stopMessage);

        if (gatewayNumber != null && !gatewayNumber.isEmpty() && stopMessage != null && !stopMessage.isEmpty()
                && hasSmsSendPermission()) {
            ContextCompat.startForegroundService(getContext(), serviceIntent);
        } else {
            getContext().stopService(new Intent(getContext(), SosService.class));
        }
        call.resolve();
    }

    private void executeSmsService(PluginCall call, JSArray phoneNumbersArray, String message) {
        try {
            String[] phoneNumbers = new String[phoneNumbersArray.length()];
            for (int i = 0; i < phoneNumbersArray.length(); i++) {
                phoneNumbers[i] = phoneNumbersArray.getString(i);
            }

            String alertId = call.getString("alertId", "");
            boolean isGatewayUpdate = Boolean.TRUE.equals(call.getBoolean("isGatewayUpdate", false));

            Intent serviceIntent = new Intent(getContext(), SosService.class);
            serviceIntent.setAction(SosService.ACTION_SEND_SMS);
            serviceIntent.putExtra("phoneNumbers", phoneNumbers);
            serviceIntent.putExtra("message", message);
            serviceIntent.putExtra("alertId", alertId);
            serviceIntent.putExtra("isGatewayUpdate", isGatewayUpdate);

            ContextCompat.startForegroundService(getContext(), serviceIntent);
            call.resolve();
        } catch (JSONException e) {
            call.reject("Failed to parse phone numbers", e);
        }
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        if (hasSmsSendPermission()) {
            JSArray phoneNumbersArray = call.getArray("phoneNumbers");
            String message = call.getString("message");
            executeSmsService(call, phoneNumbersArray, message);
        } else {
            call.reject("SEND_SMS permission denied");
        }
    }
}
