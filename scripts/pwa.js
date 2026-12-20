/* Progressive Web App Registration & Install Prompt Controller */
(() => {
  'use strict';
  let deferredPrompt = null;

  function showInstall(show) {
    const desk = document.getElementById('bcInstallBtn');
    const mob = document.getElementById('bcMoreInstall');
    if (desk) desk.hidden = !show;
    if (mob) mob.hidden = !show;
  }

  async function promptInstall() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try { await deferredPrompt.userChoice; } catch {}
    deferredPrompt = null;
    showInstall(false);
  }

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    showInstall(true);
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    showInstall(false);
    window.BC?.toast('Breakout Charts installed');
  });

  function wire() {
    document.getElementById('bcInstallBtn')?.addEventListener('click', promptInstall);
    document.getElementById('bcMoreInstall')?.addEventListener('click', () => {
      document.getElementById('bcMoreDialog')?.close();
      promptInstall();
    });
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire, { once: true });
  else wire();
})();
