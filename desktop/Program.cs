using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace CombiBetDesktop;

internal static class Program
{
    private const string HomeUrl = "https://bastoncodebro.github.io/schedine-demo/";
    private const string SupabaseHost = "xhlhsiltxykujgsvewlj.supabase.co";
    private const string AuthScheme = "combibet";
    private const string AuthHost = "auth-callback";
    private const string MutexName = @"Local\CombiBetDesktop-SingleInstance";
    private const string PipeName = "CombiBetDesktop-Pipe";
    private static readonly string[] AuthParams = { "code", "error", "error_code", "error_description" };

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [STAThread]
    private static void Main(string[] args)
    {
        string arg = args.Length > 0 ? args[0] : null;
        using var mutex = new Mutex(true, MutexName, out bool isFirstInstance);
        if (!isFirstInstance)
        {
            // CombiBet è già aperto: gli passiamo il ritorno dal login Google (o lo portiamo in primo piano).
            SendToRunningInstance(arg ?? "activate");
            return;
        }

        RegisterUrlScheme();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new MainForm(AuthReturnUrl(arg) ?? HomeUrl));
    }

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
            string value = Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' '));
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

    /// <summary>Registra combibet:// per l'utente corrente (nessun permesso di amministratore richiesto).</summary>
    private static void RegisterUrlScheme()
    {
        try
        {
            string exe = Application.ExecutablePath;
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + AuthScheme);
            key.SetValue("", "URL:CombiBet");
            key.SetValue("URL Protocol", "");
            using (var icon = key.CreateSubKey("DefaultIcon")) icon.SetValue("", "\"" + exe + "\",0");
            using (var cmd = key.CreateSubKey(@"shell\open\command")) cmd.SetValue("", "\"" + exe + "\" \"%1\"");
        }
        catch
        {
            // Senza registrazione il login con email resta comunque disponibile
        }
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

    private sealed class MainForm : Form
    {
        private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
        private readonly string _startUrl;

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
            Load += async (_, _) => await InitWebViewAsync();
            StartPipeServer();
        }

        private void StartPipeServer()
        {
            var thread = new Thread(() =>
            {
                while (true)
                {
                    try
                    {
                        using var server = new NamedPipeServerStream(PipeName, PipeDirection.In, 1);
                        server.WaitForConnection();
                        using var ms = new MemoryStream();
                        var buf = new byte[4096];
                        int n;
                        while (ms.Length < 16384 && (n = server.Read(buf, 0, buf.Length)) > 0) ms.Write(buf, 0, n);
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
            string url = AuthReturnUrl(message);
            if (url != null && _webView.CoreWebView2 != null) _webView.CoreWebView2.Navigate(url);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                int dark = 1;
                DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
            }
            catch
            {
                // Ignora su versioni Windows precedenti
            }
        }

        private async System.Threading.Tasks.Task InitWebViewAsync()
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
                core.Settings.UserAgent = core.Settings.UserAgent + " CombiBetApp/1.0";

                core.NavigationStarting += (_, args) =>
                {
                    if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri))
                    {
                        args.Cancel = true;
                        return;
                    }
                    if (IsAllowedInApp(uri)) return;
                    args.Cancel = true;
                    // Google non consente il login dentro le WebView: si apre nel browser predefinito
                    // e si torna qui tramite combibet://auth-callback.
                    if (IsOAuthStart(uri))
                    {
                        OpenExternal(uri);
                        return;
                    }
                    if (IsAllowedExternal(uri)) OpenExternal(uri);
                };

                core.NewWindowRequested += (_, args) =>
                {
                    args.Handled = true;
                    if (Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri) && IsAllowedExternal(uri))
                    {
                        OpenExternal(uri);
                    }
                };

                _webView.Source = new Uri(_startUrl);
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
            uri.Scheme == Uri.UriSchemeHttps
            && uri.Host.Equals("bastoncodebro.github.io", StringComparison.OrdinalIgnoreCase)
            && uri.AbsolutePath.StartsWith("/schedine-demo", StringComparison.OrdinalIgnoreCase);

        private static bool IsOAuthStart(Uri uri) =>
            uri.Scheme == Uri.UriSchemeHttps
            && uri.Host.Equals(SupabaseHost, StringComparison.OrdinalIgnoreCase)
            && uri.AbsolutePath.StartsWith("/auth/v1/authorize", StringComparison.Ordinal);

        private static bool IsAllowedExternal(Uri uri)
        {
            if (uri.Scheme.Equals("whatsapp", StringComparison.OrdinalIgnoreCase)) return true;
            if (uri.Scheme != Uri.UriSchemeHttps) return false;
            if (uri.Host.Equals("wa.me", StringComparison.OrdinalIgnoreCase)) return true;
            if (uri.Host.Equals("api.whatsapp.com", StringComparison.OrdinalIgnoreCase)) return true;
            if (uri.Host.Equals("github.com", StringComparison.OrdinalIgnoreCase)
                && uri.AbsolutePath.StartsWith("/BastonCodeBro/schedine-demo", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            return uri.AbsoluteUri.Equals(HomeUrl, StringComparison.OrdinalIgnoreCase);
        }

        private static void OpenExternal(Uri uri)
        {
            try
            {
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
            }
            catch
            {
                // Ignora errore apertura link esterno
            }
        }
    }
}
