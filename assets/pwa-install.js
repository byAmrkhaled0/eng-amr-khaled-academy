/* Capture the browser's one-use install prompt before deferred scripts load. */
(function () {
  'use strict';
  let pending = null;
  let prompting = false;
  let installed = false;
  const buttons = new Set();
  const standalone = () => installed || window.navigator.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;

  function syncButtons() {
    for (const button of buttons) {
      if (!button.isConnected) { buttons.delete(button); continue; }
      button.hidden = standalone();
      button.style.display = standalone() ? 'none' : '';
      button.disabled = prompting;
    }
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    pending = event;
    syncButtons();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    pending = null;
    syncButtons();
  });

  function bind(button, showHelp) {
    if (!button) return;
    buttons.add(button);
    button.onclick = async () => {
      if (prompting || standalone()) return;
      if (!pending) { showHelp?.(); return; }
      const event = pending;
      pending = null;
      prompting = true;
      syncButtons();
      try {
        // Must run directly within the user's click gesture.
        await event.prompt();
        await event.userChoice;
      } catch (_) {
        showHelp?.();
      } finally {
        prompting = false;
        syncButtons();
      }
    };
    syncButtons();
  }
  window.TechnoMindsInstall = { bind };
})();
