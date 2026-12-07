// Runs as "Prompt Manager.exe" in a disposable install.
using System;
using System.Diagnostics;
using System.Text;
[assembly: System.Reflection.AssemblyInformationalVersion("0.0.1")]

internal static class OldClient
{
    private static int Main(string[] args)
    {
        if (args.Length != 5) return 1;
        var start = new ProcessStartInfo(args[0]) {
            UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true, CreateNoWindow = true
        };
        using (var worker = Process.Start(start))
        using (var parent = Process.GetCurrentProcess()) {
            worker.StandardInput.WriteLine(parent.Id);
            worker.StandardInput.WriteLine("v" + args[1]);
            worker.StandardInput.WriteLine(args[2]);
            worker.StandardInput.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(args[3])));
            var reply = worker.StandardOutput.ReadLineAsync();
            if (!reply.Wait(30000)) return 1;
            bool ready = reply.Result == "ready";
            if (ready && args[4] == "install") {
                // Let the test supervisor acquire a handle to the worker while
                // this old client is still alive, then perform the real handoff.
                Console.WriteLine(worker.Id);
                if (Console.ReadLine() != "continue") return 1;
                worker.StandardInput.WriteLine("install");
                worker.StandardInput.Close();
                return 0;
            }
            worker.StandardInput.Close(); // Cancel before installation.
            return worker.WaitForExit(10000) && ready == (args[4] == "ready") ? 0 : 1;
        }
    }
}
