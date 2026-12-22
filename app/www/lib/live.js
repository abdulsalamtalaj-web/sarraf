// The stream is foreground-only. A successful handshake alone is not evidence of a fresh quote.
export function liveFeed({ endpoint, enabled, accept, check, fallback }) {
  let socket, retry, watchdog, failures = 0, last = 0;
  const allowed = () => endpoint && !document.hidden && navigator.onLine && enabled();
  function stop() {
    clearTimeout(retry);
    clearTimeout(watchdog);
    const old = socket;
    socket = null;
    if (old) old.close();
    last = 0;
  }
  function recover() {
    stop();
    if (!allowed()) return;
    const delay = Math.min(300000, 6000 * 2 ** Math.min(6, failures++));
    retry = setTimeout(start, delay * (.8 + .4 * Math.random()));
    fallback();
  }
  function start() {
    if (!allowed() || !window.WebSocket) return false;
    if (socket) return true;
    clearTimeout(retry);
    let ws;
    try { ws = new WebSocket(endpoint.replace(/^https:/, 'wss:') + '/live'); }
    catch { return false; }
    socket = ws;
    watchdog = setTimeout(recover, 4500);
    ws.onclose = () => { if (socket === ws) recover(); };
    ws.onmessage = event => {
      if (socket !== ws || !allowed() || typeof event.data !== 'string' || event.data.length > 65536) return;
      let packet;
      try { packet = JSON.parse(event.data); } catch { return; }
      if (packet.waiting) {
        fallback();
        clearTimeout(watchdog);
        watchdog = setTimeout(recover, 145000);
        return;
      }
      const time = Date.parse(packet.rates?.fetched || packet.checked);
      if (!Number.isFinite(time) || time < Date.now() - 150000 || time > Date.now() + 300000 || time <= last) return;
      if (packet.rates ? !accept(packet.rates) : !last || !check(packet)) return;
      last = time;
      clearTimeout(watchdog);
      watchdog = setTimeout(recover, 145000);
      failures = 0;
    };
    return true;
  }
  return { start, stop, fresh: () => !!socket && !!last && Date.now() - last < 150000 };
}
