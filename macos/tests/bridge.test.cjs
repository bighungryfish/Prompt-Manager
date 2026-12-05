const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const install = fs.readFileSync(path.join(__dirname, '../bridge.js'), 'utf8');
const page = 'file:///Applications/Prompt%20Manager.app/dist/index.html';
const key = 'promptbench.workspace.1';

function documentAt(url, main = true) {
  const values = new Map();
  class Storage {
    getItem(k) { return values.get(k) ?? null; }
    setItem(k, v) { values.set(k, v); }
  }
  const state = { revision: 0, data: null };
  const context = vm.createContext({ Storage, location: { href: url }, localStorage: new Storage() });
  context.window = context;
  vm.runInContext(main ? 'window.top = window' : 'window.top = {}', context);
  context.prompt = (method, payload) => {
    switch (method) {
      case 'pm.read': return JSON.stringify(state);
      case 'pm.revision': return String(state.revision);
      case 'pm.write': {
        const [expected, json] = JSON.parse(payload);
        if (expected !== state.revision) return '-1';
        state.data = JSON.parse(json);
        return String(++state.revision);
      }
      default: throw Error(method);
    }
  };
  vm.runInContext('(' + install + ')(' + JSON.stringify(page) + ')', context);
  return context;
}

test('only the trusted top document gets the bridge', () => {
  for (const [url, main] of [[page, false], [page + '?other', true], ['https://example.org/', true]]) {
    assert.equal(documentAt(url, main).promptManagerStore, undefined);
  }
});

test('synchronous revision, JSON envelope, CAS and independent migration storage', () => {
  const { promptManagerStore: store, localStorage: storage } = documentAt(page);
  assert.equal(store.read(), '{"revision":0,"data":null}');
  assert.equal(store.revision(), 0);
  assert.equal(storage.getItem(key), null);
  storage.setItem(key, '{"text":"一"}');
  assert.equal(store.revision(), 0);
  assert.equal(store.write(0, storage.getItem(key)), 1);
  assert.equal(store.write(1, '{"projects":[]}'), 2);
  assert.equal(store.write(1, '{}'), -1);
  assert.equal(storage.getItem(key), '{"text":"一"}');
  assert.deepEqual(JSON.parse(store.read()), { revision: 2, data: { projects: [] } });
  storage.setItem('another-key', 'value');
  assert.equal(storage.getItem('another-key'), 'value');
  assert.equal(store.revision(), 2);
});
