using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

// The caption stays outside WebView2, so window actions also work with an HTML dialog open.
internal sealed class WorkspaceCaption : Panel
{
    public static readonly Color Navy = Color.FromArgb(22, 40, 59);
    private readonly Form window;
    private readonly Button maximize;
    private readonly ToolTip hint = new ToolTip();
    private readonly Font wordmark = new Font("Segoe UI", 17, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font subtitle = new Font("Microsoft YaHei UI", 12, FontStyle.Regular, GraphicsUnit.Pixel);

    public WorkspaceCaption(Form owner)
    {
        window = owner;
        BackColor = Navy;
        DoubleBuffered = true;
        Dock = DockStyle.Top;
        Height = 50;
        AccessibleName = "Prompt Manager 标题栏";
        AddAction("关闭", delegate { window.Close(); });
        maximize = AddAction("最大化", delegate {
            window.WindowState = window.WindowState == FormWindowState.Maximized
                ? FormWindowState.Normal : FormWindowState.Maximized;
        });
        AddAction("最小化", delegate { window.WindowState = FormWindowState.Minimized; });
        owner.Resize += SyncState;
        SyncState(owner, EventArgs.Empty);
    }

    private Button AddAction(string name, EventHandler click)
    {
        var button = new CaptionButton {
            AccessibleName = name, Text = name,
            ForeColor = Color.FromArgb(226,235,242), BackColor = Navy,
            FlatStyle = FlatStyle.Flat, Dock = DockStyle.Right, Width = 44,
            UseVisualStyleBackColor = false
        };
        button.FlatAppearance.BorderSize = 0;
        button.Click += click;
        Controls.Add(button);
        button.BringToFront();
        hint.SetToolTip(button, name);
        return button;
    }

    private void SyncState(object sender, EventArgs e)
    {
        bool full = window.WindowState == FormWindowState.Maximized;
        int edge = full ? 0 : WorkspaceWindow.ResizeEdge;
        Padding = new Padding(0, edge, edge, 0);
        maximize.Text = maximize.AccessibleName = full ? "还原" : "最大化";
        hint.SetToolTip(maximize, maximize.AccessibleName);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        float scale = g.DpiX / 96f;
        g.ScaleTransform(scale, scale);
        float mid = Height / scale / 2;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var muted = new SolidBrush(Color.FromArgb(189,205,218)))
        using (var rule = new Pen(Color.FromArgb(70,91,110)))
        using (var format = new StringFormat { LineAlignment = StringAlignment.Center }) {
            g.DrawIcon(window.Icon, new Rectangle(18, (int)mid-15, 30, 30));
            // Text uses pixel units inside this DPI-scaled drawing surface.
            g.DrawString("Prompt Manager", wordmark, Brushes.White, new RectangleF(56,0,158,2*mid), format);
            g.DrawLine(rule, 204,mid-8,204,mid+8);
            g.DrawString("提示词工作台", subtitle, muted, new RectangleF(218,0,120,2*mid), format);
        }
    }

    protected override void WndProc(ref Message m)
    {
        // Pass the caption background to the top-level window for native drag and double click.
        if (m.Msg == 0x0084) { m.Result = new IntPtr(-1); return; }
        base.WndProc(ref m);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) {
            window.Resize -= SyncState;
            hint.Dispose();
            wordmark.Dispose();
            subtitle.Dispose();
        }
        base.Dispose(disposing);
    }
}

internal sealed class CaptionButton : Button
{
    protected override void WndProc(ref Message m)
    {
        const int LeftButtonDown = 0x0201, LeftButtonDoubleClick = 0x0203;
        if (m.Msg == LeftButtonDown || m.Msg == LeftButtonDoubleClick) {
            // Like a native caption, a mouse click leaves focus in the workspace.
            // Keep the button selectable for Tab and accessibility clients.
            SetStyle(ControlStyles.Selectable, false);
            try { base.WndProc(ref m); }
            finally { SetStyle(ControlStyles.Selectable, true); }
            return;
        }
        base.WndProc(ref m);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(WorkspaceCaption.Navy);
        float scale = g.DpiX / 96f;
        g.TranslateTransform(ClientSize.Width / 2f, ClientSize.Height / 2f);
        g.ScaleTransform(scale, scale);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        bool hover = ClientRectangle.Contains(PointToClient(MousePosition));
        var fill = Color.FromArgb(35, 56, 76);
        if (hover) fill = Text == "关闭" ? Color.FromArgb(162, 65, 47) : Color.FromArgb(62, 85, 105);
        if (SystemInformation.HighContrast) fill = SystemColors.Control;
        var ink = SystemInformation.HighContrast ? SystemColors.ControlText : Color.FromArgb(229, 238, 245);
        using (var brush = new SolidBrush(fill))
        using (var pen = new Pen(ink, 1.4f))
        using (var plate = new GraphicsPath()) {
            plate.AddArc(-18,-13,8,8,180,90);
            plate.AddArc(10,-13,8,8,270,90);
            plate.AddArc(10,5,8,8,0,90);
            plate.AddArc(-18,5,8,8,90,90);
            plate.CloseFigure();
            g.FillPath(brush, plate);
            if (Focused && ShowFocusCues) g.DrawPath(pen, plate);
            switch (Text) {
                case "最小化": g.DrawLine(pen,-5,3,5,3); break;
                case "最大化": g.DrawRectangle(pen,-4.5f,-4.5f,9,9); break;
                case "还原":
                    g.DrawLines(pen,new Point[] { new Point(-2,-4), new Point(-2,-6), new Point(6,-6), new Point(6,2), new Point(4,2) });
                    g.DrawRectangle(pen,-5,-3,8,8); break;
                case "关闭": g.DrawLine(pen,-4,-4,4,4); g.DrawLine(pen,4,-4,-4,4); break;
            }
        }
    }
}
