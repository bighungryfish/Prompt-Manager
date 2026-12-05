import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export function databasePath() {
  const override = process.env.PROMPT_MANAGER_DB;
  if (override) {
    if (!path.isAbsolute(override)) throw new Error('PROMPT_MANAGER_DB must be an absolute path');
    return override;
  }
  const base = process.platform === 'win32' ? (process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local')) :
    process.platform === 'darwin' ? path.join(homedir(), 'Library/Application Support') :
    (process.env.XDG_DATA_HOME || path.join(homedir(), '.local/share'));
  return path.join(base, 'Prompt Manager', 'workspace.sqlite3');
}

export function openStore(file = databasePath()) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=2500; CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL)');
  const select = db.prepare('SELECT revision,data FROM workspace WHERE id=1');
  // A desktop migration or another Agent may initialize the same file concurrently.
  db.prepare('INSERT INTO workspace(id,revision,data) VALUES(1,1,?) ON CONFLICT(id) DO NOTHING')
    .run(JSON.stringify({projects:[],deletedProjects:[],branches:{}}));
  const update = db.prepare('UPDATE workspace SET revision=revision+1,data=? WHERE id=1');
  return {
    run(write, action) {
      if (write) db.exec('BEGIN IMMEDIATE');
      try {
        const row = select.get();
        if (!row) throw new Error('工作区记录缺失，请重新连接 MCP 服务。');
        const workspace = JSON.parse(row.data);
        const result = action(workspace, row.revision);
        if (write) {
          update.run(JSON.stringify(workspace));
          db.exec('COMMIT');
        }
        return result;
      } catch (e) {
        if (write) db.exec('ROLLBACK');
        throw e;
      }
    },
    close() { db.close(); },
  };
}
