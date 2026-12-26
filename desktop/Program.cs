using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace CombiBetDesktop;

internal static class Program
{
    private const string HomeUrl = "https://bastoncodebro.github.io/schedine-demo/";
    private const string HomeHost = "bastoncodebro.github.io";
    private const string HomePrefix = "/schedine-demo";
    private const string GithubHost = "github.com";
    private const string GithubRepoPrefix = "/BastonCodeBro/schedine-demo";
    private const string SupabaseHost = "xhlhsiltxykujgsvewlj.supabase.co";
    private const string AuthScheme = "combibet";
    private const string AuthHost = "auth-callback";
    private const string OpenHost = "open";
    private const string MutexName = @"Local\CombiBetDesktop-SingleInstance";
    private static readonly SecurityIdentifier CurrentUserSid = WindowsIdentity.GetCurrent().User;
    private static readonly string PipeName = BuildPipeName();
    private static readonly string[] AuthParams = { "code", "error", "error_code", "error_description" };

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private static string BuildPipeName()
    {
        string sid = CurrentUserSid?.Value ?? Environment.UserName;
        return "CombiBetDesktop-Pipe-" + sid;
    }

    private static string GetAppVersion()
    {
        var v = typeof(Program).Assembly.GetName().Version;
        return v != null ? $"{v.Major}.{v.Minor}.{v.Build}" : "1.2.0";
    }

    [STAThread]
    private static void Main(string[] args)
    {
        string arg = args.Length > 0 ? args[0] : null;
        using var mutex = new Mutex(true, MutexName, out bool isFirstInstance);
        if (!isFirstInstance)
        {
            // CombiBet è già aperto: gli passiamo il ritorno dal login Google / deep link (o lo portiamo in primo piano).
            SendToRunningInstance(arg ?? "activate");
            return;
        }

        RegisterUrlScheme();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new MainForm(ResolveLaunchUrl(arg) ?? HomeUrl));
    }

    /// <summary>Risolve combibet://auth-callback?... oppure combibet://open?u=/schedine-demo/...</summary>
    private static string ResolveLaunchUrl(string raw) => AuthReturnUrl(raw) ?? OpenInAppUrl(raw);

    /// <summary>combibet://auth-callback?code=... -> pagina CombiBet che completa il login (PKCE) nella WebView.</summary>
    private static string AuthReturnUrl(string raw)
    {
        if (string.IsNullOrEmpty(raw) || raw.Length > 8192) return null;
        if (!Uri.TryCreate(raw, UriKind.Absolute, out var uri)) return null;
        if (!uri.Scheme.Equals(AuthScheme, StringComparison.OrdinalIgnoreCase)
            || !uri.Host.Equals(AuthHost, StringComparison.OrdinalIgnoreCase)) return null;

        var found = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var part in (uri.Query.TrimStart('?') + "&" + uri.Fragment.TrimStart('#')).Split('&'))
        {
            int eq = part.IndexOf('=');
            if (eq <= 0) continue;
            string key = part.Substring(0, eq);
            if (Array.IndexOf(AuthParams, key) < 0 || found.ContainsKey(key)) continue;
            string value;
            try
            {
                value = Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' '));
            }
            catch (UriFormatException)
            {
                continue;
            }
            if (value.Length <= 2048) found[key] = value;
        }
        if (found.Count == 0) return HomeUrl;

        var sb = new StringBuilder(HomeUrl).Append('?');
        bool first = true;
        foreach (var kv in found)
        {
            if (!first) sb.Append('&');
            sb.Append(kv.Key).Append('=').Append(Uri.EscapeDataString(kv.Value));
            first = false;
        }
        return sb.ToString();
    }

    /// <summary>combibet://open?u=/schedine-demo/... -> apre la stessa pagina CombiBet dentro l'app.</summary>
    private static string OpenInAppUrl(string raw)
    {
        if (string.IsNullOrEmpty(raw) || raw.Length > 8192) return null;
        if (!Uri.TryCreate(raw, UriKind.Absolute, out var uri)) return null;
        if (!uri.Scheme.Equals(AuthScheme, StringComparison.OrdinalIgnoreCase)
            || !uri.Host.Equals(OpenHost, StringComparison.OrdinalIgnoreCase)) return null;

        string targetRel = null;
        foreach (var part in uri.Query.TrimStart('?').Split('&'))
        {
            int eq = part.IndexOf('=');
            if (eq <= 0) continue;
            if (!part.Substring(0, eq).Equals("u", StringComparison.Ordinal)) continue;
            try
            {
                targetRel = Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' '));
            }
            catch (UriFormatException)
            {
                return HomeUrl;
            }
            break;
        }
        if (string.IsNullOrEmpty(targetRel) || targetRel.Length > 2048 || !targetRel.StartsWith("/", StringComparison.Ordinal))
        {
            return HomeUrl;
        }
        if (!Uri.TryCreate("https://" + HomeHost + targetRel, UriKind.Absolute, out var target)) return HomeUrl;
        return HasAllowedPrefix(target, HomeHost, HomePrefix, ignoreCasePath: true) ? target.AbsoluteUri : HomeUrl;
    }

    /// <summary>Registra combibet:// per l'utente corrente solo se non punta già a un'installazione valida.</summary>
    private static void RegisterUrlScheme()
    {
        try
        {
            string exe = Application.ExecutablePath;
            using (var existingCmd = Registry.CurrentUser.OpenSubKey(@"Software\Classes\" + AuthScheme + @"\shell\open\command"))
            {
                if (existingCmd?.GetValue("") is string current && !string.IsNullOrWhiteSpace(current))
                {
                    string registeredExe = ExtractRegisteredExePath(current);
                    if (!string.IsNullOrEmpty(registeredExe) && File.Exists(registeredExe)
                        && string.Equals(Path.GetFullPath(registeredExe), Path.GetFullPath(exe), StringComparison.OrdinalIgnoreCase))
                    {
                        return;
                    }
                }
            }

            using var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + AuthScheme);
            if (key == null) return;
            key.SetValue("", "URL:CombiBet");
            key.SetValue("URL Protocol", "");
            using (var icon = key.CreateSubKey("DefaultIcon")) icon?.SetValue("", "\"" + exe + "\",0");
            using (var cmd = key.CreateSubKey(@"shell\open\command")) cmd?.SetValue("", "\"" + exe + "\" \"%1\"");
        }
        catch
        {
            // Senza registrazione il login con email resta comunque disponibile
        }
    }

    private static string ExtractRegisteredExePath(string command)
    {
        string trimmed = command.Trim();
        if (trimmed.StartsWith("\"", StringComparison.Ordinal))
        {
            int end = trimmed.IndexOf('"', 1);
            return end > 1 ? trimmed.Substring(1, end - 1) : null;
        }
        int space = trimmed.IndexOf(' ');
        return space > 0 ? trimmed.Substring(0, space) : trimmed;
    }

    private static void SendToRunningInstance(string message)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            client.Connect(3000);
            byte[] bytes = Encoding.UTF8.GetBytes(message);
            client.Write(bytes, 0, bytes.Length);
            client.Flush();
        }
        catch
        {
            // Istanza principale non raggiungibile
        }
    }

    /// <summary>Verifica schema https, host esatto e percorso normalizzato sotto prefix senza traversal.</summary>
    private static bool HasAllowedPrefix(Uri uri, string expectedHost, string prefix, bool ignoreCasePath)
    {
        if (uri == null) return false;
        if (!uri.Scheme.Equals(Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)) return false;
        if (!uri.Host.Equals(expectedHost, StringComparison.OrdinalIgnoreCase)) return false;

        string raw = uri.OriginalString ?? uri.AbsoluteUri;
        int end = raw.Length;
        int q = raw.IndexOf('?');
        int h = raw.IndexOf('#');
        if (q >= 0 && q < end) end = q;
        if (h >= 0 && h < end) end = h;
        string beforeQuery = raw.Substring(0, end);
        if (beforeQuery.IndexOf('\\') >= 0
            || beforeQuery.IndexOf("..", StringComparison.Ordinal) >= 0
            || beforeQuery.IndexOf("%2e", StringComparison.OrdinalIgnoreCase) >= 0
            || beforeQuery.IndexOf("%2f", StringComparison.OrdinalIgnoreCase) >= 0)
        {
            return false;
        }

        string path = uri.AbsolutePath;
        if (string.IsNullOrEmpty(path)) return false;
        var cmp = ignoreCasePath ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        return path.Equals(prefix, cmp) || path.StartsWith(prefix + "/", cmp);
    }

    private sealed class MainForm : Form
    {
        private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
        private readonly string _startUrl;
        private string _pendingUrl;
        private bool _showingOffline;

        private static readonly string OfflineHtml =
            "<!doctype html><html lang='it'><head><meta charset='utf-8'>"
            + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;"
            + "background:#f4f5f7;color:#11141a;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}"
            + "a{display:inline-block;margin-top:14px;padding:10px 20px;border-radius:999px;"
            + "background:#11141a;color:#fff;text-decoration:none;font-weight:700}"
            + "@media(prefers-color-scheme:dark){body{background:#0e1116;color:#eceff4}a{background:#047857}}</style></head>"
            + "<body><div><h2>Connessione assente</h2>"
            + "<p>Impossibile caricare CombiBet. Controlla la rete e riprova.</p>"
            + "<a href='" + HomeUrl + "'>Riprova</a></div></body></html>";

        public MainForm(string startUrl)
        {
            _startUrl = startUrl;
            Text = "CombiBet";
            Width = 1280;
            Height = 840;
            MinimumSize = new Size(420, 640);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(244, 245, 247);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                // Ignora se icona non disponibile
            }

            Controls.Add(_webView);
            Load += async (_, _) =>
            {
                await InitWebViewAsync();
                _ = CheckForUpdatesAsync();
            };
            StartPipeServer();
        }

        private static int CompareSemver(string a, string b)
        {
            var pa = Regex.Split((a ?? "").TrimStart('v', 'V'), "[^0-9]+");
            var pb = Regex.Split((b ?? "").TrimStart('v', 'V'), "[^0-9]+");
            int n = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < n; i++)
            {
                int va = (i < pa.Length && int.TryParse(pa[i], out var xa)) ? xa : 0;
                int vb = (i < pb.Length && int.TryParse(pb[i], out var xb)) ? xb : 0;
                if (va != vb) return va.CompareTo(vb);
            }
            return 0;
        }

        private async Task CheckForUpdatesAsync()
        {
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CombiBet");
                Directory.CreateDirectory(dir);
                string stampFile = Path.Combine(dir, "update_check.txt");
                if (File.Exists(stampFile))
                {
                    var age = DateTime.UtcNow - File.GetLastWriteTimeUtc(stampFile);
                    if (age.TotalHours < 24) return;
                }

                using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
                http.DefaultRequestHeaders.UserAgent.ParseAdd($"CombiBetDesktop/{GetAppVersion()}");
                http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
                using var resp = await http.GetAsync("https://api.github.com/repos/BastonCodeBro/schedine-demo/releases/latest");
                if (!resp.IsSuccessStatusCode) return;

                string body = await resp.Content.ReadAsStringAsync();
                File.WriteAllText(stampFile, DateTime.UtcNow.ToString("O"));
                if (!(new JavaScriptSerializer().DeserializeObject(body) is Dictionary<string, object> rel)) return;
                string tag = (rel.TryGetValue("tag_name", out var tEl) ? tEl as string ?? "" : "").Trim();
                string htmlUrl = (rel.TryGetValue("html_url", out var uEl) ? uEl as string : null)
                    ?? "https://github.com/BastonCodeBro/schedine-demo/releases/latest";
                if (rel.TryGetValue("assets", out var aObj) && aObj is object[] assets)
                {
                    foreach (var item in assets)
                    {
                        if (item is Dictionary<string, object> a
                            && a.TryGetValue("name", out var nEl) && string.Equals(nEl as string, "versions.json", StringComparison.Ordinal)
                            && a.TryGetValue("browser_download_url", out var dlEl) && dlEl is string vUrl
                            && Uri.TryCreate(vUrl, UriKind.Absolute, out var vUri)
                            && HasAllowedPrefix(vUri, GithubHost, GithubRepoPrefix, ignoreCasePath: true))
                        {
                            try
                            {
                                string vBody = await http.GetStringAsync(vUri);
                                if (new JavaScriptSerializer().DeserializeObject(vBody) is Dictionary<string, object> vj
                                    && vj.TryGetValue("windows", out var wv) && wv is string ws && !string.IsNullOrWhiteSpace(ws))
                                {
                                    tag = ws.Trim();
                                }
                            }
                            catch { }
                            break;
                        }
                    }
                }
                if (string.IsNullOrEmpty(tag) || CompareSemver(tag, GetAppVersion()) <= 0) return;

                if (IsDisposed || !IsHandleCreated) return;
                BeginInvoke(new Action(() =>
                {
                    if (IsDisposed) return;
                    var res = MessageBox.Show(
                        this,
                        $"È disponibile CombiBet {tag} (versione attuale: {GetAppVersion()}).\nVuoi aprire la pagina di download?",
                        "Aggiornamento disponibile",
                        MessageBoxButtons.YesNo,
                        MessageBoxIcon.Information);
                    if (res == DialogResult.Yes
                        && Uri.TryCreate(htmlUrl, UriKind.Absolute, out var safeUri)
                        && IsAllowedExternal(safeUri))
                    {
                        OpenExternal(safeUri);
                    }
                }));
            }
            catch { }
        }

        private void StartPipeServer()
        {
            var thread = new Thread(() =>
            {
                var pipeSecurity = new PipeSecurity();
                if (CurrentUserSid != null)
                {
                    pipeSecurity.AddAccessRule(new PipeAccessRule(
                        CurrentUserSid,
                        PipeAccessRights.FullControl,
                        AccessControlType.Allow));
                }

                while (!IsDisposed)
                {
                    try
                    {
                        using var server = new NamedPipeServerStream(
                            PipeName,
                            PipeDirection.In,
                            1,
                            PipeTransmissionMode.Byte,
                            PipeOptions.Asynchronous,
                            4096,
                            4096,
                            pipeSecurity);
                        server.WaitForConnection();

                        using var ms = new MemoryStream();
                        var buf = new byte[4096];
                        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                        using var cancelReg = cts.Token.Register(() =>
                        {
                            try { server.Dispose(); } catch { }
                        });

                        while (ms.Length < 16384)
                        {
                            int n = server.ReadAsync(buf, 0, buf.Length, cts.Token).GetAwaiter().GetResult();
                            if (n <= 0) break;
                            ms.Write(buf, 0, n);
                        }

                        string message = Encoding.UTF8.GetString(ms.ToArray());
                        if (IsHandleCreated && !IsDisposed) BeginInvoke(new Action(() => HandleExternalMessage(message)));
                    }
                    catch
                    {
                        Thread.Sleep(500);
                    }
                }
            })
            { IsBackground = true, Name = "CombiBetPipe" };
            thread.Start();
        }

        private void HandleExternalMessage(string message)
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            BringToFront();
            string url = ResolveLaunchUrl(message);
            if (url != null)
            {
                if (_webView.CoreWebView2 != null) _webView.CoreWebView2.Navigate(url);
                else _pendingUrl = url;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                using var pKey = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
                int isLight = pKey?.GetValue("AppsUseLightTheme") is int lv ? lv : 1;
                int dark = isLight == 0 ? 1 : 0;
                DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
            }
            catch
            {
                // Ignora su versioni Windows precedenti
            }
        }

        private async Task InitWebViewAsync()
        {
            try
            {
                string userData = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "CombiBet",
                    "WebView2Data"
                );
                Directory.CreateDirectory(userData);
                var env = await CoreWebView2Environment.CreateAsync(null, userData);
                await _webView.EnsureCoreWebView2Async(env);

                var core = _webView.CoreWebView2;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsWebMessageEnabled = false;
                core.Settings.AreHostObjectsAllowed = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.UserAgent = core.Settings.UserAgent + " CombiBetDesktop/" + GetAppVersion();

                core.NavigationStarting += (_, args) =>
                {
                    if (_showingOffline
                        && (args.Uri.Equals("about:blank", StringComparison.OrdinalIgnoreCase)
                            || args.Uri.StartsWith("data:text/html", StringComparison.OrdinalIgnoreCase)))
                    {
                        return;
                    }
                    _showingOffline = false;
                    if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri))
                    {
                        args.Cancel = true;
                        return;
                    }
                    if (IsAllowedInApp(uri)) return;
                    args.Cancel = true;
                    // Google non consente il login dentro le WebView: si apre nel browser predefinito
                    // e si torna qui tramite combibet://auth-callback.
                    if (IsOAuthStart(uri) || IsAllowedExternal(uri))
                    {
                        OpenExternal(uri);
                    }
                };

                core.FrameNavigationStarting += (_, args) =>
                {
                    if (args.Uri.Equals("about:blank", StringComparison.OrdinalIgnoreCase)) return;
                    if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri) || !IsAllowedInApp(uri))
                    {
                        args.Cancel = true;
                    }
                };

                core.PermissionRequested += (_, args) =>
                {
                    if ((args.PermissionKind == CoreWebView2PermissionKind.Microphone
                            || args.PermissionKind == CoreWebView2PermissionKind.Notifications)
                        && Uri.TryCreate(args.Uri, UriKind.Absolute, out var pu)
                        && IsAllowedInApp(pu))
                    {
                        args.State = CoreWebView2PermissionState.Default;
                    }
                    else
                    {
                        args.State = CoreWebView2PermissionState.Deny;
                    }
                };

                core.NewWindowRequested += (_, args) =>
                {
                    args.Handled = true;
                    if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri)) return;
                    if (IsAllowedInApp(uri))
                    {
                        core.Navigate(uri.AbsoluteUri);
                    }
                    else if (IsOAuthStart(uri) || IsAllowedExternal(uri))
                    {
                        OpenExternal(uri);
                    }
                };

                core.NavigationCompleted += (_, args) =>
                {
                    if (!args.IsSuccess
                        && !_showingOffline
                        && args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    {
                        _showingOffline = true;
                        core.NavigateToString(OfflineHtml);
                    }
                };

                string initialUrl = _pendingUrl ?? _startUrl;
                _pendingUrl = null;
                _webView.Source = new Uri(initialUrl);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                var res = MessageBox.Show(
                    "Microsoft Edge WebView2 Runtime non è installato su questo PC.\nVuoi aprire CombiBet direttamente nel browser?",
                    "CombiBet",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Information
                );
                if (res == DialogResult.Yes)
                {
                    OpenExternal(new Uri(HomeUrl));
                }
                Close();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Impossibile avviare CombiBet: " + ex.Message,
                    "CombiBet",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                Close();
            }
        }

        private static bool IsAllowedInApp(Uri uri) =>
            HasAllowedPrefix(uri, HomeHost, HomePrefix, ignoreCasePath: true);

        private static bool IsOAuthStart(Uri uri) =>
            HasAllowedPrefix(uri, SupabaseHost, "/auth/v1/authorize", ignoreCasePath: false);

        private static bool IsAllowedExternal(Uri uri)
        {
            if (uri == null) return false;
            if (uri.Scheme.Equals("whatsapp", StringComparison.OrdinalIgnoreCase))
            {
                return uri.Host.Equals("send", StringComparison.OrdinalIgnoreCase);
            }
            if (!uri.Scheme.Equals(Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)) return false;
            if (uri.Host.Equals("wa.me", StringComparison.OrdinalIgnoreCase)) return true;
            if (uri.Host.Equals("api.whatsapp.com", StringComparison.OrdinalIgnoreCase)) return true;
            if (HasAllowedPrefix(uri, GithubHost, GithubRepoPrefix, ignoreCasePath: true)) return true;
            return IsAllowedInApp(uri);
        }

        private static void OpenExternal(Uri uri)
        {
            if (uri == null) return;
            string raw = uri.AbsoluteUri;
            if (string.IsNullOrEmpty(raw) || raw.Length > 4096) return;
            bool allowedScheme = uri.Scheme.Equals(Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
                || (uri.Scheme.Equals("whatsapp", StringComparison.OrdinalIgnoreCase)
                    && uri.Host.Equals("send", StringComparison.OrdinalIgnoreCase));
            if (!allowedScheme) return;
            try
            {
                Process.Start(new ProcessStartInfo(raw) { UseShellExecute = true });
            }
            catch
            {
                // Ignora errore apertura link esterno
            }
        }
    }
}
