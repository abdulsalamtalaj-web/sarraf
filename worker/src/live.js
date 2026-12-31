// Public subscribers never initiate source fetches. Only the scheduler or the authenticated operator can refresh.
import {sourceURL} from './parser.js';
import dashboard from './stats.html';
import { activity, record, dayOf } from './activity.js';
import { readMarketPhotos } from './photos.js';
import { buildRates, preserveGold, DEFAULTS, list } from './rates.js';

const ROOMS = 8;
const group = (env, name) => env.MARKET.get(env.MARKET.idFromName(name));
const minute = 60000;
const signature = r => JSON.stringify([r.post_time, r.source, r.usd_syp, r.try_syp, r.eur_syp,
  r.try_usd, r.remit, r.gold, r.disagree,r.quotes,r.sources_tried]);
const recent = r => r && Date.now() - Date.parse(r.fetched) < 150000;
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

async function download(url, format) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { 'Accept-Language': 'ar,en' } });
    if (!res.ok) throw new Error('source unavailable');
    return await res[format]();
  } finally {
    clearTimeout(timeout);
  }
}

export default {
  async scheduled(event, env) {
    // Run retention independently, including days without a market bulletin.
    if (Math.floor(event.scheduledTime / minute) % 1440 === 1260) {
      await group(env, 'activity').fetch('https://internal/clean');
    }
    const res = await group(env, 'collector').fetch('https://internal/watch');
    if (!res.ok) throw new Error('Failed to refresh prices');
  },
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (path === '/activity' || path === '/metrics' || path === '/metrics/refresh') return activity(req, env, path);
    if (req.method !== 'GET') return json({ error: 'read only' }, 405);
    if (path === '/stats') return new Response(dashboard, { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self' https://api.github.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff',
    } });
    if (path === '/rates') return group(env, 'collector').fetch('https://internal/rates');
    if (path === '/status') return group(env, 'collector').fetch('https://internal/status');
    if (path !== '/live') return json({ error: 'not found' }, 404);
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'WebSocket required' }, 426);
    return group(env, 'view-' + Math.floor(Math.random() * ROOMS)).fetch(req);
  },
};

export class Market {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    state.blockConcurrencyWhile(async () => {
      this.latest = await state.storage.get('latest');
      if (state.id.name === 'collector') this.audience = await state.storage.get('audience');
    });
  }

  async fx() {
    const saved = await this.state.storage.get('fx');
    if (saved && Date.now() - saved.time < 6 * 3600000) return saved.rates;
    try {
      const data = await download(DEFAULTS.FX_API, 'json');
      if (data.result !== 'success' || !data.rates?.TRY) throw new Error('invalid FX');
      await this.state.storage.put('fx', { time: Date.now(), rates: data.rates });
      return data.rates;
    } catch (err) {
      if (saved && Date.now() - saved.time < 24 * 3600000) return saved.rates;
      throw err;
    }
  }

  // One collector alarm, regardless of audience. Cron restarts it after deployment or interruption.
  async alarm() {
    const res = await this.poll();
    if (!res.ok) console.warn('Source unavailable, retaining the last bulletin');
  }

  async poll() {
    if (this.busy) return json({ busy: true }, 202);
    this.busy = true;
    let ok = false;
    try {
      const result = await this.collect();
      ok = result.ok;
      return result;
    } finally {
      this.busy = false;
      if (this.env.WATCH_ALARMS === '1') {
        const interval = ok && this.audience?.count > 0 ? 15000 : minute;
        await this.state.storage.setAlarm(Date.now() + interval);
      }
    }
  }

  async collect() {
    const channels = list(this.env.CHANNELS || DEFAULTS.CHANNELS);
    // Use the shared page adapter, with a longer site cache than Telegram.
    const next = await buildRates(channels, async ch => {
      if (ch==='sp-today.com' && this.site && Date.now()-this.site.at<120000) return this.site.text;
      const text=await download(sourceURL(ch,'_b='+Math.floor(Date.now()/15000)),'text');
      if (ch==='sp-today.com') this.site={at:Date.now(),text};
      return text;
    },()=>this.fx(),{last:this.latest,readPhotos:readMarketPhotos});
    const post = Date.parse(next.post_time);
    if (next.error || !Number.isFinite(post) || (Date.parse(this.latest?.post_time)<=Date.now()+300000 && post < Date.parse(this.latest?.post_time))) {
      return json({ error: 'no valid bulletin', sources: next.sources_tried?.map(({channel,ok,error})=>({channel,ok,error})) }, 503);
    }
    preserveGold(next,this.latest);
    // Suppress redundant sends and storage writes between one-minute heartbeats.
    if (this.env.WATCH_ALARMS === '1' && this.latest && signature(next) === signature(this.latest)
        && Date.now() - Date.parse(this.latest.fetched) < 50000) return json({ ok: true });
    const body = JSON.stringify(next);
    const sent = await Promise.all(Array.from({length: ROOMS}, async (_, i) => {
      const r = await group(this.env, 'view-' + i).fetch('https://internal/send', { method: 'POST', body });
      if (!r.ok) throw new Error('room unavailable');
      return (await r.json()).count;
    }));
    // Commit only after all rooms acknowledge. Retry partial broadcasts on the next poll.
    await this.state.storage.put('latest', next);
    this.latest = next;
    this.audience = { count: sent.reduce((sum, n) => sum + n, 0), at: Date.now() };
    await this.state.storage.put('audience', this.audience);
    return json({ ok: true });
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/record') return record(this.state.storage, dayOf(), await req.json());
    if (path === '/clean') return record(this.state.storage, dayOf(), 'clean');
    if (path === '/report') return record(this.state.storage, dayOf(), null);
    if (path === '/rates') {
      const r=this.latest, now=Date.now();
      if (!recent(r) || r.parser_v!==3 || Date.parse(r.fetched)>now+300000 || r.stale_fallback)
        return json({error:'no recent check'},503);
      const {sources_tried,rejected,...snapshot}=r;
      return json(snapshot);
    }
    if (path === '/status') {
      const r = this.latest;
      return json({ ok: !!recent(r), fetched: r?.fetched, post_time: r?.post_time, source: r?.source }, recent(r) ? 200 : 503);
    }
    if (path === '/audience') return json(this.audience ?? null);
    if (path === '/watch') {
      const alarm = await this.state.storage.getAlarm();
      if (alarm && alarm > Date.now() - minute && alarm <= Date.now()+minute && recent(this.latest)) return json({ scheduled: true });
      return this.poll();
    }
    if (path === '/poll') return this.poll();
    if (path === '/send') {
      const next = await req.json();
      const sockets = this.state.getWebSockets();
      if (Date.parse(next.fetched) <= Date.parse(this.latest?.fetched)) return json({ count: sockets.length });
      const same = this.latest && signature(next) === signature(this.latest);
      this.latest = next;
      await this.state.storage.put('latest', next);
      const data = JSON.stringify(same ? { checked: next.fetched, post_time: next.post_time } : { rates: next });
      for (const ws of sockets) {
        try { ws.send(data); } catch { try { ws.close(1011, 'reset'); } catch {} }
      }
      return json({ count: sockets.length });
    }
    if (path !== '/live') return json({}, 404);
    const [client, socket] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(socket);
    if (recent(this.latest)) socket.send(JSON.stringify({ rates: this.latest }));
    else socket.send(JSON.stringify({ waiting: true }));
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws) { ws.close(1008, 'read only'); }
  webSocketClose(ws) { ws.close(1000, 'closed'); }
  webSocketError(ws) { ws.close(1011, 'reset'); }
}
