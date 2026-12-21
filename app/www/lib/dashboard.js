// الرسم من مشاهدات الجهاز فقط. لا نرسم اتجاهاً وهمياً عند أول تشغيل.
export function priceTrace(history, rate, now = Date.now()) {
  const points = history.map(p => ({ t: Date.parse(p.t), v: p.usd_buy }))
    .filter(p => Number.isFinite(p.v) && p.v > 0 && now - p.t < 86400000 && p.t < now);
  points.push({ t: now, v: rate });
  if (points.length < 2 || now - points[0].t < 60000) return null;
  const values = points.map(p => p.v);
  const min = Math.min(...values), max = Math.max(...values);
  const d = points.map(({ t, v }, i) => {
    const x = 4 + 312 * (t - points[0].t) / (now - points[0].t);
    const y = max === min ? 25 : 44 - (v - min) * 38 / (max - min);
    return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
  }).join(' ');
  return { d, change: 100 * (rate - values[0]) / values[0] };
}

export function setupDashboard(store, onTheme) {
  const theme = document.getElementById('appearance');
  const system = matchMedia('(prefers-color-scheme: dark)');
  theme.value = store.get('sarraf.appearance', 'system');
  function apply() {
    const night = theme.value === 'system' ? system.matches : theme.value === 'night';
    onTheme(night);
    document.documentElement.dataset.theme = night ? 'night' : 'day';
    document.querySelector('meta[name="theme-color"]').content = night ? '#203e42' : '#b9cfdf';
  }
  theme.onchange = () => { store.set('sarraf.appearance', theme.value); apply(); };
  system.addListener(apply);
  apply();

  const dock = document.querySelector('.dock');
  const tabs = document.querySelector('.tabs');
  const rates = document.getElementById('ratesCard');
  const targets = { top: document.body, convert: tabs, rates };
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  dock.addEventListener('click', event => {
    const key = event.target.closest('[data-jump]')?.dataset.jump;
    if (key === 'top') window.scrollTo({ top: 0, behavior });
    else if (key) targets[key].scrollIntoView({ behavior });
  });
  let active;
  function highlight() {
    const key = window.scrollY < 20 ? 'top' : rates.getBoundingClientRect().top < 80 ? 'rates'
      : tabs.getBoundingClientRect().top < 70 ? 'convert' : 'top';
    if (key === active) return;
    active = key;
    for (const btn of dock.querySelectorAll('[data-jump]')) {
      btn.setAttribute('aria-current', String(btn.dataset.jump === key));
    }
  }
  document.addEventListener('scroll', highlight, { passive: true });
  highlight();
}
