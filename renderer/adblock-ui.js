/**
 * FARON AdBlock — интерфейс.
 * Самодостаточный модуль: сам добавляет кнопку-щит в тулбар и модальное окно,
 * переиспользуя классы и CSS-переменные основного UI. ui.js не трогает.
 * Подключается в index.html после ui.js. Если main-процесс ещё не пропатчен
 * (нет window.electron.adblock), модуль молча ничего не делает.
 */
(() => {
  'use strict';

  const api = window.electron?.adblock;
  const tabsApi = window.electron?.tabs;
  if (!api || !tabsApi) return;

  /* ---------------- стили ---------------- */

  const style = document.createElement('style');
  style.textContent = `
    #adblock-shield { position: relative; display: inline-flex; align-items: center; justify-content: center; }
    #adblock-shield.off { opacity: .45; }
    #adblock-shield .adblock-count {
      position: absolute; top: -3px; right: -3px; min-width: 15px; padding: 1px 4px;
      border-radius: 8px; background: var(--green); color: #001b0a;
      font-size: 9px; font-weight: 700; line-height: 1.3; pointer-events: none;
    }
    #adblock-modal .adblock-row {
      display: flex; justify-content: space-between; align-items: center; gap: 12px;
      margin: 10px 0; padding: 12px 14px;
      border: 1px solid var(--line); border-radius: 6px; background: rgba(3, 8, 5, .65);
    }
    #adblock-modal .adblock-row-label { min-width: 0; }
    #adblock-modal .adblock-row-label strong { display: block; color: var(--green-soft); font-size: 12px; }
    #adblock-modal .adblock-row-label span {
      display: block; margin-top: 3px; color: var(--muted); font-size: 10px; overflow-wrap: anywhere;
    }
    #adblock-modal .adblock-big-number { color: var(--green); font: 700 22px Orbitron, sans-serif; white-space: nowrap; }
    #adblock-modal .adblock-lists-title {
      margin: 18px 0 8px; color: var(--green-soft); font: 600 11px Orbitron, sans-serif; letter-spacing: 1.5px;
    }
    #adblock-modal .adblock-list-row {
      display: flex; justify-content: space-between; gap: 10px; padding: 8px 10px; margin: 5px 0;
      border: 1px solid rgba(0, 255, 102, .1); border-radius: 5px; font-size: 11px;
    }
    #adblock-modal .adblock-list-row .meta { color: var(--muted); font-size: 10px; text-align: right; white-space: nowrap; }
    #adblock-modal .adblock-list-row .meta.error { color: var(--danger); }
    #adblock-modal .adblock-note { margin-top: 14px; color: var(--muted); font-size: 10px; line-height: 1.7; }
    #adblock-modal .adblock-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  `;
  document.head.append(style);

  /* ---------------- кнопка-щит в тулбаре ---------------- */

  const shieldButton = document.createElement('button');
  shieldButton.className = 'icon-button';
  shieldButton.id = 'adblock-shield';
  shieldButton.title = 'Адблок';
  shieldButton.setAttribute('aria-label', 'Адблок');
  shieldButton.innerHTML =
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 3l7 3v5c0 4.6-3 8.6-7 10-4-1.4-7-5.4-7-10V6z"/></svg>' +
    '<span class="adblock-count" hidden></span>';
  const countBadge = shieldButton.querySelector('.adblock-count');
  const toolActions = document.querySelector('.tool-actions');
  if (toolActions) toolActions.insertBefore(shieldButton, toolActions.firstChild);
  else document.body.append(shieldButton);

  /* ---------------- модальное окно ---------------- */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const backdrop = el('div', 'modal-backdrop');
  backdrop.id = 'adblock-modal';
  const modal = el('section', 'modal');
  const header = el('header', 'modal-header');
  header.append(el('h2', null, 'АДБЛОК'));
  const closeButton = el('button', 'modal-close', '×');
  closeButton.setAttribute('aria-label', 'Закрыть');
  header.append(closeButton);
  const body = el('div', 'modal-body');
  modal.append(header, body);
  backdrop.append(modal);
  document.body.append(backdrop);

  // Строка: глобальный выключатель
  const globalRow = el('div', 'adblock-row');
  const globalLabel = el('div', 'adblock-row-label');
  globalLabel.append(el('strong', null, 'Блокировка рекламы и трекеров'));
  const globalStatus = el('span', null, '');
  globalLabel.append(globalStatus);
  const globalToggle = el('button', null, 'Выключить');
  globalRow.append(globalLabel, globalToggle);

  // Строка: текущий сайт
  const siteRow = el('div', 'adblock-row');
  const siteLabel = el('div', 'adblock-row-label');
  siteLabel.append(el('strong', null, 'Текущий сайт'));
  const siteHost = el('span', null, '—');
  siteLabel.append(siteHost);
  const siteToggle = el('button', null, 'Отключить на этом сайте');
  siteRow.append(siteLabel, siteToggle);

  // Строка: счётчик
  const statsRow = el('div', 'adblock-row');
  const statsLabel = el('div', 'adblock-row-label');
  statsLabel.append(el('strong', null, 'Заблокировано на этой странице'));
  statsLabel.append(el('span', null, 'Запросов к рекламным и трекинговым доменам'));
  const statsNumber = el('div', 'adblock-big-number', '0');
  statsRow.append(statsLabel, statsNumber);

  // Списки фильтров
  const listsTitle = el('div', 'adblock-lists-title', 'СПИСКИ ФИЛЬТРОВ');
  const listsContainer = el('div');
  const actions = el('div', 'adblock-actions');
  const updateButton = el('button', null, 'Обновить списки');
  actions.append(updateButton);
  const note = el('p', 'adblock-note',
    'Блокируются сетевые запросы к рекламным и трекинговым доменам (EasyList, EasyPrivacy, RU AdList). ' +
    'Встроенный базовый список работает даже без интернета. Пустые рамки на месте рекламы могут оставаться — ' +
    'косметическая фильтрация пока не поддерживается. Переходы по адресной строке адблок не блокирует.');

  body.append(globalRow, siteRow, statsRow, listsTitle, listsContainer, actions, note);

  /* ---------------- состояние ---------------- */

  let activeTabId = null;
  let state = null;
  let refreshTimer = null;
  const tabCounts = new Map();

  function toast(message, isError) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const item = el('div', isError ? 'toast error' : 'toast', message);
    container.append(item);
    setTimeout(() => item.remove(), 4000);
  }

  function formatCount(count) {
    return count > 999 ? '999+' : String(count);
  }

  function renderBadge() {
    const enabled = state?.enabled !== false;
    shieldButton.classList.toggle('off', !enabled);
    const count = tabCounts.get(activeTabId) ?? state?.blockedOnPage ?? 0;
    if (!enabled || !count) {
      countBadge.hidden = true;
    } else {
      countBadge.hidden = false;
      countBadge.textContent = formatCount(count);
    }
    shieldButton.title = enabled
      ? `Адблок: заблокировано ${count}`
      : 'Адблок выключен';
  }

  function renderModal() {
    if (!state) return;
    globalStatus.textContent = state.enabled ? 'Включена · всего правил: ' + state.totalRules : 'Выключена';
    globalToggle.textContent = state.enabled ? 'Выключить' : 'Включить';

    siteHost.textContent = state.siteAllowed
      ? `${state.host} · адблок отключён для сайта`
      : (state.host || 'Откройте сайт во вкладке');
    siteToggle.textContent = state.siteAllowed ? 'Включить на этом сайте' : 'Отключить на этом сайте';
    siteToggle.disabled = !state.site;

    statsNumber.textContent = String(tabCounts.get(activeTabId) ?? state.blockedOnPage ?? 0);

    listsContainer.replaceChildren();
    const builtinRow = el('div', 'adblock-list-row');
    builtinRow.append(el('span', null, 'Встроенный базовый список'));
    builtinRow.append(el('span', 'meta', `${state.builtinRules} правил · офлайн`));
    listsContainer.append(builtinRow);
    for (const list of state.lists) {
      const row = el('div', 'adblock-list-row');
      row.append(el('span', null, list.name));
      const meta = el('span', 'meta');
      if (list.error) {
        meta.classList.add('error');
        meta.textContent = `ошибка: ${list.error}`;
      } else if (list.updatedAt) {
        meta.textContent = `${list.ruleCount} правил · ${new Date(list.updatedAt).toLocaleDateString('ru-RU')}`;
      } else {
        meta.textContent = 'ещё не загружен';
      }
      row.append(meta);
      listsContainer.append(row);
    }
    updateButton.disabled = state.updating;
    updateButton.textContent = state.updating ? 'Обновление…' : 'Обновить списки';
  }

  async function refresh() {
    try {
      state = await api.getState(activeTabId);
      renderBadge();
      if (backdrop.classList.contains('open')) renderModal();
    } catch (error) {
      console.warn('AdBlock state failed:', error);
    }
  }

  function refreshThrottled() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refresh();
    }, 400);
  }

  /* ---------------- события ---------------- */

  // Модалка обязана открываться через общий механизм ui.js (openModal/closeModal):
  // он прячет нативный WebContentsView вкладки (setHud), иначе вкладка перекроет
  // модалку поверх сайта. Fallback — на случай старого ui.js без хука.
  function openAdblockModal() {
    if (window.faronModal?.open) {
      window.faronModal.open('adblock-modal');
    } else {
      backdrop.classList.add('open');
      tabsApi.setHudState(true).catch(() => {});
    }
    refresh().then(renderModal);
  }

  function closeAdblockModal() {
    if (window.faronModal?.close) {
      window.faronModal.close('adblock-modal');
    } else {
      backdrop.classList.remove('open');
      tabsApi.setHudState(false).catch(() => {});
    }
  }

  shieldButton.addEventListener('click', openAdblockModal);
  closeButton.addEventListener('click', closeAdblockModal);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeAdblockModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && backdrop.classList.contains('open')) closeAdblockModal();
  });

  globalToggle.addEventListener('click', async () => {
    try {
      await api.setEnabled(!(state?.enabled !== false));
      await refresh();
      renderModal();
      toast(state.enabled ? 'Адблок включён' : 'Адблок выключен');
    } catch (error) {
      toast(error.message || 'Не удалось переключить адблок', true);
    }
  });

  siteToggle.addEventListener('click', async () => {
    if (!activeTabId) return;
    try {
      const result = await api.toggleSite(activeTabId);
      toast(result.siteAllowed
        ? `Адблок отключён для ${result.site}`
        : `Адблок включён для ${result.site}`);
      tabsApi.reload(activeTabId).catch(() => {});
      refreshThrottled();
    } catch (error) {
      toast(error.message || 'Не удалось переключить адблок для сайта', true);
    }
  });

  updateButton.addEventListener('click', async () => {
    updateButton.disabled = true;
    updateButton.textContent = 'Обновление…';
    try {
      const results = await api.updateLists();
      const failed = results.filter((entry) => entry.status === 'error');
      await refresh();
      renderModal();
      if (failed.length) {
        toast(`Обновлено с ошибками: ${failed.map((entry) => entry.name).join(', ')}`, true);
      } else {
        toast(`Списки фильтров обновлены · ${state.totalRules} правил`);
      }
    } catch (error) {
      updateButton.disabled = false;
      updateButton.textContent = 'Обновить списки';
      toast(error.message || 'Не удалось обновить списки', true);
    }
  });

  api.onStats(({ tabId, count }) => {
    tabCounts.set(tabId, count);
    if (tabId === activeTabId) {
      renderBadge();
      if (backdrop.classList.contains('open')) {
        statsNumber.textContent = String(count);
      }
    }
  });

  tabsApi.onActivated((tab) => {
    activeTabId = tab.id;
    refreshThrottled();
  });
  tabsApi.onUpdated((tab) => {
    if (tab.id === activeTabId) refreshThrottled();
  });
  tabsApi.onClosed(({ id }) => {
    tabCounts.delete(id);
  });

  tabsApi.getState()
    .then((snapshot) => {
      activeTabId = snapshot.activeTabId;
      refresh();
    })
    .catch(() => {});
})();
