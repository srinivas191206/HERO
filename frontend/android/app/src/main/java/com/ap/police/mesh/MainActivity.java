package com.ap.police.mesh;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Bundle;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int PERMISSION_REQUEST_CODE = 123;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback wifiCallback;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HeroSmsGatewayPlugin.class);
        registerPlugin(HeroNearbyPeerPlugin.class);
        registerPlugin(HeroTtsPlugin.class);
        registerPlugin(HeroOfflineTranslatePlugin.class);
        super.onCreate(savedInstanceState);
        requestPermissionsIfNecessary();
        bindOfflineWifiIfNeeded();
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        if (connectivityManager != null) {
            if (wifiCallback != null) {
                try {
                    connectivityManager.unregisterNetworkCallback(wifiCallback);
                } catch (Exception ignored) {}
            }
            try {
                connectivityManager.bindProcessToNetwork(null);
            } catch (Exception ignored) {}
        }
    }

    /**
     * On Android 12+ (and OEM skins like OriginOS/FuntouchOS), connecting to an
     * internetless Wi-Fi router leaves NET_CAPABILITY_VALIDATED false, causing
     * WebView fetch/WebSocket calls to fail or route away from Wi-Fi. Explicitly
     * bind the app process to unvalidated Wi-Fi networks so LAN calls succeed.
     */
    private void bindOfflineWifiIfNeeded() {
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (connectivityManager == null) return;

        NetworkRequest request = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .build();

        wifiCallback = new ConnectivityManager.NetworkCallback() {
            private void updateBinding(Network network, NetworkCapabilities caps) {
                if (connectivityManager == null) return;
                boolean isValidated = caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
                connectivityManager.bindProcessToNetwork(isValidated ? null : network);
            }

            @Override
            public void onAvailable(@NonNull Network network) {
                updateBinding(network, connectivityManager.getNetworkCapabilities(network));
            }

            @Override
            public void onCapabilitiesChanged(@NonNull Network network, @NonNull NetworkCapabilities caps) {
                updateBinding(network, caps);
            }

            @Override
            public void onLost(@NonNull Network network) {
                if (connectivityManager != null) {
                    connectivityManager.bindProcessToNetwork(null);
                }
            }
        };

        try {
            connectivityManager.registerNetworkCallback(request, wifiCallback);
        } catch (Exception ignored) {}
    }

    private void requestPermissionsIfNecessary() {
        List<String> needed = new ArrayList<>();
        needed.add(Manifest.permission.CAMERA);
        needed.add(Manifest.permission.RECORD_AUDIO);
        if ("receiver".equals(BuildConfig.APP_FLAVOR)) {
            needed.add(Manifest.permission.RECEIVE_SMS);
            needed.add(Manifest.permission.READ_SMS);
            needed.add(Manifest.permission.SEND_SMS);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }

        List<String> missing = new ArrayList<>();
        for (String permission : needed) {
            if (ContextCompat.checkSelfPermission(this, permission) != PackageManager.PERMISSION_GRANTED) {
                missing.add(permission);
            }
        }

        if (!missing.isEmpty()) {
            ActivityCompat.requestPermissions(this, missing.toArray(new String[0]), PERMISSION_REQUEST_CODE);
        }
    }
}
