package com.biomotor.sportsfitness;

import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    static volatile boolean front = false; // BIOMOTOR is open in front (BellService)

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(KeepAlivePlugin.class);
        registerPlugin(SpeechPlugin.class);
        super.onCreate(savedInstanceState);
        // Privacy (like Google Pay): screenshots and screen recordings show a black screen
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
    }

    @Override
    public void onResume() {
        super.onResume();
        front = true;
    }

    @Override
    public void onPause() {
        super.onPause();
        front = false;
        keepRunning();
    }

    @Override
    public void onStop() {
        super.onStop();
        keepRunning();
    }

    // While a device is connected (Device Nexus), keep the platform page running in the background
    private void keepRunning() {
        try {
            if (KeepAliveService.running && bridge != null && bridge.getWebView() != null) {
                bridge.getWebView().onResume();
                bridge.getWebView().resumeTimers();
            }
        } catch (Exception e) {
            // ignore
        }
    }
}
