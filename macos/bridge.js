function installPromptManager(trustedPage, updatePrompt) {
  'use strict';
  if (window !== window.top || location.href !== trustedPage) return;

  // Capture the built-in before the workbench defines its own prompt helper.
  const nativePrompt = window.prompt.bind(window);
  function call(method, text = '') {
    const reply = nativePrompt('pm.' + method, text);
    if (reply == null) throw new Error('Prompt Manager could not complete ' + method);
    return reply;
  }

  const store = Object.freeze({
    read() { return call('read'); },
    revision() { return Number(call('revision')); },
    write(expectedRevision, jsonString) {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
          typeof jsonString !== 'string') throw new TypeError('Invalid workspace write');
      return Number(call('write', JSON.stringify([expectedRevision, jsonString])));
    }
  });
  Object.defineProperty(window, 'promptManagerStore', { value: store });
  if (!updatePrompt) return;
  // Capture the real click in the same document as the Settings handler.
  // eventPhase returns to NONE after dispatch, even if the page retains the event.
  let click;
  window.addEventListener('click', event => { click = event.isTrusted ? event : null; }, true);
  function update(operation, text = '') {
    if (!click?.eventPhase) throw new Error('请点击对应的更新按钮后重试。');
    click = null;
    if (nativePrompt(updatePrompt + '.' + operation, text) !== 'accepted') {
      throw new Error('应用未确认更新请求，请重试。');
    }
  }
  Object.defineProperty(window, 'promptManagerUpdater', { value: Object.freeze({
    prepare(tag) {
      if (typeof tag !== 'string') throw new TypeError('版本标签无效。');
      update('prepare', tag);
    },
    install() { update('install'); }
  }) });
}
