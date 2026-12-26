package com.bastoncodebro.combibet;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.content.FileProvider;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final String HOME_URL = "https://bastoncodebro.github.io/schedine-demo/";
    private static final String HOME_HOST = "bastoncodebro.github.io";
    private static final String HOME_PREFIX = "/schedine-demo";
    private static final String GITHUB_HOST = "github.com";
    private static final String GITHUB_REPO_PREFIX = "/BastonCodeBro/schedine-demo";
    private static final String SUPABASE_HOST = "xhlhsiltxykujgsvewlj.supabase.co";
    private static final String AUTH_SCHEME = "combibet";
    private static final String AUTH_HOST = "auth-callback";
    private static final String OPEN_HOST = "open";
    private static final String JS_BRIDGE_NAME = "CombiBetNative";
    private static final String[] AUTH_PARAMS = {"code", "error", "error_code", "error_description"};

    private WebView webView;
    private SwipeRefreshLayout swipeRefresh;
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private volatile boolean pullRefreshAllowed = true;
    /** Pagina principale aperta nella WebView: il ponte CombiBetNative risponde solo alle pagine del sito CombiBet. */
    private volatile String currentUrl = HOME_URL;
    private static final int REQ_NOTIF = 4107;
    private static final int REQ_FILE_CHOOSER = 4108;
    private ValueCallback<Uri[]> filePathCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        swipeRefresh = new SwipeRefreshLayout(this);
        swipeRefresh.setColorSchemeColors(0xFF11141A, 0xFF047857);

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(true);
        settings.setUserAgentString(settings.getUserAgentString() + " CombiBetApp/" + BuildConfig.VERSION_NAME);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUri(request.getUrl());
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                currentUrl = url != null ? url : "";
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                currentUrl = url != null ? url : "";
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                currentUrl = url != null ? url : currentUrl;
                swipeRefresh.setRefreshing(false);
                if (currentUrl != null && currentUrl.startsWith(HOME_URL)) {
                    drainPendingPushToken();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    swipeRefresh.setRefreshing(false);
                    String html = "<!doctype html><html lang='it'><head><meta charset='utf-8'>"
                            + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                            + "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;"
                            + "background:#f4f5f7;color:#11141a;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}"
                            + "a{display:inline-block;margin-top:14px;padding:10px 20px;border-radius:999px;"
                            + "background:#11141a;color:#fff;text-decoration:none;font-weight:700}"
                            + "@media(prefers-color-scheme:dark){body{background:#0e1116;color:#eceff4}"
                            + "a{background:#047857}}</style></head>"
                            + "<body><div><h2>Connessione assente</h2>"
                            + "<p>Impossibile caricare CombiBet. Controlla la rete e riprova.</p>"
                            + "<a href='" + HOME_URL + "'>Riprova</a></div></body></html>";
                    view.loadDataWithBaseURL(HOME_URL, html, "text/html", "utf-8", null);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView.HitTestResult res = view.getHitTestResult();
                String extra = res != null ? res.getExtra() : null;
                if (extra != null) {
                    Uri uri = Uri.parse(extra);
                    if (!handleUri(uri) && webView != null) {
                        webView.loadUrl(extra);
                    }
                    return false;
                }
                if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                    return false;
                }
                final WebView tmp = new WebView(MainActivity.this);
                tmp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                        Uri uri = req != null ? req.getUrl() : null;
                        if (uri != null && !handleUri(uri) && webView != null) {
                            webView.loadUrl(uri.toString());
                        }
                        v.destroy();
                        return true;
                    }

                    @Override
                    public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) {
                        if (url != null && !"about:blank".equals(url)) {
                            Uri uri = Uri.parse(url);
                            if (!handleUri(uri) && webView != null) {
                                webView.loadUrl(url);
                            }
                            v.stopLoading();
                            v.destroy();
                        }
                    }
                });
                ((WebView.WebViewTransport) resultMsg.obj).setWebView(tmp);
                resultMsg.sendToTarget();
                return true;
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                }
                filePathCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("image/*");
                    startActivityForResult(Intent.createChooser(intent, "Scegli un'immagine"), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
            }
        });

        swipeRefresh.setOnRefreshListener(() -> {
            if (webView != null) webView.reload();
        });
        // il sito avvisa quando c'e' una finestra aperta: li' il trascinamento scorre la finestra, non ricarica
        webView.addJavascriptInterface(new NativeBridge(), JS_BRIDGE_NAME);
        swipeRefresh.setOnChildScrollUpCallback((parent, child) -> !pullRefreshAllowed || (webView != null && webView.getScrollY() > 0));
        swipeRefresh.addView(webView);
        setContentView(swipeRefresh);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new OnBackInvokedCallback() {
                        @Override
                        public void onBackInvoked() {
                            if (webView != null && webView.canGoBack()) {
                                webView.goBack();
                            } else {
                                finish();
                            }
                        }
                    });
        }

        String authUrl = startUrl(getIntent());
        if (authUrl != null) {
            webView.loadUrl(authUrl);
        } else if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(HOME_URL);
        }
        checkForUpdates();
    }

    private static int compareSemver(String a, String b) {
        String[] pa = a.replaceFirst("^v", "").split("[^0-9]+");
        String[] pb = b.replaceFirst("^v", "").split("[^0-9]+");
        int n = Math.max(pa.length, pb.length);
        for (int i = 0; i < n; i++) {
            int va = (i < pa.length && !pa[i].isEmpty()) ? Integer.parseInt(pa[i]) : 0;
            int vb = (i < pb.length && !pb[i].isEmpty()) ? Integer.parseInt(pb[i]) : 0;
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }

    private void checkForUpdates() {
        ioExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                SharedPreferences prefs = getSharedPreferences("combibet", MODE_PRIVATE);
                long now = System.currentTimeMillis();
                long last = prefs.getLong("update_check_ts", 0L);
                if (now - last < 24L * 3600L * 1000L) return;

                URL url = new URL("https://api.github.com/repos/BastonCodeBro/schedine-demo/releases/latest");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.setRequestProperty("Accept", "application/vnd.github+json");
                conn.setRequestProperty("User-Agent", "CombiBetApp/" + BuildConfig.VERSION_NAME);
                if (conn.getResponseCode() != 200) return;

                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                prefs.edit().putLong("update_check_ts", now).apply();
                JSONObject json = new JSONObject(sb.toString());
                String latestVer = json.optString("tag_name", "").trim();
                String htmlUrl = json.optString("html_url", "https://github.com/BastonCodeBro/schedine-demo/releases/latest");
                if (!hasAllowedPrefix(Uri.parse(htmlUrl), GITHUB_HOST, GITHUB_REPO_PREFIX)) {
                    htmlUrl = "https://github.com/BastonCodeBro/schedine-demo/releases/latest";
                }
                org.json.JSONArray assets = json.optJSONArray("assets");
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject a = assets.optJSONObject(i);
                        if (a != null && "versions.json".equals(a.optString("name"))) {
                            String vUrl = a.optString("browser_download_url", "");
                            if (hasAllowedPrefix(Uri.parse(vUrl), GITHUB_HOST, GITHUB_REPO_PREFIX)) {
                                HttpURLConnection vc = null;
                                try {
                                    vc = (HttpURLConnection) new URL(vUrl).openConnection();
                                    vc.setConnectTimeout(4000);
                                    vc.setReadTimeout(4000);
                                    if (vc.getResponseCode() == 200) {
                                        StringBuilder vsb = new StringBuilder();
                                        try (BufferedReader vbr = new BufferedReader(new InputStreamReader(vc.getInputStream(), StandardCharsets.UTF_8))) {
                                            String vl;
                                            while ((vl = vbr.readLine()) != null) vsb.append(vl);
                                        }
                                        JSONObject vj = new JSONObject(vsb.toString());
                                        String av = vj.optString("android", "").trim();
                                        if (!av.isEmpty()) latestVer = av;
                                    }
                                } catch (Exception ignored) {
                                } finally {
                                    if (vc != null) vc.disconnect();
                                }
                            }
                            break;
                        }
                    }
                }
                final String tag = latestVer;
                final String safeHtmlUrl = htmlUrl;
                if (tag.isEmpty()) return;
                if (compareSemver(tag, BuildConfig.VERSION_NAME) <= 0) return;
                if (tag.equals(prefs.getString("update_dismissed", ""))) return;

                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    new AlertDialog.Builder(this)
                            .setTitle("Aggiornamento disponibile")
                            .setMessage("È disponibile CombiBet " + tag + " (versione attuale: " + BuildConfig.VERSION_NAME + "). Vuoi scaricarla?")
                            .setPositiveButton("Scarica", (d, w) -> {
                                try {
                                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(safeHtmlUrl)));
                                } catch (Exception ignored) { }
                            })
                            .setNegativeButton("Più tardi", (d, w) ->
                                    prefs.edit().putString("update_dismissed", tag).apply())
                            .show();
                });
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    /** Funzioni native esposte alle sole pagine del sito CombiBet (window.CombiBetNative). */
    private final class NativeBridge {
        @JavascriptInterface
        public void setPullRefresh(boolean allowed) {
            if (!isTrustedPage()) return;
            pullRefreshAllowed = allowed;
            runOnUiThread(() -> {
                if (swipeRefresh != null) swipeRefresh.setEnabled(allowed);
            });
        }

        /** Apre una pagina CombiBet in Chrome (Custom Tab): serve per attivare gli avvisi push,
         *  che le WebView non supportano. Solo pagine del sito CombiBet. */
        @JavascriptInterface
        public void openExternal(String url) {
            if (!isTrustedPage()) return;
            if (url == null || url.length() > 2048) return;
            Uri uri = Uri.parse(url);
            if (!isAllowedHomePath(uri)) return;
            runOnUiThread(() -> openInBrowser(uri));
        }

        /** Condivide la card PNG della schedina con il menu nativo di Android (WhatsApp, Instagram, Telegram...). */
        @JavascriptInterface
        public void shareImage(String dataUrl, String fileName) {
            if (!isTrustedPage()) return;
            if (dataUrl == null || !dataUrl.startsWith("data:image/png;base64,") || dataUrl.length() > 12_000_000) return;
            final String name = sanitizeFileName(fileName, "combibet-schedina.png", ".png");
            if (!ioExecutor.isShutdown()) {
                ioExecutor.execute(() -> shareImageFile(dataUrl, name));
            }
        }

        /** Avvisi nativi: "granted" se l'app puo' mostrare notifiche, altrimenti "denied" o "default" (mai chiesto). */
        @JavascriptInterface
        public String pushStatus() {
            if (!isTrustedPage()) return "denied";
            return notifPermission();
        }

        /** Chiede il permesso (Android 13+) e poi restituisce il token FCM al sito con window.__cbNativePush({...}). */
        @JavascriptInterface
        public void enablePush() {
            if (!isTrustedPage()) return;
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    getSharedPreferences("combibet", MODE_PRIVATE).edit().putBoolean("notif_asked", true).apply();
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
                } else {
                    sendPushToken(false);
                }
            });
        }

        /** Token attuale senza chiedere nulla (per ricollegarlo all'account a ogni apertura). */
        @JavascriptInterface
        public void refreshPushToken() {
            if (!isTrustedPage()) return;
            runOnUiThread(() -> sendPushToken(true));
        }

        /** Apre le impostazioni di notifica di CombiBet (quando l'utente le ha bloccate). */
        @JavascriptInterface
        public void openNotifSettings() {
            if (!isTrustedPage()) return;
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent("android.settings.APP_NOTIFICATION_SETTINGS");
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        i.putExtra("android.provider.extra.APP_PACKAGE", getPackageName());
                    } else {
                        i.putExtra("app_package", getPackageName());
                        i.putExtra("app_uid", getApplicationInfo().uid);
                    }
                    startActivity(i);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Apri Impostazioni > App > CombiBet > Notifiche", Toast.LENGTH_LONG).show();
                }
            });
        }
    }

    private void drainPendingPushToken() {
        String pendingTok = getSharedPreferences("combibet", MODE_PRIVATE).getString("cb_fcm_pending", null);
        if (pendingTok != null && !pendingTok.isEmpty() && currentUrl != null && currentUrl.startsWith(HOME_URL)) {
            getSharedPreferences("combibet", MODE_PRIVATE).edit().remove("cb_fcm_pending").apply();
            pushToJs(true, pendingTok, "granted", true);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
            drainPendingPushToken();
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        ioExecutor.shutdownNow();
        if (webView != null) {
            webView.removeJavascriptInterface(JS_BRIDGE_NAME);
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) parent.removeView(webView);
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(new WebViewClient());
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE_CHOOSER) return;
        ValueCallback<Uri[]> cb = filePathCallback;
        filePathCallback = null;
        if (cb == null) return;
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            Uri single = data.getData();
            if (single != null) {
                results = new Uri[]{single};
            } else if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                ClipData clip = data.getClipData();
                results = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) {
                    results[i] = clip.getItemAt(i).getUri();
                }
            }
        }
        cb.onReceiveValue(results);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent == null || webView == null) return;
        String authUrl = authReturnUrl(intent);
        if (authUrl != null) {
            webView.loadUrl(authUrl);
            return;
        }
        String openUrl = openInAppUrl(intent);
        if (openUrl != null) {
            webView.loadUrl(openUrl);
            return;
        }
        String rawNid = intent.getStringExtra(PushService.EXTRA_URL);
        if (rawNid != null) {
            intent.removeExtra(PushService.EXTRA_URL);
            String nid = rawNid.matches("[0-9]{1,18}") ? rawNid : "1";
            if (currentUrl != null && currentUrl.startsWith(HOME_URL)) {
                String js = !"1".equals(nid)
                        ? "if(typeof openNotifById==='function'){openNotifById('" + nid + "');}else{location.href='" + HOME_URL + "?notif=" + nid + "';}"
                        : "if(typeof openNotifModal==='function'){if(typeof loadNotifications==='function'&&typeof ME!=='undefined'&&ME)loadNotifications();openNotifModal();}else{location.href='" + HOME_URL + "?notif=1';}";
                webView.evaluateJavascript(js, null);
            } else {
                webView.loadUrl(HOME_URL + "?notif=" + nid);
            }
        }
    }

    /** Link di avvio: login con Google, "apri nell'app" dal sito nel browser, oppure tocco su un avviso. */
    private static String startUrl(Intent intent) {
        String url = authReturnUrl(intent);
        if (url == null) url = openInAppUrl(intent);
        if (url == null && intent != null && intent.getStringExtra(PushService.EXTRA_URL) != null) {
            String nid = intent.getStringExtra(PushService.EXTRA_URL);
            intent.removeExtra(PushService.EXTRA_URL);
            // con il numero della notifica si apre direttamente il post o il commento
            url = HOME_URL + "?notif=" + (nid != null && nid.matches("[0-9]{1,18}") ? nid : "1");
        }
        return url;
    }

    private String notifPermission() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        boolean enabled = nm == null || nm.areNotificationsEnabled();
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            boolean asked = getSharedPreferences("combibet", MODE_PRIVATE).getBoolean("notif_asked", false);
            return asked && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) ? "denied" : "default";
        }
        return enabled ? "granted" : "denied";
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_NOTIF) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) sendPushToken(false);
        else pushToJs(false, null, "denied", false);
    }

    private void sendPushToken(boolean silent) {
        String perm = notifPermission();
        if (!"granted".equals(perm)) {
            pushToJs(false, null, perm, silent);
            return;
        }
        try {
            CombiBetApp.initFirebase(this);
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (task.isSuccessful() && task.getResult() != null) {
                    getSharedPreferences("combibet", MODE_PRIVATE).edit().remove("cb_fcm_pending").apply();
                    pushToJs(true, task.getResult(), "granted", silent);
                } else {
                    pushToJs(false, null, "error", silent);
                }
            });
        } catch (Exception e) {
            pushToJs(false, null, "error", silent);
        }
    }

    private void pushToJs(boolean ok, String token, String state, boolean silent) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", ok);
            o.put("token", token == null ? JSONObject.NULL : token);
            o.put("state", state);
            o.put("silent", silent);
            String js = "window.__cbNativePush && window.__cbNativePush(" + o + ")";
            runOnUiThread(() -> {
                if (webView != null && !isFinishing() && !isDestroyed() && isTrustedPage()) {
                    webView.evaluateJavascript(js, null);
                }
            });
        } catch (Exception ignored) {
        }
    }

    /** combibet://open?u=/schedine-demo/... (dal sito aperto nel browser) -> stessa pagina CombiBet dentro l'app. */
    private static String openInAppUrl(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        Uri data = intent.getData();
        if (!AUTH_SCHEME.equalsIgnoreCase(data.getScheme()) || !OPEN_HOST.equalsIgnoreCase(data.getHost())) return null;
        intent.setData(null);
        String u = data.getQueryParameter("u");
        if (u == null || u.length() > 2048 || !u.startsWith("/")) return HOME_URL;
        Uri target = Uri.parse("https://" + HOME_HOST + u);
        if (!isAllowedHomePath(target)) return HOME_URL;
        return target.toString();
    }

    /** combibet://auth-callback?code=... -> pagina CombiBet che completa il login (PKCE) dentro la WebView. */
    private static String authReturnUrl(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        Uri data = intent.getData();
        if (!AUTH_SCHEME.equalsIgnoreCase(data.getScheme()) || !AUTH_HOST.equalsIgnoreCase(data.getHost())) return null;
        intent.setData(null);
        Uri.Builder out = Uri.parse(HOME_URL).buildUpon();
        boolean any = false;
        Uri fragment = data.getEncodedFragment() != null ? Uri.parse("x://f?" + data.getEncodedFragment()) : null;
        for (String key : AUTH_PARAMS) {
            String value = data.getQueryParameter(key);
            if (value == null && fragment != null) value = fragment.getQueryParameter(key);
            if (value != null && value.length() <= 2048) {
                out.appendQueryParameter(key, value);
                any = true;
            }
        }
        return any ? out.build().toString() : HOME_URL;
    }

    private static String sanitizeFileName(String raw, String fallback, String ext) {
        String base = (raw == null || raw.isEmpty() ? fallback : raw)
                .replaceAll("[^A-Za-z0-9._-]", "_")
                .replaceAll("^\\.+", "");
        if (base.isEmpty()) base = fallback;
        if (!base.toLowerCase(Locale.ROOT).endsWith(ext)) {
            int maxStem = Math.max(1, 80 - ext.length());
            if (base.length() > maxStem) base = base.substring(0, maxStem);
            base = base + ext;
        } else if (base.length() > 80) {
            int maxStem = Math.max(1, 80 - ext.length());
            base = base.substring(0, maxStem) + ext;
        }
        return base;
    }

    private void shareImageFile(String dataUrl, String fileName) {
        try {
            byte[] bytes = Base64.decode(dataUrl.substring(dataUrl.indexOf(',') + 1), Base64.DEFAULT);
            File dir = new File(getCacheDir(), "shared");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("cartella non creata");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File out = new File(dir, fileName);
            String dirCanon = dir.getCanonicalPath();
            String outCanon = out.getCanonicalPath();
            if (!outCanon.startsWith(dirCanon + File.separator)) {
                throw new IOException("percorso file non valido");
            }
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(bytes);
            }
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", out);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                try {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("image/png");
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.putExtra(Intent.EXTRA_TEXT, "La mia schedina su CombiBet: " + HOME_URL);
                    send.setClipData(ClipData.newRawUri("Schedina CombiBet", uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(send, "Condividi la schedina");
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(chooser);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Impossibile condividere l'immagine", Toast.LENGTH_SHORT).show();
                }
            });
        } catch (Exception e) {
            runOnUiThread(() -> {
                if (!isFinishing() && !isDestroyed()) {
                    Toast.makeText(MainActivity.this, "Impossibile condividere l'immagine", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    private void openInBrowser(Uri uri) {
        try {
            new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, uri);
        } catch (ActivityNotFoundException e) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException e2) {
                Toast.makeText(this, "Nessun browser disponibile: installa Google Chrome", Toast.LENGTH_LONG).show();
            }
        }
    }

    /** Verifica schema https, host esatto e percorso normalizzato sotto prefix senza sequenze di traversal. */
    private static boolean hasAllowedPrefix(Uri u, String expectedHost, String prefix) {
        if (u == null) return false;
        String scheme = u.getScheme();
        String host = u.getHost();
        if (scheme == null || !scheme.equalsIgnoreCase("https")) return false;
        if (host == null || !host.equalsIgnoreCase(expectedHost)) return false;
        String rawUri = u.toString();
        int q = rawUri.indexOf('?');
        int h = rawUri.indexOf('#');
        int end = rawUri.length();
        if (q >= 0 && q < end) end = q;
        if (h >= 0 && h < end) end = h;
        String beforeQuery = rawUri.substring(0, end).toLowerCase(Locale.ROOT);
        if (beforeQuery.contains("\\") || beforeQuery.contains("%2e")
                || beforeQuery.contains("%2f") || beforeQuery.contains("..")) {
            return false;
        }
        String rawPath = u.getPath();
        if (rawPath == null || rawPath.isEmpty()) return false;
        String norm;
        try {
            norm = new URI(null, null, rawPath, null).normalize().getPath();
        } catch (URISyntaxException e) {
            return false;
        }
        if (norm == null) return false;
        return norm.equals(prefix) || norm.startsWith(prefix + "/");
    }

    /** Vero solo per pagine del sito CombiBet (https, host e prefisso normalizzato /schedine-demo). */
    private static boolean isAllowedHomePath(Uri u) {
        return hasAllowedPrefix(u, HOME_HOST, HOME_PREFIX);
    }

    /** Vero solo se nella WebView c'e' una pagina del sito CombiBet (https, host e percorso giusti). */
    private boolean isTrustedPage() {
        return isAllowedHomePath(Uri.parse(currentUrl == null ? "" : currentUrl));
    }

    private boolean handleUri(Uri uri) {
        if (uri == null) return true;
        if (isAllowedHomePath(uri)) {
            return false;
        }
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";

        // Google non consente il login dentro le WebView: lo apriamo nel browser (Custom Tab)
        // e torniamo nell'app tramite combibet://auth-callback.
        if (hasAllowedPrefix(uri, SUPABASE_HOST, "/auth/v1/authorize")) {
            openInBrowser(uri);
            return true;
        }
        if ("whatsapp".equals(scheme)
                || ("https".equals(scheme) && ("wa.me".equals(host) || "api.whatsapp.com".equals(host)))
                || hasAllowedPrefix(uri, GITHUB_HOST, GITHUB_REPO_PREFIX)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException e) {
                Toast.makeText(this, "App non installata per aprire questo link", Toast.LENGTH_SHORT).show();
            }
            return true;
        }
        return true;
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
