const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const install = fs.readFileSync(path.join(__dirname, '../bridge.js'), 'utf8');
const page = 'file:///Applications/Prompt%20Manager.app/dist/index.html';
const key = 'promptbench.workspace.1';

function documentAt(url, main = true, updateReply = () => null) {
  const values = new Map();
  class Storage {
    getItem(k) { return values.get(k) ?? null; }
    setItem(k, v) { values.set(k, v); }
  }
  const state = { revision: 0, data: null };
  const context = vm.createContext({ Storage, location: { href: url }, localStorage: new Storage() });
  context.window = context;
  context.addEventListener = (type, listener) => {
    if (type === 'click') context.onCapturedClick = listener;
  };
  vm.runInContext(main ? 'window.top = window' : 'window.top = {}', context);
  context.prompt = (method, payload) => {
    if (method.startsWith('pm.update.fixture.')) return updateReply(method, payload);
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
  vm.runInContext('(' + install + ')(' + JSON.stringify(page) + ', "pm.update.fixture")', context);
  return context;
}

test('only the trusted top document gets the bridge', () => {
  for (const [url, main] of [[page, false], [page + '?other', true], ['https://example.org/', true]]) {
    const frame = documentAt(url, main);
    assert.equal(frame.promptManagerStore, undefined);
    assert.equal(frame.promptManagerUpdater, undefined);
  }
});

test('each trusted click sends one acknowledged native prompt with only the selected tag or no arguments', () => {
  const requests = [];
  const frame = documentAt(page, true, (method, payload) => { requests.push([method, payload]); return 'accepted'; });
  frame.prompt = () => { throw Error('page prompt used'); };
  const updater = frame.promptManagerUpdater;
  assert.deepEqual(Object.keys(updater).sort(), ['install', 'prepare']);
  assert.throws(() => updater.prepare('v1.2.3'), /点击/);
  frame.onCapturedClick({ isTrusted: false, eventPhase: 2 });
  assert.throws(() => updater.install(), /点击/);
  frame.onCapturedClick({ isTrusted: true, eventPhase: 0 });
  assert.throws(() => updater.install(), /点击/);
  frame.onCapturedClick({ isTrusted: true, eventPhase: 2 });
  updater.prepare('v1.2.3', 'ignored URL', 'ignored digest');
  assert.throws(() => updater.install(), /点击/);
  frame.onCapturedClick({ isTrusted: true, eventPhase: 2 });
  updater.install('ignored argument');
  assert.deepEqual(requests, [['pm.update.fixture.prepare', 'v1.2.3'], ['pm.update.fixture.install', '']]);
});

test('missing acknowledgement is reported synchronously', () => {
  const frame = documentAt(page);
  frame.onCapturedClick({ isTrusted: true, eventPhase: 2 });
  assert.throws(() => frame.promptManagerUpdater.install(), /未确认/);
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
