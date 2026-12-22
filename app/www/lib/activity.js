// Only the visible app may report a day. No push token, hardware ID, account or amounts.
export const dayInDamascus = (now = Date.now()) => Math.floor((now + 10800000) / 86400000);
const preference = 'sarraf.usageChoice', install = 'sarraf.usageKey', counted = 'sarraf.usageCounted';
const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');

export function setupActivity(store, endpoint) {
  if (!endpoint) return;
  const ask = document.getElementById('usageAsk');
  const toggle = document.getElementById('usageEnabled');
  document.getElementById('usageSettings').hidden = false;
  const render = () => {
    const choice = store.get(preference);
    toggle.checked = choice === true;
    ask.hidden = choice !== null;
  };
  let pending = false, lastAttempt = 0;
  async function send() {
    if (document.hidden || !navigator.onLine || pending || !store.get(preference)) return;
    const day = dayInDamascus();
    if (store.get('sarraf.usageDay') === day || Date.now() - lastAttempt < 300000) return;
    let id = store.get(install);
    if (!id) { id = randomKey(); store.set(install, id); }
    if (store.get(install) !== id) return;
    pending = true;
    lastAttempt = Date.now();
    try {
      const ok = await report(id, store.get(counted) ? 'used' : 'start');
      if (ok && store.get(install) === id && store.get(preference)) {
        store.set('sarraf.usageDay', day);
        store.set(counted, true);
      }
    } finally {
      pending = false;
      if (store.get(install) !== id) report(id, 'remove');
    }
  }
  async function report(id, event) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(endpoint + '/activity', {
        method: 'POST', credentials: 'omit', cache: 'no-store', signal: controller.signal,
        headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ id, event }),
      });
      return response.status === 204;
    } catch { return false; } finally { clearTimeout(timeout); }
  }
  function choose(enabled) {
    store.set(preference, enabled);
    render();
    lastAttempt = 0;
    if (enabled) { send(); return; }
    const id = store.get(install);
    store.set(install, null);
    store.set('sarraf.usageDay', null);
    if (id && !pending) report(id, 'remove');
  }
  document.getElementById('usageYes').onclick = () => choose(true);
  document.getElementById('usageNo').onclick = () => choose(false);
  toggle.onchange = () => choose(toggle.checked);
  document.addEventListener('visibilitychange', send);
  window.addEventListener('online', send);
  setInterval(send, 300000);
  render();
  send();
}
