package com.bastoncodebro.combibet.admin;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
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
import java.nio.charset.StandardCharsets;

/** CombiBet Admin: la dashboard di amministrazione (admin.html) in una WebView a tutto schermo. */
public class MainActivity extends Activity {
    private static final String HOME_URL = "https://bastoncodebro.github.io/schedine-demo/admin.html";
    private static final String HOME_HOST = "bastoncodebro.github.io";
    private static final String HOME_PREFIX = "/schedine-demo";
    private static final String SUPABASE_HOST = "xhlhsiltxykujgsvewlj.supabase.co";
    private static final String AUTH_SCHEME = "combibetadmin";
    private static final String AUTH_HOST = "auth-callback";
    private static final String[] AUTH_PARAMS = {"code", "error", "error_code", "error_description"};

    private WebView webView;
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
        settings.setUserAgentString(settings.getUserAgentString() + " CombiBetAdmin/1.0");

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
                    if (isOurPage(uri)) webView.loadUrl(extra);
                    else openOutside(uri);
                }
                return false;
            }
        });

        webView.addJavascriptInterface(new AdminBridge(), "CombiBetAdminNative");
        setContentView(webView);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new OnBackInvokedCallback() {
                        @Override
                        public void onBackInvoked() {
                            if (webView.canGoBack()) webView.goBack();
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
    public class AdminBridge {
        /** Salva un file di testo (l'esportazione CSV degli iscritti) nella cartella Download. */
        @JavascriptInterface
        public void saveFile(String fileName, String text) {
            if (!isTrustedPage() || text == null || text.length() > 20_000_000) return;
            String safe = (fileName == null ? "combibet.csv" : fileName).replaceAll("[^A-Za-z0-9._-]", "_");
            if (!safe.endsWith(".csv")) safe += ".csv";
            final String name = safe;
            runOnUiThread(() -> saveCsv(name, text));
        }

        @JavascriptInterface
        public String version() {
            return "1.0.0";
        }
    }

    private void saveCsv(String name, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                v.put(MediaStore.Downloads.MIME_TYPE, "text/csv");
                v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new IOException("file non creato");
                try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                    if (os == null) throw new IOException("file non aperto");
                    os.write(bytes);
                }
                Toast.makeText(this, "Salvato in Download: " + name, Toast.LENGTH_LONG).show();
                return;
            } catch (Exception ignored) {
                // si ripiega sulla condivisione
            }
        }
        try {
            File dir = new File(getCacheDir(), "shared");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("cartella non creata");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File out = new File(dir, name);
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(bytes);
            }
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", out);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/csv");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Salva o condividi il file");
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(chooser);
        } catch (Exception e) {
            Toast.makeText(this, "Impossibile salvare il file", Toast.LENGTH_SHORT).show();
        }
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
        if (!AUTH_SCHEME.equals(data.getScheme()) || !AUTH_HOST.equals(data.getHost())) return null;
        Uri.Builder out = Uri.parse(HOME_URL).buildUpon();
        boolean any = false;
        for (String key : AUTH_PARAMS) {
            String value = data.getQueryParameter(key);
            if (value != null && value.length() <= 2048) {
                out.appendQueryParameter(key, value);
                any = true;
            }
        }
        return any ? out.build().toString() : HOME_URL;
    }

    private static boolean isOurPage(Uri u) {
        if (u == null) return false;
        String path = u.getPath() != null ? u.getPath() : "";
        return "https".equals(u.getScheme()) && HOME_HOST.equals(u.getHost()) && path.startsWith(HOME_PREFIX);
    }

    private boolean isTrustedPage() {
        return isOurPage(Uri.parse(currentUrl == null ? "" : currentUrl));
    }

    private boolean handleUri(Uri uri) {
        if (uri == null) return true;
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
        String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
        String path = uri.getPath() != null ? uri.getPath() : "";
        if (isOurPage(uri)) return false;
        // Google non consente il login dentro le WebView: si apre nel browser (Custom Tab)
        // e si torna nell'app con combibetadmin://auth-callback.
        if ("https".equals(scheme) && SUPABASE_HOST.equals(host) && path.startsWith("/auth/v1/authorize")) {
            openInCustomTab(uri);
            return true;
        }
        if ("https".equals(scheme)) openOutside(uri);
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
        if (uri == null || !"https".equals(uri.getScheme())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Nessun browser disponibile: installa Google Chrome", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }
}
