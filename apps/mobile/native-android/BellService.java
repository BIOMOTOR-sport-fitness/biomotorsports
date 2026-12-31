package com.biomotor.sportsfitness;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

// The attendance approval bell while BIOMOTOR is closed. Google slows down ready-made notifications after about 20 in a row
// (then one in 3 minutes), but not messages with data only. The server sends those (supabase/functions/bell), and this class
// shows the notification and rings. Every other message goes the usual way, through the push plugin.
public class BellService extends MessagingService {
    static final String CHANNEL = "bm_bell_ask";
    static final String TAG = "bm-ask";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage m) {
        Map<String, String> d = m.getData();
        if (!"1".equals(d.get("bm")) || MainActivity.front) { // BIOMOTOR is open in front: the page shows its own card and rings
            super.onMessageReceived(m);
            return;
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        Uri sound = Uri.parse("android.resource://" + getPackageName() + "/raw/bell_athlete");
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Attendance approval", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Rings every minute until you approve the attendance");
            ch.setSound(sound, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            ch.enableVibration(true);
            ch.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        String title = text(d.get("t"), "Approve attendance"), body = text(d.get("b"), "An attendance mark waits for your approval.");
        // the push plugin reads these when the notification is tapped, and the page opens the approval
        Intent open = new Intent(this, MainActivity.class).setAction("com.biomotor.sportsfitness.BELL").setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra("google.message_id", text(m.getMessageId(), "bell")).putExtra("k", text(d.get("k"), "athlete")).putExtra("go", text(d.get("go"), "my-attendance"));
        PendingIntent pi = PendingIntent.getActivity(this, 4712, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        nm.notify(TAG, 0, new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_bell)
                .setColor(0xFFC8102E)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setSound(sound)
                .setVibrate(new long[] { 0, 300, 200, 300 })
                .setAutoCancel(true)
                .setTimeoutAfter(10 * 60 * 1000L) // gone by itself after somebody else approved
                .setContentIntent(pi)
                .build());
    }

    private static String text(String v, String other) {
        return v == null || v.isEmpty() ? other : v;
    }
}
