using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Printroom
{
    private const string Address = "http://127.0.0.1:49731/";
    private static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;

    private static bool IsRunning()
    {
        // Windows can take several seconds to reject a connection on a free port.
        var listeners = IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners();
        if (!Array.Exists(listeners, ep => ep.Port == 49731 &&
            (ep.Address.Equals(IPAddress.Loopback) || ep.Address.Equals(IPAddress.Any)))) return false;
        var check = (HttpWebRequest)WebRequest.Create(Address + "mark.svg");
        check.Proxy = null;
        check.AllowAutoRedirect = false;
        check.Timeout = 4000;
        check.ReadWriteTimeout = 4000;
        try {
            using (var response = (HttpWebResponse)check.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream())) {
                string expected = File.ReadAllText(Path.Combine(Folder, "public", "mark.svg"));
                if (response.StatusCode == HttpStatusCode.OK && reader.ReadToEnd() == expected)
                    return true;
            }
        } catch (WebException e) {
            if (e.Status == WebExceptionStatus.ConnectFailure) return false;
            if (e.Response != null) e.Response.Close();
        }
        throw new InvalidOperationException("Another application is using Print Circuit’s local address.");
    }

    private static void EnsureServer()
    {
        if (IsRunning()) return;
        string node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                                   "nodejs", "node.exe");
        if (!File.Exists(node)) throw new FileNotFoundException("Install Node.js 24 LTS for Windows, then open Print Circuit again.");
        using (var server = Process.Start(new ProcessStartInfo(node, "server.mjs --monitor --browser") {
            WorkingDirectory = Folder, UseShellExecute = false, CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden
        })) {
            for (int tries = 0; tries < 50; tries++) {
                Thread.Sleep(100);
                if (IsRunning()) return;
                if (server.HasExited) break;
            }
        }
        throw new InvalidOperationException("Could not start Print Circuit. Keep the launcher and the other files together.");
    }

    private static void OpenWindow()
    {
        string browser = "";
        try {
            browser = (string)Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice",
                "ProgId", "") ?? "";
        } catch (System.Security.SecurityException) {}
        string firefox = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                                      "Mozilla Firefox", "firefox.exe");
        if (browser.StartsWith("FirefoxURL", StringComparison.OrdinalIgnoreCase) && File.Exists(firefox)) {
            Process.Start(new ProcessStartInfo(firefox, "-new-window " + Address) {UseShellExecute = false});
        } else {
            Process.Start(new ProcessStartInfo(Address) {UseShellExecute = true});
        }
    }

    [STAThread]
    private static void Main()
    {
        try {
            EnsureServer();
            OpenWindow();
        } catch (Exception error) {
            MessageBox.Show(error.Message, "Print Circuit", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
