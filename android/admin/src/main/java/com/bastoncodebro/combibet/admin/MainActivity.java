package com.bastoncodebro.combibet.admin;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.provider.MediaStore;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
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

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** CombiBet Admin: la dashboard di amministrazione (admin.html) in una WebView a tutto schermo. */
public class MainActivity extends Activity {
    private static final String HOME_URL = "https://bastoncodebro.github.io/schedine-demo/admin.html";
    private static final String HOME_HOST = "bastoncodebro.github.io";
    private static final String HOME_PREFIX = "/schedine-demo";
    private static final String SUPABASE_HOST = "xhlhsiltxykujgsvewlj.supabase.co";
    private static final String AUTH_SCHEME = "combibetadmin";
    private static final String AUTH_HOST = "auth-callback";
    private static final String JS_BRIDGE_NAME = "CombiBetAdminNative";
    private static final String[] AUTH_PARAMS = {"code", "error", "error_code", "error_description"};

    private WebView webView;
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    /** Pagina aperta nella WebView: il ponte risponde solo alle pagine del sito CombiBet. */
    private volatile String currentUrl = HOME_URL;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(true);
        settings.setUserAgentString(settings.getUserAgentString() + " CombiBetAdmin/" + BuildConfig.VERSION_NAME);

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
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    String html = "<!doctype html><html lang='it'><head><meta charset='utf-8'>"
                            + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                            + "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;"
                            + "background:#f4f5f7;color:#11141a;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}"
                            + "@media(prefers-color-scheme:dark){body{background:#0e1116;color:#eceff4}}"
                            + "a{display:inline-block;margin-top:14px;padding:10px 20px;border-radius:999px;"
                            + "background:#047857;color:#fff;text-decoration:none;font-weight:700}</style></head>"
                            + "<body><div><h2>Connessione assente</h2>"
                            + "<p>Impossibile caricare la dashboard. Controlla la rete e riprova.</p>"
                            + "<a href='" + HOME_URL + "'>Riprova</a></div></body></html>";
                    view.loadDataWithBaseURL(HOME_URL, html, "text/html", "utf-8", null);
                }
            }
        });

        // Con un WebChromeClient la WebView mostra i dialoghi alert/confirm/prompt usati dalla dashboard.
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView.HitTestResult res = view.getHitTestResult();
                String extra = res != null ? res.getExtra() : null;
                if (extra != null) {
                    Uri uri = Uri.parse(extra);
                    if (isAllowedHomePath(uri) && webView != null) webView.loadUrl(extra);
                    else openOutside(uri);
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
                        if (uri != null) {
                            if (isAllowedHomePath(uri) && webView != null) webView.loadUrl(uri.toString());
                            else openOutside(uri);
                        }
                        v.destroy();
                        return true;
                    }

                    @Override
                    public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) {
                        if (url != null && !"about:blank".equals(url)) {
                            Uri uri = Uri.parse(url);
                            if (isAllowedHomePath(uri) && webView != null) webView.loadUrl(url);
                            else openOutside(uri);
                            v.stopLoading();
                            v.destroy();
                        }
                    }
                });
                ((WebView.WebViewTransport) resultMsg.obj).setWebView(tmp);
                resultMsg.sendToTarget();
                return true;
            }
        });

        webView.addJavascriptInterface(new AdminBridge(), JS_BRIDGE_NAME);
        setContentView(webView);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new OnBackInvokedCallback() {
                        @Override
                        public void onBackInvoked() {
                            if (webView != null && webView.canGoBack()) webView.goBack();
                            else finish();
                        }
                    });
        }

        String authUrl = authReturnUrl(getIntent());
        if (authUrl != null) {
            webView.loadUrl(authUrl);
        } else if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(HOME_URL);
        }
    }

    /** Funzioni native chiamate dalla dashboard (window.CombiBetAdminNative). */
    public final class AdminBridge {
        /** Salva un file di testo (l'esportazione CSV degli iscritti) nella cartella Download. */
        @JavascriptInterface
        public void saveFile(String fileName, String text) {
            if (!isTrustedPage() || text == null || text.length() > 20_000_000) return;
            final String name = sanitizeFileName(fileName, "combibet.csv", ".csv");
            if (!ioExecutor.isShutdown()) {
                ioExecutor.execute(() -> saveCsv(name, text));
            }
        }

        @JavascriptInterface
        public String version() {
            if (!isTrustedPage()) return "";
            return BuildConfig.VERSION_NAME;
        }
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

    private void saveCsv(String name, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            Uri uri = null;
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                v.put(MediaStore.Downloads.MIME_TYPE, "text/csv");
                v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new IOException("file non creato");
                try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                    if (os == null) throw new IOException("file non aperto");
                    os.write(bytes);
                }
                runOnUiThread(() -> {
                    if (!isFinishing() && !isDestroyed()) {
                        Toast.makeText(MainActivity.this, "Salvato in Download: " + name, Toast.LENGTH_LONG).show();
                    }
                });
                return;
            } catch (Exception ignored) {
                if (uri != null) {
                    try {
                        getContentResolver().delete(uri, null, null);
                    } catch (Exception ignored2) {
                    }
                }
                // si ripiega sulla condivisione
            }
        }
        try {
            File dir = new File(getCacheDir(), "shared");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("cartella non creata");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File out = new File(dir, name);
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
                    send.setType("text/csv");
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.setClipData(ClipData.newRawUri("Esportazione CombiBet", uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(send, "Salva o condividi il file");
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(chooser);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Impossibile salvare il file", Toast.LENGTH_SHORT).show();
                }
            });
        } catch (Exception e) {
            runOnUiThread(() -> {
                if (!isFinishing() && !isDestroyed()) {
                    Toast.makeText(MainActivity.this, "Impossibile salvare il file", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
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
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String authUrl = authReturnUrl(intent);
        if (authUrl != null && webView != null) webView.loadUrl(authUrl);
    }

    /** combibetadmin://auth-callback?code=... -> la dashboard completa il login con Google (PKCE) nella WebView. */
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

    private static boolean isAllowedHomePath(Uri u) {
        return hasAllowedPrefix(u, HOME_HOST, HOME_PREFIX);
    }

    private boolean isTrustedPage() {
        return isAllowedHomePath(Uri.parse(currentUrl == null ? "" : currentUrl));
    }

    private boolean handleUri(Uri uri) {
        if (uri == null) return true;
        if (isAllowedHomePath(uri)) return false;
        // Google non consente il login dentro le WebView: si apre nel browser (Custom Tab)
        // e si torna nell'app con combibetadmin://auth-callback.
        if (hasAllowedPrefix(uri, SUPABASE_HOST, "/auth/v1/authorize")) {
            openInCustomTab(uri);
            return true;
        }
        if ("https".equalsIgnoreCase(uri.getScheme())) openOutside(uri);
        return true;
    }

    private void openInCustomTab(Uri uri) {
        try {
            new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, uri);
        } catch (ActivityNotFoundException e) {
            openOutside(uri);
        }
    }

    private void openOutside(Uri uri) {
        if (uri == null || !"https".equalsIgnoreCase(uri.getScheme())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Nessun browser disponibile: installa Google Chrome", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }
}
