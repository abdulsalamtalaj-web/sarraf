// ===== مهام الخلفية (@capacitor/background-runner عبر WorkManager) =====
// أندرويد بيشغّل "dailyCheck" تقريباً كل 15 دقيقة (ممكن يتأخر حسب توفير البطارية). المهام:
//  1) إشعارات حسب الوقت (1 لـ 3 باليوم): المواعيد نفسها منبّه دقيق أصلي (MorningAlarm.java).
//     هون بس منجهّز النص بأسعار طازة خلال الساعتين قبل كل موعد، والمنبّه بيقرأ أحدث نص لحظة الإطلاق.
//  2) عند تغيّر السعر: إذا الدولار أو التركي أو الذهب تغيّر أكتر من النسبة المحددة (الافتراضي 1%)،
//     بحد أقصى إشعار كل ساعتين.
//  3) تنبيه سعر محدد: "خبّرني إذا الدولار صار فوق/تحت كذا" — مرة وحدة لكل قيمة.
//  4) الويدجت: يتولّى أندرويد تحديثها. نحتفظ بالمسار الاحتياطي للنسخ الأقدم.
// الإشعار بيعرض بس العملات المفعّلة وبترتيب المستخدم (settings.order).

const DAMASCUS_OFFSET_MIN = 3 * 60; // سوريا على UTC+3 طوال السنة
const PREPARE_BEFORE_MIN = 120;     // نجهّز نص الإشعار خلال الساعتين قبل كل موعد
const CHECK_EVERY_MIN = 14;         // أقل فاصل بين فحصين للتنبيهات
const WIDGET_EVERY_MIN = 29;        // أقل فاصل لتحديث أسعار الويدجت

function kvGet(key) {
  try {
    const r = CapacitorKV.get(key);
    const v = r && typeof r === 'object' ? r.value : r;
    return v ? JSON.parse(v) : null;
  } catch (e) { return null; }
}
function kvSet(key, val) { CapacitorKV.set(key, JSON.stringify(val)); }

function damascusNow(ms) {
  const d = new Date((ms || Date.now()) + DAMASCUS_OFFSET_MIN * 60000);
  return { day: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
const fmt = (v, dec) => {
  if (v == null || !isFinite(v)) return '—';
  const p = Number(v).toFixed(dec).split('.');
  p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return p[1] && +p[1] ? p.join('.') : p[0];
};
const minutesSince = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 60000 : Infinity);
const timesOf = (s) => (Array.isArray(s.times) && s.times.length ? s.times : [s.time || '09:00']).slice(0, 3);
const minOf = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };

// العملات بالإشعار (بالترتيب): المفتاح بنتيجة الأسعار + الاسم + الرمز
const ITEMS = {
  USD: { key: 'usd_syp', label: '💵 الدولار' },
  TRY: { key: 'try_syp', label: '₺ التركي' },
  EUR: { key: 'eur_syp', label: '€ اليورو' },
  SAR: { key: 'sar_syp', remit: true, label: 'الريال السعودي' },
  AED: { key: 'aed_syp', remit: true, label: 'الدرهم الإماراتي' },
  KWD: { key: 'kwd_syp', remit: true, label: 'الدينار الكويتي' },
  JOD: { key: 'jod_syp', remit: true, label: 'الدينار الأردني' },
};
const pairOf = (r, it) => (it.remit ? r.remit && r.remit[it.key] : r[it.key]);
const enabledOrder = (s) => (Array.isArray(s.order) && s.order.length ? s.order : ['USD', 'SYP', 'SYP_OLD', 'TRY', 'EUR', 'GOLD']);

async function fetchTimed(url, ms, asText = false) {
  let timer;
  try {
    return await Promise.race([
      fetch(url).then(res => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return asText ? res.text() : res.json();
      }),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), ms); }),
    ]);
  } finally {
    if (typeof clearTimeout === 'function') clearTimeout(timer);
  }
}

const FX_CACHE_MS = 6 * 3600 * 1000;
async function getRates(s) {
  const bucket = '_b=' + Math.floor(Date.now() / 30000);
  // الـ Worker أولاً؛ القراءة المباشرة من تليجرام احتياط فقط
  if (s.apiUrl) {
    try {
      const sep = s.apiUrl.indexOf('?') >= 0 ? '&' : '?';
      const d = await fetchTimed(s.apiUrl + sep + bucket, 8000);
      if (d && d.parser_v===3 && d.usd_syp) return d;
    } catch (e) { /* ننتقل للقراءة المباشرة */ }
  }
  const page = async (ch) => {
    return fetchTimed(sourceURL(ch,bucket), 9000, true);
  };
  const fx = async () => {
    const cached = kvGet('fxCache');
    if (cached && cached.rates && cached.at && (Date.now() - cached.at) < FX_CACHE_MS) return cached.rates;
    try {
      const rates = (await fetchTimed('https://open.er-api.com/v6/latest/USD', 7000)).rates;
      if (rates) kvSet('fxCache', { at: Date.now(), rates });
      return rates;
    } catch (e) {
      if (cached && cached.rates && Date.now()-cached.at<86400000) return cached.rates;
      throw e;
    }
  };
  const last = kvGet('lastRates');
  const d = await buildRates(s.channels || ['sp-today.com', 'syp2day', 'exchange_Currencyy', 'aboothman33'], page, fx, {
    GOLD_CHANNELS: s.goldChannels || '',
    last: last?.parser_v===3 ? last : null,
  });
  if (d.error) throw new Error(d.error);
  return d;
}

// جلب مع حفظ؛ عند الفشل يرجع آخر سعر محفوظ مع stale=true
function staleQuote(r) {
  const age = minutesSince(r && r.post_time);
  return !r || r.stale_fallback || !Number.isFinite(age) || age < -5 || age >= 240;
}

async function fresh(s) {
  try {
    const r = await getRates(s);
    const old = kvGet('lastRates');
    const pair = r.usd_syp || {};
    if (r.stale_fallback || !(pair.buy >= 50 && pair.sell <= 2000 && pair.buy <= pair.sell)
        || (old && (Date.parse(r.post_time) || 0) < Date.parse(old.post_time))
        || minutesSince(r.post_time) < -5) return { r: old || r, stale: true };
    preserveGold(r,old);
    kvSet('lastRates', r);
    return { r, stale: staleQuote(r) };
  } catch (e) {
    return { r: kvGet('lastRates'), stale: true };
  }
}

async function weeklyVideoLine(s, today) {
  if (!s.contentUrl) return '';
  const last = kvGet('lastVideoDay');
  if (last && (Date.parse(today) - Date.parse(last)) / 86400000 < 7) return '';
  try {
    const c = await fetchTimed(s.contentUrl, 5000);
    const v = c && c.weekly_video;
    if (!v || !v.url) return '';
    kvSet('lastVideoDay', today);
    return '\n🎬 ' + (v.title || 'فيديو جديد') + ': ' + v.url;
  } catch (e) { return ''; }
}

function g21Usd(r, mode) {
  if (!r || !r.gold) return null;
  if (mode === 'buy') return r.gold.usd_buy?.['21']??null;
  if (r.gold.usd && r.gold.usd['21']) return r.gold.usd['21'];
  return null;
}
function g21Syp(r, mode) {
  if (!r || !r.gold) return null;
  if (mode === 'buy' && r.gold.syp_buy && r.gold.syp_buy['21']) return r.gold.syp_buy['21'];
  if (mode !== 'buy' && r.gold.syp && r.gold.syp['21']) return r.gold.syp['21'];
  const u = g21Usd(r, mode);
  return u && r.usd_syp && r.usd_syp[mode] ? u * r.usd_syp[mode] : null;
}
function goldText(s, r) {
  const mode = s.mode === 'sell' ? 'sell' : 'buy';
  const cur = s.goldCur || 'USD', ratio = Number(s.oldPerNew) || 100;
  const u21 = g21Usd(r, mode), g21 = g21Syp(r, mode);
  if (!g21 && !u21) return '';
  let t;
  if (cur === 'USD') t = '$' + fmt(u21 != null ? u21 : (g21 / r.usd_syp[mode]), 2);
  else if (cur === 'TRY' && r.try_syp) t = fmt(g21 / r.try_syp[mode], 0) + ' ₺';
  else if (cur === 'SYP_OLD') t = fmt(g21 * ratio, 0) + ' ل.س قديمة';
  else t = fmt(g21, 0) + ' ل.س';
  return '🥇 غرام عيار 21: ' + t + (r.gold.estimated ? ' (تقديري)' : '');
}

// نص الإشعار: العملات المفعّلة بترتيب المستخدم + الذهب إذا مفعّل
function morningBody(s, r, stale) {
  const lines = [];
  for (const id of enabledOrder(s)) {
    if (id === 'GOLD') { const g = goldText(s, r); if (g) lines.push(g); continue; }
    const it = ITEMS[id];
    if (!it) continue; // الليرة السورية نفسها ما إلها سطر
    const p = pairOf(r, it);
    if (p) lines.push(it.label + ': ' + fmt(p.buy, 2) + ' / ' + fmt(p.sell, 2) + ' ل.س');
  }
  if (!lines.length) lines.push('💵 الدولار: ' + fmt(r.usd_syp.buy, 2) + ' / ' + fmt(r.usd_syp.sell, 2) + ' ل.س');
  if (stale) lines.push('⚠️ آخر سعر محفوظ — تعذّر التحديث');
  return lines.join('\n');
}

async function prepareMorning(s, r, stale, key) {
  if (!r) return false;
  const body = morningBody(s, r, stale) + await weeklyVideoLine(s, key.slice(0, 10));
  kvSet('morningBody', { body, at: Date.now() });
  kvSet('preparedKey', key);
  return true;
}

// أقرب موعد جاي خلال نافذة التجهيز: { key: 'يوم|وقت' } أو null
function upcomingSlot(s, ms) {
  const now = damascusNow(ms);
  let best = null;
  for (const t of timesOf(s)) {
    let before = minOf(t) - now.minutes;
    if (before <= 0) before += 1440; // الموعد بكرا (أو بعد نص الليل)
    if (before > PREPARE_BEFORE_MIN) continue;
    const day = damascusNow((ms || Date.now()) + before * 60000).day;
    if (!best || before < best.before) best = { before, key: day + '|' + t };
  }
  return best;
}

// تنبيه سعر محدد: يرجع true إذا انبعت إشعار
async function checkAlert(s, r) {
  const a = s.alert;
  if (!a || !a.enabled || !(a.value > 0) || !r || !r.usd_syp || !allowsAlert(r,'usd_syp')) return false;
  const mode = s.mode === 'sell' ? 'sell' : 'buy';
  const price = r.usd_syp[mode];
  const sig = a.dir + ':' + a.value;
  if (kvGet('alertFired') === sig) return false; // نفس التنبيه انبعت قبل
  const hit = a.dir === 'below' ? price <= a.value : price >= a.value;
  if (!hit) return false;
  await CapacitorNotifications.schedule([{
    id: 950,
    title: 'صرّاف – تنبيه السعر',
    body: 'الدولار صار ' + fmt(price, 2) + ' ل.س (' + (a.dir === 'below' ? 'تحت' : 'فوق') + ' ' + fmt(a.value, 2) + ')',
    scheduleAt: new Date(Date.now() + 1000),
    smallIcon: 'ic_stat_sarraf',
    autoCancel: true,
  }]);
  kvSet('alertFired', sig);
  return true;
}

// عند تغيّر السعر: الدولار/التركي/الذهب (المفعّلين) مقارنة بآخر سعر بلّغنا عنه
async function checkChange(s, r) {
  const c = s.change;
  if (!c || !c.enabled || !r || !r.usd_syp || r.disagree || r.source_kind==='manual') return false;
  const pct = Number(c.pct) > 0 ? Number(c.pct) : 1;
  const minMs = (Number(c.minHours) > 0 ? Number(c.minHours) : 2) * 3600000;
  const mode = s.mode === 'sell' ? 'sell' : 'buy';
  const order = enabledOrder(s);
  const cur = {};
  if (order.indexOf('USD') >= 0) cur.USD = r.usd_syp[mode];
  if (order.indexOf('TRY') >= 0 && r.try_syp) cur.TRY = r.try_syp[mode];
  if (order.indexOf('GOLD') >= 0 && !staleQuote(r.gold)) { const g = g21Syp(r, mode); if (g) cur.GOLD = g; }
  for(const [k,name] of [['USD','usd_syp'],['GOLD','gold'],['TRY','try_syp']]){
    const q=r.quotes?.[name];
    if(!allowsAlert(r,name==='gold'?'gold_21':name))delete cur[k];
  }
  const base = kvGet('changeBase');
  if (!base) { kvSet('changeBase', cur); return false; }
  const names = { USD: 'الدولار', TRY: 'التركي', GOLD: 'غرام 21' };
  const moved = [];
  for (const k of Object.keys(cur)) {
    if (!base[k] || !cur[k]) continue;
    const d = ((cur[k] - base[k]) / base[k]) * 100;
    if (Math.abs(d) >= pct) moved.push((d > 0 ? '▲ ' : '▼ ') + names[k] + ' ' + (d > 0 ? '+' : '') + d.toFixed(1) + '% → ' + fmt(cur[k], k === 'GOLD' ? 0 : 2) + ' ل.س');
  }
  if (!moved.length) {kvSet('changeBase',{...cur,...base});return false;}
  const last = kvGet('changeAt') || 0;
  if (Date.now() - last < minMs) return false; // حد أقصى إشعار كل ساعتين (والأساس بيضل متل ما هو)
  await CapacitorNotifications.schedule([{
    id: 960,
    title: 'صرّاف – تغيّر السعر',
    body: moved[0],
    largeBody: moved.join('\n'),
    scheduleAt: new Date(Date.now() + 1000),
    smallIcon: 'ic_stat_sarraf',
    autoCancel: true,
  }]);
  kvSet('changeBase', cur);
  kvSet('changeAt', Date.now());
  return true;
}

// الفحص الدوري
addEventListener('dailyCheck', async (resolve, reject) => {
  try {
    const s = kvGet('settings') || {};
    const last = kvGet('lastRates');
    const age = minutesSince(last && last.fetched);

    const slot = s.enabled ? upcomingSlot(s) : null;
    const needMorning = !!(slot && kvGet('preparedKey') !== slot.key);
    const needAlert = s.alert && s.alert.enabled && kvGet('alertFired') !== s.alert.dir + ':' + s.alert.value;
    const needChange = s.change && s.change.enabled;
    const needWidget = !s.nativeWidgets && kvGet('widgetOn') === true && age >= WIDGET_EVERY_MIN;
    const needBgKeepFresh = s.bgRefresh === true && age >= WIDGET_EVERY_MIN; // تحديث تلقائي بالخلفية للتطبيق حتى بدون ويدجت
    if (!s.urgent && !s.recovery && !Object.values(s.alerts||{}).some(x=>x.enabled) && !needMorning && !needAlert && !needChange && !needWidget && !needBgKeepFresh) return resolve();

    // The native widget may have just fetched the quote. Check alerts even then.
    const { r, stale } = age >= 0 && age < CHECK_EVERY_MIN && last && last.usd_syp
      ? { r: last, stale: staleQuote(last) } : await fresh(s);
    if (needMorning) await prepareMorning(s, r, stale, slot.key);
    await extendedAlerts(s,r,stale);
    if (!stale && !r.disagree) { await checkAlert(s, r); await checkChange(s, r); }
    resolve();
  } catch (e) { console.error('dailyCheck', e); reject(e); }
});

// حفظ الإعدادات القادمة من التطبيق
addEventListener('configure', (resolve, reject, args) => {
  try {
    const prev = kvGet('settings') || {};
    const next = Object.assign({}, prev, args || {});
    // تغيير الأوقات بيسمح بتجهيز نص جديد
    if (JSON.stringify(timesOf(prev)) !== JSON.stringify(timesOf(next))) kvSet('preparedKey', '');
    // تغيير نسبة التغيّر أو العملات المفعّلة: أساس جديد للمقارنة
    if (prev.mode!==next.mode||JSON.stringify(prev.change || null) !== JSON.stringify(next.change || null)
      || JSON.stringify(prev.order || null) !== JSON.stringify(next.order || null)) CapacitorKV.remove('changeBase');
    kvSet('settings', next);
    resolve();
  } catch (e) { reject(e); }
});

// تجهيز نص الإشعار فوراً (زر "إشعار تجريبي" — بعده التطبيق بيطلق الإشعار الأصلي)
addEventListener('prepareNow', async (resolve, reject) => {
  try {
    const s = kvGet('settings') || {};
    const { r, stale } = await fresh(s);
    await prepareMorning(s, r, stale, damascusNow().day + '|now');
    resolve({ ok: !!r });
  } catch (e) { reject(e); }
});

// فحص التنبيهات فوراً (بعد ما يحفظها المستخدم)
addEventListener('alertNow', async (resolve, reject) => {
  try {
    const s = kvGet('settings') || {};
    const { r, stale } = await fresh(s);
    await extendedAlerts(s,r,stale);
    const sent = stale || r.disagree ? false : await checkAlert(s, r);
    if (!stale) await checkChange(s, r);
    resolve({ sent });
  } catch (e) { reject(e); }
});

addEventListener('watchTick',async(resolve,reject)=>{
  try{
    const s=kvGet('settings')||{};
    const {r,stale}=await fresh(s);
    await extendedAlerts(s,r,stale);
    if(!stale&&!r.disagree){await checkAlert(s,r);await checkChange(s,r);}
    resolve({ok:!stale});
  }catch(e){reject(e);}
});
addEventListener('widgetFetch', async (resolve,reject) => {
  try {
    const s=kvGet('settings')||{};
    resolve(await getRates({...s,apiUrl:''}));
  } catch(e) {reject(e);}
});

async function extendedAlerts(s,r,stale) {
  if(stale||!r||r.disagree||r.source_kind==="manual"){if(s.recovery)kvSet('outage',true);return;}
  const mode=s.mode==='sell'?'sell':'buy';
  const notify=async (id,body)=>CapacitorNotifications.schedule([{id,title:'صرّاف',body,smallIcon:'ic_stat_sarraf',autoCancel:true,scheduleAt:new Date(Date.now()+1000)}]);
  if(s.urgent){
    const shift=marketShift(r,kvGet('shift44')||{});
    kvSet('shift44',shift.next);if(shift.body)await notify(985,shift.body);
  }else kvSet('shift44',{});
  if(s.recovery&&kvGet('outage')){await notify(970,'رجعت نشرات السوق');kvSet('outage',false);}
  for(const [idx,key] of ['EUR','TRY','G21','G18','G24','SAR','AED','JOD','KWD'].entries()){
    const a=s.alerts?.[key],done='hit.'+key;
    if(!a?.enabled){kvSet(done,null);continue;}
    const sig=[mode,a.dir,a.value].join('/');
    if(!(a.value>0)||kvGet(done)===sig)continue;
    const k=key.slice(1), g=r.gold, gold=key[0]==='G';
    const q=r.quotes?.[gold?'gold_'+k:key.toLowerCase()+'_syp']||(gold?r.quotes?.gold:null);
    if(!allowsAlert(r,gold?'gold_'+k:key.toLowerCase()+'_syp'))continue;
    if(gold&&(!g||q?.status==='derived'||staleQuote(q||g)))continue;
    const p=gold? (mode==='buy'?g.syp_buy?.[k]:g.syp?.[k])??((mode==='buy'?g.usd_buy?.[k]:g.usd?.[k])*r.usd_syp[mode])
      : (r[key.toLowerCase()+'_syp']||r.remit?.[key.toLowerCase()+'_syp'])?.[mode];
    if(!(p>0)||!(a.dir==='below'?p<=a.value:p>=a.value))continue;
    await notify(971+idx,(gold?'ذهب '+k:key)+' وصل إلى '+fmt(p,3)+' ل.س');
    kvSet(done,sig);
  }
}
addEventListener('quoteArrived',async (resolve,reject,args)=>{
  try{
    const s=kvGet('settings')||{},r=args.rates;
    await extendedAlerts(s,r,staleQuote(r));
    if(!staleQuote(r)&&!r.disagree){await checkAlert(s,r);await checkChange(s,r);}
    resolve();
  }catch(e){reject(e);}
});
