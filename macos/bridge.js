function installPromptManager(trustedPage) {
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
}
