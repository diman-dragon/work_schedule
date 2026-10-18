/* charts.js — вкладка «Графики». Чистые HTML/SVG без библиотек, работает офлайн.
 *
 *   Период:    месяц (общий с расписанием) | всё время
 *   Показатель для рейтингов: смены | часы | деньги
 *   Блоки:     итоги · заработок по месяцам · заработок по дням · накопление ·
 *              автобусы · маршруты · дни недели · время суток
 * Учитываются только завершённые смены (как и в итогах расписания).
 */
'use strict';

const Charts = (() => {
  const PREF_KEY = 'ws2.charts';
  let scope = 'month';          // 'month' | 'all'
  let metric = 'money';         // 'shifts' | 'hours' | 'money'
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    if (p.scope === 'all') scope = 'all';
    if (['shifts', 'hours', 'money'].includes(p.metric)) metric = p.metric;
  } catch (e) { /* ignore */ }
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify({ scope, metric })); } catch (e) { /* ignore */ } };

  let active = false;           // вкладка видна
  let dirty = true;             // данные изменились, перерисовать при показе
  let played = false;           // анимация уже проиграна для текущей отрисовки
  const root = () => $('chartsRoot');
  const lines = {};             // данные линейных графиков по id (для подсказок)

  const METRICS = {
    shifts: { name: 'Смены', get: () => 1, fmt: (v) => String(Math.round(v)), unit: 'смен' },
    hours:  { name: 'Часы', get: (r) => r.minutes, fmt: (v) => hoursText(v), unit: 'часов' },
    money:  { name: 'Деньги', get: (r) => r.sum, fmt: (v) => fmtNum(v) + ' дин.', unit: 'динар' }
  };
  const hoursText = (min) => `${(Math.round(min / 6) / 10).toLocaleString('ru-RU')} ч`;
  const shiftsText = (n) => `${n} ${pluralRu(n, ['смена', 'смены', 'смен'])}`;
  const mShort = (m) => MONTHS_NOM[m - 1].slice(0, 3);

  /* ---------------- агрегаты ---------------- */

  function sumOf(list) {
    let minutes = 0, sum = 0;
    list.forEach((r) => { minutes += r.minutes; sum += r.sum; });
    return { minutes, sum: round2(sum), shifts: list.length };
  }

  function groupBy(list, keyFn) {
    const map = new Map();
    list.forEach((r) => {
      const k = keyFn(r);
      const e = map.get(k) || { key: k, shifts: 0, minutes: 0, sum: 0 };
      e.shifts++; e.minutes += r.minutes; e.sum += r.sum;
      map.set(k, e);
    });
    return [...map.values()];
  }
  const metricVal = (e) => (metric === 'shifts' ? e.shifts : metric === 'hours' ? e.minutes : e.sum);

  function monthKeys(all, view) {
    // список (y,m) для графика «по месяцам»
    const out = [];
    if (scope === 'month') {
      let y = view.y, m = view.m;
      for (let i = 0; i < 12; i++) { out.unshift({ y, m }); m--; if (m < 1) { m = 12; y--; } }
      return out;
    }
    const now = new Date();
    const first = all.length ? all[0] : { y: now.getFullYear(), m: now.getMonth() + 1 };
    const last = all.length ? all[all.length - 1] : first;
    const endIdx = Math.max(last.y * 12 + last.m, now.getFullYear() * 12 + now.getMonth() + 1);
    let y = first.y, m = first.m;
    while (y * 12 + m <= endIdx && out.length < 240) { out.push({ y, m }); m++; if (m > 12) { m = 1; y++; } }
    return out;
  }

  /* ---------------- строительные блоки ---------------- */

  const card = (title, sub, body, d) =>
    `<section class="chcard" style="--d:${d}"><div class="ch-head"><h3>${title}</h3>${sub ? `<span class="ch-sub">${sub}</span>` : ''}</div>${body}</section>`;

  /** Вертикальные столбики. items: [{label, value, tip, hl}] */
  function vbars(items, opts = {}) {
    const max = Math.max(...items.map((i) => i.value), 0);
    const dense = items.length > 14;
    const cols = items.map((it, idx) => {
      const h = max > 0 ? Math.max(it.value > 0 ? 3 : 0, (it.value / max) * 100) : 0;
      return `<button type="button" class="vb-col${it.hl ? ' hl' : ''}${it.value <= 0 ? ' zero' : ''}" data-tip="${escapeHtml(it.tip)}" style="--h:${h.toFixed(1)}%;--i:${idx}" aria-label="${escapeHtml(it.tip)}">` +
        `<span class="vb-track"><span class="vb-bar"></span></span><span class="vb-lab">${escapeHtml(it.label)}</span></button>`;
    }).join('');
    const hlItem = items.find((i) => i.hl) || items[items.length - 1];
    return `<div class="vb${dense ? ' dense' : ''}${opts.scroll ? ' scroll' : ''}">` +
      `<div class="vb-cap">${escapeHtml(hlItem ? hlItem.tip : '')}</div>` +
      `<div class="vb-scroll"><div class="vb-row" style="--n:${items.length}">${cols}</div></div></div>`;
  }

  /** Горизонтальный рейтинг. rows: [{name, val, shares, muted}] */
  function hbars(rows, icon) {
    const max = Math.max(...rows.map((r) => r.val), 0);
    const total = rows.reduce((a, r) => a + r.val, 0);
    return '<div class="hb-list">' + rows.map((r, i) => {
      const w = max > 0 ? Math.max(r.val > 0 ? 3 : 0, (r.val / max) * 100) : 0;
      const share = total > 0 ? Math.round((r.val / total) * 100) : 0;
      return `<div class="hb${r.muted ? ' muted' : ''}" style="--i:${i}">` +
        `<span class="hb-name">${icon && !r.muted ? `<i>${icon}</i>` : ''}<b>${escapeHtml(r.name)}</b></span>` +
        `<span class="hb-track"><span class="hb-fill" style="--w:${w.toFixed(1)}%"></span></span>` +
        `<span class="hb-val">${escapeHtml(METRICS[metric].fmt(r.val))}<em>${share}%</em></span></div>`;
    }).join('') + '</div>';
  }

  /** Линия с заливкой и подсказкой по касанию. */
  function lineChart(id, labels, values, tips) {
    lines[id] = { labels, values, tips };
    const n = values.length, max = Math.max(...values, 1);
    const W = 300, H = 120, pad = 6;
    const px = (i) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
    const py = (v) => H - pad - (v / max) * (H - pad * 2);
    const pts = values.map((v, i) => [px(i), py(v)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const area = `${d} L${px(n - 1).toFixed(1)} ${H} L${px(0).toFixed(1)} ${H} Z`;
    const last = pts[n - 1];
    return `<div class="lc" data-lc="${id}">` +
      `<div class="vb-cap lc-cap">${escapeHtml(tips[n - 1])}</div>` +
      `<div class="lc-plot"><div class="lc-grid"><i></i><i></i><i></i></div>` +
      `<div class="lc-clip"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">` +
      `<defs><linearGradient id="lg-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".38"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>` +
      `<path d="${area}" fill="url(#lg-${id})"/><path d="${d}" class="lc-line" fill="none" vector-effect="non-scaling-stroke"/></svg></div>` +
      `<i class="lc-mark" style="left:${(last[0] / W * 100).toFixed(2)}%"></i>` +
      `<i class="lc-dot" style="left:${(last[0] / W * 100).toFixed(2)}%;top:${(last[1] / H * 100).toFixed(2)}%"></i></div>` +
      `<div class="lc-x"><span>${escapeHtml(labels[0])}</span><span>${escapeHtml(labels[n - 1])}</span></div></div>`;
  }

  const SLOTS = [
    { name: 'Утро', range: '05–11', test: (h) => h >= 5 && h < 11 },
    { name: 'День', range: '11–17', test: (h) => h >= 11 && h < 17 },
    { name: 'Вечер', range: '17–22', test: (h) => h >= 17 && h < 22 },
    { name: 'Ночь', range: '22–05', test: (h) => h >= 22 || h < 5 }
  ];

  function donut(list) {
    const parts = SLOTS.map((s, i) => {
      const rows = list.filter((r) => s.test(+r.start.slice(0, 2)));
      const a = sumOf(rows);
      return { s, i, v: metric === 'shifts' ? a.shifts : metric === 'hours' ? a.minutes : a.sum };
    });
    const total = parts.reduce((a, p) => a + p.v, 0);
    if (!total) return '<div class="empty-note">Нет данных</div>';
    let acc = 0;
    const segs = parts.filter((p) => p.v > 0).map((p) => {
      const len = (p.v / total) * 100;
      const seg = `<circle class="dn-seg" cx="60" cy="60" r="46" pathLength="100" stroke="var(--c${p.i + 1})" stroke-dasharray="${Math.max(0, len - 1.4).toFixed(2)} ${(100 - len + 1.4).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}"/>`;
      acc += len;
      return seg;
    }).join('');
    const centerBig = metric === 'shifts' ? String(sumOf(list).shifts) : metric === 'hours' ? hoursText(sumOf(list).minutes) : fmtNum(sumOf(list).sum);
    const legend = parts.map((p) => `<div class="dn-row"><i style="background:var(--c${p.i + 1})"></i><span><b>${p.s.name}</b> <small>${p.s.range}</small></span><em>${escapeHtml(METRICS[metric].fmt(p.v))} · ${Math.round(p.v / total * 100)}%</em></div>`).join('');
    return `<div class="dn"><div class="dn-wrap"><svg viewBox="0 0 120 120" aria-hidden="true"><g transform="rotate(-90 60 60)"><circle cx="60" cy="60" r="46" class="dn-bg"/>${segs}</g></svg>` +
      `<div class="dn-c"><b>${escapeHtml(centerBig)}</b><span>${metric === 'money' ? 'дин.' : metric === 'shifts' ? 'смен' : 'всего'}</span></div></div><div class="dn-leg">${legend}</div></div>`;
  }

  /* ---------------- сборка страницы ---------------- */

  function draw() {
    const el = root();
    if (!el) return;
    const view = Calendar.view;
    const all = Model.completed();
    const inView = (r) => r.y === view.y && r.m === view.m;
    const list = scope === 'month' ? all.filter(inView) : all;
    const tot = sumOf(list);
    for (const k of Object.keys(lines)) delete lines[k];

    let h = `<div class="ch-controls">` +
      `<div class="seg" id="chScope"><button data-v="month" class="${scope === 'month' ? 'on' : ''}">Месяц</button><button data-v="all" class="${scope === 'all' ? 'on' : ''}">Всё время</button></div>`;
    if (scope === 'month') {
      h += `<div class="ch-month"><button class="icon-btn" data-nav="-1" aria-label="Предыдущий месяц">${Icons.left}</button>` +
        `<button class="ch-mtitle" data-nav="pick">${MONTHS_NOM[view.m - 1]} <span>${view.y}</span></button>` +
        `<button class="icon-btn" data-nav="1" aria-label="Следующий месяц">${Icons.right}</button></div>`;
    }
    h += '</div>';

    let d = 0;
    const nextD = () => (d += 70);

    /* итоги */
    if (list.length) {
      const best = list.reduce((a, r) => (r.sum > a.sum ? r : a), list[0]);
      const avgSum = tot.sum / tot.shifts, avgMin = tot.minutes / tot.shifts;
      let delta = '';
      if (scope === 'month') {
        let py = view.y, pm = view.m - 1; if (pm < 1) { pm = 12; py--; }
        const prev = sumOf(all.filter((r) => r.y === py && r.m === pm));
        if (prev.sum > 0) {
          const pc = Math.round((tot.sum - prev.sum) / prev.sum * 100);
          delta = `<span class="delta ${pc >= 0 ? 'up' : 'down'}">${pc >= 0 ? '▲' : '▼'} ${Math.abs(pc)}% к прошлому месяцу</span>`;
        }
      }
      h += `<div class="kpis" style="--d:0">` +
        `<div class="kpi big"><span class="k-l">Заработок</span><b>${fmtNum(tot.sum)}<small> дин.</small></b>${delta}</div>` +
        `<div class="kpi"><span class="k-l">Отработано</span><b>${minutesToShort(tot.minutes)}</b></div>` +
        `<div class="kpi"><span class="k-l">Смен</span><b>${tot.shifts}</b></div>` +
        `<div class="kpi"><span class="k-l">В среднем за смену</span><b>${fmtNum(avgSum)}<small> дин.</small></b></div>` +
        `<div class="kpi"><span class="k-l">Средняя смена</span><b>${minutesToShort(avgMin)}</b></div>` +
        `<div class="kpi wide"><span class="k-l">Лучший день</span><b>${best.d} ${MONTHS_GEN[best.m - 1]}${scope === 'all' ? ' ' + best.y : ''}<small> · ${fmtNum(best.sum)} дин.</small></b></div>` +
        `</div>`;
    } else {
      h += `<div class="chcard empty"><div class="empty-ic">${Icons.chart}</div><b>Пока нет завершённых смен</b><span>${scope === 'month' ? 'За этот месяц данных нет — выберите другой месяц или переключитесь на «Всё время».' : 'Добавьте смены в расписании или импортируйте файл в настройках.'}</span></div>`;
    }

    /* по месяцам */
    const keys = monthKeys(all, view);
    const byMonth = new Map();
    all.forEach((r) => { const k = r.y + '-' + r.m; const e = byMonth.get(k) || { shifts: 0, minutes: 0, sum: 0 }; e.shifts++; e.minutes += r.minutes; e.sum += r.sum; byMonth.set(k, e); });
    const now = new Date();
    const mItems = keys.map((k, i) => {
      const e = byMonth.get(k.y + '-' + k.m) || { shifts: 0, minutes: 0, sum: 0 };
      const showYear = i === 0 || k.m === 1;
      return {
        label: mShort(k.m) + (showYear ? '\n’' + String(k.y).slice(2) : ''), value: e.sum,
        hl: scope === 'month' ? (k.y === view.y && k.m === view.m) : (k.y === now.getFullYear() && k.m === now.getMonth() + 1),
        tip: e.shifts ? `${MONTHS_NOM[k.m - 1]} ${k.y}: ${fmtNum(e.sum)} дин. · ${shiftsText(e.shifts)} · ${hoursText(e.minutes)}` : `${MONTHS_NOM[k.m - 1]} ${k.y}: смен нет`
      };
    });
    const monthCard = card('Заработок по месяцам', scope === 'month' ? 'последние 12 месяцев' : 'весь период', vbars(mItems, { scroll: scope === 'all' && mItems.length > 9 }), nextD());

    /* по дням месяца + накопление */
    let dayCards = '';
    if (scope === 'month' && list.length) {
      const n = new Date(view.y, view.m, 0).getDate();
      const byDay = new Map(list.map((r) => [r.d, r]));
      const dItems = [];
      for (let i = 1; i <= n; i++) {
        const r = byDay.get(i);
        dItems.push({
          label: (i === 1 || i % 5 === 0) ? String(i) : '', value: r ? r.sum : 0,
          hl: !!r && r === list.reduce((a, x) => (x.sum > a.sum ? x : a), list[0]),
          tip: r ? `${i} ${MONTHS_GEN[view.m - 1]}: ${fmtNum(r.sum)} дин. · ${minutesToHM(r.minutes)}` : `${i} ${MONTHS_GEN[view.m - 1]}: смены нет`
        });
      }
      dayCards += card('Заработок по дням', 'подсвечен лучший день', vbars(dItems), nextD());

      const isNow = view.y === now.getFullYear() && view.m === now.getMonth() + 1;
      const lim = isNow ? now.getDate() : n;
      let acc = 0; const vals = [], labs = [], tips = [];
      for (let i = 1; i <= lim; i++) {
        const r = byDay.get(i); if (r) acc += r.sum;
        vals.push(round2(acc)); labs.push(`${i} ${MONTHS_GEN[view.m - 1]}`);
        tips.push(`К ${i} ${MONTHS_GEN[view.m - 1]}: ${fmtNum(acc)} дин. накоплено`);
      }
      if (vals.length > 1) dayCards += card('Накопление за месяц', 'нарастающим итогом', lineChart('cum', labs, vals, tips), nextD());
    } else if (scope === 'all' && list.length > 0 && keys.length > 1) {
      let acc = 0; const vals = [], labs = [], tips = [];
      keys.forEach((k) => {
        const e = byMonth.get(k.y + '-' + k.m); if (e) acc += e.sum;
        vals.push(round2(acc)); labs.push(`${mShort(k.m)} ${k.y}`);
        tips.push(`К концу ${MONTHS_GEN[k.m - 1]} ${k.y}: ${fmtNum(acc)} дин. за всё время`);
      });
      dayCards += card('Накопленный заработок', 'за всё время', lineChart('cum', labs, vals, tips), nextD());
    }

    h += (scope === 'all' ? monthCard + dayCards : dayCards + monthCard);

    if (list.length) {
      /* показатель для рейтингов */
      h += `<div class="ch-metric"><span>Показатель</span><div class="seg" id="chMetric">${Object.keys(METRICS).map((k) => `<button data-v="${k}" class="${metric === k ? 'on' : ''}">${METRICS[k].name}</button>`).join('')}</div></div>`;

      const rank = (key, title, icon, none) => {
        const g = groupBy(list, (r) => r[key] || '');
        const named = g.filter((e) => e.key).sort((a, b) => metricVal(b) - metricVal(a));
        const unk = g.find((e) => !e.key);
        let rows = named.slice(0, 9).map((e) => ({ name: (key === 'bus' ? '№ ' : '') + e.key, val: metricVal(e) }));
        if (named.length > 9) rows.push({ name: `Ещё ${named.length - 9}`, val: named.slice(9).reduce((a, e) => a + metricVal(e), 0), muted: true });
        if (unk) rows.push({ name: none, val: metricVal(unk), muted: true });
        const sub = named.length ? `${named.length} ${key === 'bus' ? pluralRu(named.length, ['автобус', 'автобуса', 'автобусов']) : pluralRu(named.length, ['маршрут', 'маршрута', 'маршрутов'])}` : 'номера не указаны';
        return card(title, sub, named.length || unk ? hbars(rows, icon) : '<div class="empty-note">Нет данных</div>', nextD());
      };
      h += rank('bus', 'По номерам автобусов', Icons.bus, 'Без номера');
      h += rank('route', 'По номерам маршрутов', Icons.route, 'Без маршрута');

      /* по дням недели */
      const wd = groupBy(list, (r) => r.wd);
      const names = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'], full = WEEKDAYS_FULL;
      const vals = names.map((_, i) => { const e = wd.find((x) => x.key === i); return e ? metricVal(e) : 0; });
      const top = Math.max(...vals);
      const wItems = names.map((n, i) => ({ label: n, value: vals[i], hl: top > 0 && vals[i] === top, tip: `${full[i]}: ${vals[i] ? METRICS[metric].fmt(vals[i]) : 'смен нет'}` }));
      h += card('По дням недели', 'в какие дни работаете больше', vbars(wItems), nextD());

      h += card('Время суток', 'когда начинаются смены', donut(list), nextD());
    }

    el.innerHTML = `<div class="charts">${h}</div>`;
    dirty = false;
    played = false;
    if (active) play();
    // длинные ряды (всё время) — сразу показываем самые свежие месяцы
    el.querySelectorAll('.vb.scroll .vb-scroll').forEach((s) => { s.scrollLeft = s.scrollWidth; });
  }

  function play() {
    const c = root().querySelector('.charts');
    if (!c) return;
    c.classList.remove('go');
    void c.offsetWidth;
    c.classList.add('go');
    played = true;
  }

  /* ---------------- события ---------------- */

  function lcPoint(box, clientX) {
    const data = lines[box.dataset.lc];
    if (!data) return;
    const r = box.querySelector('.lc-plot').getBoundingClientRect();
    const n = data.values.length;
    const k = r.width > 0 ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 1;
    const i = Math.round(k * (n - 1));
    const max = Math.max(...data.values, 1);
    const x = n === 1 ? 50 : (i / (n - 1)) * 100;
    const y = (120 - 6 - (data.values[i] / max) * 108) / 120 * 100;
    box.querySelector('.lc-cap').textContent = data.tips[i];
    const mark = box.querySelector('.lc-mark'), dot = box.querySelector('.lc-dot');
    mark.style.left = x + '%'; dot.style.left = x + '%'; dot.style.top = y + '%';
  }

  function init() {
    const el = root();
    el.addEventListener('click', (e) => {
      const sc = e.target.closest('#chScope [data-v]');
      if (sc) { scope = sc.dataset.v; savePrefs(); draw(); return; }
      const me = e.target.closest('#chMetric [data-v]');
      if (me) { metric = me.dataset.v; savePrefs(); draw(); return; }
      const nav = e.target.closest('[data-nav]');
      if (nav) { if (nav.dataset.nav === 'pick') Calendar.openPicker(); else Calendar.move(Number(nav.dataset.nav)); return; }
      const col = e.target.closest('.vb-col');
      if (col) {
        const vb = col.closest('.vb');
        vb.querySelectorAll('.vb-col.sel').forEach((c) => c.classList.remove('sel'));
        col.classList.add('sel');
        vb.querySelector('.vb-cap').textContent = col.dataset.tip;
      }
    });
    // подсказка на линии: касание и ведение пальцем
    let dragBox = null;
    el.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('.lc-plot');
      if (!b) return;
      dragBox = b.closest('.lc');
      lcPoint(dragBox, e.clientX);
    });
    el.addEventListener('pointermove', (e) => { if (dragBox) lcPoint(dragBox, e.clientX); });
    const end = () => { dragBox = null; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /* ---------------- управление ---------------- */

  function render() {          // данные изменились
    dirty = true;
    if (active) draw();
  }
  function setActive(on) {
    active = on;
    if (!on) return;
    if (dirty) draw(); else if (!played) play();
  }

  return { init, render, setActive, redraw: () => { dirty = true; if (active) draw(); } };
})();
