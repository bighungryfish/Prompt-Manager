using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net;
using Microsoft.Win32;

internal static class UpdaterTests
{
    private static void Check(bool ok, string name)
    {
        if (!ok) throw new Exception(name);
    }
    private static void Reject(Action run)
    {
        try { run(); } catch (Exception) { return; }
        throw new Exception("Expected rejection");
    }

    private static void Metadata()
    {
        foreach (string tag in new [] { "1.2.3", "v1.2.0", "v1.1.9", "v01.2.3", "v1.2.3\n",
            "v1.2.3/other", "v1.2.3-beta", "v1.2.3+build", "v１.2.3", "v2147483648.0.0" })
            Reject(() => OfficialRelease.Newer(tag, new Version(1,2,0,0)));
        Check(OfficialRelease.Newer("v1.10.0", new Version(1,2,0,0)).Minor == 10, "numeric ordering");
        string hex = new string('a', 64);
        string asset = "{\"name\":\"" + OfficialRelease.Asset + "\",\"state\":\"uploaded\",\"digest\":\"sha256:" + hex + "\"}";
        string json = "{\"tag_name\":\"v1.2.3\",\"assets\":[" + asset + "]}";
        Check(OfficialRelease.Digest(json, "v1.2.3") == hex, "valid metadata");
        Check(OfficialRelease.Digest(json.Replace(",\"state\":\"uploaded\"", ""), "v1.2.3", true) == hex,
            "manifest with exact tag, name and digest");
        Check(OfficialRelease.Digest(json.Replace(",\"digest\":\"sha256:" + hex + "\"", ""), "v1.2.3") == null,
            "missing digest requires independent fallback");
        foreach (string bad in new [] { json.Replace("v1.2.3", "v1.2.4"), json.Replace(hex, hex + "0"),
            json.Replace("sha256:", "md5:"), json.Replace(OfficialRelease.Asset, "other.zip"),
            json.Replace(asset, "null"), json.Replace(asset, "123"), json.Replace("[" + asset + "]", "{}"),
            json.Replace("\"" + OfficialRelease.Asset + "\"", "false"),
            json.Replace(asset, asset + "," + asset), json.Replace("uploaded", "new"),
            json.Replace("\"assets\":", "\"prerelease\":true,\"assets\":") })
            Reject(() => OfficialRelease.Digest(bad, "v1.2.3"));
        Console.WriteLine("PASS tag and release metadata validation");
    }

    private static string Hash(string file)
    {
        using (var input = File.OpenRead(file)) return OfficialRelease.Sha256(input);
    }

    public static void Main(string[] args)
    {
        try { Run(args); } catch (Exception e) { Console.Error.WriteLine(e.GetType().Name + " " + e.Message + " " + e.StackTrace); Environment.ExitCode = 1; }
    }

    private static void Run(string[] args)
    {
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)0;
        OfficialRelease.EnableSecureTls();
        Check((int)ServicePointManager.SecurityProtocol == 0, "OS TLS defaults");
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls;
        OfficialRelease.EnableSecureTls();
        Check(ServicePointManager.SecurityProtocol == SecurityProtocolType.Tls12, "legacy TLS upgrade");
        Console.WriteLine("PASS OS TLS negotiation and legacy TLS 1.2 compatibility");
        Metadata();
        string zip = args[0], root = args[1], old = args[2];
        Directory.CreateDirectory(root);
        var before = new Dictionary<string, string>();
        foreach (string name in WindowsPayload.Files) {
            string dest = Path.Combine(root, name);
            Directory.CreateDirectory(Path.GetDirectoryName(dest));
            if (name == WindowsPayload.Executable) File.Copy(old, dest);
            else File.WriteAllText(dest, "fixture: old " + name);
            before[name] = Hash(dest);
        }
        foreach (string extra in new [] { "workspace.sqlite3", "Uninstall.exe", "app/user-note.txt" })
            File.WriteAllText(Path.Combine(root, extra), "preserve me");
        using (var input = File.OpenRead(zip))
        using (var archive = new ZipArchive(input, ZipArchiveMode.Read)) {
            string tag = "v" + args[3];
            OfficialRelease.Newer(tag, new Version(System.Diagnostics.FileVersionInfo.GetVersionInfo(
                Path.Combine(root, WindowsPayload.Executable)).ProductVersion));
            WindowsPayload.Preflight(root, archive, tag);
            Reject(() => WindowsPayload.Preflight(root, archive, "v9.9.9"));
            using (File.Open(Path.Combine(root, WindowsPayload.Files[WindowsPayload.Files.Length-1]),
                FileMode.Open, FileAccess.Read, FileShare.None))
                Reject(() => WindowsPayload.Apply(root, archive));
            foreach (var entry in before) Check(Hash(Path.Combine(root, entry.Key)) == entry.Value, "rollback " + entry.Key);
            Console.WriteLine("PASS late file lock rolls back the full payload");

            WindowsPayload.Apply(root, archive);
            foreach (var entry in WindowsPayload.Inventory(archive)) {
                using (var source = entry.Value.Open())
                    Check(Hash(Path.Combine(root, entry.Key)) == OfficialRelease.Sha256(source), "replace " + entry.Key);
            }
            foreach (string extra in new [] { "workspace.sqlite3", "Uninstall.exe", "app/user-note.txt" })
                Check(File.ReadAllText(Path.Combine(root, extra)) == "preserve me", extra);
            Check(Directory.GetFiles(root, "*.tmp", SearchOption.AllDirectories).Length == 0, "transaction debris");
            Console.WriteLine("PASS verified update preserves user files and uninstaller");
        }
        string subkey = @"Software\PromptManagerUpdaterTests\" + Guid.NewGuid().ToString("N");
        try {
            using (var key = Registry.CurrentUser.CreateSubKey(subkey)) {
                key.SetValue("InstallLocation", root);
                key.SetValue("DisplayVersion", "0.0.1");
                UpdateWorker.RecordVersion(key, root + " portable", args[3]);
                Check((string)key.GetValue("DisplayVersion") == "0.0.1", "portable registry isolation");
                UpdateWorker.RecordVersion(key, root, args[3]);
                Check((string)key.GetValue("DisplayVersion") == args[3], "custom installed location");
            }
        } finally { Registry.CurrentUser.DeleteSubKey(subkey); }
        Console.WriteLine("PASS portable and installed version registration");
        using (var buffer = new MemoryStream()) {
            using (var writer = new ZipArchive(buffer, ZipArchiveMode.Create, true))
                using (var entry = new StreamWriter(writer.CreateEntry("Prompt Manager/../bad").Open())) entry.Write("bad");
            buffer.Position = 0;
            using (var invalid = new ZipArchive(buffer, ZipArchiveMode.Read))
                Reject(() => WindowsPayload.Inventory(invalid));
        }
        Console.WriteLine("PASS unknown package layout rejected");
    }
}
