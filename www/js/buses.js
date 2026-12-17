/* buses.js — справка по автобусам: модель, пометки-особенности и свободные заметки.
 *
 * Номер автобуса в справке — тот же текст, что вводится в смене («52»), поэтому справка
 * автоматически подтягивается в редакторе дня, в серии смен и в подробностях на графиках.
 * В списке видны ВСЕ автобусы: и те, что уже есть в справке, и те, что встречаются в сменах.
 */
'use strict';

const Buses = (() => {
  const PRESET = ['Кондиционер', 'Низкий пол', 'Сочленённый', 'Аппарель', 'Автомат КПП', 'Механика КПП', 'Видеокамеры', 'Есть неисправности'];
  const esc = escapeHtml;

  const tagsHtml = (tags) => (tags && tags.length
    ? `<div class="btags">${tags.map((t) => `<span class="btag">${esc(t)}</span>`).join('')}</div>` : '');

  /** Короткая строка справки (для редактора дня и серии смен): особенности + кнопка «Изменить/Добавить». */
  function miniHtml(num) {
    const e = Model.getBus(num);
    if (!e) {
      return `<span class="bm-t">Справки по № ${esc(num)} нет</span><button type="button" class="bm-b" data-bus-edit="${esc(num)}">Добавить</button>`;
    }
    const head = `<b>№ ${esc(num)}</b>${e.model ? ' · ' + esc(e.model) : ''}`;
    const note = e.note ? `<div class="bm-n">${esc(e.note)}</div>` : '';
    return `<div class="bm-row"><span class="bm-t">${head}</span><button type="button" class="bm-b" data-bus-edit="${esc(num)}">Изменить</button></div>${tagsHtml(e.tags)}${note}`;
  }

  /** Блок справки для окна подробностей на графиках. */
  function refBlock(num) {
    const e = Model.getBus(num);
    const inner = e
      ? `${e.model ? `<div class="bref-model">${esc(e.model)}</div>` : ''}${tagsHtml(e.tags)}${e.note ? `<div class="bref-note">${esc(e.note)}</div>` : ''}`
      : '<div class="dim">Особенности этого автобуса пока не записаны.</div>';
    return `<div class="bref"><div class="bref-h"><b>Справка · № ${esc(num)}</b>` +
      `<button type="button" class="btn ghost small" data-bus-edit="${esc(num)}">${e ? 'Изменить' : 'Добавить'}</button></div>${inner}</div>`;
  }

  /* ---------------- редактирование одной записи ---------------- */

  /** num = null — новый автобус (номер вводится в окне). onSaved вызывается после сохранения/удаления. */
  function edit(num, onSaved) {
    const isNew = !num;
    const cur = (num && Model.getBus(num)) || {};
    const selected = new Set(cur.tags || []);
    const custom = new Set([...Model.knownTags(), ...selected].filter((t) => !PRESET.includes(t)));

    const body = document.createElement('div');
    body.innerHTML = `
      ${isNew ? '<div class="field"><label for="bNum">Номер автобуса</label><input id="bNum" type="text" maxlength="40" placeholder="напр. 52" autocomplete="off"></div>' : ''}
      <div class="field" ${isNew ? 'style="margin-top:12px"' : ''}><label for="bModel">Модель / название</label>
        <input id="bModel" type="text" maxlength="60" placeholder="напр. МАЗ 203, Ikarus 280" autocomplete="off" value="${esc(cur.model || '')}"></div>
      <div class="chips-label">Особенности</div>
      <div class="chips wrap" id="bTags"></div>
      <div class="row tag-add">
        <div class="field"><input id="bTagNew" type="text" maxlength="30" placeholder="Своя пометка" aria-label="Своя пометка" autocomplete="off"></div>
        <button type="button" class="btn ghost small" id="bTagAdd" aria-label="Добавить пометку">${Icons.plus}</button>
      </div>
      <div class="field" style="margin-top:12px"><label for="bNote">Заметки</label>
        <textarea id="bNote" maxlength="2000" rows="5" placeholder="Что важно помнить: тормоза, двери, печка, где что включается…">${esc(cur.note || '')}</textarea></div>
      ${!isNew && Model.getBus(num) ? `<button type="button" class="btn ghost small danger-text" id="bDel" style="margin-top:14px;width:100%">${Icons.trash}<span>Убрать из справки</span></button>` : ''}`;

    const q = (id) => body.querySelector('#' + id);

    function drawTags() {
      const all = [...PRESET, ...custom];
      q('bTags').innerHTML = all.map((t) =>
        `<button type="button" class="tgl${selected.has(t) ? ' on' : ''}" data-tag="${esc(t)}" aria-pressed="${selected.has(t)}">${esc(t)}</button>`).join('');
    }
    drawTags();

    function addCustom() {
      const v = q('bTagNew').value.trim().slice(0, 30);
      if (!v) return;
      if (!PRESET.includes(v)) custom.add(v);
      selected.add(v);
      q('bTagNew').value = '';
      drawTags();
    }

    body.addEventListener('click', (e) => {
      const t = e.target.closest('[data-tag]');
      if (t) {
        const v = t.dataset.tag;
        if (selected.has(v)) selected.delete(v); else selected.add(v);
        drawTags();
        return;
      }
      if (e.target.closest('#bTagAdd')) addCustom();
    });
    q('bTagNew').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } });

    const sh = UI.sheet({
      title: isNew ? 'Новый автобус' : `Автобус № ${num}`,
      subtitle: isNew ? 'Номер должен совпадать с тем, что вы вводите в смене' : 'Справка для себя — особенности и заметки',
      body,
      actions: [
        { label: 'Отмена', kind: 'ghost' },
        {
          label: 'Сохранить', kind: 'primary',
          onClick: () => {
            let key = num;
            if (isNew) {
              key = q('bNum').value.trim();
              if (!key) { UI.toast('Укажите номер автобуса'); return false; }
              if (Model.getBus(key)) { UI.toast(`№ ${key} уже есть в справке — откройте его из списка`, 3600); return false; }
            }
            if (q('bTagNew').value.trim()) addCustom();
            const data = { model: q('bModel').value, tags: [...selected], note: q('bNote').value };
            try {
              const kept = Model.setBus(key, data);
              if (!kept && isNew) { UI.toast('Заполните хотя бы одно поле'); return false; }
              UI.toast(kept ? 'Справка сохранена' : 'Справка очищена');
            } catch (err) { UI.toast('⚠️ ' + err.message); return false; }
            if (onSaved) onSaved(key);
          }
        }
      ]
    });

    const del = q('bDel');
    if (del) {
      del.addEventListener('click', async () => {
        const ok = await UI.confirm({ title: `Убрать № ${num} из справки?`, text: 'Особенности и заметки будут удалены. Смены с этим автобусом останутся.', ok: 'Убрать', danger: true });
        if (!ok) return;
        Model.deleteBus(num);
        sh.close();
        UI.toast('Убрано из справки');
        if (onSaved) onSaved(num);
      });
    }
  }

  /* ---------------- список справки ---------------- */

  function open() {
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="field"><input id="bsSearch" type="search" placeholder="Поиск: номер, модель, особенность" aria-label="Поиск по справке" autocomplete="off" enterkeyhint="search"></div>
      <div class="bs-count hint" id="bsCount"></div>
      <div class="bs-list" id="bsList"></div>`;
    const q = (id) => body.querySelector('#' + id);

    function draw() {
      const needle = q('bsSearch').value.trim().toLowerCase();
      const all = Model.allBuses();
      const list = all.filter((b) => {
        if (!needle) return true;
        const e = b.entry || {};
        return (b.num + ' ' + (e.model || '') + ' ' + (e.tags || []).join(' ') + ' ' + (e.note || '')).toLowerCase().includes(needle);
      });
      const filled = all.filter((b) => b.entry).length;
      q('bsCount').textContent = all.length
        ? `Всего автобусов: ${all.length} · со справкой: ${filled}`
        : '';
      if (!all.length) {
        q('bsList').innerHTML = '<div class="empty-note">Справка пока пуста.<br>Номера из ваших смен появятся здесь сами, а ещё можно добавить автобус вручную.</div>';
        return;
      }
      if (!list.length) { q('bsList').innerHTML = '<div class="empty-note">Ничего не найдено</div>'; return; }
      q('bsList').innerHTML = list.map((b) => {
        const e = b.entry;
        const used = b.used ? `${b.used} ${pluralRu(b.used, ['смена', 'смены', 'смен'])}` : 'не было смен';
        return `<button type="button" class="bus-item${e ? '' : ' blank'}" data-num="${esc(b.num)}">` +
          `<span class="bi-n">${esc(b.num)}</span>` +
          `<span class="bi-tx"><b>${e && e.model ? esc(e.model) : (e ? 'Без названия' : 'Справка не заполнена')}</b>` +
          `${e ? tagsHtml(e.tags) : ''}${e && e.note ? `<em>${esc(e.note)}</em>` : ''}</span>` +
          `<span class="bi-c">${used}</span></button>`;
      }).join('');
    }
    draw();
    q('bsSearch').addEventListener('input', draw);
    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-num]');
      if (b) edit(b.dataset.num, draw);
    });

    UI.sheet({
      title: 'Справка по автобусам',
      subtitle: 'Особенности и заметки по каждому автобусу',
      body,
      actions: [
        { label: 'Закрыть', kind: 'ghost' },
        { label: 'Добавить', kind: 'primary', keepOpen: true, onClick: () => edit(null, draw) }
      ]
    });
  }

  function init() {
    const b = $('busesBtn');
    if (b) b.addEventListener('click', open);
  }

  return { init, open, edit, miniHtml, refBlock };
})();
