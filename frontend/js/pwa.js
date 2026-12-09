let deferredInstallPrompt = null;

function setInstallButtonsVisible(visible) {
  document.querySelectorAll('[data-install-app-btn]').forEach(btn => {
    btn.style.display = visible ? 'block' : 'none';
  });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => {
      console.warn('Service worker registration failed:', err.message);
    });
  });
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  setInstallButtonsVisible(true);
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  setInstallButtonsVisible(false);
});

document.addEventListener('click', async event => {
  const btn = event.target.closest('[data-install-app-btn]');
  if (!btn || !deferredInstallPrompt) return;

  btn.disabled = true;
  try {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
  } finally {
    deferredInstallPrompt = null;
    setInstallButtonsVisible(false);
    btn.disabled = false;
  }
});
