/* model.js — данные, расчёт смен, сохранение, перевод в/из формата исходного приложения.
 *
 * Внутренняя модель простая и «разреженная»: хранятся только дни, где пользователь что-то
 * вносил. Ключ — ISO-дата, поэтому «месяцев» как отдельных сущностей нет: листать календарь
 * можно куда угодно, а слияние с облаком идёт строго по дате дня.
 *
 *   S = {
 *     schema, rates:[{from,to,rate}], garageMin, settingsAt, updatedAt,
 *     days: { '2026-07-18': { start:'15:00', end:'23:00', bus:'17', route:'А17', edited:true } },
 *     buses: { '17': { model:'МАЗ 203', tags:['Кондиционер'], note:'свободный текст' } }   // справка по автобусам
 *   }
 *
 * День без start, но с edited:true — «выходной, отмеченный вручную».
 * День с edited:false — это значения, пришедшие из старого файла: минуты и сумма в нём
 * заморожены (minutes/sum) и не пересчитываются при смене ставки — как и в исходном приложении
 * (пересчитать их можно вручную: Настройки → Данные → «Пересчитать по ставкам»).
 *
 * Ставки имеют срок действия: { from:'2026-01-01'|null, to:'2026-06-30'|null, rate:700 }.
 * null = без ограничения. Ставка смены определяется по дате её начала.
 */
'use strict';

const Model = (() => {
  const STORE_KEY = 'ws2.data';
  const BACKUP_LIST_KEY = 'ws2.backups';
  const BACKUP_PREFIX = 'ws2.backup.';
  const BACKUP_KEEP = 5;
  const SCHEMA = 5;
  const MAX_RATES = 100;
  const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
  const MAX_MINUTES = 24 * 60 + 180;

  const fresh = () => ({ schema: SCHEMA, rates: [{ from: null, to: null, rate: 700 }], garageMin: 20, settingsAt: 0, updatedAt: 0, days: {}, buses: {}, hidden: { t: [], b: [], r: [] } });
  const SUGGEST_LIMIT = 3;   // сколько подсказок показываем
  let S = fresh();
  let loadNote = null;           // сообщение для показа после старта (если пришлось восстанавливаться)
  const listeners = [];


  /* ---------------- ставки со сроком действия ---------------- */

  const okRate = (v) => typeof v === 'number' && isFinite(v) && v >= 0 && v <= 1e6;
  const okIso = (v) => {
    if (typeof v !== 'string' || !ISO_RE.test(v)) return false;
    const dt = parseIso(v);
    return !isNaN(dt.getTime()) && isoFromDate(dt) === v && dt.getFullYear() >= 2000 && dt.getFullYear() <= 2100;
  };
  const LO = '0000-00-00', HI = '9999-99-99';
  const lo = (r) => r.from || LO;
  const hi = (r) => r.to || HI;
  const sortRates = (list) => list.sort((a, b) => (lo(a) < lo(b) ? -1 : lo(a) > lo(b) ? 1 : (hi(a) < hi(b) ? -1 : hi(a) > hi(b) ? 1 : 0)));
  const addDays = (iso, n) => { const d = parseIso(iso); d.setDate(d.getDate() + n); return isoFromDate(d); };

  /** Приводит список ставок к безопасному виду; null — если подходящих записей нет. */
  function cleanRates(arr) {
    if (!Array.isArray(arr)) return null;
    const out = [];
    for (const r of arr.slice(0, MAX_RATES)) {
      if (!r || !okRate(r.rate)) continue;
      const from = r.from == null || r.from === '' ? null : (okIso(r.from) ? r.from : undefined);
      const to = r.to == null || r.to === '' ? null : (okIso(r.to) ? r.to : undefined);
      if (from === undefined || to === undefined) continue;
      if (from && to && from > to) continue;
      out.push({ from, to, rate: r.rate });
    }
    return out.length ? sortRates(out) : null;
  }

  /** Запись ставки, действующая на дату. Если дата попала в «дыру» между периодами — ближайшая предыдущая. */
  function rateEntryFor(iso) {
    const list = S.rates;
    let best = null;
    for (const r of list) {
      if (lo(r) <= iso && iso <= hi(r) && (!best || lo(r) > lo(best))) best = r;
    }
    if (best) return Object.assign({ gap: false }, best);
    let prev = null;
    for (const r of list) { if (r.to && r.to < iso && (!prev || r.to > prev.to)) prev = r; }
    return Object.assign({ gap: true }, prev || list[0]);
  }
  const rateFor = (iso) => rateEntryFor(iso).rate;

  /** Ставка «на сегодня» (для подписей). */
  const currentRate = () => rateFor(isoFromDate(new Date()));

  /** Различные ставки, действующие в месяце, в порядке дней. */
  function ratesInMonth(y, m) {
    const n = new Date(y, m, 0).getDate();
    const seen = [];
    for (let d = 1; d <= n; d++) { const v = rateFor(isoOf(y, m, d)); if (!seen.includes(v)) seen.push(v); }
    return seen;
  }

  /** Человекочитаемый срок действия. */
  function periodText(r) {
    if (r.from && r.to) return `с ${isoToRu(r.from)} по ${isoToRu(r.to)}`;
    if (r.from) return `с ${isoToRu(r.from)}, бессрочно`;
    if (r.to) return `до ${isoToRu(r.to)}`;
    return 'без ограничения срока';
  }

  /* ---------------- очистка/проверка ---------------- */

  function cleanStr(v) {
    if (typeof v !== 'string') return null;
    const t = v.trim().slice(0, 40);
    return t || null;
  }

  /* ---------------- справка по автобусам ---------------- */

  const UNSAFE_KEYS = ['__proto__', 'constructor', 'prototype'];

  /** Запись справки: { model?, tags?, note? } или null, если она пустая. */
  function cleanBus(o) {
    if (!o || typeof o !== 'object') return null;
    const model = typeof o.model === 'string' ? o.model.trim().slice(0, 60) : '';
    const note = typeof o.note === 'string' ? o.note.trim().slice(0, 2000) : '';
    const tags = Array.isArray(o.tags)
      ? [...new Set(o.tags.filter((t) => typeof t === 'string').map((t) => t.trim().slice(0, 30)).filter(Boolean))].slice(0, 20)
      : [];
    if (!model && !note && !tags.length) return null;
    const r = {};
    if (model) r.model = model;
    if (tags.length) r.tags = tags;
    if (note) r.note = note;
    return r;
  }

  /** Справка целиком: { номер: запись }. null — если пришло не то, что ожидалось. */
  function cleanBuses(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    for (const k of Object.keys(raw).slice(0, 500)) {
      const key = cleanStr(k);
      if (!key || UNSAFE_KEYS.includes(key)) continue;
      const b = cleanBus(raw[k]);
      if (b) out[key] = b;
    }
    return out;
  }

  function cleanDay(d) {
    if (!d || typeof d !== 'object') return null;
    const okTimes = typeof d.start === 'string' && TIME_RE.test(d.start) && typeof d.end === 'string' && TIME_RE.test(d.end);
    if (okTimes) {
      const r = { start: d.start, end: d.end, edited: !!d.edited };
      const bus = cleanStr(d.bus), route = cleanStr(d.route);
      if (bus) r.bus = bus;
      if (route) r.route = route;
      if (!r.edited) {
        if (typeof d.minutes === 'number' && isFinite(d.minutes) && d.minutes >= 0 && d.minutes <= MAX_MINUTES) r.minutes = Math.round(d.minutes);
        if (typeof d.sum === 'number' && isFinite(d.sum) && d.sum >= 0) r.sum = d.sum;
      }
      return r;
    }
    if (d.edited) return { edited: true };
    return null;
  }

  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object' || !raw.days || typeof raw.days !== 'object' || Array.isArray(raw.days)) {
      throw new Error('повреждена структура данных');
    }
    const st = fresh();
    const rl = cleanRates(raw.rates) || (okRate(raw.rate) ? [{ from: null, to: null, rate: raw.rate }] : null);
    if (rl) st.rates = rl;
    if (Number.isInteger(raw.garageMin) && raw.garageMin >= 0 && raw.garageMin <= 180) st.garageMin = raw.garageMin;
    st.settingsAt = Number(raw.settingsAt) || 0;
    st.updatedAt = Number(raw.updatedAt) || 0;
    if (raw.hidden && typeof raw.hidden === 'object') {
      for (const k of ['t', 'b', 'r']) {
        if (Array.isArray(raw.hidden[k])) st.hidden[k] = raw.hidden[k].filter((v) => typeof v === 'string').slice(0, 300);
      }
    }
    st.buses = cleanBuses(raw.buses) || {};
    for (const iso of Object.keys(raw.days)) {
      if (!ISO_RE.test(iso)) continue;
      const dt = parseIso(iso);
      if (isNaN(dt.getTime()) || isoFromDate(dt) !== iso || dt.getFullYear() < 2000 || dt.getFullYear() > 2100) continue;
      const c = cleanDay(raw.days[iso]);
      if (c) st.days[iso] = c;
    }
    return st;
  }

  /* ---------------- хранение ---------------- */

  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(S));
    } catch (err) {
      console.error('Не удалось сохранить данные', err);
      if (window.UI) UI.toast('⚠️ Не удалось сохранить: не хватает памяти устройства');
    }
  }

  function commit() {
    S.updatedAt = Date.now();
    persist();
    listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  }

  function onChange(fn) { listeners.push(fn); }

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { /* ignore */ }
    if (!raw) { S = fresh(); return; }
    try {
      S = sanitizeState(JSON.parse(raw));
    } catch (err) {
      console.error('Сохранённые данные повреждены', err);
      try { localStorage.setItem('ws2.corrupt.' + Date.now(), raw); } catch (e) { /* ignore */ }
      const list = listBackups();
      let restored = false;
      for (const b of list) {
        try {
          S = sanitizeState(JSON.parse(localStorage.getItem(b.key)).state);
          restored = true;
          break;
        } catch (e2) { /* пробуем следующий */ }
      }
      if (!restored) S = fresh();
      loadNote = restored
        ? '⚠️ Данные были повреждены — восстановлено из последней резервной копии'
        : '⚠️ Данные были повреждены, копий нет — начато с чистого листа (повреждённый файл сохранён отдельно)';
      persist();
    }
  }

  /* ---------------- резервные копии ---------------- */

  function createBackup(reason) {
    try {
      const key = BACKUP_PREFIX + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
      localStorage.setItem(key, JSON.stringify({ at: new Date().toISOString(), reason: reason || 'авто', state: S }));
      let list = [];
      try { list = JSON.parse(localStorage.getItem(BACKUP_LIST_KEY) || '[]'); } catch (e) { list = []; }
      if (!Array.isArray(list)) list = [];
      list.unshift(key);
      while (list.length > BACKUP_KEEP) localStorage.removeItem(list.pop());
      localStorage.setItem(BACKUP_LIST_KEY, JSON.stringify(list));
      return true;
    } catch (err) {
      console.warn('Не удалось создать резервную копию', err);
      return false;
    }
  }

  function listBackups() {
    let keys = [];
    try { keys = JSON.parse(localStorage.getItem(BACKUP_LIST_KEY) || '[]'); } catch (e) { keys = []; }
    if (!Array.isArray(keys)) keys = [];
    const out = [];
    for (const key of keys) {
      try {
        const b = JSON.parse(localStorage.getItem(key));
        out.push({ key, at: b.at, reason: b.reason, shifts: Object.values(b.state.days || {}).filter((d) => d && d.start).length });
      } catch (e) { /* битую копию пропускаем */ }
    }
    return out;
  }

  function restoreBackup(key) {
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('копия не найдена');
    const st = sanitizeState(JSON.parse(raw).state);
    createBackup('перед восстановлением копии');
    S = st;
    commit();
  }

  /* ---------------- расчёт ---------------- */

  const lineMinutes = (start, end) => {
    const s = timeToMin(start);
    let e = timeToMin(end);
    if (e <= s) e += 1440;
    return e - s;
  };

  // как в исходном приложении: поминутная ставка округляется до копеек, потом умножается на минуты
  const calcSum = (minutes, rate) => round2(round2(rate / 60) * minutes);

  /** Расчёт для произвольных start/end (для предпросмотра в редакторе дня). */
  function calcShift(iso, start, end, now = Date.now()) {
    const minutes = lineMinutes(start, end) + S.garageMin;
    const re = rateEntryFor(iso);
    const base = parseIso(iso);
    const sM = timeToMin(start), eM = timeToMin(end);
    const startDt = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, sM);
    const endDt = new Date(base.getFullYear(), base.getMonth(), base.getDate() + (eM <= sM ? 1 : 0), 0, eM + S.garageMin);
    return {
      minutes, sum: calcSum(minutes, re.rate), rate: re.rate, ratePeriod: periodText(re), rateGap: re.gap, endDt,
      pending: endDt.getTime() > now,
      notStarted: startDt.getTime() > now
    };
  }

  /** Итоги по дню или null, если смены нет. */
  function info(iso, now = Date.now()) {
    const d = S.days[iso];
    if (!d || !d.start || !d.end) return null;
    const c = calcShift(iso, d.start, d.end, now);
    if (!d.edited && typeof d.minutes === 'number') {
      c.minutes = d.minutes;
      c.sum = typeof d.sum === 'number' ? d.sum : calcSum(d.minutes, c.rate);
      c.frozen = true;
    }
    return c;
  }

  function monthStats(y, m, now = Date.now()) {
    const n = new Date(y, m, 0).getDate();
    let minutes = 0, sum = 0, shifts = 0, pendingEnd = null;
    for (let d = 1; d <= n; d++) {
      const iso = isoOf(y, m, d);
      const i = info(iso, now);
      if (!i) continue;
      if (i.pending) {
        if (!pendingEnd || i.endDt < pendingEnd) pendingEnd = i.endDt;
      } else {
        minutes += i.minutes; sum += i.sum; shifts++;
      }
    }
    return { minutes, sum: round2(sum), shifts, pendingEnd };
  }

  /** Завершённые смены (для графиков): [{iso, y, m, wd, start, minutes, sum, bus, route}] по возрастанию даты. */
  function completed(now = Date.now()) {
    const out = [];
    for (const iso of Object.keys(S.days).sort()) {
      const i = info(iso, now);
      if (!i || i.pending) continue;
      const d = S.days[iso];
      const dt = parseIso(iso);
      out.push({ iso, y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate(), wd: weekdayIdx(dt), start: d.start, minutes: i.minutes, sum: i.sum, bus: d.bus || null, route: d.route || null });
    }
    return out;
  }

  /** Меняется только тогда, когда какая-то смена началась или закончилась. */
  function statusKey(now = Date.now()) {
    let waiting = 0, running = 0;
    for (const iso of Object.keys(S.days)) {
      const d = S.days[iso];
      if (!d.start || !d.end) continue;
      const c = calcShift(iso, d.start, d.end, now);
      if (c.notStarted) waiting++; else if (c.pending) running++;
    }
    return waiting + ':' + running;
  }

  /* ---------------- действия ---------------- */

  const getDay = (iso) => S.days[iso] || null;

  /** data = {start,end,bus,route} — смена; data = null — выходной. */
  function setDay(iso, data) {
    if (data && data.start && data.end) {
      const r = { start: data.start, end: data.end, edited: true };
      const bus = cleanStr(data.bus), route = cleanStr(data.route);
      if (bus) r.bus = bus;
      if (route) r.route = route;
      const old = S.days[iso];
      if (old && !old.edited && old.start === r.start && old.end === r.end) {   // время не менялось — суммы из файла сохраняем
        r.edited = false;
        if (old.minutes !== undefined) r.minutes = old.minutes;
        if (old.sum !== undefined) r.sum = old.sum;
      }
      S.days[iso] = r;
      unhide('t', r.start + '|' + r.end); unhide('b', r.bus); unhide('r', r.route);
    } else {
      S.days[iso] = { edited: true };
    }
    commit();
  }

  function setGarage(garageMin) {
    if (!(Number.isInteger(garageMin) && garageMin >= 0 && garageMin <= 180)) throw new Error('довоз: от 0 до 180 минут');
    if (garageMin === S.garageMin) return false;
    S.garageMin = garageMin; S.settingsAt = Date.now();
    commit();
    return true;
  }

  /**
   * Добавить (index = null) или изменить ставку. Пересекающиеся периоды других ставок автоматически
   * укорачиваются; если новая запись полностью перекрывает другую — ошибка. Возвращает true, если что-то укорочено.
   */
  function saveRate(index, entry) {
    const e = cleanRates([entry]);
    if (!e) throw new Error('проверьте ставку и даты (начало не позже конца)');
    const N = e[0];
    const rest = S.rates.filter((_, i) => i !== index).map((r) => Object.assign({}, r));
    if (index == null && S.rates.length >= MAX_RATES) throw new Error('слишком много ставок');
    const na = lo(N), nb = hi(N);
    let trimmed = false;
    const kept = [];
    for (const O of rest) {
      const oa = lo(O), ob = hi(O);
      if ((na > oa ? na : oa) > (nb < ob ? nb : ob)) { kept.push(O); continue; }   // не пересекаются
      if (oa < na && ob > nb) {                                                   // новая ставка «внутри» старой — делим старую на две части
        kept.push({ from: addDays(N.to, 1), to: O.to, rate: O.rate });
        O.to = addDays(N.from, -1);
        trimmed = true; kept.push(O);
        continue;
      }
      if (oa >= na && ob <= nb) throw new Error(`период полностью перекрывает ставку ${fmtNum(O.rate)} (${periodText(O)}) — удалите её или сузьте период`);
      if (oa < na) O.to = addDays(N.from, -1); else O.from = addDays(N.to, 1);
      trimmed = true;
      kept.push(O);
    }
    kept.push(N);
    S.rates = sortRates(kept);
    S.settingsAt = Date.now();
    commit();
    return trimmed;
  }

  function deleteRate(index) {
    if (S.rates.length <= 1) throw new Error('нужна хотя бы одна ставка');
    if (!S.rates[index]) return;
    S.rates.splice(index, 1);
    S.settingsAt = Date.now();
    commit();
  }

  /** Все смены, загруженные из файлов с замороженными суммами, пересчитать по текущим ставкам. */
  function recalcFrozen() {
    createBackup('перед пересчётом по ставкам');
    let n = 0;
    for (const iso of Object.keys(S.days)) {
      const d = S.days[iso];
      if (d.start && !d.edited) { d.edited = true; delete d.minutes; delete d.sum; n++; }
    }
    if (n) commit();
    return n;
  }

  const frozenCount = () => Object.values(S.days).filter((d) => d.start && !d.edited).length;

  function clearAll() {
    createBackup('перед полной очисткой');
    S = Object.assign(fresh(), { rates: S.rates, garageMin: S.garageMin, settingsAt: S.settingsAt, hidden: S.hidden, buses: S.buses });
    commit();
  }

  /** Полная замена данных (импорт, загрузка из облака). parsed = результат fromLegacy(). */
  function replaceAll(parsed, reason) {
    createBackup(reason || 'перед заменой данных');
    S.days = parsed.days;
    if (parsed.rates) S.rates = parsed.rates;
    else if (parsed.rate != null && S.rates.length === 1 && !S.rates[0].from && !S.rates[0].to) S.rates = [{ from: null, to: null, rate: parsed.rate }];
    if (parsed.garageMin != null) S.garageMin = parsed.garageMin;
    if (parsed.buses) S.buses = parsed.buses;
    S.settingsAt = parsed.settingsAt || S.settingsAt;
    commit();
  }

  /** Импорт «с объединением»: дни из файла перекрывают совпадающие даты, остальное не трогаем. */
  function mergeIn(days, reason, buses) {
    createBackup(reason || 'перед объединением данных');
    Object.assign(S.days, days);
    if (buses) for (const k of Object.keys(buses)) if (!S.buses[k]) S.buses[k] = buses[k];   // свою справку при слиянии не затираем
    commit();
  }

  /* ---------------- серия смен по образцу ---------------- */

  const MAX_RANGE_DAYS = 366;

  /**
   * Что создаст серия — без изменений данных (для предпросмотра).
   * o = { from, to, weekdays:[0..6, Пн=0], start, end, overwrite }
   * Возвращает { dates:[iso], skipped, error }.
   */
  function planPattern(o) {
    const out = { dates: [], skipped: 0, error: null };
    if (!o || !okIso(o.from) || !okIso(o.to)) { out.error = 'Укажите даты начала и конца периода'; return out; }
    if (o.from > o.to) { out.error = 'Начало периода позже его конца'; return out; }
    const span = Math.round((parseIso(o.to) - parseIso(o.from)) / 86400000) + 1;
    if (span > MAX_RANGE_DAYS) { out.error = `Период слишком длинный: не больше ${MAX_RANGE_DAYS} дней за раз`; return out; }
    if (!Array.isArray(o.weekdays) || !o.weekdays.length) { out.error = 'Выберите хотя бы один день недели'; return out; }
    if (!o.start || !o.end || !TIME_RE.test(o.start) || !TIME_RE.test(o.end)) { out.error = 'Укажите время начала и конца смены'; return out; }
    if (o.start === o.end) { out.error = 'Начало и конец смены совпадают'; return out; }
    let iso = o.from;
    for (let i = 0; i < span; i++) {
      if (o.weekdays.includes(weekdayIdx(parseIso(iso)))) {
        if (!o.overwrite && S.days[iso]) out.skipped++;
        else out.dates.push(iso);
      }
      iso = addDays(iso, 1);
    }
    return out;
  }

  /** Создаёт смены по образцу. Перед этим делает резервную копию. Возвращает { created, skipped }. */
  function applyPattern(o) {
    const plan = planPattern(o);
    if (plan.error) throw new Error(plan.error);
    if (!plan.dates.length) return { created: 0, skipped: plan.skipped };
    createBackup('перед серией смен');
    const bus = cleanStr(o.bus), route = cleanStr(o.route);
    for (const iso of plan.dates) {
      const r = { start: o.start, end: o.end, edited: true };
      if (bus) r.bus = bus;
      if (route) r.route = route;
      S.days[iso] = r;
    }
    unhide('t', o.start + '|' + o.end); unhide('b', bus); unhide('r', route);
    commit();
    return { created: plan.dates.length, skipped: plan.skipped };
  }

  /* ---------------- справка по автобусам: действия ---------------- */

  const busKey = (v) => { const k = cleanStr(v); return k && !UNSAFE_KEYS.includes(k) ? k : null; };
  const getBus = (num) => { const k = busKey(num); return k && Object.prototype.hasOwnProperty.call(S.buses, k) ? S.buses[k] : null; };

  /** Сохранить справку. Пустая запись удаляет автобус из справки. Возвращает true, если запись осталась. */
  function setBus(num, data) {
    const k = busKey(num);
    if (!k) throw new Error('укажите номер автобуса');
    const c = cleanBus(data);
    if (c) S.buses[k] = c; else delete S.buses[k];
    S.settingsAt = Date.now();
    commit();
    return !!c;
  }
  function deleteBus(num) {
    const k = busKey(num);
    if (k && getBus(k)) { delete S.buses[k]; S.settingsAt = Date.now(); commit(); }
  }

  /** Все автобусы: из справки и из смен. [{num, used, entry}] в «человеческом» порядке номеров. */
  function allBuses() {
    const map = new Map();
    for (const k of Object.keys(S.buses)) map.set(k, { num: k, used: 0, entry: S.buses[k] });
    for (const iso of Object.keys(S.days)) {
      const d = S.days[iso];
      if (!d.start || !d.bus) continue;
      const e = map.get(d.bus) || { num: d.bus, used: 0, entry: null };
      e.used++;
      map.set(d.bus, e);
    }
    return [...map.values()].sort((a, b) => a.num.localeCompare(b.num, 'ru', { numeric: true }));
  }

  /** Все пометки, которые уже встречаются в справке (чтобы переиспользовать свои). */
  function knownTags() {
    const set = new Set();
    for (const k of Object.keys(S.buses)) (S.buses[k].tags || []).forEach((t) => set.add(t));
    return [...set];
  }

  /* ---------------- подсказки ---------------- */

  function recent(fn, limit, kind) {
    const hidden = new Set(S.hidden[kind] || []);
    const map = new Map();
    for (const iso of Object.keys(S.days)) {
      const d = S.days[iso];
      const val = fn(d);
      if (!val || hidden.has(val)) continue;
      const e = map.get(val) || { val, count: 0, last: '' };
      e.count++;
      if (iso > e.last) e.last = iso;
      map.set(val, e);
    }
    return [...map.values()].sort((a, b) => (b.last < a.last ? -1 : b.last > a.last ? 1 : b.count - a.count)).slice(0, limit);
  }

  const recentTimes = (limit = SUGGEST_LIMIT) => recent((d) => (d.start && d.end ? d.start + '|' + d.end : null), limit, 't')
    .map((e) => { const [start, end] = e.val.split('|'); return { start, end, count: e.count }; });
  const recentBuses = (limit = SUGGEST_LIMIT) => recent((d) => d.bus || null, limit, 'b').map((e) => e.val);
  const recentRoutes = (limit = SUGGEST_LIMIT) => recent((d) => d.route || null, limit, 'r').map((e) => e.val);

  /** Убрать значение из подсказок (kind: 't' — время смены 'ЧЧ:ММ|ЧЧ:ММ', 'b' — автобус, 'r' — маршрут). */
  function hideSuggestion(kind, val) {
    if (!S.hidden[kind].includes(val)) { S.hidden[kind].push(val); commit(); }
  }
  function unhide(kind, val) {
    if (!val) return;
    const i = S.hidden[kind].indexOf(val);
    if (i >= 0) S.hidden[kind].splice(i, 1);
  }

  /* ---------------- совместимость с форматом исходного приложения ---------------- */

  function betterDay(a, b) {
    const sa = !!a.start, sb = !!b.start;
    if (sa !== sb) return sa ? a : b;
    if (!!a.edited !== !!b.edited) return a.edited ? a : b;
    return a;
  }

  /** Разбор файла (JSON старого или нового приложения) → { days, rate, garageMin, settingsAt, skipped }. */
  function fromLegacy(obj) {
    if (!obj || typeof obj !== 'object' || !obj.months || typeof obj.months !== 'object' || Array.isArray(obj.months)) {
      throw new Error('в файле нет данных графика (поле months)');
    }
    const days = {};
    let skipped = 0;
    for (const key of Object.keys(obj.months)) {
      const m = obj.months[key];
      if (!m || !Array.isArray(m.days)) { skipped++; continue; }
      for (const d of m.days) {
        if (!d || typeof d !== 'object') { skipped++; continue; }
        const iso = ruToIso(d.date);
        if (!iso) { skipped++; continue; }
        const c = cleanDay(d);
        if (!c) {
          if (d.start || d.end) skipped++;      // «битая» смена; пустые дни — не ошибка
          continue;
        }
        days[iso] = days[iso] ? betterDay(days[iso], c) : c;   // дубли даты схлопываем
      }
    }
    const out = { days, skipped, rate: null, rates: cleanRates(obj.rates), buses: cleanBuses(obj.buses), garageMin: null, settingsAt: Number(obj.settingsAt) || 0 };
    if (okRate(obj.rate)) out.rate = obj.rate;
    if (Number.isInteger(obj.garageMin) && obj.garageMin >= 0 && obj.garageMin <= 180) out.garageMin = obj.garageMin;
    return out;
  }


  /* ---------------- импорт CSV ---------------- */

  function parseCsvRows(text) {
    const first = text.split(/\r?\n/, 1)[0] || '';
    const delim = first.split(';').length >= first.split(',').length ? ';' : ',';
    const rows = [];
    let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.some((v) => v.trim() !== '')) rows.push(row);
        row = [];
      } else cur += c;
    }
    row.push(cur);
    if (row.some((v) => v.trim() !== '')) rows.push(row);
    return rows;
  }

  const normTime = (v) => {
    const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(v || '');
    if (!m) return null;
    const t = pad2(+m[1]) + ':' + m[2];
    return TIME_RE.test(t) ? t : null;
  };

  function csvMinutes(minCol, durCol) {
    const n = parseInt(String(minCol || '').trim(), 10);
    if (Number.isFinite(n) && n > 0 && n <= MAX_MINUTES) return n;
    const d = String(durCol || '');
    const h = /(\d+)\s*ч/i.exec(d), m = /(\d+)\s*м/i.exec(d);
    if (h || m) return (h ? +h[1] : 0) * 60 + (m ? +m[1] : 0);
    const hm = /^\s*(\d+):(\d{2})\s*$/.exec(d);
    return hm ? +hm[1] * 60 + +hm[2] : null;
  }

  /** CSV, сохранённый прежним веб-приложением или этим (разделитель «;», дата ДД.ММ.ГГГГ). */
  function fromCsv(text) {
    const rows = parseCsvRows(text.replace(/^\uFEFF/, ''));
    if (rows.length < 2) throw new Error('в CSV нет строк с данными');
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const find = (re, fallback) => { const i = head.findIndex((h) => re.test(h)); return i >= 0 ? i : fallback; };
    const col = {
      date: find(/^дата/, 2), start: find(/^начало/, 4), end: find(/^конец/, 5),
      dur: find(/^длительность/, 6), min: find(/^минут/, -1), sum: find(/^сумма/, 7),
      bus: find(/^автобус/, 9), route: find(/^маршрут/, 10)
    };
    // у прежнего файла «Минут» нет, а «Автобус/Маршрут» стоят на 8–9 местах
    if (!head.some((h) => /^автобус/.test(h)) && rows[0].length === 10) { col.bus = 8; col.route = 9; col.sum = 7; }
    const get = (r, i) => (i >= 0 && i < r.length ? r[i] : '');
    const days = {};
    let skipped = 0;
    for (const r of rows.slice(1)) {
      const dateStr = get(r, col.date).trim();
      let iso = ruToIso(dateStr);
      if (!iso && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) iso = dateStr;
      if (!iso) { skipped++; continue; }
      const start = normTime(get(r, col.start)), end = normTime(get(r, col.end));
      if (!start || !end) continue;                 // день без смены
      const rec = { start, end, edited: false };
      const bus = cleanStr(get(r, col.bus)), route = cleanStr(get(r, col.route));
      if (bus) rec.bus = bus;
      if (route) rec.route = route;
      const minutes = csvMinutes(get(r, col.min), get(r, col.dur));
      const sum = parseFloat(String(get(r, col.sum)).replace(/[\s\u00a0]/g, '').replace(',', '.'));
      if (minutes != null) rec.minutes = minutes;
      if (Number.isFinite(sum) && sum >= 0 && minutes != null) rec.sum = sum;
      days[iso] = rec;
    }
    if (!Object.keys(days).length) throw new Error('в CSV не найдено смен (нужны колонки «Дата», «Начало», «Конец»)');
    return { days, skipped, rate: null, rates: null, buses: null, garageMin: null, settingsAt: 0 };
  }

  /** Данные в формате, который читает и это приложение, и исходное веб-приложение. */
  function toLegacy(daysMap = S.days) {
    const monthIds = [...new Set(Object.keys(daysMap).map((iso) => iso.slice(0, 7)))].sort();
    const used = new Set();
    const months = {};
    const order = [];
    const savedDays = S.days;
    S.days = daysMap;               // info() читает S.days
    try {
      for (const id of monthIds) {
        const [y, m] = id.split('-').map(Number);
        const label = MONTHS_NOM[m - 1];
        let key = label, n = 2;
        if (used.has(key)) {
          const withYear = `${label} '${String(y).slice(2)}`;
          key = withYear;
          while (used.has(key)) key = `${withYear} (${n++})`;
        }
        used.add(key);
        const count = new Date(y, m, 0).getDate();
        const days = [];
        let totalMin = 0, totalSum = 0;
        for (let d = 1; d <= count; d++) {
          const iso = isoOf(y, m, d);
          const rec = {
            date: isoToRu(iso), weekday: WEEKDAYS_FULL[weekdayIdx(new Date(y, m - 1, d))],
            start: null, end: null, minutes: null, hours: null, sum: null, edited: false
          };
          const dd = daysMap[iso];
          if (dd) {
            rec.edited = !!dd.edited;
            if (dd.start) {
              const i = info(iso);
              rec.start = dd.start; rec.end = dd.end;
              rec.minutes = i.minutes; rec.hours = minutesToHM(i.minutes); rec.sum = i.sum;
              if (dd.bus) rec.bus = dd.bus;
              if (dd.route) rec.route = dd.route;
              if (!i.pending) { totalMin += i.minutes; totalSum += i.sum; }
            }
          }
          days.push(rec);
        }
        months[key] = { year: y, month: m, label, days, total_minutes: totalMin, total_sum: round2(totalSum) };
        order.push(key);
      }
    } finally {
      S.days = savedDays;
    }
    return {
      schemaVersion: 2, app: 'shift-schedule', exportedAt: new Date().toISOString(),
      rate: currentRate(), rates: S.rates, buses: S.buses, garageMin: S.garageMin, settingsAt: S.settingsAt, updatedAt: S.updatedAt,
      currentKey: null, order, months
    };
  }

  function toCsv() {
    const rows = [['Месяц', 'Год', 'Дата', 'День недели', 'Начало', 'Конец', 'Длительность', 'Минут', 'Сумма, дин.', 'Автобус', 'Маршрут', 'Ставка, дин./ч']];
    for (const iso of Object.keys(S.days).sort()) {
      const d = S.days[iso];
      if (!d.start) continue;
      const i = info(iso);
      const dt = parseIso(iso);
      rows.push([
        MONTHS_NOM[dt.getMonth()], dt.getFullYear(), isoToRu(iso), WEEKDAYS_FULL[weekdayIdx(dt)],
        d.start, d.end, minutesToHM(i.minutes), i.minutes, String(i.sum).replace('.', ','), d.bus || '', d.route || '', i.frozen ? '' : i.rate
      ]);
    }
    const csv = rows.map((r) => r.map((v) => {
      const s = String(v == null ? '' : v);
      return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(';')).join('\r\n');
    return '\uFEFF' + csv;
  }

  return {
    load, onChange, commit,
    get state() { return S; },
    get loadNote() { const n = loadNote; loadNote = null; return n; },
    getDay, setDay, setGarage, saveRate, deleteRate, recalcFrozen, frozenCount, clearAll, replaceAll, mergeIn,
    planPattern, applyPattern, getBus, setBus, deleteBus, allBuses, knownTags,
    rateEntryFor, rateFor, currentRate, ratesInMonth, periodText,
    info, calcShift, monthStats, statusKey, completed,
    recentTimes, recentBuses, recentRoutes, hideSuggestion,
    createBackup, listBackups, restoreBackup,
    fromLegacy, fromCsv, toLegacy, toCsv,
    countShifts: () => Object.values(S.days).filter((d) => d.start).length,
    hasData: () => Object.values(S.days).some((d) => d.start)
  };
})();
