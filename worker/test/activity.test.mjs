// Node 22+ SQLite runs the same queries and time boundaries as the Durable Object.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { record, dayOf } from '../src/activity.js';
import { dayInDamascus } from '../../app/www/lib/activity.js';

const db = new DatabaseSync(':memory:');
const storage = {
  sql: { exec(sql, ...params) {
    const rows = db.prepare(sql).all(...params);
    return { one: () => rows[0], toArray: () => rows };
  } },
  transactionSync(fn) { db.exec('BEGIN'); fn(); db.exec('COMMIT'); },
};
const midnight = Date.parse('2026-12-21T21:00:00Z');
assert.equal(dayOf(midnight), dayOf(midnight - 1) + 1);
assert.equal(dayInDamascus(midnight), dayOf(midnight));
assert.equal(dayInDamascus(midnight - 1), dayOf(midnight - 1));
const send = (id, day, event='start') => record(storage, day, {id,event});
const report = day => record(storage, day, null).json();
send('inactive', 1);
send('oldest', 2);
send('monthly', 24);
send('weekly', 25);
send('repeat', 26);
send('repeat', 31, 'used');
send('repeat', 31, 'used');
send('new', 31);
send('new', 31);
let d = await report(31);
assert.deepEqual([d.today,d.week,d.month,d.installs], [2,3,5,6]);
assert.deepEqual(d.series.at(-1),{day:31,active:2,first_seen:1});
record(storage,31,'clean');
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 5);
send('inactive', 32, 'used');
d = await report(32);
assert.deepEqual([d.today,d.week,d.month,d.installs], [1,3,5,6]);
send('inactive', 32, 'remove');
assert.equal((await report(32)).today,0);
assert.equal((await report(32)).installs,6);
console.log('✓ Damascus midnight, deduplication, rolling 7/30 days, retention, return and withdrawal');
db.close();
