/*
 * pwa.js — service worker registration + "install as an app" hint.
 */
(function () {
  'use strict';

  // ---------- service worker (offline shell + cached feed) ----------
  var canSW = 'serviceWorker' in navigator && (
    location.protocol === 'https:' || location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' || location.hostname === '[::1]'
  );
  if (canSW) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () { /* ignore */ });
    });
  }

  // ---------- install banner ----------
  var banner = document.getElementById('installBanner');
  var text = document.getElementById('installText');
  var installBtn = document.getElementById('installBtn');
  var dismissBtn = document.getElementById('installDismiss');
  if (!banner || !text || !installBtn || !dismissBtn) return;

  var DISMISS_KEY = 'sieve:install-dismissed';
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;
  var dismissed = false;
  try { dismissed = localStorage.getItem(DISMISS_KEY) === '1'; } catch (e) { /* ignore */ }
  var deferred = null;

  function show(msg, withButton) {
    if (standalone || dismissed) return;
    text.textContent = msg;
    installBtn.hidden = !withButton;
    banner.hidden = false;
  }
  function hideForever() {
    banner.hidden = true;
    dismissed = true;
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch (e) { /* ignore */ }
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    show('Install Sieve as an app — full screen, its own icon, works offline.', true);
  });
  window.addEventListener('appinstalled', function () {
    banner.hidden = true;
  });

  installBtn.addEventListener('click', function () {
    if (!deferred) return;
    try {
      deferred.prompt();
      deferred.userChoice.then(function () { deferred = null; banner.hidden = true; })
        .catch(function () { /* ignore */ });
    } catch (e) { /* ignore */ }
  });
  dismissBtn.addEventListener('click', hideForever);

  if (standalone || dismissed) return;

  // iOS Safari never fires beforeinstallprompt — explain the Share sheet instead.
  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isOtherIOSBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  if (isIOS && !isOtherIOSBrowser) {
    setTimeout(function () {
      show('Install Sieve: tap Share, then “Add to Home Screen”.', false);
    }, 1200);
    return;
  }

  // Android Chrome fires beforeinstallprompt within a couple of seconds when eligible.
  window.addEventListener('load', function () {
    setTimeout(function () {
      if (banner.hidden && !deferred) {
        show('Tip: Sieve installs as an app — look for “Install app” or “Add to Home Screen” in your browser menu.', false);
      }
    }, 3500);
  });
})();
