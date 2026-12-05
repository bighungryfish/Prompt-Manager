// Portable UI check for development hosts without WKWebView. The Mac smoke
// test exercises the native transport and SQLite in the actual WebKit view.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

test('dist migrates a local workspace and writes a UI-created project through the bridge', {
  skip: !process.env.CHROMIUM_BIN && 'Set CHROMIUM_BIN to a local Chrome or Edge executable'
}, () => {
  const mac = path.resolve(__dirname, '..');
  const out = path.join(mac, 'build');
  fs.mkdirSync(out, { recursive: true });
  const temp = fs.mkdtempSync(path.join(out, '.ui-'));
  try {
    const page = path.join(temp, 'index.html');
    fs.cpSync(path.join(mac, '../dist'), temp, { recursive: true });
    fs.copyFileSync(path.join(mac, 'bridge.js'), path.join(temp, 'bridge.js'));
    const key = 'promptbench.workspace.1';
    const legacy = { projects: [{ id: 'old', name: 'Migrated', prompts: [], modules: [] }], projectId: 'old' };
    fs.writeFileSync(path.join(temp, 'setup.js'), `
      localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify(legacy))});
      let stored = {revision: 0, data: null};
      window.prompt = (method, argument) => {
        if (method === 'pm.read') return JSON.stringify(stored);
        if (method === 'pm.revision') return String(stored.revision);
        if (method !== 'pm.write') throw Error(method);
        const [expected, json] = JSON.parse(argument);
        if (expected !== stored.revision) return '-1';
        stored = {revision: expected + 1, data: JSON.parse(json)};
        return String(stored.revision);
      };
      installPromptManager(${JSON.stringify(pathToFileURL(page).href)});
    `);
    fs.writeFileSync(path.join(temp, 'check.js'), `
      const before = JSON.parse(promptManagerStore.read());
      if (before.data.projects[0].name !== 'Migrated') throw Error('Migration failed');
      document.querySelector('[data-do="newProject"]').click();
      document.querySelector('#dialog input[name=name]').value = 'UI write 一';
      document.querySelector('#dialog-form').requestSubmit();
      const after = JSON.parse(promptManagerStore.read());
      if (after.revision <= before.revision || !after.data.projects.some(p => p.name === 'UI write 一')) throw Error('UI write failed');
      if (JSON.parse(localStorage.getItem(${JSON.stringify(key)})).projects.length !== 1) throw Error('Migration key overwritten');
      document.body.dataset.bridgeSmoke = 'passed';
    `);
    const html = fs.readFileSync(page, 'utf8').replace('<head>', '<head><script src="bridge.js"></script><script src="setup.js"></script>')
      .replace('</body>', '<script src="check.js"></script></body>');
    fs.writeFileSync(page, html);
    const run = spawnSync(process.env.CHROMIUM_BIN, ['--headless', '--disable-gpu', '--disable-background-networking',
      '--no-first-run', '--no-default-browser-check', '--disable-sync', '--user-data-dir=' + path.join(temp, 'profile'),
      '--dump-dom', pathToFileURL(page).href], { encoding: 'utf8', timeout: 30000, windowsHide: true, maxBuffer: 4000000 });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(run.stdout.includes('data-bridge-smoke="passed"'), 'UI did not confirm migration and CAS save');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
});
