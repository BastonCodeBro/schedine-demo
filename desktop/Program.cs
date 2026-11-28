using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CombiBetDesktop;

internal static class Program
{
    private const string HomeUrl = "https://bastoncodebro.github.io/schedine-demo/";

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new MainForm());
    }

    private sealed class MainForm : Form
    {
        private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };

        public MainForm()
        {
            Text = "CombiBet";
            Width = 1280;
            Height = 840;
            MinimumSize = new Size(420, 640);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(11, 16, 32);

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

                _webView.Source = new Uri(HomeUrl);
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
