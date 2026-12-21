import assert from 'node:assert/strict';
import { priceTrace } from '../www/lib/dashboard.js';

const now = Date.parse('2026-12-21T14:00:00Z');
const point = (hours, usd_buy) => ({ t: new Date(now - hours * 3600000).toISOString(), usd_buy });
assert.equal(priceTrace([], 150, now), null);
assert.equal(priceTrace([point(25, 170), point(0, 151)], 150, now), null);
assert.equal(priceTrace([point(1, 150)], 150, now).change, 0);
assert.equal(priceTrace([point(2, 150), point(1, 151)], 153, now).change, 2);
assert.equal(priceTrace([point(2, 150), point(1, null)], 147, now).change, -2);
console.log('✓ سعر الشراء، السجل الفارغ والقديم وحالات الصعود والهبوط والثبات');
