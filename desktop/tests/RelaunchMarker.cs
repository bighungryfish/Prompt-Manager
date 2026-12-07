using System;
using System.Diagnostics;
using System.IO;

[assembly: System.Reflection.AssemblyInformationalVersion("0.0.2")]

internal static class RelaunchMarker
{
    private static void Main()
    {
        using (var self = Process.GetCurrentProcess()) {
            string exe = self.MainModule.FileName;
            string root = Path.GetDirectoryName(exe);
            string marker = Path.Combine(root, "relaunched.txt");
            File.WriteAllLines(marker + ".tmp", new [] {
                exe, FileVersionInfo.GetVersionInfo(exe).ProductVersion, Environment.CurrentDirectory,
                self.Id.ToString(), File.ReadAllText(Path.Combine(root, "workspace.sqlite3"))
            });
            File.Move(marker + ".tmp", marker);
        }
    }
}
