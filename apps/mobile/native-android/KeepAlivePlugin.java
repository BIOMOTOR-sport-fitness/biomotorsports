package com.biomotor.sportsfitness;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// JavaScript: Capacitor.Plugins.BmKeepAlive.start({title, text, since, call}) / update({text}) / stop()
// call: true while a BIOMOTOR Live Session runs, so the camera and microphone keep working while another app is open
@CapacitorPlugin(name = "BmKeepAlive")
public class KeepAlivePlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        try {
            // Already running for this: only renew the text. Starting again from the background would lose the camera type.
            if (KeepAliveService.running && (KeepAliveService.callMode || !Boolean.TRUE.equals(call.getBoolean("call", false)))) {
                KeepAliveService.update(getContext(), call.getString("title", null), call.getString("text", null), (long) (double) call.getDouble("since", 0.0));
                call.resolve();
                return;
            }
            if (Build.VERSION.SDK_INT >= 33
                    && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    && getActivity() != null) {
                ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4712);
            }
            Intent i = new Intent(getContext(), KeepAliveService.class);
            i.putExtra("title", call.getString("title", "BIOMOTOR Device Nexus"));
            i.putExtra("text", call.getString("text", "Device connected"));
            i.putExtra("since", call.getDouble("since", 0.0));
            i.putExtra("call", Boolean.TRUE.equals(call.getBoolean("call", false)));
            ContextCompat.startForegroundService(getContext(), i);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        try {
            KeepAliveService.update(getContext(), call.getString("title", null), call.getString("text", null), (long) (double) call.getDouble("since", 0.0));
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            getContext().stopService(new Intent(getContext(), KeepAliveService.class));
        } catch (Exception e) {
            // ignore
        }
        call.resolve();
    }
}
