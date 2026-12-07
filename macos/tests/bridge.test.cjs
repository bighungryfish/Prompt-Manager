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
    const frame = documentAt(url, main);
    assert.equal(frame.promptManagerStore, undefined);
    assert.equal(frame.promptManagerUpdater, undefined);
  }
});

test('updater forwards only the selected tag and requires activation for each operation', () => {
  const frame = documentAt(page);
  const requests = [];
  frame.CustomEvent = CustomEvent;
  frame.dispatchEvent = event => { requests.push([event.type, event.detail]); return false; };
  frame.navigator = { userActivation: { isActive: false } };
  const updater = frame.promptManagerUpdater;
  assert.deepEqual(Object.keys(updater).sort(), ['install', 'prepare']);
  assert.throws(() => updater.prepare('v1.2.3'), /点击/);
  frame.navigator.userActivation.isActive = true;
  updater.prepare('v1.2.3', 'ignored URL', 'ignored digest');
  frame.navigator.userActivation.isActive = false;
  assert.throws(() => updater.install(), /点击/);
  frame.navigator.userActivation.isActive = true;
  updater.install('ignored argument');
  assert.deepEqual(requests, [['pm-native-prepare', 'v1.2.3'], ['pm-native-install', null]]);
});

test('isolated WebKit channel admits one operation during a trusted click', () => {
  const listeners = new Map();
  const requests = [];
  const frame = vm.createContext({
    location: { href: page }, navigator: { userActivation: { isActive: true } },
    addEventListener: (type, listener) => listeners.set(type, listener),
    channel: { postMessage: args => requests.push(Array.from(args)) }
  });
  vm.runInContext('window = top = globalThis', frame);
  vm.runInContext('(' + install + ')(' + JSON.stringify(page) + ', channel)', frame);
  const event = { detail: 'v1.2.3', preventDefault() {} };
  const prepare = () => listeners.get('pm-native-prepare')(event);
  const apply = () => listeners.get('pm-native-install')(event);
  prepare();
  listeners.get('click')({ isTrusted: false, eventPhase: 2 });
  apply();
  const click = { isTrusted: true, eventPhase: 2 };
  listeners.get('click')(click);
  click.eventPhase = 0;
  prepare();
  assert.deepEqual(requests, []);
  listeners.get('click')({ isTrusted: true, eventPhase: 2 });
  prepare();
  apply();
  listeners.get('click')({ isTrusted: true, eventPhase: 2 });
  apply();
  assert.deepEqual(requests, [['prepare', 'v1.2.3'], ['install']]);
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
