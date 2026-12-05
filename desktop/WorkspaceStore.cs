using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;

// A narrow COM interface keeps the WebView bridge limited to workspace operations.
[ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIDispatch)]
public interface IWorkspaceStore
{
    string Read();
    int Revision();
    int Write(int expectedRevision, string json);
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None), ComDefaultInterface(typeof(IWorkspaceStore))]
public sealed class WorkspaceStore : IWorkspaceStore, IDisposable
{
    private IntPtr db;
    private const int Row = 100, Done = 101;
    public WorkspaceStore()
    {
        string path = Environment.GetEnvironmentVariable("PROMPT_MANAGER_DB");
        if (String.IsNullOrEmpty(path)) path = Path.Combine(Environment.GetFolderPath(
            Environment.SpecialFolder.LocalApplicationData), "Prompt Manager", "workspace.sqlite3");
        if (!Path.IsPathRooted(path)) throw new ArgumentException("PROMPT_MANAGER_DB 需要绝对路径");
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path)));
        try {
            Check(sqlite3_open16(path, out db));
            Check(sqlite3_busy_timeout(db, 2500));
            Query("CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL)",
                stmt => { CheckDone(stmt); return 0; });
        } catch { Dispose(); throw; }
    }

    public string Read()
    {
        return Query("SELECT revision,data FROM workspace WHERE id=1", stmt => {
            if (!HasRow(stmt)) return "{\"revision\":0,\"data\":null}";
            string json = Marshal.PtrToStringUni(sqlite3_column_text16(stmt, 1), sqlite3_column_bytes16(stmt, 1) / 2);
            return "{\"revision\":" + sqlite3_column_int(stmt, 0).ToString(CultureInfo.InvariantCulture) + ",\"data\":" + json + "}";
        });
    }
    public int Revision()
    {
        return Query("SELECT revision FROM workspace WHERE id=1", stmt => HasRow(stmt) ? sqlite3_column_int(stmt, 0) : 0);
    }
    public int Write(int expectedRevision, string json)
    {
        if (expectedRevision < 0 || String.IsNullOrEmpty(json)) throw new ArgumentException("无效工作区");
        string sql = expectedRevision == 0
            ? "INSERT OR IGNORE INTO workspace(id,revision,data) VALUES(1,1,?1)"
            : "UPDATE workspace SET data=?1, revision=revision+1 WHERE id=1 AND revision=?2";
        return Query(sql, stmt => {
            Check(sqlite3_bind_text16(stmt, 1, json, checked(json.Length * 2), new IntPtr(-1)));
            if (expectedRevision != 0) Check(sqlite3_bind_int(stmt, 2, expectedRevision));
            CheckDone(stmt);
            return sqlite3_changes(db) == 1 ? expectedRevision + 1 : -1;
        });
    }
    private T Query<T>(string sql, Func<IntPtr,T> run)
    {
        lock (this) {
            if (db == IntPtr.Zero) throw new ObjectDisposedException("WorkspaceStore");
            IntPtr stmt;
            Check(sqlite3_prepare16_v2(db, sql, -1, out stmt, IntPtr.Zero));
            try { return run(stmt); }
            finally { sqlite3_finalize(stmt); }
        }
    }
    private bool HasRow(IntPtr stmt)
    {
        int result = sqlite3_step(stmt);
        if (result == Row) return true;
        if (result != Done) Check(result);
        return false;
    }
    private void CheckDone(IntPtr stmt) { int result = sqlite3_step(stmt); if (result != Done) Check(result); }
    private void Check(int result)
    {
        if (result != 0) throw new IOException(db == IntPtr.Zero ? "无法打开工作区" : Marshal.PtrToStringUni(sqlite3_errmsg16(db)));
    }
    public void Dispose()
    {
        lock (this) { if (db != IntPtr.Zero) { sqlite3_close(db); db = IntPtr.Zero; } }
    }
    private const string Lib = "winsqlite3.dll";
    [DllImport(Lib, ExactSpelling=true, CharSet=CharSet.Unicode)] private static extern int sqlite3_open16(string path, out IntPtr db);
    [DllImport(Lib)] private static extern int sqlite3_close(IntPtr db);
    [DllImport(Lib)] private static extern int sqlite3_busy_timeout(IntPtr db,int ms);
    [DllImport(Lib, ExactSpelling=true, CharSet=CharSet.Unicode)] private static extern int sqlite3_prepare16_v2(IntPtr db,string sql,int len,out IntPtr stmt,IntPtr tail);
    [DllImport(Lib)] private static extern int sqlite3_step(IntPtr stmt);
    [DllImport(Lib)] private static extern int sqlite3_finalize(IntPtr stmt);
    [DllImport(Lib, ExactSpelling=true, CharSet=CharSet.Unicode)] private static extern int sqlite3_bind_text16(IntPtr stmt,int i,string text,int bytes,IntPtr destroy);
    [DllImport(Lib)] private static extern int sqlite3_bind_int(IntPtr stmt,int i,int n);
    [DllImport(Lib)] private static extern int sqlite3_changes(IntPtr db);
    [DllImport(Lib)] private static extern int sqlite3_column_int(IntPtr stmt,int i);
    [DllImport(Lib)] private static extern IntPtr sqlite3_column_text16(IntPtr stmt,int i);
    [DllImport(Lib)] private static extern int sqlite3_column_bytes16(IntPtr stmt,int i);
    [DllImport(Lib)] private static extern IntPtr sqlite3_errmsg16(IntPtr db);
}
