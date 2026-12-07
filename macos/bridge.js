function installPromptManager(trustedPage, updateChannel) {
  'use strict';
  if (window !== window.top || location.href !== trustedPage) return;

  // Only WebKit's isolated content world receives the native message handler.
  if (updateChannel) {
    let clicked = false;
    window.addEventListener('click', event => { clicked = event.isTrusted; }, true);
    for (const operation of ['prepare', 'install']) {
      window.addEventListener('pm-native-' + operation, event => {
        if (!clicked || !navigator.userActivation.isActive) return;
        clicked = false;
        event.preventDefault();
        updateChannel.postMessage(operation === 'install' ? ['install'] : ['prepare', event.detail]);
      });
    }
    return;
  }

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
  function update(operation, detail = null) {
    if (!navigator.userActivation.isActive ||
        window.dispatchEvent(new CustomEvent('pm-native-' + operation, { detail, cancelable: true }))) {
      throw new Error('请点击对应的更新按钮后重试。');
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
