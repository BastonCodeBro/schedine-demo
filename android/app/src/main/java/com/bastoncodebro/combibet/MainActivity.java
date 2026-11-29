package com.bastoncodebro.combibet;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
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
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

public class MainActivity extends Activity {
    private static final String HOME_URL = "https://bastoncodebro.github.io/schedine-demo/";
    private static final String HOME_HOST = "bastoncodebro.github.io";
    private static final String HOME_PREFIX = "/schedine-demo";
    private static final String SUPABASE_HOST = "xhlhsiltxykujgsvewlj.supabase.co";
    private static final String AUTH_SCHEME = "combibet";
    private static final String AUTH_HOST = "auth-callback";
    private static final String OPEN_HOST = "open";
    private static final String[] AUTH_PARAMS = {"code", "error", "error_code", "error_description"};

    private WebView webView;
    private SwipeRefreshLayout swipeRefresh;
    private volatile boolean pullRefreshAllowed = true;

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
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(true);
        settings.setUserAgentString(settings.getUserAgentString() + " CombiBetApp/1.0");

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUri(request.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                swipeRefresh.setRefreshing(false);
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
                            + "background:#11141a;color:#fff;text-decoration:none;font-weight:700}</style></head>"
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
                    handleUri(Uri.parse(extra));
                }
                return false;
            }
        });

        swipeRefresh.setOnRefreshListener(() -> webView.reload());
        // il sito avvisa quando c'e' una finestra aperta: li' il trascinamento scorre la finestra, non ricarica
        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void setPullRefresh(boolean allowed) {
                pullRefreshAllowed = allowed;
                runOnUiThread(() -> swipeRefresh.setEnabled(allowed));
            }

            /** Apre una pagina CombiBet in Chrome (Custom Tab): serve per attivare gli avvisi push,
             *  che le WebView non supportano. Solo pagine del sito CombiBet. */
            @JavascriptInterface
            public void openExternal(String url) {
                if (url == null || url.length() > 2048) return;
                Uri uri = Uri.parse(url);
                String path = uri.getPath() != null ? uri.getPath() : "";
                if (!"https".equals(uri.getScheme()) || !HOME_HOST.equals(uri.getHost()) || !path.startsWith(HOME_PREFIX)) return;
                runOnUiThread(() -> openInBrowser(uri));
            }
        }, "CombiBetNative");
        swipeRefresh.setOnChildScrollUpCallback((parent, child) -> !pullRefreshAllowed || webView.getScrollY() > 0);
        swipeRefresh.addView(webView);
        setContentView(swipeRefresh);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new OnBackInvokedCallback() {
                        @Override
                        public void onBackInvoked() {
                            if (webView.canGoBack()) {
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
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String authUrl = startUrl(intent);
        if (authUrl != null && webView != null) {
            webView.loadUrl(authUrl);
        }
    }

    /** Link di avvio: login con Google oppure "apri nell'app" dal sito nel browser. */
    private static String startUrl(Intent intent) {
        String url = authReturnUrl(intent);
        return url != null ? url : openInAppUrl(intent);
    }

    /** combibet://open?u=/schedine-demo/... (dal sito aperto nel browser) -> stessa pagina CombiBet dentro l'app. */
    private static String openInAppUrl(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        Uri data = intent.getData();
        if (!AUTH_SCHEME.equals(data.getScheme()) || !OPEN_HOST.equals(data.getHost())) return null;
        String u = data.getQueryParameter("u");
        if (u == null || !u.startsWith(HOME_PREFIX + "/") || u.length() > 2048) return HOME_URL;
        Uri target = Uri.parse("https://" + HOME_HOST + u);
        String path = target.getPath() != null ? target.getPath() : "";
        if (!HOME_HOST.equals(target.getHost()) || !path.startsWith(HOME_PREFIX + "/")) return HOME_URL;
        return target.toString();
    }

    /** combibet://auth-callback?code=... -> pagina CombiBet che completa il login (PKCE) dentro la WebView. */
    private static String authReturnUrl(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        Uri data = intent.getData();
        if (!AUTH_SCHEME.equals(data.getScheme()) || !AUTH_HOST.equals(data.getHost())) return null;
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

    private boolean handleUri(Uri uri) {
        if (uri == null) return true;
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
        String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
        String path = uri.getPath() != null ? uri.getPath() : "";

        if ("https".equals(scheme) && HOME_HOST.equals(host) && path.startsWith(HOME_PREFIX)) {
            return false;
        }
        // Google non consente il login dentro le WebView: lo apriamo nel browser (Custom Tab)
        // e torniamo nell'app tramite combibet://auth-callback.
        if ("https".equals(scheme) && SUPABASE_HOST.equals(host) && path.startsWith("/auth/v1/authorize")) {
            openInBrowser(uri);
            return true;
        }
        if ("whatsapp".equals(scheme)
                || ("https".equals(scheme) && ("wa.me".equals(host) || "api.whatsapp.com".equals(host)))
                || ("https".equals(scheme) && "github.com".equals(host) && path.startsWith("/BastonCodeBro/schedine-demo"))) {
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
        webView.saveState(outState);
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
