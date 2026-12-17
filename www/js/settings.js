/* settings.js — вкладка «Настройки»: визуал · данные (ставки, довоз, файлы) · о приложении. */
'use strict';

const Settings = (() => {
  const DEV = 'DataLaw DesignLab';
  const YEAR = 2026;

  const row = (id, icon, title, sub, cls) =>
    `<button class="item ${cls || ''}" id="${id}"><span class="ic">${icon}</span><span class="tx"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</span></button>`;

  const root = () => $('pageSettings');

  /* ---------------- разметка ---------------- */

  function ratesHtml() {
    const S = Model.state;
    const todayEntry = Model.rateEntryFor(isoFromDate(new Date()));
    return S.rates.map((r, i) => {
      const now = !todayEntry.gap && todayEntry.rate === r.rate && (todayEntry.from || '') === (r.from || '') && (todayEntry.to || '') === (r.to || '');
      return `<button class="rate-row${now ? ' now' : ''}" data-rate="${i}" aria-label="Изменить ставку ${fmtNum(r.rate)}">` +
        `<span class="rr-val">${fmtNum(r.rate)}<small> дин./ч</small></span>` +
        `<span class="rr-per">${escapeHtml(Model.periodText(r))}</span>` +
        (now ? '<span class="rr-now">сейчас</span>' : '') +
        `<span class="rr-ed">${Icons.edit}</span></button>`;
    }).join('');
  }

  function build() {
    const S = Model.state;
    const frozen = Model.frozenCount();
    const accents = Theme.ACCENTS.map((a) =>
      `<button class="swatch${Theme.accent === a.id ? ' on' : ''}" data-accent="${a.id}" style="--sw:${a.dark.a}" aria-label="${a.name}" title="${a.name}"><i></i></button>`).join('');
    return {
      visual: `<div class="gcard fx">
      <div class="g-block">
        <div class="g-lbl">Тема</div>
        <div class="seg" id="sTheme"><button data-t="auto">Авто</button><button data-t="dark">AMOLED</button><button data-t="light">Светлая</button></div>
        <div class="hint">AMOLED — чистый чёрный фон, светлая — тёплый бежевый. «Авто» следует теме телефона.</div>
      </div>
      <div class="g-block">
        <div class="g-lbl">Цвет акцента</div>
        <div class="swatches" id="sAccent">${accents}</div>
      </div>
      <div class="g-block inline">
        <div><div class="g-lbl nm">Анимации и эффекты</div><div class="hint tight">Плавные переходы, свечение, графики с анимацией</div></div>
        <button class="switch" id="sAnim" role="switch" aria-checked="${Theme.anim}" aria-label="Анимации"></button>
      </div>
    </div>`,
      data: `<div class="gcard fx">
      <div class="g-block">
        <div class="g-head"><div class="g-lbl nm">Ставка за час</div></div>
        <div class="rates" id="sRates">${ratesHtml()}</div>
        <button class="btn ghost small add-rate" id="sAddRate">${Icons.plus}<span>Добавить ставку</span></button>
        <div class="hint">У каждой ставки свой срок действия — смена считается по ставке, которая действовала в день её начала. Если периоды пересекаются, соседняя ставка укорачивается автоматически.</div>
      </div>
      <div class="g-block">
        <div class="field"><label for="sGarage">Довоз, мин</label><input id="sGarage" type="number" inputmode="numeric" min="0" max="180" step="1" value="${S.garageMin}"></div>
        <div class="hint">Время довоза до гаража добавляется к каждой смене по полной ставке.</div>
      </div>
    </div>

    <div class="gcard fx tight">
      ${row('sBulk', Icons.layers, 'Серия смен', 'создать смены по образцу на неделю или месяц')}
      ${row('sBuses', Icons.bus, 'Справка по автобусам', Object.keys(S.buses).length ? `особенности и заметки: ${Object.keys(S.buses).length}` : 'особенности и заметки по каждому автобусу')}
      ${row('sImport', Icons.down, 'Импорт из файла', 'JSON или CSV, в том числе из веб-версии')}
      ${row('sExportJson', Icons.up, 'Экспорт в JSON', 'полная копия графика со ставками')}
      ${row('sExportCsv', Icons.table, 'Экспорт в CSV', 'для Excel и таблиц')}
      ${row('sBackups', Icons.shield, 'Резервные копии', 'вернуть данные на прошлое состояние')}
      ${row('sRecalc', Icons.refresh, 'Пересчитать по ставкам', frozen ? `смен из файлов с прежними суммами: ${frozen}` : 'все смены уже считаются по текущим ставкам')}
      ${row('sClear', Icons.trash, 'Удалить все данные', '', 'danger')}
    </div>`,
      about: `<div class="about">
      <div class="about-glow" aria-hidden="true"></div>
      <div class="spark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <div class="about-in">
        <div class="about-logo">${Icons.logo('ab')}</div>
        <div class="about-name">График смен</div>
        <div class="about-ver">версия ${escapeHtml(window.WS_VERSION || '—')}</div>
        <div class="about-sep"></div>
        <div class="about-brand"><span class="dl-mark">${Icons.dl}</span><div><small>Разработчик</small><b>${DEV}</b></div></div>
        <p class="about-txt">${DEV} — базовая компания. Это небольшой проект, которым мы занимаемся в свободное от основной деятельности время.</p>
        <div class="about-sub">${Icons.heart}<span>Сделано с любовью к порядку</span></div>
        <div class="about-copy">© ${YEAR} ${DEV}. Все права защищены.</div>
        <div class="about-stat"><span><b>${Model.countShifts()}</b> смен в памяти</span><span><b>${Object.keys(S.buses).length}</b> в справке</span><span><b>${S.rates.length}</b> ${pluralRu(S.rates.length, ['ставка', 'ставки', 'ставок'])}</span></div>
      </div>
    </div>`
    };
  }

  /* ---------------- шторка ставки ---------------- */

  function editRate(index) {
    const S = Model.state;
    const cur = index == null ? { rate: Model.currentRate(), from: null, to: null } : S.rates[index];
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="field"><label for="rtVal">Ставка, дин./ч</label><input id="rtVal" type="number" inputmode="decimal" min="0" step="1" value="${cur.rate}"></div>
      <div class="row" style="margin-top:12px">
        <div class="field"><label for="rtFrom">Действует с</label><input id="rtFrom" type="date" min="2000-01-01" max="2100-12-31" value="${cur.from || ''}"></div>
        <div class="field"><label for="rtTo">по (включительно)</label><input id="rtTo" type="date" min="2000-01-01" max="2100-12-31" value="${cur.to || ''}"></div>
      </div>
      <div class="row" style="margin-top:8px">
        <button type="button" class="btn ghost small" data-clear="rtFrom" style="flex:1">Без начала</button>
        <button type="button" class="btn ghost small" data-clear="rtTo" style="flex:1">Бессрочно</button>
      </div>
      <div class="hint">Пустые даты — без ограничения. Ставка применяется к сменам, начавшимся в этот период.</div>
      ${index != null && S.rates.length > 1 ? `<button type="button" class="btn ghost small danger-text" id="rtDel" style="margin-top:14px;width:100%">${Icons.trash}<span>Удалить эту ставку</span></button>` : ''}`;
    const q = (id) => body.querySelector('#' + id);
    body.addEventListener('click', (e) => {
      const c = e.target.closest('[data-clear]');
      if (c) q(c.dataset.clear).value = '';
    });
    const sh = UI.sheet({
      title: index == null ? 'Новая ставка' : 'Ставка за час', body,
      actions: [
        { label: 'Отмена', kind: 'ghost' },
        {
          label: 'Сохранить', kind: 'primary',
          onClick: () => {
            const rate = parseFloat(String(q('rtVal').value).replace(',', '.'));
            if (!(rate >= 0 && rate <= 1e6)) { UI.toast('Укажите ставку числом'); return false; }
            const from = q('rtFrom').value || null, to = q('rtTo').value || null;
            if (from && to && from > to) { UI.toast('Дата начала позже даты окончания'); return false; }
            try {
              const trimmed = Model.saveRate(index, { from, to, rate });
              UI.toast(trimmed ? 'Ставка сохранена, срок соседней скорректирован' : 'Ставка сохранена');
            } catch (err) { UI.toast('⚠️ ' + err.message, 4200); return false; }
          }
        }
      ]
    });
    const del = q('rtDel');
    if (del) {
      del.addEventListener('click', async () => {
        const ok = await UI.confirm({ title: 'Удалить ставку?', text: `${fmtNum(cur.rate)} дин./ч, ${Model.periodText(cur)}.\nСмены этого периода пересчитаются по ближайшей другой ставке.`, ok: 'Удалить', danger: true });
        if (!ok) return;
        try { Model.deleteRate(index); sh.close(); UI.toast('Ставка удалена'); } catch (err) { UI.toast('⚠️ ' + err.message); }
      });
    }
  }

  /* ---------------- события ---------------- */

  async function recalc() {
    const n = Model.frozenCount();
    if (!n) { UI.toast('Все смены уже считаются по текущим ставкам'); return; }
    const ok = await UI.confirm({
      title: 'Пересчитать по ставкам?',
      text: `${n} ${pluralRu(n, ['смена', 'смены', 'смен'])} из старых файлов хранят прежние суммы. Они будут пересчитаны по ставкам со сроками действия и текущему довозу. Перед этим создастся резервная копия.`,
      ok: 'Пересчитать'
    });
    if (!ok) return;
    UI.toast(`Пересчитано смен: ${Model.recalcFrozen()}`);
  }

  function init() {
    const el = root();
    el.addEventListener('click', (e) => {
      const t = (sel) => e.target.closest(sel);
      let b;
      if ((b = t('[data-t]'))) { Theme.set(b.dataset.t); mark(); return; }
      if ((b = t('[data-accent]'))) { Theme.setAccent(b.dataset.accent); mark(); return; }
      if (t('#sAnim')) { Theme.setAnim(!Theme.anim); mark(); return; }
      if ((b = t('[data-rate]'))) { editRate(Number(b.dataset.rate)); return; }
      if (t('#sAddRate')) { editRate(null); return; }
      if (t('#sBulk')) Bulk.open();
      else if (t('#sBuses')) Buses.open();
      else if (t('#sImport')) DataIO.importFile();
      else if (t('#sExportJson')) DataIO.exportJson();
      else if (t('#sExportCsv')) DataIO.exportCsv();
      else if (t('#sBackups')) DataIO.showBackups();
      else if (t('#sRecalc')) recalc();
      else if (t('#sClear')) DataIO.clearAll();
    });
    el.addEventListener('change', (e) => {
      if (e.target.id !== 'sGarage') return;
      const g = parseInt(e.target.value, 10);
      try { if (Model.setGarage(g)) UI.toast('Довоз обновлён'); }
      catch (err) { UI.toast('⚠️ ' + err.message); e.target.value = Model.state.garageMin; }
    });
    initSub();
    render();
  }

  /** Подсветка выбранных тема/акцент/анимации без полной перерисовки. */
  function mark() {
    const el = root();
    el.querySelectorAll('#sTheme button').forEach((b) => b.classList.toggle('on', b.dataset.t === Theme.pref));
    el.querySelectorAll('#sAccent .swatch').forEach((b) => b.classList.toggle('on', b.dataset.accent === Theme.accent));
    const sw = el.querySelector('#sAnim'); if (sw) sw.setAttribute('aria-checked', String(Theme.anim));
  }

  function render() {
    const typing = document.activeElement && document.activeElement.id === 'sGarage';
    if (typing) return;                                  // не ломаем ввод
    const h = build();
    [['setVisual', h.visual], ['setData', h.data], ['setAbout', h.about]].forEach(([id, html]) => {
      const el = $(id), top = el.scrollTop;
      el.innerHTML = html;
      el.scrollTop = top;
    });
    mark();
  }

  /* ---------------- подэкраны: Визуал · Данные · О нас ---------------- */
  let sub = 0;
  function goSub(i, instant) {
    const sp = $('spager');
    sp.scrollTo({ left: i * sp.clientWidth, behavior: instant || animOff() ? 'auto' : 'smooth' });
  }
  function initSub() {
    const sp = $('spager'), bar = $('subtabs');
    bar.querySelectorAll('.st-ic').forEach((el) => { el.innerHTML = Icons[el.dataset.ic]; });
    let tick = false;
    sp.addEventListener('scroll', () => {
      if (tick) return; tick = true;
      requestAnimationFrame(() => {
        tick = false;
        const p = sp.scrollLeft / (sp.clientWidth || 1);
        bar.style.setProperty('--sp', Math.max(0, Math.min(2, p)).toFixed(4));
        const i = Math.round(p);
        if (i !== sub) { sub = i; bar.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === i)); }
      });
    }, { passive: true });
    bar.addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b) goSub(Number(b.dataset.sub)); });
    window.addEventListener('resize', () => { sp.scrollLeft = sub * sp.clientWidth; });
  }
  const activeScrollTop = () => { const sp = $('spager'); const el = sp.children[Math.round(sp.scrollLeft / (sp.clientWidth || 1))]; return el ? el.scrollTop : 0; };

  return { init, render, activeScrollTop, showSub: (i) => goSub(i, true) };
})();
