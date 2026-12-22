// Runs the shipping Worker in workerd on loopback. Every outbound request is intercepted.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';
import WebSocket from 'ws';

const total = Number(process.argv[2] || 50);
assert(Number.isInteger(total) && total > 0 && total <= 12000);
const start = Date.now() - 120000;
let phase = 0, pageCalls = 0, fxCalls = 0;
const servers = Array.from({length: Math.ceil(total / 6000)}, () => new Miniflare(convertV4MiniflareOptions({
  host: '127.0.0.1', port: 0, compatibilityDate: '2025-10-01',
  modules: ["live", "activity", "rates", "parser"].map(name => ({ type: "ESModule", path: fileURLToPath(new URL("../src/" + name + ".js", import.meta.url)) }))
    .concat({ type: 'Text', path: fileURLToPath(new URL('../src/stats.html', import.meta.url)), contents: readFileSync(new URL('../src/stats.html', import.meta.url),'utf8') }),
  durableObjects: { MARKET: { className: 'Market', useSQLite: true } },
  bindings: { CHANNELS: 'sampleA,sampleB', STATS_KEY: 'test-only' },
  outboundService: async request => {
    const url = new URL(request.url);
    if (url.hostname === 'open.er-api.com') {
      fxCalls++;
      return Response.json({ result: 'success', rates: { TRY: 43, EUR: .88, SAR: 3.75 } });
    }
    if (url.hostname !== 't.me') return new Response('', { status: 403 });
    pageCalls++;
    const second = url.pathname.endsWith('B');
    const stamp = new Date(start + (second ? 1000 : 0) + phase * 10000).toISOString();
    const buy = second ? 148 + phase : 146;
    return new Response('<div class="tgme_widget_message_wrap" data-post="x/1"><time datetime="' + stamp +
      '"></time><div class="tgme_widget_message_text">الدولار<br>شراء ' + buy + '<br>مبيع ' + (buy + 1) +
      '<br>التركي<br>شراء 2.91<br>مبيع 2.95</div></div>');
  },
})));
const peers = [];
let initial = 0, dropped = 0, invalid = 0, duplicates = 0, checked = 0, sent;
const times = [];
async function waitFor(fn) {
  const limit = Date.now() + 30000;
  while (!fn()) {
    if (Date.now() > limit || dropped || invalid) throw new Error(JSON.stringify({initial,dropped,invalid,checked,received:times.length}));
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
try {
  const urls = await Promise.all(servers.map(mf => mf.ready));
  const workers = await Promise.all(servers.map(mf => mf.getWorker()));
  const poll = () => Promise.all(workers.map(worker => worker.scheduled({ cron: '* * * * *' })));
  const mf = servers[0], url = urls[0];
  for (const endpoint of urls) assert.equal(endpoint.hostname, '127.0.0.1');
  assert.equal((await mf.dispatchFetch(new URL('/send', url))).status, 404);
  assert.equal((await mf.dispatchFetch(new URL('/poll', url), { method: 'POST' })).status, 405);
  const report = async () => (await mf.dispatchFetch(new URL('/metrics', url), {headers:{Authorization:'Bearer test-only'}})).json();
  const activity = async (id,event) => (await mf.dispatchFetch(new URL('/activity', url),
    {method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({id,event})})).status;
  assert.equal((await mf.dispatchFetch(new URL('/metrics', url))).status,401);
  assert.equal(await activity('bad','start'),400);
  assert.equal(await activity('a'.repeat(32),'start'),204);
  assert.equal(await activity('a'.repeat(32),'start'),204);
  assert.equal(await activity('b'.repeat(32),'start'),204);
  const stats = await report();
  assert.deepEqual([stats.today,stats.week,stats.month,stats.installs],[2,2,2,2]);
  assert(!JSON.stringify(stats).includes('a'.repeat(32)));
  assert.equal(await activity('a'.repeat(32),'remove'),204);
  assert.equal((await report()).today,1);
  // One stats database serves the entire simulated audience. A second pass exercises retries.
  const started = performance.now();
  for (const event of ['start','used']) {
    for (let offset = 0; offset < total; offset += 100) {
      const ids = Array.from({length: Math.min(100, total - offset)}, (_,i) => (offset+i).toString(16).padStart(32,'0'));
      const codes = await Promise.all(ids.map(id => activity(id, event)));
      assert(codes.every(code => code === 204));
    }
    const current = await report();
    assert.equal(current.installs, total + 2);
    assert.equal(current.today, total + 1);
    assert.equal(current.week, current.today);
    assert.equal(current.month, current.today);
  }
  const activityMs = Math.round(performance.now() - started);
  console.error('tested activity', total, 'twice in', activityMs, 'ms');
  await poll();
  assert.equal((await mf.dispatchFetch(new URL('/status', url))).status, 200);
  const opened = performance.now();
  while (peers.length < total) {
    const stop = Math.min(total, peers.length + 200);
    while (peers.length < stop) {
      const socket = new WebSocket('ws://' + urls[peers.length % servers.length].host + '/live', { perMessageDeflate: false });
      peers.push(socket);
      let previous = 0;
      socket.on('error', err => { if (!dropped) console.error(err.message); dropped++; });
      socket.on('close', () => dropped++);
      socket.on('message', raw => {
        const { rates, checked: time } = JSON.parse(raw);
        if (time && previous === 149) { checked++; return; }
        const value = rates?.usd_syp?.buy;
        if (value === previous) duplicates++;
        else if (value === 148 && previous === 0) initial++;
        else if (value === 149 && previous === 148) times.push(performance.now() - sent);
        else invalid++;
        previous = value;
      });
    }
    await waitFor(() => initial >= stop);
    if (stop % 2000 === 0) console.error("connected", stop);
  }
  assert.equal(pageCalls, 2 * servers.length);
  phase = 1;
  sent = performance.now();
  await poll();
  await waitFor(() => times.length === total);
  await poll();
  await waitFor(() => checked === total);
  assert.equal(pageCalls, 6 * servers.length);
  assert.equal(fxCalls, servers.length);
  assert.equal(dropped + invalid + duplicates, 0);
  times.sort((a,b) => a-b);
  const percentile = p => Math.round(times[Math.ceil(total * p) - 1]);
  console.log(JSON.stringify({ servers: servers.length, total, initial, delivered: times.length, checked, dropped, invalid, duplicates,
    activityRequests: total * 2, activityMs, rampMs: Math.round(sent-opened), p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99),
    maxMs: percentile(1), pageCalls, fxCalls }, null, 2));
} finally {
  for (const s of peers) s.terminate();
  await Promise.all(servers.map(mf => mf.dispose()));
}
