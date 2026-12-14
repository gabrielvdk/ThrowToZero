// Kleine melding om Throw to Zero als app (PWA) te installeren.
// Chrome/Edge/Android: eigen knop die de browserdialoog opent (beforeinstallprompt).
// iPhone/iPad en Safari op de Mac: korte uitleg, want daar bestaat geen installatieknop.

const DISMISS_KEY = 'throw-to-zero:install-dismissed';
const SNOOZE_DAYS = 4; // na "Niet nu" / "Begrepen" na een paar dagen opnieuw tonen
const SHOW_DELAY_MS = 3500;

const SHARE_ICON = `<svg class="svg-ic install-share" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Deel-knop"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>`;

function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.matchMedia?.('(display-mode: fullscreen)').matches
    || window.navigator.standalone === true;
}

function isIOS() {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isMacSafari() {
  const ua = navigator.userAgent;
  return /Macintosh/.test(ua) && /Safari\//.test(ua)
    && !/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS|OPR/.test(ua)
    && navigator.maxTouchPoints <= 1;
}

function recentlyDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return at > 0 && Date.now() - at < SNOOZE_DAYS * 24 * 3600 * 1000;
  } catch {
    return false;
  }
}

function rememberDismiss() {
  try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* privémodus */ }
}

export function initInstallPrompt({ canShow, onInstalled }) {
  if (isStandalone()) return { refresh() {} };

  let kind = null; // 'prompt' | 'ios' | 'mac'
  let deferred = null;
  let timerDone = false;
  let closed = recentlyDismissed();

  const el = document.createElement('div');
  el.className = 'install-card';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Throw to Zero installeren');
  document.body.appendChild(el);

  function content() {
    const intro = '<strong>Installeer Throw to Zero</strong>';
    if (kind === 'prompt') {
      return {
        text: `${intro}<span>Als app op je scherm, werkt ook offline.</span>`,
        actions: `<button class="btn-text" data-install="later">Niet nu</button>
                  <button class="btn-filled" data-install="go">Installeren</button>`,
      };
    }
    if (kind === 'ios') {
      return {
        text: `${intro}<span>Tik op ${SHARE_ICON} en kies <b>Zet op beginscherm</b>.</span>`,
        actions: '<button class="btn-tonal" data-install="later">Begrepen</button>',
      };
    }
    return {
      text: `${intro}<span>Kies <b>Archief › Voeg toe aan Dock</b> in de menubalk.</span>`,
      actions: '<button class="btn-tonal" data-install="later">Begrepen</button>',
    };
  }

  function refresh() {
    const show = Boolean(kind) && timerDone && !closed && canShow();
    if (show && !el.dataset.kind) {
      const { text, actions } = content();
      el.innerHTML = `
        <img class="install-icon" src="./icons/icon-192.png" alt="" width="44" height="44">
        <div class="install-text">${text}</div>
        <div class="install-actions">${actions}</div>`;
      el.dataset.kind = kind;
    }
    el.classList.toggle('show', show);
  }

  function close(remember) {
    closed = true;
    if (remember) rememberDismiss();
    refresh();
  }

  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-install]');
    if (!btn) return;
    if (btn.dataset.install === 'later') {
      close(true);
      return;
    }
    if (!deferred) return;
    const prompt = deferred;
    deferred = null;
    close(false);
    prompt.prompt();
    const { outcome } = await prompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
    if (outcome !== 'accepted') rememberDismiss();
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // geen standaard mini-balk van Chrome; wij tonen onze eigen melding
    deferred = e;
    kind = 'prompt';
    delete el.dataset.kind;
    refresh();
  });

  window.addEventListener('appinstalled', () => {
    deferred = null;
    close(false);
    onInstalled?.();
  });

  if (isIOS()) kind = 'ios';
  else if (isMacSafari()) kind = 'mac';

  setTimeout(() => { timerDone = true; refresh(); }, SHOW_DELAY_MS);

  return { refresh };
}
