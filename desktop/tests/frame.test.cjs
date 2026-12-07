const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');

test('only active user actions post update commands, and native status leaves grips alone', () => {
  const messages = [], events = [];
  let receive;
  const host = {postMessage: m => messages.push(m), addEventListener: (_, fn) => { receive = fn; }};
  const grip = {dataset: {}, append() {}, setAttribute() {}, addEventListener() {}};
  const document = {createElement: () => grip, body: {append() {}, classList: {toggle() {}}}};
  const window = {chrome: {webview: host}, addEventListener() {}, dispatchEvent: e => events.push(e)};
  const navigator = {userActivation: {isActive: false}};
  vm.runInNewContext(readFileSync(require.resolve('../frame.js'), 'utf8'), {
    window, document, navigator, CustomEvent: class { constructor(type, {detail}) { Object.assign(this, {type, detail}); } }
  });
  const updater = window.promptManagerUpdater;
  updater.prepare('v1.2.3');
  updater.install();
  assert.deepEqual(messages, ['frame-ready']);
  navigator.userActivation.isActive = true;
  updater.prepare('v1.2.3');
  updater.install();
  assert.deepEqual(messages.slice(1), ['update-prepare:v1.2.3', 'update-install']);
  receive({data: 'resize-on'});
  receive({data: {type: 'pm-update', detail: {state: 'ready'}}});
  assert.equal(grip.hidden, false);
  assert.equal(events.at(-1).type, 'pm-update');
  assert.equal(events.at(-1).detail.state, 'ready');
});
