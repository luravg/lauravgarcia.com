/* What makes a movie a hit? — standalone dashboard.
   Loads two CSVs, computes every number in the browser, and draws charts with d3. */

/* ---------- tiny runtime: data loading, calculated tables, drawings ---------- */
const dash = (function () {
  const sources = {}, calcs = {}, draws = {}, listeners = [];
  const DEFAULTS = { genre: '', topby: 'revenue' };
  let params = Object.assign({}, DEFAULTS);
  let cache = {};
  let pending = false;

  function data(id) {
    if (sources[id]) return sources[id].rows ? { status: 'ok', data: sources[id].rows } : { status: 'loading', data: [] };
    const c = calcs[id];
    if (!c) return { status: 'missing', data: [] };
    if (cache[id]) return cache[id];
    const ins = c.inputs.map(data);
    if (ins.some((x) => x.status !== 'ok')) return { status: 'loading', data: [] };
    const out = { status: 'ok', data: c.fn.apply(null, ins.map((x) => x.data)) };
    cache[id] = out;
    return out;
  }
  function renderAll() {
    listeners.forEach((fn) => fn());
    Object.keys(draws).forEach((name) => {
      document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => draws[name](el));
    });
  }
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; renderAll(); });
  }
  return {
    data: data,
    calc: (id, o) => { calcs[id] = o; },
    draw: (name, fn) => { draws[name] = fn; },
    onData: (fn) => { listeners.push(fn); },
    params: () => params,
    setParams: (p) => { Object.assign(params, p); cache = {}; schedule(); },
    resetParams: () => { params = Object.assign({}, DEFAULTS); cache = {}; schedule(); },
    load: (id, url) => d3.csv(url).then((rows) => { sources[id] = { rows: rows }; cache = {}; schedule(); }),
    start: schedule
  };
})();

/* ---------- helpers ---------- */
window.H = {
  num: (v) => (v === null || v === undefined || v === '') ? null : (isFinite(+v) ? +v : null),
  r1: (x) => x === null ? null : Math.round(x * 10) / 10,
  med: (a) => { const s = a.filter((x) => x !== null).sort((p, q) => p - q); if (!s.length) return null; const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; },
  TIERS: ['1. Under $10M', '2. $10M-$50M', '3. Over $50M'],
  short: (t) => t.slice(3),
  stats: (rs) => {
    const H = window.H; const n = rs.length;
    if (!n) return { n: 0, hit_pct: null, med_m: null };
    let hit = 0; for (const r of rs) hit += (+r.is_hit);
    return { n: n, hit_pct: H.r1(100 * hit / n), med_m: H.r1(H.med(rs.map((r) => H.num(r.revenue))) / 1e6) };
  }
};

/* ---------- calculated tables ---------- */
dash.calc('kpi', { inputs: ['movies'], fn: (movies) => {
  const H = window.H; const s = H.stats(movies); let a = 9999, b = 0;
  for (const r of movies) { const y = +r.release_year; if (y < a) a = y; if (y > b) b = y; }
  return [{ movies: s.n, hit_pct: s.hit_pct, median_revenue_m: s.med_m, first_year: a, last_year: b }];
} });

dash.calc('monthtier', { inputs: ['movies'], fn: (movies) => {
  const H = window.H; const out = [];
  for (const t of ['All'].concat(H.TIERS)) {
    for (let m = 1; m <= 12; m++) {
      const s = H.stats(movies.filter((r) => (t === 'All' || r.budget_tier === t) && +r.release_month === m));
      out.push({ tier: t === 'All' ? 'All' : H.short(t), month: m, movies: s.n, hit_pct: s.hit_pct });
    }
  }
  return out;
} });

dash.calc('bymonth', { inputs: ['movies', 'genres'], fn: (movies, genres) => {
  const H = window.H; const g = dash.params().genre || '';
  const rs = g ? genres.filter((r) => r.genre === g) : movies;
  const base = H.stats(rs); const out = [];
  for (let m = 1; m <= 12; m++) {
    const s = H.stats(rs.filter((r) => +r.release_month === m));
    out.push({ month: m, movies: s.n, hit_pct: s.hit_pct, median_revenue_m: s.med_m, all_months_hit_pct: base.hit_pct, all_months_movies: base.n });
  }
  return out;
} });

dash.calc('genretier', { inputs: ['genres'], fn: (genres) => {
  const H = window.H; const names = Array.from(new Set(genres.map((r) => r.genre))).sort(); const out = [];
  for (const gn of names) {
    for (const t of ['All'].concat(H.TIERS)) {
      const s = H.stats(genres.filter((r) => r.genre === gn && (t === 'All' || r.budget_tier === t)));
      out.push({ genre: gn, tier: t === 'All' ? 'All' : H.short(t), movies: s.n, hit_pct: s.hit_pct });
    }
  }
  return out;
} });

dash.calc('runtime', { inputs: ['movies'], fn: (movies) => {
  const H = window.H; const out = [];
  for (const rg of ['1. Under 100 min', '2. 100-120 min', '3. Over 120 min']) {
    for (const t of H.TIERS) {
      const s = H.stats(movies.filter((r) => r.runtime_group === rg && r.budget_tier === t));
      out.push({ runtime: H.short(rg), tier: H.short(t), movies: s.n, hit_pct: s.hit_pct });
    }
  }
  return out;
} });

dash.calc('sequel', { inputs: ['movies'], fn: (movies) => {
  const H = window.H;
  const a = H.stats(movies.filter((r) => +r.is_sequel === 1));
  const b = H.stats(movies.filter((r) => +r.is_sequel !== 1));
  return [
    { group: 'Tagged sequel', movies: a.n, hit_pct: a.hit_pct, median_revenue_m: a.med_m },
    { group: 'Everything else', movies: b.n, hit_pct: b.hit_pct, median_revenue_m: b.med_m }
  ];
} });

dash.calc('directors', { inputs: ['movies'], fn: (movies) => {
  const H = window.H; const by = new Map();
  for (const r of movies) { if (!r.director) continue; if (!by.has(r.director)) by.set(r.director, []); by.get(r.director).push(r); }
  const out = [];
  by.forEach((rs, d) => {
    if (rs.length < 5) return;
    const s = H.stats(rs);
    const avg = rs.reduce((a, r) => a + (H.num(r.revenue) || 0), 0) / rs.length / 1e6;
    out.push({ rank: 0, director: d, movies: s.n, hit_pct: s.hit_pct, avg_revenue_m: H.r1(avg) });
  });
  out.sort((p, q) => q.hit_pct - p.hit_pct || q.movies - p.movies);
  out.forEach((r, i) => { r.rank = i + 1; });
  return out.slice(0, 10);
} });

dash.calc('topmovies', { inputs: ['movies'], fn: (movies) => {
  const H = window.H; const by = dash.params().topby === 'roi' ? 'roi' : 'revenue';
  const rs = movies.map((r) => ({ t: r.title, y: +r.release_year, b: H.num(r.budget), v: H.num(r.revenue), a: H.num(r.vote_average) })).filter((r) => r.b && r.v);
  rs.sort((p, q) => by === 'roi' ? (q.v / q.b) - (p.v / p.b) : q.v - p.v);
  return rs.slice(0, 10).map((r, i) => ({ rank: i + 1, title: r.t, year: r.y, budget_m: H.r1(r.b / 1e6), revenue_m: H.r1(r.v / 1e6), return_x: H.r1(r.v / r.b), rating: r.a }));
} });

/* ---------- drawing helpers ---------- */
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MF = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const TC = { 'Under $10M': '#C6FF33', '$10M-$50M': '#40BCF4', 'Over $50M': '#FF8000', 'All': '#FFFFFF' };
const MUTED = '#99AABB', GRID = '#2D3640', BG = '#14181C';
const pct = (v) => v.toFixed(1) + '%';

function rows(id) { const r = dash.data(id); return r.status === 'ok' && r.data && r.data.length ? r.data : null; }
function box(el, h) {
  el.replaceChildren();
  const w = Math.max(280, el.clientWidth || 320);
  const svg = d3.select(el).append('svg').attr('width', w).attr('height', h).attr('viewBox', '0 0 ' + w + ' ' + h).attr('role', 'img').style('display', 'block').style('max-width', '100%');
  return { svg: svg, w: w };
}
function tipFor(el) {
  const t = document.createElement('div'); t.className = 'tip'; t.style.display = 'none'; el.appendChild(t);
  return {
    show: (ev, txt) => {
      t.textContent = txt; t.style.display = 'block';
      const b = el.getBoundingClientRect(); const tw = t.offsetWidth;
      let x = ev.clientX - b.left + 12; const y = ev.clientY - b.top + 12;
      if (x + tw > b.width) x = Math.max(0, ev.clientX - b.left - tw - 12);
      t.style.left = x + 'px'; t.style.top = y + 'px';
    },
    hide: () => { t.style.display = 'none'; }
  };
}
function txt(svg, x, y, s, anchor, fill, size) {
  return svg.append('text').attr('x', x).attr('y', y).attr('text-anchor', anchor || 'start').attr('fill', fill || MUTED).attr('font-size', size || 11).text(s);
}
function gridY(svg, y, l, w, r, fmt) {
  y.ticks(5).forEach((v) => {
    svg.append('line').attr('x1', l).attr('x2', w - r).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', GRID);
    txt(svg, l - 6, y(v) + 4, fmt(v), 'end');
  });
}
function bold(p, text) { const s = document.createElement('b'); s.textContent = text; p.appendChild(s); return s; }
function genreColor() {
  const g = dash.params().genre || ''; if (!g) return '#C6FF33';
  const r = dash.data('genres'); if (r.status !== 'ok') return '#C6FF33';
  const names = Array.from(new Set(r.data.map((q) => q.genre))).sort(); const i = names.indexOf(g);
  return ['#C6FF33', '#40BCF4', '#FF8000'][(i < 0 ? 0 : i) % 3];
}

/* ---------- headline text and tiles ---------- */
function bestWorst() {
  const d = rows('monthtier'); if (!d) return null;
  const all = d.filter((r) => r.tier === 'All' && r.hit_pct !== null);
  return { d: d, best: all.reduce((a, b) => b.hit_pct > a.hit_pct ? b : a), worst: all.reduce((a, b) => b.hit_pct < a.hit_pct ? b : a) };
}
dash.draw('lede', (el) => {
  const k = rows('kpi'), bw = bestWorst(); el.replaceChildren();
  if (!k || !bw) { el.textContent = '—'; return; }
  el.append('Of '); bold(el, String(k[0].movies));
  el.append(' movies released ' + k[0].first_year + '–' + k[0].last_year + ', '); bold(el, pct(k[0].hit_pct));
  el.append(' earned at least 3× their budget. ' + MF[bw.best.month - 1] + ' releases hit most often ('); bold(el, pct(bw.best.hit_pct));
  el.append('), ' + MF[bw.worst.month - 1] + ' least ('); bold(el, pct(bw.worst.hit_pct)); el.append(').');
});
dash.draw('heroStats', (el) => {
  const k = rows('kpi'), bw = bestWorst(); el.replaceChildren(); if (!k || !bw) return;
  function tile(color, bigFn, labFn) {
    const t = document.createElement('div'); t.className = 'stat'; t.style.borderTopColor = color;
    const b = document.createElement('div'); b.className = 'big'; b.style.color = color; bigFn(b);
    const l = document.createElement('div'); l.className = 'lab'; labFn(l);
    t.appendChild(b); t.appendChild(l); el.appendChild(t);
  }
  tile('#FFFFFF', (b) => bold(b, String(k[0].movies)), (l) => l.append('movies analysed, ' + k[0].first_year + '–' + k[0].last_year));
  tile('#40BCF4', (b) => bold(b, pct(k[0].hit_pct)), (l) => l.append('earned back at least 3× their budget'));
  tile('#C6FF33', (b) => b.append(MF[bw.best.month - 1]), (l) => { bold(l, pct(bw.best.hit_pct)); l.append(' hit rate, the best month'); });
  tile('#FF8000', (b) => b.append(MF[bw.worst.month - 1]), (l) => { bold(l, pct(bw.worst.hit_pct)); l.append(' hit rate, the weakest'); });
});
dash.draw('bigbudget', (el) => {
  const d = rows('monthtier'); el.replaceChildren(); if (!d) { el.textContent = '—'; return; }
  const f = (m) => d.find((r) => r.tier === 'Over $50M' && r.month === m);
  const j = f(1), my = f(5), jn = f(6);
  el.append('For movies over $50M the gap is stark: January releases hit '); bold(el, pct(j.hit_pct));
  el.append(' of the time ('); bold(el, String(j.movies)); el.append(' movies), against '); bold(el, pct(my.hit_pct));
  el.append(' in May and '); bold(el, pct(jn.hit_pct)); el.append(' in June.');
});

/* ---------- timing chart ---------- */
dash.draw('hitMonth', (el) => {
  const d = rows('monthtier'); if (!d) { el.textContent = '—'; return; }
  const h = 300, m = { t: 12, r: 14, b: 28, l: 42 };
  const o = box(el, h), svg = o.svg, w = o.w; const tip = tipFor(el);
  svg.attr('aria-label', 'Line chart of hit rate by release month for all movies and each budget tier');
  const x = d3.scaleLinear().domain([1, 12]).range([m.l, w - m.r]);
  const ymax = Math.ceil(d3.max(d, (r) => r.hit_pct) / 10) * 10;
  const y = d3.scaleLinear().domain([0, ymax]).range([h - m.b, m.t]);
  gridY(svg, y, m.l, w, m.r, (v) => v + '%');
  for (let i = 1; i <= 12; i++) txt(svg, x(i), h - 8, MN[i - 1], 'middle');
  const line = d3.line().x((r) => x(r.month)).y((r) => y(r.hit_pct)).defined((r) => r.hit_pct !== null);
  for (const t of ['Under $10M', '$10M-$50M', 'Over $50M', 'All']) {
    const s = d.filter((r) => r.tier === t);
    svg.append('path').attr('d', line(s)).attr('fill', 'none').attr('stroke', TC[t]).attr('stroke-width', t === 'All' ? 3 : 2).attr('stroke-linejoin', 'round').attr('opacity', t === 'All' ? .95 : .85);
    s.forEach((r) => {
      if (r.hit_pct === null) return; const small = r.movies < 30;
      svg.append('circle').attr('cx', x(r.month)).attr('cy', y(r.hit_pct)).attr('r', t === 'All' ? 4.5 : 4).attr('fill', small ? BG : TC[t]).attr('stroke', TC[t]).attr('stroke-width', 2)
        .on('mousemove', (ev) => tip.show(ev, MF[r.month - 1] + ' · ' + t + '\n' + pct(r.hit_pct) + ' hit rate\n' + r.movies + ' movies' + (small ? ' (small sample)' : '')))
        .on('mouseleave', tip.hide);
    });
  }
});

/* ---------- release planner ---------- */
function monthBars(el, id, key, fmt, showRef) {
  const d = rows(id); if (!d) { el.textContent = '—'; return; }
  const h = 270, m = { t: 16, r: 8, b: 44, l: 44 };
  const o = box(el, h), svg = o.svg, w = o.w; const tip = tipFor(el);
  const x = d3.scaleBand().domain(d3.range(1, 13)).range([m.l, w - m.r]).padding(.18);
  const mx = d3.max(d, (r) => r[key]) || 1;
  const y = d3.scaleLinear().domain([0, mx * 1.1]).nice().range([h - m.b, m.t]);
  gridY(svg, y, m.l, w, m.r, fmt);
  const col = genreColor();
  d.forEach((r) => {
    const v = r[key]; const cx = x(r.month) + x.bandwidth() / 2;
    txt(svg, cx, h - 26, MN[r.month - 1], 'middle'); txt(svg, cx, h - 12, String(r.movies), 'middle', '#6B7B8C', 10);
    if (v === null) return; const small = r.movies < 30;
    svg.append('rect').attr('x', x(r.month)).attr('width', x.bandwidth()).attr('y', y(v)).attr('height', Math.max(0, y(0) - y(v))).attr('fill', col).attr('rx', 2).attr('opacity', small ? .3 : 1)
      .on('mousemove', (ev) => tip.show(ev, MF[r.month - 1] + '\n' + fmt(v) + (key === 'hit_pct' ? ' hit rate' : ' median revenue') + '\n' + r.movies + ' movies' + (small ? ' (small sample)' : '')))
      .on('mouseleave', tip.hide);
    if (x.bandwidth() >= 28) txt(svg, cx, y(v) - 4, String(Math.round(v)), 'middle', '#fff', 10);
  });
  if (showRef && d[0].all_months_hit_pct !== null) {
    const ry = y(d[0].all_months_hit_pct);
    svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', ry).attr('y2', ry).attr('stroke', '#fff').attr('stroke-dasharray', '4 4').attr('opacity', .8);
  }
}
dash.draw('plannerHit', (el) => { monthBars(el, 'bymonth', 'hit_pct', (v) => v + '%', true); });
dash.draw('plannerRev', (el) => { monthBars(el, 'bymonth', 'median_revenue_m', (v) => '$' + v + 'M', false); });
dash.draw('plannerNote', (el) => {
  const d = rows('bymonth'); el.replaceChildren(); if (!d) { el.textContent = '—'; return; }
  const ok = d.filter((r) => r.movies >= 30 && r.hit_pct !== null);
  if (ok.length < 2) { el.append('Fewer than 30 movies in most months for this combination, so the bars below are too noisy to rank.'); return; }
  const best = ok.reduce((a, b) => b.hit_pct > a.hit_pct ? b : a);
  const worst = ok.reduce((a, b) => b.hit_pct < a.hit_pct ? b : a);
  el.append('Among '); bold(el, String(d[0].all_months_movies));
  el.append(' movies, ' + pct(d[0].all_months_hit_pct) + ' were hits. Best month with enough data: ' + MF[best.month - 1] + ' (');
  bold(el, pct(best.hit_pct)); el.append('); weakest: ' + MF[worst.month - 1] + ' ('); bold(el, pct(worst.hit_pct)); el.append(').');
});
dash.draw('genreSel', (sel) => {
  const g = dash.data('genres');
  const names = g.status === 'ok' ? Array.from(new Set(g.data.map((r) => r.genre))).sort() : [];
  sel.replaceChildren(new Option('All genres', ''), ...names.map((n) => new Option(n, n)));
  sel.value = dash.params().genre || '';
  sel.onchange = () => dash.setParams({ genre: sel.value || '' });
});
dash.onData(() => {
  document.querySelectorAll('#resetBtn').forEach((b) => { b.onclick = () => dash.resetParams(); });
});

/* ---------- anatomy of a hit ---------- */
dash.draw('genreDots', (el) => {
  const d = rows('genretier'); if (!d) { el.textContent = '—'; return; }
  const names = Array.from(new Set(d.map((r) => r.genre)));
  const allv = (n) => d.find((r) => r.genre === n && r.tier === 'All').hit_pct;
  names.sort((a, b) => allv(b) - allv(a));
  const rh = 27, m = { t: 8, r: 14, b: 26, l: 104 }; const h = m.t + m.b + names.length * rh;
  const o = box(el, h), svg = o.svg, w = o.w; const tip = tipFor(el);
  svg.attr('aria-label', 'Dot plot of hit rate by genre and budget tier');
  const x = d3.scaleLinear().domain([0, 70]).range([m.l, w - m.r]);
  [0, 10, 20, 30, 40, 50, 60, 70].forEach((v) => {
    svg.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', GRID);
    txt(svg, x(v), h - 8, v + '%', 'middle');
  });
  names.forEach((n, i) => {
    const cy = m.t + i * rh + rh / 2; txt(svg, m.l - 8, cy + 4, n, 'end', '#fff', 12);
    const a = d.find((r) => r.genre === n && r.tier === 'All');
    svg.append('rect').attr('x', x(0)).attr('y', cy - 3).attr('width', x(a.hit_pct) - x(0)).attr('height', 6).attr('fill', '#99AABB').attr('opacity', .35).attr('rx', 3)
      .on('mousemove', (ev) => tip.show(ev, n + ' · all budgets\n' + pct(a.hit_pct) + ' hit rate\n' + a.movies + ' movies')).on('mouseleave', tip.hide);
    for (const t of ['Under $10M', '$10M-$50M', 'Over $50M']) {
      const r = d.find((q) => q.genre === n && q.tier === t); if (!r || r.hit_pct === null) continue; const small = r.movies < 30;
      svg.append('circle').attr('cx', x(r.hit_pct)).attr('cy', cy).attr('r', 5.5).attr('fill', small ? BG : TC[t]).attr('stroke', TC[t]).attr('stroke-width', 2)
        .on('mousemove', (ev) => tip.show(ev, n + ' · ' + t + '\n' + pct(r.hit_pct) + ' hit rate\n' + r.movies + ' movies' + (small ? ' (small sample)' : ''))).on('mouseleave', tip.hide);
    }
  });
});

dash.draw('runtimeChart', (el) => {
  const d = rows('runtime'); if (!d) { el.textContent = '—'; return; }
  const h = 260, m = { t: 16, r: 8, b: 30, l: 44 };
  const o = box(el, h), svg = o.svg, w = o.w; const tip = tipFor(el);
  svg.attr('aria-label', 'Grouped bars of hit rate by runtime group and budget tier');
  const groups = ['Under 100 min', '100-120 min', 'Over 120 min']; const tiers = ['Under $10M', '$10M-$50M', 'Over $50M'];
  const x0 = d3.scaleBand().domain(groups).range([m.l, w - m.r]).padding(.2);
  const x1 = d3.scaleBand().domain(tiers).range([0, x0.bandwidth()]).padding(.08);
  const y = d3.scaleLinear().domain([0, Math.ceil(d3.max(d, (r) => r.hit_pct) / 10) * 10]).range([h - m.b, m.t]);
  gridY(svg, y, m.l, w, m.r, (v) => v + '%');
  groups.forEach((g) => {
    txt(svg, x0(g) + x0.bandwidth() / 2, h - 10, g, 'middle');
    tiers.forEach((t) => {
      const r = d.find((q) => q.runtime === g && q.tier === t); if (!r || r.hit_pct === null) return; const small = r.movies < 30;
      svg.append('rect').attr('x', x0(g) + x1(t)).attr('width', x1.bandwidth()).attr('y', y(r.hit_pct)).attr('height', y(0) - y(r.hit_pct)).attr('fill', TC[t]).attr('rx', 2).attr('opacity', small ? .3 : 1)
        .on('mousemove', (ev) => tip.show(ev, g + ' · ' + t + '\n' + pct(r.hit_pct) + ' hit rate\n' + r.movies + ' movies' + (small ? ' (small sample)' : ''))).on('mouseleave', tip.hide);
      if (x1.bandwidth() >= 22) txt(svg, x0(g) + x1(t) + x1.bandwidth() / 2, y(r.hit_pct) - 4, String(Math.round(r.hit_pct)), 'middle', '#fff', 10);
    });
  });
});

dash.draw('sequelChart', (el) => {
  const d = rows('sequel'); if (!d) { el.textContent = '—'; return; }
  const h = 130, m = { t: 10, r: 56, b: 10, l: 110 };
  const o = box(el, h), svg = o.svg, w = o.w; const tip = tipFor(el);
  svg.attr('aria-label', 'Bar chart of hit rate for sequels versus other movies');
  const x = d3.scaleLinear().domain([0, 70]).range([m.l, w - m.r]);
  d.forEach((r, i) => {
    const cy = m.t + 18 + i * 50;
    txt(svg, m.l - 8, cy + 4, r.group, 'end', '#fff', 12); txt(svg, m.l - 8, cy + 18, r.movies + ' movies', 'end', MUTED, 10);
    svg.append('rect').attr('x', x(0)).attr('y', cy - 12).attr('width', x(r.hit_pct) - x(0)).attr('height', 24).attr('rx', 3).attr('fill', i === 0 ? '#40BCF4' : '#99AABB').attr('opacity', i === 0 ? 1 : .6)
      .on('mousemove', (ev) => tip.show(ev, r.group + '\n' + pct(r.hit_pct) + ' hit rate\nMedian revenue $' + r.median_revenue_m + 'M\n' + r.movies + ' movies')).on('mouseleave', tip.hide);
    txt(svg, x(r.hit_pct) + 6, cy + 4, pct(r.hit_pct), 'start', '#fff', 12);
  });
});

/* ---------- tables ---------- */
function fillTable(tb, d, cells, barCol, barKey) {
  tb.replaceChildren(); if (!d) return;
  const mx = d3.max(d, (r) => r[barKey]) || 1;
  d.forEach((r, i) => {
    const tr = document.createElement('tr');
    cells(r).forEach((v, j) => {
      const td = document.createElement('td'); td.textContent = v;
      if (j !== 1) td.className = 'n';
      if (j === barCol) {
        const c = ['#C6FF33', '#40BCF4', '#FF8000'][i % 3]; const w = 100 * r[barKey] / mx;
        td.style.background = 'linear-gradient(90deg,' + c + '55 ' + w + '%,transparent ' + w + '%)';
      }
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  });
}
dash.draw('dirbody', (tb) => {
  fillTable(tb, rows('directors'), (r) => [r.rank, r.director, r.movies, r.hit_pct, r.avg_revenue_m], 3, 'hit_pct');
});
dash.draw('topbody', (tb) => {
  const roi = dash.params().topby === 'roi';
  fillTable(tb, rows('topmovies'), (r) => [r.rank, r.title, r.year, r.budget_m, r.revenue_m, r.return_x, r.rating], roi ? 5 : 4, roi ? 'return_x' : 'revenue_m');
});
dash.onData(() => {
  const roi = dash.params().topby === 'roi';
  document.querySelectorAll('#topRev').forEach((b) => { b.classList.toggle('on', !roi); b.setAttribute('aria-pressed', String(!roi)); b.onclick = () => dash.setParams({ topby: 'revenue' }); });
  document.querySelectorAll('#topRoi').forEach((b) => { b.classList.toggle('on', roi); b.setAttribute('aria-pressed', String(roi)); b.onclick = () => dash.setParams({ topby: 'roi' }); });
});

/* ---------- start ---------- */
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(dash.start, 150); });
Promise.all([dash.load('movies', 'data/movies.csv'), dash.load('genres', 'data/genres.csv')]).then(dash.start);
