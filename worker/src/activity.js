// Day numbers are UTC+03 (Damascus). No network addresses or device attributes in storage.
export const dayOf = (now = Date.now()) => Math.floor((now + 3 * 3600000) / 86400000);
const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const cors = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', 'Cache-Control': 'no-store',
};

export async function activity(req, env, path) {
  const store = env.MARKET.get(env.MARKET.idFromName('activity'));
  if (path !== '/activity') {
    const refresh = path === '/metrics/refresh';
    const token = req.headers.get('Authorization') || '';
    const expected = 'Bearer ' + env.STATS_KEY;
    const encode = s => new TextEncoder().encode(s);
    if (req.method !== (refresh ? 'POST' : 'GET') || !env.STATS_KEY || encode(token).length !== encode(expected).length ||
        !crypto.subtle.timingSafeEqual(encode(token), encode(expected))) return json({}, 401);
    if (refresh) return env.MARKET.get(env.MARKET.idFromName('collector')).fetch('https://internal/poll');
    const report = await (await store.fetch('https://internal/report')).json();
    const collector = env.MARKET.get(env.MARKET.idFromName('collector'));
    const audience = await (await collector.fetch('https://internal/audience')).json();
    return json({ ...report, online: audience && Date.now() - audience.at < 150000 ? audience.count : null });
  }
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors, status: 204 });
  if (req.method !== 'POST' || !/^(text\/plain|application\/json)\b/i.test(req.headers.get('Content-Type') || '')) return json({}, 405);
  const length = Number(req.headers.get('Content-Length'));
  if (!length || length > 160) return json({}, 413);
  const body = await req.json().catch(() => null);
  if (!/^[a-f0-9]{32}$/.test(body?.id || '') || typeof body.id !== 'string' ||
      !['start', 'used', 'remove'].includes(body.event)) return json({}, 400);
  const response = await store.fetch('https://internal/record', { method: 'POST',
    body: JSON.stringify({ id: body.id, event: body.event }) });
  return new Response(null, { status: response.status, headers: cors });
}

// SQLite is isolated in one Durable Object. Aggregates are separate from the 30-day deduplication table.
export function record(storage, day, entry) {
  const db = storage.sql;
  db.exec('CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, seen INTEGER NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS days (day INTEGER PRIMARY KEY, active INTEGER, first_seen INTEGER)');
  if (entry === 'clean') {
    db.exec('DELETE FROM devices WHERE seen < ?', day - 29);
    return new Response(null, { status: 204 });
  }
  if (entry) {
    const { id, event } = entry;
    storage.transactionSync(() => {
      if (event === 'remove') {
        db.exec('DELETE FROM devices WHERE id = ?', id);
        return;
      }
      const known = db.exec('SELECT seen FROM devices WHERE id = ?', id).toArray()[0];
      if (known && known.seen >= day) return;
      db.exec('INSERT INTO devices VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET seen=excluded.seen', id, day);
      db.exec('INSERT INTO days VALUES (?,1,?) ON CONFLICT(day) DO UPDATE SET active=active+1, first_seen=first_seen+excluded.first_seen',
        day, !known && event === 'start' ? 1 : 0);
    });
    return new Response(null, { status: 204 });
  }
  const active = db.exec('SELECT COUNT(*) AS month, COUNT(CASE WHEN seen >= ? THEN 1 END) AS week, COUNT(CASE WHEN seen = ? THEN 1 END) AS today FROM devices WHERE seen >= ?',
    day - 6, day, day - 29).one();
  return json({ day, ...active, installs: db.exec('SELECT COALESCE(SUM(first_seen),0) AS n FROM days').one().n,
    series: db.exec('SELECT day,active,first_seen FROM days WHERE day >= ? ORDER BY day', day - 29).toArray() });
}
