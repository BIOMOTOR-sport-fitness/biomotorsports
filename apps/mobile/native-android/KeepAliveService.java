package com.biomotor.sportsfitness;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

// Foreground service: keeps BIOMOTOR (and its Bluetooth devices) running while another app is open.
public class KeepAliveService extends Service {
    static final String CHANNEL = "bm_devices";
    static final int NOTE_ID = 4711;
    static volatile boolean running = false;
    static volatile boolean callMode = false; // running with the camera / microphone types
    static String title = "BIOMOTOR Device Nexus";
    static String text = "Device connected";
    static long since = 0; // recording start (ms) – the notification clock counts by itself every second
    private PowerManager.WakeLock wakeLock;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // "{t}" in the text becomes the running session time (m:ss), counted here every second
    static String fill(String x) {
        if (x == null) return "";
        if (!x.contains("{t}")) return x;
        if (since <= 0) return x.replace(" ⏺ {t}", "").replace("{t}", "");
        long s = Math.max(0, (System.currentTimeMillis() - since) / 1000);
        String t = (s >= 3600 ? (s / 3600) + ":" + String.format("%02d", (s / 60) % 60) : String.valueOf(s / 60)) + ":" + String.format("%02d", s % 60);
        return x.replace("{t}", t);
    }

    private final Handler tick = new Handler(Looper.getMainLooper());
    private final Runnable every = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            if (since > 0 && text != null && text.contains("{t}")) {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(NOTE_ID, build(KeepAliveService.this));
            }
            tick.postDelayed(this, 1000);
        }
    };

    static Notification build(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Connected devices", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while a heart-rate strap or VBT sensor is connected");
            nm.createNotificationChannel(ch);
        }
        Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (open != null) open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(ctx.getApplicationInfo().icon)
                .setContentTitle(title)
                .setContentText(fill(text))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(pi)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setShowWhen(false)
                .build();
    }

    static void update(Context ctx, String t, String x, long s) {
        if (t != null) title = t;
        if (x != null) text = x;
        since = s;
        if (!running) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTE_ID, build(ctx));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String t = intent.getStringExtra("title");
            String x = intent.getStringExtra("text");
            if (t != null) title = t;
            if (x != null) text = x;
            since = (long) intent.getDoubleExtra("since", 0);
        }
        Notification n = build(this);
        boolean call = intent != null && intent.getBooleanExtra("call", false);
        if (!goForeground(n, call)) {
            // Android refused every type: end quietly, never close the whole app
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        callMode = call;
        tick.removeCallbacks(every);
        tick.postDelayed(every, 1000);
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "biomotor:devices");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(6 * 60 * 60 * 1000L);
            }
        }
        return START_NOT_STICKY;
    }

    // Android 14+ throws when a type's permission is missing (for example Bluetooth never allowed): try the next one
    private boolean goForeground(Notification n, boolean call) {
        if (Build.VERSION.SDK_INT < 29) {
            startForeground(NOTE_ID, n);
            return true;
        }
        int device = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
        int[] types = {device};
        if (Build.VERSION.SDK_INT >= 30 && call) {
            int cam = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA, mic = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            types = new int[]{device | cam | mic, cam | mic, cam, mic, device};
        }
        for (int t : types) {
            try {
                startForeground(NOTE_ID, n, t);
                return true;
            } catch (Exception e) {
                // next type
            }
        }
        return false;
    }

    @Override
    public void onDestroy() {
        running = false;
        callMode = false;
        tick.removeCallbacks(every);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
        super.onDestroy();
    }
}
