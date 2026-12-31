// منطق تجميع الأسعار (عملات + ذهب + حوالات). مشترك بين الـ Worker والتطبيق والـ Background Runner.
import { parseCurrencyPage, parseGoldPage, sourceURL, SP_SITE, parseSP } from './parser.js';

// القيم الافتراضية؛ تُغيَّر من wrangler.toml بدون تعديل الكود
export const DEFAULTS = {
  CHANNELS: 'sp-today.com,syp2day,exchange_Currencyy,aboothman33',
  GOLD_CHANNELS: '',                                    // فارغ = نفس قنوات العملات (الذهب من نشرات تلغرام/واتساب فقط)
  GOLD_API: '',                                         // معطّل: الذهب حصراً من نشرة التليجرام أو الواتساب وليس البورصة العالمية
  FX_API: 'https://open.er-api.com/v6/latest/USD',
};
export const JUMP_LIMIT = 0.10;      // رفض أي قفزة أكبر من 10% عن آخر سعر محفوظ...
export const JUMP_MAX_AGE_MS = 48 * 3600 * 1000; // لا يُرفض السعر الحقيقي إذا كان السعر المحفوظ أقدم من 48 ساعة
export const CONFIRM_LIMIT = 0.02;   // ...إلا إذا أكدها مصدر آخر بفرق أقل من 2%
export const DISAGREE_LIMIT = 0.02;  // فرق أكبر من 2% بين القناتين = تنبيه "المصادر مختلفة"
// عملات الحوالات: محسوبة من السعر العالمي × دولار السوق
export const REMIT = ['SAR', 'AED', 'KWD', 'JOD'];
const OZ_GRAMS = 31.1034768;

export const list = (s) => (Array.isArray(s) ? s : String(s || '').split(',')).map((x) => String(x).trim().replace(/^@/, '')).filter(Boolean);
const r4 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 10000) / 10000);
const mid = (p) => (p ? (p.buy + p.sell) / 2 : null);
const diff = (a, b) => Math.abs(a - b) / b;
const tsOf = (iso) => { const n = iso ? Date.parse(iso) : NaN; return Number.isFinite(n) ? n : 0; };

async function defaultFetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Sarraf/1.0)', 'Accept-Language': 'ar,en' },
    cf: { cacheTtl: 30 },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// Independent providers, not URLs. Relative and absolute age both matter.
const GROUP_WINDOW = 30 * 60000;
const MAX_AGE = 4 * 3600000;
export const provider = name => /^(sp-today\.com|syp2day)$/i.test(name) ? 'sp' : name.toLowerCase();
function marketPair(key,p) {
  const [lo,hi] = {usd_syp:[50,2000],eur_syp:[50,2500],try_syp:[.5,80],try_usd:[5,300],gold:[10,1000]}[key];
  return p && Number.isFinite(p.buy) && Number.isFinite(p.sell) && p.buy>=lo && p.sell<=hi &&
    p.sell >= p.buy && p.sell <= p.buy*1.20;
}
function agree(p,q) {
  return ['buy','sell'].every(side => Math.max(p[side],q[side])/Math.min(p[side],q[side])<=1+CONFIRM_LIMIT);
}
function choose(key,results,opts,rejected) {
  const now = Date.now();
  const candidates = results.filter(x=>x.ok && marketPair(key,x.data[key])).map(x => ({
    ...x, pair:x.data[key], group:provider(x.channel),
    time:tsOf(x.data.times?.[key] || x.data.post_time),
  })).filter(x=>x.time && x.time <= now+300000);
  // A regional quote cannot vouch for the Damascus or general bulletin.
  const sameArea=(a,b)=>(a.data.city||'damascus')===(b.data.city||'damascus');
  // A photo never selects a quote by itself. Compare both sides with another
  // recent, non-image market reading. The same publisher cannot form a quorum.
  const allowed = candidates.filter(c=>{
    if(!c.data.image_id)return true;
    const references=candidates.filter(o=>o.complete!==false&&!o.data.image_id&&o.kind!=='manual'&&
      o.channel!==c.channel&&sameArea(c,o)&&now-o.time<MAX_AGE);
    const close=references.filter(o=>Math.abs(o.time-c.time)<=GROUP_WINDOW);
    const match=now-c.time<MAX_AGE&&close.some(o=>agree(o.pair,c.pair));
    if(!match){
      const reason=now-c.time>=MAX_AGE?'صورة قديمة':!references.length?'لا يوجد سعر نصّي حديث لنفس السوق بالشراء والمبيع':
        !close.length?'فارق التوقيت مع النشرة النصية يتجاوز 30 دقيقة':'فرق الشراء أو المبيع مع النص يتجاوز 2٪';
      rejected.push({channel:c.channel,pair:key,image_id:c.data.image_id,post_time:c.data.post_time,karat:c.karat,reason});
    }
    return match;
  });
  const ordered = allowed.sort((a,b)=>b.time-a.time || a.priority-b.priority);
  const unique = ordered.filter((x,i)=>ordered.findIndex(y=>x.group===y.group)===i);
  const recent = unique.filter(x=> now-x.time < MAX_AGE && unique[0].time-x.time<=GROUP_WINDOW && x.kind!=='manual');
  const previous = opts.last;
  const lastTime = tsOf(previous?.quotes?.[key]?.post_time || previous?.post_time || previous?.fetched);
  const base = previous?.[key] && (!lastTime || now-lastTime<=JUMP_MAX_AGE_MS) &&
    previous?.source_kind!=='manual' && !previous?.derived?.includes(key) ? previous[key] : null;
  for (const c of unique) {
    c.peers = recent.includes(c) ? recent.filter(o=>c.complete!==false && o.complete!==false && c!==o && sameArea(c,o) && agree(o.pair,c.pair)) : [];
    c.weight = Math.min(1, Math.max(0,Number(opts.quality?.[c.channel]?.score ?? .5)));
  }
  // Prefer an independent quorum over a lone outlier. Within a quorum pick
  // the latest actual quote, then historical agreement and configured order.
  unique.sort((a,b)=>Number(b.kind==='manual')-Number(a.kind==='manual') ||
    b.peers.length-a.peers.length || b.time-a.time || b.weight-a.weight || a.priority-b.priority);
  const conflict=recent.some(a=>recent.some(b=>sameArea(a,b)&&!agree(a.pair,b.pair)));
  for (const c of unique) {
    const jumped = base && ['buy','sell'].some(k=>diff(c.pair[k],base[k])>JUMP_LIMIT);
    if (c.kind!=='manual' && jumped && !c.peers.length) {
      rejected.push({channel:c.channel,kind:c.kind,pair:key,image_id:c.data.image_id,usd_syp:c.data.usd_syp,
        post_time:new Date(c.time).toISOString(),karat:c.karat,reason:'قفزة أكبر من 10% بلا تأكيد مستقل حديث'});
      continue;
    }
    const status = now-c.time>=MAX_AGE ? 'stale' : c.kind==='manual' ? 'manual' :
      conflict ? 'conflict' : c.peers.length ? 'verified' : 'single';
    const info = {status,image_id:c.data.image_id,source:c.channel,kind:c.kind,post_time:new Date(c.time).toISOString(),
      confirmations:c.peers.map(o=>o.channel),independent:c.peers.length+1};
    return {c,info,recent};
  }
  return null;
}

// opts: { GOLD_CHANNELS, GOLD_API, FX_API, fetchGoldOunce(), last: {usd_syp:{buy,sell}}, extraSources: [] }
// الدوال قابلة للحقن ليستخدم التطبيق نفس الكود مباشرة (بدون Worker)
export async function buildRates(channels, fetchPage, fetchFx, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  channels = list(channels);
  fetchPage = fetchPage || ((ch) => defaultFetchText(sourceURL(ch)));
  fetchFx = fetchFx || (async () => {
    const d = JSON.parse(await defaultFetchText(cfg.FX_API));
    if (d.result !== 'success') throw new Error('FX bad response');
    return d.rates;
  });

  // كل صفحة تُجلب مرة واحدة فقط حتى لو استُخدمت للعملات والذهب
  const pages = new Map();
  const getPage = (ch) => {
    if (!pages.has(ch)) pages.set(ch, Promise.resolve().then(() => fetchPage(ch)));
    return pages.get(ch);
  };

  // 1) كل القنوات + المصادر الإضافية (واتساب / اعتماد يدوي) مع بعض
  const fxP = Promise.resolve().then(fetchFx).catch((e) => ({ __error: String(e.message || e) }));
  const buckets = await Promise.all(channels.map(async (ch,i) => {
    const row = {channel:ch,kind:ch===SP_SITE?'site':'telegram',priority:i+10};
    try {
      const html=await getPage(ch);
      if (typeof html!=='string' || html.length>2000000) throw Error('صفحة غير صالحة');
      const sp=ch===SP_SITE ? parseSP(html) : null;
      let data=ch===SP_SITE ? sp?.data : parseCurrencyPage(html);
      let gold=ch===SP_SITE ? sp?.gold : parseGoldPage(html);
      if(ch==='syp2day' && opts.readPhotos){
        const photos=await opts.readPhotos(html).catch(()=>[]);
        row.photos=photos.map(({id,time,kind,reason,fault,result})=>({id,time,kind,reason,fault,
          pair:result?.usd_syp||result?.gram?.['21']||null,gram:result?.gram}));
        for(const p of photos){
          if(!p.result)continue;
          // Retain the last text quote until the photo passes the agreement filter.
          if(p.kind==='gold'&&tsOf(p.time)>tsOf(gold?.post_time)){
            row.textGold=gold; gold=p.result;
          }
          if(p.kind==='usd'&&tsOf(p.time)>tsOf(data?.post_time)){
            row.textData=data; data=p.result;
          }
        }
      }
      if (!data) return {...row,gold,ok:false,error:gold?'ذهب فقط':'لا توجد نشرة رقمية صالحة'};
      return {...row,gold,ok:true,data};
    } catch(e) { return {...row,ok:false,error:String(e.message||e).slice(0,100)}; }
  }));
  const extra = Array.isArray(opts.extraSources) ? opts.extraSources : [];
  const results = [...buckets,...extra.filter(Boolean).map((x,i)=>({...x,
    kind:x.kind||'whatsapp',channel:x.channel||x.source||'whatsapp',priority:x.priority??i,
    ok:!!(x.ok&&x.data)}))];
  const tried=results.map(({channel,kind,ok,error,data,gold,photos})=>({
    photos,try_syp:data?.try_syp,try_time:data?.times?.try_syp||data?.post_time,gold_times:gold?.times, gold_pairs:gold?.gram||null,
    channel,kind,ok:!!(ok && marketPair('usd_syp',data.usd_syp) && tsOf(data.post_time) && tsOf(data.post_time)<=Date.now()+300000),
    post_time:data?.post_time||null,usd_syp:data?.usd_syp||null, gold_time:gold?.post_time||null,
    error:error||(!data?.usd_syp?'لا يوجد سعر دولار صالح':null)
  }));
  const rejected = [], quotes = {};
  // Both rows share a provider. They cannot confirm each other or count twice.
  const market=[...results,...buckets.filter(r=>r.textData).map(r=>({...r,data:r.textData}))];
  const chosen=choose('usd_syp',market,opts,rejected);
  if (!chosen) return {error:'لا يوجد سعر دولار صالح ومؤكد عند القفزات',rejected:rejected.length?rejected:null,sources_tried:tried};
  const {c:pick,info,recent}=chosen;
  quotes.usd_syp=info;
  const data={...pick.data,source:pick.channel,source_kind:pick.kind};
  const last=opts.last;
  // A newer USD-only post must not overwrite a local cross-rate or its date.
  for (const key of ['try_syp','eur_syp','try_usd']) {
    const q=choose(key,market,opts,rejected);
    const stored=last?.quotes?.[key];
    const prev=tsOf(stored?.post_time);
    if (prev && prev<=Date.now()+300000 && marketPair(key,last[key]) && stored.status!=='derived' && prev>(q?.c.time||0) && Date.now()-prev<MAX_AGE) {
      data[key]=last[key]; quotes[key]={...stored,status:'cached',confirmations:[]};
    } else if (q && (q.c.time >= Math.max(pick.time,Date.now())-MAX_AGE || q.c.time===pick.time)) {
      data[key]=q.c.pair; quotes[key]=q.info;
    } else delete data[key];
  }
  let disagree=null;
  if (info.status==='conflict') {
    const spread=Math.max(...['buy','sell'].map(k=>{
      const prices=recent.map(r=>r.pair[k]);
      return Math.max(...prices)/Math.min(...prices)-1;
    }));
    disagree={spread:r4(spread),values:recent.map(x=>({channel:x.channel,kind:x.kind,
      usd_syp:x.pair,post_time:x.data.post_time}))};
  }
  const derived=[];
  if (!data.try_usd && data.try_syp) {
    data.try_usd = {
      buy: r4(data.usd_syp.buy / data.try_syp.sell),
      sell: r4(data.usd_syp.sell / data.try_syp.buy),
    };
    derived.push('try_usd');
  }
  let fx = await fxP;
  if (fx && fx.__error) { tried.push({ channel: 'fx-api', kind: 'api', ok: false, error: fx.__error }); fx = null; }
  if (fx) {
    fx=Object.fromEntries(Object.entries(fx).filter(([k,v])=>Number.isFinite(v)&&v>0));
    if(fx.TRY<5||fx.TRY>300)delete fx.TRY;
    if(fx.EUR<.3||fx.EUR>3) delete fx.EUR;
    if (!data.try_usd && fx.TRY) { data.try_usd = { buy: r4(fx.TRY), sell: r4(fx.TRY) }; derived.push('try_usd'); }
    if (!data.try_syp && data.try_usd) {
      data.try_syp = { buy: r4(data.usd_syp.buy / data.try_usd.sell), sell: r4(data.usd_syp.sell / data.try_usd.buy) };
      derived.push('try_syp');
    }
    if (!data.eur_syp && fx.EUR) {
      data.eur_syp = { buy: r4(data.usd_syp.buy / fx.EUR), sell: r4(data.usd_syp.sell / fx.EUR) };
      derived.push('eur_syp');
    }
  }
  // عملات الحوالات (دائماً محسوبة)
  const remit = {};
  for (const c of REMIT) {
    if (fx && fx[c]) remit[c.toLowerCase() + '_syp'] = { buy: r4(data.usd_syp.buy / fx[c]), sell: r4(data.usd_syp.sell / fx[c]), per_usd: fx[c] };
  }

  for (const key of derived) quotes[key]={source:'محسوب',status:'derived',post_time:info.post_time};
  const goldSources=list(cfg.GOLD_CHANNELS);
  const goldRows=[...results,...buckets.filter(r=>r.textGold).map(r=>({...r,gold:r.textGold}))];
  const candidates=goldRows.filter(x=>x.gold && (x.kind!=='telegram'||!goldSources.length||goldSources.includes(x.channel)))
    .map(x=>({...x.gold,source:x.channel,kind:x.kind}));
  for(const ch of goldSources.filter(ch=>!channels.includes(ch))) {
    try {const html=await getPage(ch);const g=ch===SP_SITE?parseSP(html)?.gold:parseGoldPage(html);
      if(g) candidates.push({...g,source:ch,kind:ch===SP_SITE?'site':'telegram'});} catch {}
  }
  const gold=selectGold(data,candidates,opts,quotes,rejected);
  const result={
    parser_v: 3, quotes,
    usd_syp: data.usd_syp,
    try_usd: data.try_usd || null,
    try_syp: data.try_syp || null,
    eur_syp: data.eur_syp || null,
    remit: Object.keys(remit).length ? remit : null,
    gold,
    city: data.city || null,
    post_time: data.post_time || null,
    post_id: data.post_id || null,
    source: data.source,
    source_kind: data.source_kind || 'telegram',
    confirmed_by: info.confirmations[0] || null,
    disagree,
    rejected: rejected.length ? rejected : null,
    derived,
    fetched: new Date().toISOString(),
    sources_tried: tried,
  };
  for(const row of tried)for(const photo of row.photos||[])photo.decision=photoDecision(photo,result);
  return result;
}

// الذهب: يُؤخذ حصراً من نشرات التليجرام أو الواتساب أو الاعتماد اليدوي (وليس من البورصة العالمية)
function buildGold(data,candidates) {
  const g = candidates[0] || null;
  if (!g) return null;

  const usdSell = data.usd_syp.sell;
  const normSyp = (val) => {
    if (!Number.isFinite(val) || val <= 0) return null;
    let v = val;
    if (v / usdSell > 2000) v = v / 100; // تحويل الليرة القديمة إلى الجديدة
    return r4(v);
  };

  const syp = {}, sypBuy = {};
  const usd = {}, usdBuyMap = {};

  // 1) أسعار سوري صريحة من النشرة (مثل الاعتماد اليدوي أو نشرة واتساب/تلغرام بالليرة السورية)
  if (g.syp) {
    for (const k of ['24', '21', '18', 'lira']) {
      if (Number.isFinite(g.syp[k]) && g.syp[k] > 0) syp[k] = normSyp(g.syp[k]);
    }
  }
  if (g.syp_buy) {
    for (const k of ['24', '21', '18', 'lira']) {
      if (Number.isFinite(g.syp_buy[k]) && g.syp_buy[k] > 0) sypBuy[k] = normSyp(g.syp_buy[k]);
    }
  }

  // 2) أسعار غرامات من نشرة التليجرام أو الواتساب (بالدولار أو بالسوري، ومع دعم شراء/مبيع)
  for (const k of ['24', '21', '18']) {
    const it = g.gram?.[k];
    if (!it) continue;
    const sellVal = it.sell ?? it.value ?? it.buy;
    const buyVal = it.buy ?? it.value ?? it.sell;
    if (it.cur === 'syp') {
      if (!syp[k] && sellVal) syp[k] = normSyp(sellVal);
      if (!sypBuy[k] && buyVal) sypBuy[k] = normSyp(buyVal);
    } else if (it.cur === 'usd') {
      if (sellVal) usd[k] = r4(sellVal);
      if (buyVal) usdBuyMap[k] = r4(buyVal);
    }
  }
  if (g.lira) {
    const sellVal = g.lira.sell ?? g.lira.value ?? g.lira.buy;
    const buyVal = g.lira.buy ?? g.lira.value ?? g.lira.sell;
    if (g.lira.cur === 'syp') {
      if (!syp.lira && sellVal) syp.lira = normSyp(sellVal);
      if (!sypBuy.lira && buyVal) sypBuy.lira = normSyp(buyVal);
    } else if (g.lira.cur === 'usd') {
      if (sellVal) usd.lira = r4(sellVal);
      if (buyVal) usdBuyMap.lira = r4(buyVal);
    }
  }

  // 3) إكمال العيارات الناقصة انطلاقاً من عيار النشرة نفسه (عيار 21 أولاً، ثم 24، ثم 18) وليس من البورصة العالمية!
  const deriveMissing = (map) => {
    const base24 = map['21'] ? (map['21'] * 24) / 21
      : map['24'] ? map['24']
        : map['18'] ? (map['18'] * 24) / 18
          : null;
    if (!base24) return false;
    for (const k of ['24', '21', '18']) {
      if (!map[k]) map[k] = r4((base24 * +k) / 24);
    }
    if (!map.lira && map['21']) map.lira = r4(map['21'] * 8);
    return true;
  };

  const hasUsdGrams = deriveMissing(usd);
  if (Object.keys(usdBuyMap).length) deriveMissing(usdBuyMap);
  const hasSypGrams = deriveMissing(syp);
  if (Object.keys(sypBuy).length) deriveMissing(sypBuy);

  // الأونصة تُؤخذ فقط إذا ذُكرت داخل نشرة التليجرام أو الواتساب نفسها (لا نطلب gold-api أبداً)
  const ounce = Number.isFinite(g.ounce_usd) && g.ounce_usd > 500 ? r4(g.ounce_usd) : null;

  // تحويل بين USD و SYP حسب المتوفر من النشرة، وإذا لم تتوفر غرامات نهائياً نستخدم أونصة النشرة نفسها فقط
  if (!hasUsdGrams) {
    if (hasSypGrams) {
      for (const k of ['24', '21', '18', 'lira']) {
        if (syp[k]) usd[k] = r4(syp[k] / usdSell);
        // Use one conversion basis for a local quote. Two FX denominators
        // can invert a tight spread or manufacture a bid for a single price.
        if (sypBuy[k]) usdBuyMap[k] = r4(sypBuy[k] / usdSell);
      }
    } else if (ounce) {
      const g24 = ounce / OZ_GRAMS;
      for (const k of ['24', '21', '18']) usd[k] = r4((g24 * +k) / 24);
      usd.lira = r4(usd['21'] * 8);
    }
  }

  if (!Object.keys(usd).length && !Object.keys(syp).length && !ounce) return null;

  const fromBulletinGram = hasUsdGrams || hasSypGrams;
  const hasBuySplit = Object.keys(usdBuyMap).some(k=>usdBuyMap[k]!==usd[k]);
  const hasSypBuySplit = Object.keys(sypBuy).some(k=>sypBuy[k]!==syp[k]);

  return {
    ounce_usd: ounce,
    usd,
    usd_buy: hasBuySplit ? usdBuyMap : null,
    syp: Object.keys(syp).length ? syp : null,
    syp_buy: hasSypBuySplit ? sypBuy : null,
    is_local: fromBulletinGram,
    estimated: !fromBulletinGram,
    post_time: g.post_time || null,
    ounce_time: ounce ? (g.ounce_time || g.post_time || null) : null,
    liraExplicit:!!(g.lira||g.syp?.lira),image_id:g.image_id,
    source: g.source || null,
    source_kind: g.kind || 'telegram',
  };
}


// Verify each published karat independently, using one exchange rate for comparison.
// Never count a synthesized karat as confirmation of a photo or an independent price.
function selectGold(data,candidates,opts,quotes,rejected) {
  const now=Date.now(),old=opts.last?.gold, grades=['21','24','18'];
  const pool=candidates.filter(x=>tsOf(x.post_time)>0&&tsOf(x.post_time)<=now+300000)
    .map((raw,i)=>({raw,priority:i,snapshot:buildGold(data,[raw])})).filter(x=>x.snapshot);
  const out={usd:{},usd_buy:{},syp:{},syp_buy:{},units:{},grades:{}};
  const selected={};
  for(const k of grades){
    const rows=[];
    for(const {raw,snapshot:s,priority} of pool){
      const obj=raw.gram?.[k], local=obj?.cur==='syp'||raw.syp?.[k]!=null;
      if(!obj&&!raw.syp?.[k]&&!raw.usd?.[k])continue;
      const denom=local?data.usd_syp.sell:1;
      const sell=local?s.syp?.[k]:s.usd?.[k];
      const bid=obj?.buy!=null&&obj?.sell!=null||raw.syp_buy?.[k]!=null||raw.usd_buy?.[k]!=null;
      const buy=bid?(local?s.syp_buy?.[k]:s.usd_buy?.[k])??sell:null;
      const time=raw.times?.[k]||raw.post_time;
      rows.push({channel:raw.source,kind:raw.kind,priority,ok:true,karat:k,complete:bid,snapshot:s,unit:local?'syp':'usd',buy,sell,
        data:{gold:{buy:(buy??sell)/denom,sell:sell/denom},post_time:time,image_id:raw.image_id}});
    }
    const prev=old?.grades?.[k]||(!old?.grades&&k==='21'?old:null);
    const previous=prev&&old.usd?.[k]?{gold:{buy:old.usd_buy?.[k]??old.usd[k],sell:old.usd[k]},post_time:prev.post_time}:null;
    const choice=choose('gold',rows,{...opts,last:previous},rejected);
    let row=choice?.c, info=choice?.info;
    const oldTime=tsOf(prev?.post_time);
    if(previous&&now-oldTime<=JUMP_MAX_AGE_MS&&prev.status!=='derived'&&oldTime>(row?.time||0)&&oldTime<=now+300000){
      const unit=old.units?.[k]||(old.syp?.[k]?'syp':'usd');
      row={snapshot:old,unit,buy:old[unit+'_buy']?.[k]??null,sell:old[unit]?.[k]};
      info={source:prev.source||old.source,kind:old.source_kind,status:now-oldTime>=MAX_AGE?'stale':'cached',post_time:prev.post_time};
    }
    if(!row)continue;
    selected[k]=row; out.units[k]=row.unit;
    out.grades[k]=info; quotes['gold_'+k]=info;
    const factor=row.unit==='syp'?data.usd_syp.sell:1;
    out.usd[k]=r4(row.sell/factor);
    if(row.buy!=null)out.usd_buy[k]=r4(row.buy/factor);
    if(row.unit==='syp'){
      out.syp[k]=row.sell;
      if(row.buy!=null)out.syp_buy[k]=row.buy;
    }
  }
  const base=grades.find(k=>selected[k]);
  if(!base){
    const ounce=pool.filter(p=>p.snapshot.estimated&&!p.raw.image_id).sort((a,b)=>tsOf(b.raw.post_time)-tsOf(a.raw.post_time))[0]?.snapshot;
    if(!ounce)return null;
    for(const k of grades)quotes['gold_'+k]={status:'derived',source:ounce.source,post_time:ounce.post_time};
    quotes.gold=quotes.gold_21;
    return {...ounce,grades:Object.fromEntries(grades.map(k=>[k,quotes['gold_'+k]]))};
  }
  const ref=selected[base].snapshot;
  for(const k of [...grades,'lira']){
    if(selected[k])continue;
    const from=k==='lira'?'21':base;
    const factor=k==='lira'?8:Number(k)/Number(from);
    const unit=out.units[from];out.units[k]=unit;
    for(const name of ['usd','usd_buy','syp','syp_buy']){
      if(out[name][from]!=null)out[name][k]=r4(out[name][from]*factor);
    }
    const q=out.grades[from];
    out.grades[k]={status:'derived',source:q.source,post_time:q.post_time,derived_from:from};
    quotes['gold_'+k]=out.grades[k];
  }
  // Retain the bulletin's own explicitly quoted coin.
  if(ref.liraExplicit){
    for(const name of ['usd','usd_buy','syp','syp_buy']){
      if(ref[name]?.lira!=null)out[name].lira=ref[name].lira;else delete out[name].lira;
    }
    out.grades.lira=quotes.gold_lira={source:ref.source,post_time:ref.post_time,status:'single'};
  }
  for(const name of ['usd_buy','syp','syp_buy'])if(!Object.keys(out[name]).length)out[name]=null;
  const q=out.grades['21'];quotes.gold=q;
  return {...out,post_time:selected['21']?.data?.post_time||q.post_time,source:q.source,source_kind:q.kind||ref.source_kind,
    ounce_usd:ref.ounce_usd??null,ounce_time:ref.ounce_time??null,liraExplicit:!!ref.liraExplicit,
    image_id:q.image_id,is_local:true,estimated:q.status==='derived'};
}

// A background snapshot can arrive after an independent foreground refresh.
// Carry genuine, newer prices grade by grade and keep their original timestamps.
export function preserveGold(next,previous,now=Date.now()){
 const old=previous?.gold;
 if(!old||old.source==='gold-api'||!next?.usd_syp?.sell)return;
 for(const k of ['21','18','24','lira']){
   const prior=old.grades?.[k]||(!old.grades&&k==='21'?old:null);
   const q=next.gold?.grades?.[k]||next.gold;
   if(!prior||prior.status==='derived'||prior.estimated)continue;
   const t=tsOf(prior.post_time),age=now-t;
   if(!(t>0)||age>JUMP_MAX_AGE_MS||age< -300000||q?.status!=='derived'&&tsOf(q?.post_time)>=t)continue;
   const unit=old.units?.[k]||(old.syp?.[k]?'syp':'usd');
   const sell=old[unit]?.[k],buy=old[unit+'_buy']?.[k];
   if(!(sell>0))continue;
   const g=next.gold??={is_local:true};
   const factor=unit==='syp'?next.usd_syp.sell:1;
   for(const name of ['usd','usd_buy','syp','syp_buy'])if(g[name])delete g[name][k];
   (g.usd??={})[k]=r4(sell/factor);
   if(buy>0)(g.usd_buy??={})[k]=r4(buy/factor);
   if(unit==='syp'){
     (g.syp??={})[k]=sell;
     if(buy>0)(g.syp_buy??={})[k]=buy;
   }
   (g.units??={})[k]=unit;
   const info={source:prior.source||old.source,kind:prior.kind||old.source_kind,post_time:prior.post_time,status:age>=MAX_AGE?'stale':'cached'};
   (g.grades??={})[k]=info;(next.quotes??={})['gold_'+k]=info;
   if(k==='21'){
     next.quotes.gold=info;
     Object.assign(g,{source:info.source,source_kind:info.kind,post_time:info.post_time,estimated:false,image_id:null});
   }
 }
}

// Extraction is separate from use. A gold photo can be selected for just one grade.
export function photoDecision(photo,r){
 const extracted=!!(photo.pair||photo.gram);
 const parts={};
 for(const key of photo.kind==='gold'?['gold_24','gold_21','gold_18']:['usd_syp']){
   const k=key.slice(5), gold=key.startsWith('gold_');
   const got=gold?photo.gram?.[k]||(k==='21'&&photo.pair):photo.pair;
   const quote=r?.quotes?.[key];
   const rejection=r?.rejected?.find(x=>x.image_id===photo.id&&(!x.karat||String(x.karat)===k));
   const used=!!got&&!!photo.id&&quote?.image_id===photo.id&&quote.source==='syp2day'&&
     !rejection&&!r?.stale_fallback&&!r?.error&&!['derived','stale','cached','manual'].includes(quote.status);
   const status=!got?'unreadable':rejection?'rejected':used?'selected':r?.stale_fallback?'cached':'comparison';
   const reason=photo.reason||rejection?.reason||(used?(quote.status==='conflict'?'مستخدمة مع اختلاف المصادر':'مستخدمة في السعر'):
    !got?'لم تُقرأ':r?.stale_fallback?'السعر المعروض محفوظ':'للمقارنة فقط');
   parts[key]={status,reason};
 }
 return {extracted,accepted:Object.values(parts).some(x=>x.status==='selected'),parts};
}

export function allowsAlert(r,key,now=Date.now()){
 if(!r||r.error||r.stale_fallback||r.disagree||r.source_kind==='manual'||r.derived?.includes(key))return false;
 const gold=key.startsWith('gold_'),k=key.slice(5);
 const q=r.quotes?.[key]||(gold?r.gold?.grades?.[k]||r.quotes?.gold:null);
 if(q&&!['verified','single'].includes(q.status))return false;
 const age=now-Date.parse(q?.post_time||(gold?r.gold?.post_time:r.post_time));
 if(!(age>=0&&age<14400000))return false;
 if(gold&&!r.gold?.syp?.[k]&&!allowsAlert(r,'usd_syp',now))return false;
 return true;
}
export function evidence(r,key,now=Date.now()){
 const q=r?.quotes?.[key];
 if(!q?.source||!allowsAlert(r,key,now)||!Number.isFinite(Date.parse(q.post_time)))return null;
 const n=q.status==='verified'?new Set([q.source,...(q.confirmations||[])].map(provider)).size:1;
 const score=(n>=3?65:n===2?55:30)+Math.round(30*(1-(now-Date.parse(q.post_time))/14400000));
 return {n,score};
}
export function marketShift(r,prior={},now=Date.now()){
 const next={...prior},lines=[];
 for(const [key,label] of Object.entries({usd_syp:'الدولار',try_syp:'التركي',gold_18:'ذهب 18',gold_21:'ذهب 21',gold_24:'ذهب 24'})){
   if(!(evidence(r,key,now)?.n>=2))continue;
   const t=Date.parse(r.quotes[key].post_time),v=key.startsWith('gold')?r.gold?.syp_buy?.[key.slice(5)]:r[key]?.buy;
   const city=r.city||'damascus',old=prior?.[key];
   if(!(v>0)||now-t>1800000||(old&&old.t>=t))continue;
   const entry=next[key]={city,v,t,last:old?.last||0};
   if(!old||old.city!==city||t-old.t>3600000||now-entry.last<900000)continue;
   const pct=(v/old.v-1)*100;
   if(Math.abs(pct)>=3-1e-8){lines.push(label+' '+(pct>0?'ارتفع':'انخفض')+' '+Math.abs(pct).toFixed(2)+'٪ إلى '+v);entry.last=now}
 }
 return {next,body:lines.length?'تحرّك مؤكد بسعر الشراء · '+lines.join(' · '):''};
}
export function trackLayout(previous,photos=[],now=Date.now()){
 const state={...previous};
 for(const key of Object.keys(state))if(now-state[key].t>=86400000)delete state[key];
 for(const p of [...photos].sort((a,b)=>Date.parse(a.time)-Date.parse(b.time))){
   const t=Date.parse(p.time),old=state[p.kind];
   if(!['gold','usd'].includes(p.kind)||!p.id||!(t<=now&&now-t<86400000)||old?.id===p.id||old?.t>=t)continue;
   if(p.fault==='layout'||p.gram||p.pair)state[p.kind]={id:p.id,t,count:p.fault==='layout'?(old?.count||0)+1:0};
 }
 return state;
}
