/* main.js — тема, акцент, запуск приложения. */
'use strict';

const Theme = (() => {
  const K_THEME = 'ws2.theme', K_ACCENT = 'ws2.accent', K_ANIM = 'ws2.anim';
  const ACCENTS = [
    { id: 'teal',   name: 'Бирюзовый',  dark: { a: '#26d9c4', ink: '#00201c' }, light: { a: '#0e8a7c', ink: '#ffffff' }, a2: ['#6aa8ff', '#2c63c4'] },
    { id: 'blue',   name: 'Синий',      dark: { a: '#6fb0ff', ink: '#001a38' }, light: { a: '#2563c9', ink: '#ffffff' }, a2: ['#9b8cff', '#6a4bd6'] },
    { id: 'violet', name: 'Фиолетовый', dark: { a: '#b39bff', ink: '#1a0a45' }, light: { a: '#6a4bd6', ink: '#ffffff' }, a2: ['#ff8fc1', '#c93a6b'] },
    { id: 'amber',  name: 'Янтарный',   dark: { a: '#ffbf5e', ink: '#2b1700' }, light: { a: '#b86a00', ink: '#ffffff' }, a2: ['#ff7a59', '#c24a3a'] },
    { id: 'rose',   name: 'Розовый',    dark: { a: '#ff7fa8', ink: '#3a0016' }, light: { a: '#c93a6b', ink: '#ffffff' }, a2: ['#ffb36b', '#a85d00'] },
    { id: 'green',  name: 'Зелёный',    dark: { a: '#6ee08a', ink: '#00240d' }, light: { a: '#1e8a4a', ink: '#ffffff' }, a2: ['#3fd4d0', '#0e8a7c'] }
  ];
  const get = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };

  let pref = get(K_THEME, 'auto');
  let accent = get(K_ACCENT, 'teal');
  if (!ACCENTS.some((a) => a.id === accent)) accent = 'teal';
  let anim = get(K_ANIM, 'on') !== 'off';
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function apply() {
    const light = pref === 'light' || (pref === 'auto' && mq && mq.matches);
    const root = document.documentElement;
    root.dataset.theme = light ? 'light' : 'dark';
    root.dataset.anim = anim ? 'on' : 'off';
    const a = ACCENTS.find((x) => x.id === accent);
    const c = light ? a.light : a.dark;
    root.style.setProperty('--accent', c.a);
    root.style.setProperty('--accent-ink', c.ink);
    root.style.setProperty('--accent2', light ? a.a2[1] : a.a2[0]);
    Native.setBarStyle(!light);
  }
  function set(p) { pref = p; put(K_THEME, p); apply(); }
  function setAccent(id) { if (ACCENTS.some((a) => a.id === id)) { accent = id; put(K_ACCENT, id); apply(); } }
  function setAnim(on) { anim = !!on; put(K_ANIM, anim ? 'on' : 'off'); apply(); }

  if (mq && mq.addEventListener) mq.addEventListener('change', () => { if (pref === 'auto') apply(); });
  return { apply, set, setAccent, setAnim, ACCENTS, get pref() { return pref; }, get accent() { return accent; }, get anim() { return anim; } };
})();

(function boot() {
  Theme.apply();
  Model.load();
  Calendar.init();
  Charts.init();
  Bulk.init();
  Buses.init();
  Settings.init();
  Tabs.init();

  Model.onChange(() => { Calendar.render(); Settings.render(); });   // Calendar.render сам обновляет графики
  Calendar.onViewChange(() => Charts.render());
  Calendar.render(0);

  // кнопка «Назад»: закрыть шторку → на вкладку «Расписание» → к текущему месяцу → выйти
  Native.onBack(() => {
    if (UI.back()) return;
    if (Tabs.index !== 0) { Tabs.go(0); return; }
    if (!Calendar.isCurrentMonth()) { Calendar.today(); return; }
    Native.exitApp();
  });

  const refresh = () => { Calendar.render(); Settings.render(); };
  // возврат в приложение: перерисовать (мог смениться день/идущая смена)
  Native.onResume(refresh);

  // раз в минуту: смена закончилась или наступил новый день → перерисовать
  let hadPending = Model.hasPending();
  let lastDay = isoFromDate(new Date());
  setInterval(() => {
    const p = Model.hasPending();
    const day = isoFromDate(new Date());
    if (p || hadPending || day !== lastDay) { lastDay = day; refresh(); }
    hadPending = p;
  }, 60000);

  const note = Model.loadNote;
  if (note) setTimeout(() => UI.toast(note, 5000), 400);
})();
