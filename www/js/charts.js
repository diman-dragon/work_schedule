/* charts.js — вкладка «Графики». Чистые HTML/SVG без библиотек, работает офлайн.
 *
 *   Период:    месяц (общий с расписанием) | год | всё время
 *   Показатель для рейтингов и таблиц: смены | часы | деньги
 *   Блоки:     итоги · заработок по месяцам (столбики и таблица) · заработок по дням · накопление ·
 *              АВТОБУСЫ (все) и АВТОБУСЫ ПО МЕСЯЦАМ · МАРШРУТЫ (все) и МАРШРУТЫ ПО МЕСЯЦАМ ·
 *              дни недели · время суток
 *   Любой автобус или маршрут можно нажать — откроются подробности: помесячно, связанные маршруты/автобусы
 *   и (для автобуса) справка с его особенностями.
 * Учитываются только завершённые смены (как и в итогах расписания).
 */
'use strict';

const Charts = (() => {
  const PREF_KEY = 'ws2.charts';
  let scope = 'month';          // 'month' | 'year' | 'all'
  let metric = 'money';         // 'shifts' | 'hours' | 'money'
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    if (['month', 'year', 'all'].includes(p.scope)) scope = p.scope;
    if (['shifts', 'hours', 'money'].includes(p.metric)) metric = p.metric;
  } catch (e) { /* ignore */ }
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify({ scope, metric })); } catch (e) { /* ignore */ } };

  let active = false;           // вкладка видна
  let dirty = true;             // данные изменились, перерисовать при показе
  let played = false;           // анимация уже проиграна для текущей отрисовки
  const root = () => $('chartsRoot');
  const lines = {};             // данные линейных графиков по id (для подсказок)

  const METRICS = {
    shifts: { name: 'Смены', fmt: (v) => String(Math.round(v)), cell: (v) => String(Math.round(v)), note: 'число смен' },
    hours:  { name: 'Часы', fmt: (v) => hoursText(v), cell: (v) => (Math.round(v / 6) / 10).toLocaleString('ru-RU'), note: 'часы' },
    money:  { name: 'Деньги', fmt: (v) => fmtNum(v) + ' дин.', cell: (v) => fmtNum(v), note: 'динары' }
  };
  const hoursText = (min) => `${(Math.round(min / 6) / 10).toLocaleString('ru-RU')} ч`;
  const shiftsText = (n) => `${n} ${pluralRu(n, ['смена', 'смены', 'смен'])}`;
  const mShort = (m) => MONTHS_NOM[m - 1].slice(0, 3);
  const KIND = {
    bus:   { one: 'Автобус', none: 'Без номера', pre: '№ ', icon: () => Icons.bus, forms: ['автобус', 'автобуса', 'автобусов'] },
    route: { one: 'Маршрут', none: 'Без маршрута', pre: '', icon: () => Icons.route, forms: ['маршрут', 'маршрута', 'маршрутов'] }
  };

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
  const byName = (a, b) => String(a.key).localeCompare(String(b.key), 'ru', { numeric: true });

  /** Месяцы для графика «по месяцам». */
  function monthKeys(all, view) {
    const out = [];
    if (scope === 'month') {                       // 12 месяцев, заканчивая выбранным
      let y = view.y, m = view.m;
      for (let i = 0; i < 12; i++) { out.unshift({ y, m }); m--; if (m < 1) { m = 12; y--; } }
      return out;
    }
    if (scope === 'year') {                        // январь–декабрь выбранного года
      for (let m = 1; m <= 12; m++) out.push({ y: view.y, m });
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

  /** Горизонтальный рейтинг. rows: [{name, val, muted, d}] — d (необязательно) делает строку нажимаемой. */
  function hbars(rows, icon) {
    const max = Math.max(...rows.map((r) => r.val), 0);
    const total = rows.reduce((a, r) => a + r.val, 0);
    return '<div class="hb-list">' + rows.map((r, i) => {
      const w = max > 0 ? Math.max(r.val > 0 ? 3 : 0, (r.val / max) * 100) : 0;
      const share = total > 0 ? Math.round((r.val / total) * 100) : 0;
      const click = r.d ? ` data-d="${escapeHtml(r.d)}" role="button" tabindex="0"` : '';
      return `<div class="hb${r.muted ? ' muted' : ''}${r.d ? ' tap' : ''}" style="--i:${i}"${click}>` +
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

  /** Таблица «месяц — смены — часы — заработок». Нажатие на строку открывает этот месяц. */
  function monthTable(keys, byMonth, total) {
    const rows = keys.filter((k) => byMonth.has(k.y + '-' + k.m)).reverse();
    if (!rows.length) return '';
    const body = rows.map((k) => {
      const e = byMonth.get(k.y + '-' + k.m);
      return `<button type="button" class="mt-r" data-ym="${k.y}-${k.m}" aria-label="Открыть ${MONTHS_NOM[k.m - 1]} ${k.y}">` +
        `<span class="mt-m">${MONTHS_NOM[k.m - 1]}<small> ${k.y}</small></span><span>${e.shifts}</span><span>${hoursText(e.minutes)}</span><b>${fmtNum(e.sum)}</b></button>`;
    }).join('');
    const foot = rows.length > 1
      ? `<div class="mt-r mt-sum"><span class="mt-m">Итого</span><span>${total.shifts}</span><span>${hoursText(total.minutes)}</span><b>${fmtNum(total.sum)}</b></div>` : '';
    return `<div class="mt"><div class="mt-r mt-h"><span class="mt-m">Месяц</span><span>Смен</span><span>Часы</span><span>Динаров</span></div>${body}${foot}</div>`;
  }

  /**
   * Таблица «строка = автобус/маршрут, столбцы = месяцы». Показывает ВСЕ строки.
   * Первый столбец и «Итого» закреплены, месяцы листаются в сторону. Интенсивность цвета — доля от максимума.
   */
  function matrix(all, kind, keys) {
    const K = KIND[kind];
    const win = new Set(keys.map((k) => k.y + '-' + k.m));
    const rowsMap = new Map();           // имя → { key, total:{shifts,minutes,sum}, cells: Map(ym → {...}) }
    const colTot = new Map();            // ym → {shifts,minutes,sum}
    const add = (o, r) => { o.shifts++; o.minutes += r.minutes; o.sum += r.sum; };
    const blank = () => ({ shifts: 0, minutes: 0, sum: 0 });
    all.forEach((r) => {
      const ym = r.y + '-' + r.m;
      if (!win.has(ym)) return;
      const name = r[kind] || '';
      const row = rowsMap.get(name) || { key: name, total: blank(), cells: new Map() };
      const cell = row.cells.get(ym) || blank();
      add(cell, r); add(row.total, r);
      row.cells.set(ym, cell); rowsMap.set(name, row);
      const ct = colTot.get(ym) || blank(); add(ct, r); colTot.set(ym, ct);
    });
    if (!rowsMap.size) return '<div class="empty-note">Нет данных за этот период</div>';

    const cols = keys.filter((k) => colTot.has(k.y + '-' + k.m) || scope === 'year');
    const val = (o) => (o ? (metric === 'shifts' ? o.shifts : metric === 'hours' ? o.minutes : o.sum) : 0);
    const cellText = (v) => (v > 0 ? METRICS[metric].cell(v) : '·');
    let peak = 0;
    rowsMap.forEach((row) => cols.forEach((k) => { peak = Math.max(peak, val(row.cells.get(k.y + '-' + k.m))); }));

    const rows = [...rowsMap.values()].filter((r) => r.key).sort((a, b) => val(b.total) - val(a.total) || byName(a, b));
    if (rowsMap.has('')) rows.push(rowsMap.get(''));

    const head = cols.map((k, i) => {
      const showY = i === 0 || k.m === 1 || cols[i - 1].y !== k.y;
      return `<th>${mShort(k.m)}${showY ? `<small>’${String(k.y).slice(2)}</small>` : '<small>&nbsp;</small>'}</th>`;
    }).join('');
    const trs = rows.map((r) => {
      const cells = cols.map((k) => {
        const v = val(r.cells.get(k.y + '-' + k.m));
        const heat = peak > 0 && v > 0 ? Math.max(6, Math.round((v / peak) * 42)) : 0;
        return `<td class="${v > 0 ? '' : 'z'}"${heat ? ` style="--k:${heat}%"` : ''}>${cellText(v)}</td>`;
      }).join('');
      const label = r.key ? K.pre + r.key : K.none;
      return `<tr data-d="${kind}|${escapeHtml(r.key)}" role="button" tabindex="0"><th class="mx-n${r.key ? '' : ' muted'}" scope="row">${escapeHtml(label)}</th>` +
        `<td class="mx-t">${cellText(val(r.total))}</td>${cells}</tr>`;
    }).join('');
    const sumCells = cols.map((k) => `<td>${cellText(val(colTot.get(k.y + '-' + k.m)))}</td>`).join('');
    const grand = [...colTot.values()].reduce((a, o) => ({ shifts: a.shifts + o.shifts, minutes: a.minutes + o.minutes, sum: a.sum + o.sum }), blank());

    return `<div class="mx-wrap"><table class="mx"><thead><tr><th class="mx-n">${K.one}</th><th class="mx-t">Итого</th>${head}</tr></thead>` +
      `<tbody>${trs}<tr class="mx-sum"><th class="mx-n" scope="row">Всего</th><td class="mx-t">${cellText(val(grand))}</td>${sumCells}</tr></tbody></table></div>` +
      `<div class="hint">В таблице: ${METRICS[metric].note}. Строка — ${kind === 'bus' ? 'автобус' : 'маршрут'}, столбцы — месяцы (листайте вбок). Нажмите на строку — подробности.</div>`;
  }

  /* ---------------- подробности по автобусу / маршруту ---------------- */

  function openDetail(kind, val) {
    const K = KIND[kind];
    const other = kind === 'bus' ? 'route' : 'bus';
    const O = KIND[other];
    const title = val ? (kind === 'bus' ? `Автобус № ${val}` : `Маршрут ${val}`) : K.none;
    const body = document.createElement('div');

    function draw() {
      const rows = Model.completed().filter((r) => (r[kind] || '') === val);
      const tot = sumOf(rows);
      let h = '';
      if (kind === 'bus' && val) h += Buses.refBlock(val);
      if (!rows.length) {
        body.innerHTML = h + '<div class="empty-note">Завершённых смен пока нет</div>';
        return;
      }
      const first = rows[0], last = rows[rows.length - 1];
      h += `<div class="dt-stats">` +
        `<div><span>Смен</span><b>${tot.shifts}</b></div>` +
        `<div><span>Часы</span><b>${hoursText(tot.minutes)}</b></div>` +
        `<div><span>Заработок</span><b>${fmtNum(tot.sum)}<small> дин.</small></b></div></div>` +
        `<div class="hint" style="text-align:center">С ${first.d} ${MONTHS_GEN[first.m - 1]} ${first.y} по ${last.d} ${MONTHS_GEN[last.m - 1]} ${last.y}</div>`;

      const months = groupBy(rows, (r) => r.y * 100 + r.m).sort((a, b) => b.key - a.key)
        .map((e) => ({ name: `${mShort(e.key % 100)} ${Math.floor(e.key / 100)}`, val: metricVal(e) }));
      h += `<div class="dt-sec">По месяцам · ${METRICS[metric].name.toLowerCase()}</div>${hbars(months)}`;

      const rel = groupBy(rows, (r) => r[other] || '').sort((a, b) => metricVal(b) - metricVal(a) || byName(a, b))
        .map((e) => ({ name: e.key ? O.pre + e.key : O.none, val: metricVal(e), muted: !e.key, d: other + '|' + e.key }));
      if (rel.length) h += `<div class="dt-sec">${kind === 'bus' ? 'Маршруты этого автобуса' : 'Автобусы на этом маршруте'}</div>${hbars(rel, O.icon())}`;
      body.innerHTML = h;
    }
    draw();

    body.addEventListener('click', (e) => {
      const ed = e.target.closest('[data-bus-edit]');
      if (ed) { Buses.edit(ed.dataset.busEdit, draw); return; }
      const dd = e.target.closest('[data-d]');
      if (dd) { const [k, ...rest] = dd.dataset.d.split('|'); openDetail(k, rest.join('|')); }
    });

    UI.sheet({ title, subtitle: val ? 'За всё время' : K.one + ' не указан', body, actions: [{ label: 'Закрыть', kind: 'primary' }] });
  }

  /* ---------------- сборка страницы ---------------- */

  function draw() {
    const el = root();
    if (!el) return;
    const view = Calendar.view;
    const all = Model.completed();
    const inView = (r) => (scope === 'month' ? r.y === view.y && r.m === view.m : scope === 'year' ? r.y === view.y : true);
    const list = all.filter(inView);
    const tot = sumOf(list);
    for (const k of Object.keys(lines)) delete lines[k];
    const now = new Date();
    const nowIdx = now.getFullYear() * 12 + now.getMonth() + 1;

    let h = `<div class="ch-controls">` +
      `<div class="seg" id="chScope"><button data-v="month" class="${scope === 'month' ? 'on' : ''}">Месяц</button><button data-v="year" class="${scope === 'year' ? 'on' : ''}">Год</button><button data-v="all" class="${scope === 'all' ? 'on' : ''}">Всё время</button></div>`;
    if (scope !== 'all') {
      const step = scope === 'year' ? 12 : 1;
      h += `<div class="ch-month"><button class="icon-btn" data-nav="${-step}" aria-label="${scope === 'year' ? 'Предыдущий год' : 'Предыдущий месяц'}">${Icons.left}</button>` +
        `<button class="ch-mtitle" data-nav="pick">${scope === 'year' ? view.y : `${MONTHS_NOM[view.m - 1]} <span>${view.y}</span>`}</button>` +
        `<button class="icon-btn" data-nav="${step}" aria-label="${scope === 'year' ? 'Следующий год' : 'Следующий месяц'}">${Icons.right}</button></div>`;
    }
    h += '</div>';

    let d = 0;
    const nextD = () => (d += 70);

    /* итоги */
    if (list.length) {
      const best = list.reduce((a, r) => (r.sum > a.sum ? r : a), list[0]);
      const avgSum = tot.sum / tot.shifts, avgMin = tot.minutes / tot.shifts;
      let delta = '';
      if (scope !== 'all') {
        let prev;
        if (scope === 'month') {
          let py = view.y, pm = view.m - 1; if (pm < 1) { pm = 12; py--; }
          prev = sumOf(all.filter((r) => r.y === py && r.m === pm));
        } else prev = sumOf(all.filter((r) => r.y === view.y - 1));
        if (prev.sum > 0) {
          const pc = Math.round((tot.sum - prev.sum) / prev.sum * 100);
          delta = `<span class="delta ${pc >= 0 ? 'up' : 'down'}">${pc >= 0 ? '▲' : '▼'} ${Math.abs(pc)}% к ${scope === 'year' ? 'прошлому году' : 'прошлому месяцу'}</span>`;
        }
      }
      const nBus = new Set(list.map((r) => r.bus).filter(Boolean)).size;
      const nRoute = new Set(list.map((r) => r.route).filter(Boolean)).size;
      h += `<div class="kpis" style="--d:0">` +
        `<div class="kpi big"><span class="k-l">Заработок</span><b>${fmtNum(tot.sum)}<small> дин.</small></b>${delta}</div>` +
        `<div class="kpi"><span class="k-l">Отработано</span><b>${minutesToShort(tot.minutes)}</b></div>` +
        `<div class="kpi"><span class="k-l">Смен</span><b>${tot.shifts}</b></div>` +
        `<div class="kpi"><span class="k-l">Автобусов</span><b>${nBus}</b></div>` +
        `<div class="kpi"><span class="k-l">Маршрутов</span><b>${nRoute}</b></div>` +
        `<div class="kpi"><span class="k-l">В среднем за смену</span><b>${fmtNum(avgSum)}<small> дин.</small></b></div>` +
        `<div class="kpi"><span class="k-l">Средняя смена</span><b>${minutesToShort(avgMin)}</b></div>` +
        `<div class="kpi wide"><span class="k-l">Лучший день</span><b>${best.d} ${MONTHS_GEN[best.m - 1]}${scope !== 'month' ? ' ' + best.y : ''}<small> · ${fmtNum(best.sum)} дин.</small></b></div>` +
        `</div>`;
    } else {
      const msg = scope === 'month' ? 'За этот месяц данных нет — выберите другой месяц или переключитесь на «Год» или «Всё время».'
        : scope === 'year' ? 'За этот год данных нет — выберите другой год.' : 'Добавьте смены в расписании или импортируйте файл в настройках.';
      h += `<div class="chcard empty"><div class="empty-ic">${Icons.chart}</div><b>Пока нет завершённых смен</b><span>${msg}</span></div>`;
    }

    /* по месяцам: столбики + таблица */
    const keys = monthKeys(all, view);
    const byMonth = new Map();
    all.forEach((r) => {
      const k = r.y + '-' + r.m;
      const e = byMonth.get(k) || { shifts: 0, minutes: 0, sum: 0 };
      e.shifts++; e.minutes += r.minutes; e.sum += r.sum; byMonth.set(k, e);
    });
    const monthVals = keys.map((k) => (byMonth.get(k.y + '-' + k.m) || { sum: 0 }).sum);
    const bestMonth = Math.max(...monthVals, 0);
    const mItems = keys.map((k, i) => {
      const e = byMonth.get(k.y + '-' + k.m) || { shifts: 0, minutes: 0, sum: 0 };
      const showYear = i === 0 || k.m === 1;
      return {
        label: mShort(k.m) + (showYear ? '\n’' + String(k.y).slice(2) : ''), value: e.sum,
        hl: scope === 'month' ? (k.y === view.y && k.m === view.m)
          : scope === 'year' ? (bestMonth > 0 && e.sum === bestMonth)
          : (k.y === now.getFullYear() && k.m === now.getMonth() + 1),
        tip: e.shifts ? `${MONTHS_NOM[k.m - 1]} ${k.y}: ${fmtNum(e.sum)} дин. · ${shiftsText(e.shifts)} · ${hoursText(e.minutes)}` : `${MONTHS_NOM[k.m - 1]} ${k.y}: смен нет`
      };
    });
    const winTotal = sumOf(all.filter((r) => keys.some((k) => k.y === r.y && k.m === r.m)));
    const monthSub = scope === 'month' ? 'последние 12 месяцев' : scope === 'year' ? `${view.y} год` : 'весь период';
    const monthCard = card('Заработок по месяцам', monthSub,
      vbars(mItems, { scroll: scope === 'all' && mItems.length > 9 }) + monthTable(keys, byMonth, winTotal), nextD());

    /* по дням месяца + накопление */
    let dayCards = '';
    if (scope === 'month' && list.length) {
      const n = new Date(view.y, view.m, 0).getDate();
      const byDay = new Map(list.map((r) => [r.d, r]));
      const topDay = list.reduce((a, x) => (x.sum > a.sum ? x : a), list[0]);
      const dItems = [];
      for (let i = 1; i <= n; i++) {
        const r = byDay.get(i);
        dItems.push({
          label: (i === 1 || i % 5 === 0) ? String(i) : '', value: r ? r.sum : 0,
          hl: !!r && r === topDay,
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
    } else if (scope !== 'month' && list.length > 0) {
      const ck = keys.filter((k) => k.y * 12 + k.m <= nowIdx);
      if (ck.length > 1) {
        let acc = 0; const vals = [], labs = [], tips = [];
        ck.forEach((k) => {
          const e = byMonth.get(k.y + '-' + k.m); if (e) acc += e.sum;
          vals.push(round2(acc)); labs.push(`${mShort(k.m)} ${k.y}`);
          tips.push(`К концу ${MONTHS_GEN[k.m - 1]} ${k.y}: ${fmtNum(acc)} дин. ${scope === 'year' ? 'с начала года' : 'за всё время'}`);
        });
        dayCards += card('Накопленный заработок', scope === 'year' ? 'с начала года' : 'за всё время', lineChart('cum', labs, vals, tips), nextD());
      }
    }
    h += monthCard + dayCards;

    if (all.length) {
      /* показатель для рейтингов и таблиц */
      h += `<div class="ch-metric"><span>Показатель</span><div class="seg" id="chMetric">${Object.keys(METRICS).map((k) => `<button data-v="${k}" class="${metric === k ? 'on' : ''}">${METRICS[k].name}</button>`).join('')}</div></div>`;

      const periodName = scope === 'month' ? 'за месяц' : scope === 'year' ? 'за год' : 'за всё время';

      /* автобусы и маршруты: сначала все за период, затем разбивка по месяцам */
      ['bus', 'route'].forEach((kind) => {
        const K = KIND[kind];
        const plural = kind === 'bus' ? 'Автобусы' : 'Маршруты';
        if (list.length) {
          const g = groupBy(list, (r) => r[kind] || '');
          const named = g.filter((e) => e.key).sort((a, b) => metricVal(b) - metricVal(a) || byName(a, b));
          const unk = g.find((e) => !e.key);
          const rows = named.map((e) => ({ name: K.pre + e.key, val: metricVal(e), d: kind + '|' + e.key }));
          if (unk) rows.push({ name: K.none, val: metricVal(unk), muted: true, d: kind + '|' });
          const sub = named.length ? `все: ${named.length} ${pluralRu(named.length, K.forms)}` : 'номера не указаны';
          h += card(plural + ' ' + periodName, sub, rows.length ? hbars(rows, K.icon()) : '<div class="empty-note">Нет данных</div>', nextD());
        }
        const msub = scope === 'month' ? 'последние 12 месяцев' : scope === 'year' ? `${view.y} год` : 'весь период';
        h += card(plural + ' по месяцам', msub, matrix(all, kind, keys), nextD());
      });

      if (list.length) {
        /* по дням недели */
        const wd = groupBy(list, (r) => r.wd);
        const names = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'], full = WEEKDAYS_FULL;
        const vals = names.map((_, i) => { const e = wd.find((x) => x.key === i); return e ? metricVal(e) : 0; });
        const top = Math.max(...vals);
        const wItems = names.map((n, i) => ({ label: n, value: vals[i], hl: top > 0 && vals[i] === top, tip: `${full[i]}: ${vals[i] ? METRICS[metric].fmt(vals[i]) : 'смен нет'}` }));
        h += card('По дням недели', 'в какие дни работаете больше', vbars(wItems), nextD());

        h += card('Время суток', 'когда начинаются смены', donut(list), nextD());
      }
    }

    el.innerHTML = `<div class="charts">${h}</div>`;
    dirty = false;
    played = false;
    if (active) play();
    // длинные ряды (всё время) — сразу показываем самые свежие месяцы
    el.querySelectorAll('.vb.scroll .vb-scroll').forEach((s) => { s.scrollLeft = s.scrollWidth; });
    // таблицы по месяцам — сразу к самым свежим месяцам (первые два столбца закреплены)
    el.querySelectorAll('.mx-wrap').forEach((s) => { s.scrollLeft = s.scrollWidth; });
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

  function openFrom(node) {
    const [k, ...rest] = node.dataset.d.split('|');
    if (k === 'bus' || k === 'route') openDetail(k, rest.join('|'));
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
      const ym = e.target.closest('[data-ym]');
      if (ym) { const [y, m] = ym.dataset.ym.split('-').map(Number); scope = 'month'; savePrefs(); Calendar.goTo(y, m, 0); return; }
      const dd = e.target.closest('[data-d]');
      if (dd) { openFrom(dd); return; }
      const col = e.target.closest('.vb-col');
      if (col) {
        const vb = col.closest('.vb');
        vb.querySelectorAll('.vb-col.sel').forEach((c) => c.classList.remove('sel'));
        col.classList.add('sel');
        vb.querySelector('.vb-cap').textContent = col.dataset.tip;
      }
    });
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const dd = e.target.closest && e.target.closest('[data-d]');
      if (dd) { e.preventDefault(); openFrom(dd); }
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
