using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class UpdateWorker
{
    // Only maintain the version of an existing per-user installation at this exact path.
    // The same ZIP can update a portable copy alongside a registered installation.
    internal static void RecordVersion(RegistryKey key, string root, string version)
    {
        if (key == null) return;
        var location = key.GetValue("InstallLocation") as string;
        if (location != null && String.Equals(Path.GetFullPath(location).TrimEnd('\\'), root.TrimEnd('\\'),
            StringComparison.OrdinalIgnoreCase)) key.SetValue("DisplayVersion", version);
    }

    private static void Warn(string message)
    {
        MessageBox.Show(message, "Prompt Manager 更新", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    [STAThread]
    private static void Main()
    {
        bool accepted = false;
        string exe = null;
        try {
            if (OfficialRelease.Elevated()) throw new InvalidOperationException();
            int pid = Int32.Parse(Console.ReadLine());
            string tag = Console.ReadLine();
            string digest = Console.ReadLine();
            string package = Encoding.UTF8.GetString(Convert.FromBase64String(Console.ReadLine()));
            using (var parent = Process.GetProcessById(pid))
            using (var input = new FileStream(package, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete)) {
                // Acquire a handle to this specific process before acknowledging the handoff.
                var parentHandle = parent.Handle;
                exe = parent.MainModule.FileName;
                if (Path.GetFileName(exe) != WindowsPayload.Executable) throw new InvalidDataException();
                string root = Path.GetDirectoryName(exe);
                string current = FileVersionInfo.GetVersionInfo(exe).ProductVersion;
                OfficialRelease.Newer(tag, Version.Parse(current));
                if (!String.Equals(OfficialRelease.Sha256(input), digest, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                input.Position = 0;
                using (var archive = new ZipArchive(input, ZipArchiveMode.Read)) {
                    WindowsPayload.Preflight(root, archive, tag);
                    Console.WriteLine("ready");
                    if (Console.ReadLine() != "install") return;
                    accepted = true;
                    if (!parent.WaitForExit(60000)) {
                        Warn("客户端尚未退出，更新已取消。请关闭客户端后手动更新。");
                        return;
                    }
                    bool first;
                    using (var guard = new Mutex(true, @"Local\PromptBench.Desktop", out first)) {
                        if (!first) { Warn("另一个客户端已启动，更新已取消。"); return; }
                        if (FileVersionInfo.GetVersionInfo(exe).ProductVersion != current)
                            throw new IOException();
                        WindowsPayload.Apply(root, archive);
                        try {
                            using (var key = Registry.CurrentUser.OpenSubKey(
                                @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Prompt Manager", true))
                                RecordVersion(key, root, tag.Substring(1));
                        } catch (Exception) { Warn("更新已安装，系统应用列表中的版本号未能刷新。"); }
                    }
                }
            }
        } catch (Exception) {
            if (!accepted) return; // Parent is still open and reports the failure in settings.
            Warn("更新未能安装。请关闭占用程序文件的应用，重试或前往官方发布页手动更新。");
        }
        try {
            Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(exe) });
        } catch (Exception) { Warn("请从原位置手动打开 Prompt Manager。"); }
    }
}
