using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("Prompt Manager")]
[assembly: System.Reflection.AssemblyProduct("Prompt Manager")]
[assembly: System.Reflection.AssemblyDescription("离线提示词工作台")]

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        bool first;
        using (var instance = new Mutex(true, @"Local\PromptBench.Desktop", out first))
        {
            if (!first)
            {
                MessageBox.Show("Prompt Manager 已在运行，请切换到已打开的窗口。", "Prompt Manager");
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new WorkspaceWindow());
        }
    }
}

internal sealed class WorkspaceWindow : Form
{
    // Keep the origin, user-data folder and mutex shared with previous releases.
    private const string Host = "promptbench.example";
    private const string StartUrl = "https://" + Host + "/index.html";
    private readonly WebView2 view = new WebView2();
    private readonly WorkspaceCaption caption;
    private WorkspaceStore store;
    private DesktopUpdater updater;
    internal const int ResizeEdge = 4;
    private bool? pageCanResize;

    public WorkspaceWindow()
    {
        Text = "Prompt Manager · 提示词工作台";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.None;
        SizeGripStyle = SizeGripStyle.Hide;
        BackColor = WorkspaceCaption.Navy;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1280, 820);
        MinimumSize = new Size(640, 480);
        AutoScaleMode = AutoScaleMode.Dpi;
        view.Dock = DockStyle.Fill;
        Controls.Add(view);
        caption = new WorkspaceCaption(this);
        Controls.Add(caption);
    }

    protected override CreateParams CreateParams
    {
        get {
            var parameters = base.CreateParams;
            // Retain resize, taskbar and keyboard window commands with a client-drawn caption.
            parameters.Style |= 0x00080000 | 0x00020000 | 0x00010000;
            return parameters;
        }
    }

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr handle, int index);
    [DllImport("user32.dll")]
    private static extern int SetWindowLong(IntPtr handle, int index, int value);
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);

    private void EnableResizeFrame()
    {
        // Windows needs a sizing frame for edge dragging. Keep it out of managed
        // CreateParams so WinForms doesn't add invisible borders to the restore size.
        const int styleIndex = -16, sizingFrame = 0x00040000;
        SetWindowLong(Handle, styleIndex, GetWindowLong(Handle, styleIndex) | sizingFrame);
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x0037);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (pageCanResize.HasValue && !Disposing) PublishResizeState();
    }

    private void PublishResizeState()
    {
        bool enabled = WindowState == FormWindowState.Normal;
        if (pageCanResize == enabled) return;
        pageCanResize = enabled;
        view.CoreWebView2.PostWebMessageAsString(enabled ? "resize-on" : "resize-off");
    }

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();
    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);

    private void HandleFrameMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (e.Source != StartUrl) return;
        string command;
        try { command = e.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        catch (InvalidOperationException) { return; }
        if (command == "update-install") { updater.Install(); return; }
        if (command == "update-installing-shown") { updater.InstallingShown(); return; }
        const string prepare = "update-prepare:";
        if (command.StartsWith(prepare, StringComparison.Ordinal)) {
            updater.Prepare(command.Substring(prepare.Length));
            return;
        }
        if (command == "frame-ready") {
            pageCanResize = null;
            PublishResizeState();
            return;
        }
        if (WindowState != FormWindowState.Normal || (MouseButtons & MouseButtons.Left) == 0) return;
        int edge;
        switch (command) {
            case "w": edge = 1; break;
            case "e": edge = 2; break;
            case "s": edge = 6; break;
            case "sw": edge = 7; break;
            case "se": edge = 8; break;
            default: return;
        }
        // Hand the gesture to the same Win32 sizing loop used by the caption edges.
        ReleaseCapture();
        PostMessage(Handle, 0x0112, new IntPtr(0xF000 + edge), IntPtr.Zero);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MinMaxInfo
    {
        public Point Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize;
    }

    protected override void WndProc(ref Message m)
    {
        const int NcCalcSize = 0x0083, NcHitTest = 0x0084, GetMinMaxInfo = 0x0024;
        const int NcPaint = 0x0085, NcActivate = 0x0086;
        // The sizing frame is for hit testing. The caption owns all visible pixels.
        if (m.Msg == NcPaint) {
            m.Result = IntPtr.Zero;
            return;
        }
        if (m.Msg == NcActivate && WindowState != FormWindowState.Minimized) {
            m.LParam = new IntPtr(-1); // Process activation without painting a system frame.
            base.WndProc(ref m);
            return;
        }
        if (m.Msg == GetMinMaxInfo) {
            base.WndProc(ref m);
            // Constrain the HWND itself so a translucent taskbar can still sample the desktop.
            var screen = Screen.FromHandle(m.HWnd);
            var work = screen.WorkingArea;
            var limits = (MinMaxInfo)Marshal.PtrToStructure(m.LParam, typeof(MinMaxInfo));
            limits.MaxPosition = new Point(work.Left - screen.Bounds.Left, work.Top - screen.Bounds.Top);
            limits.MaxSize = new Point(work.Width, work.Height);
            Marshal.StructureToPtr(limits, m.LParam, false);
            return;
        }
        if (m.Msg == NcCalcSize) {
            m.Result = IntPtr.Zero;
            return;
        }
        if (m.Msg == NcHitTest) {
            var point = PointToClient(new Point(unchecked((int)m.LParam.ToInt64())));
            int edge = WindowState == FormWindowState.Normal ? ResizeEdge : 0;
            bool left = point.X < edge, right = point.X >= ClientSize.Width - edge;
            bool top = point.Y < edge, bottom = point.Y >= ClientSize.Height - edge;
            int hit = top ? (left ? 13 : right ? 14 : 12)
                : bottom ? (left ? 16 : right ? 17 : 15)
                : left ? 10 : right ? 11
                : caption != null && caption.Bounds.Contains(point) ? 2 : 1;
            m.Result = new IntPtr(hit);
            return;
        }
        base.WndProc(ref m);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        EnableResizeFrame();
        // Let the compositor clip the entire window, including the caption and WebView.
        const int windowCornerPreference = 33;
        int roundSmall = 3;
        DwmSetWindowAttribute(Handle, windowCornerPreference, ref roundSmall, sizeof(int));
        try
        {
            string assets = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");
            if (!File.Exists(Path.Combine(assets, "index.html")))
                throw new FileNotFoundException("请完整解压客户端，再打开 Prompt Manager.exe。");

            string profile = Path.Combine(Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData), "PromptBench", "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
            var core = view.CoreWebView2;
            updater = new DesktopUpdater(core.PostWebMessageAsJson, () => BeginInvoke(new Action(Close)));
            store = new WorkspaceStore();
            core.AddHostObjectToScript("workspace", store);
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "if (window === top && location.href === '" + StartUrl + "') {" +
                "const s=chrome.webview.hostObjects.sync.workspace;" +
                "window.promptManagerStore={read:()=>s.Read(),revision:()=>s.Revision(),write:(r,v)=>s.Write(r,v)};}");
            core.SetVirtualHostNameToFolderMapping(Host, assets, CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting += (sender, args) => { args.Cancel = args.Uri != StartUrl; };
            core.NewWindowRequested += OpenExternalLink;
            core.WebMessageReceived += HandleFrameMessage;
            core.Navigate(StartUrl);
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            string message = error is WebView2RuntimeNotFoundException
                ? "请安装 Microsoft Edge WebView2 Runtime 后重新打开客户端。"
                : error.Message;
            MessageBox.Show(this, message, "Prompt Manager 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        base.OnFormClosed(e);
        if (updater != null) updater.Dispose();
        if (store != null) store.Dispose();
    }

    private void OpenExternalLink(object sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        args.Handled = true;
        Uri link;
        if (!args.IsUserInitiated || !Uri.TryCreate(args.Uri, UriKind.Absolute, out link)
            || link.Scheme != Uri.UriSchemeHttps) return;
        try
        {
            Process.Start(new ProcessStartInfo(link.AbsoluteUri) { UseShellExecute = true });
        }
        catch (System.ComponentModel.Win32Exception error)
        {
            MessageBox.Show(this, error.Message, "无法打开外部链接");
        }
    }
}
