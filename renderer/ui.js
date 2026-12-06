(() => {
  const API_BASE = 'http://127.0.0.1:3000';
  const electron = window.electron;
  const sessions = new Map();
  const hudTabs = new Set();
  const searchPages = new Map();
  const restoredSearchQueries = new Map();
  const searchRestoreInFlight = new Set();
  const themes = {
    matrix: ['#00ff66', '#89ffb5'],
    cyan: ['#22d3ee', '#a5f3fc'],
    violet: ['#b56bff', '#e4c4ff'],
    amber: ['#ffb020', '#ffe0a3']
  };
  const homeBackgrounds = {
    matrix: 'radial-gradient(ellipse at 50% 40%, rgba(0,255,102,.10), #020503 72%)',
    ocean: 'radial-gradient(ellipse at 50% 40%, rgba(34,211,238,.18), #02050a 72%)',
    violet: 'radial-gradient(ellipse at 50% 40%, rgba(181,107,255,.18), #06030a 72%)',
    sunset: 'radial-gradient(ellipse at 50% 40%, rgba(255,176,32,.16), #090603 72%)'
  };
  const sidebarBackgrounds = {
    matrix: 'linear-gradient(180deg, #06100a, #030805 75%)',
    ocean: 'linear-gradient(180deg, #07111a, #03070b 75%)',
    violet: 'linear-gradient(180deg, #10091a, #06030a 75%)',
    sunset: 'linear-gradient(180deg, #181006, #080502 75%)'
  };
  const searchEngines = new Set(['farsearch']);
  const resultCounts = new Set(['8', '12', '20']);
  const imageResultCounts = new Set(['12', '24', '48', '72', '100']);
  let activeSessionId = null;
  let currentUser = null;
  let authToken = null;
  let browserAccessEnabled = false;
  let oauthPopupWindow = null;
  let restoreHudAfterModal = false;
  let chatBusy = false;
  let supportRefreshTimer = null;
  let activeSupportUserId = null;
  let activeRestriction = null;
  let restoreHudAfterRestriction = false;
  let accountStatusTimer = null;
  let restrictionCountdownTimer = null;
  let restrictionKey = '';
  let lastSearch = null;
  const imageFilters = { type: 'all', size: 'all' };
  let activePreviewImage = null;
  let activePreviewBlobUrl = null;
  let activeGridBlobUrls = [];
  let activeGifObserver = null;
  let renderSessionsTimer = null;
  const searchReturnStack = new Map();
  const searchForwardStack = new Map();
  const tabKeys = new Map();
  const pinnedTabs = new Map();
  let pinnedTabRecords = [];
  let tabCustomizeTargetId = null;
  let saveSessionTimer = null;
  let restoringStartup = true;

  const byId = (id) => document.getElementById(id);
  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);

  function readBookmarks() {
    try {
      const saved = JSON.parse(localStorage.getItem('faronBookmarks') || '[]');
      return Array.isArray(saved) ? saved.filter((item) =>
        item && typeof item.title === 'string' && typeof item.url === 'string' &&
        /^https?:\/\//i.test(item.url)
      ).slice(0, 20) : [];
    } catch {
      return [];
    }
  }

  function readSearchHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem('faronSearchHistory') || '[]');
      return Array.isArray(saved)
        ? saved.filter((query) => typeof query === 'string' && query.trim()).slice(0, 8)
        : [];
    } catch {
      return [];
    }
  }

  function makeTabKey() {
    return window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID()
      : `tab-${Date.now()
}-${Math.random().toString(36).slice(2, 10)
}`;
  }

  function normalizeHttpUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const input = value.trim();
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input
}`);
      return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  }

  function readPinnedTabRecords() {
    try {
      const records = JSON.parse(localStorage.getItem('faronPinnedTabs') || '[]');
      return Array.isArray(records)
        ? records.filter((record) => record && typeof record.key === 'string' &&
          normalizeHttpUrl(record.url)).slice(0, 30)
          .map((record) => ({ key: record.key, url: normalizeHttpUrl(record.url) }))
        : [];
    } catch {
      return [];
    }
  }

  function savePinnedTabRecords() {
    localStorage.setItem('faronPinnedTabs', JSON.stringify(pinnedTabRecords));
  }

  function readLastSession() {
    try {
      const saved = JSON.parse(localStorage.getItem('faronLastSession') || '{}');
      if (!saved || !Array.isArray(saved.tabs)) return { tabs: [], activeKey: null };
      return {
        tabs: saved.tabs.filter((tab) => tab &&
          (normalizeHttpUrl(tab.url) || tab.url === 'about:blank'))
          .slice(0, 30)
          .map((tab) => ({
            url: normalizeHttpUrl(tab.url) || 'about:blank',
            key: typeof tab.key === 'string' ? tab.key : makeTabKey(),
            searchQuery: typeof tab.searchQuery === 'string' ? tab.searchQuery.slice(0, 300) : ''
          })),
        activeKey: typeof saved.activeKey === 'string' ? saved.activeKey : null
      };
    } catch {
      return { tabs: [], activeKey: null };
    }
  }

  function readTabCustomizations() {
    try {
      const saved = JSON.parse(localStorage.getItem('faronTabCustomizations') || '{}');
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
      return Object.fromEntries(Object.entries(saved).filter(([, value]) =>
        value && typeof value === 'object' &&
        (typeof value.name === 'string' || typeof value.color === 'string')
      ).map(([key, value]) => [key, {
        name: typeof value.name === 'string' ? value.name.slice(0, 50) : '',
        color: /^#[0-9a-f]{6}$/i.test(value.color || '') ? value.color : ''
      }]));
    } catch {
      return {};
    }
  }

  function getTabCustomization(tabId) {
    const key = tabKeys.get(tabId);
    return key ? readTabCustomizations()[key] || {} : {};
  }

  function selectedStartupMode() {
    const mode = localStorage.getItem('faronStartupMode') || 'blank';
    return ['blank', 'restore', 'sites'].includes(mode) ? mode : 'blank';
  }

  function readStartupSites() {
    return (localStorage.getItem('faronStartupSites') || '')
      .split(/\r?\n/)
      .map(normalizeHttpUrl)
      .filter(Boolean)
      .slice(0, 20);
  }

  function updateStartupSettings() {
    const mode = selectedStartupMode();
    byId('startup-mode').value = mode;
    byId('startup-sites-section').hidden = mode !== 'sites';
    byId('startup-sites').value = localStorage.getItem('faronStartupSites') || '';
  }

  function isPremium() {
    return Boolean(currentUser && currentUser.tier === 'premium');
  }

  function selectedSearchEngine() {
    const saved = localStorage.getItem('faronSearchEngine') || 'farsearch';
    return searchEngines.has(saved) ? saved : 'farsearch';
  }

  function selectedResultCount() {
    const saved = localStorage.getItem('faronResultCount') || '12';
    return resultCounts.has(saved) ? Number(saved) : 12;
  }

  function selectedImageResultCount() {
    const saved = localStorage.getItem('faronImageResultCount') || '100';
    return imageResultCounts.has(saved) ? Number(saved) : 100;
  }

  function saveImageResultCount(value) {
    if (!imageResultCounts.has(value)) {
      toast('Выберите допустимое количество картинок.', true);
      return;
    }
    localStorage.setItem('faronImageResultCount', value);
    byId('image-result-count').value = value;
    if (lastSearch && lastSearch.mode === 'images' && lastSearch.sessionId === activeSessionId) {
      renderImageSearchResults(lastSearch.sessionId, lastSearch.query, lastSearch.results, lastSearch.provider);
    }
  }

  function applyTheme() {
    const premium = isPremium();
    let themeName = localStorage.getItem('faronTheme') || 'matrix';
    if (!premium || !themes[themeName]) themeName = 'matrix';
    let [accent, softAccent] = themes[themeName];
    const customAccent = localStorage.getItem('faronCustomAccent');
    if (premium && /^#[0-9a-f]{6}$/i.test(customAccent || '')) {
      accent = customAccent;
      softAccent = customAccent;
    }
    document.documentElement.style.setProperty('--green', accent);
    document.documentElement.style.setProperty('--green-soft', softAccent);
    const selector = byId('theme-select');
    if (selector) selector.value = themeName;
    const accentPicker = byId('custom-accent-color');
    if (accentPicker) accentPicker.value = accent;
  }

  function getSavedWallpaper(key) {
    const wallpaper = localStorage.getItem(key) || '';
    return /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(wallpaper) &&
      wallpaper.length <= 750000 ? wallpaper : '';
  }

  function applyAppearance() {
    const homePreset = localStorage.getItem('faronHomeBackground') || 'matrix';
    const sidebarPreset = localStorage.getItem('faronSidebarBackground') || 'matrix';
    const homeWallpaper = isPremium() ? getSavedWallpaper('faronHomeWallpaper') : '';
    const sidebarWallpaper = isPremium() ? getSavedWallpaper('faronSidebarWallpaper') : '';
    const homeBackground = homeWallpaper
      ? `linear-gradient(rgba(2,5,3,.48), rgba(2,5,3,.62)), url("${homeWallpaper
}")`
      : homeBackgrounds[homePreset] || homeBackgrounds.matrix;
    const sidebarBackground = sidebarWallpaper
      ? `linear-gradient(rgba(3,8,5,.72), rgba(3,8,5,.82)), url("${sidebarWallpaper
}")`
      : sidebarBackgrounds[sidebarPreset] || sidebarBackgrounds.matrix;
    document.documentElement.style.setProperty('--home-background', homeBackground);
    document.documentElement.style.setProperty('--sidebar-background', sidebarBackground);
  }

  function updatePremiumSettings() {
    const premium = isPremium();
    const sourceLabels = {
      'discord-role': 'роль Discord',
      boost: 'буст Discord',
      admin: 'выдан администратором'
    };
    const source = currentUser && sourceLabels[currentUser.premiumSource];
    byId('premium-badge').textContent = premium ? 'PREMIUM' : 'FREE';
    byId('premium-status').textContent = premium
      ? `FARON Premium активен${source ? ` · ${source
}` : ''
} · лимит ИИ: ${currentUser.aiLimit
} в день.`
      : 'Premium открывает дополнительные функции FarSearch и персонализацию браузера.';
    const discordDiagnostic = byId('discord-premium-diagnostic');
    const diagnostics = {
      'not-configured': 'Автоматическая проверка роли не настроена: добавьте Discord Bot Token в .env.',
      'not-in-guild': 'Этот Discord-аккаунт не найден на сервере FARON.',
      'role-missing': 'Premium-роль не найдена у участника. Проверьте DISCORD_PREMIUM_ROLE_ID в .env.',
      error: 'Бот не смог проверить участника Discord. Проверьте, что бот добавлен на сервер и имеет доступ к списку участников.'
    };
    const diagnostic = currentUser && currentUser.provider === 'discord'
      ? diagnostics[currentUser.discordPremiumSync]
      : !premium && currentUser
        ? 'Для автоматического Premium по роли войдите в FARON через Discord.'
        : '';
    discordDiagnostic.textContent = diagnostic || '';
    discordDiagnostic.hidden = !diagnostic;
    byId('theme-select').disabled = !premium;
    byId('premium-result-count').disabled = !premium;
    byId('home-wallpaper').disabled = !premium;
    byId('sidebar-wallpaper').disabled = !premium;
    byId('clear-home-wallpaper').disabled = !premium;
    byId('clear-sidebar-wallpaper').disabled = !premium;
    byId('custom-accent-color').disabled = !premium;
    byId('reset-custom-accent').disabled = !premium;
    byId('add-bookmark').disabled = !premium;
    byId('clear-bookmarks').disabled = !premium;
    byId('clear-search-history').disabled = !premium;
    byId('premium-locked').textContent = premium
      ? 'Быстрые ссылки и история поиска хранятся только в этом профиле браузера.'
      : 'Premium выдаётся автоматически за роль Discord на сервере FARON. После настройки Discord-бота перезапустите приложение и войдите заново.';
    byId('search-engine-select').value = selectedSearchEngine();
    byId('premium-result-count').value = String(selectedResultCount());
    byId('image-result-count').value = String(selectedImageResultCount());
    byId('home-background-select').value =
      Object.hasOwn(homeBackgrounds, localStorage.getItem('faronHomeBackground'))
        ? localStorage.getItem('faronHomeBackground') : 'matrix';
    byId('sidebar-background-select').value =
      Object.hasOwn(sidebarBackgrounds, localStorage.getItem('faronSidebarBackground'))
        ? localStorage.getItem('faronSidebarBackground') : 'matrix';
    byId('custom-accent-color').value =
      /^#[0-9a-f]{6}$/i.test(localStorage.getItem('faronCustomAccent') || '')
        ? localStorage.getItem('faronCustomAccent') : '#00ff66';
    renderBookmarks();
    applyTheme();
    applyAppearance();
  }

  function renderBookmarks() {
    const list = byId('bookmarks-list');
    list.replaceChildren();
    if (!isPremium()) return;
    for (const bookmark of readBookmarks()) {
      const row = document.createElement('div');
      row.className = 'bookmark-row';
      const label = document.createElement('span');
      label.textContent = bookmark.title;
      label.title = bookmark.url;
      const open = document.createElement('button');
      open.textContent = 'Открыть';
      open.addEventListener('click', () => {
        closeModal('settings-modal');
        navigateActive(bookmark.url);
      });
      const remove = document.createElement('button');
      remove.textContent = 'Удалить';
      remove.addEventListener('click', () => {
        const remaining = readBookmarks().filter((item) => item.url !== bookmark.url);
        localStorage.setItem('faronBookmarks', JSON.stringify(remaining));
        renderBookmarks();
        refreshHomeIfVisible();
      });
      row.append(label, open, remove);
      list.append(row);
    }
    if (!list.childElementCount) {
      const empty = document.createElement('p');
      empty.textContent = 'Быстрых ссылок пока нет.';
      list.append(empty);
    }
  }

  function saveCurrentBookmark() {
    if (!currentUser || currentUser.tier !== 'premium') {
      toast('Быстрые ссылки доступны в FARON Premium.', true);
      return;
    }
    const tab = getActiveTab();
    if (!tab || !/^https?:\/\//i.test(tab.url || '')) {
      toast('Откройте сайт перед добавлением в быстрые ссылки.', true);
      return;
    }
    const bookmarks = readBookmarks().filter((item) => item.url !== tab.url);
    bookmarks.unshift({ title: tab.title || new URL(tab.url).hostname, url: tab.url });
    localStorage.setItem('faronBookmarks', JSON.stringify(bookmarks.slice(0, 20)));
    renderBookmarks();
    toast('Сайт добавлен в быстрые ссылки.');
  }

  function toast(message, error = false) {
    const node = document.createElement('div');
    node.className = `toast${error ? ' error' : ''
}`;
    node.textContent = message;
    byId('toast-container').append(node);
    window.setTimeout(() => node.remove(), 4200);
  }

  function getUserRestriction(user) {
    if (!user) return null;
    if (user.status === 'banned') {
      return {
        type: 'banned',
        reason: user.banReason || 'Доступ к аккаунту ограничен администрацией.',
        expiresAt: user.bannedUntil || null
      };
    }
    if (user.mutedUntil && Date.parse(user.mutedUntil) > Date.now()) {
      return {
        type: 'muted',
        reason: user.muteReason || 'Временно ограничена активность аккаунта.',
        expiresAt: user.mutedUntil
      };
    }
    return null;
  }

  function updateRestrictionCountdown() {
    if (!activeRestriction) return;
    const expiresAt = Date.parse(activeRestriction.expiresAt || '');
    const timeLabel = byId('restriction-time');
    if (!Number.isFinite(expiresAt)) {
      timeLabel.textContent = 'Срок: бессрочно';
      return;
    }
    const remaining = Math.max(0, expiresAt - Date.now());
    if (!remaining) {
      timeLabel.textContent = 'Срок ограничения истёк. Проверяем доступ...';
      return;
    }
    const totalSeconds = Math.ceil(remaining / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts = [];
    if (days) parts.push(`${days
} д.`);
    if (hours) parts.push(`${hours
} ч.`);
    if (minutes) parts.push(`${minutes
} мин.`);
    if (!days && !hours) parts.push(`${seconds
} сек.`);
    timeLabel.textContent = `Осталось: ${parts.join(' ')
}`;
  }

  function setAccountRestriction(restriction) {
    const wasRestricted = Boolean(activeRestriction);
    activeRestriction = restriction && ['banned', 'muted'].includes(restriction.type)
      ? restriction
      : null;
    const screen = byId('restriction-screen');
    if (!activeRestriction) {
      screen.classList.remove('open');
      restrictionKey = '';
      if (wasRestricted) {
        setHud(document.querySelector('.modal-backdrop.open')
          ? true
          : restoreHudAfterRestriction);
        restoreHudAfterRestriction = false;
      }
      if (restrictionCountdownTimer) {
        window.clearInterval(restrictionCountdownTimer);
        restrictionCountdownTimer = null;
      }
      return;
    }
    if (!wasRestricted) {
      restoreHudAfterRestriction = hudTabs.has(activeSessionId);
      setHud(true);
    }
    const key = `${activeRestriction.type
}:${activeRestriction.expiresAt || ''
}:${activeRestriction.reason || ''
}`;
    if (restrictionKey !== key) {
      restrictionKey = key;
      byId('restriction-title').textContent = activeRestriction.type === 'banned'
        ? 'ACCESS DENIED'
        : 'ДЕЙСТВИЯ ВРЕМЕННО ОГРАНИЧЕНЫ';
      byId('restriction-description').textContent = activeRestriction.type === 'banned'
        ? 'Доступ к браузеру FARON ограничен.'
        : 'Поиск, сайты и FARON AI временно отключены. Вы можете связаться с техподдержкой.';
      byId('restriction-reason').textContent = `Причина: ${activeRestriction.reason || 'не указана'
}`;
      screen.classList.add('open');
      if (restrictionCountdownTimer) window.clearInterval(restrictionCountdownTimer);
      restrictionCountdownTimer = window.setInterval(updateRestrictionCountdown, 1000);
    }
    screen.classList.add('open');
    updateRestrictionCountdown();
  }

  function startAccountStatusPolling() {
    if (accountStatusTimer) window.clearInterval(accountStatusTimer);
    if (!authToken) return;
    accountStatusTimer = window.setInterval(refreshAccountStatus, 10000);
  }

  async function refreshAccountStatus() {
    if (!authToken) {
      if (accountStatusTimer) window.clearInterval(accountStatusTimer);
      accountStatusTimer = null;
      setAccountRestriction(null);
      return;
    }
    try {
      const data = await apiFetch('/api/me');
      setUser(data.user);
    } catch (error) {
      if (error.status === 403 && error.payload && error.payload.restriction) {
        if (error.payload.user) setUser(error.payload.user);
        setAccountRestriction(error.payload.restriction);
      } else if (error.status === 401) {
        authToken = null;
        browserAccessEnabled = false;
        electron.auth.clearToken().catch((clearError) => toast(clearError.message, true));
        if (accountStatusTimer) window.clearInterval(accountStatusTimer);
        accountStatusTimer = null;
        setUser(null);
      } else {
        console.warn('Could not refresh FARON account status:', error.message);
      }
    }
  }

  async function apiFetch(route, options = {}) {
    const headers = new Headers(options.headers || {});
    if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (authToken) headers.set('Authorization', `Bearer ${authToken
}`);
    const signal = options.signal || AbortSignal.timeout(20000);
    const response = await fetch(`${API_BASE
}${route
}`, { ...options, headers, signal });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || `Ошибка сервера (${response.status
}).`);
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  function getActiveTab() {
    return sessions.get(activeSessionId);
  }

  function renderSessions() {
    const list = byId('session-list');
    list.replaceChildren();
    const pinnedOrder = new Map(pinnedTabRecords.map((record, index) => [record.key, index]));
    const orderedTabs = Array.from(sessions.values()).sort((left, right) => {
      const leftKey = pinnedTabs.get(left.id);
      const rightKey = pinnedTabs.get(right.id);
      const leftPinned = leftKey && pinnedOrder.has(leftKey);
      const rightPinned = rightKey && pinnedOrder.has(rightKey);
      if (leftPinned !== rightPinned) return leftPinned ? -1 : 1;
      if (leftPinned && rightPinned) return pinnedOrder.get(leftKey) - pinnedOrder.get(rightKey);
      return 0;
    });
    for (const tab of orderedTabs) {
      const row = document.createElement('div');
      row.className = 'session-row';
      const customization = getTabCustomization(tab.id);
      const select = document.createElement('button');
      select.className = `session-tab${tab.id === activeSessionId ? ' active' : ''
}`;
      select.textContent = customization.name || tab.title || 'Новая вкладка';
      select.title = tab.url || '';
      if (/^#[0-9a-f]{6}$/i.test(customization.color || '')) {
        select.style.setProperty('--tab-accent', customization.color);
      }
      select.addEventListener('click', () => {
        if (!activeRestriction) electron.tabs.switch(tab.id);
      });
      const pin = document.createElement('button');
      const isPinned = pinnedTabs.has(tab.id);
      pin.className = `session-control session-pin${isPinned ? ' pinned' : ''
}`;
      pin.textContent = isPinned ? '◆' : '◇';
      pin.title = isPinned ? 'Открепить вкладку' : 'Закрепить вкладку';
      pin.disabled = !normalizeHttpUrl(tab.url);
      pin.setAttribute('aria-label', pin.title);
      pin.addEventListener('click', () => togglePinnedTab(tab));
      row.append(select, pin);

      if (isPremium()) {
        const customize = document.createElement('button');
        customize.className = 'session-control session-customize';
        customize.textContent = '✎';
        customize.title = 'Настроить вкладку · Premium';
        customize.setAttribute('aria-label', customize.title);
        customize.addEventListener('click', () => openTabCustomization(tab));
        row.append(customize);
      }

      const close = document.createElement('button');
      close.className = 'session-close';
      close.textContent = '×';
      close.title = 'Закрыть вкладку';
      close.addEventListener('click', () => {
        if (!activeRestriction) electron.tabs.close(tab.id);
      });
      row.append(close);
      list.append(row);
    }
  }

  function togglePinnedTab(tab) {
    if (pinnedTabs.has(tab.id)) {
      const key = pinnedTabs.get(tab.id);
      pinnedTabs.delete(tab.id);
      pinnedTabRecords = pinnedTabRecords.filter((record) => record.key !== key);
      savePinnedTabRecords();
      toast('Вкладка откреплена.');
    } else {
      const url = normalizeHttpUrl(tab.url);
      if (!url) {
        toast('Сначала откройте сайт, затем закрепите вкладку.', true);
        return;
      }
      const key = tabKeys.get(tab.id) || makeTabKey();
      tabKeys.set(tab.id, key);
      pinnedTabs.set(tab.id, key);
      pinnedTabRecords = [
        { key, url },
        ...pinnedTabRecords.filter((record) => record.key !== key)
      ].slice(0, 30);
      savePinnedTabRecords();
      toast('Вкладка закреплена и будет открываться при запуске.');
    }
    scheduleRenderSessions();
    saveLastSession();
  }

  function openTabCustomization(tab) {
    if (!isPremium()) {
      toast('Настройка вкладок доступна в FARON Premium.', true);
      return;
    }
    if (!tabKeys.has(tab.id)) tabKeys.set(tab.id, makeTabKey());
    tabCustomizeTargetId = tab.id;
    const customization = getTabCustomization(tab.id);
    byId('tab-customize-name').value = customization.name || '';
    byId('tab-customize-color').value = customization.color || '#00ff66';
    openModal('tab-customize-modal');
  }

  function scheduleRenderSessions() {
    if (renderSessionsTimer) window.clearTimeout(renderSessionsTimer);
    renderSessionsTimer = window.setTimeout(() => {
      renderSessionsTimer = null;
      renderSessions();
    }, 50);
  }

  function saveLastSession() {
    if (!browserAccessEnabled) return;
    const tabs = Array.from(sessions.values())
      .map((tab) => ({
        url: normalizeHttpUrl(tab.url) || (tab.url === 'about:blank' ? 'about:blank' : null),
        key: tabKeys.get(tab.id),
        searchQuery: tab.url === 'about:blank'
          ? searchPages.get(tab.id)?.query || restoredSearchQueries.get(tab.id) || ''
          : ''
      }))
      .filter((tab) => tab.url && tab.key)
      .slice(0, 30);
    localStorage.setItem('faronLastSession', JSON.stringify({
      tabs,
      activeKey: tabKeys.get(activeSessionId) || null
    }));
  }

  function scheduleSaveLastSession() {
    if (restoringStartup) return;
    if (saveSessionTimer) window.clearTimeout(saveSessionTimer);
    saveSessionTimer = window.setTimeout(() => {
      saveSessionTimer = null;
      saveLastSession();
    }, 250);
  }

  function getStartupEntries() {
    const mode = selectedStartupMode();
    const previous = readLastSession();
    let entries = [];
    if (mode === 'restore') {
      entries = previous.tabs.map((tab) => ({ ...tab }));
    } else if (mode === 'sites') {
      entries = readStartupSites().map((url) => {
        const pinned = pinnedTabRecords.find((record) => record.url === url);
        const old = previous.tabs.find((tab) => tab.url === url);
        return { url, key: pinned?.key || old?.key || makeTabKey() };
      });
    }

    const pinnedEntries = pinnedTabRecords.map((record) => ({ ...record, pinned: true }));
    const remainingEntries = entries.filter((tab) =>
      !pinnedTabRecords.some((record) => record.key === tab.key || record.url === tab.url)
    );
    return {
      entries: [...pinnedEntries, ...remainingEntries].slice(0, 30),
      activeKey: mode === 'restore' ? previous.activeKey : null
    };
  }

  async function restoreStartupTabs(state) {
    pinnedTabRecords = readPinnedTabRecords();
    pinnedTabs.clear();
    for (const tab of state.tabs) {
      sessions.set(tab.id, tab);
      tabKeys.set(tab.id, makeTabKey());
    }

    const { entries, activeKey } = getStartupEntries();
    if (!entries.length) return state;

    const restoredIds = [];
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const id = index === 0 && state.tabs[0]
        ? state.tabs[0].id
        : await electron.tabs.create('about:blank');
      tabKeys.set(id, entry.key || makeTabKey());
      if (entry.pinned) pinnedTabs.set(id, entry.key);
      sessions.set(id, { ...(sessions.get(id) || {}), id, url: entry.url });
      restoredIds.push(id);
      if (entry.url === 'about:blank') {
        hudTabs.add(id);
        if (entry.searchQuery) restoredSearchQueries.set(id, entry.searchQuery);
        continue;
      }
      const navigated = await electron.tabs.navigate(id, entry.url);
      if (!navigated) toast(`Не удалось восстановить вкладку: ${entry.url
}`, true);
    }

    const activeIndex = entries.findIndex((entry) => entry.key === activeKey);
    await electron.tabs.switch(restoredIds[activeIndex >= 0 ? activeIndex : 0]);
    const finalState = await electron.tabs.getState();
    for (const tab of finalState.tabs) {
      sessions.set(tab.id, tab);
      if (!tabKeys.has(tab.id)) tabKeys.set(tab.id, makeTabKey());
    }
    return finalState;
  }

  function applyTabUpdate(tab) {
    if (!tab || !tab.id) return;
    if (!tabKeys.has(tab.id)) tabKeys.set(tab.id, makeTabKey());
    const old = sessions.get(tab.id) || {};
    sessions.set(tab.id, { ...old, ...tab });
    const pinnedKey = pinnedTabs.get(tab.id);
    const pinnedUrl = normalizeHttpUrl(tab.url);
    if (pinnedKey && pinnedUrl) {
      const record = pinnedTabRecords.find((item) => item.key === pinnedKey);
      if (record && record.url !== pinnedUrl) {
        record.url = pinnedUrl;
        savePinnedTabRecords();
      }
    }
    if (tab.error) toast(`Не удалось открыть страницу: ${tab.error
}`, true);
    if (tab.id === activeSessionId) {
      const input = byId('terminal-url');
      if (document.activeElement !== input && !hudTabs.has(tab.id)) input.value = tab.url || '';
      updateNavigationButtons(tab);
    }
    scheduleRenderSessions();
    scheduleSaveLastSession();
  }

  function updateNavigationButtons(tab) {
    if (!tab) return;
    byId('nav-back').disabled = !hudTabs.has(tab.id) &&
      !searchReturnStack.has(tab.id) &&
      !tab.canGoBack;
    byId('nav-forward').disabled = !tab.canGoForward;
  }

  function setHud(active) {
    electron.tabs.setHudState(active);
  }

  function refreshHomeIfVisible() {
    if (activeSessionId && hudTabs.has(activeSessionId)) renderHUDHome(activeSessionId);
  }

  function makeSearchBox(initial = '', mode = 'web', searchOnModeChange = false) {
    const panel = document.createElement('div');
    panel.className = 'search-panel';
    const modeTabs = document.createElement('div');
    modeTabs.className = 'search-mode-tabs';
    const form = document.createElement('form');
    form.className = 'search-box';
    form.dataset.mode = mode === 'images' ? 'images' : 'web';
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = 'Найти что угодно в FarSearch...';
    input.autocomplete = 'off';
    input.value = initial;
    const button = document.createElement('button');
    button.className = 'primary-button';
    button.type = 'submit';
    button.textContent = 'ПОИСК';
    form.append(input, button);
    for (const [value, label] of [['web', 'Веб'], ['images', 'Картинки']]) {
      const tab = document.createElement('button');
      tab.className = `search-mode-tab${form.dataset.mode === value ? ' active' : ''
}`;
      tab.type = 'button';
      tab.textContent = label;
      tab.setAttribute('aria-pressed', String(form.dataset.mode === value));
      tab.addEventListener('click', () => {
        form.dataset.mode = value;
        for (const modeTab of modeTabs.children) {
          const active = modeTab === tab;
          modeTab.classList.toggle('active', active);
          modeTab.setAttribute('aria-pressed', String(active));
        }
        if (searchOnModeChange) executeSearch(activeSessionId, input.value, value);
      });
      modeTabs.append(tab);
    }
    panel.append(modeTabs, form);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      executeSearch(activeSessionId, input.value, form.dataset.mode);
    });
    return panel;
  }

  function renderHUDHome(sessionId) {
    if (sessionId) {
      activeSessionId = sessionId;
      hudTabs.add(sessionId);
    }
    const root = byId('hud-root');
    root.replaceChildren();
    const home = document.createElement('section');
    home.className = 'home-screen';
    const inner = document.createElement('div');
    inner.className = 'home-inner';
    const logo = document.createElement('h1');
    logo.className = 'far-logo';
    logo.textContent = 'FARSEARCH';
    const caption = document.createElement('p');
    caption.className = 'home-caption';
    caption.textContent = 'A NEW SIGNAL IN THE NETWORK';
    inner.append(logo, caption, makeSearchBox());
    const hint = document.createElement('div');
    hint.className = 'home-hint';
    hint.textContent = 'Введите адрес сайта или задайте вопрос поиску';
    inner.append(hint);
    if (isPremium()) {
      const shortcuts = document.createElement('div');
      shortcuts.className = 'premium-shortcuts';
      for (const bookmark of readBookmarks()) {
        const button = document.createElement('button');
        button.textContent = bookmark.title;
        button.title = bookmark.url;
        button.addEventListener('click', () => navigateActive(bookmark.url));
        shortcuts.append(button);
      }
      inner.append(shortcuts);
      const history = readSearchHistory();
      if (history.length) {
        const historyList = document.createElement('div');
        historyList.className = 'history-shortcuts';
        for (const query of history) {
          const button = document.createElement('button');
          button.textContent = query;
          button.title = query;
          button.addEventListener('click', () => executeSearch(activeSessionId, query));
          historyList.append(button);
        }
        inner.append(historyList);
      }
    }
    home.append(inner);
    root.append(home);
    byId('terminal-url').value = '';
    setHud(true);
  }

  function renderSearchResults(sessionId, query, results, provider = 'farsearch', mode = 'web') {
    if (mode === 'images') {
      renderImageSearchResults(sessionId, query, results, provider);
      return;
    }
    if (sessionId) hudTabs.add(sessionId);
    lastSearch = { sessionId, query, results, provider, mode };
    if (sessionId) searchPages.set(sessionId, { query, results, provider, mode });
    const root = byId('hud-root');
    root.replaceChildren();
    const page = document.createElement('section');
    page.className = 'results-page';
    const sticky = document.createElement('div');
    sticky.className = 'sticky-search';
    sticky.append(makeSearchBox(query, mode, true));
    page.append(sticky);
    const meta = document.createElement('div');
    meta.className = 'results-meta';
    const visibleResults = results.slice(0, isPremium() ? selectedResultCount() : 8);
    const providerLabels = {
      'duckduckgo-api': 'API DuckDuckGo',
      duckduckgo: 'индекс DuckDuckGo',
      bing: 'индекс Bing',
      google: 'индекс Google',
      multiple: 'несколько источников',
      wikipedia: 'резервный источник · Википедия'
    };
    meta.textContent = `${visibleResults.length
} результатов по запросу «${query
}» · FarSearch${
      providerLabels[provider] ? ` · ${providerLabels[provider]
}` : ''

}`;
    page.append(meta);

    if (!visibleResults.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Результаты не найдены. Попробуйте изменить запрос.';
      page.append(empty);
    }
    for (const result of visibleResults) {
      const card = document.createElement('article');
      card.className = 'result-card';
      const titleLink = document.createElement('a');
      titleLink.href = result.url;
      titleLink.textContent = result.title;
      titleLink.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey || event.button === 1) {
          event.preventDefault();
          electron.tabs.create(result.url);
          return;
        }
        event.preventDefault();
        navigateActive(result.url);
      });
      titleLink.addEventListener('auxclick', (event) => {
        if (event.button === 1) {
          event.preventDefault();
          electron.tabs.create(result.url);
        }
      });
      const linkText = document.createElement('div');
      linkText.className = 'result-url';
      linkText.textContent = result.url;
      const snippet = document.createElement('p');
      snippet.textContent = result.snippet || '';
      card.append(titleLink, linkText, snippet);
      page.append(card);
    }
    root.append(page);
    byId('terminal-url').value = query;
    setHud(true);
  }

  function encodeGifFromImageData(imageData) {
    const width = imageData.width;
    const height = imageData.height;
    const pixels = imageData.data;
    const palette = [];
    const paletteMap = new Map();
    const indexed = new Uint8Array(width * height);

    for (let i = 0; i < width * height; i += 1) {
      const r = pixels[i * 4] & 0xe0;
      const g = pixels[i * 4 + 1] & 0xe0;
      const b = pixels[i * 4 + 2] & 0xc0;
      const a = pixels[i * 4 + 3];
      const key = a < 128 ? -1 : ((r << 16) | (g << 8) | b);
      let idx = paletteMap.get(key);
      if (idx === undefined) {
        if (palette.length < 256) {
          idx = palette.length;
          palette.push(a < 128 ? [0, 0, 0] : [pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]]);
          paletteMap.set(key, idx);
        } else {
          idx = 0;
        }
      }
      indexed[i] = idx;
    }

    while (palette.length < 256) palette.push([0, 0, 0]);

    const out = [
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
      width & 0xff, (width >> 8) & 0xff,
      height & 0xff, (height >> 8) & 0xff,
      0xf7, 0x00, 0x00
    ];
    for (const [r, g, b] of palette) out.push(r, g, b);
    out.push(0x2c, 0x00, 0x00, 0x00, 0x00, width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff, 0x00, 0x08);

    const minCodeSize = 8;
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;
    let dict = new Map();
    const resetDict = () => {
      dict = new Map();
      for (let i = 0; i < clearCode; i += 1) dict.set(String(i), i);
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
    };

    const bytes = [];
    let curByte = 0;
    let curBits = 0;
    const writeBits = (code, bits) => {
      curByte |= code << curBits;
      curBits += bits;
      while (curBits >= 8) {
        bytes.push(curByte & 0xff);
        curByte >>= 8;
        curBits -= 8;
      }
    };

    resetDict();
    writeBits(clearCode, codeSize);
    let prefix = String(indexed[0] || 0);
    for (let i = 1; i < indexed.length; i += 1) {
      const k = indexed[i];
      const next = `${prefix
},${k
}`;
      if (dict.has(next)) {
        prefix = next;
      } else {
        writeBits(dict.get(prefix), codeSize);
        if (nextCode < 4096) {
          dict.set(next, nextCode);
          nextCode += 1;
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize += 1;
        } else {
          writeBits(clearCode, codeSize);
          resetDict();
        }
        prefix = String(k);
      }
    }
    writeBits(dict.get(prefix), codeSize);
    writeBits(eoiCode, codeSize);
    if (curBits > 0) bytes.push(curByte & 0xff);

    for (let i = 0; i < bytes.length; i += 255) {
      const chunk = bytes.slice(i, i + 255);
      out.push(chunk.length, ...chunk);
    }
    out.push(0x00, 0x3b);
    return new Blob([new Uint8Array(out)], { type: 'image/gif' });
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function sanitizeFilenameBase(title) {
    return String(title || 'image').replace(/[/\\?%*:|"<>]/g, '_').replace(/\s+/g, '_').slice(0, 60) || 'image';
  }

  async function fetchProxiedImageBlob(imageUrl) {
    const headers = new Headers();
    if (authToken) headers.set('Authorization', `Bearer ${authToken
}`);
    const response = await fetch(`${API_BASE
}/api/images/proxy?url=${encodeURIComponent(imageUrl)
}`, {
      headers,
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('Не удалось загрузить оригинал изображения.');
    return response.blob();
  }

  async function downloadPreviewImage() {
    if (!activePreviewImage) return;
    const format = byId('image-download-format').value;
    const btn = byId('image-download-btn');
    btn.disabled = true;
    btn.textContent = 'Загрузка...';
    try {
      let sourceBlob;
      try {
        sourceBlob = await fetchProxiedImageBlob(activePreviewImage.imageUrl);
      } catch {
        sourceBlob = await fetchProxiedImageBlob(activePreviewImage.thumbnailUrl);
      }

      const base = sanitizeFilenameBase(activePreviewImage.title);
      const mime = (sourceBlob.type || '').toLowerCase();

      if (format === 'original') {
        const extMap = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };
        const ext = extMap[mime] || 'jpg';
        triggerBlobDownload(sourceBlob, `${base
}.${ext
}`);
        toast('Скачивание началось.');
        return;
      }

      if (format === 'gif' && mime === 'image/gif') {
        triggerBlobDownload(sourceBlob, `${base
}.gif`);
        toast('Скачивание GIF началось.');
        return;
      }

      const bitmapUrl = URL.createObjectURL(sourceBlob);
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Не удалось декодировать изображение.'));
          el.src = bitmapUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (format === 'jpg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(img, 0, 0);

        if (format === 'gif') {
          const gifBlob = encodeGifFromImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
          triggerBlobDownload(gifBlob, `${base
}.gif`);
        } else {
          const targetMime = format === 'jpg' ? 'image/jpeg' : `image/${format
}`;
          const converted = await new Promise((resolve, reject) => {
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Ошибка конвертации.'))), targetMime, 0.92);
          });
          triggerBlobDownload(converted, `${base
}.${format
}`);
        }
        toast(`Изображение сохранено в ${format.toUpperCase()
}.`);
      } finally {
        URL.revokeObjectURL(bitmapUrl);
      }
    } catch (error) {
      toast(error.message || 'Не удалось скачать изображение.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Скачать';
    }
  }

  async function openImagePreview(result) {
    activePreviewImage = result;
    if (activePreviewBlobUrl) {
      URL.revokeObjectURL(activePreviewBlobUrl);
      activePreviewBlobUrl = null;
    }
    const imgEl = byId('image-preview-img');
    imgEl.src = result.thumbnailUrl;
    imgEl.alt = result.title;
    byId('image-preview-title').textContent = result.title;
    const dims = result.width && result.height ? `${result.width
}×${result.height
} · ` : '';
    byId('image-preview-meta').textContent = `${dims
}${result.pageUrl
}`;
    const isGif = /\.gif(?:$|[?#])/i.test(result.imageUrl) || imageFilters.type === 'gif';
    byId('image-download-format').value = isGif ? 'gif' : 'original';
    openModal('image-preview-modal');

    try {
      const blob = await fetchProxiedImageBlob(result.imageUrl);
      if (activePreviewImage !== result) return;
      activePreviewBlobUrl = URL.createObjectURL(blob);
      imgEl.src = activePreviewBlobUrl;
    } catch {
      return;
    }
  }

  function renderImageSearchResults(sessionId, query, results, provider = 'wikimedia-commons') {
    if (sessionId) hudTabs.add(sessionId);
    lastSearch = { sessionId, query, results, provider, mode: 'images' };
    if (sessionId) searchPages.set(sessionId, { query, results, provider, mode: 'images' });
    const root = byId('hud-root');
    root.replaceChildren();
    const page = document.createElement('section');
    page.className = 'results-page';
    const sticky = document.createElement('div');
    sticky.className = 'sticky-search';
    sticky.append(makeSearchBox(query, 'images', true));
    page.append(sticky);
    const meta = document.createElement('div');
    meta.className = 'results-meta';
    const providerLabels = {
      duckduckgo: 'DuckDuckGo Images',
      bing: 'Bing Images',
      google: 'Google Images',
      'wikimedia-commons': 'Wikimedia Commons',
      none: 'источники не вернули результаты'
    };
    const providers = provider.split(',').map((source) => providerLabels[source] || source).join(' · ');
    const visibleResults = results.slice(0, selectedImageResultCount());
    meta.textContent = `${visibleResults.length
}${results.length > visibleResults.length ? ` из ${results.length
}` : ''
} изображений по запросу «${query
}» · ${providers
}`;
    page.append(meta);

    const filtersBar = document.createElement('div');
    filtersBar.className = 'image-filters-bar';

    const typeGroup = document.createElement('div');
    typeGroup.className = 'image-filter-group';
    for (const [value, label] of [['all', 'Все'], ['gif', 'GIF (анимация)'], ['photo', 'Фото'], ['transparent', 'Прозрачные']]) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `image-filter-chip${imageFilters.type === value ? ' active' : ''
}`;
      chip.textContent = label;
      chip.addEventListener('click', () => {
        if (imageFilters.type === value) return;
        imageFilters.type = value;
        executeImageSearch(sessionId, query);
      });
      typeGroup.append(chip);
    }

    const sizeSelect = document.createElement('select');
    sizeSelect.className = 'image-filter-chip';
    for (const [value, label] of [['all', 'Любой размер'], ['large', 'Большие'], ['medium', 'Средние'], ['small', 'Маленькие']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      sizeSelect.append(option);
    }
    sizeSelect.value = imageFilters.size;
    sizeSelect.addEventListener('change', (event) => {
      imageFilters.size = event.currentTarget.value;
      executeImageSearch(sessionId, query);
    });

    const countControl = document.createElement('label');
    countControl.className = 'image-results-count';
    countControl.textContent = 'Показывать: ';
    const countSelect = document.createElement('select');
    countSelect.className = 'image-result-count-select';
    for (const count of imageResultCounts) {
      const option = document.createElement('option');
      option.value = count;
      option.textContent = `${count
} картинок`;
      countSelect.append(option);
    }
    countSelect.value = String(selectedImageResultCount());
    countSelect.addEventListener('change', (event) => saveImageResultCount(event.currentTarget.value));
    countControl.append(countSelect);

    filtersBar.append(typeGroup, sizeSelect, countControl);
    page.append(filtersBar);

    if (!visibleResults.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Изображения не найдены. Попробуйте изменить запрос или фильтры.';
      page.append(empty);
    } else {
      for (const oldUrl of activeGridBlobUrls) URL.revokeObjectURL(oldUrl);
      activeGridBlobUrls = [];
      if (activeGifObserver) {
        activeGifObserver.disconnect();
        activeGifObserver = null;
      }

      const gifQueue = [];
      let activeGifFetches = 0;
      const runGifQueue = () => {
        while (activeGifFetches < 6 && gifQueue.length > 0) {
          const task = gifQueue.shift();
          activeGifFetches += 1;
          fetchProxiedImageBlob(task.url)
            .then((blob) => {
              if (!task.img.isConnected) return;
              if (!(blob.type || '').toLowerCase().includes('gif') && imageFilters.type !== 'gif') return;
              const blobUrl = URL.createObjectURL(blob);
              activeGridBlobUrls.push(blobUrl);
              task.img.src = blobUrl;
            })
            .catch(() => {})
            .finally(() => {
              activeGifFetches -= 1;
              runGifQueue();
            });
        }
      };

      activeGifObserver = new IntersectionObserver((entries, observer) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const img = entry.target;
          observer.unobserve(img);
          const gifUrl = img.dataset.gifUrl;
          if (!gifUrl) continue;
          gifQueue.push({ img, url: gifUrl });
          runGifQueue();
        }
      }, { rootMargin: '250px' });

      const grid = document.createElement('div');
      grid.className = 'image-results-grid';
      for (const result of visibleResults) {
        const card = document.createElement('article');
        card.className = 'image-result-card';
        const link = document.createElement('a');
        link.href = result.pageUrl;
        link.title = 'Нажмите для просмотра и скачивания';
        link.addEventListener('click', (event) => {
          event.preventDefault();
          if (event.ctrlKey || event.metaKey || event.button === 1) {
            electron.tabs.create(result.pageUrl);
          } else {
            openImagePreview(result);
          }
        });
        link.addEventListener('auxclick', (event) => {
          if (event.button === 1) {
            event.preventDefault();
            electron.tabs.create(result.pageUrl);
          }
        });
        const image = document.createElement('img');
        image.src = result.thumbnailUrl;
        image.alt = result.title;
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', () => card.remove());
        if (imageFilters.type === 'gif' || /\.gif(?:$|[?#])/i.test(result.imageUrl)) {
          image.dataset.gifUrl = result.imageUrl;
          activeGifObserver.observe(image);
        }
        const title = document.createElement('span');
        title.className = 'image-result-title';
        title.textContent = result.title;
        link.append(image, title);
        card.append(link);
        grid.append(card);
      }
      page.append(grid);
      const attribution = document.createElement('p');
      attribution.className = 'image-results-attribution';
      attribution.textContent = 'Нажмите на изображение для просмотра и скачивания. Условия использования изображений зависят от сайта.';
      page.append(attribution);
    }
    root.append(page);
    byId('terminal-url').value = query;
    setHud(true);
  }

  function rememberSearch(query) {
    if (!isPremium()) return;
    const history = readSearchHistory().filter((item) => item.toLowerCase() !== query.toLowerCase());
    history.unshift(query);
    localStorage.setItem('faronSearchHistory', JSON.stringify(history.slice(0, 8)));
  }

  function executeSearch(sessionId, query, mode = 'web') {
    if (activeRestriction) return;
    const normalized = String(query || '').trim();
    if (!normalized) {
      toast('Введите поисковый запрос.', true);
      return;
    }
    rememberSearch(normalized);
    if (mode === 'images') executeImageSearch(sessionId, normalized);
    else executeFarSearch(sessionId, normalized);
  }

  async function executeImageSearch(sessionId, query) {
    if (activeRestriction) return;
    if (sessionId) hudTabs.add(sessionId);
    byId('hud-root').replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'empty-state';
    loading.textContent = 'Ищем изображения в интернете...';
    byId('hud-root').append(loading);
    setHud(true);
    try {
      const data = await apiFetch(`/api/images?q=${encodeURIComponent(query)
}&type=${encodeURIComponent(imageFilters.type)
}&size=${encodeURIComponent(imageFilters.size)
}`);
      if (sessionId !== activeSessionId) return;
      renderImageSearchResults(sessionId, query, data.results || [], data.provider);
    } catch (error) {
      if (sessionId !== activeSessionId) return;
      const failed = document.createElement('section');
      failed.className = 'search-fallback';
      const message = document.createElement('p');
      message.textContent = `Не удалось найти изображения: ${error.message
}`;
      const retry = document.createElement('button');
      retry.textContent = 'Повторить поиск';
      retry.addEventListener('click', () => executeImageSearch(sessionId, query));
      failed.append(message, retry);
      byId('hud-root').replaceChildren(failed);
      byId('terminal-url').value = query;
      setHud(true);
      toast('Поиск изображений временно недоступен.', true);
    }
  }

  async function executeFarSearch(sessionId, query, attempt = 0) {
    if (activeRestriction) return;
    const normalized = String(query || '').trim();
    if (!normalized) {
      toast('Введите поисковый запрос.', true);
      return;
    }
    if (sessionId) hudTabs.add(sessionId);
    byId('hud-root').replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'empty-state';
    loading.textContent = 'FarSearch ищет в сети...';
    byId('hud-root').append(loading);
    setHud(true);
    try {
      const data = await apiFetch(`/api/search?q=${encodeURIComponent(normalized)
}`);
      if (sessionId !== activeSessionId) return;
      renderSearchResults(sessionId, normalized, data.results || [], data.provider);
      restoredSearchQueries.delete(sessionId);
    } catch (error) {
      if (sessionId !== activeSessionId) return;
      restoredSearchQueries.delete(sessionId);
      const transient = error.status === 502 || error.status === 503 ||
        error.status === 429 || error.name === 'AbortError' ||
        /failed to fetch|network|загрузк/i.test(error.message);
      if (attempt === 0 && transient) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (sessionId === activeSessionId) {
          await executeFarSearch(sessionId, normalized, 1);
          return;
        }
      }
      const root = byId('hud-root');
      root.replaceChildren();
      const failed = document.createElement('section');
      failed.className = 'search-fallback';
      const message = document.createElement('p');
      message.textContent = `FarSearch не получил выдачу: ${error.message
}`;
      const retry = document.createElement('button');
      retry.textContent = 'Повторить поиск';
      retry.addEventListener('click', () => executeFarSearch(sessionId, normalized));
      failed.append(message, retry);
      root.append(failed);
      byId('terminal-url').value = normalized;
      setHud(true);
      toast('Поиск FARON временно не получил результаты.', true);
    }
  }

  function restoreSearchIfNeeded(sessionId) {
    const query = restoredSearchQueries.get(sessionId);
    if (!query || searchRestoreInFlight.has(sessionId)) return;
    searchRestoreInFlight.add(sessionId);
    executeFarSearch(sessionId, query).finally(() => searchRestoreInFlight.delete(sessionId));
  }

  function navigateActive(input) {
    if (activeRestriction) return;
    const tab = getActiveTab();
    if (!tab) return;
    const value = input.trim();
    if (!value) return;
    const isUrl = /^(https?:\/\/)/i.test(value) ||
      (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(value) && !/\s/.test(value));
    if (!isUrl) {
      executeSearch(activeSessionId, value);
      return;
    }
    const searchState = searchPages.get(activeSessionId);
    if (hudTabs.has(activeSessionId) && searchState) {
      searchReturnStack.set(activeSessionId, {
        query: searchState.query,
        results: searchState.results,
        provider: searchState.provider,
        mode: searchState.mode
      });
      searchForwardStack.set(activeSessionId, value);
    }
    hudTabs.delete(activeSessionId);
    byId('hud-root').replaceChildren();
    byId('terminal-url').value = value;
    setHud(false);
    electron.tabs.navigate(tab.id, value);
  }

  function openModal(id) {
    if (activeRestriction && id !== 'support-modal') return;
    if (!document.querySelector('.modal-backdrop.open')) {
      restoreHudAfterModal = hudTabs.has(activeSessionId);
    }
    setHud(true);
    byId(id).classList.add('open');
  }

  function closeModal(id) {
    byId(id).classList.remove('open');
    if (id === 'tab-customize-modal') tabCustomizeTargetId = null;
    if (!document.querySelector('.modal-backdrop.open')) {
      setHud(activeRestriction ? true : restoreHudAfterModal);
    }
    updateSupportPolling();
  }

  async function loginOAuth(provider) {
    try {
      const status = await apiFetch('/api/auth/status');
      if (!status[provider]) {
        const name = provider === 'discord' ? 'Discord' : 'Google';
        byId('oauth-status').textContent = `${name
} OAuth не настроен. Добавьте реальные credentials в .env.`;
        toast(`${name
} OAuth не настроен. Проверьте .env.`, true);
        return;
      }
    } catch (error) {
      toast(error.message, true);
      return;
    }
    const popup = window.open(`${API_BASE
}/api/auth/${provider
}`, 'faron-oauth', 'width=520,height=720');
    if (!popup) {
      toast('Разрешите всплывающие окна для входа.', true);
      return;
    }
    oauthPopupWindow = popup;
  }

  function setUser(user) {
    currentUser = user;
    setAccountRestriction(getUserRestriction(user));
    const chip = byId('user-chip');
    chip.replaceChildren();
    if (user && user.avatar) {
      const image = document.createElement('img');
      image.src = user.avatar;
      image.alt = '';
      chip.append(image);
    }
    const label = document.createElement('span');
    label.textContent = user ? user.username : 'Гость';
    chip.append(label);
    const loginButton = byId('open-login-top');
    loginButton.textContent = user ? 'ПРОФИЛЬ' : 'ВХОД';
    loginButton.title = user ? 'Открыть профиль' : 'Войти в FARON Browser';
    byId('open-admin').hidden = !user || !['admin', 'moderator', 'helper'].includes(user.role);
    byId('support-inbox-open').hidden = !user ||
      (!user.supportRole && !['admin', 'moderator', 'helper'].includes(user.role));
    updatePremiumSettings();
    scheduleRenderSessions();
    byId('login-screen').classList.toggle('open', !user);
  }

  async function refreshProfile() {
    const content = byId('profile-content');
    content.replaceChildren();
    if (!authToken) {
      const text = document.createElement('p');
      text.textContent = 'Вы вошли как гость. Войдите через Discord или Google для использования профиля.';
      content.append(text);
      const loginDiscord = document.createElement('button');
      loginDiscord.textContent = 'Войти через Discord';
      loginDiscord.addEventListener('click', () => loginOAuth('discord'));
      const loginGoogle = document.createElement('button');
      loginGoogle.textContent = 'Войти через Google';
      loginGoogle.addEventListener('click', () => loginOAuth('google'));
      content.append(loginDiscord, loginGoogle);
      return;
    }
    try {
      const data = await apiFetch('/api/me');
      const u = data.user;
      setUser(u);

      const header = document.createElement('div');
      header.className = 'profile-header';
      if (u.avatar) {
        const img = document.createElement('img');
        img.className = 'profile-avatar';
        img.src = u.avatar;
        img.alt = '';
        header.append(img);
      } else {
        const fallback = document.createElement('div');
        fallback.className = 'profile-avatar';
        fallback.textContent = (u.username || 'F')[0].toUpperCase();
        header.append(fallback);
      }

      const roleLabels = { admin: 'Администратор', moderator: 'Модератор', helper: 'Хелпер', user: 'Пользователь' };
      const roleText = u.supportRole && u.role === 'user' ? 'Техподдержка' : (roleLabels[u.role] || u.role);
      const meta = document.createElement('div');
      meta.className = 'profile-meta';
      const nameEl = document.createElement('h3');
      nameEl.textContent = u.username;
      const subEl = document.createElement('p');
      subEl.textContent = `${u.provider.toUpperCase()
} · ${roleText
} · ${u.tier === 'premium' ? 'PREMIUM' : 'FREE'
} · ИИ ${u.aiLimit
}/день`;
      meta.append(nameEl, subEl);
      header.append(meta);
      content.append(header);

      const grid = document.createElement('div');
      grid.className = 'profile-tier-grid';

      const freeBox = document.createElement('div');
      freeBox.className = `profile-tier-box${u.tier !== 'premium' ? ' active-tier' : ''
}`;
      const freeTitle = document.createElement('h4');
      freeTitle.textContent = 'БАЗОВЫЙ ДОСТУП (ВСЕМ)';
      const freeList = document.createElement('ul');
      for (const item of [
        'Веб-поиск и до 100 картинок / GIF',
        'Скачивание в PNG, JPG, WebP и GIF',
        'AdBlock и турбо-загрузки файлов',
        '4 темы фона и закрепление вкладок',
        `Чат с FARON AI (${u.tier === 'premium' ? 'базовый' : `${u.aiLimit
}/день`
})`
      ]) {
        const li = document.createElement('li');
        li.textContent = item;
        freeList.append(li);
      }
      freeBox.append(freeTitle, freeList);

      const premBox = document.createElement('div');
      premBox.className = `profile-tier-box${u.tier === 'premium' ? ' active-tier' : ''
}`;
      const premTitle = document.createElement('h4');
      premTitle.textContent = u.tier === 'premium' ? 'PREMIUM · АКТИВЕН' : 'FARON PREMIUM';
      const premList = document.createElement('ul');
      for (const item of [
        `Увеличенный лимит ИИ (${u.tier === 'premium' ? `${u.aiLimit
}/день` : 'в 2× больше'
})`,
        'Свои обои и любой цвет акцента',
        '4 неоновые цветовые схемы',
        'Быстрые ссылки и история поиска',
        'Свои названия и цвета для вкладок'
      ]) {
        const li = document.createElement('li');
        li.textContent = item;
        premList.append(li);
      }
      premBox.append(premTitle, premList);

      grid.append(freeBox, premBox);
      content.append(grid);

      const actions = document.createElement('div');
      actions.className = 'settings-actions';
      const settingsBtn = document.createElement('button');
      settingsBtn.textContent = 'Оформление и настройки';
      settingsBtn.addEventListener('click', () => {
        closeModal('profile-modal');
        openModal('settings-modal');
      });
      const logout = document.createElement('button');
      logout.textContent = 'Выйти из аккаунта';
      logout.addEventListener('click', logoutUser);
      actions.append(settingsBtn, logout);
      content.append(actions);
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function logoutUser() {
    document.querySelectorAll('.modal-backdrop.open').forEach((modal) => modal.classList.remove('open'));
    if (authToken) {
      try {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      } catch (error) {
        toast(`Серверный выход не завершился: ${error.message
}`, true);
      }
    }
    authToken = null;
    browserAccessEnabled = false;
    try {
      await electron.auth.setBrowserAccess(null);
    } catch (error) {
      toast(`Не удалось закрыть доступ к браузеру: ${error.message
}`, true);
    }
    try {
      await electron.auth.clearToken();
    } catch (error) {
      toast(`Не удалось очистить сохранённый токен: ${error.message
}`, true);
    }
    localStorage.removeItem('faronToken');
    if (accountStatusTimer) window.clearInterval(accountStatusTimer);
    accountStatusTimer = null;
    setUser(null);
    byId('login-screen').classList.add('open');
    toast('Вы вышли из аккаунта.');
  }

  function appendChatLine(author, text, isError = false) {
    const line = document.createElement('p');
    line.style.whiteSpace = 'pre-wrap';
    line.style.color = isError ? '#ffb1bc' : '#bbccbf';
    const strong = document.createElement('strong');
    strong.style.color = isError ? '#ff7185' : 'var(--green)';
    strong.textContent = `${author
}: `;
    line.append(strong, document.createTextNode(text));
    byId('chat-log').append(line);
    byId('chat-log').scrollTop = byId('chat-log').scrollHeight;
  }

  async function sendChat() {
    if (activeRestriction) return;
    if (chatBusy) return;
    if (!authToken) {
      toast('Войдите через Discord или Google, чтобы пользоваться FARON AI.', true);
      byId('login-screen').classList.add('open');
      return;
    }
    const input = byId('chat-input');
    const message = input.value.trim();
    if (!message) return;
    chatBusy = true;
    input.value = '';
    appendChatLine(currentUser ? currentUser.username : 'Вы', message);
    try {
      const data = await apiFetch('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ message })
      });
      appendChatLine('FARON AI', data.answer);
      if (Number.isInteger(data.remaining)) toast(`Осталось запросов сегодня: ${data.remaining
}`);
    } catch (error) {
      appendChatLine('FARON AI', error.message, true);
    } finally {
      chatBusy = false;
    }
  }

  let pendingModeration = null;

  function openModerationModal(user, action) {
    pendingModeration = { user, action };
    const titleEl = byId('moderation-modal-title');
    const infoEl = byId('moderation-target-info');
    const durationSec = byId('moderation-duration-section');
    const presetsEl = byId('moderation-presets');
    const durationInput = byId('moderation-duration');
    const reasonSec = byId('moderation-reason-section');
    const reasonInput = byId('moderation-reason');
    const limitSec = byId('moderation-limit-section');
    const limitInput = byId('moderation-limit');
    const confirmBtn = byId('moderation-confirm-btn');

    presetsEl.replaceChildren();
    reasonInput.value = '';

    const titles = {
      ban: 'БЛОКИРОВКА ПОЛЬЗОВАТЕЛЯ',
      mute: 'МУТ ПОЛЬЗОВАТЕЛЯ',
      warn: 'ПРЕДУПРЕЖДЕНИЕ',
      'set-ai-limit': 'ЛИМИТ ИИ'
    };
    titleEl.textContent = titles[action] || 'МОДЕРАЦИЯ';
    infoEl.textContent = `Пользователь: ${user.username
} (${user.id
})`;

    if (action === 'ban' || action === 'mute') {
      durationSec.hidden = false;
      reasonSec.hidden = false;
      limitSec.hidden = true;
      const isBan = action === 'ban';
      durationInput.min = isBan ? '0' : '1';
      durationInput.max = isBan ? '43200' : '10080';
      durationInput.value = isBan ? '60' : '60';
      const presets = isBan
        ? [[10, '10 мин'], [60, '1 час'], [1440, '1 день'], [10080, '7 дней'], [43200, '30 дней'], [0, 'Навсегда']]
        : [[10, '10 мин'], [60, '1 час'], [1440, '1 день'], [10080, '7 дней']];
      for (const [mins, label] of presets) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `mod-preset-btn${mins === 60 ? ' active' : ''
}`;
        btn.textContent = label;
        btn.addEventListener('click', () => {
          durationInput.value = String(mins);
          presetsEl.querySelectorAll('.mod-preset-btn').forEach((b) => b.classList.toggle('active', b === btn));
        });
        presetsEl.append(btn);
      }
      confirmBtn.textContent = isBan ? 'Заблокировать' : 'Выдать мут';
      confirmBtn.className = 'mod-submit-danger';
    } else if (action === 'warn') {
      durationSec.hidden = true;
      reasonSec.hidden = false;
      limitSec.hidden = true;
      confirmBtn.textContent = 'Выдать предупреждение';
      confirmBtn.className = '';
    } else if (action === 'set-ai-limit') {
      durationSec.hidden = true;
      reasonSec.hidden = true;
      limitSec.hidden = false;
      limitInput.value = String(user.aiLimit);
      confirmBtn.textContent = 'Сохранить лимит';
      confirmBtn.className = '';
    }

    openModal('moderation-modal');
  }

  async function submitModerationModal() {
    if (!pendingModeration) return;
    const { user, action } = pendingModeration;
    const body = { userId: user.id, action };

    if (action === 'ban' || action === 'mute') {
      const duration = Number(byId('moderation-duration').value);
      const maxMin = action === 'ban' ? 43200 : 10080;
      const minMin = action === 'ban' ? 0 : 1;
      if (!Number.isInteger(duration) || duration < minMin || duration > maxMin) {
        toast(`Укажите длительность от ${minMin
} до ${maxMin
} минут.`, true);
        return;
      }
      body.durationMinutes = duration;
      body.reason = byId('moderation-reason').value.trim().slice(0, 300);
    } else if (action === 'warn') {
      body.reason = byId('moderation-reason').value.trim().slice(0, 300);
    } else if (action === 'set-ai-limit') {
      const limit = Number(byId('moderation-limit').value);
      if (!Number.isInteger(limit) || limit < 0 || limit > 500) {
        toast('Укажите целый лимит от 0 до 500.', true);
        return;
      }
      body.limit = limit;
    }

    try {
      const result = await apiFetch('/api/admin/moderate', {
        method: 'POST',
        body: JSON.stringify(body)
      });
      closeModal('moderation-modal');
      pendingModeration = null;
      toast(`Выполнено: ${action
}.`);
      await loadAdminUsers();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function performAdminAction(user, action) {
    if (['ban', 'mute', 'warn', 'set-ai-limit'].includes(action)) {
      openModerationModal(user, action);
      return;
    }
    try {
      const result = await apiFetch('/api/admin/moderate', {
        method: 'POST',
        body: JSON.stringify({ userId: user.id, action })
      });
      toast(`Выполнено: ${action
}. Новый лимит ИИ: ${result.user.aiLimit
}/день.`);
      await loadAdminUsers();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function loadAdminUsers() {
    const content = byId('admin-content');
    content.textContent = 'Загрузка данных...';
    try {
      const data = await apiFetch('/api/admin/users');
      content.replaceChildren();
      if (!data.users.length) {
        content.textContent = 'Пользователей пока нет.';
        return;
      }
      const admin = currentUser && currentUser.role === 'admin';
      for (const user of data.users) {
        const row = document.createElement('div');
        row.className = 'download-item';
        const label = document.createElement('p');
        const premiumSource = user.premiumRole ? ' · роль Premium'
          : user.boosting ? ' · бустер'
            : user.premiumSource === 'admin' ? ' · Premium админа' : '';
        label.textContent = `${user.username
} (${user.id
}) · ${user.status
} · ${user.tier
} · ${user.role
} · ИИ ${user.aiLimit
}/день${premiumSource
}`;
        row.append(label);

        const actions = [
          ['warn', 'Предупредить'],
          ['mute', 'Мут']
        ];
        const isHelper = currentUser && currentUser.role === 'helper';
        if (admin) {
          actions.push([user.status === 'banned' ? 'unban' : 'ban', user.status === 'banned' ? 'Разбанить' : 'Бан']);
          actions.push(
            [user.boosting ? 'boost-premium'
              : user.premiumRole ? 'role-premium'
                : user.premiumSource === 'admin' ? 'revoke-premium' : 'grant-premium',
              user.boosting ? 'Premium за буст'
                : user.premiumRole ? 'Premium по роли Discord'
                  : user.premiumSource === 'admin' ? 'Забрать Premium' : 'Выдать Premium'],
            ['adjust-ai-limit', 'ИИ +10'],
            ['adjust-ai-limit', 'ИИ −10'],
            ['set-ai-limit', 'Задать лимит'],
            ['reset-ai-limit', 'Сбросить лимит']
          );
        } else if (!isHelper && user.status !== 'banned') {
          actions.push(['ban', 'Бан']);
        }
        for (const [action, title] of actions) {
          if (action === 'boost-premium' || action === 'role-premium') {
            const button = document.createElement('button');
            button.textContent = title;
            button.disabled = true;
            row.append(button);
            continue;
          }
          if (action === 'unban' && user.status !== 'banned') continue;
          if (action === 'ban' && user.status === 'banned') continue;
          const button = document.createElement('button');
          button.textContent = title;
          if (action === 'adjust-ai-limit') {
            button.addEventListener('click', async () => {
              const delta = title.includes('+') ? 10 : -10;
              try {
                await apiFetch('/api/admin/moderate', {
                  method: 'POST',
                  body: JSON.stringify({ userId: user.id, action, delta })
                });
                await loadAdminUsers();
              } catch (error) {
                toast(error.message, true);
              }
            });
          } else {
            button.addEventListener('click', () => performAdminAction(user, action));
          }
          row.append(button);
        }
        if (admin && user.role !== 'admin') {
          const roleSelect = document.createElement('select');
          roleSelect.className = 'admin-role-select';
          for (const [val, text] of [['user', 'Пользователь'], ['helper', 'Хелпер'], ['moderator', 'Модератор']]) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = text;
            roleSelect.append(opt);
          }
          roleSelect.value = ['user', 'helper', 'moderator'].includes(user.role) ? user.role : 'user';
          roleSelect.addEventListener('change', async (ev) => {
            try {
              await apiFetch('/api/admin/moderate', {
                method: 'POST',
                body: JSON.stringify({ userId: user.id, action: 'set-role', role: ev.currentTarget.value })
              });
              toast(`Роль для ${user.username
} обновлена.`);
              await loadAdminUsers();
            } catch (error) {
              toast(error.message, true);
              await loadAdminUsers();
            }
          });
          row.append(roleSelect);
        }
        content.append(row);
      }
    } catch (error) {
      content.textContent = error.message;
      toast(error.message, true);
    }
  }

  async function openAdmin() {
    if (!currentUser || !['admin', 'moderator', 'helper'].includes(currentUser.role)) {
      toast('Админ-панель доступна только сотрудникам.', true);
      return;
    }
    openModal('admin-modal');
    await loadAdminUsers();
  }

  async function sendSupport() {
    const message = byId('support-message').value.trim();
    if (!message) {
      toast('Введите сообщение.', true);
      return;
    }
    try {
      const data = await apiFetch('/api/support', { method: 'POST', body: JSON.stringify({ message }) });
      byId('support-status').textContent = data.message;
      byId('support-message').value = '';
      await loadMySupportMessages();
    } catch (error) {
      byId('support-status').textContent = error.message;
      toast(error.message, true);
    }
  }

  function renderSupportMessages(container, messages) {
    container.replaceChildren();
    if (!messages.length) {
      container.textContent = 'Сообщений пока нет.';
      return;
    }
    for (const message of messages) {
      const item = document.createElement('div');
      item.className = `support-message${message.senderRole === 'support' ? ' from-staff' : ''
}`;
      const meta = document.createElement('span');
      meta.className = 'support-message-meta';
      const date = new Date(message.createdAt);
      meta.textContent = `${message.senderName || message.username || 'Участник'
} · ${
        Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ru-RU')

}`;
      const text = document.createElement('div');
      text.textContent = message.message;
      item.append(meta, text);
      container.append(item);
    }
    container.scrollTop = container.scrollHeight;
  }

  function formatTicketStatusText(ticket) {
    if (!ticket || ticket.status === 'open') return { cls: 'open', text: 'Тикет открыт' };
    if (ticket.status === 'escalated') return { cls: 'escalated', text: 'Передан администраторам' };
    return { cls: 'closed', text: 'Тикет закрыт' };
  }

  async function startNewSupportTicket() {
    try {
      await apiFetch('/api/support/new', { method: 'POST' });
      byId('support-status').textContent = '';
      await loadMySupportMessages();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function loadMySupportMessages(quiet = false) {
    try {
      const data = await apiFetch('/api/support/messages');
      const statusEl = byId('support-ticket-status');
      const info = formatTicketStatusText(data.ticket);
      const isClosed = Boolean(data.ticket && data.ticket.status === 'closed');
      statusEl.replaceChildren();
      const badge = document.createElement('span');
      badge.className = `ticket-badge ${info.cls
}`;
      badge.textContent = info.text;
      statusEl.append(badge);
      if (isClosed) {
        statusEl.append(document.createTextNode(' · Чат скрыт. Начните новый тикет для нового вопроса.'));
      }
      byId('support-chat-log').hidden = isClosed;
      byId('support-message').hidden = isClosed;
      byId('send-support').hidden = isClosed;
      byId('start-new-ticket').hidden = !isClosed;
      if (!isClosed) renderSupportMessages(byId('support-chat-log'), data.messages || []);
      else byId('support-chat-log').replaceChildren();
    } catch (error) {
      if (!quiet) {
        byId('support-status').textContent = error.message;
        toast(error.message, true);
      }
    }
  }

  function renderSupportThreads(conversations) {
    const list = byId('support-thread-list');
    list.replaceChildren();
    if (!conversations.length) {
      list.textContent = 'Новых обращений пока нет.';
      return;
    }
    for (const conversation of conversations) {
      const button = document.createElement('button');
      button.className = `support-thread-button${conversation.userId === activeSupportUserId ? ' active' : ''
}`;
      button.dataset.userId = conversation.userId;
      button.setAttribute('aria-pressed', String(conversation.userId === activeSupportUserId));
      const name = document.createElement('strong');
      const tag = conversation.status === 'closed' ? '[ЗАКРЫТ] ' : conversation.status === 'escalated' ? '[ПЕРЕДАН] ' : '[ОТКРЫТ] ';
      name.textContent = `${tag
}${conversation.username
} · ${conversation.userId
}`;
      const preview = document.createElement('span');
      preview.textContent = `${conversation.lastMessage
} · ${conversation.messageCount
} сообщ.`;
      button.append(name, preview);
      button.addEventListener('click', () => loadSupportThread(conversation.userId));
      list.append(button);
    }
  }

  let activeSupportTicketStatus = 'open';

  async function updateSupportTicketStatus(status) {
    if (!activeSupportUserId) return;
    try {
      await apiFetch(`/api/support/inbox/${encodeURIComponent(activeSupportUserId)
}/status`, {
        method: 'POST',
        body: JSON.stringify({ status })
      });
      await loadSupportInbox(true);
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function loadSupportThread(userId, quiet = false) {
    try {
      const data = await apiFetch(`/api/support/inbox/${encodeURIComponent(userId)
}`);
      activeSupportUserId = data.user.id;
      const ticket = data.ticket || { status: 'open' };
      activeSupportTicketStatus = ticket.status || 'open';
      byId('support-thread-title').textContent = `${data.user.username
} · ${data.user.id
}`;
      const badge = byId('support-ticket-badge');
      const info = formatTicketStatusText(ticket);
      badge.className = `ticket-badge ${info.cls
}`;
      badge.textContent = info.text;
      badge.hidden = false;
      byId('ticket-escalate-btn').disabled = activeSupportTicketStatus === 'escalated';
      byId('ticket-toggle-btn').disabled = false;
      byId('ticket-toggle-btn').textContent = activeSupportTicketStatus === 'closed' ? 'Открыть тикет' : 'Закрыть тикет';
      byId('send-support-reply').disabled = false;
      byId('support-reply').disabled = false;
      byId('support-thread-list').querySelectorAll('.support-thread-button').forEach((button) => {
        const selected = button.dataset.userId === activeSupportUserId;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
      });
      renderSupportMessages(byId('support-thread-messages'), data.messages || []);
    } catch (error) {
      if (!quiet) toast(error.message, true);
    }
  }

  async function loadSupportInbox(quiet = false) {
    try {
      const data = await apiFetch('/api/support/inbox');
      const conversations = data.conversations || [];
      activeSupportUserId = conversations.some((item) => item.userId === activeSupportUserId)
        ? activeSupportUserId
        : conversations[0]?.userId || null;
      renderSupportThreads(conversations);
      if (activeSupportUserId) {
        await loadSupportThread(activeSupportUserId, quiet);
      } else {
        activeSupportUserId = null;
        byId('support-thread-title').textContent = 'Новых обращений нет';
        byId('support-ticket-badge').hidden = true;
        byId('ticket-escalate-btn').disabled = true;
        byId('ticket-toggle-btn').disabled = true;
        byId('support-thread-messages').textContent = '';
        byId('send-support-reply').disabled = true;
        byId('support-reply').disabled = true;
      }
    } catch (error) {
      if (!quiet) {
        byId('support-thread-list').textContent = error.message;
        toast(error.message, true);
      }
    }
  }

  async function sendSupportReply() {
    const message = byId('support-reply').value.trim();
    if (!activeSupportUserId || !message) {
      toast('Выберите обращение и напишите ответ.', true);
      return;
    }
    try {
      await apiFetch(`/api/support/inbox/${encodeURIComponent(activeSupportUserId)
}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message })
      });
      byId('support-reply').value = '';
      await loadSupportInbox(true);
    } catch (error) {
      toast(error.message, true);
    }
  }

  function updateSupportPolling() {
    const shouldPoll = byId('support-modal').classList.contains('open') ||
      byId('support-inbox-modal').classList.contains('open');
    if (!shouldPoll) {
      if (supportRefreshTimer) window.clearInterval(supportRefreshTimer);
      supportRefreshTimer = null;
      return;
    }
    if (supportRefreshTimer) return;
    supportRefreshTimer = window.setInterval(() => {
      if (byId('support-modal').classList.contains('open')) loadMySupportMessages(true);
      if (byId('support-inbox-modal').classList.contains('open')) loadSupportInbox(true);
    }, 5000);
  }

  function openSupport() {
    openModal('support-modal');
    loadMySupportMessages();
    updateSupportPolling();
  }

  function openSupportInbox() {
    openModal('support-inbox-modal');
    loadSupportInbox();
    updateSupportPolling();
  }

  function addDownloadEvent(event, message) {
      const list = byId('downloads-list');
      if (list.textContent === 'Загрузок пока нет.') list.replaceChildren();
      let item = list.querySelector(`[data-download-id="${CSS.escape(event.id)
}"]`);
      if (!item) {
        item = document.createElement('div');
        item.className = 'download-item';
        item.dataset.downloadId = event.id;
        const name = document.createElement('div');
        name.className = 'download-name';
        item.append(name);
        const progress = document.createElement('progress');
        progress.max = 100;
        progress.value = 0;
        item.append(progress);
        const status = document.createElement('div');
        status.className = 'download-status';
        item.append(status);
        list.prepend(item);
      }
      item.querySelector('.download-name').textContent = event.filename || 'Файл';
      if (typeof event.totalBytes === 'number' && event.totalBytes > 0) {
        item.querySelector('progress').value = Math.min(100, (event.receivedBytes || 0) / event.totalBytes * 100);
      }
      item.querySelector('.download-status').textContent = message;

      let actions = item.querySelector('.download-actions');
      if (event.path && event.state === 'completed') {
        if (!actions) {
          actions = document.createElement('div');
          actions.className = 'download-actions';
          const openFile = document.createElement('button');
          openFile.textContent = 'Открыть файл';
          openFile.addEventListener('click', () => electron.downloads.openFile(event.path));
          const openFolder = document.createElement('button');
          openFolder.textContent = 'Открыть папку';
          openFolder.addEventListener('click', () => electron.downloads.showInFolder(event.path));
          actions.append(openFile, openFolder);
          item.append(actions);
        }
      } else if (event.state === 'progressing') {
        if (!actions) {
          actions = document.createElement('div');
          actions.className = 'download-actions';
          const cancelBtn = document.createElement('button');
          cancelBtn.textContent = 'Отменить';
          cancelBtn.addEventListener('click', () => {
            electron.downloads.cancel(event.id);
            cancelBtn.disabled = true;
            cancelBtn.textContent = 'Отменяется...';
          });
          actions.append(cancelBtn);
          item.append(actions);
        }
      } else if (event.state === 'interrupted') {
        if (!actions) {
          actions = document.createElement('div');
          actions.className = 'download-actions';
          const retryHint = document.createElement('span');
          retryHint.textContent = 'Загрузка прервана';
          actions.append(retryHint);
          item.append(actions);
        }
      }
    }

  async function refreshExtensions() {
    const list = byId('extension-list');
    list.replaceChildren();
    const extensions = await electron.extensions.list();
    if (!extensions.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Расширения ещё не установлены.';
      list.append(empty);
      return;
    }
    for (const extension of extensions) {
      const row = document.createElement('div');
      row.className = 'extension-row';
      const label = document.createElement('span');
      label.textContent = `${extension.name
} · ${extension.version
}`;
      const remove = document.createElement('button');
      remove.textContent = 'Удалить';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Удалить расширение «${extension.name
}»?`)) return;
        try {
          await electron.extensions.remove(extension.id);
          await refreshExtensions();
          toast(`Расширение «${extension.name
}» удалено.`);
        } catch (error) {
          toast(`Не удалось удалить расширение: ${error.message
}`, true);
        }
      });
      row.append(label, remove);
      list.append(row);
    }
  }

  async function saveWallpaper(event, storageKey, label) {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    if (!file) return;
    if (!isPremium()) {
      input.value = '';
      toast('Свои обои доступны в FARON Premium.', true);
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
        file.size > 512 * 1024) {
      input.value = '';
      toast('Выберите PNG, JPEG или WebP размером не более 512 КБ.', true);
      return;
    }
    try {
      const wallpaper = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Не удалось прочитать файл изображения.'));
        reader.readAsDataURL(file);
      });
      if (typeof wallpaper !== 'string' || !getSavedWallpaperValue(wallpaper)) {
        throw new Error('Файл изображения имеет неподдерживаемый формат.');
      }
      localStorage.setItem(storageKey, wallpaper);
      applyAppearance();
      refreshHomeIfVisible();
      toast(`${label
} сохранены на этом устройстве.`);
    } catch (error) {
      toast(`Не удалось сохранить обои: ${error.message
}`, true);
    } finally {
      input.value = '';
    }
  }

  function getSavedWallpaperValue(wallpaper) {
    return /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(wallpaper) &&
      wallpaper.length <= 750000;
  }

  function setSidebarCollapsed(collapsed) {
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    const toggle = byId('sidebar-toggle');
    if (toggle) {
      toggle.textContent = collapsed ? '❯' : '☰';
      toggle.title = collapsed ? 'Показать боковую панель' : 'Скрыть боковую панель';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-expanded', String(!collapsed));
    }

    if (electron.tabs.setSidebarCollapsed) {
      electron.tabs.setSidebarCollapsed(collapsed).catch(() => {});
    }
  }

  function bindEvents() {

    setSidebarCollapsed(localStorage.getItem('faronSidebarCollapsed') === 'true');
    byId('sidebar-toggle').addEventListener('click', () => {
      const collapsed = !document.body.classList.contains('sidebar-collapsed');
      setSidebarCollapsed(collapsed);
      localStorage.setItem('faronSidebarCollapsed', String(collapsed));
    });
    updateStartupSettings();
    window.addEventListener('beforeunload', saveLastSession);
    electron.tabs.onCreated(applyTabUpdate);
    electron.tabs.onUpdated(applyTabUpdate);
    electron.tabs.onClosed(({ id }) => {
      sessions.delete(id);
      hudTabs.delete(id);
      searchPages.delete(id);
      restoredSearchQueries.delete(id);
      tabKeys.delete(id);
      const pinnedKey = pinnedTabs.get(id);
      pinnedTabs.delete(id);
      if (pinnedKey) {
        pinnedTabRecords = pinnedTabRecords.filter((record) => record.key !== pinnedKey);
        savePinnedTabRecords();
      }
      scheduleRenderSessions();
      scheduleSaveLastSession();
    });
    electron.tabs.onActivated((tab) => {
      applyTabUpdate(tab);
      activeSessionId = tab.id;
      scheduleSaveLastSession();
      if (activeRestriction) {
        setHud(true);
        updateNavigationButtons(tab);
        scheduleRenderSessions();
        return;
      }
      if (tab.url === 'about:blank' && !hudTabs.has(tab.id)) {
        hudTabs.add(tab.id);
      }
      if (hudTabs.has(tab.id)) {
        const searchState = searchPages.get(tab.id);
        if (searchState) {
          renderSearchResults(tab.id, searchState.query, searchState.results, searchState.provider, searchState.mode);
        } else if (restoredSearchQueries.has(tab.id)) {
          restoreSearchIfNeeded(tab.id);
        } else {
          renderHUDHome(tab.id);
        }
      }
      else {
        byId('terminal-url').value = tab.url || '';
        byId('hud-root').replaceChildren();
        setHud(false);
      }
      updateNavigationButtons(tab);
      scheduleRenderSessions();
    });
    electron.downloads.onStarted((event) => addDownloadEvent(event, 'Загрузка началась'));
    electron.downloads.onProgress((event) => {
      if (event.state === 'interrupted') {
        addDownloadEvent(event, 'Загрузка прервана');
        return;
      }
      const receivedMb = (event.receivedBytes / (1024 * 1024)).toFixed(1);
      const speedMb = event.speedBytesPerSec ? ` · ${(event.speedBytesPerSec / (1024 * 1024)).toFixed(1)
} МБ/с` : '';
      if (event.totalBytes > 0) {
        const percent = Math.round(event.receivedBytes / event.totalBytes * 100);
        const totalMb = (event.totalBytes / (1024 * 1024)).toFixed(1);
        addDownloadEvent(event, `${percent
}% (${receivedMb
} / ${totalMb
} МБ${speedMb
})`);
      } else {
        addDownloadEvent(event, `Скачано ${receivedMb
} МБ${speedMb
}`);
      }
    });
    electron.downloads.onDone((event) => {
      addDownloadEvent(event, event.state === 'completed' ? `Готово: ${event.path || event.filename
}` : `Завершено: ${event.state
}`);
    });
    electron.onServerError((message) => toast(`Ошибка локального API: ${message
}`, true));
    window.addEventListener('message', async (event) => {
      const trustedOrigins = new Set([API_BASE, 'http://localhost:3000']);
      if (!oauthPopupWindow || event.source !== oauthPopupWindow ||
          !trustedOrigins.has(event.origin) || !event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'faron-auth' &&
          typeof event.data.token === 'string' &&
          /^[a-f0-9]{64}$/i.test(event.data.token) &&
          event.data.user &&
          typeof event.data.user.username === 'string') {
        try {
            browserAccessEnabled = await electron.auth.setBrowserAccess(event.data.token);
          await electron.auth.saveToken(event.data.token);
        } catch (error) {
          browserAccessEnabled = false;
          electron.auth.setBrowserAccess(null).catch((disableError) => toast(disableError.message, true));
          toast(`Не удалось безопасно сохранить вход: ${error.message
}`, true);
          return;
        }
        authToken = event.data.token;
        localStorage.removeItem('faronToken');
        setUser(event.data.user);
        if (event.data.restriction) setAccountRestriction(event.data.restriction);
        startAccountStatusPolling();
        oauthPopupWindow = null;
        toast(event.data.restriction
          ? 'Вход выполнен, но для аккаунта действуют ограничения.'
          : `Добро пожаловать, ${event.data.user.username
}!`,
        Boolean(event.data.restriction));
      } else if (event.data.type === 'faron-auth-error' && typeof event.data.error === 'string') {
        byId('oauth-status').textContent = event.data.error;
        toast(event.data.error, true);
        oauthPopupWindow = null;
      }
    });

    byId('window-minimize').addEventListener('click', () => electron.window.minimize());
    byId('window-maximize').addEventListener('click', () => electron.window.maximize());
    byId('window-close').addEventListener('click', () => electron.window.close());
    byId('new-tab').addEventListener('click', async () => {
      if (activeRestriction) return;
      const id = await electron.tabs.create('about:blank');
      tabKeys.set(id, makeTabKey());
      hudTabs.add(id);
      renderHUDHome(id);
    });
    byId('nav-back').addEventListener('click', () => {
      if (activeRestriction) return;
      if (!activeSessionId) return;
      const searchState = searchReturnStack.get(activeSessionId);
      if (searchState) {
        hudTabs.add(activeSessionId);
        searchReturnStack.delete(activeSessionId);
        renderSearchResults(activeSessionId, searchState.query, searchState.results, searchState.provider, searchState.mode);
        return;
      }
      if (hudTabs.has(activeSessionId)) {
        hudTabs.delete(activeSessionId);
        byId('hud-root').replaceChildren();
        setHud(false);
      }
      electron.tabs.back(activeSessionId);
    });
    byId('nav-forward').addEventListener('click', () => {
      if (activeRestriction) return;
      if (!activeSessionId) return;
      const forwardUrl = searchForwardStack.get(activeSessionId);
      if (forwardUrl) {
        searchForwardStack.delete(activeSessionId);
        navigateActive(forwardUrl);
        return;
      }
      if (hudTabs.has(activeSessionId)) {
        hudTabs.delete(activeSessionId);
        byId('hud-root').replaceChildren();
        setHud(false);
      }
      electron.tabs.forward(activeSessionId);
    });
    byId('nav-reload').addEventListener('click', () => {
      if (!activeRestriction && activeSessionId) electron.tabs.reload(activeSessionId);
    });
    byId('terminal-url').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') navigateActive(event.currentTarget.value);
    });
    const showSettings = () => {
      openModal('settings-modal');
      refreshExtensions().catch((error) =>
        toast(`Не удалось загрузить список расширений: ${error.message
}`, true)
      );
    };
    byId('open-settings').addEventListener('click', showSettings);
    byId('open-settings-top').addEventListener('click', showSettings);
    byId('install-extension').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await electron.extensions.install();
        if (result.cancelled) return;
        await refreshExtensions();
        toast(`Расширение «${result.extension.name
}» установлено.`);
      } catch (error) {
        toast(`Не удалось установить расширение: ${error.message
}`, true);
      } finally {
        button.disabled = false;
      }
    });
    byId('open-profile').addEventListener('click', () => {
      openModal('profile-modal');
      refreshProfile();
    });
    byId('open-login-top').addEventListener('click', () => {
      if (currentUser) {
        openModal('profile-modal');
        refreshProfile();
      } else {
        byId('login-screen').classList.add('open');
      }
    });
    byId('open-admin').addEventListener('click', openAdmin);
    byId('open-support').addEventListener('click', openSupport);
    byId('restriction-support').addEventListener('click', openSupport);
    byId('restriction-logout').addEventListener('click', logoutUser);
    byId('support-inbox-open').addEventListener('click', openSupportInbox);
    byId('send-support-reply').addEventListener('click', sendSupportReply);
    byId('ticket-escalate-btn').addEventListener('click', () => updateSupportTicketStatus('escalated'));
    byId('ticket-toggle-btn').addEventListener('click', () => updateSupportTicketStatus(activeSupportTicketStatus === 'closed' ? 'open' : 'closed'));
    byId('open-chat').addEventListener('click', () => openModal('chat-modal'));
    byId('open-downloads').addEventListener('click', () => openModal('downloads-modal'));
    document.querySelectorAll('.modal-close, .modal-cancel-btn').forEach((button) => {
      button.addEventListener('click', () => closeModal(button.dataset.close));
    });
    byId('moderation-confirm-btn').addEventListener('click', submitModerationModal);
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (event) => {
        if (event.target === backdrop) closeModal(backdrop.id);
      });
    });
    byId('login-discord').addEventListener('click', () => loginOAuth('discord'));
    byId('login-google').addEventListener('click', () => loginOAuth('google'));
    byId('send-chat').addEventListener('click', sendChat);
    byId('chat-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendChat();
      }
    });
    byId('send-support').addEventListener('click', sendSupport);
    byId('start-new-ticket').addEventListener('click', startNewSupportTicket);
    byId('clear-session').addEventListener('click', logoutUser);
    byId('theme-select').addEventListener('change', (event) => {
      if (!currentUser || currentUser.tier !== 'premium' || !themes[event.currentTarget.value]) {
        event.currentTarget.value = 'matrix';
        toast('Неоновые темы доступны в FARON Premium.', true);
        return;
      }
      localStorage.setItem('faronTheme', event.currentTarget.value);
      localStorage.removeItem('faronCustomAccent');
      applyTheme();
    });
    byId('home-background-select').addEventListener('change', (event) => {
      const preset = event.currentTarget.value;
      if (!Object.hasOwn(homeBackgrounds, preset)) {
        event.currentTarget.value = 'matrix';
        toast('Выберите доступный фон начальной страницы.', true);
        return;
      }
      localStorage.setItem('faronHomeBackground', preset);
      applyAppearance();
      refreshHomeIfVisible();
    });
    byId('sidebar-background-select').addEventListener('change', (event) => {
      const preset = event.currentTarget.value;
      if (!Object.hasOwn(sidebarBackgrounds, preset)) {
        event.currentTarget.value = 'matrix';
        toast('Выберите доступный фон боковой панели.', true);
        return;
      }
      localStorage.setItem('faronSidebarBackground', preset);
      applyAppearance();
    });
    byId('home-wallpaper').addEventListener('change', (event) =>
      saveWallpaper(event, 'faronHomeWallpaper', 'Обои главной')
    );
    byId('sidebar-wallpaper').addEventListener('change', (event) =>
      saveWallpaper(event, 'faronSidebarWallpaper', 'Обои боковой панели')
    );
    byId('clear-home-wallpaper').addEventListener('click', () => {
      if (!isPremium()) {
        toast('Свои обои доступны в FARON Premium.', true);
        return;
      }
      localStorage.removeItem('faronHomeWallpaper');
      applyAppearance();
      refreshHomeIfVisible();
      toast('Обои начальной страницы удалены.');
    });
    byId('clear-sidebar-wallpaper').addEventListener('click', () => {
      if (!isPremium()) {
        toast('Свои обои доступны в FARON Premium.', true);
        return;
      }
      localStorage.removeItem('faronSidebarWallpaper');
      applyAppearance();
      toast('Обои боковой панели удалены.');
    });
    byId('custom-accent-color').addEventListener('input', (event) => {
      const color = event.currentTarget.value;
      if (!isPremium() || !/^#[0-9a-f]{6}$/i.test(color)) {
        toast('Свой цвет акцента доступен в FARON Premium.', true);
        return;
      }
      localStorage.setItem('faronCustomAccent', color);
      applyTheme();
    });
    byId('reset-custom-accent').addEventListener('click', () => {
      if (!isPremium()) {
        toast('Свой цвет акцента доступен в FARON Premium.', true);
        return;
      }
      localStorage.removeItem('faronCustomAccent');
      applyTheme();
    });
    byId('search-engine-select').addEventListener('change', (event) => {
      const engine = event.currentTarget.value;
      if (!searchEngines.has(engine)) {
        event.currentTarget.value = 'farsearch';
        toast('Выберите доступную поисковую систему.', true);
        return;
      }
      localStorage.setItem('faronSearchEngine', engine);
      const engineLabels = { farsearch: 'FarSearch' };
      toast(`Поисковая система: ${engineLabels[engine]
}.`);
    });
    byId('premium-result-count').addEventListener('change', (event) => {
      if (!isPremium() || !resultCounts.has(event.currentTarget.value)) {
        event.currentTarget.value = String(selectedResultCount());
        toast('Настройка количества результатов доступна в FARON Premium.', true);
        return;
      }
      localStorage.setItem('faronResultCount', event.currentTarget.value);
      if (lastSearch && lastSearch.sessionId === activeSessionId && hudTabs.has(activeSessionId)) {
        renderSearchResults(lastSearch.sessionId, lastSearch.query, lastSearch.results, lastSearch.provider, lastSearch.mode);
      }
    });
    byId('image-result-count').addEventListener('change', (event) =>
      saveImageResultCount(event.currentTarget.value)
    );
    byId('startup-mode').addEventListener('change', (event) => {
      localStorage.setItem('faronStartupMode', event.currentTarget.value);
      updateStartupSettings();
      toast('Режим запуска сохранён и применится при следующем запуске.');
    });
    byId('save-startup-sites').addEventListener('click', () => {
      const lines = byId('startup-sites').value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const urls = lines.map(normalizeHttpUrl);
      if (urls.some((url) => !url)) {
        toast('Проверьте адреса: используйте сайты с http:// или https://.', true);
        return;
      }
      const uniqueUrls = Array.from(new Set(urls)).slice(0, 20);
      localStorage.setItem('faronStartupSites', uniqueUrls.join('\n'));
      byId('startup-sites').value = uniqueUrls.join('\n');
      toast('Список сайтов для запуска сохранён.');
    });
    byId('save-tab-customization').addEventListener('click', () => {
      const tabId = tabCustomizeTargetId;
      const key = tabId && tabKeys.get(tabId);
      if (!isPremium() || !key) {
        toast('Настройка вкладок доступна в FARON Premium.', true);
        return;
      }
      const name = byId('tab-customize-name').value.trim().slice(0, 50);
      const color = byId('tab-customize-color').value;
      if (!/^#[0-9a-f]{6}$/i.test(color)) {
        toast('Выберите корректный цвет вкладки.', true);
        return;
      }
      const customizations = readTabCustomizations();
      customizations[key] = { name, color };
      localStorage.setItem('faronTabCustomizations', JSON.stringify(customizations));
      closeModal('tab-customize-modal');
      scheduleRenderSessions();
      toast('Оформление вкладки сохранено.');
    });
    byId('reset-tab-customization').addEventListener('click', () => {
      const key = tabCustomizeTargetId && tabKeys.get(tabCustomizeTargetId);
      if (!key) return;
      const customizations = readTabCustomizations();
      delete customizations[key];
      localStorage.setItem('faronTabCustomizations', JSON.stringify(customizations));
      closeModal('tab-customize-modal');
      scheduleRenderSessions();
      toast('Оформление вкладки сброшено.');
    });
    byId('clear-bookmarks').addEventListener('click', () => {
      if (!isPremium()) {
        toast('Быстрые ссылки доступны в FARON Premium.', true);
        return;
      }
      localStorage.removeItem('faronBookmarks');
      renderBookmarks();
      refreshHomeIfVisible();
      toast('Быстрые ссылки очищены.');
    });
    byId('clear-search-history').addEventListener('click', () => {
      if (!isPremium()) {
        toast('История поиска доступна в FARON Premium.', true);
        return;
      }
      localStorage.removeItem('faronSearchHistory');
      refreshHomeIfVisible();
      toast('История поиска очищена.');
    });
    byId('reset-settings').addEventListener('click', () => {
      localStorage.removeItem('faronTheme');
      localStorage.removeItem('faronSearchEngine');
      localStorage.removeItem('faronResultCount');
      localStorage.removeItem('faronImageResultCount');
      localStorage.removeItem('faronStartupMode');
      localStorage.removeItem('faronStartupSites');
      localStorage.removeItem('faronHomeBackground');
      localStorage.removeItem('faronSidebarBackground');
      localStorage.removeItem('faronHomeWallpaper');
      localStorage.removeItem('faronSidebarWallpaper');
      localStorage.removeItem('faronCustomAccent');
      localStorage.removeItem('faronSidebarCollapsed');
      setSidebarCollapsed(false);
      updateStartupSettings();
      byId('search-engine-select').value = 'farsearch';
      byId('premium-result-count').value = '12';
      byId('image-result-count').value = '100';
      byId('home-background-select').value = 'matrix';
      byId('sidebar-background-select').value = 'matrix';
      byId('custom-accent-color').value = '#00ff66';
      applyTheme();
      applyAppearance();
      closeModal('settings-modal');
      if (hudTabs.has(activeSessionId)) renderHUDHome(activeSessionId);
      toast('Настройки сброшены.');
    });
    byId('add-bookmark').addEventListener('click', saveCurrentBookmark);
    byId('image-download-btn').addEventListener('click', downloadPreviewImage);
    byId('image-open-source-btn').addEventListener('click', () => {
      if (!activePreviewImage) return;
      const targetUrl = activePreviewImage.pageUrl;
      closeModal('image-preview-modal');
      navigateActive(targetUrl);
    });
  }

  async function initialize() {
    bindEvents();
    setUser(null);
    try {
      const authStatus = await apiFetch('/api/auth/status');
      const discordButton = byId('login-discord');
      const googleButton = byId('login-google');
      const status = byId('oauth-status');
      discordButton.title = authStatus.discord ? '' : 'Добавьте реальный Discord Client ID и Client Secret в .env';
      googleButton.title = authStatus.google ? '' : 'Добавьте реальный Google Client ID и Client Secret в .env';
      if (!authStatus.discord || !authStatus.google) {
        status.textContent = [
          !authStatus.discord ? 'Discord OAuth не настроен.' : '',
          !authStatus.google ? 'Google OAuth не настроен.' : ''
        ].filter(Boolean).join(' ');
      }
    } catch (error) {
      console.warn('Could not load OAuth status:', error);
    }
    try {
      authToken = await electron.auth.getToken();
      const oldToken = localStorage.getItem('faronToken');
      if (!authToken && oldToken && /^[a-f0-9]{64}$/i.test(oldToken)) {
        await electron.auth.saveToken(oldToken);
        authToken = oldToken;
      }
      localStorage.removeItem('faronToken');
    } catch (error) {
      toast(`Не удалось восстановить безопасный вход: ${error.message
}`, true);
      authToken = null;
    }

    if (authToken) {
      try {
        const data = await apiFetch('/api/me');
        browserAccessEnabled = await electron.auth.setBrowserAccess(authToken);
        setUser(data.user);
      } catch (error) {
        if (error.status === 403 && error.payload && error.payload.restriction) {
          await electron.auth.setBrowserAccess(null);
          browserAccessEnabled = false;
          if (error.payload.user) setUser(error.payload.user);
          setAccountRestriction(error.payload.restriction);
        } else if (error.status === 401) {
          authToken = null;
          browserAccessEnabled = false;
          await electron.auth.setBrowserAccess(null);
          try {
            await electron.auth.clearToken();
          } catch (clearError) {
            toast(`Не удалось очистить сохранённый токен: ${clearError.message
}`, true);
          }
          localStorage.removeItem('faronToken');
        } else {
          browserAccessEnabled = false;
          await electron.auth.setBrowserAccess(null);
          console.warn('Could not restore FARON account:', error.message);
        }
      }
      startAccountStatusPolling();
    } else {
      browserAccessEnabled = false;
      await electron.auth.setBrowserAccess(null);
    }
    pinnedTabRecords = readPinnedTabRecords();
    const initialState = await electron.tabs.getState();
    const state = browserAccessEnabled ? await restoreStartupTabs(initialState) : initialState;
    activeSessionId = state.activeTabId;
    const activeTab = state.tabs.find((tab) => tab.id === activeSessionId);
    if (activeTab) {
      applyTabUpdate(activeTab);
      if (normalizeHttpUrl(activeTab.url)) {
        hudTabs.delete(activeTab.id);
        byId('terminal-url').value = activeTab.url;
        setHud(false);
      } else {
        hudTabs.add(activeTab.id);
      }
    }
    scheduleRenderSessions();
    if (activeSessionId && hudTabs.has(activeSessionId)) {
      if (searchPages.has(activeSessionId)) {
        const searchState = searchPages.get(activeSessionId);
        renderSearchResults(activeSessionId, searchState.query, searchState.results, searchState.provider, searchState.mode);
      } else if (restoredSearchQueries.has(activeSessionId)) {
        restoreSearchIfNeeded(activeSessionId);
      } else {
        renderHUDHome(activeSessionId);
      }
    }
    restoringStartup = false;
    saveLastSession();
  }

  window.faronModal = { open: openModal, close: closeModal };

  initialize().catch((error) => toast(`Не удалось запустить интерфейс: ${error.message
}`, true));
})();