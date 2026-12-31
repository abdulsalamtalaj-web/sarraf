// محلّل نشرات الأسعار من صفحة تليجرام العامة (https://t.me/s/<channel>)
// دالة نقية بدون اعتماديات: تعمل في Cloudflare Workers وفي Node للاختبار وفي Background Runner.

const ENTITIES = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
  '&nbsp;': ' ', '&rlm;': '', '&lrm;': '',
};

export function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => { const cp = +n; return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { const cp = parseInt(n, 16); return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; })
    .replace(/&[a-z]+;/gi, (e) => (e.toLowerCase() in ENTITIES ? ENTITIES[e.toLowerCase()] : e));
}

// تحويل الأرقام العربية والفارسية والفواصل إلى صيغة قياسية
export function normalizeDigits(s) {
  return String(s)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')            // فاصلة عشرية عربية
    .replace(/٬/g, ',')            // فاصل آلاف عربي
    .replace(/[‎‏‪-‮⁦-⁩]/g, ''); // علامات الاتجاه
}

// تفسير رقم مكتوب بفواصل: يميّز فاصل الآلاف عن الكسر العشري
//   "14,700" "11.650" "1.450.000" → آلاف      "146.75" "116.5" "146,90" → كسر
//   "1.450,5" (أوروبي) → 1450.5             "0.024" → كسر (لا يبدأ رقم آلاف بصفر)
function interpret(t) {
  const hasDot = t.includes('.'), hasComma = t.includes(',');
  if (hasDot && hasComma) {
    const last = Math.max(t.lastIndexOf('.'), t.lastIndexOf(','));
    const dec = t.slice(last + 1);
    const int = t.slice(0, last).replace(/[.,]/g, '');
    return dec.length === 3 ? parseFloat(int + dec) : parseFloat(int + '.' + dec);
  }
  const sep = hasDot ? '.' : hasComma ? ',' : null;
  if (!sep) return parseFloat(t);
  const parts = t.split(sep);
  if (parts.length > 2) return parseFloat(parts.join('')); // أكثر من فاصل = آلاف حتماً
  const [a, b] = parts;
  // فاصل واحد متبوع بثلاث خانات بالضبط والجزء الصحيح ليس صفراً = آلاف
  if (b.length === 3 && a !== '0' && a.length <= 3) return parseFloat(a + b);
  return parseFloat(a + '.' + b);
}

// استخراج أول رقم من نص
export function parseNumber(s) {
  const m = normalizeDigits(s).match(/\d(?:[\d.,]*\d)?/);
  if (!m) return null;
  const v = interpret(m[0]);
  return Number.isFinite(v) ? v : null;
}
// كل الأرقام في نص
function pairNumber(token, pair) {
  if (pair === 'try_syp' && /^\d{1,2}[.,]\d{3}$/.test(token)) return Number(token.replace(',', '.'));
  return interpret(token);
}
function allNumbers(s, pair) {
  return (normalizeDigits(s).match(/\d(?:[\d.,]*\d)?/g) || []).map(x=>pairNumber(x,pair)).filter(Number.isFinite);
}

function htmlToText(html) {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
}

// تقسيم الصفحة إلى رسائل: [{id, time, text}] من الأقدم إلى الأحدث
export function extractMessages(html) {
  const out = [];
  const parts = html.split('tgme_widget_message_wrap').slice(1);
  for (const p of parts) {
    const id = (p.match(/data-post="([^"]+)"/) || [])[1] || null;
    const time = (p.match(/<time[^>]*datetime="([^"]+)"/) || [])[1] || null;
    const m = p.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    if (!m) continue; // رسائل صور فقط
    out.push({ id, time, text: htmlToText(m[1]) });
  }
  return out;
}

// ---------------- المدن ----------------
const CITIES = [
  ['damascus', /دمشق|الشام(?!ية)/], ['aleppo', /حلب/], ['idlib', /[إا]دلب/], ['homs', /حمص/],
  ['hama', /حما[هة]/], ['latakia', /اللاذقي[هة]/], ['hasakah', /الحسك[هة]/], ['qamishli', /القامشلي/],
  ['deir', /دير\s?الزور/], ['daraa', /درعا/], ['sweida', /السويداء/], ['raqqa', /الرق[هة]/], ['tartus', /طرطوس/],
];
function detectCity(s) {
  for (const [id, re] of CITIES) if (re.test(s)) return id;
  return null;
}

// ---------------- الأزواج ----------------
// أعلام الإيموجي كبديل عن الاسم (🇺🇸 🇹🇷 🇪🇺 🇸🇾)
const FLAG_US = /\u{1F1FA}\u{1F1F8}/u, FLAG_TR = /\u{1F1F9}\u{1F1F7}/u, FLAG_EU = /\u{1F1EA}\u{1F1FA}/u;
// عملات/سلع أخرى: أي سطر يذكرها ليس من أزواجنا (مثلاً "الريال السعودي مقابل الدولار")
const OTHER = /ريال|درهم|دينار|جنيه|استرليني|إسترليني|ين\b|يوان|روبل|فرنك|ذهب|فض[ةه]|بيتكوين|برنت|نفط|عيار|أونص|اونص|SAR|AED|KWD|JOD|GBP|BTC/i;

// تحديد الزوج من سطر عنوان. بدون ذكر "سوري" يُعتبر السعر بالليرة السورية افتراضياً.
function detectPair(line) {
  const l = line;
  const syp = /سوري|ل\.\s?س|SYP/i.test(l);
  const usd = /دولار|USD|\$/i.test(l) || FLAG_US.test(l);
  const tr = /ترك|TRY|₺/i.test(l) || FLAG_TR.test(l);
  const eur = /يورو|EUR|€/i.test(l) || FLAG_EU.test(l);
  if (OTHER.test(l)) return null;
  if (tr && usd && !syp) return 'try_usd';       // الدولار بالليرة التركية
  if (eur && usd && !syp) return null;           // اليورو مقابل الدولار: لا يعنينا
  if (tr) return 'try_syp';
  if (eur) return 'eur_syp';
  if (usd) return 'usd_syp';
  return null;
}

const BUY_RE = /شراء|الشراء|شرا\b|buy/i;
const SELL_RE = /مبيع|المبيع|بيع|sell/i;
const KW_RE = /^[^\d]*?(شراء|الشراء|شرا|مبيع|المبيع|بيع|buy|sell)/i;

// نطاقات منطقية (بالليرة الجديدة بعد التحويل) لرفض الأرقام الشاذة
const RANGE = { usd_syp: [50, 2000], eur_syp: [50, 2500], try_syp: [0.5, 80], try_usd: [5, 300] };
const inRange = (k, p) => p && p.buy > 0 && p.sell > 0 && p.buy >= RANGE[k][0] && p.sell <= RANGE[k][1];

// تحليل نص النشرة إلى دلاء حسب المدينة: { _: {...}, damascus: {...}, aleppo: {...} }
function collect(text) {
  const t = normalizeDigits(text);
  const buckets = {};
  let cur = null, city = null;
  const put = (pair, side, num) => {
    const b = (buckets[city || '_'] = buckets[city || '_'] || {});
    b[pair] = b[pair] || {};
    if (b[pair][side] == null) b[pair][side] = num;
  };
  for (const rawLine of t.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const c = detectCity(line);
    if (c) city = c;
    // سطر فيه زوج ورقمان بدون كلمة شراء/مبيع: "الدولار: 11650 / 11750"
    if (!BUY_RE.test(line) && !SELL_RE.test(line)) {
      const p = detectPair(line);
      if (p) cur = p;
      else if (OTHER.test(line)) { cur = null; continue; } // عنوان عملة أخرى: تجاهل ما تحته
      const nums = allNumbers(line.replace(/\d{1,2}[:/]\d{2}(?:[:/]\d{2,4})?/g, ''), cur); // بدون أوقات وتواريخ
      if (cur && nums.length === 2 && (p || c)) {
        put(cur, 'buy', Math.min(...nums));
        put(cur, 'sell', Math.max(...nums));
      }
      continue;
    }
    // كل مقطع مفصول بـ / أو | أو - يعامل كسطر مستقل، وكذلك ما قبل كل كلمة شراء/مبيع
    // ("الدولار شراء 146.9 مبيع 147.4" → "الدولار" + "شراء 146.9" + "مبيع 147.4")
    const segs = line.split(/\s[\/|]\s|\s-\s|،\s/).flatMap((s) => s.split(/(?=شراء|مبيع|\bbuy|\bsell)/i));
    for (const seg0 of segs) {
      const seg = seg0.trim();
      if (!seg) continue;
      const sc = detectCity(seg);
      if (sc) city = sc;
      const isBuy = BUY_RE.test(seg);
      const isSell = !isBuy && SELL_RE.test(seg);
      const head = seg.split(BUY_RE)[0].split(SELL_RE)[0];
      const p = detectPair(head);
      if (p) cur = p;
      else if (OTHER.test(head)) { cur = null; continue; }
      if (!isBuy && !isSell) continue;
      if (!cur) continue;
      const token = seg.replace(KW_RE, '').match(/\d(?:[\d.,]*\d)?/);
      const num = token ? pairNumber(token[0],cur) : null;
      if (num == null) continue;
      put(cur, isBuy ? 'buy' : 'sell', num);
    }
  }
  return buckets;
}

function validPairs(r) {
  const o = {};
  for (const k of Object.keys(RANGE)) {
    const p = r[k];
    if (!p || p.buy == null || p.sell == null) continue;
    if (p.buy > p.sell) continue;        // فحص منطقي: الشراء لا يكون أكبر من المبيع
    o[k] = { buy: p.buy, sell: p.sell };
  }
  return o;
}

// تحليل نص رسالة واحدة. يرجع null إذا لم تكن نشرة أسعار صالحة.
// النشرات المقسّمة حسب المدن: دمشق افتراضياً، وإلا القسم العام، وإلا أول مدينة صالحة.
export function parseBulletin(text, preferCity = 'damascus', allowPartial = false) {
  const buckets = collect(text);
  const order = [preferCity, '_', ...Object.keys(buckets)];
  for (const key of order) {
    if (!buckets[key]) continue;
    // قيم القسم العام (مثل التركي مقابل الدولار) تكمّل قسم المدينة
    const merged = key === '_' ? buckets._ : { ...(buckets._ || {}), ...buckets[key] };
    const r = fixUnits(validPairs(merged));
    for (const k of Object.keys(r)) if (!inRange(k, r[k])) delete r[k];
    if (r.usd_syp || (allowPartial && (r.eur_syp || r.try_syp || r.try_usd))) {
      if (key !== '_') r.city = key;
      return r;
    }
  }
  return null;
}

function scale(pair, f) {
  return pair ? { buy: round(pair.buy * f), sell: round(pair.sell * f) } : pair;
}
function round(v) {
  return v == null ? v : Math.round(v * 10000) / 10000;
}

// الليرة القديمة → الجديدة بالقسمة على 100، وتصحيح صيغة 3 منازل عشرية (146.500 → 146.5)، وقلب TRY/USD إن جاء معكوساً
export function fixUnits(r) {
  const o = { ...r };
  if (o.usd_syp) {
    if (o.usd_syp.buy > 50000 && o.usd_syp.buy / 1000 >= 30 && o.usd_syp.sell / 1000 <= 500) o.usd_syp = scale(o.usd_syp, 0.001);
    else if (o.usd_syp.buy > 2000) o.usd_syp = scale(o.usd_syp, 0.01);
  }
  if (o.eur_syp) {
    if (o.eur_syp.buy > 50000 && o.eur_syp.buy / 1000 >= 30 && o.eur_syp.sell / 1000 <= 600) o.eur_syp = scale(o.eur_syp, 0.001);
    else if (o.eur_syp.buy > 2500) o.eur_syp = scale(o.eur_syp, 0.01);
  }
  if (o.try_syp && o.try_syp.buy > 80) o.try_syp = scale(o.try_syp, 0.01);
  if (o.try_usd && o.try_usd.buy < 1) {
    o.try_usd = { buy: round(1 / o.try_usd.sell), sell: round(1 / o.try_usd.buy) };
  }
  return o;
}

// تحليل نشرة منظّمة (مثل صيغة واتساب/الإدارة: المدينة / العملة / شراء / مبيع / وحدة التسعير / وقت النشرة)
export function parseStructuredBulletin(text) {
  const t = normalizeDigits(text || '');
  if (!/العملة\s*:|وحدة\s*التسعير\s*:/.test(t)) return null;
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
  let city = null, pair = 'usd_syp', buy = null, sell = null, oldUnit = false, postTime = null;
  for (const line of lines) {
    const m = line.match(/^([^:：]+)[:：]\s*(.+)$/);
    if (!m) continue;
    const k = m[1].trim(), v = m[2].trim();
    if (/المدينة|المحافظة/.test(k)) { city = detectCity(v) || city; continue; }
    if (/العملة/.test(k)) { const p = detectPair(v); if (p) pair = p; continue; }
    if (/شراء/i.test(k)) { const n = parseNumber(v); if (n != null) buy = n; continue; }
    if (/مبيع|بيع/i.test(k)) { const n = parseNumber(v); if (n != null) sell = n; continue; }
    if (/وحدة/i.test(k)) { oldUnit = /قديم/i.test(v); continue; }
    if (/وقت|تاريخ/i.test(k)) {
      const ts = Date.parse(v);
      if (Number.isFinite(ts)) postTime = new Date(ts).toISOString();
    }
  }
  if (buy == null || sell == null || buy > sell) return null;
  if (oldUnit && buy > 200) { buy = round(buy / 100); sell = round(sell / 100); }
  const r = fixUnits(validPairs({ [pair]: { buy, sell } }));
  if (!r[pair] || !inRange(pair, r[pair])) return null;
  if (city) r.city = city;
  if (postTime) r.post_time = postTime;
  return r;
}

// أحدث نشرة صالحة في الصفحة، ومعها النشرة التي قبلها (للتأكيد الذاتي)
export function parseChannelPage(html) {
  const msgs = extractMessages(html);
  let latest = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const time = Date.parse(msgs[i].time);
    if (!Number.isFinite(time) || time > Date.now()+300000) continue;
    const r = parseBulletin(msgs[i].text);
    if (!r) continue;
    const item = { ...r, post_time: msgs[i].time, post_id: msgs[i].id };
    if (!latest) { latest = item; continue; }
    latest.previous = { usd_syp: item.usd_syp, post_time: item.post_time };
    break;
  }
  return latest;
}

// ---------------- الذهب ----------------
// يتعرف على أسطر وصيغ متعددة من نشرات التليجرام والواتساب:
//   "أونصة الذهب: $3552.32"
//   "سعر عيار 21:\n🟢 شراء: $99\n🔴 مبيع: $101"
//   "عيار 21: $111"  أو  "عيار 21: شراء 99$ / مبيع 101$"
//   "غرام عيار 21: ١٬٢٥٠٬٠٠٠ ل.س"
//   "الليرة الذهب: 9,800,000 ل.س"
function currencyOf(line, value, fallbackCur = null) {
  if (/\$|دولار|USD/i.test(line)) return 'usd';
  if (/ل\.?\s?س|سوري|SYP/i.test(line)) return 'syp';
  if (fallbackCur) return fallbackCur;
  return value > 5000 ? 'syp' : 'usd';
}

const GOLD_STOP_RE = /فض[ةه]|يورو|ريال|درهم|دينار|جنيه|استرليني|إسترليني|برنت|نفط|بيتكوين|ترك|الليرة\s+السوري|الدولار\s+الأمريكي|BTC|EUR|SAR|AED|TRY|━{3,}/i;

function assignGoldEntry(target, curKarat, side, val, cur) {
  if (!Number.isFinite(val) || val <= 0) return;
  if (curKarat === 'lira') {
    const prev = target.lira || { value: val, cur };
    prev[side] = val;
    prev.cur = cur || prev.cur;
    prev.value = prev.sell ?? prev.buy ?? val;
    target.lira = prev;
    return;
  }
  const prev = target.gram[curKarat] || { value: val, cur };
  prev[side] = val;
  prev.cur = cur || prev.cur;
  prev.value = prev.sell ?? prev.buy ?? val;
  target.gram[curKarat] = prev;
}

export function parseGold(text) {
  const t = normalizeDigits(text);
  if (!/ذهب|عيار/.test(t)) return null;
  const g = { ounce_usd: null, gram: {}, lira: null };
  let curKarat = null;
  let sectionCur = null;
  for (const raw of t.split('\n')) {
    const line = raw.trim();
    if (!line) { continue; }
    // إذا دخلنا بقسم فضة/عملات عالمية/نفط/بيتكوين نُنهي سياق العيار حتى لا تتسرب أرقام غريبة
    if (GOLD_STOP_RE.test(line) && !/ذهب|عيار/.test(line)) {
      curKarat = null;
      continue;
    }
    if (/الذهب\s*بالدولار|ذهب[^\n]*(\$|\bUSD\b)/i.test(line)) sectionCur = 'usd';
    else if (/الذهب\s*بالسوري|الذهب\s*بالليرة/i.test(line)) sectionCur = 'syp';

    if (/(أونص|اونص)[^\n]*ذهب|ذهب[^\n]*(أونص|اونص)/.test(line)) {
      curKarat = null;
      const v = parseNumber(line.replace(/^[^\d]*/, ''));
      if (v && v > 500) g.ounce_usd = v; // الأونصة دائماً بالدولار
      continue;
    }

    const kHead = line.match(/عيار\s*(24|22|21|18|14)\b/);
    if (kHead && !/أونص|اونص/.test(line)) {
      const k = kHead[1];
      curKarat = k;
      const after = line.slice(kHead.index + kHead[0].length);
      const hasBuy = BUY_RE.test(after), hasSell = SELL_RE.test(after);
      if (hasBuy || hasSell) {
        const segs = after.split(/\s[\/|]\s|\s-\s|،\s/).flatMap((s) => s.split(/(?=شراء|مبيع|\bbuy|\bsell)/i));
        for (const seg of segs) {
          const isB = BUY_RE.test(seg), isS = !isB && SELL_RE.test(seg);
          if (!isB && !isS) continue;
          const v = parseNumber(seg.replace(KW_RE, ''));
          if (v) assignGoldEntry(g, k, isB ? 'buy' : 'sell', v, currencyOf(seg + ' ' + line, v, sectionCur));
        }
      } else {
        const nums = allNumbers(after);
        if (nums.length >= 2) {
          const cur = currencyOf(line, nums[0], sectionCur);
          assignGoldEntry(g, k, 'buy', Math.min(nums[0], nums[1]), cur);
          assignGoldEntry(g, k, 'sell', Math.max(nums[0], nums[1]), cur);
        } else if (nums.length === 1) {
          const v = nums[0];
          g.gram[k] = { value: v, cur: currencyOf(line, v, sectionCur) };
          curKarat = null; // سطر مكتمل برقم واحد
        }
      }
      continue;
    }

    if (/(ليرة|الليرة)\s*(ال)?ذهب/.test(line)) {
      curKarat = 'lira';
      const after = line.replace(/^.*?(?:ليرة|الليرة)\s*(?:ال)?ذهب/, '');
      const hasBuy = BUY_RE.test(after), hasSell = SELL_RE.test(after);
      if (hasBuy || hasSell) {
        const segs = after.split(/\s[\/|]\s|\s-\s|،\s/).flatMap((s) => s.split(/(?=شراء|مبيع|\bbuy|\bsell)/i));
        for (const seg of segs) {
          const isB = BUY_RE.test(seg), isS = !isB && SELL_RE.test(seg);
          if (!isB && !isS) continue;
          const v = parseNumber(seg.replace(KW_RE, ''));
          if (v) assignGoldEntry(g, 'lira', isB ? 'buy' : 'sell', v, currencyOf(seg + ' ' + line, v, sectionCur));
        }
      } else {
        const nums = allNumbers(after);
        if (nums.length >= 2) {
          const cur = currencyOf(line, nums[0], sectionCur);
          assignGoldEntry(g, 'lira', 'buy', Math.min(nums[0], nums[1]), cur);
          assignGoldEntry(g, 'lira', 'sell', Math.max(nums[0], nums[1]), cur);
        } else if (nums.length === 1) {
          const v = nums[0];
          g.lira = { value: v, cur: currencyOf(line, v, sectionCur) };
          curKarat = null;
        }
      }
      continue;
    }

    // أسطر شراء/مبيع تابعة لآخر عيار ذهب تم قراءته (مثل نشرة exchange_Currencyy)
    if (curKarat && (BUY_RE.test(line) || SELL_RE.test(line))) {
      const segs = line.split(/\s[\/|]\s|\s-\s|،\s/).flatMap((s) => s.split(/(?=شراء|مبيع|\bbuy|\bsell)/i));
      for (const seg of segs) {
        const isB = BUY_RE.test(seg), isS = !isB && SELL_RE.test(seg);
        if (!isB && !isS) continue;
        const v = parseNumber(seg.replace(KW_RE, ''));
        if (v) assignGoldEntry(g, curKarat, isB ? 'buy' : 'sell', v, currencyOf(seg + ' ' + line, v, sectionCur));
      }
      continue;
    }
  }
  // التأكد من صحة شراء <= مبيع في حال جاءت القيم معكوسة
  for (const k of Object.keys(g.gram)) {
    const it = g.gram[k];
    if (it.buy != null && it.sell != null && it.buy > it.sell) {
      const tmp = it.buy; it.buy = it.sell; it.sell = tmp; it.value = it.sell;
    }
  }
  if (g.lira && g.lira.buy != null && g.lira.sell != null && g.lira.buy > g.lira.sell) {
    const tmp = g.lira.buy; g.lira.buy = g.lira.sell; g.lira.sell = tmp; g.lira.value = g.lira.sell;
  }
  if (!g.ounce_usd && !Object.keys(g.gram).length && !g.lira) return null;
  return g;
}

// أحدث رسالة فيها أسعار ذهب
export function parseGoldPage(html) {
  const msgs = extractMessages(html);
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (!(Date.parse(msgs[i].time) <= Date.now()+300000)) continue;
    const g = parseGold(msgs[i].text);
    if (g) return { ...g, post_time: msgs[i].time, post_id: msgs[i].id };
  }
  return null;
}

// User input: either decimal separator, well-formed groups only. Do not silently
// turn an incomplete or ambiguous amount into an order of magnitude larger one.
export function parseAmount(input) {
  let s = normalizeDigits(input ?? '').trim().replace(/،/g,',');
  if (!s) return 0;
  if (/^\d{1,3}(?:[ \u00a0]\d{3})+(?:[.,]\d+)?$/.test(s)) s = s.replace(/\s/g, '');
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g,'').replace(',','.');
  else if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(s)) s = s.replace(/,/g,'');
  else if (/^\d*,\d*$/.test(s)) s = s.replace(',','.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) || !Number.isFinite(+s) || +s > Number.MAX_SAFE_INTEGER) return NaN;
  return +s;
}

// The public page renders currency and gold tables from serialized JSON. Decode
// text only; never evaluate page JS or infer a quote timestamp from HTTP time.
export const SP_SITE = 'sp-today.com';
export function sourceURL(channel, token='') {
  if (channel === SP_SITE) return 'https://sp-today.com/';
  if (!/^[a-z0-9_]{1,64}$/i.test(channel)) throw Error('معرّف قناة غير صالح');
  return 'https://t.me/s/' + channel + (token ? '?' + token : '');
}
function readField(str, name) {
  const marker = '"' + name + '":';
  const at = str.indexOf(marker);
  if (at === -1) return null;
  const start = at + marker.length;
  let depth = 0, quote = false;
  for (let i = start; i < str.length; i++) {
    const c = str[i];
    if (quote && c === '\\') { i++; continue; }
    if (c === '"') quote = !quote;
    if (quote) continue;
    if (c === '{' || c === '[') depth++;
    if ((c === '}' || c === ']') && --depth === 0) return JSON.parse(str.slice(start,i+1));
  }
  return null;
}
export function parseSP(html, now = Date.now()) {
  if (typeof html !== 'string' || html.length > 2000000) return null;
  const chunks = [];
  const re = /self\.__next_f\.push\((\[1,"[^\r\n]*?"\])\)\s*;?\s*<\/script>/g;
  let match;
  while ((match = re.exec(html))) {
    try { chunks.push(JSON.parse(match[1])[1]); } catch {}
  }
  const str = chunks.join('');
  const rows = readField(str,'allCurrencies') || readField(str,'currencies');
  if (!Array.isArray(rows)) return null;
  const validTime = t => typeof t === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(t) &&
    Date.parse(t) > 0 && Date.parse(t) <= now + 300000;
  const pair = row => {
    const p = row?.cities?.damascus;
    if (!p || !validTime(row.updated_at) || !Number.isFinite(p.buy) || !Number.isFinite(p.sell)
        || p.buy <= 0 || p.buy > p.sell) return null;
    // SP's page data uses old pounds. Refuse if the schema/scale changes.
    return {buy:round(p.buy/100), sell:round(p.sell/100)};
  };
  const data = { times:{}, city:'damascus' };
  for (const [symbol,k] of [['USD','usd_syp'],['TRY','try_syp'],['EUR','eur_syp']]) {
    const row = rows.find(r => r?.code === symbol), p = pair(row);
    if (p && inRange(k,p)) { data[k]=p; data.times[k]=row.updated_at; }
  }
  if (!data.usd_syp) return null;
  data.post_time = data.times.usd_syp;
  const g = readField(str,'gold'), gram = {};
  const times={};
  for(const row of Array.isArray(g?.karats)?g.karats:[]){
    const k=typeof row?.karat==='string'?row.karat.replace(/K$/,''):'',p=pair(row);
    if(!p||!['18','21','24'].includes(k)||p.buy/data.usd_syp.sell<=10||p.sell/data.usd_syp.buy>=1000)continue;
    if(!times[k]||Date.parse(times[k])<Date.parse(row.updated_at)){
      times[k]=row.updated_at;gram[k]={...p,cur:'syp'};
    }
  }
  const stamp=times['21']||times['24']||times['18'];
  const gold=stamp?{gram,times,post_time:stamp}:null;
  if (gold && validTime(g.ounce?.updated_at) && Math.abs(Date.parse(g.ounce.updated_at)-Date.parse(stamp))<3600000) {
    gold.ounce_usd=g.ounce.price_usd;
    gold.ounce_time=g.ounce.updated_at;
  }
  return {data,gold};
}

export function parseCurrencyPage(html) {
  const data = {times:{}};
  for (const msg of extractMessages(html).reverse()) {
    if (!(Date.parse(msg.time) <= Date.now()+300000)) continue;
    const r = parseBulletin(msg.text, 'damascus', true);
    if (!r) continue;
    for (const k of ['usd_syp','try_syp','try_usd','eur_syp']) {
      if (!r[k] || (data[k] && Date.parse(data.times[k])>=Date.parse(msg.time))) continue;
      data[k]=r[k]; data.times[k]=msg.time;
      if (k==='usd_syp') Object.assign(data,{post_time:msg.time,post_id:msg.id,city:r.city});
    }
  }
  return Object.keys(data.times).length ? data : null;
}
