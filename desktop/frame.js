// The WebView owns mouse input below the caption. Transparent targets let the
// host start a native resize without reserving any space around the workspace.
const host = window.chrome.webview;
const grips = document.createElement('div');
grips.className = 'window-grips';
grips.setAttribute('aria-hidden', 'true');
for (const edge of ['w', 'e', 's', 'sw', 'se']) {
  const grip = document.createElement('i');
  grip.dataset.edge = edge;
  grips.append(grip);
}
document.body.append(grips);
host.addEventListener('message', event => {
  grips.hidden = event.data !== 'resize-on';
  document.body.classList.toggle('maximized', event.data === 'resize-off');
});
host.postMessage('frame-ready');
grips.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.target.dataset.edge) return;
  event.preventDefault();
  host.postMessage(event.target.dataset.edge);
});

// A modal dialog's backdrop sits above the regular grips.
window.addEventListener('pointerdown', event => {
  if (grips.hidden || event.button !== 0 || !event.target.matches('dialog:modal')) return;
  const side = event.clientX < 4 ? 'w' : event.clientX >= innerWidth - 4 ? 'e' : '';
  const edge = (event.clientY >= innerHeight - 4 ? 's' : '') + side;
  if (edge) {
    event.preventDefault();
    host.postMessage(edge);
  }
}, true);
