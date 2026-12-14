package com.bastoncodebro.combibet;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;

import androidx.annotation.NonNull;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/** Riceve gli avvisi del server anche ad app chiusa e li mostra come notifiche di CombiBet. */
public class PushService extends FirebaseMessagingService {
    static final String EXTRA_URL = "cb_url";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage msg) {
        Map<String, String> d = msg.getData();
        String title = d.get("title");
        String body = d.get("body");
        if (title == null && msg.getNotification() != null) {
            title = msg.getNotification().getTitle();
            body = msg.getNotification().getBody();
        }
        if (title == null || title.isEmpty()) title = "CombiBet";
        if (body == null) body = "";
        String tag = d.get("tag");
        if (tag == null || tag.isEmpty()) tag = "cb" + System.currentTimeMillis();

        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        String nid = d.get("nid");
        open.putExtra(EXTRA_URL, nid != null && nid.matches("[0-9]{1,18}") ? nid : "1");
        PendingIntent pi = PendingIntent.getActivity(this, tag.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CombiBetApp.CHANNEL_ID)
                : new Notification.Builder(this).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
        b.setSmallIcon(R.drawable.ic_stat_combibet)
                .setColor(0xFF047857)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(tag, 1, b.build());
    }

    @Override
    public void onNewToken(@NonNull String token) {
        // Salva il token ruotato così MainActivity lo sincronizza subito al prossimo onResume.
        if (!token.isEmpty()) {
            getSharedPreferences("combibet", MODE_PRIVATE).edit().putString("cb_fcm_pending", token).apply();
        }
    }
}
