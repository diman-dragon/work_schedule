/* bulk.js — «Серия смен»: массово создать смены по образцу.
 *
 *   период (с — по) · дни недели · время · автобус · маршрут · «заменить заполненные»
 *
 * Пример: всю неделю 309-й маршрут, 52-й автобус, 15:00–23:00 — один раз заполнили, нажали «Создать».
 * Предпросмотр считает, сколько смен получится и на какую сумму (по ставкам со сроками и с довозом).
 * Перед созданием автоматически делается резервная копия (Настройки → Данные → Резервные копии).
 */
'use strict';

const Bulk = (() => {
  const DOW = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const shiftIso = (iso, n) => { const d = parseIso(iso); d.setDate(d.getDate() + n); return isoFromDate(d); };
  const mondayOf = (iso) => shiftIso(iso, -weekdayIdx(parseIso(iso)));
  const sundayOf = (iso) => shiftIso(iso, 6 - weekdayIdx(parseIso(iso)));

  /** Период по умолчанию: от даты до конца её недели (если это воскресенье — ещё неделя). */
  function weekFrom(iso) {
    const end = sundayOf(iso);
    // с субботы или воскресенья берём и следующую неделю, чтобы в периоде были будни
    return { from: iso, to: weekdayIdx(parseIso(iso)) >= 5 ? shiftIso(end, 7) : end };
  }

  function defaults(opts) {
    const today = isoFromDate(new Date());
    if (opts.from) return weekFrom(opts.from);
    const v = Calendar.view, n = new Date();
    if (v.y !== n.getFullYear() || v.m !== n.getMonth() + 1) {          // листаем другой месяц — по умолчанию весь он
      return { from: isoOf(v.y, v.m, 1), to: isoOf(v.y, v.m, new Date(v.y, v.m, 0).getDate()) };
    }
    return weekFrom(today);
  }

  function open(opts = {}) {
    const dflt = defaults(opts);
    const recentT = Model.recentTimes();
    const last = (opts.last !== false);

    const state = {
      weekdays: [0, 1, 2, 3, 4],
      overwrite: false
    };
    // серию начали с субботы или воскресенья — этот день недели включаем
    const fromWd = opts.from ? weekdayIdx(parseIso(opts.from)) : 0;
    if (fromWd >= 5) state.weekdays.push(fromWd);
    const startInit = (recentT[0] && recentT[0].start) || '15:00';
    const endInit = (recentT[0] && recentT[0].end) || '23:00';
    const busInit = last ? (Model.recentBuses(1)[0] || '') : '';
    const routeInit = last ? (Model.recentRoutes(1)[0] || '') : '';

    const body = document.createElement('div');
    body.innerHTML = `
      <div class="chips-label" style="margin-top:0">Период</div>
      <div class="row">
        <div class="field"><label for="bkFrom">С</label><input id="bkFrom" type="date" min="2000-01-01" max="2100-12-31" value="${dflt.from}"></div>
        <div class="field"><label for="bkTo">По (включительно)</label><input id="bkTo" type="date" min="2000-01-01" max="2100-12-31" value="${dflt.to}"></div>
      </div>
      <div class="chips" id="bkRange" style="margin-top:8px">
        <button type="button" class="chip" data-r="week">Эта неделя</button>
        <button type="button" class="chip" data-r="next">Следующая неделя</button>
        <button type="button" class="chip" data-r="month">Весь месяц</button>
      </div>

      <div class="chips-label">Дни недели</div>
      <div class="dows" id="bkDows">${DOW.map((n, i) => `<button type="button" class="dow" data-wd="${i}">${n}</button>`).join('')}</div>
      <div class="chips" style="margin-top:8px">
        <button type="button" class="chip" data-w="all">Все дни</button>
        <button type="button" class="chip" data-w="work">Пн–Пт</button>
        <button type="button" class="chip" data-w="off">Сб–Вс</button>
      </div>

      <div class="chips-label">Смена</div>
      <div class="chips" id="bkTimes"></div>
      <div class="row" style="margin-top:8px">
        <div class="field"><label for="bkStart">Начало</label><input id="bkStart" type="time" value="${startInit}"></div>
        <div class="field"><label for="bkEnd">Конец</label><input id="bkEnd" type="time" value="${endInit}"></div>
      </div>
      <div class="row" style="margin-top:12px">
        <div class="field"><label for="bkBus">Автобус</label><input id="bkBus" type="text" maxlength="40" placeholder="напр. 52" autocomplete="off" value="${escapeHtml(busInit)}"></div>
        <div class="field"><label for="bkRoute">Маршрут</label><input id="bkRoute" type="text" maxlength="40" placeholder="напр. 309" autocomplete="off" value="${escapeHtml(routeInit)}"></div>
      </div>
      <div class="chips" id="bkBusChips" style="margin-top:8px"></div>
      <div class="chips" id="bkRouteChips" style="margin-top:4px"></div>
      <div class="bus-mini" id="bkBusInfo" hidden></div>

      <div class="switch-row" style="margin-top:12px">
        <span>Заменить уже заполненные дни</span>
        <button type="button" class="switch" id="bkOver" role="switch" aria-checked="false" aria-label="Заменить заполненные дни"></button>
      </div>
      <div class="hint" style="margin-top:0">Выключено — дни, где уже есть смена или отмечен выходной, остаются как есть.</div>
      <div class="preview" id="bkPrev"></div>`;

    const q = (id) => body.querySelector('#' + id);
    const inFrom = q('bkFrom'), inTo = q('bkTo'), inS = q('bkStart'), inE = q('bkEnd'), inB = q('bkBus'), inR = q('bkRoute');

    const read = () => ({
      from: inFrom.value, to: inTo.value, weekdays: state.weekdays.slice(), start: inS.value, end: inE.value,
      bus: inB.value, route: inR.value, overwrite: state.overwrite
    });

    function drawDows() {
      q('bkDows').querySelectorAll('.dow').forEach((b) => b.classList.toggle('on', state.weekdays.includes(Number(b.dataset.wd))));
    }

    function drawChips() {
      const times = Model.recentTimes(), buses = Model.recentBuses(), routes = Model.recentRoutes();
      q('bkTimes').innerHTML = times.map((r) => `<button type="button" class="chip" data-s="${r.start}" data-e="${r.end}">${r.start}–${r.end}</button>`).join('');
      q('bkTimes').hidden = !times.length;
      q('bkBusChips').innerHTML = buses.map((v) => `<button type="button" class="chip" data-bus="${escapeHtml(v)}">авт. ${escapeHtml(v)}</button>`).join('');
      q('bkRouteChips').innerHTML = routes.map((v) => `<button type="button" class="chip" data-route="${escapeHtml(v)}">марш. ${escapeHtml(v)}</button>`).join('');
    }

    function busInfo() {
      const box = q('bkBusInfo');
      const v = inB.value.trim();
      box.hidden = !v;
      if (v) box.innerHTML = Buses.miniHtml(v);
    }

    const ruDate = (iso) => { const d = parseIso(iso); return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`; };

    function preview() {
      const box = q('bkPrev');
      const o = read();
      const plan = Model.planPattern(o);
      if (plan.error) { box.innerHTML = `<span class="st bad">${escapeHtml(plan.error)}</span>`; return; }
      const n = plan.dates.length;
      if (!n) {
        box.innerHTML = `<span class="st bad">Создавать нечего</span><br>${plan.skipped
          ? `Все подходящие дни уже заполнены (${plan.skipped}). Включите «Заменить уже заполненные дни».`
          : 'В выбранном периоде нет выбранных дней недели.'}`;
        return;
      }
      let mins = 0, sum = 0;
      plan.dates.forEach((iso) => { const c = Model.calcShift(iso, o.start, o.end); mins += c.minutes; sum += c.sum; });
      const garage = Model.state.garageMin ? ` (с довозом ${Model.state.garageMin} мин)` : '';
      let replaced = 0;
      if (o.overwrite) replaced = plan.dates.filter((iso) => Model.getDay(iso)).length;
      box.innerHTML =
        `<span class="st done">Будет создано: ${n} ${pluralRu(n, ['смена', 'смены', 'смен'])}</span><br>` +
        `${ruDate(plan.dates[0])}${plan.dates.length > 1 ? ' — ' + ruDate(plan.dates[n - 1]) : ''}<br>` +
        `Всего: <b>${minutesToHM(mins)}</b>${garage}<br>Заработок: <b>≈ ${fmtNum(sum)} дин.</b>` +
        (plan.skipped ? `<br><span class="dim">Пропущено — день уже заполнен: ${plan.skipped}</span>` : '') +
        (replaced ? `<br><span class="dim warn">Будет заменено существующих дней: ${replaced}</span>` : '');
    }

    function setRange(r) {
      const today = isoFromDate(new Date());
      if (r === 'week') { inFrom.value = mondayOf(today); inTo.value = sundayOf(today); }
      else if (r === 'next') { const m = shiftIso(mondayOf(today), 7); inFrom.value = m; inTo.value = shiftIso(m, 6); }
      else if (r === 'month') {
        const v = Calendar.view;
        inFrom.value = isoOf(v.y, v.m, 1); inTo.value = isoOf(v.y, v.m, new Date(v.y, v.m, 0).getDate());
      }
      preview();
    }

    body.addEventListener('click', (e) => {
      let b;
      if ((b = e.target.closest('[data-r]'))) { setRange(b.dataset.r); return; }
      if ((b = e.target.closest('[data-wd]'))) {
        const i = Number(b.dataset.wd);
        state.weekdays = state.weekdays.includes(i) ? state.weekdays.filter((x) => x !== i) : [...state.weekdays, i].sort();
        drawDows(); preview(); return;
      }
      if ((b = e.target.closest('[data-w]'))) {
        state.weekdays = b.dataset.w === 'all' ? [0, 1, 2, 3, 4, 5, 6] : b.dataset.w === 'work' ? [0, 1, 2, 3, 4] : [5, 6];
        drawDows(); preview(); return;
      }
      if ((b = e.target.closest('[data-s]'))) { inS.value = b.dataset.s; inE.value = b.dataset.e; preview(); return; }
      if ((b = e.target.closest('[data-bus]'))) { inB.value = b.dataset.bus; busInfo(); return; }
      if ((b = e.target.closest('[data-route]'))) { inR.value = b.dataset.route; return; }
      if ((b = e.target.closest('[data-bus-edit]'))) { Buses.edit(b.dataset.busEdit, busInfo); return; }
      if (e.target.closest('#bkOver')) {
        state.overwrite = !state.overwrite;
        q('bkOver').setAttribute('aria-checked', String(state.overwrite));
        preview();
      }
    });
    [inFrom, inTo, inS, inE].forEach((el) => { el.addEventListener('input', preview); el.addEventListener('change', preview); });
    inB.addEventListener('input', busInfo);

    drawDows(); drawChips(); busInfo(); preview();

    UI.sheet({
      title: 'Серия смен',
      subtitle: 'Создать смены по образцу на весь период',
      body,
      actions: [
        { label: 'Отмена', kind: 'ghost' },
        {
          label: 'Создать', kind: 'primary',
          onClick: () => {
            const o = read();
            let res;
            try { res = Model.applyPattern(o); }
            catch (err) { UI.toast('⚠️ ' + err.message, 4000); return false; }
            if (!res.created) { UI.toast('Создавать нечего — все дни уже заполнены'); return false; }
            const f = parseIso(o.from), v = Calendar.view;
            if (f.getFullYear() !== v.y || f.getMonth() + 1 !== v.m) Calendar.goTo(f.getFullYear(), f.getMonth() + 1, 0);
            UI.toast(`Создано смен: ${res.created}` + (res.skipped ? ` · пропущено: ${res.skipped}` : ''), 3400);
          }
        }
      ]
    });
  }

  function init() {
    document.querySelectorAll('.tool .ic').forEach((el) => { el.innerHTML = Icons[el.dataset.ic] || ''; });
    const b = $('bulkBtn');
    if (b) b.addEventListener('click', () => open());
  }

  return { init, open };
})();
