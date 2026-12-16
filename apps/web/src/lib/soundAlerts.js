let sharedAudioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume?.().catch(() => {});
  }
  return sharedAudioCtx;
}

function playToneSequence(steps = []) {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    const baseTime = ctx.currentTime;
    for (const step of steps) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = baseTime + (step.delay || 0);
      const dur = step.duration || 0.12;
      osc.type = step.type || 'sine';
      osc.frequency.setValueAtTime(step.freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(step.volume || 0.06, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Plays a clean, subtle dual-note execution chime on order/swap fills.
 */
export function playFillChime() {
  return playToneSequence([
    { freq: 659.25, delay: 0, duration: 0.09, volume: 0.055 },
    { freq: 880, delay: 0.07, duration: 0.14, volume: 0.06 }
  ]);
}

/**
 * Plays a distinct three-note ascending chime when a user price alert triggers.
 */
export function playAlertChime() {
  return playToneSequence([
    { freq: 587.33, delay: 0, duration: 0.09, volume: 0.06, type: 'triangle' },
    { freq: 783.99, delay: 0.085, duration: 0.1, volume: 0.065, type: 'triangle' },
    { freq: 1046.5, delay: 0.175, duration: 0.18, volume: 0.06, type: 'sine' }
  ]);
}

export async function requestNotificationPermission() {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission || 'default';
  }
}

export function sendBrowserNotification(title, body = '') {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return false;
  if (Notification.permission !== 'granted') return false;
  try {
    new Notification(String(title || 'Bitmae Alert'), {
      body: String(body || ''),
      icon: '/icons/icon-192.png'
    });
    return true;
  } catch {
    return false;
  }
}
