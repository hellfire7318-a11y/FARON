(() => {
  const API_BASE = (window.electron && window.electron.apiBase) || 'http://127.0.0.1:3000';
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
    amber: ['#ffb020', '#ffe0a3'],
    crimson: ['#ff3355', '#ff99aa'],
    rose: ['#ff4fd8', '#ffb3ef'],
    emerald: ['#10b981', '#6ee7b7'],
    cobalt: ['#3b82f6', '#93c5fd'],
    gold: ['#facc15', '#fef08a'],
    lime: ['#a3e635', '#d9f99d'],
    ice: ['#67e8f9', '#cffafe'],
    blood: ['#ff6b35', '#ffbe98'],
    winter: ['#93c5fd', '#e0f2fe'],
    newyear: ['#fbbf24', '#fef3c7']
  };
  const homeBackgrounds = {
    matrix: 'radial-gradient(circle at 20% 30%, rgba(0,255,102,.22), transparent 50%), radial-gradient(circle at 80% 70%, rgba(0,180,80,.16), #020503 75%)',
    ocean: 'radial-gradient(circle at 25% 30%, rgba(34,211,238,.25), transparent 50%), radial-gradient(circle at 75% 75%, rgba(14,116,144,.22), #02050a 75%)',
    violet: 'radial-gradient(circle at 25% 30%, rgba(181,107,255,.26), transparent 50%), radial-gradient(circle at 80% 70%, rgba(109,40,217,.22), #06030a 75%)',
    sunset: 'radial-gradient(circle at 25% 30%, rgba(255,176,32,.24), transparent 50%), radial-gradient(circle at 80% 70%, rgba(234,88,12,.22), #090603 75%)',
    crimson: 'radial-gradient(circle at 25% 30%, rgba(255,51,85,.25), transparent 50%), radial-gradient(circle at 80% 70%, rgba(153,27,27,.22), #090204 75%)',
    rose: 'radial-gradient(circle at 25% 30%, rgba(255,79,216,.24), transparent 50%), radial-gradient(circle at 80% 70%, rgba(190,24,93,.22), #0a0309 75%)',
    aurora: 'radial-gradient(circle at 20% 25%, rgba(0,255,153,.22), transparent 50%), radial-gradient(circle at 80% 70%, rgba(56,189,248,.22), #02060a 75%)',
    cyberpunk: 'radial-gradient(circle at 20% 30%, rgba(255,0,128,.24), transparent 50%), radial-gradient(circle at 80% 70%, rgba(0,229,255,.24), #05020a 75%)',
    emerald: 'radial-gradient(circle at 25% 30%, rgba(16,185,129,.25), transparent 50%), radial-gradient(circle at 80% 70%, rgba(6,95,70,.22), #020806 75%)',
    cobalt: 'radial-gradient(circle at 25% 30%, rgba(59,130,246,.26), transparent 50%), radial-gradient(circle at 80% 70%, rgba(30,64,175,.24), #02050c 75%)',
    gold: 'radial-gradient(circle at 25% 30%, rgba(250,204,21,.22), transparent 50%), radial-gradient(circle at 80% 70%, rgba(161,98,7,.20), #090802 75%)',
    obsidian: 'radial-gradient(circle at 25% 30%, rgba(148,163,184,.20), transparent 50%), radial-gradient(circle at 80% 70%, rgba(51,65,85,.22), #040507 75%)',
    winter: 'radial-gradient(circle at 20% 20%, rgba(167,139,250,.28), transparent 48%), radial-gradient(circle at 82% 72%, rgba(125,211,252,.25), #060b18 76%)',
    newyear: 'radial-gradient(circle at 22% 24%, rgba(239,68,68,.24), transparent 46%), radial-gradient(circle at 78% 68%, rgba(16,185,129,.26), #050c09 76%)'
  };
  const sidebarBackgrounds = {
    matrix: 'linear-gradient(160deg, #06180d, #030805 50%, #092615)',
    ocean: 'linear-gradient(160deg, #071a28, #03070b 50%, #0a2438)',
    violet: 'linear-gradient(160deg, #160a26, #06030a 50%, #1e0e35)',
    sunset: 'linear-gradient(160deg, #241407, #080502 50%, #2c1507)',
    crimson: 'linear-gradient(160deg, #24070e, #080203 50%, #2d0912)',
    rose: 'linear-gradient(160deg, #24071e, #080207 50%, #2e0a26)',
    aurora: 'linear-gradient(160deg, #051c1d, #03070b 50%, #08232d)',
    cyberpunk: 'linear-gradient(160deg, #1f0622, #04070e 50%, #081e2c)',
    emerald: 'linear-gradient(160deg, #062118, #020806 50%, #092c20)',
    cobalt: 'linear-gradient(160deg, #081733, #03060d 50%, #0c2147)',
    gold: 'linear-gradient(160deg, #211c06, #080702 50%, #2b2308)',
    obsidian: 'linear-gradient(160deg, #161a21, #050608 50%, #1d222b)',
    winter: 'linear-gradient(160deg, #0d1630, #060b18 52%, #1b1740)',
    newyear: 'linear-gradient(160deg, #092116, #060d0a 52%, #291015)'
  };
  const searchEngines = new Set(['farsearch']);
  const resultCounts = new Set(['8', '12', '20']);
  const imageResultCounts = new Set(['12', '24', '48', '72', '100', 'all']);
  let activeSessionId = null;
  let currentUser = null;
  let authToken = null;
  let browserAccessEnabled = false;
  let guestMode = localStorage.getItem('faronGuestMode') !== '0';
  let oauthPopupWindow = null;
  let restoreHudAfterModal = false;
  let chatBusy = false;
  let activeRestriction = null;
  let restoreHudAfterRestriction = false;
  let accountStatusTimer = null;
  let restrictionCountdownTimer = null;
  let restrictionKey = '';
  let lastSearch = null;
  const imageFilters = { type: 'all', size: 'all' };
  let activePreviewImage = null;
  let activePreviewBlobUrl = null;
  let activePreviewBlob = null;
  let activePreviewBlobPromise = null;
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
  let winterSnowRaf = null;
  let winterSnowFlakes = [];
  let winterCountdownTimer = null;
  const winterKeys = {
    theme: 'faronWinterTheme',
    snow: 'faronWinterSnow',
    garland: 'faronWinterGarland',
    countdown: 'faronWinterCountdown',
    frost: 'faronWinterFrost',
    sparkles: 'faronWinterSparkles'
  };

  function isWinterEnabled(key) {
    return localStorage.getItem(winterKeys[key]) !== '0';
  }

  function setWinterEnabled(key, enabled) {
    localStorage.setItem(winterKeys[key], enabled ? '1' : '0');
  }

  function buildWinterGarland() {
    const host = byId('winter-garland');
    if (!host || host.children.length) return;
    const count = Math.max(20, Math.floor(window.innerWidth / 44));
    for (let i = 0; i < count; i += 1) {
      const bulb = document.createElement('span');
      bulb.className = `garland-bulb c${i % 5}`;
      host.append(bulb);
    }
  }

  function resizeWinterCanvas(canvas) {
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  function startWinterSnow() {
    const canvas = byId('winter-snow-canvas');
    if (!canvas || winterSnowRaf) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    resizeWinterCanvas(canvas);
    if (!winterSnowFlakes.length) {
      winterSnowFlakes = Array.from({ length: 48 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: 1.1 + Math.random() * 2.5,
        vy: 0.45 + Math.random() * 0.95,
        vx: (Math.random() - 0.5) * 0.45,
        a: 0.35 + Math.random() * 0.55
      }));
    }
    const tick = () => {
      if (!isWinterEnabled('snow')) {
        winterSnowRaf = null;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const f of winterSnowFlakes) {
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.y * 0.015) * 0.25;
        if (f.y > canvas.height + 6) {
          f.y = -6;
          f.x = Math.random() * canvas.width;
        }
        if (f.x > canvas.width + 6) f.x = -6;
        if (f.x < -6) f.x = canvas.width + 6;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(232, 244, 255, ${f.a})`;
        ctx.fill();
      }
      winterSnowRaf = window.requestAnimationFrame(tick);
    };
    winterSnowRaf = window.requestAnimationFrame(tick);
  }

  function stopWinterSnow() {
    if (winterSnowRaf) {
      window.cancelAnimationFrame(winterSnowRaf);
      winterSnowRaf = null;
    }
    const canvas = byId('winter-snow-canvas');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  function spawnWinterSparkles(clientX, clientY) {
    if (!isWinterEnabled('sparkles')) return;
    for (let i = 0; i < 8; i += 1) {
      const spark = document.createElement('span');
      spark.className = 'winter-sparkle';
      const angle = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.4;
      const dist = 18 + Math.random() * 24;
      spark.style.left = `${clientX}px`;
      spark.style.top = `${clientY}px`;
      spark.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
      spark.style.setProperty('--dy', `${Math.sin(angle) * dist}px`);
      document.body.append(spark);
      window.setTimeout(() => spark.remove(), 680);
    }
  }

  function getCustomCountdownTarget() {
    const rawDate = (localStorage.getItem('faronCountdownDate') || '').trim();
    const rawTime = (localStorage.getItem('faronCountdownTime') || '').trim();
    const rawTitle = (localStorage.getItem('faronCountdownTitle') || '').trim().slice(0, 40);
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      const [y, m, d] = rawDate.split('-').map(Number);
      let hh = 0;
      let mm = 0;
      if (/^\d{2}:\d{2}$/.test(rawTime)) {
        const parts = rawTime.split(':').map(Number);
        if (parts[0] >= 0 && parts[0] <= 23 && parts[1] >= 0 && parts[1] <= 59) {
          hh = parts[0];
          mm = parts[1];
        }
      }
      const parsed = new Date(y, m - 1, d, hh, mm, 0);
      if (Number.isFinite(parsed.getTime())) {
        return { isCustom: true, target: parsed, rawDate, rawTime: /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : '', title: rawTitle };
      }
    }
    const now = new Date();
    const targetYear = now.getMonth() === 0 && now.getDate() <= 7 ? now.getFullYear() : now.getFullYear() + 1;
    return { isCustom: false, target: new Date(targetYear, 0, 1, 0, 0, 0), rawDate: '', rawTime: '', title: rawTitle, targetYear };
  }

  function createWinterCountdown() {
    if (winterCountdownTimer) {
      window.clearInterval(winterCountdownTimer);
      winterCountdownTimer = null;
    }
    const box = document.createElement('div');
    box.className = 'winter-countdown';
    box.title = 'Нажмите, чтобы указать свою дату отсчёта';
    const label = document.createElement('div');
    label.className = 'winter-countdown-label';
    const timeRow = document.createElement('div');
    timeRow.className = 'winter-countdown-time';
    const units = [
      ['d', 'ДН'],
      ['h', 'Ч'],
      ['m', 'МИН'],
      ['s', 'СЕК']
    ].map(([, caption]) => {
      const wrap = document.createElement('div');
      wrap.className = 'winter-countdown-unit';
      const val = document.createElement('span');
      val.textContent = '00';
      const small = document.createElement('small');
      small.textContent = caption;
      wrap.append(val, small);
      timeRow.append(wrap);
      return val;
    });

    const editor = document.createElement('div');
    editor.className = 'winter-countdown-editor';
    editor.hidden = true;
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.maxLength = 40;
    titleInput.placeholder = 'Название события';
    titleInput.value = localStorage.getItem('faronCountdownTitle') || '';
    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.value = localStorage.getItem('faronCountdownDate') || '';
    const timeInput = document.createElement('input');
    timeInput.type = 'time';
    timeInput.value = localStorage.getItem('faronCountdownTime') || '';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.textContent = 'Сохранить';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.textContent = 'Новый год';
    editor.append(titleInput, dateInput, timeInput, saveBtn, resetBtn);
    editor.addEventListener('click', (ev) => ev.stopPropagation());

    box.append(label, timeRow, editor);
    box.addEventListener('click', (ev) => {
      ev.stopPropagation();
      editor.hidden = !editor.hidden;
    });

    const update = () => {
      const now = new Date();
      const cfg = getCustomCountdownTarget();
      const diff = cfg.target.getTime() - now.getTime();
      if (diff <= 0) {
        label.textContent = cfg.isCustom
          ? `🎉 ${(cfg.title || 'СОБЫТИЕ').toUpperCase()} — НАСТУПИЛО! 🎉`
          : `❄ С НОВЫМ ${now.getFullYear()} ГОДОМ! ❄`;
        timeRow.hidden = true;
        return;
      }
      timeRow.hidden = false;
      if (cfg.isCustom) {
        const timeSuffix = cfg.rawTime ? ` · ${cfg.rawTime}` : '';
        label.textContent = cfg.title
          ? `ДО: ${cfg.title.toUpperCase()}${timeSuffix}`
          : `ДО ${cfg.target.toLocaleDateString('ru-RU')}${timeSuffix}`;
      } else {
        label.textContent = `ДО НОВОГО ${cfg.targetYear} ГОДА`;
      }
      const totalSec = Math.floor(diff / 1000);
      const d = Math.floor(totalSec / 86400);
      const h = Math.floor((totalSec % 86400) / 3600);
      const m = Math.floor((totalSec % 3600) / 60);
      const s = totalSec % 60;
      const pad = (n) => String(n).padStart(2, '0');
      units[0].textContent = pad(d);
      units[1].textContent = pad(h);
      units[2].textContent = pad(m);
      units[3].textContent = pad(s);
    };

    const syncSettingsInputs = () => {
      const tEl = byId('winter-countdown-title');
      const dEl = byId('winter-countdown-date');
      const tmEl = byId('winter-countdown-time');
      if (tEl) tEl.value = localStorage.getItem('faronCountdownTitle') || '';
      if (dEl) dEl.value = localStorage.getItem('faronCountdownDate') || '';
      if (tmEl) tmEl.value = localStorage.getItem('faronCountdownTime') || '';
    };

    saveBtn.addEventListener('click', () => {
      const t = titleInput.value.trim().slice(0, 40);
      const d = dateInput.value.trim();
      const tm = timeInput.value.trim();
      if (t) localStorage.setItem('faronCountdownTitle', t);
      else localStorage.removeItem('faronCountdownTitle');
      if (d) localStorage.setItem('faronCountdownDate', d);
      else localStorage.removeItem('faronCountdownDate');
      if (tm) localStorage.setItem('faronCountdownTime', tm);
      else localStorage.removeItem('faronCountdownTime');
      syncSettingsInputs();
      editor.hidden = true;
      update();
      trackEventQuest('daily_timer');
      toast('Дата и время отсчёта сохранены.');
    });

    resetBtn.addEventListener('click', () => {
      localStorage.removeItem('faronCountdownTitle');
      localStorage.removeItem('faronCountdownDate');
      localStorage.removeItem('faronCountdownTime');
      localStorage.removeItem('faronCountdownTime');
      titleInput.value = '';
      dateInput.value = '';
      timeInput.value = '';
      syncSettingsInputs();
      editor.hidden = true;
      update();
      toast('Таймер сброшен на Новый год.');
    });

    update();
    winterCountdownTimer = window.setInterval(update, 1000);
    return box;
  }

  function applyWinterSettings() {
    const themeOn = isWinterEnabled('theme');
    const snowOn = isWinterEnabled('snow');
    const garlandOn = isWinterEnabled('garland');
    const frostOn = isWinterEnabled('frost');
    document.body.classList.toggle('winter-theme', themeOn);
    document.body.classList.toggle('winter-snow', snowOn);
    document.body.classList.toggle('winter-garland', garlandOn);
    document.body.classList.toggle('winter-frost', frostOn);
    const brandSpan = document.querySelector('.brand-mini span');
    if (brandSpan) {
      brandSpan.textContent = themeOn ? 'FARON // WINTER EDITION ❄' : 'FARON // NEON BROWSER';
    }
    if (garlandOn) buildWinterGarland();
    if (snowOn) startWinterSnow();
    else stopWinterSnow();
    const tMap = {
      theme: 'winter-theme-toggle',
      snow: 'winter-snow-toggle',
      garland: 'winter-garland-toggle',
      countdown: 'winter-countdown-toggle',
      frost: 'winter-frost-toggle',
      sparkles: 'winter-sparkles-toggle'
    };
    for (const [k, id] of Object.entries(tMap)) {
      const el = byId(id);
      if (el) el.checked = isWinterEnabled(k);
    }
    const cdTitle = byId('winter-countdown-title');
    if (cdTitle) cdTitle.value = localStorage.getItem('faronCountdownTitle') || '';
    const cdDate = byId('winter-countdown-date');
    if (cdDate) cdDate.value = localStorage.getItem('faronCountdownDate') || '';
    const cdTime = byId('winter-countdown-time');
    if (cdTime) cdTime.value = localStorage.getItem('faronCountdownTime') || '';
  }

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
        ? records
          .filter((record) => record && typeof record.key === 'string' &&
            (record.url === 'about:blank' || normalizeHttpUrl(record.url)))
          .slice(0, 30)
          .map((record) => ({
            key: record.key,
            url: record.url === 'about:blank' ? 'about:blank' : normalizeHttpUrl(record.url),
            searchQuery: typeof record.searchQuery === 'string' ? record.searchQuery : ''
          }))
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
    const mode = localStorage.getItem('faronStartupMode') || 'restore';
    return ['blank', 'restore', 'sites'].includes(mode) ? mode : 'restore';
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

  function selectedImageResultCountKey() {
    const saved = localStorage.getItem('faronImageResultCount');
    return imageResultCounts.has(saved) ? saved : 'all';
  }

  function selectedImageResultCount() {
    const key = selectedImageResultCountKey();
    return key === 'all' ? Infinity : Number(key);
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

  function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return [0, 255, 102];
    const num = parseInt(clean, 16);
    if (Number.isNaN(num)) return [0, 255, 102];
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }

  function applyTheme() {
    const premium = isPremium();
    const winterOn = isWinterEnabled('theme');
    let themeName = localStorage.getItem('faronTheme') || (winterOn ? 'winter' : 'matrix');
    if (!premium || !themes[themeName]) themeName = winterOn ? 'winter' : 'matrix';
    let [accent, softAccent] = themes[themeName];
    const customAccent = localStorage.getItem('faronCustomAccent');
    if (premium && /^#[0-9a-f]{6}$/i.test(customAccent || '')) {
      accent = customAccent;
      softAccent = customAccent;
    }
    const [r, g, b] = hexToRgb(accent);
    const root = document.documentElement.style;
    root.setProperty('--green', accent);
    root.setProperty('--green-soft', softAccent);
    root.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
    root.setProperty('--line', `rgba(${r}, ${g}, ${b}, .22)`);
    root.setProperty('--bg', `rgb(${Math.round(2 + r * 0.02)}, ${Math.round(3 + g * 0.02)}, ${Math.round(4 + b * 0.02)})`);
    root.setProperty('--panel', `rgb(${Math.round(5 + r * 0.04)}, ${Math.round(7 + g * 0.04)}, ${Math.round(9 + b * 0.04)})`);
    root.setProperty('--panel-2', `rgb(${Math.round(8 + r * 0.055)}, ${Math.round(10 + g * 0.055)}, ${Math.round(13 + b * 0.055)})`);
    root.setProperty('--titlebar-bg', `rgb(${Math.round(3 + r * 0.025)}, ${Math.round(4 + g * 0.025)}, ${Math.round(6 + b * 0.025)})`);
    root.setProperty('--topbar-bg', `rgba(${Math.round(4 + r * 0.03)}, ${Math.round(5 + g * 0.03)}, ${Math.round(7 + b * 0.03)}, .97)`);
    root.setProperty('--input-bg', `rgb(${Math.round(4 + r * 0.03)}, ${Math.round(6 + g * 0.03)}, ${Math.round(8 + b * 0.03)})`);
    root.setProperty('--input-border', `rgba(${r}, ${g}, ${b}, .28)`);
    root.setProperty('--hover-bg', `rgb(${Math.round(12 + r * 0.075)}, ${Math.round(14 + g * 0.075)}, ${Math.round(18 + b * 0.075)})`);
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
    const loggedIn = Boolean(currentUser);
    const defaultPreset = isWinterEnabled('theme') ? 'winter' : 'matrix';
    const homePreset = loggedIn ? (localStorage.getItem('faronHomeBackground') || defaultPreset) : defaultPreset;
    const sidebarPreset = loggedIn ? (localStorage.getItem('faronSidebarBackground') || defaultPreset) : defaultPreset;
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
    document.body.classList.toggle('has-home-wallpaper', Boolean(homeWallpaper));
    document.body.classList.toggle('has-sidebar-wallpaper', Boolean(sidebarWallpaper));
  }

  function updatePremiumSettings() {
    const loggedIn = Boolean(currentUser);
    const premium = isPremium();
    const sourceLabels = {
      'discord-role': 'роль Discord',
      boost: 'буст Discord',
      admin: 'выдан администратором'
    };
    const source = currentUser && sourceLabels[currentUser.premiumSource];
    byId('premium-badge').textContent = premium ? 'PREMIUM' : (loggedIn ? 'FREE' : 'ГОСТЬ');
    byId('premium-status').textContent = premium
      ? `FARON Premium активен${source ? ` · ${source}` : ''} · лимит ИИ: ${currentUser.aiLimit} в день.`
      : loggedIn
        ? 'Premium открывает дополнительные функции FarSearch и персонализацию браузера.'
        : 'Гостевой режим: встроенные фоны, обои, закрепление вкладок и FARON AI отключены. Войдите через Discord или Google.';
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
    byId('home-background-select').disabled = !loggedIn;
    byId('sidebar-background-select').disabled = !loggedIn;
    const chatInput = byId('chat-input');
    const sendChatBtn = byId('send-chat');
    if (chatInput) {
      chatInput.disabled = !loggedIn;
      chatInput.placeholder = loggedIn ? 'Введите сообщение для ИИ...' : 'Войдите через Discord или Google, чтобы пользоваться FARON AI...';
    }
    if (sendChatBtn) sendChatBtn.disabled = !loggedIn;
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
    byId('image-result-count').value = selectedImageResultCountKey();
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
    const container = byId('toast-container');
    if (!container) return;
    const text = String(message ?? '').trim();
    if (!text) return;
    const type = error === true || error === 'error'
      ? 'error'
      : (error === 'warn' || error === 'warning' ? 'warn' : 'success');
    const duration = type === 'error' ? 5200 : 4000;

    const existing = Array.from(container.children).find(
      (el) => el.dataset.toastKey === `${type}:${text}` && !el.classList.contains('is-leaving')
    );
    if (existing) {
      const count = Number(existing.dataset.toastCount || 1) + 1;
      existing.dataset.toastCount = String(count);
      let badge = existing.querySelector('.toast-count');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'toast-count';
        const closeBtn = existing.querySelector('.toast-close');
        existing.insertBefore(badge, closeBtn);
      }
      badge.textContent = `×${count}`;
      existing.classList.remove('is-pulse');
      void existing.offsetWidth;
      existing.classList.add('is-pulse');
      const bar = existing.querySelector('.toast-progress');
      if (bar) {
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = `faronToastBar ${duration}ms linear forwards`;
      }
      if (existing._dismissTimer) window.clearTimeout(existing._dismissTimer);
      existing._dismissTimer = window.setTimeout(() => dismissToast(existing), duration);
      return;
    }

    while (container.children.length >= 4) {
      const oldest = container.firstElementChild;
      if (oldest) oldest.remove();
    }

    const node = document.createElement('div');
    node.className = `toast${type === 'success' ? '' : ` ${type}`}`;
    node.dataset.toastKey = `${type}:${text}`;
    node.dataset.toastCount = '1';
    node.style.setProperty('--toast-duration', `${duration}ms`);

    const icon = document.createElement('span');
    icon.className = 'toast-icon';
    icon.textContent = type === 'error' ? '!' : (type === 'warn' ? '⚠' : '✓');

    const body = document.createElement('span');
    body.className = 'toast-body';
    body.textContent = text;

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Закрыть');
    close.textContent = '×';
    close.addEventListener('click', () => dismissToast(node));

    const bar = document.createElement('span');
    bar.className = 'toast-progress';

    node.append(icon, body, close, bar);
    container.append(node);
    node._dismissTimer = window.setTimeout(() => dismissToast(node), duration);
  }

  function dismissToast(node) {
    if (!node || !node.parentNode || node.classList.contains('is-leaving')) return;
    if (node._dismissTimer) window.clearTimeout(node._dismissTimer);
    node.classList.add('is-leaving');
    window.setTimeout(() => node.remove(), 220);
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
        : 'Поиск, сайты и FARON AI временно отключены. По вопросам обращайтесь на сервер Discord.';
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

  let broadcastUpdateImageData = '';

  function showCustomUpdatePrompt(info) {
    byId('update-prompt-title').textContent = info.title || 'Доступно обновление — рекомендуем скачать';
    const descEl = byId('update-prompt-desc');
    descEl.textContent = info.description || '';
    descEl.hidden = !info.description;
    const imgEl = byId('update-prompt-image');
    if (info.imageUrl) {
      imgEl.src = info.imageUrl;
      imgEl.hidden = false;
    } else {
      imgEl.removeAttribute('src');
      imgEl.hidden = true;
    }
    openModal('update-prompt-modal');
  }

  async function submitBroadcastUpdate() {
    const title = byId('broadcast-update-title').value.trim();
    const description = byId('broadcast-update-desc').value.trim();
    const urlInput = byId('broadcast-update-image-url').value.trim();
    const imageUrl = broadcastUpdateImageData || urlInput;
    try {
      const res = await apiFetch('/api/admin/broadcast-update', {
        method: 'POST',
        body: JSON.stringify({ title, description, imageUrl })
      });
      localStorage.setItem('faronLastForceUpdateAt', String(res.forceUpdate?.at || Date.now()));
      closeModal('update-broadcast-modal');
      toast('Уведомление об обновлении отправлено всем пользователям.');
    } catch (error) {
      toast(error.message, true);
    }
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
      if (data.forceUpdate && data.forceUpdate.at) {
        const lastHandled = Number(localStorage.getItem('faronLastForceUpdateAt') || 0);
        if (data.forceUpdate.at > lastHandled) {
          localStorage.setItem('faronLastForceUpdateAt', String(data.forceUpdate.at));
          showCustomUpdatePrompt(data.forceUpdate);
        }
      }
    } catch (error) {
      if (error.status === 403 && error.payload && error.payload.restriction) {
        if (error.payload.user) setUser(error.payload.user);
        setAccountRestriction(error.payload.restriction);
      } else if (error.status === 401) {
        authToken = null;
        browserAccessEnabled = true;
        electron.auth.clearToken().catch((clearError) => toast(clearError.message, true));
        electron.auth.setBrowserAccess('guest').catch(() => {});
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
    const signal = options.signal || AbortSignal.timeout(65000);
    let response;
    try {
      response = await fetch(`${API_BASE}${route}`, { ...options, headers, signal });
    } catch (fetchErr) {
      if (fetchErr && (fetchErr.name === 'TimeoutError' || fetchErr.name === 'AbortError')) {
        const err = new Error('Сервер Render долго просыпается (таймаут). Попробуйте ещё раз через пару секунд.');
        err.code = 'TIMEOUT';
        throw err;
      }
      throw fetchErr;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const fallbackMsg = response.status === 404 && String(route).startsWith('/api/event/')
        ? 'Сервер ивента ещё не обновлён (404). Залейте server.js на GitHub/Render.'
        : `Ошибка сервера (${response.status}).`;
      const error = new Error(payload.error || fallbackMsg);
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
      pin.className = `session-control session-pin${isPinned ? ' pinned' : ''}`;
      const pinSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      pinSvg.setAttribute('viewBox', '0 0 24 24');
      pinSvg.setAttribute('fill', isPinned ? 'currentColor' : 'none');
      pinSvg.setAttribute('stroke', 'currentColor');
      pinSvg.setAttribute('stroke-width', '2');
      pinSvg.setAttribute('stroke-linecap', 'round');
      pinSvg.setAttribute('stroke-linejoin', 'round');
      const pinPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      pinPath.setAttribute('d', 'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z');
      pinSvg.append(pinPath);
      pin.append(pinSvg);
      pin.disabled = !currentUser;
      pin.title = !currentUser
        ? 'Закрепление вкладок доступно после входа'
        : (isPinned ? 'Открепить вкладку' : 'Закрепить вкладку');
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
    if (!currentUser) {
      toast('Закрепление вкладок доступно после входа через Discord или Google.', true);
      return;
    }
    if (pinnedTabs.has(tab.id)) {
      const key = pinnedTabs.get(tab.id);
      pinnedTabs.delete(tab.id);
      pinnedTabRecords = pinnedTabRecords.filter((record) => record.key !== key);
      savePinnedTabRecords();
      toast('Вкладка откреплена.');
    } else {
      const url = normalizeHttpUrl(tab.url) || 'about:blank';
      const searchQuery = url === 'about:blank'
        ? searchPages.get(tab.id)?.query || restoredSearchQueries.get(tab.id) || ''
        : '';
      const key = tabKeys.get(tab.id) || makeTabKey();
      tabKeys.set(tab.id, key);
      pinnedTabs.set(tab.id, key);
      pinnedTabRecords = [
        { key, url, searchQuery },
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
    if (isWinterEnabled('theme')) {
      caption.textContent = '❄ WINTER EDITION · A NEW SIGNAL IN THE SNOW ❄';
    }
    inner.append(logo, caption, makeSearchBox());
    if (isWinterEnabled('countdown')) {
      inner.append(createWinterCountdown());
    }
    const hint = document.createElement('div');
    hint.className = 'home-hint';
    hint.textContent = 'Введите адрес сайта или задайте вопрос поиску';
    inner.append(hint);
    home.addEventListener('click', (ev) => {
      if (ev.target.closest('button, input, select, a')) return;
      spawnWinterSparkles(ev.clientX, ev.clientY);
    });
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

  async function fetchProxiedImageBlob(imageUrl, timeoutMs = 4500) {
    const headers = new Headers();
    if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
    const response = await fetch(`${API_BASE}/api/images/proxy?url=${encodeURIComponent(imageUrl)}`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) throw new Error('Не удалось загрузить изображение.');
    return response.blob();
  }

  async function downloadPreviewImage() {
    if (!activePreviewImage) return;
    const format = byId('image-download-format').value;
    const btn = byId('image-download-btn');
    btn.disabled = true;
    btn.textContent = 'Подготовка...';
    try {
      let sourceBlob = activePreviewBlob;
      if (!sourceBlob && activePreviewBlobPromise) {
        sourceBlob = await activePreviewBlobPromise;
      }
      if (!sourceBlob) {
        try {
          sourceBlob = await fetchProxiedImageBlob(activePreviewImage.imageUrl, 4500);
        } catch {
          sourceBlob = await fetchProxiedImageBlob(activePreviewImage.thumbnailUrl, 4500);
        }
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
    activePreviewBlob = null;
    if (activePreviewBlobUrl) {
      URL.revokeObjectURL(activePreviewBlobUrl);
      activePreviewBlobUrl = null;
    }
    const imgEl = byId('image-preview-img');
    imgEl.src = result.thumbnailUrl;
    imgEl.alt = result.title;
    byId('image-preview-title').textContent = result.title;
    const dims = result.width && result.height ? `${result.width}×${result.height} · ` : '';
    byId('image-preview-meta').textContent = `${dims}${result.pageUrl}`;
    const isGif = /\.gif(?:$|[?#])/i.test(result.imageUrl) || imageFilters.type === 'gif';
    byId('image-download-format').value = isGif ? 'gif' : 'original';
    openModal('image-preview-modal');

    activePreviewBlobPromise = fetchProxiedImageBlob(result.imageUrl, 4500)
      .catch(() => fetchProxiedImageBlob(result.thumbnailUrl, 4500))
      .then((blob) => {
        if (activePreviewImage !== result) return null;
        activePreviewBlob = blob;
        activePreviewBlobUrl = URL.createObjectURL(blob);
        imgEl.src = activePreviewBlobUrl;
        return blob;
      })
      .catch(() => null);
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
    const limit = selectedImageResultCount();
    const visibleResults = Number.isFinite(limit) ? results.slice(0, limit) : results;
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
      option.textContent = count === 'all' ? 'Все найденные (∞)' : `${count} картинок`;
      countSelect.append(option);
    }
    countSelect.value = selectedImageResultCountKey();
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
    if (mode === 'images') { trackEventQuest('daily_images'); executeImageSearch(sessionId, normalized); }
    else { trackEventQuest('daily_search'); executeFarSearch(sessionId, normalized); }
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
      let data = null;
      if (electron.search?.images) {
        try {
          const localData = await electron.search.images(query, imageFilters.type, imageFilters.size);
          if (localData && Array.isArray(localData.results) && localData.results.length >= 5) {
            data = localData;
          }
        } catch {}
      }
      if (!data) {
        data = await apiFetch(`/api/images?q=${encodeURIComponent(query)
}&type=${encodeURIComponent(imageFilters.type)
}&size=${encodeURIComponent(imageFilters.size)
}`);
      }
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
      let data = null;
      if (electron.search?.web) {
        try {
          const localData = await electron.search.web(normalized);
          if (localData && Array.isArray(localData.results) && localData.results.length > 0) {
            data = localData;
          }
        } catch {}
      }
      if (!data) {
        data = await apiFetch(`/api/search?q=${encodeURIComponent(normalized)
}`);
      }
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
    trackEventQuest('daily_visit');
    electron.tabs.navigate(tab.id, value);
  }

  function openModal(id) {
    if (activeRestriction) return;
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

  function openLoginScreen() {
    if (!document.querySelector('.modal-backdrop.open') && !byId('login-screen').classList.contains('open')) {
      restoreHudAfterModal = hudTabs.has(activeSessionId);
    }
    setHud(true);
    byId('login-screen').classList.add('open');
  }

  function makeOAuthButton(provider, labelText, compact = false, onClick = null) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = compact ? `guest-auth-btn ${provider}` : `login-btn ${provider}`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (provider === 'discord') {
      svg.setAttribute('fill', '#5865F2');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z');
      svg.append(path);
    } else {
      const paths = [
        ['#EA4335', 'M12 5c1.617 0 3.068.556 4.21 1.648l3.156-3.156C17.456 1.71 14.966 1 12 1 7.392 1 3.408 3.64 1.47 7.49l3.675 2.852C6.012 7.728 8.761 5 12 5Z'],
        ['#4285F4', 'M23.49 12.275c0-.765-.068-1.5-.196-2.205H12v4.51h6.46c-.278 1.498-1.123 2.768-2.393 3.618l3.696 2.868c2.16-1.992 3.727-4.925 3.727-8.791Z'],
        ['#FBBC05', 'M5.145 14.658A6.97 6.97 0 0 1 4.78 12c0-.924.16-1.82.365-2.658L1.47 6.49A11.96 11.96 0 0 0 0 12c0 1.936.464 3.767 1.47 5.51l3.675-2.852Z'],
        ['#34A853', 'M12 23c3.24 0 5.956-1.074 7.94-2.934l-3.695-2.868c-1.074.72-2.448 1.145-4.245 1.145-3.239 0-5.988-2.728-6.855-5.342L1.47 15.853C3.408 19.703 7.392 23 12 23Z']
      ];
      for (const [fill, d] of paths) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('fill', fill);
        p.setAttribute('d', d);
        svg.append(p);
      }
    }
    const span = document.createElement('span');
    span.textContent = labelText;
    btn.append(svg, span);
    btn.addEventListener('click', onClick || (() => loginOAuth(provider)));
    return btn;
  }

  function enterGuestMode() {
    guestMode = true;
    localStorage.setItem('faronGuestMode', '1');
    setUser(null);
    byId('login-screen').classList.remove('open');
    if (!document.querySelector('.modal-backdrop.open')) {
      setHud(activeRestriction ? true : restoreHudAfterModal);
    }
    toast('Включён гостевой режим.');
  }

  function setUser(user) {
    currentUser = user;
    if (user) {
      guestMode = false;
      localStorage.removeItem('faronGuestMode');
    }
    setAccountRestriction(getUserRestriction(user));
    const chip = byId('user-chip');
    chip.replaceChildren();
    chip.classList.toggle('guest-mode', !user);
    if (user) {
      const wrap = document.createElement('span');
      const decor = user.activeDecoration ? ` decor-${user.activeDecoration}` : '';
      wrap.className = `user-avatar-wrap${decor}`;
      if (user.avatar) {
        const image = document.createElement('img');
        image.src = user.avatar;
        image.alt = '';
        wrap.append(image);
      } else {
        const fb = document.createElement('span');
        fb.className = 'decor-avatar-fallback';
        fb.textContent = (user.username || 'U').slice(0, 1).toUpperCase();
        wrap.append(fb);
      }
      chip.append(wrap);
      const label = document.createElement('span');
      const nickCls = user.activeNickColor ? ` nick-${user.activeNickColor}` : '';
      label.className = `user-nick${nickCls}`;
      label.textContent = user.username;
      chip.append(label);
    } else {
      const head = document.createElement('div');
      head.className = 'guest-chip-head';
      const dot = document.createElement('span');
      dot.className = 'guest-chip-dot';
      const title = document.createElement('span');
      title.textContent = 'Гостевой режим';
      head.append(dot, title);
      const row = document.createElement('div');
      row.className = 'guest-auth-row';
      row.append(
        makeOAuthButton('discord', 'Discord', true, openLoginScreen),
        makeOAuthButton('google', 'Google', true, openLoginScreen)
      );
      chip.append(head, row);
    }
    const loginButton = byId('open-login-top');
    loginButton.textContent = user ? 'ПРОФИЛЬ' : 'ВХОД';
    loginButton.title = user ? 'Открыть профиль' : 'Войти в FARON Browser';
    applyTheme();
    applyAppearance();
    updatePremiumSettings();
    updateEventCookieBadge();
    scheduleRenderSessions();
    const wasLoginOpen = byId('login-screen').classList.contains('open');
    const shouldOpenLogin = !user && !guestMode;
    byId('login-screen').classList.toggle('open', shouldOpenLogin);
    if (wasLoginOpen && !shouldOpenLogin && !document.querySelector('.modal-backdrop.open') && !activeRestriction) {
      setHud(restoreHudAfterModal);
    }
  }

  async function refreshProfile() {
    const content = byId('profile-content');
    content.replaceChildren();
    if (!authToken) {
      const text = document.createElement('p');
      text.textContent = 'Вы используете гостевой режим. Войдите через Discord или Google, чтобы открыть профиль, синхронизацию и Premium-функции.';
      content.append(text);
      const actions = document.createElement('div');
      actions.className = 'login-actions';
      actions.append(
        makeOAuthButton('discord', 'Войти через Discord', false),
        makeOAuthButton('google', 'Войти через Google', false)
      );
      content.append(actions);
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
        'AdBlock и управление загрузками',
        '12 тем фона и закрепление вкладок',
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
      const untilLabel = u.premiumUntil
        ? `до ${new Date(u.premiumUntil).toLocaleDateString('ru-RU')}`
        : '';
      premTitle.textContent = u.tier === 'premium'
        ? (untilLabel ? `PREMIUM · АКТИВЕН (${untilLabel})` : 'PREMIUM · АКТИВЕН')
        : 'FARON PREMIUM';
      const premList = document.createElement('ul');
      for (const item of [
        `Увеличенный лимит ИИ (${u.tier === 'premium' ? `${u.aiLimit
}/день` : 'в 2× больше'
})`,
        'Свои обои и любой цвет акцента',
        '12 неоновых цветовых схем',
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

      {
        const keyBox = document.createElement('div');
        keyBox.className = 'profile-key-box';
        const keyTitle = document.createElement('h4');
        keyTitle.textContent = u.tier === 'premium' ? 'АКТИВАЦИЯ PREMIUM-КЛЮЧА (PREMIUM АКТИВЕН)' : 'АКТИВАЦИЯ PREMIUM-КЛЮЧА';
        const keyRow = document.createElement('div');
        keyRow.className = 'profile-key-row';
        const keyInput = document.createElement('input');
        keyInput.type = 'text';
        keyInput.placeholder = 'FARON-XXXXXXXX-XXXXXXXX';
        keyInput.maxLength = 32;
        const redeemBtn = document.createElement('button');
        redeemBtn.className = 'primary-button';
        redeemBtn.textContent = 'Активировать';
        redeemBtn.addEventListener('click', async () => {
          const code = keyInput.value.trim();
          if (!code) { toast('Введите ключ активации.', true); return; }
          try {
            const res = await apiFetch('/api/premium/redeem', {
              method: 'POST',
              body: JSON.stringify({ code })
            });
            setUser(res.user);
            toast(res.user?.premiumUntil
              ? `FARON Premium активирован до ${new Date(res.user.premiumUntil).toLocaleDateString('ru-RU')}!`
              : 'FARON Premium активирован по ключу!');
            await refreshProfile();
          } catch (error) {
            toast(error.message, true);
          }
        });
        keyRow.append(keyInput, redeemBtn);
        keyBox.append(keyTitle, keyRow);
        content.append(keyBox);
      }

      if (u.role === 'admin') {
        const ownerBox = document.createElement('div');
        ownerBox.className = 'profile-key-box';
        const ownerTitle = document.createElement('h4');
        ownerTitle.textContent = 'ПАНЕЛЬ ВЛАДЕЛЬЦА · КЛЮЧИ И ОБНОВЛЕНИЯ';
        const durationRow = document.createElement('div');
        durationRow.className = 'profile-key-row';
        const daysInput = document.createElement('input');
        daysInput.type = 'number';
        daysInput.min = '1';
        daysInput.max = '3650';
        daysInput.placeholder = 'Дней (напр. 25, пусто = навсегда)';
        const dateInput = document.createElement('input');
        dateInput.type = 'date';
        dateInput.title = 'Или выберите дату окончания';
        daysInput.addEventListener('input', () => {
          if (daysInput.value) dateInput.value = '';
        });
        dateInput.addEventListener('input', () => {
          if (dateInput.value) daysInput.value = '';
        });
        durationRow.append(daysInput, dateInput);

        const ownerActions = document.createElement('div');
        ownerActions.className = 'settings-actions';
        const genBtn = document.createElement('button');
        genBtn.className = 'primary-button';
        genBtn.textContent = 'Сгенерировать ключ';
        const updBtn = document.createElement('button');
        updBtn.textContent = 'Обновить браузер у всех';
        updBtn.addEventListener('click', () => openModal('update-broadcast-modal'));
        const keyList = document.createElement('div');
        keyList.className = 'key-list';

        const formatKeyTerm = (item) => {
          if (item.expiresAt) {
            const expired = Date.parse(item.expiresAt) <= Date.now();
            return `${expired ? 'истёк' : 'до'} ${new Date(item.expiresAt).toLocaleDateString('ru-RU')}`;
          }
          if (item.durationDays) return `${item.durationDays} дн.`;
          return 'бессрочно';
        };

        const loadKeys = async () => {
          try {
            const kData = await apiFetch('/api/premium/keys');
            keyList.replaceChildren();
            for (const item of kData.keys || []) {
              const row = document.createElement('div');
              row.className = 'key-item';
              const codeEl = document.createElement('code');
              codeEl.textContent = item.code;
              const statusEl = document.createElement('span');
              const term = formatKeyTerm(item);
              statusEl.textContent = item.usedBy
                ? `Использован (${item.usedByName || item.usedBy}) · ${term}`
                : `Активен · ${term}`;
              const copyBtn = document.createElement('button');
              copyBtn.textContent = 'Копировать';
              copyBtn.addEventListener('click', () => {
                navigator.clipboard.writeText(item.code).then(() => toast('Ключ скопирован.')).catch(() => {});
              });
              const delBtn = document.createElement('button');
              delBtn.textContent = '×';
              delBtn.addEventListener('click', async () => {
                await apiFetch(`/api/premium/keys/${encodeURIComponent(item.code)}`, { method: 'DELETE' });
                await loadKeys();
              });
              const deltaInput = document.createElement('input');
              deltaInput.type = 'number';
              deltaInput.min = '-3650';
              deltaInput.max = '3650';
              deltaInput.placeholder = '±дн';
              deltaInput.style.width = '68px';
              deltaInput.title = 'Прибавить (напр. 10) или убавить (напр. -5) дней';
              const adjustBtn = document.createElement('button');
              adjustBtn.textContent = '±Срок';
              adjustBtn.addEventListener('click', async () => {
                const val = Number(deltaInput.value.trim());
                if (!Number.isInteger(val) || val === 0) {
                  toast('Введите целое число дней (например 10 или -5).', true);
                  return;
                }
                try {
                  const res = await apiFetch(`/api/premium/keys/${encodeURIComponent(item.code)}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ deltaDays: val })
                  });
                  if (res.user && currentUser && res.user.id === currentUser.id) setUser(res.user);
                  toast(val > 0 ? `Прибавлено ${val} дн.` : `Убавлено ${Math.abs(val)} дн.`);
                  await loadKeys();
                } catch (error) {
                  toast(error.message, true);
                }
              });
              row.append(codeEl, statusEl, deltaInput, adjustBtn, copyBtn, delBtn);
              keyList.append(row);
            }
          } catch (error) {
            keyList.textContent = error.message;
          }
        };

        genBtn.addEventListener('click', async () => {
          try {
            const payload = {};
            if (daysInput.value.trim()) payload.days = Number(daysInput.value.trim());
            else if (dateInput.value.trim()) payload.expiresAt = dateInput.value.trim();
            const res = await apiFetch('/api/premium/keys', {
              method: 'POST',
              body: JSON.stringify(payload)
            });
            if (res.key?.code) {
              navigator.clipboard.writeText(res.key.code).catch(() => {});
              toast(`Ключ создан и скопирован: ${res.key.code}`);
            }
            await loadKeys();
          } catch (error) {
            toast(error.message, true);
          }
        });

        ownerActions.append(genBtn, updBtn);
        ownerBox.append(ownerTitle, durationRow, ownerActions, keyList);
        content.append(ownerBox);
        loadKeys();
      }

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
    try {
      await electron.auth.clearToken();
    } catch (error) {
      toast(`Не удалось очистить сохранённый токен: ${error.message
}`, true);
    }
    try {
      browserAccessEnabled = await electron.auth.setBrowserAccess('guest');
    } catch (error) {
      browserAccessEnabled = false;
      toast(`Не удалось переключить доступ браузера: ${error.message
}`, true);
    }
    localStorage.removeItem('faronToken');
    if (accountStatusTimer) window.clearInterval(accountStatusTimer);
    accountStatusTimer = null;
    guestMode = true;
    localStorage.setItem('faronGuestMode', '1');
    setUser(null);
    toast('Вы вышли в гостевой режим.');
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
      openLoginScreen();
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


  const EVENT_DECORATIONS = [
    { id: 'frost', name: 'Морозная рамка', price: 180 },
    { id: 'garland', name: 'Гирлянда', price: 180 },
    { id: 'santa', name: 'Шапка Санты', price: 220 },
    { id: 'crown', name: 'Золотая корона', price: 260 },
    { id: 'aurora', name: 'Северное сияние', price: 240 },
    { id: 'crystal', name: 'Снежинка-аура', price: 200 }
  ];
  const EVENT_MINIGAMES = [
    { id: 'gift_hunt', title: 'Поймай подарок', reward: 12, maxPerDay: 2 },
    { id: 'memory_pairs', title: 'Зимняя память', reward: 18, maxPerDay: 2 },
    { id: 'reflex_flake', title: 'Быстрая реакция', reward: 10, maxPerDay: 2 }
  ];
  const EVENT_QUESTS = [
    { id: 'daily_search', title: 'Сделай 3 веб-поиска', target: 3, reward: 15 },
    { id: 'daily_images', title: 'Найди картинки / GIF 2 раза', target: 2, reward: 15 },
    { id: 'daily_tabs', title: 'Открой 3 новые вкладки', target: 3, reward: 10 },
    { id: 'daily_visit', title: 'Посети любой сайт', target: 1, reward: 10 },
    { id: 'daily_timer', title: 'Укажи свою дату на таймере', target: 1, reward: 20 },
    { id: 'daily_winter', title: 'Включи зимнюю тему или снег', target: 1, reward: 10 }
  ];
  const EVENT_NICK_COLORS = [
    { id: 'newyear', name: 'Новогодний', price: 220 },
    { id: 'frost_nick', name: 'Ледяной градиент', price: 180 },
    { id: 'gold_nick', name: 'Золотое сияние', price: 240 },
    { id: 'aurora_nick', name: 'Северное сияние', price: 260 },
    { id: 'candy_nick', name: 'Леденец', price: 200 }
  ];
  const WHEEL_SEGMENTS = [
    { id: 'prem25', label: 'Premium 25 дн.', sub: '1%', color: '#7c3aed' },
    { id: 'decor', label: 'Украшение', sub: '12%', color: '#0284c7' },
    { id: 'nick', label: 'Цвет ника', sub: '10%', color: '#e11d48' },
    { id: 'c100', label: '+100 🍪', sub: '8%', color: '#d97706' },
    { id: 'c50', label: '+50 🍪', sub: '18%', color: '#059669' },
    { id: 'c20', label: '+20 🍪', sub: '25%', color: '#4f46e5' },
    { id: 'c10', label: '+10 🍪', sub: '26%', color: '#334155' }
  ];
  const ADVENT_REWARDS = Array.from({ length: 31 }, (_v, idx) => {
    const day = idx + 1;
    if (day === 7) return { day, label: '30 🍪 + Рамка' };
    if (day === 14) return { day, label: '40 🍪 + Гирлянда' };
    if (day === 21) return { day, label: '50 🍪 + Шапка' };
    if (day === 25) return { day, label: '60 🍪 + Prem 1д' };
    if (day === 31) return { day, label: '150 🍪 + Prem 3д' };
    return { day, label: `${15 + ((day * 5) % 35)} 🍪` };
  });

  let activeEventTab = 'minigames';
  let eventSpinBusy = false;
  let eventWheelAngle = 0;
  let eventState = {
    cookies: 0,
    ownedDecorations: [],
    activeDecoration: null,
    ownedNickColors: [],
    activeNickColor: null,
    claimedToday: [],
    minigameToday: {},
    adventClaimed: [],
    unlockedDay: new Date().getMonth() === 11 ? new Date().getDate() : 0
  };

  function getTodayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function readLocalQuestProgress() {
    try {
      const raw = JSON.parse(localStorage.getItem('faronEventQuestProgress') || '{}');
      if (raw.day !== getTodayKey() || !raw.counts) return { day: getTodayKey(), counts: {} };
      return raw;
    } catch {
      return { day: getTodayKey(), counts: {} };
    }
  }

  function trackEventQuest(questId, delta = 1) {
    const data = readLocalQuestProgress();
    const q = EVENT_QUESTS.find((item) => item.id === questId);
    if (!q) return;
    const prev = Number(data.counts[questId] || 0);
    data.counts[questId] = Math.min(q.target, prev + delta);
    localStorage.setItem('faronEventQuestProgress', JSON.stringify(data));
  }

  function updateEventCookieBadge() {
    const cookies = currentUser && Number.isInteger(currentUser.cookies) ? currentUser.cookies : (eventState.cookies || 0);
    const badge = byId('event-cookie-badge');
    if (badge) badge.textContent = `${cookies} 🍪`;
    const balText = byId('event-balance-text');
    if (balText) balText.textContent = `${cookies} 🍪`;
    const customBal = byId('custom-balance-text');
    if (customBal) customBal.textContent = `${cookies} 🍪`;
    const hint = byId('event-account-hint');
    if (hint) {
      hint.textContent = authToken
        ? 'Награды сохраняются на вашем аккаунте'
        : 'Войдите через Discord или Google, чтобы сохранять печенья и награды';
    }
  }

  async function syncEventState() {
    if (!authToken) {
      updateEventCookieBadge();
      return;
    }
    try {
      const data = await apiFetch('/api/event/state');
      if (data.event) eventState = data.event;
      if (data.user) setUser(data.user);
      updateEventCookieBadge();
    } catch {}
  }

  function drawEventWheel(canvas, angle = 0) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const r = w / 2;
    const segAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length;
    ctx.clearRect(0, 0, w, w);
    ctx.save();
    ctx.translate(r, r);
    ctx.rotate(angle);
    for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
      const seg = WHEEL_SEGMENTS[i];
      const start = i * segAngle - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r - 6, start, start + segAngle);
      ctx.closePath();
      ctx.fillStyle = seg.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.save();
      ctx.rotate(start + segAngle / 2);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px "Roboto Mono", sans-serif';
      ctx.fillText(seg.label, r - 18, -2);
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.font = '11px "Roboto Mono", sans-serif';
      ctx.fillText(seg.sub, r - 18, 14);
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#e0f2fe';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('❄', 0, 1);
    ctx.restore();
  }

  async function claimMinigameWin(gameId, onDone) {
    if (!authToken) {
      toast('Победа! Войдите через Discord или Google, чтобы получать печенья.', 'warn');
      if (onDone) onDone(false);
      return;
    }
    try {
      const res = await apiFetch('/api/event/minigame/win', {
        method: 'POST',
        body: JSON.stringify({ id: gameId })
      });
      eventState = res.event;
      setUser(res.user);
      toast(`Победа в мини-игре! +${res.reward} 🍪`);
      if (onDone) onDone(true, res);
    } catch (err) {
      toast(err.message, true);
      if (onDone) onDone(false);
    }
  }

  function renderMinigamesTab(host) {
    const mgToday = eventState.minigameToday && typeof eventState.minigameToday === 'object'
      ? eventState.minigameToday
      : {};
    const grid = document.createElement('div');
    grid.className = 'mg-grid';

    const giftGame = EVENT_MINIGAMES[0];
    const giftWins = Number(mgToday[giftGame.id] || 0);
    const giftCard = document.createElement('div');
    giftCard.className = 'mg-card';
    const giftHead = document.createElement('div');
    giftHead.className = 'mg-head';
    giftHead.innerHTML = `<strong>🎁 ${giftGame.title}</strong><span class="mg-badge">+${giftGame.reward} 🍪 · ${giftWins}/${giftGame.maxPerDay}</span>`;
    const giftStatus = document.createElement('div');
    giftStatus.className = 'mg-status';
    const giftDone = giftWins >= giftGame.maxPerDay;
    giftStatus.textContent = giftDone ? 'Лимит на сегодня исчерпан (2/2).' : 'Найди спрятанный подарок за 3 попытки.';
    const giftBoard = document.createElement('div');
    giftBoard.className = 'mg-gift-grid';
    const giftRestart = document.createElement('button');
    giftRestart.type = 'button';
    giftRestart.textContent = 'Играть снова';
    let giftTarget = Math.floor(Math.random() * 9);
    let giftTries = 3;
    let giftLocked = false;
    function setupGiftBoard() {
      giftTarget = Math.floor(Math.random() * 9);
      giftTries = 3;
      giftLocked = false;
      giftStatus.textContent = giftDone ? 'Лимит на сегодня исчерпан (2/2).' : 'Найди спрятанный подарок за 3 попытки.';
      giftBoard.replaceChildren();
      for (let i = 0; i < 9; i += 1) {
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'mg-tile';
        tile.textContent = '❄';
        if (giftDone) tile.disabled = true;
        tile.addEventListener('click', () => {
          if (giftLocked || tile.disabled) return;
          tile.disabled = true;
          if (i === giftTarget) {
            giftLocked = true;
            tile.textContent = '🎁';
            tile.classList.add('hit');
            giftStatus.textContent = 'Нашёл подарок!';
            claimMinigameWin(giftGame.id, () => renderEventTab());
          } else {
            giftTries -= 1;
            tile.textContent = '·';
            tile.classList.add('miss');
            if (giftTries <= 0) {
              giftLocked = true;
              giftStatus.textContent = 'Попытки кончились — попробуй ещё раз!';
              const rightBtn = giftBoard.children[giftTarget];
              if (rightBtn) { rightBtn.textContent = '🎁'; rightBtn.classList.add('hit'); }
            } else {
              giftStatus.textContent = `Мимо! Осталось попыток: ${giftTries}.`;
            }
          }
        });
        giftBoard.append(tile);
      }
    }
    setupGiftBoard();
    giftRestart.disabled = giftDone;
    giftRestart.addEventListener('click', setupGiftBoard);
    giftCard.append(giftHead, giftStatus, giftBoard, giftRestart);
    grid.append(giftCard);

    const memGame = EVENT_MINIGAMES[1];
    const memWins = Number(mgToday[memGame.id] || 0);
    const memCard = document.createElement('div');
    memCard.className = 'mg-card';
    const memHead = document.createElement('div');
    memHead.className = 'mg-head';
    memHead.innerHTML = `<strong>🧠 ${memGame.title}</strong><span class="mg-badge">+${memGame.reward} 🍪 · ${memWins}/${memGame.maxPerDay}</span>`;
    const memStatus = document.createElement('div');
    memStatus.className = 'mg-status';
    const memDone = memWins >= memGame.maxPerDay;
    memStatus.textContent = memDone ? 'Лимит на сегодня исчерпан (2/2).' : 'Открой все 4 зимние пары карточек.';
    const memBoard = document.createElement('div');
    memBoard.className = 'mg-memory-grid';
    const memRestart = document.createElement('button');
    memRestart.type = 'button';
    memRestart.textContent = 'Перемешать';
    function setupMemBoard() {
      const icons = ['❄', '❄', '🎄', '🎄', '🎁', '🎁', '⭐', '⭐'].sort(() => Math.random() - 0.5);
      let flipped = [];
      let matched = 0;
      let busy = false;
      memStatus.textContent = memDone ? 'Лимит на сегодня исчерпан (2/2).' : 'Открой все 4 зимние пары карточек.';
      memBoard.replaceChildren();
      icons.forEach((sym) => {
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'mg-tile';
        tile.textContent = '?';
        if (memDone) tile.disabled = true;
        tile.addEventListener('click', () => {
          if (busy || tile.disabled || flipped.some((f) => f.tile === tile)) return;
          tile.textContent = sym;
          flipped.push({ tile, sym });
          if (flipped.length === 2) {
            busy = true;
            const [a, b] = flipped;
            if (a.sym === b.sym) {
              a.tile.disabled = true;
              b.tile.disabled = true;
              a.tile.classList.add('hit');
              b.tile.classList.add('hit');
              flipped = [];
              busy = false;
              matched += 1;
              if (matched === 4) {
                memStatus.textContent = 'Все пары найдены!';
                claimMinigameWin(memGame.id, () => renderEventTab());
              }
            } else {
              window.setTimeout(() => {
                a.tile.textContent = '?';
                b.tile.textContent = '?';
                flipped = [];
                busy = false;
              }, 520);
            }
          }
        });
        memBoard.append(tile);
      });
    }
    setupMemBoard();
    memRestart.disabled = memDone;
    memRestart.addEventListener('click', setupMemBoard);
    memCard.append(memHead, memStatus, memBoard, memRestart);
    grid.append(memCard);

    const refGame = EVENT_MINIGAMES[2];
    const refWins = Number(mgToday[refGame.id] || 0);
    const refCard = document.createElement('div');
    refCard.className = 'mg-card';
    const refHead = document.createElement('div');
    refHead.className = 'mg-head';
    refHead.innerHTML = `<strong>⚡ ${refGame.title}</strong><span class="mg-badge">+${refGame.reward} 🍪 · ${refWins}/${refGame.maxPerDay}</span>`;
    const refStatus = document.createElement('div');
    refStatus.className = 'mg-status';
    const refDone = refWins >= refGame.maxPerDay;
    refStatus.textContent = refDone ? 'Лимит на сегодня исчерпан (2/2).' : 'Нажми «Старт», дождись золотого цвета и кликни быстрее 450 мс!';
    const refPad = document.createElement('button');
    refPad.type = 'button';
    refPad.className = 'mg-reflex-pad';
    refPad.textContent = refDone ? 'Лимит 2/2 достигнут' : 'Старт реакции';
    refPad.disabled = refDone;
    let refState = 'idle';
    let refTimer = null;
    let refStartAt = 0;
    refPad.addEventListener('click', () => {
      if (refState === 'idle') {
        refState = 'waiting';
        refPad.className = 'mg-reflex-pad waiting';
        refPad.textContent = 'Жди золотой сигнал...';
        const delay = 1100 + Math.random() * 1900;
        refTimer = window.setTimeout(() => {
          refState = 'go';
          refStartAt = performance.now();
          refPad.className = 'mg-reflex-pad go';
          refPad.textContent = 'ЖМИ СЕЙЧАС!';
        }, delay);
      } else if (refState === 'waiting') {
        if (refTimer) window.clearTimeout(refTimer);
        refState = 'idle';
        refPad.className = 'mg-reflex-pad';
        refPad.textContent = 'Рано! Нажми снова';
        refStatus.textContent = 'Слишком рано — дождись золотого сигнала.';
      } else if (refState === 'go') {
        const ms = Math.round(performance.now() - refStartAt);
        refState = 'idle';
        refPad.className = 'mg-reflex-pad';
        refPad.textContent = `Твоё время: ${ms} мс · Ещё раз`;
        if (ms <= 450) {
          refStatus.textContent = `Отличная реакция (${ms} мс)!`;
          claimMinigameWin(refGame.id, () => renderEventTab());
        } else {
          refStatus.textContent = `Почти (${ms} мс) — нужно быстрее 450 мс.`;
        }
      }
    });
    refCard.append(refHead, refStatus, refPad);
    grid.append(refCard);

    host.append(grid);
  }

  function renderCosmeticsPanel(host, onChanged) {
    const ownedDecorations = Array.isArray(eventState.ownedDecorations) ? eventState.ownedDecorations : [];
    const ownedColors = Array.isArray(eventState.ownedNickColors) ? eventState.ownedNickColors : [];

    const decorHeader = document.createElement('div');
    decorHeader.className = 'event-section-title';
    decorHeader.textContent = 'Украшения на аватар';
    host.append(decorHeader);

    const grid = document.createElement('div');
    grid.className = 'event-shop-grid';
    for (const decor of EVENT_DECORATIONS) {
      const owned = ownedDecorations.includes(decor.id);
      const equipped = eventState.activeDecoration === decor.id;
      const card = document.createElement('div');
      card.className = 'event-shop-card';
      const previewWrap = document.createElement('span');
      previewWrap.className = `user-avatar-wrap decor-${decor.id}`;
      if (currentUser && currentUser.avatar) {
        const img = document.createElement('img');
        img.src = currentUser.avatar;
        img.alt = '';
        previewWrap.append(img);
      } else {
        const fb = document.createElement('span');
        fb.className = 'decor-avatar-fallback';
        fb.textContent = currentUser ? currentUser.username.slice(0, 1).toUpperCase() : 'F';
        previewWrap.append(fb);
      }
      const title = document.createElement('strong');
      title.textContent = decor.name;
      const sub = document.createElement('small');
      sub.textContent = owned ? (equipped ? 'Надето на аватар' : 'В коллекции') : `${decor.price} 🍪 или с колеса`;
      const btn = document.createElement('button');
      btn.type = 'button';
      if (equipped) {
        btn.textContent = 'Снять';
        btn.addEventListener('click', async () => {
          try {
            const data = await apiFetch('/api/event/decorations/equip', {
              method: 'POST',
              body: JSON.stringify({ id: null })
            });
            eventState = data.event;
            setUser(data.user);
            onChanged();
          } catch (err) {
            toast(err.message, true);
          }
        });
      } else if (owned) {
        btn.textContent = 'Надеть';
        btn.className = 'primary-button';
        btn.addEventListener('click', async () => {
          try {
            const data = await apiFetch('/api/event/decorations/equip', {
              method: 'POST',
              body: JSON.stringify({ id: decor.id })
            });
            eventState = data.event;
            setUser(data.user);
            toast(`Украшение «${decor.name}» надето!`);
            onChanged();
          } catch (err) {
            toast(err.message, true);
          }
        });
      } else {
        btn.textContent = `Купить ${decor.price} 🍪`;
        btn.addEventListener('click', async () => {
          if (!authToken) {
            toast('Войдите через Discord или Google, чтобы покупать украшения.', true);
            openLoginScreen();
            return;
          }
          try {
            const data = await apiFetch('/api/event/decorations/buy', {
              method: 'POST',
              body: JSON.stringify({ id: decor.id })
            });
            eventState = data.event;
            setUser(data.user);
            toast(`Куплено и надето: «${decor.name}»!`);
            onChanged();
          } catch (err) {
            toast(err.message, true);
          }
        });
      }
      card.append(previewWrap, title, sub, btn);
      grid.append(card);
    }
    host.append(grid);

    const nickHeader = document.createElement('div');
    nickHeader.className = 'event-section-title';
    nickHeader.textContent = 'Анимированные цвета ника';
    host.append(nickHeader);

    const nickGrid = document.createElement('div');
    nickGrid.className = 'event-shop-grid';
    for (const nc of EVENT_NICK_COLORS) {
      const owned = ownedColors.includes(nc.id);
      const equipped = eventState.activeNickColor === nc.id;
      const card = document.createElement('div');
      card.className = 'event-shop-card';
      const preview = document.createElement('div');
      preview.className = `event-nick-preview user-nick nick-${nc.id}`;
      preview.textContent = currentUser ? currentUser.username : 'FARON';
      const title = document.createElement('strong');
      title.textContent = nc.name;
      const sub = document.createElement('small');
      sub.textContent = owned ? (equipped ? 'Активный цвет ника' : 'В коллекции') : `${nc.price} 🍪 или с колеса`;
      const btn = document.createElement('button');
      btn.type = 'button';
      if (equipped) {
        btn.textContent = 'Снять';
        btn.addEventListener('click', async () => {
          try {
            const data = await apiFetch('/api/event/nick-colors/equip', {
              method: 'POST',
              body: JSON.stringify({ id: null })
            });
            eventState = data.event;
            setUser(data.user);
            onChanged();
          } catch (err) {
            toast(err.message, true);
          }
        });
      } else if (owned) {
        btn.textContent = 'Надеть';
        btn.className = 'primary-button';
        btn.addEventListener('click', async () => {
          try {
            const data = await apiFetch('/api/event/nick-colors/equip', {
              method: 'POST',
              body: JSON.stringify({ id: nc.id })
            });
            eventState = data.event;
            setUser(data.user);
            toast(`Цвет ника «${nc.name}» применён!`);
            onChanged();
          } catch (err) {
            toast(err.message, true);
          }
        });
      } else {
        btn.textContent = `Купить ${nc.price} 🍪`;
        btn.addEventListener('click', async () => {
          if (!authToken) {
            toast('Войдите через Discord или Google, чтобы покупать цвета ника.', true);
            openLoginScreen();
            return;
          }
          try {
            const data = await apiFetch('/api/event/nick-colors/buy', {
              method: 'POST',
              body: JSON.stringify({ id: nc.id })
            });
            eventState = data.event;
            setUser(data.user);
            toast(`Куплен и применён цвет ника «${nc.name}»!`);
            onChanged();
          } catch (err) {
            toast(err.message, true);
          }
        });
      }
      card.append(preview, title, sub, btn);
      nickGrid.append(card);
    }
    host.append(nickGrid);
  }

  function renderCustomizationModal() {
    const host = byId('customization-content');
    if (!host) return;
    updateEventCookieBadge();
    host.replaceChildren();
    const previewBar = document.createElement('div');
    previewBar.className = 'custom-preview-bar';
    const wrap = document.createElement('span');
    const decorCls = currentUser && currentUser.activeDecoration ? ` decor-${currentUser.activeDecoration}` : '';
    wrap.className = `user-avatar-wrap${decorCls}`;
    if (currentUser && currentUser.avatar) {
      const img = document.createElement('img');
      img.src = currentUser.avatar;
      img.alt = '';
      wrap.append(img);
    } else {
      const fb = document.createElement('span');
      fb.className = 'decor-avatar-fallback';
      fb.textContent = currentUser ? currentUser.username.slice(0, 1).toUpperCase() : 'F';
      wrap.append(fb);
    }
    const meta = document.createElement('div');
    meta.className = 'custom-preview-meta';
    const nameEl = document.createElement('span');
    const nickCls = currentUser && currentUser.activeNickColor ? ` nick-${currentUser.activeNickColor}` : '';
    nameEl.className = `user-nick${nickCls}`;
    nameEl.style.fontSize = '15px';
    nameEl.textContent = currentUser ? currentUser.username : 'Гостевой режим';
    const hint = document.createElement('small');
    hint.textContent = currentUser ? 'Так твой профиль выглядит в боковой панели' : 'Войдите, чтобы сохранять украшения и цвета ника';
    meta.append(nameEl, hint);
    previewBar.append(wrap, meta);
    host.append(previewBar);
    renderCosmeticsPanel(host, renderCustomizationModal);
  }

  function renderEventTab() {
    updateEventCookieBadge();
    const host = byId('event-tab-content');
    if (!host) return;
    host.replaceChildren();
    document.querySelectorAll('.event-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.eventTab === activeEventTab);
    });

    if (activeEventTab === 'quests') {
      const progressData = readLocalQuestProgress();
      const list = document.createElement('div');
      list.className = 'event-list';
      for (const q of EVENT_QUESTS) {
        const current = Math.min(q.target, Number(progressData.counts[q.id] || 0));
        const claimed = authToken && eventState.claimedToday.includes(q.id);
        const ready = current >= q.target && !claimed;
        const card = document.createElement('div');
        card.className = 'event-quest-card';
        const info = document.createElement('div');
        info.className = 'event-quest-info';
        const title = document.createElement('div');
        title.className = 'event-quest-title';
        title.textContent = q.title;
        const sub = document.createElement('div');
        sub.className = 'event-quest-sub';
        sub.textContent = `Прогресс: ${current}/${q.target} · Награда: ${q.reward} 🍪`;
        const bar = document.createElement('div');
        bar.className = 'event-progress';
        const fill = document.createElement('div');
        fill.style.width = `${Math.round((current / q.target) * 100)}%`;
        bar.append(fill);
        info.append(title, sub, bar);

        const btn = document.createElement('button');
        btn.type = 'button';
        if (claimed) {
          btn.textContent = 'Получено ✓';
          btn.disabled = true;
        } else if (ready) {
          btn.textContent = `Забрать +${q.reward}`;
          btn.className = 'primary-button';
          btn.addEventListener('click', async () => {
            if (!authToken) {
              toast('Войдите через Discord или Google, чтобы забрать печенья.', true);
              openLoginScreen();
              return;
            }
            try {
              const res = await apiFetch('/api/event/quest/claim', {
                method: 'POST',
                body: JSON.stringify({ id: q.id })
              });
              eventState = res.event;
              setUser(res.user);
              toast(`Получено +${q.reward} 🍪!`);
              renderEventTab();
            } catch (err) {
              toast(err.message, true);
            }
          });
        } else {
          btn.textContent = `${current}/${q.target}`;
          btn.disabled = true;
        }
        card.append(info, btn);
        list.append(card);
      }
      host.append(list);
      return;
    }

    if (activeEventTab === 'minigames') {
      renderMinigamesTab(host);
      return;
    }

    if (activeEventTab === 'wheel') {
      const wrap = document.createElement('div');
      wrap.className = 'event-wheel-wrap';
      const stage = document.createElement('div');
      stage.className = 'event-wheel-stage';
      const pointer = document.createElement('div');
      pointer.className = 'event-wheel-pointer';
      const canvas = document.createElement('canvas');
      canvas.id = 'event-wheel-canvas';
      canvas.width = 280;
      canvas.height = 280;
      drawEventWheel(canvas, eventWheelAngle);
      stage.append(pointer, canvas);

      const resEl = document.createElement('div');
      resEl.className = 'event-wheel-result';
      resEl.textContent = 'Крутите за 30 🍪 — шанс 1% на FARON Premium 25 дней и 12% на украшение аватара!';

      const spinBtn = document.createElement('button');
      spinBtn.type = 'button';
      spinBtn.className = 'primary-button';
      spinBtn.textContent = 'Крутить колесо (30 🍪)';
      spinBtn.disabled = eventSpinBusy;
      spinBtn.addEventListener('click', async () => {
        if (eventSpinBusy) return;
        if (!authToken) {
          toast('Войдите через Discord или Google, чтобы крутить колесо.', true);
          openLoginScreen();
          return;
        }
        eventSpinBusy = true;
        spinBtn.disabled = true;
        try {
          const data = await apiFetch('/api/event/spin', { method: 'POST' });
          const segAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length;
          const targetMid = data.segmentIndex * segAngle + segAngle / 2;
          const desiredMod = (Math.PI * 2 - targetMid) % (Math.PI * 2);
          const currentMod = ((eventWheelAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          const delta = (desiredMod - currentMod + Math.PI * 2) % (Math.PI * 2);
          const startAngle = eventWheelAngle;
          const totalAngle = startAngle + Math.PI * 2 * 6 + delta;
          const startTime = performance.now();
          const duration = 3600;
          await new Promise((resolve) => {
            const step = (now) => {
              const t = Math.min(1, (now - startTime) / duration);
              const eased = 1 - Math.pow(1 - t, 3);
              eventWheelAngle = startAngle + (totalAngle - startAngle) * eased;
              drawEventWheel(canvas, eventWheelAngle);
              if (t < 1) window.requestAnimationFrame(step);
              else resolve();
            };
            window.requestAnimationFrame(step);
          });
          eventState = data.event;
          setUser(data.user);
          resEl.textContent = data.reward.message;
          toast(data.reward.message);
          updateEventCookieBadge();
        } catch (err) {
          toast(err.message, true);
        } finally {
          eventSpinBusy = false;
          spinBtn.disabled = false;
        }
      });

      wrap.append(stage, spinBtn, resEl);
      host.append(wrap);
      return;
    }

    if (activeEventTab === 'shop') {
      const grid = document.createElement('div');
      grid.className = 'event-shop-grid';

      const premCard = document.createElement('div');
      premCard.className = 'event-shop-card';
      const premIcon = document.createElement('div');
      premIcon.style.fontSize = '26px';
      premIcon.textContent = '💎';
      const premTitle = document.createElement('strong');
      premTitle.textContent = 'Premium на 3 дня';
      const premSub = document.createElement('small');
      premSub.textContent = '1000 🍪 · суммируется со сроком';
      const premBtn = document.createElement('button');
      premBtn.type = 'button';
      premBtn.className = 'primary-button';
      premBtn.textContent = 'Купить за 1000 🍪';
      premBtn.addEventListener('click', async () => {
        if (!authToken) {
          toast('Войдите через Discord или Google, чтобы купить Premium.', true);
          openLoginScreen();
          return;
        }
        try {
          const data = await apiFetch('/api/event/buy-premium', { method: 'POST' });
          eventState = data.event;
          setUser(data.user);
          toast('FARON Premium продлён на 3 дня!');
          renderEventTab();
        } catch (err) {
          toast(err.message, true);
        }
      });
      premCard.append(premIcon, premTitle, premSub, premBtn);
      grid.append(premCard);

      for (const decor of EVENT_DECORATIONS) {
        const owned = eventState.ownedDecorations.includes(decor.id);
        const equipped = eventState.activeDecoration === decor.id;
        const card = document.createElement('div');
        card.className = 'event-shop-card';
        const previewWrap = document.createElement('span');
        previewWrap.className = `user-avatar-wrap decor-${decor.id}`;
        if (currentUser && currentUser.avatar) {
          const img = document.createElement('img');
          img.src = currentUser.avatar;
          img.alt = '';
          previewWrap.append(img);
        } else {
          const fb = document.createElement('span');
          fb.className = 'decor-avatar-fallback';
          fb.textContent = currentUser ? currentUser.username.slice(0, 1).toUpperCase() : 'F';
          previewWrap.append(fb);
        }
        const title = document.createElement('strong');
        title.textContent = decor.name;
        const sub = document.createElement('small');
        sub.textContent = owned ? (equipped ? 'Надето на аватар' : 'В коллекции') : `${decor.price} 🍪 или с колеса`;
        const btn = document.createElement('button');
        btn.type = 'button';
        if (equipped) {
          btn.textContent = 'Снять';
          btn.addEventListener('click', async () => {
            try {
              const data = await apiFetch('/api/event/decorations/equip', {
                method: 'POST',
                body: JSON.stringify({ id: null })
              });
              eventState = data.event;
              setUser(data.user);
              renderEventTab();
            } catch (err) {
              toast(err.message, true);
            }
          });
        } else if (owned) {
          btn.textContent = 'Надеть';
          btn.className = 'primary-button';
          btn.addEventListener('click', async () => {
            try {
              const data = await apiFetch('/api/event/decorations/equip', {
                method: 'POST',
                body: JSON.stringify({ id: decor.id })
              });
              eventState = data.event;
              setUser(data.user);
              toast(`Украшение «${decor.name}» надето!`);
              renderEventTab();
            } catch (err) {
              toast(err.message, true);
            }
          });
        } else {
          btn.textContent = `Купить ${decor.price} 🍪`;
          btn.addEventListener('click', async () => {
            if (!authToken) {
              toast('Войдите через Discord или Google, чтобы покупать украшения.', true);
              openLoginScreen();
              return;
            }
            try {
              const data = await apiFetch('/api/event/decorations/buy', {
                method: 'POST',
                body: JSON.stringify({ id: decor.id })
              });
              eventState = data.event;
              setUser(data.user);
              toast(`Куплено и надето: «${decor.name}»!`);
              renderEventTab();
            } catch (err) {
              toast(err.message, true);
            }
          });
        }
        card.append(previewWrap, title, sub, btn);
        grid.append(card);
      }
      host.append(grid);

      const nickHeader = document.createElement('div');
      nickHeader.className = 'event-section-title';
      nickHeader.textContent = 'Анимированные цвета ника';
      host.append(nickHeader);

      const nickGrid = document.createElement('div');
      nickGrid.className = 'event-shop-grid';
      const ownedColors = Array.isArray(eventState.ownedNickColors) ? eventState.ownedNickColors : [];
      for (const nc of EVENT_NICK_COLORS) {
        const owned = ownedColors.includes(nc.id);
        const equipped = eventState.activeNickColor === nc.id;
        const card = document.createElement('div');
        card.className = 'event-shop-card';
        const preview = document.createElement('div');
        preview.className = `event-nick-preview user-nick nick-${nc.id}`;
        preview.textContent = currentUser ? currentUser.username : 'FARON';
        const title = document.createElement('strong');
        title.textContent = nc.name;
        const sub = document.createElement('small');
        sub.textContent = owned ? (equipped ? 'Активный цвет ника' : 'В коллекции') : `${nc.price} 🍪 или с колеса`;
        const btn = document.createElement('button');
        btn.type = 'button';
        if (equipped) {
          btn.textContent = 'Снять';
          btn.addEventListener('click', async () => {
            try {
              const data = await apiFetch('/api/event/nick-colors/equip', {
                method: 'POST',
                body: JSON.stringify({ id: null })
              });
              eventState = data.event;
              setUser(data.user);
              renderEventTab();
            } catch (err) {
              toast(err.message, true);
            }
          });
        } else if (owned) {
          btn.textContent = 'Надеть';
          btn.className = 'primary-button';
          btn.addEventListener('click', async () => {
            try {
              const data = await apiFetch('/api/event/nick-colors/equip', {
                method: 'POST',
                body: JSON.stringify({ id: nc.id })
              });
              eventState = data.event;
              setUser(data.user);
              toast(`Цвет ника «${nc.name}» применён!`);
              renderEventTab();
            } catch (err) {
              toast(err.message, true);
            }
          });
        } else {
          btn.textContent = `Купить ${nc.price} 🍪`;
          btn.addEventListener('click', async () => {
            if (!authToken) {
              toast('Войдите через Discord или Google, чтобы покупать цвета ника.', true);
              openLoginScreen();
              return;
            }
            try {
              const data = await apiFetch('/api/event/nick-colors/buy', {
                method: 'POST',
                body: JSON.stringify({ id: nc.id })
              });
              eventState = data.event;
              setUser(data.user);
              toast(`Куплен и применён цвет ника «${nc.name}»!`);
              renderEventTab();
            } catch (err) {
              toast(err.message, true);
            }
          });
        }
        card.append(preview, title, sub, btn);
        nickGrid.append(card);
      }
      host.append(nickGrid);
      return;
    }

    const advent = document.createElement('div');
    const adventNote = document.createElement('div');
    adventNote.className = 'advent-note';
    adventNote.textContent = 'Адвент-календарь открывается 20 декабря. Награду можно забрать только день в день — пропущенные дни сгорают.';
    host.append(adventNote);
    const currentDay = Number(eventState.unlockedDay || 0);
    advent.className = 'event-advent-grid';
    for (const item of ADVENT_REWARDS.filter((r) => r.day >= 20)) {
      const claimed = authToken && eventState.adventClaimed.includes(item.day);
      const beforeStart = currentDay < 20;
      const missed = !beforeStart && !claimed && item.day < currentDay;
      const future = beforeStart || item.day > currentDay;
      const canClaim = !claimed && !beforeStart && item.day === currentDay;
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `advent-cell${claimed ? ' claimed' : (missed ? ' missed' : (future ? ' locked' : ' ready'))}`;
      const num = document.createElement('strong');
      num.textContent = (future && !claimed) ? `🔒 ${item.day}` : String(item.day);
      const sub = document.createElement('small');
      sub.textContent = claimed ? 'Забрано ✓' : (missed ? 'Пропущено' : item.label);
      cell.append(num, sub);
      if (!claimed) {
        cell.addEventListener('click', async () => {
          if (beforeStart) {
            toast('Адвент-календарь откроется 20 декабря.', true);
            return;
          }
          if (missed) {
            toast('Вы пропустили этот день — забрать награду уже нельзя.', true);
            return;
          }
          if (!canClaim) {
            toast('Этот день ещё не наступил.', true);
            return;
          }
          if (!authToken) {
            toast('Войдите через Discord или Google, чтобы открывать адвент-календарь.', true);
            openLoginScreen();
            return;
          }
          try {
            const data = await apiFetch('/api/event/advent/claim', {
              method: 'POST',
              body: JSON.stringify({ day: item.day })
            });
            eventState = data.event;
            setUser(data.user);
            toast(`День ${item.day}: получено ${data.reward.label}!`);
            renderEventTab();
          } catch (err) {
            toast(err.message, true);
          }
        });
      }
      advent.append(cell);
    }
    host.append(advent);
  }

  function bindEvents() {

    applyWinterSettings();
    window.addEventListener('resize', () => {
      const canvas = byId('winter-snow-canvas');
      if (canvas) resizeWinterCanvas(canvas);
    });
    const winterToggleMap = {
      theme: 'winter-theme-toggle',
      snow: 'winter-snow-toggle',
      garland: 'winter-garland-toggle',
      countdown: 'winter-countdown-toggle',
      frost: 'winter-frost-toggle',
      sparkles: 'winter-sparkles-toggle'
    };
    for (const [key, id] of Object.entries(winterToggleMap)) {
      const el = byId(id);
      if (!el) continue;
      el.addEventListener('change', (ev) => {
        if (ev.currentTarget.checked && (key === 'theme' || key === 'snow')) trackEventQuest('daily_winter');
        setWinterEnabled(key, ev.currentTarget.checked);
        applyWinterSettings();
        applyTheme();
        applyAppearance();
        refreshHomeIfVisible();
      });
    }
    byId('winter-enable-all')?.addEventListener('click', () => {
      for (const key of Object.keys(winterKeys)) setWinterEnabled(key, true);
      trackEventQuest('daily_winter');
      applyWinterSettings();
      applyTheme();
      applyAppearance();
      refreshHomeIfVisible();
      toast('Все зимние эффекты включены! ❄');
    });
    byId('winter-countdown-title')?.addEventListener('input', (ev) => {
      const v = ev.currentTarget.value.trim().slice(0, 40);
      if (v) localStorage.setItem('faronCountdownTitle', v);
      else localStorage.removeItem('faronCountdownTitle');
      refreshHomeIfVisible();
    });
    byId('winter-countdown-date')?.addEventListener('change', (ev) => {
      const v = ev.currentTarget.value.trim();
      if (v) localStorage.setItem('faronCountdownDate', v);
      else localStorage.removeItem('faronCountdownDate');
      refreshHomeIfVisible();
    });
    byId('winter-countdown-time')?.addEventListener('change', (ev) => {
      const v = ev.currentTarget.value.trim();
      if (v) localStorage.setItem('faronCountdownTime', v);
      else localStorage.removeItem('faronCountdownTime');
      refreshHomeIfVisible();
    });
    byId('winter-countdown-reset')?.addEventListener('click', () => {
      localStorage.removeItem('faronCountdownTitle');
      localStorage.removeItem('faronCountdownDate');
      localStorage.removeItem('faronCountdownTime');
      applyWinterSettings();
      refreshHomeIfVisible();
      toast('Таймер сброшен на Новый год.');
    });
    const adblockSelect = byId('adblock-protocol-select');
    const adblockDesc = byId('adblock-protocol-desc');
    const syncAdblockProtocol = (state) => {
      if (!adblockSelect || !state) return;
      if (state.protocol) adblockSelect.value = state.protocol;
      const list = Array.isArray(state.protocols) ? state.protocols : [];
      const current = list.find((p) => p.id === adblockSelect.value);
      if (adblockDesc) adblockDesc.textContent = current ? current.desc : '';
    };
    if (adblockSelect && electron.adblock && electron.adblock.getState) {
      electron.adblock.getState(activeSessionId || null).then(syncAdblockProtocol).catch(() => {});
      adblockSelect.addEventListener('change', async () => {
        try {
          const res = await electron.adblock.setProtocol(adblockSelect.value);
          syncAdblockProtocol(res);
          const found = Array.isArray(res.protocols) ? res.protocols.find((p) => p.id === res.protocol) : null;
          toast(`Протокол AdBlock: ${found ? found.name : res.protocol}`);
        } catch (err) {
          toast(err.message || 'Не удалось сменить протокол AdBlock.', true);
        }
      });
    }
    byId('winter-disable-all')?.addEventListener('click', () => {
      for (const key of Object.keys(winterKeys)) setWinterEnabled(key, false);
      applyWinterSettings();
      applyTheme();
      applyAppearance();
      refreshHomeIfVisible();
      toast('Зимние эффекты выключены.');
    });
    setSidebarCollapsed(localStorage.getItem('faronSidebarCollapsed') === 'true');
    byId('sidebar-toggle').addEventListener('click', () => {
      const collapsed = !document.body.classList.contains('sidebar-collapsed');
      setSidebarCollapsed(collapsed);
      localStorage.setItem('faronSidebarCollapsed', String(collapsed));
    });
    updateStartupSettings();
    window.addEventListener('beforeunload', saveLastSession);
    electron.tabs.onCreated((tab) => {
      applyTabUpdate(tab);
      if (tab && tab.url && tab.url !== 'about:blank') {
        hudTabs.delete(tab.id);
        activeSessionId = tab.id;
        setHud(false);
        scheduleRenderSessions();
      }
    });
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
      try {
        const id = await electron.tabs.create('about:blank');
        if (!id) return;
        if (!sessions.has(id)) {
          sessions.set(id, { id, url: 'about:blank', title: 'Новая вкладка' });
        }
        tabKeys.set(id, makeTabKey());
        trackEventQuest('daily_tabs');
        hudTabs.add(id);
        activeSessionId = id;
        renderHUDHome(id);
        scheduleRenderSessions();
      } catch (error) {
        toast(`Не удалось создать вкладку: ${error.message}`, true);
      }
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
    byId('open-customization')?.addEventListener('click', async () => {
      openModal('customization-modal');
      renderCustomizationModal();
      await syncEventState();
      renderCustomizationModal();
    });
    byId('open-winter-event')?.addEventListener('click', async () => {
      openModal('winter-event-modal');
      renderEventTab();
      await syncEventState();
      renderEventTab();
    });
    document.querySelectorAll('.event-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeEventTab = btn.dataset.eventTab;
        renderEventTab();
      });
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
        openLoginScreen();
      }
    });
    byId('restriction-logout').addEventListener('click', logoutUser);
    byId('open-chat').addEventListener('click', () => openModal('chat-modal'));
    byId('open-downloads').addEventListener('click', () => openModal('downloads-modal'));
    document.querySelectorAll('.modal-close, .modal-cancel-btn').forEach((button) => {
      button.addEventListener('click', () => closeModal(button.dataset.close));
    });
    byId('broadcast-update-image-file').addEventListener('change', (ev) => {
      const file = ev.currentTarget.files && ev.currentTarget.files[0];
      if (!file) { broadcastUpdateImageData = ''; return; }
      if (file.size > 512 * 1024) {
        ev.currentTarget.value = '';
        toast('Выберите картинку до 512 КБ.', true);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => { broadcastUpdateImageData = typeof reader.result === 'string' ? reader.result : ''; };
      reader.readAsDataURL(file);
    });
    byId('broadcast-update-send').addEventListener('click', submitBroadcastUpdate);
    byId('update-prompt-install').addEventListener('click', async () => {
      closeModal('update-prompt-modal');
      if (electron.app && electron.app.checkForUpdates) {
        await electron.app.checkForUpdates(true);
      }
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (event) => {
        if (event.target === backdrop) closeModal(backdrop.id);
      });
    });
    byId('login-discord').addEventListener('click', () => loginOAuth('discord'));
    byId('login-google').addEventListener('click', () => loginOAuth('google'));
    if (byId('login-guest')) byId('login-guest').addEventListener('click', enterGuestMode);
    byId('send-chat').addEventListener('click', sendChat);
    byId('chat-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendChat();
      }
    });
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
      if (!currentUser) {
        event.currentTarget.value = 'matrix';
        toast('Встроенные фоны доступны после входа через Discord или Google.', true);
        return;
      }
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
      if (!currentUser) {
        event.currentTarget.value = 'matrix';
        toast('Встроенные фоны доступны после входа через Discord или Google.', true);
        return;
      }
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
      for (const key of Object.values(winterKeys)) localStorage.removeItem(key);
      localStorage.removeItem('faronCountdownTitle');
      localStorage.removeItem('faronCountdownDate');
      applyWinterSettings();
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
    byId('refresh-premium-btn').addEventListener('click', async () => {
      if (!authToken) return;
      try {
        const data = await apiFetch('/api/me/refresh-premium', { method: 'POST' });
        setUser(data.user);
        toast(data.user.tier === 'premium' ? 'Premium активен!' : 'Роль Premium на сервере Discord не найдена.', data.user.tier !== 'premium');
      } catch (error) {
        toast(error.message, true);
      }
    });
    byId('check-updates-btn').addEventListener('click', async () => {
      if (electron.app && electron.app.checkForUpdates) {
        await electron.app.checkForUpdates();
      }
    });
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
    pinnedTabRecords = readPinnedTabRecords();
    electron.auth.setBrowserAccess('guest').catch(() => {});

    const initialState = await electron.tabs.getState();
    for (const tab of initialState.tabs) {
      sessions.set(tab.id, tab);
      tabKeys.set(tab.id, makeTabKey());
    }
    activeSessionId = initialState.activeTabId;
    const activeInitialTab = initialState.tabs.find((tab) => tab.id === activeSessionId);
    if (activeInitialTab) {
      applyTabUpdate(activeInitialTab);
      if (normalizeHttpUrl(activeInitialTab.url)) {
        hudTabs.delete(activeInitialTab.id);
        byId('terminal-url').value = activeInitialTab.url;
        setHud(false);
      } else {
        hudTabs.add(activeInitialTab.id);
        renderHUDHome(activeSessionId);
      }
    }
    scheduleRenderSessions();

    apiFetch('/api/auth/status').then((authStatus) => {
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
    }).catch((error) => {
      console.warn('Could not load OAuth status:', error);
    });

    try {
      authToken = await electron.auth.getToken();
      const oldToken = localStorage.getItem('faronToken');
      if (!authToken && oldToken && /^[a-f0-9]{64}$/i.test(oldToken)) {
        await electron.auth.saveToken(oldToken);
        authToken = oldToken;
      }
      localStorage.removeItem('faronToken');
    } catch (error) {
      toast(`Не удалось восстановить безопасный вход: ${error.message}`, true);
      authToken = null;
    }

    if (authToken) {
      try {
        let data;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            data = await apiFetch('/api/me');
            break;
          } catch (retryError) {
            if (retryError.status === 401 || retryError.status === 403 || attempt === 2) throw retryError;
            await new Promise((r) => setTimeout(r, 250));
          }
        }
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
          try {
            await electron.auth.clearToken();
          } catch (clearError) {
            toast(`Не удалось очистить сохранённый токен: ${clearError.message}`, true);
          }
          localStorage.removeItem('faronToken');
          browserAccessEnabled = await electron.auth.setBrowserAccess('guest');
        } else {
          console.warn('Could not restore FARON account:', error.message);
          browserAccessEnabled = await electron.auth.setBrowserAccess('guest');
        }
      }
      startAccountStatusPolling();
    } else {
      browserAccessEnabled = await electron.auth.setBrowserAccess('guest');
    }

    if (browserAccessEnabled) {
      const state = await restoreStartupTabs(initialState);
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
    }
    restoringStartup = false;
    saveLastSession();
  }


  let admFilter = 'installs';
  let admLastData = { stats: {}, users: [], guests: [] };
  let admRefreshTimer = null;
  let presenceAppVersion = '';

  function getGuestPresenceId() {
    try {
      let id = localStorage.getItem('faronGuestId');
      if (!id || id.length < 8) {
        id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
        localStorage.setItem('faronGuestId', id);
      }
      return id;
    } catch {
      return 'anon-' + Math.random().toString(36).slice(2, 8);
    }
  }

  function isFaronAdmin() {
    return Boolean(currentUser && (currentUser.role === 'owner' || currentUser.role === 'admin'));
  }

  function syncAdminButtonVisibility() {
    const btn = byId('open-admin-panel');
    if (btn) btn.hidden = !isFaronAdmin();
  }

  function formatPresenceDuration(sec) {
    const total = Math.max(0, Math.floor(sec || 0));
    const h = String(Math.floor(total / 3600)).padStart(2, '0');
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  function formatLastSeen(ts) {
    if (!ts) return 'давно';
    const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diff < 60) return 'только что';
    if (diff < 3600) return `${Math.floor(diff / 60)} мин. назад`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} ч. назад`;
    return new Date(ts).toLocaleDateString('ru-RU');
  }

  let firstPresenceSent = false;
  async function sendPresencePing(forceLaunch = false) {
    try {
      if (!presenceAppVersion && electron?.app?.getVersion) {
        presenceAppVersion = await electron.app.getVersion().catch(() => '');
      }
      const platform = navigator.platform || '';
      const id = getGuestPresenceId();
      const isLaunch = forceLaunch || !firstPresenceSent;
      firstPresenceSent = true;
      await apiFetch('/api/presence/ping', {
        method: 'POST',
        body: JSON.stringify({ deviceId: id, guestId: id, appVersion: presenceAppVersion, platform, isLaunch })
      });
    } catch {}
    syncAdminButtonVisibility();
  }

  function renderAdminOverview() {
    const list = byId('adm-list');
    if (!list) return;
    const stats = admLastData.stats || {};
    const setKpi = (id, v) => { const el = byId(id); if (el) el.textContent = String(v || 0); };
    setKpi('adm-kpi-online', stats.totalOnline);
    setKpi('adm-kpi-users', stats.totalUsers);
    setKpi('adm-kpi-guests', stats.onlineGuests);
    setKpi('adm-kpi-installs', stats.totalInstalls);

    const query = (byId('adm-search')?.value || '').trim().toLowerCase();
    list.replaceChildren();

    const showInstalls = admFilter === 'installs';
    const showGuests = admFilter === 'guests' || admFilter === 'all' || admFilter === 'online';
    const showUsers = admFilter !== 'guests' && admFilter !== 'installs';

    if (showInstalls) {
      let installs = Array.isArray(admLastData.installs) ? admLastData.installs : [];
      if (query) {
        installs = installs.filter((i) =>
          String(i.label || '').toLowerCase().includes(query) ||
          String(i.deviceId || '').toLowerCase().includes(query) ||
          String(i.username || '').toLowerCase().includes(query)
        );
      }
      for (const i of installs) {
        const row = document.createElement('div');
        row.className = 'admin-row';
        const left = document.createElement('div');
        left.className = 'admin-row-left';
        const av = document.createElement('div');
        av.className = 'admin-avatar';
        av.textContent = String(i.label || 'F').slice(0, 1).toUpperCase();
        const info = document.createElement('div');
        const nameLine = document.createElement('div');
        nameLine.className = 'admin-name';
        const dot = document.createElement('span');
        dot.className = 'admin-dot' + (i.online ? ' on' : '');
        const txt = document.createElement('span');
        txt.textContent = i.label;
        const badge = document.createElement('span');
        badge.className = 'admin-badge' + (i.online ? ' on' : '');
        badge.textContent = i.online ? 'Онлайн' : 'Офлайн';
        nameLine.append(dot, txt, badge);
        const meta = document.createElement('div');
        meta.className = 'admin-meta';
        const parts = [
          `Запусков: ${i.launchCount || 1}`,
          `Последний: ${formatLastSeen(i.lastSeenAt)}`
        ];
        if (i.firstSeenAt) parts.push(`Первый: ${new Date(i.firstSeenAt).toLocaleDateString('ru-RU')}`);
        if (i.appVersion) parts.push(`v${i.appVersion}`);
        if (i.platform) parts.push(i.platform);
        meta.textContent = parts.join(' · ');
        info.append(nameLine, meta);
        left.append(av, info);
        row.append(left);
        list.append(row);
      }
    }

    if (showUsers) {
      let rows = Array.isArray(admLastData.users) ? admLastData.users : [];
      if (admFilter === 'online') rows = rows.filter((u) => u.online);
      else if (admFilter === 'premium') rows = rows.filter((u) => u.premium);
      else if (admFilter === 'banned') rows = rows.filter((u) => u.status === 'banned');
      if (query) {
        rows = rows.filter((u) =>
          String(u.username || '').toLowerCase().includes(query) ||
          String(u.id || '').toLowerCase().includes(query) ||
          String(u.role || '').toLowerCase().includes(query)
        );
      }

      for (const u of rows) {
        const row = document.createElement('div');
        row.className = 'admin-row';

        const left = document.createElement('div');
        left.className = 'admin-row-left';
        const avatar = document.createElement(u.avatar ? 'img' : 'div');
        avatar.className = 'admin-avatar';
        if (u.avatar) {
          avatar.src = u.avatar;
          avatar.alt = '';
        } else {
          avatar.textContent = String(u.username || 'U').slice(0, 1).toUpperCase();
        }

        const info = document.createElement('div');
        info.style.minWidth = '0';
        const nameLine = document.createElement('div');
        nameLine.className = 'admin-name';
        const dot = document.createElement('span');
        dot.className = 'admin-dot' + (u.online ? ' on' : '');
        const nameTxt = document.createElement('span');
        nameTxt.textContent = u.username;
        nameLine.append(dot, nameTxt);

        const roleBadge = document.createElement('span');
        roleBadge.className = 'admin-badge';
        roleBadge.textContent = u.role;
        nameLine.append(roleBadge);

        if (u.premium) {
          const pBadge = document.createElement('span');
          pBadge.className = 'admin-badge prem';
          pBadge.textContent = 'Premium';
          nameLine.append(pBadge);
        }
        if (u.status === 'banned') {
          const bBadge = document.createElement('span');
          bBadge.className = 'admin-badge ban';
          bBadge.textContent = 'Бан';
          nameLine.append(bBadge);
        }

        const meta = document.createElement('div');
        meta.className = 'admin-meta';
        const parts = [
          u.online ? `Онлайн · ${formatPresenceDuration(u.durationSec)}` : `Был: ${formatLastSeen(u.lastSeenAt)}`,
          u.provider || 'discord'
        ];
        if (u.appVersion) parts.push(`v${u.appVersion}`);
        if (u.cookies) parts.push(`${u.cookies} 🍪`);
        meta.textContent = parts.join(' · ');

        info.append(nameLine, meta);
        left.append(avatar, info);

        const actions = document.createElement('div');
        actions.className = 'admin-actions';
        if (u.id !== currentUser?.id) {
          const premBtn = document.createElement('button');
          premBtn.textContent = u.premium ? '−Prem' : '+Prem';
          premBtn.addEventListener('click', () => runAdminModerate(u, u.premium ? 'revoke-premium' : 'grant-premium'));
          actions.append(premBtn);

          const banBtn = document.createElement('button');
          banBtn.textContent = u.status === 'banned' ? 'Разбан' : 'Бан';
          banBtn.addEventListener('click', () => runAdminModerate(u, u.status === 'banned' ? 'unban' : 'ban'));
          actions.append(banBtn);
        }

        row.append(left, actions);
        list.append(row);
      }
    }

    if (showGuests) {
      let guests = Array.isArray(admLastData.guests) ? admLastData.guests : [];
      if (query) {
        guests = guests.filter((g) => String(g.label || '').toLowerCase().includes(query));
      }
      for (const g of guests) {
        const row = document.createElement('div');
        row.className = 'admin-row';
        const left = document.createElement('div');
        left.className = 'admin-row-left';
        const av = document.createElement('div');
        av.className = 'admin-avatar';
        av.textContent = 'Г';
        const info = document.createElement('div');
        const nameLine = document.createElement('div');
        nameLine.className = 'admin-name';
        const dot = document.createElement('span');
        dot.className = 'admin-dot on';
        const txt = document.createElement('span');
        txt.textContent = g.label;
        const badge = document.createElement('span');
        badge.className = 'admin-badge on';
        badge.textContent = 'Гость';
        nameLine.append(dot, txt, badge);
        const meta = document.createElement('div');
        meta.className = 'admin-meta';
        const parts = [`Онлайн · ${formatPresenceDuration(g.durationSec)}`];
        if (g.appVersion) parts.push(`v${g.appVersion}`);
        if (g.platform) parts.push(g.platform);
        meta.textContent = parts.join(' · ');
        info.append(nameLine, meta);
        left.append(av, info);
        row.append(left);
        list.append(row);
      }
    }

    if (!list.children.length) {
      const empty = document.createElement('div');
      empty.className = 'admin-hint';
      empty.style.textAlign = 'center';
      empty.style.padding = '18px 0';
      empty.textContent = 'По этому фильтру пока никого нет.';
      list.append(empty);
    }
  }

  async function runAdminModerate(user, action) {
    try {
      await apiFetch('/api/admin/moderate', {
        method: 'POST',
        body: JSON.stringify({ userId: user.id, action, reason: '' })
      });
      toast(`Готово: ${user.username} (${action})`);
      await loadAdminOverview();
    } catch (error) {
      toast(error.message || 'Ошибка действия модерации.', true);
    }
  }

  async function loadAdminOverview() {
    if (!isFaronAdmin()) return;
    const list = byId('adm-list');
    try {
      admLastData = await apiFetch('/api/admin/overview');
      renderAdminOverview();
    } catch (error) {
      if (list) list.textContent = error.message || 'Не удалось загрузить список пользователей.';
    }
  }

  byId('open-admin-panel')?.addEventListener('click', async () => {
    if (!isFaronAdmin()) return;
    openModal('admin-panel-modal');
    await sendPresencePing();
    loadAdminOverview();
    if (admRefreshTimer) clearInterval(admRefreshTimer);
    admRefreshTimer = setInterval(() => {
      const modal = byId('admin-panel-modal');
      if (modal && modal.classList.contains('open')) loadAdminOverview();
      else { clearInterval(admRefreshTimer); admRefreshTimer = null; }
    }, 15000);
  });

  byId('adm-refresh')?.addEventListener('click', () => loadAdminOverview());
  byId('adm-search')?.addEventListener('input', () => renderAdminOverview());
  document.querySelectorAll('[data-adm-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      admFilter = btn.getAttribute('data-adm-filter') || 'all';
      document.querySelectorAll('[data-adm-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      renderAdminOverview();
    });
  });

  setTimeout(sendPresencePing, 2500);
  setInterval(sendPresencePing, 30000);
  setInterval(syncAdminButtonVisibility, 2000);

  window.faronModal = { open: openModal, close: closeModal };

  initialize().catch((error) => toast(`Не удалось запустить интерфейс: ${error.message
}`, true));
})();