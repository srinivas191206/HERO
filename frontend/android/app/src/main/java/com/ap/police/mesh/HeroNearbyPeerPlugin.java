package com.ap.police.mesh;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONObject;

/**
 * Native Google Nearby Connections (Wi-Fi Direct + Bluetooth + BLE) peer relay plugin.
 * Enables direct phone-to-phone exchange of offline incidents, messages, and receipts in airplane mode.
 */
@CapacitorPlugin(
        name = "HeroNearbyPeer",
        permissions = {
                @Permission(strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, alias = "location"),
                @Permission(strings = { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT }, alias = "bluetooth"),
                @Permission(strings = { Manifest.permission.NEARBY_WIFI_DEVICES }, alias = "nearbyWifi")
        })
public class HeroNearbyPeerPlugin extends Plugin {
    private static final String TAG = "HeroNearbyPeerPlugin";
    private static final String DEFAULT_SERVICE_ID = "com.ap.police.mesh.R1_RELAY";
    private static final int CHUNK_CHAR_LIMIT = 18000;

    private static class PeerInfo {
        final String endpointId;
        final String endpointName;
        final long connectedAt;

        PeerInfo(String endpointId, String endpointName, long connectedAt) {
            this.endpointId = endpointId;
            this.endpointName = endpointName;
            this.connectedAt = connectedAt;
        }
    }

    private static class ChunkBuffer {
        final int total;
        final String[] parts;
        int receivedCount = 0;

        ChunkBuffer(int total) {
            this.total = total;
            this.parts = new String[total];
        }
    }

    private ConnectionsClient connectionsClient;
    private String localEndpointName = "HERO-Officer";
    private String activeServiceId = DEFAULT_SERVICE_ID;
    private volatile boolean isAdvertising = false;
    private volatile boolean isDiscovering = false;
    private volatile String lastError = "";

    private final Map<String, String> pendingEndpointNames = new ConcurrentHashMap<>();
    private final Map<String, PeerInfo> connectedPeers = new ConcurrentHashMap<>();
    private final Map<String, ChunkBuffer> chunkBuffers = new ConcurrentHashMap<>();

    @Override
    public void load() {
        connectionsClient = Nearby.getConnectionsClient(getContext());
    }

    private List<String> missingRuntimePermissions() {
        List<String> required = new ArrayList<>();
        required.add(Manifest.permission.ACCESS_FINE_LOCATION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            required.add(Manifest.permission.BLUETOOTH_SCAN);
            required.add(Manifest.permission.BLUETOOTH_ADVERTISE);
            required.add(Manifest.permission.BLUETOOTH_CONNECT);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            required.add(Manifest.permission.NEARBY_WIFI_DEVICES);
        }

        List<String> missing = new ArrayList<>();
        for (String perm : required) {
            if (ContextCompat.checkSelfPermission(getContext(), perm) != PackageManager.PERMISSION_GRANTED) {
                missing.add(perm);
            }
        }
        return missing;
    }

    private boolean hasNearbyPermissionsInternal() {
        return missingRuntimePermissions().isEmpty();
    }

    private String[] requiredPermissionAliases() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return new String[] { "location", "bluetooth", "nearbyWifi" };
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return new String[] { "location", "bluetooth" };
        }
        return new String[] { "location" };
    }

    @PluginMethod
    public void requestNearbyPermissions(PluginCall call) {
        if (hasNearbyPermissionsInternal()) {
            call.resolve(buildStatusObject());
            return;
        }
        requestPermissionForAliases(requiredPermissionAliases(), call, "nearbyPermCallback");
    }

    @PermissionCallback
    private void nearbyPermCallback(PluginCall call) {
        if (hasNearbyPermissionsInternal()) {
            if ("startPeerMesh".equals(call.getMethodName())) {
                startMeshInternal(call);
            } else {
                call.resolve(buildStatusObject());
            }
        } else {
            lastError = "Nearby Wi-Fi / Bluetooth / Location permissions denied.";
            emitStatusChanged();
            call.reject(lastError);
        }
    }

    @PluginMethod
    public void startPeerMesh(PluginCall call) {
        String name = call.getString("deviceName");
        if (name != null && !name.trim().isEmpty()) {
            localEndpointName = name.trim();
        }
        String serviceId = call.getString("serviceId");
        if (serviceId != null && !serviceId.trim().isEmpty()) {
            activeServiceId = serviceId.trim();
        }

        if (!hasNearbyPermissionsInternal()) {
            requestPermissionForAliases(requiredPermissionAliases(), call, "nearbyPermCallback");
            return;
        }
        startMeshInternal(call);
    }

    private void startMeshInternal(PluginCall call) {
        if (connectionsClient == null) {
            connectionsClient = Nearby.getConnectionsClient(getContext());
        }
        lastError = "";

        AdvertisingOptions advOptions = new AdvertisingOptions.Builder()
                .setStrategy(Strategy.P2P_CLUSTER)
                .build();
        connectionsClient
                .startAdvertising(localEndpointName, activeServiceId, connectionLifecycleCallback, advOptions)
                .addOnSuccessListener(unused -> {
                    isAdvertising = true;
                    emitStatusChanged();
                })
                .addOnFailureListener(e -> {
                    Log.w(TAG, "startAdvertising warning: " + e.getMessage());
                    if (e.getMessage() != null && e.getMessage().contains("ALREADY_ADVERTISING")) {
                        isAdvertising = true;
                    } else {
                        isAdvertising = false;
                        lastError = "Advertising error: " + e.getMessage();
                    }
                    emitStatusChanged();
                });

        DiscoveryOptions discOptions = new DiscoveryOptions.Builder()
                .setStrategy(Strategy.P2P_CLUSTER)
                .build();
        connectionsClient
                .startDiscovery(activeServiceId, endpointDiscoveryCallback, discOptions)
                .addOnSuccessListener(unused -> {
                    isDiscovering = true;
                    emitStatusChanged();
                })
                .addOnFailureListener(e -> {
                    Log.w(TAG, "startDiscovery warning: " + e.getMessage());
                    if (e.getMessage() != null && e.getMessage().contains("ALREADY_DISCOVERING")) {
                        isDiscovering = true;
                    } else {
                        isDiscovering = false;
                        lastError = "Discovery error: " + e.getMessage();
                    }
                    emitStatusChanged();
                });

        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void stopPeerMesh(PluginCall call) {
        if (connectionsClient != null) {
            connectionsClient.stopAdvertising();
            connectionsClient.stopDiscovery();
            connectionsClient.stopAllEndpoints();
        }
        isAdvertising = false;
        isDiscovering = false;
        connectedPeers.clear();
        pendingEndpointNames.clear();
        chunkBuffers.clear();
        emitStatusChanged();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void getPeerStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void broadcastEnvelope(PluginCall call) {
        String payloadJson = call.getString("payloadJson");
        if (payloadJson == null || payloadJson.trim().isEmpty()) {
            call.reject("payloadJson is required.");
            return;
        }
        if (connectedPeers.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("sentCount", 0);
            call.resolve(ret);
            return;
        }
        List<String> targets = new ArrayList<>(connectedPeers.keySet());
        sendJsonToEndpoints(targets, payloadJson);
        JSObject ret = new JSObject();
        ret.put("sentCount", targets.size());
        call.resolve(ret);
    }

    @PluginMethod
    public void sendEnvelopeToPeer(PluginCall call) {
        String endpointId = call.getString("endpointId");
        String payloadJson = call.getString("payloadJson");
        if (endpointId == null || payloadJson == null) {
            call.reject("endpointId and payloadJson are required.");
            return;
        }
        if (!connectedPeers.containsKey(endpointId)) {
            JSObject ret = new JSObject();
            ret.put("sentCount", 0);
            call.resolve(ret);
            return;
        }
        List<String> targets = new ArrayList<>();
        targets.add(endpointId);
        sendJsonToEndpoints(targets, payloadJson);
        JSObject ret = new JSObject();
        ret.put("sentCount", 1);
        call.resolve(ret);
    }

    private void sendJsonToEndpoints(List<String> endpointIds, String payloadJson) {
        if (connectionsClient == null || endpointIds.isEmpty()) return;
        byte[] utf8Bytes = payloadJson.getBytes(StandardCharsets.UTF_8);
        // Check UTF-8 byte length (Nearby Connections MAX_BYTES_DATA_SIZE is 32 KB; Telugu/Hindi use ~3 bytes/char)
        if (utf8Bytes.length <= 24000) {
            Payload payload = Payload.fromBytes(utf8Bytes);
            connectionsClient.sendPayload(endpointIds, payload);
            return;
        }

        // Use smaller char limit when chunking so UTF-8 Telugu/Hindi frames stay safely under 32 KB
        int safeChunkChars = 7500;
        String chunkId = UUID.randomUUID().toString();
        int total = (int) Math.ceil((double) payloadJson.length() / safeChunkChars);
        for (int i = 0; i < total; i++) {
            int start = i * safeChunkChars;
            int end = Math.min(payloadJson.length(), start + safeChunkChars);
            String part = payloadJson.substring(start, end);
            try {
                JSONObject frame = new JSONObject();
                frame.put("__heroChunkId", chunkId);
                frame.put("idx", i);
                frame.put("total", total);
                frame.put("data", part);
                Payload payload = Payload.fromBytes(frame.toString().getBytes(StandardCharsets.UTF_8));
                connectionsClient.sendPayload(endpointIds, payload);
            } catch (Exception e) {
                Log.e(TAG, "Failed to serialize chunk", e);
            }
        }
    }

    private final EndpointDiscoveryCallback endpointDiscoveryCallback = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(@NonNull String endpointId, @NonNull DiscoveredEndpointInfo info) {
            if (connectedPeers.containsKey(endpointId)) return;
            pendingEndpointNames.put(endpointId, info.getEndpointName());
            // Deterministic tie-breaker reduces simultaneous dual-connect collisions in P2P_CLUSTER
            if (localEndpointName.compareTo(info.getEndpointName()) <= 0) {
                connectionsClient
                        .requestConnection(localEndpointName, endpointId, connectionLifecycleCallback)
                        .addOnFailureListener(e -> Log.w(TAG, "requestConnection failed: " + e.getMessage()));
            }
        }

        @Override
        public void onEndpointLost(@NonNull String endpointId) {
            pendingEndpointNames.remove(endpointId);
        }
    };

    private final ConnectionLifecycleCallback connectionLifecycleCallback = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(@NonNull String endpointId, @NonNull ConnectionInfo info) {
            pendingEndpointNames.put(endpointId, info.getEndpointName());
            connectionsClient.acceptConnection(endpointId, payloadCallback);
        }

        @Override
        public void onConnectionResult(@NonNull String endpointId, @NonNull ConnectionResolution result) {
            int statusCode = result.getStatus().getStatusCode();
            if (statusCode == ConnectionsStatusCodes.STATUS_OK) {
                String name = pendingEndpointNames.getOrDefault(endpointId, endpointId);
                long now = System.currentTimeMillis();
                connectedPeers.put(endpointId, new PeerInfo(endpointId, name, now));
                JSObject ev = new JSObject();
                ev.put("endpointId", endpointId);
                ev.put("endpointName", name);
                ev.put("connectedCount", connectedPeers.size());
                notifyListeners("peerConnected", ev);
                emitStatusChanged();
            } else {
                pendingEndpointNames.remove(endpointId);
            }
        }

        @Override
        public void onDisconnected(@NonNull String endpointId) {
            connectedPeers.remove(endpointId);
            pendingEndpointNames.remove(endpointId);
            JSObject ev = new JSObject();
            ev.put("endpointId", endpointId);
            ev.put("connectedCount", connectedPeers.size());
            notifyListeners("peerDisconnected", ev);
            emitStatusChanged();
        }
    };

    private final PayloadCallback payloadCallback = new PayloadCallback() {
        @Override
        public void onPayloadReceived(@NonNull String endpointId, @NonNull Payload payload) {
            if (payload.getType() != Payload.Type.BYTES || payload.asBytes() == null) return;
            String raw = new String(payload.asBytes(), StandardCharsets.UTF_8);
            try {
                if (raw.contains("\"__heroChunkId\"")) {
                    JSONObject frame = new JSONObject(raw);
                    String chunkId = frame.optString("__heroChunkId", "");
                    int idx = frame.optInt("idx", -1);
                    int total = frame.optInt("total", 0);
                    String data = frame.optString("data", "");
                    if (!chunkId.isEmpty() && idx >= 0 && total > 0 && idx < total) {
                        ChunkBuffer buf = chunkBuffers.computeIfAbsent(chunkId, k -> new ChunkBuffer(total));
                        if (buf.parts[idx] == null) {
                            buf.parts[idx] = data;
                            buf.receivedCount++;
                        }
                        if (buf.receivedCount >= buf.total) {
                            chunkBuffers.remove(chunkId);
                            StringBuilder sb = new StringBuilder();
                            for (String part : buf.parts) {
                                if (part != null) sb.append(part);
                            }
                            emitPayloadReceived(endpointId, sb.toString());
                        }
                        return;
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Chunk parse fallback: " + e.getMessage());
            }
            emitPayloadReceived(endpointId, raw);
        }

        @Override
        public void onPayloadTransferUpdate(@NonNull String endpointId, @NonNull PayloadTransferUpdate update) {
            // BYTES payloads arrive in full upon onPayloadReceived
        }
    };

    private void emitPayloadReceived(String endpointId, String payloadJson) {
        JSObject ev = new JSObject();
        ev.put("endpointId", endpointId);
        ev.put("payloadJson", payloadJson);
        notifyListeners("payloadReceived", ev);
    }

    private void emitStatusChanged() {
        notifyListeners("meshStatusChanged", buildStatusObject());
    }

    private JSObject buildStatusObject() {
        JSArray peersArr = new JSArray();
        for (PeerInfo p : connectedPeers.values()) {
            JSObject obj = new JSObject();
            obj.put("endpointId", p.endpointId);
            obj.put("endpointName", p.endpointName);
            obj.put("connectedAt", p.connectedAt);
            peersArr.put(obj);
        }
        JSObject status = new JSObject();
        status.put("advertising", isAdvertising);
        status.put("discovering", isDiscovering);
        status.put("permissionsGranted", hasNearbyPermissionsInternal());
        status.put("connectedCount", connectedPeers.size());
        status.put("connectedPeers", peersArr);
        status.put("lastError", lastError);
        return status;
    }
}
