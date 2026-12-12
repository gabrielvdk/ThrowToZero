/**
 * Beheert de Screen Wake Lock API zodat het tabletscherm aan blijft tijdens het darten.
 */
export function createWakeLockController(onStatusChange = () => {}) {
  let sentinel = null;
  let desired = false;

  const isSupported = () =>
    typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  async function request() {
    if (!isSupported()) {
      onStatusChange({ supported: false, active: false });
      return false;
    }
    try {
      sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        sentinel = null;
        onStatusChange({ supported: true, active: false });
      });
      onStatusChange({ supported: true, active: true });
      return true;
    } catch {
      onStatusChange({ supported: true, active: false });
      return false;
    }
  }

  async function setEnabled(enabled) {
    desired = Boolean(enabled);
    if (desired) {
      await request();
    } else if (sentinel) {
      try {
        await sentinel.release();
      } catch {
        // Negeer
      }
      sentinel = null;
      onStatusChange({ supported: isSupported(), active: false });
    }
  }

  function handleVisibilityChange() {
    if (desired && document.visibilityState === 'visible' && !sentinel) {
      request();
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return {
    isSupported,
    setEnabled,
    isActive: () => Boolean(sentinel),
  };
}
