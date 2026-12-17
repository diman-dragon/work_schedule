/* tabs.js — три вкладки (Расписание · Графики · Настройки), листаются свайпом, нижняя панель, шапка. */
'use strict';

const Tabs = (() => {
  const META = [
    { title: 'Расписание', sub: 'Смены и заработок по дням' },
    { title: 'Графики', sub: 'Заработок по месяцам, автобусы и маршруты' },
    { title: 'Настройки', sub: 'Внешний вид, данные и ставки' }
  ];
  let index = 0;
  let pager, bar, hero;

  const behavior = () => (animOff() ? 'auto' : 'smooth');

  function go(i, instant) {
    i = Math.max(0, Math.min(META.length - 1, i));
    pager.scrollTo({ left: i * pager.clientWidth, behavior: instant ? 'auto' : behavior() });
    if (animOff() || instant) setIndex(i);
  }

  function setIndex(i) {
    if (i === index && hero.dataset.ready) return;
    const prev = index;
    index = i;
    hero.dataset.ready = '1';
    bar.querySelectorAll('.tab').forEach((t, k) => {
      t.classList.toggle('on', k === i);
      t.setAttribute('aria-current', k === i ? 'page' : 'false');
    });
    pager.querySelectorAll('.page').forEach((p, k) => { if (k === i) p.removeAttribute('inert'); else p.setAttribute('inert', ''); });
    const t = $('heroTitle'), s = $('heroSub');
    if (prev !== i || !t.textContent) {
      t.classList.remove('swap'); s.classList.remove('swap'); void t.offsetWidth;
      t.textContent = META[i].title; s.textContent = META[i].sub;
      t.classList.add('swap'); s.classList.add('swap');
    }
    updateToday();
    onPageScroll();
    Charts.setActive(i === 1);
  }

  function updateToday() {
    $('todayBtn').hidden = !(index === 0 && !Calendar.isCurrentMonth());
  }

  function onPagerScroll() {
    const w = pager.clientWidth || 1;
    const p = pager.scrollLeft / w;
    bar.style.setProperty('--p', Math.max(0, Math.min(META.length - 1, p)).toFixed(4));
    const i = Math.round(p);
    if (i !== index) setIndex(i);
  }

  function onPageScroll() {
    const page = pager.children[index];
    const top = index === 2 ? Settings.activeScrollTop() : (page ? page.scrollTop : 0);
    hero.classList.toggle('compact', top > 14);
  }

  function init() {
    pager = $('pager'); bar = $('tabbar'); hero = $('hero');
    bar.querySelectorAll('.ti').forEach((el) => { el.innerHTML = Icons[el.dataset.ic]; });
    $('brandLogo').innerHTML = Icons.logo('hd');

    let ticking = false, settle = 0, away = false;
    pager.addEventListener('scroll', () => {
      // когда листание остановилось на «Расписании» после другой вкладки — перерисовать сетку
      clearTimeout(settle);
      settle = setTimeout(() => {
        const i = Math.round(pager.scrollLeft / (pager.clientWidth || 1));
        if (i === 0 && away) Calendar.repaint();
        away = i !== 0;
      }, 160);
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { ticking = false; onPagerScroll(); });
    }, { passive: true });
    [...pager.children].forEach((p) => p.addEventListener('scroll', onPageScroll, { passive: true }));
    $('spager').addEventListener('scroll', onPageScroll, { passive: true, capture: true });   // подэкраны настроек

    bar.addEventListener('click', (e) => {
      const t = e.target.closest('.tab');
      if (t) go(Number(t.dataset.tab));
    });
    window.addEventListener('resize', () => { pager.scrollLeft = index * pager.clientWidth; });

    Calendar.onViewChange(updateToday);
    setIndex(0);
    $('heroTitle').textContent = META[0].title; $('heroSub').textContent = META[0].sub;
  }

  return { init, go, get index() { return index; } };
})();
