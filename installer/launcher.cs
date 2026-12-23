// VoiceLink.exe: starts the VoiceLink server, the tray icon and the panel in the browser (scripts\tray.ps1 -Launch).
// With --tray it only shows the tray icon (used at sign-in). It shows no window of its own and exits at once.
// Built by install.ps1 with the C# compiler that comes with Windows (.NET Framework 4):
//   csc /target:winexe /win32icon:installer\icon.ico /out:VoiceLink.exe installer\launcher.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("VoiceLink")]
[assembly: AssemblyProduct("VoiceLink")]
[assembly: AssemblyDescription("Starts the VoiceLink server, its tray icon and the panel")]

static class Launcher {
  static int Main(string[] args) {
    string root = AppDomain.CurrentDomain.BaseDirectory;
    string tray = Path.Combine(root, @"scripts\tray.ps1");
    bool trayOnly = Array.Exists(args, a => a == "--tray");
    try {
      if (!File.Exists(tray)) throw new FileNotFoundException(tray + " is missing.");
      var psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
        "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + tray + "\"" + (trayOnly ? "" : " -Launch"));
      psi.UseShellExecute = false; psi.CreateNoWindow = true; psi.WorkingDirectory = root;
      Process.Start(psi);
      return 0;
    } catch (Exception e) {
      MessageBox.Show("VoiceLink could not start: " + e.Message + "\n\nRun Repair VoiceLink from the Start menu.", "VoiceLink", MessageBoxButtons.OK, MessageBoxIcon.Error);
      return 1;
    }
  }
}
