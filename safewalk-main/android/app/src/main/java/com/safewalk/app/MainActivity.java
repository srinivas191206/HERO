package com.safewalk.app;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(SosSmsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
