package com.safewalk.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int PERM_REQ_CODE = 4102;

    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(SosSmsPlugin.class);
        registerPlugin(DualMediaPlugin.class);
        registerPlugin(VolumeSosPlugin.class);
        super.onCreate(savedInstanceState);
        handleVolumeSosIntent(getIntent());
        requestMissingCorePermissions();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleVolumeSosIntent(intent);
    }

    private void handleVolumeSosIntent(Intent intent) {
        if (intent != null && intent.getBooleanExtra(VolumeSosPlugin.EXTRA_VOLUME_SOS, false)) {
            intent.removeExtra(VolumeSosPlugin.EXTRA_VOLUME_SOS);
            VolumeSosPlugin.notifySosFromNative();
        }
    }

    private void requestMissingCorePermissions() {
        List<String> needed = new ArrayList<>();
        String[] perms = new String[] {
            Manifest.permission.SEND_SMS,
            Manifest.permission.READ_PHONE_STATE,
            Manifest.permission.CAMERA,
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.READ_CONTACTS
        };
        for (String p : perms) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                needed.add(p);
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), PERM_REQ_CODE);
        }
    }
}
