package com.bastoncodebro.combibet;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;

import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;

/** Avvia Firebase Cloud Messaging (gratis) senza google-services.json e crea il canale degli avvisi. */
public class CombiBetApp extends Application {
    static final String CHANNEL_ID = "avvisi";

    // Valori dell'app Android registrata nel progetto Firebase combibet-44af1. La chiave API non sta nel codice:
    // la inserisce la build (secret FIREBASE_ANDROID_API_KEY di GitHub Actions) ed e' limitata a questa app firmata.
    private static final String FB_PROJECT_ID = "combibet-44af1";
    private static final String FB_APP_ID = "1:566750775884:android:39bb4d16588d9f911782e9";
    private static final String FB_API_KEY = BuildConfig.FIREBASE_API_KEY;
    private static final String FB_SENDER_ID = "566750775884";

    @Override
    public void onCreate() {
        super.onCreate();
        initFirebase(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Avvisi CombiBet", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Gol nelle tue schedine, vincite, commenti, reazioni e nuovi seguaci");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    static void initFirebase(android.content.Context ctx) {
        if (FB_API_KEY == null || FB_API_KEY.isEmpty()) return;
        if (!FirebaseApp.getApps(ctx).isEmpty()) return;
        FirebaseApp.initializeApp(ctx, new FirebaseOptions.Builder()
                .setProjectId(FB_PROJECT_ID)
                .setApplicationId(FB_APP_ID)
                .setApiKey(FB_API_KEY)
                .setGcmSenderId(FB_SENDER_ID)
                .build());
    }
}
