import {setupAppleInstall} from './lib/photo-sheet.js';
import {entry,bindAmounts,exact} from './lib/amount-choice.js';
import {labels,historyPoint,series,dailyReport,observations} from './lib/history.js';
import {setupPush} from './lib/web-push.js';
import {setupWallet} from './lib/wallet.js';
import {bids} from './lib/portfolio.js';
let paintWallet;
import {readPhotos} from './lib/bulletin.js';
import {phonePhoto} from './lib/phone-photos.js';
import { setupActivity } from './lib/activity.js';
import { liveFeed } from './lib/live.js';
// صرّاف 3.3 — منطق التطبيق: الأسعار، الذهب، التحويل، قديم⇄جديد، ترتيب العملات، الرسم البياني، المشاركة،
// الإشعارات (أوقات + تغيّر السعر + سعر محدد)، الويدجت، القائمة، البطاقة الطبية، التحديث من GitHub
import { priceTrace, setupDashboard } from './lib/dashboard.js';
import { buildRates, preserveGold, photoDecision, allowsAlert,trackLayout,marketShift } from './lib/rates.js';
import { normalizeDigits, parseAmount, sourceURL } from './lib/parser.js';
import { SOCIAL_ICONS } from './lib/social-icons.js';
import { amountToWords } from './lib/words.js';
import { lineChart } from './lib/chart.js';
import { drawShareImage } from './lib/share-image.js';

const CFG = window.APP_CONFIG;
const Cap = window.Capacitor;
const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
const P = (name) => (isNative && Cap.Plugins ? Cap.Plugins[name] : null);
const RUNNER_LABEL = 'com.liraconverter.app.daily';
const RATIO = Number(CFG.OLD_PER_NEW) || 100; // 1 جديدة = RATIO قديمة
const WORKER_REFRESH = (CFG.REFRESH_SECONDS || 60) * 1000;          // مع الـ Worker
const DIRECT_REFRESH = (CFG.DIRECT_REFRESH_SECONDS || 300) * 1000;  // القراءة المباشرة (احتياط)
const DEV_TAPS = 7;

const LS = {
  rates: 'lira.rates', prev: 'lira.prevRates', prevG: 'lira.prevGold', okAt: 'lira.lastOkAt',
  src: 'lira.src', karat: 'lira.karat', mode: 'lira.mode', amount: 'lira.amount',
  api: 'lira.api', channels: 'lira.channels', resKarat: 'lira.resKarat',
  tab: 'sarraf.tab', goldCur: 'sarraf.goldCurV2', gcGrams: 'sarraf.gcGrams', gcKarat: 'sarraf.gcKarat', gcFee: 'sarraf.gcFee', gcFeeCur: 'sarraf.gcFeeCur',
  onFlip: 'sarraf.onFlip', onOld: 'sarraf.onOld',
  launches: 'sarraf.launches', tipHiddenAt: 'sarraf.tipHiddenAt', notifyPrompted: 'sarraf.notifyPrompted',
  notify: 'sarraf.notify', alert: 'sarraf.alert', dev: 'sarraf.dev', hist: 'sarraf.history',
  chartWhat: 'sarraf.chartWhat', chartDays: 'sarraf.chartDays',
  remote: 'sarraf.remoteConfig', otaReady: 'sarraf.otaReadyBuild', otaPath: 'sarraf.otaPath',
  order: 'sarraf.order', gcDir: 'sarraf.gcDir', change: 'sarraf.change', updSkip: 'sarraf.updSkip',
  tipsOn: 'sarraf.tipsOn', wvDismissed: 'sarraf.wvDismissedV2', wvPos: 'sarraf.wvPos', wvCache: 'sarraf.wvCache',
  runnerSig: 'sarraf.runnerSig', fxCache: 'sarraf.fxCache', lastUpdAt: 'sarraf.lastUpdAt', lastTipAt: 'sarraf.lastTipAt',
};
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// ================= تقليل الحركة =================
const mq = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null;
let reduceMotion = !!(mq && mq.matches);
mq?.addEventListener?.('change', (e) => { reduceMotion = e.matches; document.documentElement.classList.toggle('reduce-motion', reduceMotion); });
document.documentElement.classList.toggle('reduce-motion', reduceMotion);

// ================= العملات والذهب =================
// rate = كم ليرة جديدة تساوي وحدة واحدة. flag = ملف SVG داخل التطبيق
const F = (c) => `img/flags/${c}.svg`;
const CURRENCIES = [
  { id: 'USD', name: 'دولار أمريكي', code: 'USD', flag: F('us'), fam: 'usd', dec: 2, rate: (r, m) => r.usd_syp?.[m] },
  { id: 'SYP', name: 'ليرة سورية جديدة', code: 'ل.س', flag: F('sy'), fam: 'syp', dec: 2, rate: () => 1 },
  { id: 'SYP_OLD', name: 'ليرة سورية قديمة', code: 'ل.س قديمة', flag: F('sy'), fam: 'syp', dec: 0, rate: () => 1 / RATIO },
  { id: 'TRY', name: 'ليرة تركية', code: 'TRY', flag: F('tr'), fam: 'try', dec: 2, rate: (r, m) => r.try_syp?.[m] },
  { id: 'EUR', name: 'يورو', code: 'EUR', flag: F('eu'), fam: 'eur', dec: 2, rate: (r, m) => r.eur_syp?.[m] },
  // عملات الحوالات: محسوبة من السعر العالمي × دولار السوق
  { id: 'SAR', name: 'ريال سعودي', code: 'SAR · محسوب', flag: F('sa'), fam: 'remit', dec: 2, remit: true, rate: (r, m) => r.remit?.sar_syp?.[m] },
  { id: 'AED', name: 'درهم إماراتي', code: 'AED · محسوب', flag: F('ae'), fam: 'remit', dec: 2, remit: true, rate: (r, m) => r.remit?.aed_syp?.[m] },
  { id: 'KWD', name: 'دينار كويتي', code: 'KWD · محسوب', flag: F('kw'), fam: 'remit', dec: 2, remit: true, rate: (r, m) => r.remit?.kwd_syp?.[m] },
  { id: 'JOD', name: 'دينار أردني', code: 'JOD · محسوب', flag: F('jo'), fam: 'remit', dec: 2, remit: true, rate: (r, m) => r.remit?.jod_syp?.[m] },
];
const GOLD_SRC = { id: 'GOLD', name: 'ذهب', flag: '🥇', fam: 'gold' };
const GOLD_ITEMS = [
  { k: '21', name: 'غرام عيار 21', unit: 'غرام', main: true },
  { k: '18', name: 'غرام عيار 18', unit: 'غرام' },
  { k: '24', name: 'غرام عيار 24', unit: 'غرام' },
  { k: 'lira', name: 'الليرة الذهب', sub: '8 غرام عيار 21', unit: 'ليرة' },
];
const GOLD_CURS = {
  USD: { sym: '$', dec: 2 }, TRY: { sym: '₺', dec: 0 }, SYP: { sym: 'ل.س', dec: 0 }, SYP_OLD: { sym: 'ل.س قديمة', dec: 0 },
};
const RATE_KEYS = ['usd_syp', 'eur_syp', 'try_syp', 'try_usd'];
const CITY_AR = { damascus: 'دمشق', aleppo: 'حلب', idlib: 'إدلب', homs: 'حمص', hama: 'حماة', latakia: 'اللاذقية', hasakah: 'الحسكة', qamishli: 'القامشلي', deir: 'دير الزور', daraa: 'درعا', sweida: 'السويداء', raqqa: 'الرقة', tartus: 'طرطوس' };
const flagHtml = (f) => (f && f.startsWith('img/') ? `<img src="${f}" alt="" decoding="async">` : f || '');

// ================= ترتيب العملات وإخفاؤها =================
// [{id, on}] لكل العملات + قسم الذهب. لازم تضل عملة وحدة مفعّلة على الأقل.
const ORDER_IDS = [...CURRENCIES.map((c) => c.id), 'GOLD'];
function getOrder() {
  const saved = store.get(LS.order) || [];
  const out = saved.filter((o) => ORDER_IDS.includes(o.id));
  for (const id of ORDER_IDS) if (!out.find((o) => o.id === id)) out.push({ id, on: true });
  return out;
}
const isOn = (id) => getOrder().find((o) => o.id === id)?.on !== false;
const enabledIds = () => getOrder().filter((o) => o.on).map((o) => o.id);
// مفتاح كل عملة بنتيجة الأسعار (للإشعار والويدجت والمشاركة)
const PRICE_KEY = { USD: 'usd_syp', TRY: 'try_syp', EUR: 'eur_syp', SAR: 'sar_syp', AED: 'aed_syp', KWD: 'kwd_syp', JOD: 'jod_syp' };
const SHORT_NAME = { USD: 'الدولار', TRY: 'التركي', EUR: 'اليورو', SAR: 'الريال السعودي', AED: 'الدرهم الإماراتي', KWD: 'الدينار الكويتي', JOD: 'الدينار الأردني' };
const priceOf = (r, id) => { const k = PRICE_KEY[id]; return k ? (r?.[k] || r?.remit?.[k] || null) : null; };
// عملات أجنبية مفعّلة بالترتيب (بدون الليرة السورية نفسها) — للمشاركة والإشعار والويدجت
const foreignEnabled = (r) => enabledIds().filter((id) => PRICE_KEY[id] && (!r || priceOf(r, id)));

// سعر وحدة الذهب بالدولار مباشرة من نشرة التليجرام أو الواتساب (يدعم شراء/مبيع)
function goldUsd(r, k, mode) {
  const g = r?.gold;
  if (!g) return null;
  if (k === 'ounce') return g.ounce_usd ?? null;
  if (mode === 'buy') return g.usd_buy?.[k]??(g.syp_buy?.[k]?g.syp_buy[k]/r.usd_syp.sell:null);
  if (g.usd?.[k] != null) return g.usd[k];
  const s = (mode === 'buy' && g.syp_buy?.[k] != null) ? g.syp_buy[k] : g.syp?.[k];
  return s && r.usd_syp?.[mode] ? s / r.usd_syp[mode] : null;
}
// سعر وحدة الذهب بالليرة الجديدة: المحلي بالسوري إن وُجد، وإلا (سعر الغرام بالدولار من النشرة × سعر الدولار)
function goldSyp(r, k, mode) {
  const g = r?.gold;
  if (!g) return null;
  if (k === 'ounce') return g.ounce_usd && r.usd_syp?.[mode] ? g.ounce_usd * r.usd_syp[mode] : null;
  if (mode === 'buy') return g.syp_buy?.[k]??(g.usd_buy?.[k]?g.usd_buy[k]*r.usd_syp.buy:null);
  if (g.syp?.[k] != null) return g.syp[k];
  const u = goldUsd(r, k, mode);
  return u && r.usd_syp?.[mode] ? u * r.usd_syp[mode] : null;
}
// تحويل قيمة بالليرة الجديدة إلى عملة عرض الذهب، بنفس وضع الشراء/المبيع
function sypTo(cur, syp, r, mode) {
  if (syp == null) return null;
  if (cur === 'SYP') return syp;
  if (cur === 'SYP_OLD') return syp * RATIO;
  if (cur === 'USD') return r.usd_syp?.[mode] ? syp / r.usd_syp[mode] : null;
  if (cur === 'TRY') return r.try_syp?.[mode] ? syp / r.try_syp[mode] : null;
  return null;
}
function goldIn(r, k, cur, mode) {
  if (cur === 'USD') return goldUsd(r, k, mode);
  return sypTo(cur, goldSyp(r, k, mode), r, mode);
}

function isValidRates(r) {
  if (!r || !r.usd_syp || r.parser_v!==3 || !Date.parse(r.post_time) || Date.parse(r.post_time)>Date.now()+300000) return false;
  const { buy, sell } = r.usd_syp;
  if (!Number.isFinite(buy) || !Number.isFinite(sell) || buy < 50 || sell > 2000 || sell < buy) return false;
  // رفض أي كاش قديم مسموم (مثل 36/36 أو رقم وحيد بدون تركي ويورو)
  if (Math.abs(buy - sell) < 1e-6 && !r.try_syp && !r.eur_syp) return false;
  return true;
}
function recalcRemit(oldRemit, usdSyp) {
  if (!oldRemit || !usdSyp) return null;
  const out = {};
  for (const [k, item] of Object.entries(oldRemit)) {
    if (item && Number.isFinite(item.per_usd) && item.per_usd > 0) {
      out[k] = {
        buy: Math.round((usdSyp.buy / item.per_usd) * 10000) / 10000,
        sell: Math.round((usdSyp.sell / item.per_usd) * 10000) / 10000,
        per_usd: item.per_usd,
      };
    }
  }
  return Object.keys(out).length ? out : null;
}
function sanitizeCachedRates(r) {
  if (!isValidRates(r)) return null;
  // إزالة أي سعر ذهب قديم كان محسوباً من البورصة العالمية (gold-api) حتى يظهر سعر نشرة تلغرام/واتساب مباشرة
  if (r.gold && r.gold.source === 'gold-api') r = { ...r, gold: null };
  // ضمان توافق عملات الحوالات دائماً مع سعر الدولار المعروض
  if (r.remit) r = { ...r, remit: recalcRemit(r.remit, r.usd_syp) };
  return r;
}

// The runner keeps an independent native copy. Recover the previous good local
// bulletin immediately if the primary entry is missing or unreadable at startup.
const cachedRates = sanitizeCachedRates(store.get(LS.rates));
const restoredRates = cachedRates || sanitizeCachedRates(store.get(LS.prev));
const state = {
  rates: restoredRates,
  prev: sanitizeCachedRates(store.get(LS.prev)),
  prevG: sanitizeCachedRates(store.get(LS.prevG)),
  lastOkAt: (cachedRates && store.get(LS.okAt)) || restoredRates?.fetched || restoredRates?.post_time,
  src: store.get(LS.src, 'USD'),
  karat: store.get(LS.karat, '21'),
  resKarat: store.get(LS.resKarat, '21'),
  mode: store.get(LS.mode, 'buy'),
  tab: store.get(LS.tab, 'convert'),
  goldCur: store.get(LS.goldCur, CFG.GOLD_DEFAULT_CURRENCY || 'USD'),
  gcKarat: store.get(LS.gcKarat, '21'),
  gcDir: store.get(LS.gcDir, 'g2m'), // g2m: غرامات ← سعر | m2g: مبلغ ← غرامات
  gcFeeCur: store.get(LS.gcFeeCur, 'USD'), // عملة أجرة الصياغة: 'USD' افتراضياً أو عملة العرض الحالية 'CUR'
  onFlip: store.get(LS.onFlip, false), // false: القديم فوق (المُدخل) والجديد تحت
  chartWhat: store.get(LS.chartWhat, 'usd'),
  chartDays: store.get(LS.chartDays, 7),
  remoteHist: null,
  via: null,          // 'worker' | 'direct'
  suspect: null,      // سعر مرفوض بالفحص المنطقي
  online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  loading: false,
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// تخزين مسبق لمنسّقات الأرقام والتاريخ (يمنع إنشاء مئات الكائنات أثناء الحركة ويمنع التجمّد على أندرويد)
const numFmtCache = new Map();
function fmtNum(v, dec, minDec = 0) {
  if (v == null || !isFinite(v)) return '—';
  const key = `${dec}:${minDec}`;
  let f = numFmtCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat('en-US', { minimumFractionDigits: minDec, maximumFractionDigits: dec });
    numFmtCache.set(key, f);
  }
  return f.format(v);
}
let damascusTimeFmt = null;
function fmtTime(iso) {
  if (!iso) return '—';
  try {
    if (!damascusTimeFmt) {
      damascusTimeFmt = new Intl.DateTimeFormat('ar-SY-u-nu-latn', { timeZone: 'Asia/Damascus', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
    }
    return damascusTimeFmt.format(new Date(iso));
  } catch { return new Date(iso).toLocaleString(); }
}
function plural(n, one, two, few) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${one}`;
}
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'هلأ';
  if (m < 60) return 'من ' + plural(m, 'دقيقة', 'دقيقتين', 'دقايق');
  const h = Math.round(m / 60);
  if (h < 48) return 'من ' + plural(h, 'ساعة', 'ساعتين', 'ساعات');
  return 'من ' + plural(Math.round(h / 24), 'يوم', 'يومين', 'أيام');
};


// ================= عدّاد الأرقام (count-up) بدون تسرّب إطارات =================
const shown = new Map(); // آخر قيمة معروضة لكل مفتاح
const activeAnim = new Map(); // مفتاح → { raf, end } لإلغاء أي حركة قديمة قبل إعادة البناء
function stopNumAnim(key) {
  const prev = activeAnim.get(key);
  if (!prev) return;
  cancelAnimationFrame(prev.raf);
  clearTimeout(prev.end);
  activeAnim.delete(key);
}
function setNum(el, key, value, dec, animate) {
  if (!el) return;
  stopNumAnim(key);
  const prev = shown.get(key);
  shown.set(key, value);
  const txt = (v) => fmtNum(v, dec);
  if (!animate || reduceMotion || prev == null || value == null || !isFinite(prev) || prev === value) { el.textContent = txt(value); return; }
  const t0 = performance.now(), D = 260;
  const rec = { raf: 0, end: 0 };
  const step = (t) => {
    if (!el.isConnected) { stopNumAnim(key); return; }
    const p = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - p, 3);
    el.textContent = txt(prev + (value - prev) * e);
    if (p < 1) rec.raf = requestAnimationFrame(step);
    else activeAnim.delete(key);
  };
  rec.raf = requestAnimationFrame(step);
  // ضمان القيمة النهائية حتى لو توقفت الإطارات (التطبيق بالخلفية)
  rec.end = setTimeout(() => { cancelAnimationFrame(rec.raf); activeAnim.delete(key); if (el.isConnected) el.textContent = txt(value); }, D + 40);
  activeAnim.set(key, rec);
}
function fillNums(root, animate) {
  root.querySelectorAll('[data-k]').forEach((el) => {
    const v = el.dataset.v === '' ? null : Number(el.dataset.v);
    setNum(el, el.dataset.k, v, Number(el.dataset.dec || 2), animate);
  });
}
const numSpan = (key, v, dec, cls = '') => `<span class="${cls}" data-k="${key}" data-v="${v == null || !isFinite(v) ? '' : v}" data-dec="${dec}">${fmtNum(shown.has(key) ? shown.get(key) : v, dec)}</span>`;

// ================= لمس: اهتزاز خفيف =================
let lastHaptic = 0;
function haptic() {
  const H = P('Haptics');
  if (!H || Date.now() - lastHaptic < 60) return;
  lastHaptic = Date.now();
  H.impact({ style: 'LIGHT' }).catch(() => {});
}
function toast(msg, ms = 1800) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, ms);
}

// فتح الروابط الخارجية بعد التحقق من أن البروتوكول آمن (https فقط)
async function openExternal(url) {
  if (!url || !/^https?:\/\//i.test(String(url).trim())) return;
  const L = P('AppLauncher');
  if (L) { try { await L.openUrl({ url }); return; } catch (e) { console.warn(e); } }
  window.open(url, '_blank', 'noopener');
}

// ================= جلب الأسعار =================
function apiUrl() {
  if(CFG.WEB_PREVIEW||CFG.PUBLIC_WEB) return location.origin+"/rates";
  const configured = (store.get(LS.api) ?? CFG.API_URL ?? '').trim();
  if (configured) return configured;
  // في معاينة المتصفح المحلية فقط (dev-server): استخدم /rates المحلي تلقائياً بدل فشل CORS
  if (!isNative && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) return location.origin + '/rates';
  return '';
}
// القنوات: اختيار المطوّر من الإعدادات المخفية، وإلا الإعدادات عن بعد (/update)، وإلا config.js
function channels() {
  const c = store.get(LS.channels);
  if (Array.isArray(c) && c.length) return c;
  const r = store.get(LS.remote);
  // Upgrade the previous remote defaults without touching explicit owner overrides.
  if (!Array.isArray(r?.channels) || !r.channels.length ||
      r.channels.join(',')==='exchange_Currencyy,aboothman33') return CFG.CHANNELS;
  return r.channels;
}
function workerPath(path) {
  const a = apiUrl();
  if (!a) return '';
  try { const u = new URL(a); u.pathname = path; u.search = ''; return u.toString(); } catch { return ''; }
}
function contentUrl() { return CFG.TIPS_URL || CFG.CONTENT_URL || workerPath('/content'); }
// فحص فوري (<1ms) لتوفر الشبكة لمنع أي تجمّد عند فتح التطبيق بلا إنترنت
async function checkOnlineFast() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const N = P('SarrafNative');
  if (N?.isOnline) {
    try {
      const r = await Promise.race([
        N.isOnline(),
        new Promise((res) => setTimeout(() => res({ online: true }), 400)),
      ]);
      if (r && r.online === false) return false;
    } catch {}
  }
  return true;
}

// fetch مع مهلة صارمة (Promise.race + AbortController) حتى لا يتجمّد التطبيق إذا تجاهل CapacitorHttp إلغاء الطلب
async function fetchWithTimeout(url, ms = 8500, read = res => {
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}) {
  const ctl = new AbortController();
  let timerId = null;
  const timeoutP = new Promise((_, rej) => {
    timerId = setTimeout(() => {
      try { ctl.abort(); } catch {}
      rej(new Error('network timeout'));
    }, ms);
  });
  try {
    return await Promise.race([
      // أبق المهلة فعالة حتى يكتمل جسم الرد، فقد يصل رأسه ثم ينقطع الاتصال.
      fetch(url, { cache: 'no-store', signal: ctl.signal }).then(read),
      timeoutP,
    ]);
  } finally {
    clearTimeout(timerId);
  }
}
const FX_CACHE_MS = 6 * 3600 * 1000; // أسعار الصرف العالمية للحوالات تتحدث يومياً: كاش 6 ساعات يقلل الضغط 98%
async function fetchFxCached() {
  const cached = store.get(LS.fxCache);
  if (cached && cached.rates && cached.at && (Date.now() - cached.at) < FX_CACHE_MS) {
    return cached.rates;
  }
  try {
    const j = await fetchWithTimeout('https://open.er-api.com/v6/latest/USD', 6000);
    if (j && j.rates) {
      store.set(LS.fxCache, { at: Date.now(), rates: j.rates });
      return j.rates;
    }
  } catch (e) {
    if (cached?.rates && Date.now()-cached.at<86400000) return cached.rates; // احتياط من الكاش عند تعذّر الشبكة
    throw e;
  }
  return cached?.rates && Date.now()-cached.at<86400000 ? cached.rates : null;
}

class SuspectError extends Error { constructor(msg, rejected, fromWorker) { super(msg); this.rejected = rejected; this.fromWorker = fromWorker; } }
async function fetchFromWorker(url, manual = false) {
  // في التحديث التلقائي نستخدم نافذة 30 ثانية حتى يستفيد CDN/Cloudflare Edge من الكاش لمئات الآلاف من المستخدمين
  const tok = manual ? `_t=${Date.now()}` : `_b=${Math.floor(Date.now() / 30000)}`;
  const { res, d } = await fetchWithTimeout(url + (url.includes('?') ? '&' : '?') + tok, 8000,
    async res => ({ res, d: await res.json() }));
  if (d && d.rejected && !d.usd_syp) throw new SuspectError(d.error, d.rejected, true); // الـ Worker شغال بس السعر مشبوه
  if (!res.ok || !isValidRates(d)) throw new Error('worker ' + res.status);
  return d;
}
async function fetchDirect(manual = false) {
  // في التحديث التلقائي نجمع الطلبات ضمن نافذة 30 ثانية؛ وفي السحب اليدوي كسر كاش فوري
  const tok = manual ? `_t=${Date.now()}` : `_b=${Math.floor(Date.now() / 30000)}`;
  const page = ch => fetchWithTimeout(sourceURL(ch,tok), 8500, res => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  });
  const last = isValidRates(state.rates)
    ? state.rates
    : null;
  const d = await buildRates(channels(), page, fetchFxCached, { GOLD_CHANNELS: CFG.GOLD_CHANNELS || '', last, readPhotos:html=>readPhotos(html,phonePhoto) });
  if (d.error) { if (d.rejected) throw new SuspectError(d.error, d.rejected, false); throw new Error(d.error); }
  return d;
}

// مزامنة فورية من الأسعار التي جلبها التطبيق في الخلفية (بمقارنة وقت النشرة الفعلي وليس وقت الجلب فقط)
async function syncFromBackground() {
  const N = P('SarrafNative');
  if (!N?.getBackgroundRates) return false;
  try {
    const res = await N.getBackgroundRates();
    if (!res?.ratesJson) return false;
    const bg = sanitizeCachedRates(JSON.parse(res.ratesJson));
    if (!bg) return false;
    const bgPost = Date.parse(bg.post_time || '') || 0;
    const curPost = Date.parse(state.rates?.post_time || '') || 0;
    const bgAt = Date.parse(bg.fetched || '') || 0;
    const curAt = Date.parse(state.lastOkAt || state.rates?.fetched || '') || 0;
    if (bgPost < curPost || bgPost > Date.now() + 300000 || bg.stale_fallback) return false;
    const bgIsNewer = !state.rates
      || (bgPost > 0 && curPost > 0 ? (bgPost > curPost || (bgPost === curPost && bgAt > curAt)) : bgAt > curAt);
    if (bgIsNewer) {
      preserveGold(bg,state.rates);
      if (!bg.remit && state.rates?.remit) bg.remit = recalcRemit(state.rates.remit, bg.usd_syp);
      if (state.rates && !sameRates(state.rates, bg)) {
        state.prev = state.rates; store.set(LS.prev, state.prev);
      }
      state.rates = bg;
      state.lastOkAt = bg.fetched || new Date().toISOString();
      store.set(LS.rates, bg);
      store.set(LS.okAt, state.lastOkAt);
      render(false);
      return true;
    }
  } catch (e) { console.warn('bg sync read', e); }
  return false;
}
const sameRates = (a, b) => a && b && RATE_KEYS.every((key) => a[key]?.buy === b[key]?.buy && a[key]?.sell === b[key]?.sell);
const goldSig = (r) => JSON.stringify([r?.gold?.usd, r?.gold?.usd_buy, r?.gold?.syp, r?.gold?.syp_buy, r?.usd_syp]);

let firstPaint = true, timer = null, lastAttemptAt = 0, lastDirectAt = 0, fetchSeq = 0, pendingManualRefresh = false, failStreak = 0;
const nextDelay = () => {
  const base = store.get('sarraf.rapid') ? 30000 : state.via === 'worker' ? WORKER_REFRESH : DIRECT_REFRESH;
  // نوزّع المواعيد بين الأجهزة مع احترام الحد الأدنى للقراءة المباشرة كي لا تُفوَّت دورة كاملة.
  const mult = failStreak > 0 ? Math.min(4, Math.pow(1.6, failStreak)) : 1;
  const jitter = state.via === 'worker' ? 0.85 + Math.random() * 0.30 : 1 + Math.random() * 0.07;
  return Math.round(Math.min(10 * 60000, base * mult) * jitter);
};
function scheduleNext() { clearTimeout(timer); timer = setTimeout(() => { if (!document.hidden && !feed.fresh()) refresh(); else scheduleNext(); }, nextDelay()); }

function applyQuote(data, manual, streaming) {
    let changed = false;
    if (!isValidRates(data)) return null;
    if (state.rates && data.stale_fallback && !(Date.parse(data.post_time) > Date.parse(state.rates.post_time))) {
      state.online = false;
      return null;
    }

    if ((state.rates?.source_kind!=='manual' && data.source_kind!=='manual' && (Date.parse(data.post_time) || 0) < Date.parse(state.rates?.post_time))
        || Date.parse(data.post_time) > Date.now() + 300000) {
      if (manual) toast('تعذّر اعتماد السعر الجديد');
      return null;
    }
    preserveGold(data,state.rates);
    if (state.rates && !sameRates(state.rates, data)) {
      state.prev = state.rates; store.set(LS.prev, state.prev); changed = true;
    }
    if (!data.remit && state.rates?.remit) {
      data.remit = recalcRemit(state.rates.remit, data.usd_syp);
    }
    if (state.rates?.gold && data.gold && goldSig(state.rates) !== goldSig(data)) {
      state.prevG = state.rates; store.set(LS.prevG, state.prevG); changed = true;
    }
    state.rates = data;
    state.suspect = null;
    state.lastOkAt = (streaming || data.stale_fallback) && data.fetched ? data.fetched : new Date().toISOString();
    state.online = true;
    failStreak = 0;
    if(data.source_kind==='manual'){
      setTimeout(()=>{
        if(state.rates!==data)return;
        state.rates=sanitizeCachedRates(store.get(LS.rates));
        state.online=false;
        render(false); refresh({force:true});
      }, Math.max(1,(data.manual_until||Date.parse(data.post_time)+900000)-Date.now()));
    } else {
      store.set(LS.rates,data);
      store.set(LS.okAt,state.lastOkAt);
      if(!data.stale_fallback)recordHistory(data);
    }

    afterNewRates(data);
    marketEvents(data);
    // حفظ النشرة السليمة في كاش الخلفية لتوحيد المصدر بين التطبيق والويدجت وتطهير أي كاش قديم
    P('SarrafNative')?.syncRatesToBg?.({ ratesJson: JSON.stringify(data) }).catch(() => {});
    return changed;
}

const feed = liveFeed({
  endpoint: CFG.LIVE_URL,
  enabled: () => isNative && !apiUrl() && channels().join(',') === CFG.CHANNELS.join(','),
  accept(data) {
    if (data.parser_v !== 3 || data.stale_fallback || !Number.isFinite(Date.parse(data.post_time))) return false;
    const changed = applyQuote(data, false, true);
    if (changed === null) return false;
    state.via = 'live';
    lastAttemptAt = Date.now();
    render(!firstPaint);
    if (changed) flashChanged();
    firstPaint = false;
    scheduleNext();
    return true;
  },
  check(packet) {
    if (!state.rates || packet.post_time !== state.rates.post_time) return false;
    state.lastOkAt = packet.checked;
    store.set(LS.okAt, packet.checked);
    state.online = true;
    renderStatus();
    return true;
  },
  fallback() {
    if (!state.loading && (!lastAttemptAt || Date.now() - lastAttemptAt > 120000)) refresh({ force: true });
  },
});
function startPrices() {
  if (!feed.start()) refresh({ force: true });
}

async function refresh({ manual = false, force = false } = {}) {
  if (state.loading) {
    // إذا طلب المستخدم تحديثاً يدوياً أثناء انشغال التحديث التلقائي، لا نهمله أبداً بل ننفّذه مباشرة بعده
    if (manual || force) pendingManualRefresh = true;
    return;
  }
  state.loading = true;
  const hasNet = await checkOnlineFast();
  if (!hasNet) {
    state.loading = pendingManualRefresh = false;
    state.online = false;
    $('ptr').classList.remove('loading', 'pull');
    $('ptr').style.transform = '';
    renderStatus();
    if (!state.rates) renderResults(false);
    if (manual) toast(state.rates ? 'لا يوجد اتصال بالإنترنت — معروضة آخر أسعار محفوظة' : 'لا يوجد اتصال بالإنترنت');
    firstPaint = false;
    scheduleNext();
    return;
  }

  $('quoteRefresh').classList.add('busy');
  const seq = ++fetchSeq;
  lastAttemptAt = Date.now();
  $('ptr').classList.add('loading');
  let data = null, changed = false;
  try {
    const api = apiUrl();
    let workerAlive = false;
    if (api) {
      try { data = await fetchFromWorker(api, manual); state.via = 'worker'; }
      catch (e) { if (e instanceof SuspectError) { workerAlive = true; throw e; } console.warn('worker failed', e); }
    }
    if (!data && (CFG.WEB_PREVIEW||CFG.PUBLIC_WEB)) throw Error('تعذّر الاتصال');
    if (!data && !workerAlive) {
      // احتياط: قراءة مباشرة بحد أقصى مرة كل 5 دقايق للتحديث الخلفي، أما عند الفتح أو التحديث اليدوي فيجلب فوراً
      const throttled = !manual && !force && !firstPaint && state.rates && (Date.now() - lastDirectAt < (store.get('sarraf.rapid')?25000:DIRECT_REFRESH-5000));
      if (throttled) { state.via = 'direct'; return; }
      lastDirectAt = Date.now();
      state.via = 'direct';
      data = await fetchDirect(manual);
    }
    if (navigator.onLine === false || seq !== fetchSeq || (!manual && feed.fresh())) return; // تجاهل أي استجابة قديمة وصلت متأخرة بعد طلب أحدث
    const result = applyQuote(data, manual, false);
    if (result !== null) changed = result;
  } catch (e) {
    if (seq !== fetchSeq || feed.fresh()) return;
    console.warn('refresh failed', e);
    if (e instanceof SuspectError) { state.suspect = e.rejected; state.online = true; }
    else { state.online = false; failStreak = Math.min(failStreak + 1, 6); }
  } finally {
    state.loading = false;
    $('quoteRefresh').classList.remove('busy');
    $('ptr').classList.remove('loading', 'pull');
    $('ptr').style.transform = '';
    render(!firstPaint);
    if (changed) flashChanged();
    firstPaint = false;
    scheduleNext();
    if (pendingManualRefresh) {
      pendingManualRefresh = false;
      setTimeout(() => refresh({ manual: true, force: true }), 50);
    }
  }
}

// بعد كل سعر جديد: تحديث ويدجتات الأسعار والمحوّل + نص الإشعار الصباحي
function afterNewRates(r) {
  const N = P('SarrafNative');
  if (!N) return;
  const m = state.mode, prevUsd = state.prev?.usd_syp?.buy;
  const g = r.gold;
  N.updateWidget({
    mode: m,
    usd: r.usd_syp[m],
    usdBuy: r.usd_syp.buy, usdSell: r.usd_syp.sell,
    tryBuy: r.try_syp?.buy ?? NaN, trySell: r.try_syp?.sell ?? NaN,
    eurBuy: r.eur_syp?.buy ?? NaN, eurSell: r.eur_syp?.sell ?? NaN,
    utBuy: r.try_usd?.buy ?? NaN, utSell: r.try_usd?.sell ?? NaN,
    usdDir: prevUsd ? Math.sign(r.usd_syp.buy - prevUsd) : 0,
    g21Usd: goldUsd(r, '21', m) ?? NaN,
    g18Usd: goldUsd(r, '18', m) ?? NaN,
    g24Usd: goldUsd(r, '24', m) ?? NaN,
    gLiraUsd: goldUsd(r, 'lira', m) ?? NaN,
    g21: goldSyp(r, '21', m) ?? NaN,
    goldLocal: !!(g && (g.is_local ?? !g.estimated)),
    goldOn: goldOn(),
    at: Date.parse(r.fetched) || Date.now(),
    postAt: r.post_time ? Date.parse(r.post_time) || 0 : 0,
  }).catch(() => {});
  if (notifySettings().enabled) N.setMorning({ body: morningText(r) }).catch(() => {});
}

// ================= السجل (للرسم البياني) =================
// السجل الكامل من الـ Worker (/history). بدونه: سجل محلي من الأسعار اللي جابها التطبيق (نقطة بالساعة)
function recordHistory(r) {
  const h = store.get(LS.hist, []);
  if(r.disagree||r.stale_fallback||r.source_kind==='manual')return;
  const p=historyPoint(r);
  store.set('daily44',observations(store.get('daily44',[]),p));
  if(!Object.keys(p.items).length)return;
  const cutoff = Date.now() - 366 * 86400e3;
  const keep = h.filter((x) => Date.parse(x.t) >= cutoff);
  if (keep.length && Math.floor(Date.parse(keep.at(-1).t)/3600000) === Math.floor(Date.parse(p.t)/3600000)) keep[keep.length - 1] = p;
  else keep.push(p);
  store.set(LS.hist, keep);
}
async function loadRemoteHistory() {
  const url = workerPath('/history');
  if (!url || !(await checkOnlineFast())) return;
  try {
    const d = await fetchWithTimeout(url + '?days=365', 6000);
    if (Array.isArray(d.points)) { state.remoteHist = d.points;state.remoteDaily=Array.isArray(d.daily)?d.daily:[]; renderChart(); if(currentView==='wallet')paintWallet(); }
  } catch { /* نكمل بالسجل المحلي */ }
}

// ================= العرض =================
const dirClass = (cur, prev) => (cur == null || prev == null || Math.abs(cur - prev) < 1e-9 ? '' : cur > prev ? 'up' : 'down');
const arrowHtml = (c) => (c === 'up' ? '<span class="arrow">▲</span> ' : c === 'down' ? '<span class="arrow">▼</span> ' : '');

function renderTabs() {
  document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === state.tab)));
  $('panel-convert').hidden = state.tab !== 'convert';
  $('panel-oldnew').hidden = state.tab !== 'oldnew';
}

// العملات المفعّلة بترتيب المستخدم (وعملات الحوالات بس إذا سعرها متوفر)
const availableCurrencies = () => getOrder().filter((o) => o.on && o.id !== 'GOLD')
  .map((o) => CURRENCIES.find((c) => c.id === o.id))
  .filter((c) => c && (!c.remit || (state.rates && c.rate(state.rates, state.mode))));
const goldOn = () => isOn('GOLD');

function renderChips() {
  const list = [...availableCurrencies(), ...(goldOn() ? [GOLD_SRC] : [])];
  if (list.length && !list.find((c) => c.id === state.src)) { state.src = list[0].id; store.set(LS.src, state.src); }
  const picker = $('sourceCurrency');
  picker.innerHTML = list.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  picker.value = state.src;
  const src = list.find(c => c.id === state.src);
  $('srcSymbol').textContent = src?.id === 'SYP_OLD' ? 'ل.س قديمة' : src?.id === 'SYP' ? 'ل.س جديدة' : src?.id === 'GOLD' ? 'ذهب' : src?.id || '—';
  const kp = $('karatPick');
  kp.hidden = state.src !== 'GOLD';
  kp.innerHTML = GOLD_ITEMS.map((g) => `<button class="press" role="radio" data-k="${g.k}" aria-checked="${g.k === state.karat}">${g.k === 'lira' ? 'ليرة ذهب' : 'عيار ' + g.k}</button>`).join('');
  const u = state.src === 'GOLD' ? GOLD_ITEMS.find((g) => g.k === state.karat) : null;
  $('amountLbl').textContent = u ? (u.unit === 'ليرة' ? 'عدد الليرات الذهب' : `عدد الغرامات (عيار ${u.k})`) : 'المبلغ';
  document.querySelectorAll('.mode [data-mode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === state.mode)));
}

function srcRate(r) {
  if (state.src === 'GOLD') return goldSyp(r, state.karat, tradeMode()?'buy':state.mode);
  return CURRENCIES.find((c) => c.id === state.src)?.rate(r, tradeMode() ? "buy" : state.mode);
}

function renderResults(animate) {
  const r = state.rates, box = $('results');
  if (!r) {
    box.textContent = state.online ? 'عم نجيب الأسعار لأول مرة…' : 'لا توجد أسعار محفوظة. اضغط للتحديث عند عودة الاتصال.';
    return;
  }
  const amount = entry($('amount')), sr = srcRate(r);
  const rows = availableCurrencies().filter((c) => c.id !== state.src).map((c) => {
    const tr = c.rate(r, tradeMode()?'sell':state.mode), v = sr && tr ? (amount * sr) / tr : null;
    return `<div class="row fam-${c.fam}" data-row="${c.id}">
      <span class="flag">${flagHtml(c.flag)}</span>
      <div class="meta"><div class="name">${c.name}</div><div class="code">${c.code}</div></div>
      ${numSpan('res-' + c.id, v, c.dec, 'val' + (c.remit ? ' sm' : ''))}
    </div>`;
  });
  if (state.src !== 'GOLD' && r.gold && goldOn()) {
    // بالعكس: كم غرام/ليرة ذهب يساوي المبلغ
    const gr = goldSyp(r, state.resKarat, tradeMode()?'sell':state.mode), v = sr && gr ? (amount * sr) / gr : null;
    const item = GOLD_ITEMS.find((g) => g.k === state.resKarat) || GOLD_ITEMS[0];
    const opts = GOLD_ITEMS.map((g) => `<option value="${g.k}" ${g.k === state.resKarat ? 'selected' : ''}>${g.k === 'lira' ? 'ليرة ذهب' : 'عيار ' + g.k}</option>`).join('');
    rows.push(`<div class="row fam-gold" data-row="GOLD">
      <span class="flag">🥇</span>
      <div class="meta"><div class="name">ذهب <select id="resKarat" aria-label="العيار">${opts}</select></div>
      <div class="code">${item.unit === 'ليرة' ? 'ليرة ذهب' : 'غرام'}${(r.gold.grades?.[state.resKarat]?.status==='derived'||!r.gold.grades&&r.gold.estimated) ? ' · تقديري' : ''}</div></div>
      ${numSpan('res-GOLD', v, 3, 'val')}
    </div>`);
  }
  box.innerHTML = rows.join('');
  fillNums(box, animate);
}

function renderQuoteDetails() {
  const r = state.rates;
  $('quoteDetails').hidden = !r;
  if (!r) return;
  const note = $('disagreeNote');
  note.hidden = !r.disagree;
  note.textContent = r.disagree ? 'السعر غير مؤكّد' : '';
}

function renderGold(animate) {
  const r = state.rates, g = r?.gold, card = $('goldCard');
  card.hidden = !g || !goldOn();
  if (!g) return;
  document.querySelectorAll('#goldCur [data-cur]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.cur === state.goldCur)));
  const cur = state.goldCur, cfg = GOLD_CURS[cur], pg = state.prevG, m = state.mode;
  const dec = (v) => (cur === 'TRY' && v != null && v < 1000 ? 2 : cfg.dec);
  const items = [...GOLD_ITEMS, ...(g.ounce_usd ? [{ k: 'ounce', name: 'أونصة الذهب', sub: '31.1 غرام عيار 24' }] : [])];
  $('goldList').innerHTML = items.map((it) => {
    const v = goldIn(r, it.k, cur, m), c = dirClass(v, pg ? goldIn(pg, it.k, cur, m) : null);
    const sypEq = cur === 'USD' ? goldSyp(r, it.k, m) : null;
    const bsHint = (cur === 'USD' && it.k === '21' && g.usd_buy?.['21'] != null && g.usd?.['21'] != null && g.usd_buy['21'] !== g.usd['21'])
      ? `شراء $${fmtNum(g.usd_buy['21'], 2)} · مبيع $${fmtNum(g.usd['21'], 2)}`
      : '';
    const subLine = [it.sub, bsHint, sypEq ? `≈ ${fmtNum(sypEq, 0)} ل.س` : ''].filter(Boolean).join(' · ');
    return `<div class="g-row ${it.main ? 'main' : ''}">
      <div><div class="g-name">${it.name}</div>${subLine ? `<div class="g-sub">${subLine}</div>` : ''}</div>
      <div class="g-val ${c}">${arrowHtml(c)}${cur === 'USD' ? '$' : ''}${numSpan(`gold-${it.k}`, v, dec(v))}${cur !== 'USD' ? `<span class="sym">${cfg.sym}</span>` : ''}</div>
    </div>`;
  }).join('');
  fillNums($('goldList'), animate);
  renderGoldCalc(animate);
}

function updateTimeLabelsOnly() {
  renderStatus();
}

// حاسبة الذهب: (سعر الغرام + أجرة الصياغة للغرام) × عدد الغرامات — الذهب والصياغة بالدولار افتراضياً
function renderGoldCalc(animate) {
  const r = state.rates;
  if (!r?.gold) return;
  $('gcRow')?.classList.toggle('wide', state.gcDir === 'm2g');
  $('gcKarat').innerHTML = ['21', '18', '24'].map((k) => `<button class="press" role="radio" data-k="${k}" aria-checked="${k === state.gcKarat}">عيار ${k}</button>`).join('');
  document.querySelectorAll('#gcDir [data-dir]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.dir === state.gcDir)));
  const input = entry($('gcGrams'));
  const feeRaw = entry($('gcFee'));
  const cur = state.goldCur, cfg = GOLD_CURS[cur];
  const feeInUsd = state.gcFeeCur === 'USD' || cur === 'USD';
  // تحويل أجرة الصياغة من الدولار إلى عملة العرض الحالية إذا كان المستخدم يعرض الذهب بعملة أخرى
  const feeInCur = feeInUsd && cur !== 'USD'
    ? (r.usd_syp?.[state.mode] ? sypTo(cur, feeRaw * r.usd_syp[state.mode], r, state.mode) : 0)
    : feeRaw;
  const price = goldIn(r, state.gcKarat, cur, state.mode);
  const dec = cur === 'USD' ? 2 : cfg.dec;
  const br = $('gcBreak');
  const feeBtn = $('gcFeeCur');
  if (feeBtn) feeBtn.textContent = feeInUsd ? '$' : cfg.sym;
  if (state.gcDir === 'm2g') {
    const grams = price ? input / (price + feeInCur) : NaN;
    $('gcGrams').setAttribute('aria-label', 'المبلغ');
    $('gcUnit').textContent = `${cur === 'USD' ? '$' : ''}${fmtNum(input, dec)}${cur !== 'USD' ? ' ' + cfg.sym : ''} بتجيب عيار ${state.gcKarat} =`;
    setNum($('gcResult'), 'gc', isFinite(grams) ? grams : null, 3, animate);
    $('gcSym').textContent = 'غرام';
    br.hidden = !(feeRaw > 0 && isFinite(grams));
    if (!br.hidden) br.textContent = `على سعر ${cur === 'USD' ? '$' : ''}${fmtNum(price, dec)} + صياغة ${feeInUsd ? '$' : ''}${fmtNum(feeRaw, feeInUsd ? 2 : dec)}${feeInUsd ? '' : ' ' + cfg.sym} للغرام`;
    return;
  }
  const grams = input;
  const gold = grams * (price ?? NaN), fees = grams * feeInCur;
  const v = gold + fees;
  $('gcGrams').setAttribute('aria-label', 'عدد الغرامات');
  $('gcUnit').textContent = `${fmtNum(grams, 3)} غرام عيار ${state.gcKarat} =`;
  setNum($('gcResult'), 'gc', isFinite(v) ? v : null, dec, animate);
  $('gcSym').textContent = cfg.sym;
  br.hidden = !(feeRaw > 0 && isFinite(gold));
  if (!br.hidden) {
    const feeLbl = feeInUsd && cur !== 'USD' ? `$${fmtNum(grams * feeRaw, 2)} (${fmtNum(fees, dec)} ${cfg.sym})` : `${cur === 'USD' ? '$' : ''}${fmtNum(fees, dec)}${cur === 'USD' ? '' : ' ' + cfg.sym}`;
    br.textContent = `ذهب ${cur === 'USD' ? '$' : ''}${fmtNum(gold, dec)}${cur === 'USD' ? '' : ' ' + cfg.sym} + صياغة ${feeLbl}`;
  }
}

// ================= الرسم البياني =================
function chartSeries(what=state.chartWhat){
 const remote=!!state.remoteHist?.length;
 const pts=series([...(state.remoteHist||[]),...store.get(LS.hist,[])],what,state.mode,state.chartDays);
 return {pts,remote};
}
function renderQuote() {
  const r = state.rates;
  $('quote').hidden = !r || !isOn('USD');
  if ($('quote').hidden) return;
  $('quoteBuy').textContent = fmtNum(r.usd_syp.buy, 2, 2);
  $('quoteSell').textContent = fmtNum(r.usd_syp.sell, 2, 2);
  const plot = $('quotePlot'), delta = $('quoteChange');
  const trace = priceTrace(store.get(LS.hist, []), r.usd_syp.buy, Date.parse(r.post_time));
  plot.hidden = !trace;
  delta.hidden = !trace;
  if (!trace) return;
  const { change, d } = trace;
  delta.className = change > 0 ? 'up' : change < 0 ? 'down' : '';
  delta.textContent = (change > 0 ? '▲ +' : change < 0 ? '▼ ' : '') + change.toFixed(2) + '%';
  plot.innerHTML = `<svg role="img" aria-label="تغيّر الشراء منذ أول قراءة متاحة خلال آخر ٢٤ ساعة" viewBox="0 0 320 50" direction="ltr">
    <defs><linearGradient id="trace" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".26"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <path fill="url(#trace)" d="${d} L316 50 H4 Z"/><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
function renderDaily(){
 const offset=Number($('day44').value),box=$('stats44'),coin=state.chartWhat;
 const d=dailyReport([...store.get('daily44',[]),...(state.remoteDaily||[])],coin,state.mode,offset);
 box.replaceChildren();
 if(d)for(const [label,v] of [['أول سعر',d.first[1]],['أعلى',d.high],['أدنى',d.low],[offset?'آخر سعر مسجّل':'آخر سعر',d.last[1]]]){
  const item=document.createElement('span'),n=document.createElement('bdi');n.textContent=fmtNum(v,coin==='try'?4:2);
  item.append(label,n);box.append(item);
 }
 $('basis44').textContent=labels[coin]+' · '+(state.mode==='sell'?'مبيع':'شراء')+' · '+(d?'حسب الأسعار المسجّلة':'ما في أسعار مباشرة مسجّلة لهاليوم.');
}
function renderChart() {
  renderDaily();
  document.querySelectorAll('#chartWhat [data-what]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.what === state.chartWhat)));
  document.querySelectorAll('#chartRange [data-days]').forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.days === state.chartDays)));
  const { pts, remote } = chartSeries();
  const isUsd = !state.chartWhat.startsWith('g') && state.chartWhat!=='lira';
  const svg = lineChart(pts, { color: isUsd ? 'var(--usd)' : 'var(--gold)', dec: state.chartWhat==='try'?4:isUsd?2:0, id: state.chartWhat });
  const box = $('chart'), chg = $('chartChange');
  // بدون بيانات كفاية البطاقة كلها مخفية (ما منعرض بطاقة فاضية ما إلها عمل)
  $('chartCard').hidden = !state.rates;
  if (!svg) {
    box.textContent = 'الرسم بيظهر لما تتوفر أسعار كافية.';
    chg.textContent = '';
  } else {
    box.innerHTML = svg;
    const a = pts.find((p) => p.v != null)?.v, b = [...pts].reverse().find((p) => p.v != null)?.v;
    const pct = a ? ((b - a) / a) * 100 : 0;
    chg.className = 'chg ' + (pct > 0.005 ? 'up' : pct < -0.005 ? 'down' : '');
    chg.textContent = `${pct > 0 ? '▲' : pct < 0 ? '▼' : ''} ${Math.abs(pct).toFixed(2)}%`;
  }
  const valid = pts.map(p=>p.v).filter(v=>Number.isFinite(v)&&v>0);
  $('extremes').textContent = valid.length ? 'أعلى '+fmtNum(Math.max(...valid),2)+'  ·  أدنى '+fmtNum(Math.min(...valid),2) : '';
  const what=labels[state.chartWhat]+' · '+(state.mode==='sell'?'مبيع':'شراء')+' بالليرة الجديدة'+(pts.some(p=>p.computed)?' · يتضمن أسعاراً محسوبة':'');
  $('chartNote').textContent = `${what} · ` + (remote ? 'من سجل صرّاف خلال الفترة المتاحة' : 'من الأسعار اللي جابها التطبيق على هالجهاز');
}

function renderStatus() {
  updateQuoteState();
  if(currentView==='wallet')paintWallet?.();
  const b = $('staleBanner'), live = $('livePill');
  const okAge = state.lastOkAt ? (Date.now() - new Date(state.lastOkAt)) / 60000 : Infinity;
  const postAgeH = state.rates?.post_time ? (Date.now() - Date.parse(state.rates.post_time)) / 3600e3 : Infinity;
  const staleLimit = CFG.STALE_MINUTES;
  let msg = '';
  if (!state.online) msg=state.rates?'بلا اتصال · آخر سعر محفوظ':'اتصل بالإنترنت لتحميل الأسعار.';
  else if(state.suspect)msg='بانتظار تأكيد السعر الجديد';
  else if(state.rates?.stale_fallback)msg='تعذّر التحديث · آخر سعر محفوظ';
  b.hidden = !msg;
  b.textContent = msg;

  // فصل واضح بين "متصل بالإنترنت" وبين "النشرة حديثة"
  const connected = state.online;
  const bulletinOld = connected && (postAgeH >= 4 || okAge > staleLimit || !!state.rates?.stale_fallback || !!state.suspect);
  live.classList.toggle('off', !connected);
  live.classList.toggle('warn', bulletinOld);
  live.querySelector('span').textContent = !connected ? 'بلا نت' : !state.rates ? 'بانتظار السعر' : bulletinOld ? 'محفوظ' : 'متصل';
}

function render(animate = false) { renderQuote(); renderTabs(); renderChips(); renderResults(animate); renderQuoteDetails(); renderGold(animate); renderChart(); renderStatus(); }

// وميض الصف الذي تغيّر سعره (أخضر للارتفاع، أحمر للانخفاض)
function flashChanged() {
  if (reduceMotion) return;
  const r = state.rates;
  const dir = dirClass(r?.usd_syp?.buy, state.prev?.usd_syp?.buy);
  for(const side of ['buy','sell']){
    if(r?.usd_syp[side]===state.prev?.usd_syp?.[side])continue;
    const elem=$(side==='buy'?'quoteBuy':'quoteSell');
    elem.classList.remove('price-move');void elem.offsetWidth;elem.classList.add('price-move');
  }
  if (dir) {
    const quote = $('quote');
    quote.classList.remove('flash-up', 'flash-down');
    quote.classList.add('flash-' + dir);
  }
  const gd = dirClass(goldSyp(r, '21', 'sell'), goldSyp(state.prevG, '21', 'sell'));
  const gm = document.querySelector('#goldList .g-row.main');
  if (gd && gm) { gm.classList.add('flash-' + gd); }
}

// ================= شارك السعر =================
function shareStatus(r){
  if(r.disagree||state.suspect)return 'أسعار غير مؤكّدة';
  const stale=t=>!(Date.now()-Date.parse(t)<14400000);
  if(!state.online||r.stale_fallback||stale(r.post_time))return 'أسعار محفوظة';
  const keys=foreignEnabled(r).slice(0,4).map(id=>PRICE_KEY[id]);
  if(goldOn()&&r.gold)keys.push('gold_21');
  for(const key of keys){
    const q=r.quotes?.[key]||(key==='gold_21'?r.quotes?.gold:null);
    if(q?.status==='conflict')return 'أسعار غير مؤكّدة';
    if(['stale','cached'].includes(q?.status)||stale(q?.post_time||(key==='gold_21'?r.gold?.post_time:r.post_time)))return 'أسعار محفوظة';
  }
  return 'أسعار استرشادية';
}
// رابط التحميل الثابت (<الـ Worker>/get) وحساب إنستغرام — بينكتبوا على الصورة نفسها،
// لأن إنستغرام وفيسبوك بياخدوا الصورة وبيتجاهلوا أي نص مرفق معها (سياستهم، مو خلل بالتطبيق)
function downloadLink() { return CFG.DOWNLOAD_URL || workerPath('/get'); }
function shareHandle() {
  if (CFG.SHARE_HANDLE) return CFG.SHARE_HANDLE;
  const ig = (CFG.SOCIAL || []).find((s) => s.platform === 'instagram' && s.url);
  const m = ig && ig.url.match(/instagram\.com\/([^/?#]+)/);
  return m ? '@' + m[1] : '';
}
const shortLink = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
// النص اللي بينبعت مع الصورة
function shareCaption() {
  const lines = ['أسعار من تطبيق صرّاف 📲'];
  const link = downloadLink();
  if (link) lines.push(`حمّله ببلاش: ${link}`);
  const ig = CFG.SHARE_INSTAGRAM_URL || (CFG.SOCIAL || []).find((s) => s.platform === 'instagram')?.url;
  if (ig) lines.push(`إنستغرام: ${ig}`);
  return lines.join('\n');
}
// نشرة نصية كاملة لخيار "نص بس" (واتساب / تلغرام) تتضمن الأسعار المفعّلة والذهب 
function shareTextBody(r) {
  const m = state.mode;
  const lines = ['📊 أسعار صرّاف',shareStatus(r)];

  lines.push('');
  for (const id of foreignEnabled(r)) {
    const p = priceOf(r, id);
    if (!p) continue;
    lines.push(`• ${SHORT_NAME[id]}: شراء ${fmtNum(p.buy, 2, 2)} | مبيع ${fmtNum(p.sell, 2, 2)} ل.س`);
  }
  const g21 = goldSyp(r, '21', m);
  if (goldOn() && g21) {
    const gKind = (r.gold?.is_local ?? !r.gold?.estimated) ? 'محلي' : 'تقديري';
    lines.push(`• ذهب عيار 21: ${fmtNum(g21, 0)} ل.س (${fmtNum(g21 * RATIO, 0)} قديمة · ${gKind})`);
  }
  const link = downloadLink();
  if (link) { lines.push(''); lines.push(`📲 حمّل صرّاف مجاناً: ${link}`); }
  return lines.join('\n');
}
export async function buildShareCanvas(format = 'post') {
  const r = state.rates, m = state.mode;
  const g21 = goldSyp(r, '21', m);
  const FAM_COLOR = { usd: '#3B82F6', try: '#EF4444', eur: '#8B5CF6', remit: '#14B8A6', syp: '#1DB954' };
  const rows = foreignEnabled(r).slice(0, 4).map((id) => {
    const c = CURRENCIES.find((x) => x.id === id), p = priceOf(r, id);
    return { label: c.name, flag: c.flag, color: FAM_COLOR[c.fam], main: `${fmtNum(p.buy, 2, 2)} / ${fmtNum(p.sell, 2, 2)}`, sub: 'شراء (يسار) · مبيع (يمين) · ليرة جديدة' };
  });
  if (goldOn() && g21) {
    const gKind = (r.gold?.is_local ?? !r.gold?.estimated) ? 'محلي' : 'تقديري';
    rows.push({ label: 'غرام ذهب عيار 21', flag: null, color: '#F5C542', mainColor: '#F5C542', main: fmtNum(g21, 0), sub: `ليرة جديدة · ${m==='buy'?'شراء':'مبيع'}` });
  }
  const dateLine = 'شراء ومبيع بالليرة السورية الجديدة';
  return drawShareImage({
    rows, format, dateLine, author: (CFG.DEVELOPER || {}).name || '',
    handle: shareHandle(), link: shortLink(downloadLink()), note: shareStatus(r),
  });
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {} ta.remove(); return ok;
  }
}
// format: 'post' (4:5 منشور فيسبوك/إنستغرام) | 'story' (9:16 ستوري/حالة واتساب) | 'text' (نص بس)
async function shareRates(format) {
  closeShareSheet();
  const r = state.rates;
  if (!r) { toast('لسا ما في أسعار للمشاركة'); return; }
  const caption = shareCaption();
  const SH = P('Share'), FS = P('Filesystem');
  try {
    if (format === 'text') {
      const txt = shareTextBody(r);
      if (SH) await SH.share({ title: 'أسعار اليوم – صرّاف', text: txt, dialogTitle: 'شارك السعر' });
      else if (navigator.share) await navigator.share({ text: txt });
      else { await copyText(txt); toast('تم نسخ نشرة الأسعار ✓'); }
      return;
    }
    const cv = await buildShareCanvas(format);
    const dataUrl = cv.toDataURL('image/png');
    // إنستغرام وفيسبوك ما بياخدوا النص المرفق، فمننسخه مشان المستخدم يلصقه بالمنشور
    const copied = await copyText(caption);
    if (copied) toast('النص منسوخ — الصقه مع الصورة', 2600);
    if (FS && SH) {
      const f = await FS.writeFile({ path: `sarraf-${format}-${Date.now()}.png`, data: dataUrl.split(',')[1], directory: 'CACHE' });
      await SH.share({ title: 'أسعار اليوم – صرّاف', text: caption, files: [f.uri], dialogTitle: 'شارك السعر' });
      return;
    }
    const blob = await (await fetch(dataUrl)).blob();
    const file = new File([blob], `sarraf-${format}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], text: caption }); return; }
    const a = document.createElement('a');
    a.href = dataUrl; a.download = `sarraf-${format}.png`; a.click();
    toast('تم حفظ الصورة');
  } catch (e) {
    if (!/cancel/i.test(String(e?.message || e))) { console.warn('share', e); toast('ما زبطت المشاركة'); }
  }
}
function openShareSheet() {
  if (!state.rates) { toast('لسا ما في أسعار للمشاركة'); return; }
  const bd = $('shareBackdrop'), sh = $('shareSheet');
  bd.hidden = false; sh.hidden = false;
  void sh.offsetWidth;
  bd.classList.add('show'); sh.classList.add('open');
}
function closeShareSheet() {
  const bd = $('shareBackdrop'), sh = $('shareSheet');
  if (sh.hidden) return;
  bd.classList.remove('show'); sh.classList.remove('open');
  setTimeout(() => { bd.hidden = true; sh.hidden = true; }, reduceMotion ? 0 : 250);
}

// ================= تحديث الـ APK من GitHub (version.json) =================
// version.json: { versionCode, versionName, apkUrl, notes }
let apkChecking = false, apkInfo = null;
async function myVersionCode() {
  try { return (await P('SarrafNative').otaInfo()).versionCode || 0; } catch { return 0; }
}
async function checkApkUpdate(manual = false) {
  if(CFG.PRIVATE_PREVIEW)return;
  if (!CFG.VERSION_URL || apkChecking || !$('updModal').hidden) return;
  if (!isNative) { if (manual) toast('فحص التحديثات بيشتغل جوا التطبيق'); return; }
  // في الفحص التلقائي نكتفي بمرة كل ساعتين + نافذة CDN 15 دقيقة لتحمّل الضغط العالي على GitHub Pages
  const lastCheck = store.get(LS.lastUpdAt, 0);
  if (!manual && Date.now() - lastCheck < 2 * 3600e3) return;
  if (!(await checkOnlineFast())) { if (manual) toast('ما في اتصال بالإنترنت حالياً'); return; }
  apkChecking = true;
  try {
    const q = manual ? Date.now() : Math.floor(Date.now() / 900000);
    const v = await fetchWithTimeout(CFG.VERSION_URL + '?t=' + q, 6000);
    store.set(LS.lastUpdAt, Date.now());
    const mine = await myVersionCode();
    if (!v || !(v.versionCode > mine) || !v.apkUrl) { if (manual) toast('عندك آخر نسخة ✓'); return; }
    if (!manual && store.get(LS.updSkip) === v.versionCode) return; // "لاحقاً": منرجع نذكّره بالفتح الجاي بس إذا فحص يدوي
    apkInfo = v;
    openUpdModal(v);
  } catch (e) {
    if (manual) toast('ما قدرنا نفحص التحديثات — تأكد من النت');
  } finally { apkChecking = false; }
}
let downloadedVersion = null, downloading = false, resumeInstall = false;
function openUpdModal(v) {
  delete $('updGo').dataset.permission;
  const ready = downloadedVersion === v.versionCode;
  $('updProgress').hidden = !downloading;
  $('updGo').disabled = downloading;
  $('updGo').textContent = downloading ? 'جارٍ التنزيل…' : ready ? 'تثبيت التحديث' : 'حدّث الآن';
  $('updMsg').textContent = downloading ? 'عم ننزّل التحديث…' : 'بعد التنزيل والتحقق من التوقيع، بيطلب أندرويد موافقتك على التثبيت.';
  $('updVer').textContent = v.versionName || '';
  $('updNotes').textContent = v.notes || 'تحسينات وإصلاحات.';
  const bd = $('updBackdrop'), sh = $('updModal');
  bd.hidden = false; sh.hidden = false;
  void sh.offsetWidth;
  bd.classList.add('show'); sh.classList.add('open');
}
function closeUpdModal() {
  resumeInstall = false;
  const bd = $('updBackdrop'), sh = $('updModal');
  if (sh.hidden) return;
  bd.classList.remove('show'); sh.classList.remove('open');
  setTimeout(() => { bd.hidden = true; sh.hidden = true; }, reduceMotion ? 0 : 250);
}
async function installDownloaded() {
  const go = $('updGo');
  go.disabled = true;
  try {
    const r = await P('SarrafNative').installApk({ versionCode: apkInfo.versionCode });
    if (r.needPermission) {
      $('updMsg').textContent = 'أندرويد بيطلب إذن التثبيت من صرّاف. إذا وافقت، ارجع للتطبيق لتأكيد التثبيت. خلّي فحص Play Protect مفعّل.';
      go.textContent = 'افتح الإعدادات';
      go.dataset.permission = 'yes';
    } else {
      $('updMsg').textContent = 'تم التحقق من التحديث. أكّد التثبيت في شاشة أندرويد.';
      go.textContent = 'تثبيت التحديث';
    }
  } catch {
    downloadedVersion = null;
    $('updMsg').textContent = 'تعذّر فتح شاشة التثبيت. جرّب تنزيل التحديث مرة تانية.';
    go.textContent = 'إعادة التنزيل';
  } finally { go.disabled = false; }
}

async function startApkUpdate() {
  const N = P('SarrafNative'), go = $('updGo');
  if (!N || !apkInfo || downloading || go.disabled) return;
  if (go.dataset.permission === 'yes') {
    resumeInstall = true;
    try { await N.openInstallSettings(); }
    catch { resumeInstall = false; toast('تعذّر فتح إعدادات التثبيت'); }
    return;
  }
  if (downloadedVersion === apkInfo.versionCode) return installDownloaded();

  const update = apkInfo;
  downloading = true;
  go.disabled = true;
  go.textContent = 'جارٍ التنزيل…';
  $('updMsg').textContent = 'عم ننزّل التحديث…';
  $('updBar').removeAttribute('value');
  $('updPct').textContent = '';
  $('updProgress').hidden = false;
  let sub;
  try {
    sub = await N.addListener('apkProgress', p => {
      if (p.pct >= 0) $('updBar').value = p.pct;
      $('updPct').textContent = p.pct >= 0 ? p.pct + '%' : (p.bytes / 1048576).toFixed(1) + ' MB';
      if (p.pct === 100) $('updMsg').textContent = 'جارٍ التحقق من توقيع التحديث…';
    });
    const r = await N.downloadApk({ url: update.apkUrl, versionCode: update.versionCode, sha256: update.sha256 || '' });
    if (r.versionCode !== update.versionCode) throw new Error('رقم الإصدار غير مطابق');
    downloadedVersion = update.versionCode;
    go.textContent = 'تثبيت التحديث';
    $('updMsg').textContent = 'التحديث جاهز للتثبيت.';
  } catch (e) {
    $('updMsg').textContent = 'تعذّر تنزيل التحديث أو التحقق منه. ' + (e?.message || 'تأكد من الاتصال.');
    go.textContent = 'جرّب مرة تانية';
    return;
  } finally {
    downloading = false;
    go.disabled = false;
    $('updProgress').hidden = true;
    sub?.remove?.();
  }
  // Dismissing the prompt or leaving the app must not open the installer later.
  if (apkInfo === update && !document.hidden && $('updModal').classList.contains('open')) await installDownloaded();
}

// ================= تحديث هوائي للواجهة عبر الـ Worker (اختياري) =================
// /update على الـ Worker: { apk:{versionCode,versionName,url,notes,force}, web:{build,minNative,url,sha256}, config:{channels} }
function updateUrl() { return CFG.UPDATE_URL || workerPath('/update'); }
let updateChecking = false;
async function checkUpdates() {
  if(CFG.PRIVATE_PREVIEW)return;
  const url = updateUrl();
  if (!url || updateChecking || !(await checkOnlineFast())) return;
  updateChecking = true;
  try {
    const u = await fetchWithTimeout(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), 6000);
    if (u.config) store.set(LS.remote, u.config); // إعدادات عن بعد (القنوات) بدون تحديث التطبيق
    const N = P('SarrafNative');
    if (!N) return;
    const info = await N.otaInfo();
    let bad = [];
    try { bad = JSON.parse(info.bad || '[]'); } catch {}
    // تحديثات الـ APK صارت من GitHub (version.json)، هون بس تحديث الواجهة الهوائي
    const w = u.web;
    const myBuild = Number(CFG.WEB_BUILD) || 1;
    if (w && w.build > myBuild && w.sha256 && w.url && info.versionCode >= (w.minNative || 0) && !bad.includes(w.build)) {
      if (store.get(LS.otaReady) === w.build) { showUpdateBar({ kind: 'web', build: w.build, path: store.get(LS.otaPath), notes: w.notes }); return; }
      const { path } = await N.otaDownload({ url: w.url, sha256: w.sha256, build: w.build });
      await N.otaApply({ path, build: w.build, now: false }); // بيتطبّق بالفتح الجاي لحاله
      store.set(LS.otaReady, w.build); store.set(LS.otaPath, path);
      showUpdateBar({ kind: 'web', build: w.build, path, notes: w.notes });
    }
  } catch (e) { console.warn('update check', e); }
  finally { updateChecking = false; }
}
function showUpdateBar(o) {
  const bar = $('updateBar');
  $('updateTitle').textContent = o.kind === 'web' ? 'وصل تحديث جديد للتطبيق ✨' : o.title;
  $('updateNotes').textContent = o.notes || (o.kind === 'web' ? 'رح يتطبّق لحاله بالفتح الجاي، أو طبّقه هلأ.' : 'حمّل النسخة الجديدة وثبّتها فوق القديمة، إعداداتك بتضل محفوظة.');
  $('updateNotes').hidden = false;
  const go = $('updateGo');
  go.textContent = o.kind === 'web' ? 'طبّقه هلأ' : 'حمّل';
  go.onclick = async () => {
    if (o.kind === 'web') {
      try { await P('SarrafNative').otaApply({ path: o.path, build: o.build, now: true }); } catch { toast('ما زبط التحديث'); }
    } else openExternal(o.url);
  };
  $('updateClose').hidden = !!o.force;
  bar.hidden = false;
}

// ================= قديم ⇄ جديد =================

// ================= قديم ⇄ جديد =================
let onActive = 'old'; // الحقل الذي يكتب فيه المستخدم
function onUpdate(from) {
  const oldEl = $('onOld'), newEl = $('onNew');
  const active=from==='old'?oldEl:newEl, other=active===oldEl?newEl:oldEl;
  const v=entry(active);
  if(!Number.isFinite(v)){
    other.value='';$('onWords').textContent='';
    document.querySelectorAll('#onQuick button').forEach(b=>b.setAttribute('aria-pressed','false'));
    return;
  }
  const old=from==='old'?v:v*RATIO;
  other.value=active.value?fmtNum(from==='old'?v/RATIO:old,from==='old'?6:4):'';
  store.set(LS.onOld,old);
  onActive = from;
  const resultIsNew = from === 'old';
  const val = parseAmount(resultIsNew ? newEl.value : oldEl.value);
  const hint=other.closest('label')?.nextElementSibling;if(hint?.classList.contains('amount-choices'))hint.hidden=true;
  $('onWords').textContent = val ? '= ' + amountToWords(val, resultIsNew ? 'ليرة جديدة' : 'ليرة قديمة', resultIsNew ? 'قرش' : '') : '';
  document.querySelectorAll('#onQuick button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.v === parseAmount(oldEl.value))));
}
function setupOldNew() {
  $('onRatio').textContent = `1 ليرة جديدة = ${fmtNum(RATIO, 0)} ليرة قديمة`;
  $('onQuick').innerHTML = (CFG.OLD_QUICK_AMOUNTS || []).map((v) => `<button class="press" data-v="${v}">${fmtNum(v, 0)}</button>`).join('');
  $('onFields').classList.toggle('flip', state.onFlip);
  $('onSwap').classList.toggle('turn', state.onFlip);
  const saved = store.get(LS.onOld, 100000);
  $('onOld').value = saved ? exact(saved) : '';
  onUpdate('old');
  $('onOld').addEventListener('input', () => onUpdate('old'));
  $('onNew').addEventListener('input', () => onUpdate('new'));
  $('onOld').addEventListener('focus', (e) => e.target.select());
  $('onNew').addEventListener('focus', (e) => e.target.select());
  $('onQuick').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $('onOld').value = b.dataset.v; $('onOld').dispatchEvent(new Event('input'));
  });
  $('onSwap').addEventListener('click', () => {
    state.onFlip = !state.onFlip; store.set(LS.onFlip, state.onFlip);
    $('onSwap').classList.toggle('turn', state.onFlip);
    $('onFields').classList.toggle('flip', state.onFlip);
    const top = state.onFlip ? 'new' : 'old';
    const field=top==='old'?$('onOld'):$('onNew');
    if(onActive!==top&&field.value){field.value=exact(parseAmount(field.value));onUpdate(top)}
    $(top === 'old' ? 'onOld' : 'onNew').focus();
  });
  $('onCopy').addEventListener('click', async () => {
    const isNew = onActive === 'old';
    if(!(isNew ? $('onNew') : $('onOld')).value)return;
    const text = `${(isNew ? $('onNew') : $('onOld')).value} ${isNew ? 'ليرة جديدة' : 'ليرة قديمة'}`;
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch {} ta.remove();
    }
    haptic(); toast('تم النسخ: ' + text);
  });
}

// ================= القائمة الجانبية والصفحات =================
let currentView = 'main';
const VIEWS = ['main','wallet', 'settings', 'about', 'privacy', 'order'];
function settingsGroups(){
  return document.querySelectorAll('#view-settings main > details.setting-group');
}
function openSettingsGroup(id,scroll=true){
  const target=$(id);
  if(currentView!=='settings'||!target||target.hidden)return;
  for(const section of settingsGroups())section.open=section===target;
  if(scroll)requestAnimationFrame(()=>{
    if(currentView==='settings'&&target.open&&!target.hidden)
      target.scrollIntoView({block:'start',behavior:reduceMotion?'auto':'smooth'});
  });
}
function setupSettingsGroups(){
  // Older WebViews ignore the shared name on details elements.
  for(const section of settingsGroups())section.addEventListener('toggle',()=>{
    if(!section.open||section.hidden)return;
    for(const other of settingsGroups())if(other!==section&&other.open)other.open=false;
    if(currentView==='settings'&&section.getBoundingClientRect().top<0)
      section.scrollIntoView({block:'start'});
  });
}
function go(view) {
  closeDrawer();
  if (view === 'notifications') {go('settings');openSettingsGroup('notifySection');return;}
  const previousView=currentView;
  for (const v of VIEWS) $('view-' + v).hidden = v !== view;
  currentView = view;
  if(view==='wallet')paintWallet();else paintWallet?.lock?.();
  const vb = $('videoBubble');
  if (vb) {
    if (view !== 'main') { closeVideoPop(); vb.hidden = true; }
    else if (currentWeeklyVideo && store.get(LS.tipsOn, true) !== false && store.get(LS.wvDismissed) !== currentWeeklyKey) vb.hidden = false;
  }
  if (view === 'settings') {
    fillSettings();
    if(previousView==='order') openSettingsGroup('displaySettings',false);
    else if(previousView!=='settings') for(const section of settingsGroups())section.open=false;
  }
  if (view === 'privacy') loadPrivacy();
  if (view === 'order') renderOrder();
  window.scrollTo(0, 0);
}
function openDrawer() {
  const bd = $('drawerBackdrop'), d = $('drawer');
  bd.hidden = false;
  void bd.offsetWidth; // يثبّت الحالة الابتدائية لتعمل حركة الانزلاق
  bd.classList.add('show'); d.classList.add('open');
  d.setAttribute('aria-hidden', 'false');
  $('menuBtn').setAttribute('aria-expanded', 'true');
}
function closeDrawer() {
  const bd = $('drawerBackdrop'), d = $('drawer');
  if (!d.classList.contains('open')) return;
  d.classList.remove('open'); bd.classList.remove('show');
  d.setAttribute('aria-hidden', 'true');
  $('menuBtn').setAttribute('aria-expanded', 'false');
  setTimeout(() => { bd.hidden = true; }, reduceMotion ? 0 : 300);
}
const drawerOpen = () => $('drawer').classList.contains('open');

async function loadPrivacy() {
  const box = $('privacyBody');
  if (box.dataset.loaded) return;
  try {
    const html = await (await fetch('privacy.html')).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    box.innerHTML = doc.querySelector('main')?.innerHTML || '';
    box.dataset.loaded = '1';
  } catch { box.textContent = 'ما قدرنا نفتح الصفحة.'; }
}

function socialButtons() {
  return (CFG.SOCIAL || []).filter((s) => s.url && s.url.trim()).map((s) => {
    const ic = SOCIAL_ICONS[s.platform];
    const bg = s.platform === 'instagram' ? 'radial-gradient(circle at 30% 107%, #fdf497 0%, #fd5949 45%, #d6249f 60%, #285AEB 90%)'
      : s.platform === 'tiktok' ? '#000' : `#${ic?.hex || '444'}`;
    const svg = ic ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ic.path}"/></svg>` : '🔗';
    return `<button class="social-btn press" style="background:${bg}" data-url="${esc(s.url)}" aria-label="${esc(s.label || ic?.title)}" title="${esc(s.label || ic?.title)}">${svg}</button>`;
  }).join('');
}
function setupPeople() {
  const d = CFG.DEVELOPER || {};
  // الصورة من الملف اللي بتحطه (img/developer.png). إذا الملف مو موجود: الدائرة بتختفي بدل أيقونة عامة
  for (const id of ['devPhoto', 'drawerPhoto']) {
    const img = $(id);
    img.hidden = true;
    if (!d.photo) continue;
    img.onload = () => { img.hidden = !(img.naturalWidth > 1); };
    img.onerror = () => { img.hidden = true; };
    img.src = d.photo;
  }
  $('devName').textContent = d.name || '';
  $('devTagline').textContent = d.tagline || '';
  $('drawerName').textContent = d.name || '';
  $('drawerSub').textContent = d.subtitle || '';
  $('signature').textContent = `صنع بواسطة ${d.name || ''}`;
  document.querySelectorAll('[data-social]').forEach((el) => { el.innerHTML = socialButtons(); });
  document.querySelectorAll('[data-contact]').forEach((b) => {
    b.hidden = !CFG.CONTACT_URL;
    b.textContent = CFG.CONTACT_LABEL || 'تواصل معي';
  });
  const setVer = (v) => { $('appVersion').textContent = 'الإصدار ' + v; $('drawerVer').textContent = 'صرّاف · الإصدار ' + v; };
  setVer(CFG.APP_VERSION || '');
  P('App')?.getInfo().then((i) => setVer(i.version)).catch(() => {});
}

// 7 نقرات على رقم الإصدار → إظهار إعدادات المصدر (رابط الخادم والقنوات)
let devTaps = 0, devTapTimer = null;
function onVersionTap() {
  if (unlocked()) {go('settings');openSettingsGroup('sourceSection');return;}
  devTaps++;
  clearTimeout(devTapTimer);
  devTapTimer = setTimeout(() => { devTaps = 0; }, 2500);
  const left = DEV_TAPS - devTaps;
  if (left <= 0) {
    devTaps = 0;
    openGate();
  } else if (devTaps >= 3) toast(`باقي ${left} ${left === 1 ? 'نقرة' : left === 2 ? 'نقرتين' : 'نقرات'}`, 900);
}

// ================= زر فيديو الأسبوع العائم (أعلى الشاشة — مثل فقاعة الماسنجر) =================
let currentWeeklyKey = '', currentWeeklyVideo = null;
function openVideoPop() {
  if (!currentWeeklyVideo) return;
  $('wvTitle').textContent = currentWeeklyVideo.title || 'فيديو جديد على قناتي';
  const desc = $('wvDesc');
  if (desc) { desc.textContent = currentWeeklyVideo.desc || ''; desc.hidden = !currentWeeklyVideo.desc; }
  $('wvOpen').onclick = () => {
    const targetUrl = currentWeeklyVideo?.url;
    // إزالة الزر العائم نهائياً لهذا الفيديو بعد الضغط على المشاهدة (يعود تلقائياً فقط مع فيديو أسبوع جديد)
    hideVideoBubble();
    if (targetUrl) openExternal(targetUrl);
  };
  const bd = $('videoPopBackdrop'), pop = $('videoPop');
  bd.hidden = false; pop.hidden = false;
  void bd.offsetWidth;
  bd.classList.add('show');
  const dot = $('vbDot'); if (dot) dot.hidden = true;
}
function closeVideoPop() {
  const bd = $('videoPopBackdrop'), pop = $('videoPop');
  if (!pop || pop.hidden) return;
  bd.classList.remove('show');
  pop.hidden = true;
  setTimeout(() => { bd.hidden = true; }, reduceMotion ? 0 : 200);
}
function hideVideoBubble() {
  closeVideoPop();
  if (currentWeeklyKey) store.set(LS.wvDismissed, currentWeeklyKey);
  const b = $('videoBubble'); if (b) b.hidden = true;
}
function setupVideoBubble() {
  const b = $('videoBubble');
  if (!b) return;
  // استعادة آخر مكان سحبه المستخدم
  const saved = store.get(LS.wvPos);
  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    b.style.left = Math.max(10, Math.min(window.innerWidth - 62, saved.x)) + 'px';
    b.style.top = Math.max(66, Math.min(window.innerHeight - 90, saved.y)) + 'px';
  }
  let sx = 0, sy = 0, ox = 0, oy = 0, moved = false, dragging = false, justDraggedAt = 0;
  // منع تعارض اللمس مع pull-to-refresh
  b.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  b.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: true });
  b.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    dragging = true; moved = false;
    const rect = b.getBoundingClientRect();
    sx = e.clientX; sy = e.clientY; ox = rect.left; oy = rect.top;
  });
  b.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    // عتبة 14px متوافقة مع شاشات اللمس حتى لا يُحسب النقر سحباً بالخطأ
    if (!moved && (Math.abs(dx) > 14 || Math.abs(dy) > 14)) {
      moved = true;
      b.classList.add('dragging');
      try { b.setPointerCapture?.(e.pointerId); } catch {}
    }
    if (!moved) return;
    const nx = Math.max(8, Math.min(window.innerWidth - 58, ox + dx));
    const ny = Math.max(64, Math.min(window.innerHeight - 80, oy + dy));
    b.style.left = nx + 'px';
    b.style.top = ny + 'px';
  });
  const finish = () => {
    if (!dragging) return;
    dragging = false;
    b.classList.remove('dragging');
    if (moved) {
      justDraggedAt = Date.now();
      const rect = b.getBoundingClientRect();
      const snapX = rect.left + rect.width / 2 < window.innerWidth / 2 ? 12 : window.innerWidth - 62;
      b.style.left = snapX + 'px';
      store.set(LS.wvPos, { x: snapX, y: Math.round(rect.top) });
    }
  };
  b.addEventListener('pointerup', finish);
  b.addEventListener('pointercancel', finish);
  // الاعتماد على حدث click الأصلي للفتح المضمون 100% على جميع هواتف أندرويد
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (Date.now() - justDraggedAt < 350) return;
    openVideoPop();
  });
}
function showWeeklyBubble(wv) {
  const b = $('videoBubble');
  if (!b || !wv || !wv.url || !/^https?:\/\//i.test(wv.url)) return;
  if (store.get(LS.tipsOn, true) === false) { b.hidden = true; return; }
  currentWeeklyKey = String(wv.date || wv.url);
  currentWeeklyVideo = wv;
  if (store.get(LS.wvDismissed) === currentWeeklyKey) { b.hidden = true; return; }
  const dot = $('vbDot'); if (dot) dot.hidden = false;
  // The tip request may resolve after the user has opened their wallet.
  b.hidden = currentView !== 'main';
}
async function loadTip() {
  const b = $('videoBubble');
  if (!b) return;
  if (store.get(LS.tipsOn, true) === false) { b.hidden = true; return; }
  // إظهار فوري من الكاش (أو رابط قناة يوتيوب كاحتياط) حتى يعمل الزر العائم مباشرة بدون انتظار الشبكة
  const ytFallback = (CFG.SOCIAL || []).find((s) => s.platform === 'youtube' && s.url);
  const cached = store.get(LS.wvCache) || (ytFallback ? { title: 'شاهد أحدث فيديو على قناتي', url: ytFallback.url, date: 'channel' } : null);
  if (cached) showWeeklyBubble(cached);
  const url = contentUrl();
  if (!url) return;
  // تحديث tips.json مرة كل 30 دقيقة كحد أقصى لتقليل الحمل (والكاش يظهر فوراً)
  const lastTip = store.get(LS.lastTipAt, 0);
  if (store.get(LS.wvCache) && Date.now() - lastTip < 30 * 60000) return;
  if (!(await checkOnlineFast())) return;
  try {
    const c = await fetchWithTimeout(url + (url.includes('?') ? '&' : '?') + 't=' + Math.floor(Date.now() / 300000), 6000);
    store.set(LS.lastTipAt, Date.now());
    const wv = c && c.weekly_video;
    if (wv && wv.url && /^https?:\/\//i.test(wv.url)) {
      store.set(LS.wvCache, wv);
      showWeeklyBubble(wv);
    }
  } catch { /* نُبقي على النسخة المخزّنة */ }
}

// ================= الإشعار الصباحي + تنبيه السعر =================
// الموعد: منبّه دقيق أصلي (SarrafNative.setMorning). المحتوى: آخر أسعار التطبيق،
// والـ Background Runner بيحدّثه بأسعار طازة خلال الساعتين قبل الموعد.
function notifySettings() {
  const n = store.get(LS.notify, { enabled: false, time: CFG.NOTIFY_DEFAULT_TIME || '09:00' });
  if (!Array.isArray(n.times) || !n.times.length) n.times = [n.time || CFG.NOTIFY_DEFAULT_TIME || '09:00'];
  n.times = n.times.slice(0, CFG.NOTIFY_MAX_TIMES || 3);
  return n;
}
function changeSettings() { return store.get(LS.change, { enabled: false, pct: CFG.PRICE_CHANGE_PCT || 1, minHours: CFG.PRICE_CHANGE_MIN_HOURS || 2 }); }
function alertKey(){return LS.alert+'.'+$('assetAlert').value;}
function alertSettings() { return store.get(alertKey(), { enabled: false, dir: 'above', value: null }); }

// نص الإشعار: العملات المفعّلة بترتيب المستخدم + غرام 21 بعملة الذهب المختارة
const NOTIFY_ICON = { USD: '💵 ', TRY: '₺ ', EUR: '€ ' };
function morningText(r) {
  const m = state.mode, cur = state.goldCur, cfg = GOLD_CURS[cur];
  const lines = [];
  for (const id of enabledIds()) {
    if (id === 'GOLD') {
      const g = goldIn(r, '21', cur, m);
      if (g != null) lines.push(`🥇 غرام عيار 21: ${cur === 'USD' ? '$' : ''}${fmtNum(g, cur === 'USD' ? 2 : cfg.dec)}${cur !== 'USD' ? ' ' + cfg.sym : ''}${r.gold?.estimated ? ' (تقديري)' : ''}`);
      continue;
    }
    const p = priceOf(r, id);
    if (p) lines.push(`${NOTIFY_ICON[id] || ''}${SHORT_NAME[id]}: ${fmtNum(p.buy, 2)} / ${fmtNum(p.sell, 2)} ل.س`);
  }
  return lines.join('\n') || `💵 الدولار: ${fmtNum(r.usd_syp.buy, 2)} / ${fmtNum(r.usd_syp.sell, 2)} ل.س`;
}

async function runnerEvent(event, details = {}) {
  const BR = P('BackgroundRunner');
  if (!BR) return null;
  return BR.dispatchEvent({ label: RUNNER_LABEL, event, details });
}
function backgroundApi(){
  const configured=apiUrl();
  if(configured)return configured;
  if(!isNative || CFG.PRIVATE_PREVIEW || !CFG.LIVE_URL || channels().join(',')!==CFG.CHANNELS.join(','))return '';
  return CFG.LIVE_URL.replace(/\/$/,'')+'/rates';
}
async function pushRunnerSettings(force = true) {
  const n = notifySettings();
  const payload = {
    enabled: n.enabled, time: n.times[0], times: n.times, apiUrl: backgroundApi(), channels: channels(),
    goldChannels: CFG.GOLD_CHANNELS || '', goldApi: '', contentUrl: contentUrl(),
    goldCur: state.goldCur, oldPerNew: RATIO, mode: state.mode, alert: store.get(LS.alert+".USD",null), alerts: allAlerts(), recovery:store.get("recovery",false),
    urgent:!!store.get('urgent44'),change: changeSettings(), order: enabledIds(), bgRefresh: false, nativeWidgets: true,
  };
  const sig = JSON.stringify(payload);
  if (!force && store.get(LS.runnerSig) === sig) return;
  try {
    await runnerEvent('configure', payload);
    store.set(LS.runnerSig, sig);
  } catch (e) { console.warn('runner configure', e); }
}
async function pushMorning() {
  const N = P('SarrafNative');
  if (!N) return null;
  const n = notifySettings();
  try {
    return await N.setMorning({ enabled: n.enabled, times: n.times, ...(state.rates ? { body: morningText(state.rates) } : {}) });
  } catch (e) { console.warn('setMorning', e); return null; }
}
async function ensureNotifyPermission() {
  const LN = P('LocalNotifications');
  if (!LN) return !isNative;
  try {
    let s = await LN.checkPermissions();
    if (s.display !== 'granted') s = await LN.requestPermissions();
    return s.display === 'granted';
  } catch { return false; }
}
async function setNotify(enabled, times) {
  const n = notifySettings();
  if (enabled && !(await ensureNotifyPermission())) {
    enabled = false;
    $('notifyStatus').textContent = 'ما في صلاحية للإشعارات. فعّلها من إعدادات الجهاز ← التطبيقات ← صرّاف.';
  }
  const t = (times || n.times).filter(Boolean).slice(0, CFG.NOTIFY_MAX_TIMES || 3);
  store.set(LS.notify, { enabled, time: t[0], times: t });
  await pushRunnerSettings();
  await pushMorning();
  return enabled;
}
function setupNotifyPrompt() {
  const card = $('notifyPrompt');
  const launches = store.get(LS.launches, 0) + 1;
  store.set(LS.launches, launches);
  if (!isNative || launches < 2 || store.get(LS.notifyPrompted) || notifySettings().enabled) return;
  $('notifyPromptTime').textContent = notifySettings().times[0];
  card.hidden = false;
  $('notifyYes').onclick = async () => { store.set(LS.notifyPrompted, true); card.hidden = true; await setNotify(true); };
  $('notifyNo').onclick = () => { store.set(LS.notifyPrompted, true); card.hidden = true; };
}

// إذا النظام ممكن يأخّر أو يمنع الإشعار (توفير البطارية / منع الخلفية / بدون منبّهات دقيقة) منشرح للمستخدم شو يعمل
async function checkBackground() {
  const box = $('bgWarn'), N = P('SarrafNative');
  box.hidden = true;
  const widgetStatus = $('widgetStatus');
  widgetStatus.hidden = true;
  if (!N) return;
  let s;
  try { s = await N.status(); } catch { return; }
  const morning = notifySettings().enabled;
  if (s.widgets) {
    widgetStatus.hidden = false;
    const check = s.widgetCheckAt ? (s.widgetFailed ? 'تعذّر آخر فحص ' : 'آخر فحص ') + ago(s.widgetCheckAt) : 'بانتظار أول فحص بالخلفية';
    widgetStatus.textContent = 'الويدجت · ' + check + '. الفحص كل 15 دقيقة تقريباً وقد يؤخّره أندرويد.';
  } else if (!(morning || alertSettings().enabled || changeSettings().enabled)) return;
  const problems = [];
  if (morning && !s.exact) problems.push('صلاحية "المنبّهات والتذكيرات" مسكّرة، فالإشعار الصباحي ممكن يتأخر كم دقيقة.');
  if (s.backgroundRestricted) problems.push('النظام مانع التطبيق يشتغل بالخلفية، فتنبيه السعر وتحديث الويدجت ما رح يشتغلوا.');
  else if (!s.ignoringBattery) problems.push('توفير البطارية مفعّل للتطبيق، فممكن النظام يأخّر تحديث الأسعار بالخلفية وتنبيه السعر.');
  if (!problems.length) return;
  $('bgWarnText').textContent = problems.join(' ');
  const man = String(s.manufacturer || '').toLowerCase();
  const steps = ['اضغط "افتح إعدادات البطارية" تحت.', 'اختار "صرّاف" من القائمة (إذا ما بيّن، اختار "كل التطبيقات").', 'اختار "بدون قيود" أو "عدم التحسين".'];
  if (/xiaomi|redmi|poco/.test(man)) steps.push('على شاومي كمان: الإعدادات ← التطبيقات ← صرّاف ← "التشغيل التلقائي" شغّال، و"توفير البطارية" ← "بلا قيود".');
  else if (/huawei|honor/.test(man)) steps.push('على هواوي كمان: الإعدادات ← البطارية ← تشغيل التطبيقات ← صرّاف ← "إدارة يدوية" وفعّل الخيارات التلاتة.');
  else if (/samsung/.test(man)) steps.push('على سامسونج كمان: الإعدادات ← البطارية ← حدود استخدام الخلفية ← شيل صرّاف من "التطبيقات النائمة".');
  else if (/oppo|realme|vivo|oneplus/.test(man)) steps.push('كمان: الإعدادات ← البطارية ← صرّاف ← "السماح بالنشاط بالخلفية".');
  $('bgWarnSteps').innerHTML = steps.map((t) => `<li>${esc(t)}</li>`).join('');
  $('bgFixExact').hidden = !morning || s.exact;
  $('bgFixBattery').hidden = $('bgWarnSteps').hidden = s.ignoringBattery && !s.backgroundRestricted;
  box.hidden = false;
}

function describeNext(nextAt) {
  if (!nextAt || nextAt < 0) return '';
  try {
    return new Intl.DateTimeFormat('ar-SY-u-nu-latn', { timeZone: 'Asia/Damascus', weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(nextAt));
  } catch { return ''; }
}
async function fillSettings() {
  $('sourceSection').hidden = !unlocked();
  if ($('tipsEnabled')) $('tipsEnabled').checked = store.get(LS.tipsOn, true) !== false;
  $('apiUrl').value = apiUrl();
  $('channels').value = channels().join(', ');
  const n = notifySettings();
  $('notifyEnabled').checked = n.enabled;
  renderTimes();
  const c = changeSettings();
  $('changeEnabled').checked = !!c.enabled;
  $('changePct').value = String(c.pct);
  renderChangeStatus();
  $('notifyTest').hidden = !isNative;
  if (!isNative) $('notifyStatus').textContent = 'التنبيهات داخل الموقع طالما الصفحة مفتوحة.';
  else if (!n.enabled) $('notifyStatus').textContent = 'الإشعار مطفي.';
  else {
    const st = await P('SarrafNative')?.status().catch(() => null);
    const when = describeNext(st?.nextAt);
    $('notifyStatus').textContent = `رح يوصلك ${n.times.length === 1 ? 'إشعار' : n.times.length === 2 ? 'إشعارين' : n.times.length + ' إشعارات'} كل يوم الساعة ${n.times.join(' و ')} بتوقيت دمشق${when ? ` (الجاي: ${when})` : ''}.`;
  }
  const a = alertSettings();
  $('alertEnabled').checked = !!a.enabled;
  $('alertValue').value = a.value ? String(a.value) : '';
  if (!a.value && state.rates) $('alertValue').placeholder = fmtNum(Math.round(state.rates.usd_syp[state.mode] * 1.03), 0);
  document.querySelectorAll('#alertDir [data-dir]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.dir === a.dir)));
  renderAlertStatus();
  checkBackground();
}
// أوقات الإشعار (1 لـ 3)
function renderTimes() {
  const n = notifySettings(), max = CFG.NOTIFY_MAX_TIMES || 3;
  $('notifyTimes').innerHTML = n.times.map((t, i) => `<div class="time-row">
      <input class="text-in time-in" type="time" dir="ltr" value="${esc(t)}" data-i="${i}" aria-label="الوقت ${i + 1}" />
      ${n.times.length > 1 ? `<button class="ghost press small-btn time-del" data-del="${i}" aria-label="حذف الوقت">حذف</button>` : ''}
    </div>`).join('');
  $('addTime').hidden = n.times.length >= max;
}
async function saveTimes(times) {
  await setNotify(notifySettings().enabled, times);
  fillSettings();
}
function renderChangeStatus() {
  const c = changeSettings();
  $('changeStatus').textContent = !isNative ? 'التنبيه بيظهر والصفحة مفتوحة.'
    : c.enabled ? `رح يوصلك إشعار إذا تغيّر الدولار أو التركي أو الذهب (المفعّلين) أكتر من ${fmtNum(c.pct, 2)}% عن آخر سعر بلّغناك فيه. الفحص كل ربع ساعة تقريباً.`
      : 'التنبيه مطفي.';
}
async function saveChange(patch) {
  let c = { ...changeSettings(), ...patch };
  if (!(c.pct > 0)) c.pct = CFG.PRICE_CHANGE_PCT || 1;
  if (c.enabled && isNative && !(await ensureNotifyPermission())) { c.enabled = false; toast('لازم تسمح بالإشعارات'); }
  store.set(LS.change, c);
  $('changeEnabled').checked = !!c.enabled;
  renderChangeStatus();
  await pushRunnerSettings();
  checkBackground();
}

// ================= شاشة ترتيب العملات =================
function renderOrder() {
  const NAMES = Object.fromEntries([...CURRENCIES.map((c) => [c.id, c]), ['GOLD', { name: 'الذهب (القسم كامل)', flag: '🥇', fam: 'gold', code: 'عيارات + حاسبة' }]]);
  $('orderList').innerHTML = getOrder().map((o) => {
    const c = NAMES[o.id];
    return `<div class="order-row fam-${c.fam}" role="listitem" data-id="${o.id}">
      <button class="drag" aria-label="اسحب لتغيير الترتيب">⠿</button>
      <span class="flag">${flagHtml(c.flag)}</span>
      <div class="meta"><div class="name">${c.name}</div><div class="code">${esc(c.code || '')}</div></div>
      <label class="toggle"><input type="checkbox" ${o.on ? 'checked' : ''} data-on="${o.id}" aria-label="إظهار ${c.name}"><i></i></label>
    </div>`;
  }).join('');
}
function saveOrderFromDom() {
  const list = [...$('orderList').querySelectorAll('.order-row')].map((el) => ({ id: el.dataset.id, on: el.querySelector('[data-on]').checked }));
  store.set(LS.order, list);
  render(false);
  if (state.rates) afterNewRates(state.rates);
  pushRunnerSettings();
}
function setupOrder() {
  const box = $('orderList');
  box.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-on]'); if (!cb) return;
    const anyCurrency = [...box.querySelectorAll('[data-on]')].some((x) => x.checked && x.dataset.on !== 'GOLD');
    if (!anyCurrency) { cb.checked = true; toast('لازم تضل عملة وحدة مفعّلة على الأقل'); return; }
    saveOrderFromDom();
  });
  // سحب وإفلات بالمقبض ⠿ (لمس أو ماوس)
  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.drag'); if (!h) return;
    const row = h.closest('.order-row');
    drag = { row, y: e.clientY, id: e.pointerId };
    row.classList.add('dragging');
    h.setPointerCapture(e.pointerId);
    haptic();
    e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    drag.row.style.transform = `translateY(${dy}px)`;
    const rows = [...box.querySelectorAll('.order-row')];
    const i = rows.indexOf(drag.row), h = drag.row.offsetHeight;
    if (dy > h * 0.6 && rows[i + 1]) { rows[i + 1].after(drag.row); drag.y += h; drag.row.style.transform = `translateY(${e.clientY - drag.y}px)`; haptic(); }
    else if (dy < -h * 0.6 && rows[i - 1]) { rows[i - 1].before(drag.row); drag.y -= h; drag.row.style.transform = `translateY(${e.clientY - drag.y}px)`; haptic(); }
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.row.classList.remove('dragging');
    drag.row.style.transform = '';
    drag = null;
    saveOrderFromDom();
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  $('orderReset').addEventListener('click', () => { store.set(LS.order, null); renderOrder(); saveOrderFromDom(); toast('رجع الترتيب الأصلي'); });
}

// ================= سحب لتحت للتحديث + ضغطة مطوّلة =================
function setupPullToRefresh() {
  const ptr = $('ptr');
  let y0 = null, dy = 0;
  const blocked = () => currentView !== 'main' || drawerOpen() || !$('shareSheet').hidden || !$('updModal').hidden;
  window.addEventListener('touchstart', (e) => {
    if (blocked() || window.scrollY > 0 || state.loading) { y0 = null; return; }
    y0 = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    if (dy > 4) { ptr.classList.add('pull'); ptr.style.transform = `translate(-50%, ${Math.min(dy * 0.5, 64)}px) rotate(${dy * 2}deg)`; }
  }, { passive: true });
  window.addEventListener('touchend', () => {
    if (y0 == null) return;
    y0 = null;
    if (dy > 90) { haptic(); refresh({ manual: true }); loadRemoteHistory(); }
    else { ptr.classList.remove('pull'); ptr.style.transform = ''; }
  });
}
function setupLongPress() {
  let t = null, sx = 0, sy = 0;
  const cancel = () => { clearTimeout(t); t = null; };
  $('view-main').addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.card, .chip');
    if (!card || e.target.closest('input, select, textarea')) return;
    sx = e.clientX; sy = e.clientY;
    t = setTimeout(() => { t = null; haptic(); go('order'); }, 650);
  });
  $('view-main').addEventListener('pointermove', (e) => { if (t && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); });
  $('view-main').addEventListener('pointerup', cancel);
  $('view-main').addEventListener('pointercancel', cancel);
}

function renderAlertStatus() {
  const a = alertSettings();
  const kind = state.mode === 'sell' ? 'المبيع' : 'الشراء';
  $('alertStatus').textContent = !isNative ? 'التنبيه بيظهر والصفحة مفتوحة.'
    : a.enabled && a.value ? `رح يوصلك إشعار مرة وحدة لما يصير سعر ${kind} ${a.dir === 'below' ? 'تحت' : 'فوق'} ${fmtNum(a.value, 2)} ل.س. الفحص كل ربع ساعة تقريباً.`
      : 'التنبيه مطفي.';
}
async function saveAlert(patch) {
  let a = { ...alertSettings(), ...patch };
  if (a.enabled && !(a.value > 0)) { a.enabled = false; toast('اكتب السعر أول'); }
  if (a.enabled && isNative && !(await ensureNotifyPermission())) { a.enabled = false; toast('لازم تسمح بالإشعارات'); }
  store.set(alertKey(), a);
  $('alertEnabled').checked = !!a.enabled;
  renderAlertStatus();
  await pushRunnerSettings();
  if (a.enabled) runnerEvent('alertNow').catch(() => {});
  checkBackground();
}

// ================= الأحداث =================
function init() {
  paintWallet=setupWallet(state,()=>[...(state.remoteHist||[]),...store.get(LS.hist,[])],toast);
  bindAmounts(['amount','gcGrams','gcFee','alertValue','changePct','onOld','onNew']);
  if(!Object.hasOwn(labels,state.chartWhat))state.chartWhat='usd';
  const chartPicker=$('chartSelector');
  for(const [key,name] of Object.entries(labels))chartPicker.add(new Option(name,key));
  chartPicker.value=state.chartWhat;
  chartPicker.onchange=()=>{state.chartWhat=chartPicker.value;store.set(LS.chartWhat,state.chartWhat);renderChart()};
  setupSettingsGroups();setupPreview();setupAppleInstall();
  setupDashboard(store, night => P('SarrafNative')?.setAppearance?.({ night }).catch(() => {}));
  $('quoteRefresh').onclick = () => refresh({ manual: true });
  // دخول البطاقات بالتتابع (60ms بين كل وحدة)
  if (!reduceMotion && Element.prototype.animate) {
    document.querySelectorAll('#view-main .enter').forEach((el, i) => {
      const anim = el.animate(
        [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
        { duration: 280, delay: i * 60, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
      // أمان: حتى لو توقفت الإطارات، المحتوى يظهر بعد وقت قصير
      setTimeout(() => anim.cancel(), i * 60 + 450);
    });
  }

  // اهتزاز خفيف عند ضغط أي زر أو بطاقة
  document.addEventListener('pointerdown', (e) => { if (e.target.closest('.press, .chip, .seg button, .social-btn')) haptic(); }, { passive: true });

  const amt = $('amount');
  amt.value = store.get(LS.amount, '1');
  amt.addEventListener('input', () => {
    const n = amt.value.replace(/[^0-9٠-٩۰-۹.,،٬٫ ]/g, '');
    if (n !== amt.value) amt.value = n;
    if(Number.isFinite(entry(amt)))store.set(LS.amount, amt.value);
    // Only the numbers change while typing. Keep the flags and gold selector mounted.
    const rates = state.rates;
    if (!rates) return;
    const source = srcRate(rates), amount = entry(amt);
    for (const row of $('results').querySelectorAll('[data-row]')) {
      const id = row.dataset.row;
      const target = id === 'GOLD' ? goldSyp(rates, state.resKarat, tradeMode()?'sell':state.mode)
        : CURRENCIES.find(c => c.id === id)?.rate(rates, tradeMode()?'sell':state.mode);
      const el = row.querySelector('.val');
      const v = Number.isFinite(amount)&&source && target ? amount * source / target : null;
      el.dataset.v = v ?? '';
      setNum(el, el.dataset.k, v, Number(el.dataset.dec), false);
    }
  });
  amt.addEventListener('focus', () => amt.select());
  $('quickAmts').innerHTML = (CFG.QUICK_AMOUNTS || []).map((v) => `<button class="press" data-v="${v}">${fmtNum(v, 0)}</button>`).join('');
  $('quickAmts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    amt.value = b.dataset.v; store.set(LS.amount, amt.value); renderResults(true);
  });

  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    state.tab = b.dataset.tab; store.set(LS.tab, state.tab); renderTabs();
  });
  $('sourceCurrency').addEventListener('change', (e) => {
    state.src = e.target.value;
    store.set(LS.src, state.src);
    renderChips(); renderResults(false);
  });
  $('karatPick').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.karat = b.dataset.k; store.set(LS.karat, state.karat);
    renderChips(); renderResults(false);
  });
  $('results').addEventListener('change', (e) => {
    if (e.target.id !== 'resKarat') return;
    state.resKarat = e.target.value; store.set(LS.resKarat, state.resKarat);
    renderResults(false);
  });
  document.querySelector('.mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]'); if (!b) return;
    state.mode = b.dataset.mode; store.set(LS.mode, state.mode);
    renderChips(); renderResults(true); renderGold(true); renderChart();
    pushRunnerSettings();
    if (state.rates) afterNewRates(state.rates);
  });
  $('goldCur').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cur]'); if (!b) return;
    if (b.dataset.cur === state.goldCur) return;
    state.goldCur = b.dataset.cur; store.set(LS.goldCur, state.goldCur);
    // إذا كانت الصياغة بغير الدولار نصفرها عند تبديل العملة حتى لا تتضخم الأرقام
    if (state.gcFeeCur !== 'USD' && $('gcFee').value) {
      $('gcFee').value = '';
      store.set(LS.gcFee, '');
      toast('تم تصفير أجرة الصياغة لتغيير العملة');
    }
    renderGold(true);
    pushRunnerSettings();
    if (state.rates && notifySettings().enabled) P('SarrafNative')?.setMorning({ body: morningText(state.rates) }).catch(() => {});
  });
  $('gcFeeCur')?.addEventListener('click', () => {
    if (state.goldCur === 'USD') { toast('الذهب والصياغة بالدولار ($)'); return; }
    state.gcFeeCur = state.gcFeeCur === 'USD' ? 'CUR' : 'USD';
    store.set(LS.gcFeeCur, state.gcFeeCur);
    if ($('gcFee').value) { $('gcFee').value = ''; store.set(LS.gcFee, ''); }
    renderGoldCalc(false);
  });
  $('gcGrams').value = store.get(LS.gcGrams, '1');
  $('gcFee').value = store.get(LS.gcFee, '');
  for (const [id, key] of [['gcGrams', LS.gcGrams], ['gcFee', LS.gcFee]]) {
    $(id).addEventListener('input', (e) => {
      const n = normalizeDigits(e.target.value).replace(/[^\d.,]/g, '');
      if (n !== e.target.value) e.target.value = n;
      store.set(key, n); renderGoldCalc(false);
    });
    $(id).addEventListener('focus', (e) => e.target.select());
  }
  $('gcDir').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dir]'); if (!b) return;
    state.gcDir = b.dataset.dir; store.set(LS.gcDir, state.gcDir);
    $('gcGrams').value = state.gcDir === 'm2g' ? '' : '1';
    store.set(LS.gcGrams, $('gcGrams').value);
    renderGoldCalc(false);
    $('gcGrams').focus();
  });
  $('gcKarat').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    state.gcKarat = b.dataset.k; store.set(LS.gcKarat, state.gcKarat); renderGoldCalc(true);
  });
  $('shareBtn').addEventListener('click', openShareSheet);
  $('shareBackdrop').addEventListener('click', closeShareSheet);
  $('shareClose')?.addEventListener('click', closeShareSheet);
  $('livePill')?.addEventListener('click', () => { toast('عم نحدّث الأسعار…', 1000); refresh({ manual: true }); });
  $('tipsEnabled')?.addEventListener('change', (e) => {
    store.set(LS.tipsOn, e.target.checked);
    if (e.target.checked) { store.set(LS.wvDismissed, ''); loadTip(); }
    else { closeVideoPop(); if ($('videoBubble')) $('videoBubble').hidden = true; }
  });
  $('wvClose')?.addEventListener('click', closeVideoPop);
  $('wvHide')?.addEventListener('click', hideVideoBubble);
  $('videoPopBackdrop')?.addEventListener('click', closeVideoPop);
  $('shareSheet').addEventListener('click', (e) => { const b = e.target.closest('[data-share]'); if (b) shareRates(b.dataset.share); });
  $('updateClose').addEventListener('click', () => { $('updateBar').hidden = true; });
  $('chartWhat').addEventListener('click', (e) => {
    const b = e.target.closest('[data-what]'); if (!b) return;
    state.chartWhat = b.dataset.what; store.set(LS.chartWhat, state.chartWhat); renderChart();
  });
  $('chartRange').addEventListener('click', (e) => {
    const b = e.target.closest('[data-days]'); if (!b) return;
    state.chartDays = +b.dataset.days; store.set(LS.chartDays, state.chartDays); renderChart();
  });

  // القائمة والتنقل
  $('menuBtn').addEventListener('click', openDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go);
    if (e.target.closest('[data-back]')) go(currentView === 'privacy' ? 'about' : currentView === 'order' ? 'settings' : 'main');
    const s = e.target.closest('.social-btn'); if (s) openExternal(s.dataset.url);
    if (e.target.closest('[data-contact]')) openExternal(CFG.CONTACT_URL);
  });
  $('signature').addEventListener('click', openDrawer);
  $('checkUpdBtn').addEventListener('click', () => { closeDrawer(); checkApkUpdate(true); });
  $('updGo').addEventListener('click', () => startApkUpdate());
  $('updLater').addEventListener('click', () => { if (apkInfo) store.set(LS.updSkip, apkInfo.versionCode); closeUpdModal(); });
  $('updBackdrop').addEventListener('click', () => { closeUpdModal(); });
  $('appVersion').addEventListener('click', onVersionTap);

  // الإعدادات (المصدر: مخفية إلا بعد 7 نقرات على الإصدار)
  $('saveSettings').addEventListener('click', () => {
    if (!unlocked()) return openGate();
    const url=$('apiUrl').value.trim();
    if (url && !/^https:\/\/[^\s]+$/.test(url)) return toast('استخدم رابط HTTPS صالحاً');
    store.set(LS.api, url);
    store.set(LS.channels, $('channels').value.split(',').map((s) => s.trim().replace(/^@|^https?:\/\/t\.me\/(s\/)?/g, '')).filter(Boolean));
    state.remoteHist = null;
    pushRunnerSettings();
    go('main');
    feed.stop(); feed.start();
    refresh({ manual: true }); loadTip(); loadRemoteHistory(); checkUpdates();
  });
  $('hideDev').addEventListener('click', () => { unlockedUntil=0; $('sourceSection').hidden = true; });
  $('notifyEnabled').addEventListener('change', async (e) => {
    const on = await setNotify(e.target.checked);
    e.target.checked = on;
    store.set(LS.notifyPrompted, true);
    fillSettings();
  });
  $('notifyTimes').addEventListener('change', (e) => {
    const inp = e.target.closest('[data-i]'); if (!inp || !inp.value) return;
    const t = notifySettings().times; t[+inp.dataset.i] = inp.value; saveTimes(t);
  });
  $('notifyTimes').addEventListener('click', (e) => {
    const d = e.target.closest('[data-del]'); if (!d) return;
    const t = notifySettings().times; t.splice(+d.dataset.del, 1); saveTimes(t);
  });
  $('addTime').addEventListener('click', () => {
    const t = notifySettings().times;
    const next = ['09:00', '14:00', '20:00'].find((x) => !t.includes(x)) || '12:00';
    t.push(next); saveTimes(t);
  });
  $('changeEnabled').addEventListener('change', (e) => saveChange({ enabled: e.target.checked, pct: entry($('changePct')) }));
  $('changePct').addEventListener('change', (e) => saveChange({ pct: entry(e.target) }));
  $('notifyTest').addEventListener('click', async () => {
    if (!(await ensureNotifyPermission())) { $('notifyStatus').textContent = 'ما في صلاحية للإشعارات.'; return; }
    await pushRunnerSettings();
    await pushMorning();
    // الـ runner بيجهّز النص بأسعار طازة، بعدين المنبّه الأصلي بيبعته (نفس مسار الإشعار الصباحي)
    try { await Promise.race([runnerEvent('prepareNow'), new Promise((r) => setTimeout(r, 15000))]); } catch {}
    try { await P('SarrafNative').fireMorningNow(); toast('انبعت إشعار تجريبي'); }
    catch { $('notifyStatus').textContent = 'ما قدرنا نبعت الإشعار التجريبي.'; }
  });
  $('bgFixBattery').addEventListener('click', () => P('SarrafNative')?.openBatterySettings().catch(() => P('SarrafNative')?.openAppSettings()));
  $('bgFixExact').addEventListener('click', () => P('SarrafNative')?.openExactAlarmSettings());
  $('alertDir').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dir]'); if (!b) return;
    document.querySelectorAll('#alertDir [data-dir]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    saveAlert({ dir: b.dataset.dir });
  });
  $('alertValue').addEventListener('change', (e) => {
    const v = entry(e.target);
    if(!Number.isFinite(v))return;
    saveAlert({ value: v > 0 ? v : null });
  });
  $('alertEnabled').addEventListener('change', (e) => {
    const v = entry($('alertValue'));
    saveAlert({ enabled: e.target.checked, value: v > 0 ? v : null });
  });

  // زر الرجوع في أندرويد
  P('App')?.addListener('backButton', () => {
    for(const id of ['appleGuide','waSell','waSecret'])if($(id).open)return $(id).close();
    if ($('waDialog').open) return $('waDialog').close();
    if (drawerOpen()) return closeDrawer();
    if ($('videoPop') && !$('videoPop').hidden) return closeVideoPop();
    if (!$('shareSheet').hidden) return closeShareSheet();
    if (!$('updModal').hidden) return closeUpdModal();
    if (currentView === 'order') return go('settings');
    if (currentView === 'privacy') return go('about');
    if (currentView !== 'main') return go('main');
    P('App').exitApp();
  });

  async function checkOpenFromUpdateNotification() {
    try {
      const r = await P('SarrafNative')?.consumeOpenUpdate?.();
      if (r?.open) checkApkUpdate(true);
    } catch {}
  }

  window.addEventListener('online', () => { state.online = true; failStreak = 0; renderStatus(); startPrices(); loadTip(); });
  window.addEventListener('offline', () => {
    ++fetchSeq;
    feed.stop();
    state.online = false;
    renderStatus();
    syncFromBackground();
  });
  window.addEventListener('unhandledrejection', (e) => { console.warn('async err', e?.reason); e.preventDefault?.(); });
  function returnFromInstallSettings() {
    if (resumeInstall && $('updModal').classList.contains('open')) {
      resumeInstall = false;
      delete $('updGo').dataset.permission;
      installDownloaded();
    }
  }
  P('App')?.addListener('resume', returnFromInstallSettings);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { feed.stop(); return; }
    returnFromInstallSettings();
    syncFromBackground();
    checkOpenFromUpdateNotification();
    if (!feed.start() && Date.now() - lastAttemptAt >= nextDelay() - 5000) refresh();
    if (currentView === 'settings') fillSettings();
  });
  setInterval(() => { if (!document.hidden) updateTimeLabelsOnly(); }, 30000);

  setupPeople();
  setupOldNew();
  setupOrder();
  setupPullToRefresh();
  setupLongPress();
  setupVideoBubble();
  render(false);
  // مزامنة فورية من الخلفية ثم تحديث مباشر بدون تجميد الإطلاق
  // Don't block networking on a slow native read, or discard its offline result.
  Promise.race([syncFromBackground(), new Promise(resolve => setTimeout(resolve, 600))]).finally(startPrices);
  if (isNative && CFG.LIVE_URL) setupActivity(store, CFG.LIVE_URL);
  // تأخير المهام الثانوية بشكل متدرّج حتى لا تتزاحم عند الإطلاق خصوصاً عند ضعف الشبكة
  setTimeout(() => loadTip(), 600);
  setTimeout(() => loadRemoteHistory(), 1500);
  setupNotifyPrompt();
  setTimeout(() => pushRunnerSettings(false), 2000);
  if (notifySettings().enabled) setTimeout(() => pushMorning(), 2200);
  P('SarrafNative')?.otaReady().catch(() => {});
  checkOpenFromUpdateNotification();
  setTimeout(() => checkApkUpdate(false), 3200);
  setTimeout(() => checkUpdates(), 4800);
  setInterval(checkUpdates, 6 * 3600e3);
}

const tradeMode=()=>store.get('sarraf.trade',false);
const sourceAR={'sp-today.com':'الليرة اليوم · الموقع',syp2day:'الليرة اليوم · تلغرام',exchange_Currencyy:'أسعار الصرف في سوريا',aboothman33:'أبو عثمان'};
function updateQuoteState(){
  const r=state.rates;
  if(!r)return;
  const compact=q=>{
    if(q?.status==='conflict')return 'غير مؤكّد';
    if(!state.online||r.stale_fallback||['stale','cached'].includes(q?.status)||Date.now()-Date.parse(q?.post_time||r.post_time)>=14400000)return 'محفوظ';
    if(q?.status==='derived')return 'محسوب';
    if(q?.status==='manual')return 'يدوي';
    return '';
  };
  const gold=$('goldStatus'),g=r.gold;
  if(g){
    const labels=['18','21','24'].map(k=>compact(r.quotes?.['gold_'+k]||g.grades?.[k]||{post_time:g.post_time}));
    if(['18','21','24'].some(k=>g.usd?.[k]&&!g.syp?.[k]))labels.push(compact(r.quotes?.usd_syp));
    gold.textContent=['غير مؤكّد','محفوظ','محسوب','يدوي'].find(v=>labels.includes(v))||'';
    gold.hidden=!gold.textContent;
  }
  for(const id of ['TRY','EUR']){
    const el=document.querySelector('#results [data-row="'+id+'"] .code');
    if(el)el.textContent=[id,compact(r.quotes?.[PRICE_KEY[id]])].filter(Boolean).join(' · ');
  }
  const images=r.sources_tried?.find(row=>row.channel==='syp2day')?.photos||[];
  store.set('layout44',trackLayout(store.get('layout44'),images));
  if(unlocked())showAudit(r);
}
let unlockedUntil=0, attempts=0, lockedUntil=0;
const unlocked=()=>Date.now()<unlockedUntil;
function showAudit(r){
 const box=$('waAudit');box.replaceChildren();
 const line=text=>{const p=document.createElement('p');p.textContent=text;box.appendChild(p)};
 for(const [key,q] of Object.entries(r?.quotes||{})){
   if(!q?.source)continue;
   line([key,sourceAR[q.source]||q.source,fmtTime(q.post_time),q.status].join(' · '));
 }
 for(const [k,v] of Object.entries(store.get('layout44',{})))if(v.count>=2)line('⚠ تعذّرت قراءة '+v.count+' صور متتالية لنشرة '+(k==='usd'?'الدولار':'الذهب')+'، راجع القالب.');
 for(const row of r?.sources_tried||[]){
   line((sourceAR[row.channel]||row.channel)+' · '+(row.ok?row.usd_syp.buy+' / '+row.usd_syp.sell+' · '+ago(row.post_time):row.error||'غير متاح'));
   for(const photo of row.photos||[]){
     const link=document.createElement('a');link.textContent='فتح النشرة '+photo.id;
     link.href='https://t.me/syp2day/'+encodeURIComponent(photo.id);link.target='_blank';link.rel='noopener noreferrer';box.appendChild(link);
     for(const [key,part] of Object.entries(photoDecision(photo,r).parts)){
       const usd=key==='usd_syp',pair=usd?photo.pair:photo.gram?.[key.slice(5)];
       line([usd?'دولار':'ذهب '+key.slice(5),pair?pair.buy+' / '+pair.sell:'',part.reason,ago(photo.time)].filter(Boolean).join(' · '));
     }
   }
 }
 for(const x of r?.rejected||[])line([x.channel,x.karat||x.pair,x.reason].join(' · '));
}
function openGate(){
  if(!CFG.WEB_PREVIEW&&!CFG.LOCAL_GATE)return;
  if(CFG.WEB_PREVIEW){location.assign('/admin');return;}
  $('unlock').showModal();
  $('passcode').value='';$('passcode').focus();
}
async function verifyLocal(ev) {
  ev.preventDefault();
  if(Date.now()<lockedUntil){$('gateMsg').textContent='انتظر دقيقة قبل المحاولة';return;}
  const secret=$('passcode').value; $('passcode').value='';
  const gate=CFG.LOCAL_GATE;
  if(!gate || !crypto.subtle){$('gateMsg').textContent='الحماية غير متاحة في هذه النسخة';return;}
  const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),'PBKDF2',false,['deriveBits']);
  const bytes=await crypto.subtle.deriveBits({name:'PBKDF2',salt:Uint8Array.from(gate.salt.match(/../g),x=>parseInt(x,16)),iterations:gate.rounds,hash:'SHA-256'},k,256);
  if(Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')!==gate.hash){
    if(++attempts>=5){lockedUntil=Date.now()+60000;attempts=0;}
    $('gateMsg').textContent='كلمة السر غير صحيحة';return;
  }
  unlockedUntil=Date.now()+300000; attempts=0;$('gateMsg').textContent='';
  $('unlock').close();go('settings');showAudit(state.rates);openSettingsGroup('sourceSection');
  setTimeout(()=>{if(!unlocked())$('sourceSection').hidden=true;},300100);
}
function allAlerts(){
  return Object.fromEntries(Array.from($('assetAlert').options).map(o=>[o.value,store.get(LS.alert+'.'+o.value,{enabled:false})]));
}
function marketEvents(r){
  if(!r||r.disagree||r.source_kind==='manual'||r.stale_fallback||state.suspect||Date.now()-Date.parse(r.post_time)>14400000)return;
  if(isNative){
    if(store.get('urgent44')||Object.values(allAlerts()).some(a=>a.enabled)||changeSettings().enabled||store.get('recovery'))runnerEvent('quoteArrived',{rates:r}).catch(()=>{});
    return;
  }
  const day=new Date(Date.now()+10800000).toISOString().slice(0,16);
  const n=notifySettings(),c=changeSettings(), messages=[];
  if(store.get('urgent44')){
    const shift=marketShift(r,store.get('shift44',{}));
    store.set('shift44',shift.next);if(shift.body)messages.push(shift.body);
  }
  if(n.enabled&&n.times.includes(day.slice(11))&&store.get('day')!==day){messages.push(morningText(r));store.set('day',day);}
  if(store.get('recovery')&&store.get('outage'))messages.push('رجعت نشرات السوق');
  store.set('outage',false);
  for(const [id,a] of Object.entries(allAlerts())){
    const gold=id.startsWith('G'), q=r.quotes?.[gold?'gold_'+id.slice(1):PRICE_KEY[id]]||(gold?r.quotes?.gold:null);
    if(!allowsAlert(r,gold?'gold_'+id.slice(1):PRICE_KEY[id]))continue;
    const v=gold?goldSyp(r,id.slice(1),state.mode):priceOf(r,id)?.[state.mode];
    if(!(v>0))continue;
    const label=gold?'غرام '+id.slice(1):SHORT_NAME[id];
    const hit=a.enabled&&a.value>0&&(a.dir==='below'?v<=a.value:v>=a.value);
    const ref='alert.done.'+id, sig=JSON.stringify([a.value,a.dir,state.mode]);
    if(hit && store.get(ref)!==sig){messages.push(label+' وصل إلى '+fmtNum(v,3));store.set(ref,sig);}
    if(!a.enabled)store.set(ref,null);
    const refBase='baseline.'+id+'.'+state.mode;
    const base=store.get(refBase);
    if(!base||!c.enabled)store.set(refBase,v);
    else if(c.enabled && ['USD','TRY','G21'].includes(id) && enabledIds().includes(gold?'GOLD':id) && Date.now()-store.get('moved.'+id,0)>=7200000 && Math.abs(v/base-1)*100>=c.pct){messages.push('تغيّر '+label+' إلى '+fmtNum(v,3));store.set(refBase,v);store.set('moved.'+id,Date.now());}
  }
  if(messages.length){
    const body=messages.join(' · ');
    $('marketNote').hidden=false;$('marketText').textContent=body;
    if(window.Notification?.permission==='granted'&&navigator.serviceWorker?.controller&&(!$('pushEnable').checked||!messages.every(x=>x.startsWith('تحرّك مؤكد'))))
      navigator.serviceWorker.ready.then(sw=>sw.showNotification('صرّاف',{body,icon:'/app192.png',tag:'sarraf-price'})).catch(()=>{});
  }
}
function setupMarketWatch(){
  const rapid=$('rapid'), native=P('SarrafNative'),android=!!native;
  const hint=()=>fieldWatch(android?
    'الجلسة بتستمر ساعة وبتفحص كل دقيقة بالخلفية وكل 30 ثانية والتطبيق مفتوح. فيك توقفها من الإشعار.':
    'فحص كل 30 ثانية والصفحة مفتوحة. اختَر نسبة التغيّر أو السعر المطلوب تحت.');
  function fieldWatch(s){$('rapidHelp').textContent=s;}
  async function syncWatch(){
    if(android){
      const r=await native?.watchMarket?.({}).catch(()=>null);
      store.set('sarraf.rapid',!!r?.active);
    }
    rapid.checked=!!store.get('sarraf.rapid');
  }
  hint();syncWatch();
  if(android){
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncWatch()});
    setInterval(syncWatch,30000);
  }
  rapid.onchange=async()=>{
    const on=rapid.checked;
    rapid.disabled=true;
    try{
      if(on&&!changeSettings().enabled&&!Object.values(allAlerts()).some(a=>a.enabled)){
        await saveChange({enabled:true});
        if(!changeSettings().enabled)throw Error();
      }
      if(android){
        if(on&&!(await ensureNotifyPermission()))throw Error();
        await native.watchMarket({enable:on});
      }
      store.set('sarraf.rapid',on);hint();
      if(on)refresh({force:true});else scheduleNext();
    }catch{rapid.checked=false;fieldWatch('تعذّر تشغيل المتابعة. تحقق من صلاحية الإشعارات.');}
    finally{rapid.disabled=false;}
  };
  if(!CFG.WEB_PREVIEW&&!CFG.PUBLIC_WEB)return;
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('/sw.js').catch(()=>{});
    const btn=$('browserNotify');
    btn.hidden=!window.Notification||Notification.permission==='granted';
    btn.onclick=async()=>{
      try{btn.hidden=await Notification.requestPermission()==='granted';}catch{}
      toast(btn.hidden?'تم السماح بإشعارات المتصفح':'التنبيهات متاحة داخل الصفحة');
    };
  }
  $('installCard').hidden=matchMedia('(display-mode: standalone)').matches||!!navigator.standalone;
  window.addEventListener('beforeinstallprompt',e=>{
    e.preventDefault();
    $('installNow').hidden=false;
    $('installNow').onclick=async()=>{await e.prompt();$('installNow').hidden=true;};
  });
  window.addEventListener('appinstalled',()=>$('installCard').hidden=true);
}

function setupPreview(){
  $('day44').onchange=renderDaily;
  $('recover44').onclick=()=>{if(confirm('فتح واجهة 4.3 على نفس الجهاز؟ تبقى المحفظة محفوظة.')){try{localStorage.setItem('sarraf.compat','yes')}catch{}location.replace('compat43.html')}};
  $('urgent44').checked=!!store.get('urgent44');
  $('urgent44').onchange=async e=>{
    const el=e.target;
    if(isNative&&el.checked&&!(await ensureNotifyPermission()))el.checked=false;
    store.set('urgent44',el.checked);store.set('shift44',{});pushRunnerSettings();
    if(el.checked&&state.rates)marketEvents(state.rates);
  };
  setupMarketWatch();
  if(CFG.WEB_PREVIEW)setupPush();
  $('privateMark').hidden=!CFG.PRIVATE_PREVIEW;
  $('checkUpdBtn').hidden=!!(CFG.PRIVATE_PREVIEW||CFG.PUBLIC_WEB);
  $('gateForm').onsubmit=verifyLocal;
  $('exitGate').onclick=()=>$('unlock').close();
  $('closeMarket').onclick=()=>$('marketNote').hidden=true;
  $('assetAlert').onchange=()=>fillSettings();
  $('recovery').checked=!!store.get('recovery');
  $('recovery').onchange=async e=>{
    if(e.target.checked&&!(await ensureNotifyPermission()))e.target.checked=false;
    store.set('recovery',e.target.checked);pushRunnerSettings();
  };
  const choose=()=>{
    const t=tradeMode();$('trade').checked=t;
    document.querySelector('.mode').hidden=t;
    $('tradeInfo').hidden=!t;
  };
  $('trade').onchange=e=>{store.set('sarraf.trade',e.target.checked);choose();render(false);};
  choose();
  if(!isNative) {
    setInterval(()=>{if(state.rates&&state.online)marketEvents(state.rates);},30000);
    window.addEventListener('offline',()=>store.set('outage',true));
  }
}

init();window.ready44=true;clearTimeout(window.recoverTimer);
// للتجربة من المتصفح
window.__sarraf = { buildShareCanvas, state, refresh, render, nextDelay, shareCaption, morningText, getOrder };
