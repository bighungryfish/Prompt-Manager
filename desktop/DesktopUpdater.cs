using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class DesktopUpdater : IDisposable
{
    private readonly Action<string> publish;
    private readonly Action close;
    private readonly CancellationTokenSource lifetime = new CancellationTokenSource();
    private string package, tag, digest;
    private bool busy, disposed;
    private TaskCompletionSource<bool> installingShown;
    private const string Manual = "请前往官方发布页手动更新。";

    internal DesktopUpdater(Action<string> publish, Action close)
    {
        this.publish = publish;
        this.close = close;
    }

    private void Status(string state, string message, int? progress = null)
    {
        if (disposed) return;
        var detail = new System.Collections.Generic.Dictionary<string, object> {
            { "state", state }, { "message", message }
        };
        if (progress.HasValue) detail.Add("progress", progress.Value);
        publish(new JavaScriptSerializer().Serialize(new { type = "pm-update", detail }));
    }

    private static void Remove(string path)
    {
        try { if (path != null) File.Delete(path); } catch (IOException) {} catch (UnauthorizedAccessException) {}
    }

    internal async void Prepare(string requested)
    {
        if (busy || disposed) return;
        busy = true;
        Remove(package);
        package = null;
        string temp = Path.Combine(Path.GetTempPath(), "pm-" + Guid.NewGuid().ToString("N") + ".zip");
        try {
            if (OfficialRelease.Elevated()) throw new InvalidDataException("请使用普通用户权限更新。");
            var version = Assembly.GetExecutingAssembly().GetName().Version;
            OfficialRelease.Newer(requested, version);
            Status("downloading", "正在获取并校验官方更新包…", 0);
            IProgress<int> progress = new Progress<int>(p => {
                if (busy && package == null) Status("downloading", "正在下载官方更新包…", p);
            });
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token)) {
                timeout.CancelAfter(TimeSpan.FromMinutes(5));
                digest = await Task.Run(() => {
                    using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None))
                        return OfficialRelease.Download(requested, version, file, progress.Report, timeout.Token);
                });
            }
            if (disposed) return;
            package = temp;
            tag = requested;
            Status("ready", "更新包已通过 SHA256 校验，可以安装并重启。", 100);
        } catch (Exception error) {
            Status("error", (error is InvalidDataException ? error.Message : "无法获取或校验官方更新包。") + Manual);
        } finally {
            if (package != temp) Remove(temp);
            busy = false;
        }
    }

    // Cache this build's embedded worker outside the installation. Keep its image
    // locked against modification through CreateProcess. It takes no command-line arguments.
    private static Process StartWorker()
    {
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("UpdateWorker.exe")) {
            string hash = OfficialRelease.Sha256(resource);
            var folder = Path.Combine(Path.GetTempPath(), "PromptManager-Updater");
            Directory.CreateDirectory(folder);
            string path = Path.Combine(folder, hash + ".exe");
            if (!File.Exists(path)) {
                string temp = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".tmp");
                try {
                    resource.Position = 0;
                    using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                        resource.CopyTo(output);
                    File.Move(temp, path);
                } finally { Remove(temp); }
            }
            using (var image = File.OpenRead(path)) {
                if (OfficialRelease.Sha256(image) != hash) throw new InvalidDataException();
                return Process.Start(new ProcessStartInfo(path) {
                    UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = folder,
                    RedirectStandardInput = true, RedirectStandardOutput = true
                });
            }
        }
    }

    internal async void Install()
    {
        if (busy || disposed) return;
        if (package == null) { Status("error", "请先下载并校验更新包。"); return; }
        busy = true;
        try {
            using (var worker = StartWorker())
            using (var input = worker.StandardInput) {
                using (var parent = Process.GetCurrentProcess()) input.WriteLine(parent.Id);
                input.WriteLine(tag);
                input.WriteLine(digest);
                input.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(package)));
                var ready = worker.StandardOutput.ReadLineAsync();
                if (await Task.WhenAny(ready, Task.Delay(30000, lifetime.Token)) != ready ||
                    await ready != "ready" || disposed) throw new IOException();
                installingShown = new TaskCompletionSource<bool>();
                Status("installing", "正在退出客户端，安装完成后将重新打开。");
                if (await Task.WhenAny(installingShown.Task, Task.Delay(5000, lifetime.Token)) != installingShown.Task ||
                    disposed) throw new IOException();
                input.WriteLine("install");
                close();
            }
        } catch (Exception) {
            Remove(package);
            package = null;
            Status("error", "无法安全替换程序文件。" + Manual);
        } finally { installingShown = null; busy = false; }
    }

    internal void InstallingShown()
    {
        if (installingShown != null) installingShown.TrySetResult(true);
    }

    public void Dispose()
    {
        disposed = true;
        lifetime.Cancel();
        lifetime.Dispose();
        Remove(package);
    }
}
