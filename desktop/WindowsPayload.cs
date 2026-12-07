using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

// Every replacement joins one NTFS transaction. Closing an uncommitted handle
// (including on process death) rolls it all back. Unsupported volumes fail closed.
internal static class WindowsPayload
{
    internal const string Executable = "Prompt Manager.exe";
    // Match the payload owned by the existing NSIS uninstaller. A changed layout
    // needs the manual installer so that its uninstall inventory changes with it.
    internal static readonly string[] Files = {
        "LICENSE", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
        Executable, "WebView2Loader.dll", "app/app.js", "app/editor.js", "app/frame.css",
        "app/frame.js", "app/index.html", "app/logo.svg", "app/settings.js", "app/style.css",
        "licenses/THIRD-PARTY-LICENSES.txt", "licenses/WebView2-LICENSE.txt", "licenses/WebView2-NOTICE.txt",
        "mcp/README.md", "mcp/build/server.cjs", "mcp/build/THIRD-PARTY-LICENSES.txt",
        "mcp/skills/evaluate/LICENSE", "mcp/skills/evaluate/SKILL.md",
        "mcp/skills/optimize/LICENSE", "mcp/skills/optimize/SKILL.md"
    };
    [DllImport("KtmW32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern SafeFileHandle CreateTransaction(IntPtr security, IntPtr uow, int options,
        int isolation, int flags, int timeout, string description);
    [DllImport("KtmW32.dll", SetLastError=true)]
    private static extern bool CommitTransaction(SafeFileHandle transaction);
    [DllImport("KtmW32.dll", SetLastError=true)]
    private static extern bool RollbackTransaction(SafeFileHandle transaction);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern SafeFileHandle CreateFileTransacted(string path, uint access, int share, IntPtr security,
        int creation, int attributes, IntPtr template, SafeFileHandle transaction, IntPtr miniVersion, IntPtr parameter);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool MoveFileTransacted(string from, string to, IntPtr progress, IntPtr data,
        int flags, SafeFileHandle transaction);

    private static SafeFileHandle Transaction()
    {
        var tx = CreateTransaction(IntPtr.Zero, IntPtr.Zero, 0, 0, 0, 0, "Prompt Manager update");
        if (tx.IsInvalid) throw new Win32Exception();
        return tx;
    }

    private static FileStream Create(string path, SafeFileHandle tx)
    {
        var handle = CreateFileTransacted(path, 0x40000000, 0, IntPtr.Zero, 1, 0x80, IntPtr.Zero, tx,
            IntPtr.Zero, IntPtr.Zero);
        if (handle.IsInvalid) throw new Win32Exception();
        return new FileStream(handle, FileAccess.Write);
    }

    private static void CheckPath(string file)
    {
        for (string path = file; path != null; path = Path.GetDirectoryName(path)) {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("安装目录含有链接，请手动更新。");
        }
    }

    internal static Dictionary<string, ZipArchiveEntry> Inventory(ZipArchive archive)
    {
        const string prefix = "Prompt Manager/";
        var files = new Dictionary<string, ZipArchiveEntry>(StringComparer.Ordinal);
        long total = 0;
        foreach (var entry in archive.Entries) {
            string path = entry.FullName.Replace('\\', '/');
            if (path.EndsWith("/", StringComparison.Ordinal)) continue; // never materialize directory entries
            if (!path.StartsWith(prefix, StringComparison.Ordinal) || Array.IndexOf(Files, path.Substring(prefix.Length)) < 0)
                throw new InvalidDataException("更新包目录结构已变更，请使用安装包。");
            total = checked(total + entry.Length);
            if (total > OfficialRelease.PackageLimit || entry.Length == 0)
                throw new InvalidDataException("更新包文件大小无效。");
            files.Add(path.Substring(prefix.Length), entry);
        }
        if (files.Count != Files.Length) throw new InvalidDataException("更新包不完整。");
        return files;
    }

    private static void CopyEntry(ZipArchiveEntry entry, Stream output)
    {
        var buffer = new byte[65536];
        long remaining = entry.Length;
        using (var stream = entry.Open()) {
            int count;
            while ((count = stream.Read(buffer, 0, buffer.Length)) > 0) {
                remaining -= count;
                if (remaining < 0) throw new InvalidDataException();
                output.Write(buffer, 0, count);
            }
        }
        if (remaining != 0) throw new InvalidDataException();
    }

    internal static void Preflight(string root, ZipArchive archive, string tag)
    {
        var files = Inventory(archive);
        foreach (string path in Files) CheckPath(Path.Combine(root, path));
        string probe = Path.GetTempFileName();
        try {
            using (var output = File.OpenWrite(probe)) CopyEntry(files[Executable], output);
            if ("v" + FileVersionInfo.GetVersionInfo(probe).ProductVersion != tag)
                throw new InvalidDataException("更新包内的程序版本与官方标签不符。");
        } finally { File.Delete(probe); }
        using (var tx = Transaction())
        using (Create(Path.Combine(root, Guid.NewGuid().ToString("N") + ".tmp"), tx)) {}
    }

    internal static void Apply(string root, ZipArchive archive)
    {
        var files = Inventory(archive);
        byte[] zone = Encoding.ASCII.GetBytes("[ZoneTransfer]\r\nZoneId=3\r\n");
        using (var tx = Transaction()) {
            try {
                foreach (string name in Files) {
                    string destination = Path.Combine(root, name);
                    CheckPath(destination);
                    // TxF can replace a name while another process still holds the old
                    // stream. Respect ordinary Windows sharing rules before staging it.
                    string temp = Path.Combine(Path.GetDirectoryName(destination), Guid.NewGuid().ToString("N") + ".tmp");
                    using (var output = Create(temp, tx)) CopyEntry(files[name], output);
                    using (var mark = Create(temp + ":Zone.Identifier", tx)) mark.Write(zone, 0, zone.Length);
                    using (var guard = CreateFileTransacted(destination, 0x80010000, 5, IntPtr.Zero, 3, 0,
                        IntPtr.Zero, tx, IntPtr.Zero, IntPtr.Zero)) {
                        if (guard.IsInvalid) throw new Win32Exception();
                    }
                    if (!MoveFileTransacted(temp, destination, IntPtr.Zero, IntPtr.Zero, 1, tx)) throw new Win32Exception();
                }
                if (!CommitTransaction(tx)) throw new Win32Exception();
            } catch {
                RollbackTransaction(tx);
                throw;
            }
        }
    }
}
