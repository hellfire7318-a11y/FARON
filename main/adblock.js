'use strict';

/**
 * FARON AdBlock — блокировка рекламы и трекеров на уровне сетевых запросов.
 *
 * Без внешних зависимостей:
 *  - AdblockEngine  — чистый движок: парсер правил формата EasyList (доменные
 *    правила `||host^`, исключения `@@`, опции third-party/domain/типы ресурсов,
 *    hosts-формат, $important, $badfilter) и матчинг запросов.
 *  - AdblockManager — обвязка Electron: session.webRequest.onBeforeRequest,
 *    счётчики по вкладкам, белый список сайтов, загрузка и кэш списков
 *    (EasyList / EasyPrivacy / RU AdList / Peter Lowe) в userData/adblock.
 *
 * Осознанные границы v1: косметическая фильтрация (##селекторы), $redirect,
 * $removeparam, $csp и правила с путями не поддерживаются — такие строки
 * пропускаются, чтобы не ломать сайты ложными срабатываниями. Переходы
 * верхнего уровня (mainFrame) не блокируются никогда.
 *
 * Секретов тут нет, модуль совместим с secure-сборкой (компилируется в .jsc
 * вместе с остальным main/*).
 */

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const zlib = require('node:zlib');
const { writeJsonFile, loadStore } = require('../storage');

/* ------------------------------------------------------------------ */
/* Встроенный базовый список: работает сразу, даже полностью офлайн.   */
/* ------------------------------------------------------------------ */

const BUILTIN_DOMAINS = [
  // Google / DoubleClick
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'google-analytics.com', 'adservice.google.com', 'adservice.google.ru',
  'googletagservices.com', '2mdn.net', 'admob.com', 'app-measurement.com',
  // Крупные биржи и сети
  'adnxs.com', 'adnxs-simple.com', 'criteo.com', 'criteo.net',
  'taboola.com', 'outbrain.com', 'pubmatic.com', 'rubiconproject.com',
  'openx.net', 'casalemedia.com', 'smartadserver.com', 'adform.net',
  'sharethrough.com', 'teads.tv', 'indexww.com', '3lift.com',
  'spotxchange.com', 'spotx.tv', 'contextweb.com', 'lijit.com', 'sovrn.com',
  'media.net', 'mgid.com', 'marketgid.com', 'lentainform.com', 'smi2.ru',
  'revcontent.com', 'zergnet.com', 'adblade.com', 'yieldmo.com', 'sonobi.com',
  'conversantmedia.com', 'valueclick.com', 'fastclick.net', 'adbrite.com',
  'adroll.com', 'serving-sys.com', 'sizmek.com', 'flashtalking.com',
  'innovid.com', 'celtra.com', 'mopub.com', 'unityads.unity3d.com',
  'ads.yahoo.com', 'analytics.yahoo.com', 'advertising.com',
  'adtech.de', 'adtechus.com', 'atwola.com', 'amazon-adsystem.com',
  'assoc-amazon.com',
  // Pop-under / teaser сети
  'popads.net', 'popcash.net', 'propellerads.com', 'propellerclick.com',
  'popmyads.com', 'exoclick.com', 'exosrv.com', 'juicyads.com',
  'trafficjunky.net', 'trafficfactory.biz', 'adsterra.com',
  'hilltopads.com', 'hilltopads.net', 'clickadu.com', 'adcash.com',
  'a-ads.com', 'coinzilla.io', 'ad-maven.com', 'revenuehits.com',
  'revrtb.com', 'rtbhouse.com', 'bidswitch.net', 'mfadsrvr.com',
  'adhigh.net', 'adrecover.com',
  // Аналитика и session-replay
  'scorecardresearch.com', 'quantserve.com', 'quantcount.com',
  'imrworldwide.com', 'chartbeat.com', 'chartbeat.net',
  'hotjar.com', 'hotjar.io', 'mouseflow.com', 'crazyegg.com',
  'luckyorange.com', 'fullstory.com', 'inspectlet.com', 'clicktale.net',
  'mixpanel.com', 'mxpnl.com', 'segment.io', 'amplitude.com',
  'heapanalytics.com', 'nr-data.net', 'clarity.ms', 'bat.bing.com',
  // Data brokers / fingerprint-трекеры
  'krxd.net', 'bluekai.com', 'exelator.com', 'eyeota.net', 'lotame.com',
  'crwdcntrl.net', 'adsymptotic.com', 'agkn.com', 'mathtag.com',
  'rfihub.com', 'simpli.fi', 'sitescout.com', 'tapad.com', 'turn.com',
  'w55c.net', 'bidr.io', 'company-target.com', 'demdex.net', 'omtrdc.net',
  'everesttech.net', '2o7.net', 'adsafeprotected.com', 'doubleverify.com',
  'moatads.com',
  // Соцсети-пиксели
  'connect.facebook.net', 'pixel.facebook.com',
  'static.ads-twitter.com', 'ads-twitter.com', 'analytics.twitter.com',
  'px.ads.linkedin.com', 'snap.licdn.com', 'analytics.tiktok.com',
  // Рунет: реклама, счётчики, телеметрия
  'mc.yandex.ru', 'an.yandex.ru', 'awaps.yandex.ru', 'webvisor.org',
  'yandexadexchange.net', 'adfox.ru', 'adriver.ru', 'rotaban.ru',
  'directadvert.ru', 'actionteaser.ru', 'begun.ru', 'sape.ru',
  'gnezdo.ru', 'visitweb.com', 'trafmag.com',
  'top-fwz1.mail.ru', 'ad.mail.ru', 'target.my.com',
  'counter.rambler.ru', 'st.top100.ru', 'counter.yadro.ru',
  'openstat.net', 'spylog.com', 'spylog.ru', 'hotlog.ru', 'tns-counter.ru'
];

const BUILTIN_RULES_TEXT = BUILTIN_DOMAINS.map((domain) => `||${domain}^`).join('\n');

const DEFAULT_LISTS = [
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt' },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt' },
  { id: 'ruadlist', name: 'RU AdList', url: 'https://easylist-downloads.adblockplus.org/ruadlist.txt' },
  { id: 'peterlowe', name: 'Peter Lowe · Ad Servers', url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext' }
];

const STALE_AFTER_MS = 72 * 60 * 60 * 1000;      // список старше 3 суток — обновить
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_LIST_BYTES = 15 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20000;
const STATS_THROTTLE_MS = 300;

/* ------------------------------------------------------------------ */
/* Домены                                                              */
/* ------------------------------------------------------------------ */

// Частые двухуровневые публичные суффиксы. Полный PSL не тащим ради веса;
// для third-party-эвристики этого покрытия достаточно.
const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk', 'sch.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'asn.au', 'id.au',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp',
  'com.br', 'net.br', 'org.br', 'com.tr', 'com.mx', 'com.ar', 'com.co',
  'com.pe', 'com.ve', 'com.ec', 'com.uy', 'com.py', 'com.bo', 'com.do',
  'com.gt', 'com.pa', 'com.sv', 'com.ni', 'com.hn', 'com.cy', 'com.mt',
  'co.in', 'net.in', 'org.in', 'co.nz', 'net.nz', 'org.nz',
  'co.za', 'co.ke', 'co.ug', 'co.tz', 'co.zm', 'co.zw', 'com.ng',
  'com.eg', 'com.sa', 'com.sg', 'com.hk', 'com.tw', 'com.my', 'com.ph',
  'com.vn', 'com.pk', 'com.bd', 'com.np', 'com.lk', 'com.kh', 'com.mm',
  'co.kr', 'or.kr', 'co.th', 'or.th', 'ac.th', 'co.id', 'or.id', 'ac.id',
  'com.cn', 'net.cn', 'org.cn', 'com.ua', 'com.pl', 'net.pl', 'com.pl',
  'co.il', 'org.il', 'com.ge', 'com.am', 'com.kz', 'com.kg', 'com.uz',
  'com.az', 'com.by', 'com.md', 'com.ru', 'net.ru', 'org.ru', 'pp.ru',
  'msk.ru', 'spb.ru', 'com.lv', 'com.lt', 'com.ee', 'com.hr', 'com.mk',
  'com.al', 'com.ba', 'com.gr', 'com.pt', 'com.es', 'com.ro', 'com.bg',
  'com.cy', 'com.tn', 'com.ma', 'com.dz', 'com.ly', 'com.et', 'com.gh',
  'com.cm', 'com.ci', 'com.sn', 'com.mu', 'com.sc', 'com.fj', 'com.pg'
]);

function registrableDomain(host) {
  const value = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!value || /^\d+\.\d+\.\d+\.\d+$/.test(value) || value.includes(':')) return value;
  const labels = value.split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_PART_SUFFIXES.has(lastTwo)) return labels.slice(-3).join('.');
  return lastTwo;
}

function* hostSuffixes(host) {
  const labels = host.split('.');
  for (let i = 0; i <= labels.length - 2; i += 1) {
    yield labels.slice(i).join('.');
  }
}

/* ------------------------------------------------------------------ */
/* Парсер правил                                                       */
/* ------------------------------------------------------------------ */

const TYPE_OPTION_MAP = {
  script: 'script',
  image: 'image',
  stylesheet: 'stylesheet',
  xmlhttprequest: 'xhr',
  subdocument: 'subFrame',
  font: 'font',
  media: 'media',
  websocket: 'webSocket',
  ping: 'ping',
  object: 'object',
  other: 'other'
};

const HOSTS_LINE = /^(?:0\.0\.0\.0|127\.0\.0\.1|::1|::)\s+([a-z0-9.-]+)/i;
const HOSTS_SKIP = new Set(['localhost', 'localhost.localdomain', 'local', 'broadcasthost', 'ip6-localhost', 'ip6-loopback']);

/**
 * Разбирает одну строку фильтра. Возвращает правило либо null, если строка —
 * комментарий, косметика, правило с путём или содержит неподдерживаемые опции
 * (такие безопаснее пропустить, чем применить неправильно).
 */
function parseFilterLine(rawLine) {
  const line = String(rawLine || '').trim();
  if (!line || line.startsWith('!') || line.startsWith('[') || line.startsWith('#')) return null;
  if (line.includes('##') || line.includes('#@#') || line.includes('#$#') || line.includes('#?#')) return null;

  const hosts = HOSTS_LINE.exec(line);
  if (hosts) {
    const host = hosts[1].toLowerCase().replace(/\.$/, '');
    if (HOSTS_SKIP.has(host) || !host.includes('.')) return null;
    return makeRule({ host, exception: false, options: [] });
  }

  let rest = line;
  let exception = false;
  if (rest.startsWith('@@')) {
    exception = true;
    rest = rest.slice(2);
  }
  if (!rest.startsWith('||')) return null;
  rest = rest.slice(2);

  const end = rest.search(/[\^/$]/);
  const host = (end === -1 ? rest : rest.slice(0, end)).toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) return null;

  const tail = end === -1 ? '' : rest.slice(end);
  if (tail.startsWith('/')) return null; // ||host/path — правила с путями не поддерживаем

  let optionsText = '';
  if (tail.startsWith('^')) {
    const after = tail.slice(1);
    if (after && !after.startsWith('$')) return null;
    optionsText = after.slice(1);
  } else if (tail.startsWith('$')) {
    optionsText = tail.slice(1);
  }

  const options = optionsText
    ? optionsText.split(',').map((option) => option.trim().toLowerCase()).filter(Boolean)
    : [];
  return makeRule({ host, exception, options });
}

function makeRule({ host, exception, options }) {
  const rule = {
    host,
    exception,
    thirdPartyOnly: false,
    firstPartyOnly: false,
    important: false,
    badfilter: false,
    types: null,
    excludeTypes: null,
    includeDomains: null,
    excludeDomains: null
  };
  const normalizedOptions = [];

  for (const option of options) {
    if (option === 'third-party' || option === '3p' || option === '~first-party' || option === '~1p') {
      rule.thirdPartyOnly = true;
    } else if (option === 'first-party' || option === '1p' || option === '~third-party' || option === '~3p') {
      rule.firstPartyOnly = true;
    } else if (option === 'important') {
      rule.important = true;
    } else if (option === 'badfilter') {
      rule.badfilter = true;
      continue; // badfilter не входит в ключ правила
    } else if (option === 'all' || option === 'match-case') {
      // не влияет на доменный матчинг
    } else if (option.startsWith('domain=') || option.startsWith('from=')) {
      for (const entry of option.slice(option.indexOf('=') + 1).split('|')) {
        if (!entry) continue;
        if (entry.startsWith('~')) {
          (rule.excludeDomains ||= new Set()).add(entry.slice(1));
        } else {
          (rule.includeDomains ||= new Set()).add(entry);
        }
      }
    } else if (TYPE_OPTION_MAP[option]) {
      (rule.types ||= new Set()).add(TYPE_OPTION_MAP[option]);
    } else if (option.startsWith('~') && TYPE_OPTION_MAP[option.slice(1)]) {
      (rule.excludeTypes ||= new Set()).add(TYPE_OPTION_MAP[option.slice(1)]);
    } else {
      return null; // неизвестная опция ($csp, $redirect, $removeparam, ...) — пропускаем строку
    }
    normalizedOptions.push(option);
  }

  if (rule.thirdPartyOnly && rule.firstPartyOnly) return null;

  normalizedOptions.sort();
  rule.key = `${exception ? '@@' : ''}||${host}^${normalizedOptions.length ? `$${normalizedOptions.join(',')}` : ''}`;
  return rule;
}

/* ------------------------------------------------------------------ */
/* Движок                                                              */
/* ------------------------------------------------------------------ */

class AdblockEngine {
  constructor() {
    this.enabled = true;
    this.allowlist = new Set();       // registrable-домены сайтов, где адблок выключен
    this.sources = new Map();         // name -> rule[]
    this.badFilters = new Set();      // ключи правил, отключённых $badfilter
    this.byHost = new Map();          // host -> rule[]
    this.totalRules = 0;
  }

  setSourceText(name, text) {
    const rules = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      const rule = parseFilterLine(line);
      if (rule) rules.push(rule);
    }
    this.sources.set(name, rules);
    this.rebuild();
    return rules.length;
  }

  removeSource(name) {
    this.sources.delete(name);
    this.rebuild();
  }

  rebuild() {
    this.badFilters.clear();
    for (const rules of this.sources.values()) {
      for (const rule of rules) if (rule.badfilter) this.badFilters.add(rule.key);
    }
    this.byHost.clear();
    let count = 0;
    for (const rules of this.sources.values()) {
      for (const rule of rules) {
        if (rule.badfilter || this.badFilters.has(rule.key)) continue;
        const bucket = this.byHost.get(rule.host);
        if (bucket) bucket.push(rule);
        else this.byHost.set(rule.host, [rule]);
        count += 1;
      }
    }
    this.totalRules = count;
  }

  sourceStats() {
    return Array.from(this.sources, ([name, rules]) => ({
      name,
      ruleCount: rules.filter((rule) => !rule.badfilter && !this.badFilters.has(rule.key)).length
    }));
  }

  domainOptionMatches(domains, pageHost) {
    if (!pageHost) return false;
    for (const domain of domains) {
      if (pageHost === domain || pageHost.endsWith(`.${domain}`)) return true;
    }
    return false;
  }

  ruleApplies(rule, context) {
    if (rule.thirdPartyOnly && !context.thirdParty) return false;
    if (rule.firstPartyOnly && context.thirdParty) return false;
    if (rule.types && !rule.types.has(context.resourceType)) return false;
    if (rule.excludeTypes && rule.excludeTypes.has(context.resourceType)) return false;
    if (rule.includeDomains && !this.domainOptionMatches(rule.includeDomains, context.pageHost)) return false;
    if (rule.excludeDomains && this.domainOptionMatches(rule.excludeDomains, context.pageHost)) return false;
    return true;
  }

  /**
   * shouldBlock({ url, pageUrl, resourceType }) -> { blocked, rule? }
   * pageUrl — адрес страницы-владельца запроса (из TabManager), может быть null.
   */
  shouldBlock({ url, pageUrl, resourceType }) {
    if (!this.enabled) return { blocked: false };
    if (resourceType === 'mainFrame') return { blocked: false };

    let requestHost;
    try {
      const target = new URL(url);
      if (!['http:', 'https:', 'ws:', 'wss:'].includes(target.protocol)) return { blocked: false };
      requestHost = target.hostname.toLowerCase();
    } catch {
      return { blocked: false };
    }
    if (!requestHost) return { blocked: false };

    let pageHost = null;
    if (pageUrl) {
      try {
        const page = new URL(pageUrl);
        if (['http:', 'https:'].includes(page.protocol)) pageHost = page.hostname.toLowerCase();
      } catch { /* about:blank и т.п. */ }
    }

    if (pageHost && this.allowlist.has(registrableDomain(pageHost))) return { blocked: false };

    const thirdParty = pageHost
      ? registrableDomain(requestHost) !== registrableDomain(pageHost)
      : true;
    const context = { requestHost, pageHost, resourceType, thirdParty };

    let blockRule = null;
    let exceptionRule = null;
    for (const suffix of hostSuffixes(requestHost)) {
      const rules = this.byHost.get(suffix);
      if (!rules) continue;
      for (const rule of rules) {
        if (!this.ruleApplies(rule, context)) continue;
        if (rule.exception) {
          if (!exceptionRule || rule.important) exceptionRule = rule;
        } else if (!blockRule || (rule.important && !blockRule.important)) {
          blockRule = rule;
        }
      }
    }

    // Приоритет: $important-блок > исключение > обычный блок.
    if (blockRule && blockRule.important) return { blocked: true, rule: blockRule.key };
    if (exceptionRule) return { blocked: false };
    if (blockRule) return { blocked: true, rule: blockRule.key };
    return { blocked: false };
  }
}

/* ------------------------------------------------------------------ */
/* Загрузка списков                                                    */
/* ------------------------------------------------------------------ */

function fetchText(url, { etag, lastModified } = {}, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'FARON-Browser/1.0', 'Accept-Encoding': 'gzip, deflate, br' };
    if (etag) headers['If-None-Match'] = etag;
    if (lastModified) headers['If-Modified-Since'] = lastModified;

    const request = https.get(url, { headers }, (response) => {
      const status = response.statusCode || 0;
      if ([301, 302, 307, 308].includes(status) && response.headers.location) {
        response.resume();
        if (redirectsLeft <= 0) return reject(new Error('Слишком много редиректов'));
        const nextUrl = new URL(response.headers.location, url).href;
        return resolve(fetchText(nextUrl, { etag, lastModified }, redirectsLeft - 1));
      }
      if (status === 304) {
        response.resume();
        return resolve({ notModified: true });
      }
      if (status !== 200) {
        response.resume();
        return reject(new Error(`HTTP ${status}`));
      }

      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_LIST_BYTES) {
          request.destroy();
          reject(new Error('Список фильтров слишком большой'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          let body = Buffer.concat(chunks);
          const encoding = String(response.headers['content-encoding'] || '').toLowerCase();
          if (encoding === 'gzip') body = zlib.gunzipSync(body);
          else if (encoding === 'deflate') body = zlib.inflateSync(body);
          else if (encoding === 'br') body = zlib.brotliDecompressSync(body);
          resolve({
            body: body.toString('utf8'),
            etag: response.headers.etag || null,
            lastModified: response.headers['last-modified'] || null
          });
        } catch (error) {
          reject(error);
        }
      });
      response.on('error', reject);
    });
    request.setTimeout(FETCH_TIMEOUT_MS, () => request.destroy(new Error('Таймаут загрузки списка')));
    request.on('error', reject);
  });
}

/* ------------------------------------------------------------------ */
/* Менеджер (Electron-обвязка)                                         */
/* ------------------------------------------------------------------ */

class AdblockManager {
  /**
   * electronSession — session.defaultSession;
   * dataDir — каталог данных адблока (userData/adblock);
   * hooks: { getMainWindow, getTab(id), getTabByWebContentsId(wcId) }.
   */
  constructor(electronSession, dataDir, hooks) {
    this.session = electronSession;
    this.dataDir = dataDir;
    this.hooks = hooks || {};
    this.engine = new AdblockEngine();
    this.config = { enabled: true, allowlist: [], lists: {} };
    this.configPath = path.join(dataDir, 'config.json');
    this.listsDir = path.join(dataDir, 'lists');
    this.tabCounts = new Map();
    this.pendingStats = new Map();
    this.timers = [];
    this.updating = null;
    this.disposed = false;
  }

  async init() {
    this.loadConfig();
    this.engine.enabled = this.config.enabled !== false;
    this.engine.allowlist = new Set(this.config.allowlist);
    this.engine.setSourceText('builtin', BUILTIN_RULES_TEXT);

    fs.mkdirSync(this.listsDir, { recursive: true });
    for (const list of DEFAULT_LISTS) {
      const filePath = path.join(this.listsDir, `${list.id}.txt`);
      try {
        if (fs.existsSync(filePath)) {
          this.engine.setSourceText(list.id, fs.readFileSync(filePath, 'utf8'));
        }
      } catch (error) {
        console.warn(`[adblock] Не удалось прочитать кэш списка ${list.name}:`, error.message);
      }
    }

    this.attach();

    if (this.isUpdateDue()) {
      this.timers.push(setTimeout(() => {
        this.updateLists().catch((error) => console.warn('[adblock] Обновление списков не удалось:', error.message));
      }, 8000));
    }
    this.timers.push(setInterval(() => {
      if (!this.isUpdateDue()) return;
      this.updateLists().catch((error) => console.warn('[adblock] Обновление списков не удалось:', error.message));
    }, UPDATE_CHECK_INTERVAL_MS));
  }

  isUpdateDue() {
    return DEFAULT_LISTS.some((list) => {
      const meta = this.config.lists[list.id];
      return !meta?.updatedAt || Date.now() - meta.updatedAt > STALE_AFTER_MS;
    });
  }

  loadConfig() {
    try {
      const stored = loadStore(this.configPath);
      this.config = {
        enabled: stored.enabled !== false,
        allowlist: Array.isArray(stored.allowlist)
          ? stored.allowlist.filter((entry) => typeof entry === 'string' && /^[a-z0-9.-]+$/i.test(entry))
          : [],
        lists: stored.lists && typeof stored.lists === 'object' ? stored.lists : {}
      };
    } catch (error) {
      console.warn('[adblock] Конфиг повреждён, использую значения по умолчанию:', error.message);
    }
  }

  persistConfig() {
    try {
      writeJsonFile(this.configPath, this.config);
    } catch (error) {
      console.warn('[adblock] Не удалось сохранить конфиг:', error.message);
    }
  }

  attach() {
    this.session.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (details, callback) => this.handleRequest(details, callback)
    );
  }

  handleRequest(details, callback) {
    try {
      if (this.disposed) return callback({});

      // Запросы самого UI браузера (FarSearch, вход, ИИ-чат) не фильтруем.
      const mainWindow = this.hooks.getMainWindow?.();
      if (mainWindow && !mainWindow.isDestroyed() && details.webContentsId === mainWindow.webContents.id) {
        return callback({});
      }

      // Фильтруем только запросы известных вкладок. Окно OAuth, DevTools,
      // фоновые страницы расширений и прочее не трогаем.
      const tab = this.hooks.getTabByWebContentsId?.(details.webContentsId);
      if (!tab) return callback({});

      if (details.resourceType === 'mainFrame') {
        this.resetTabCount(tab.id);
        return callback({});
      }

      const decision = this.engine.shouldBlock({
        url: details.url,
        pageUrl: tab.url,
        resourceType: details.resourceType
      });
      if (decision.blocked) {
        this.bumpTabCount(tab.id);
        return callback({ cancel: true });
      }
      return callback({});
    } catch (error) {
      // Адблок не должен ронять навигацию ни при каких обстоятельствах.
      console.warn('[adblock] Ошибка обработки запроса:', error.message);
      return callback({});
    }
  }

  bumpTabCount(tabId) {
    this.tabCounts.set(tabId, (this.tabCounts.get(tabId) || 0) + 1);
    if (this.pendingStats.has(tabId)) return;
    this.pendingStats.set(tabId, setTimeout(() => {
      this.pendingStats.delete(tabId);
      this.sendStats(tabId);
    }, STATS_THROTTLE_MS));
  }

  resetTabCount(tabId) {
    if (!this.tabCounts.get(tabId)) return;
    this.tabCounts.set(tabId, 0);
    this.sendStats(tabId);
  }

  sendStats(tabId) {
    const mainWindow = this.hooks.getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('adblock-stats', { tabId, count: this.tabCounts.get(tabId) || 0 });
  }

  forgetTab(tabId) {
    this.tabCounts.delete(tabId);
    const timer = this.pendingStats.get(tabId);
    if (timer) clearTimeout(timer);
    this.pendingStats.delete(tabId);
  }

  siteInfoForTab(tabId) {
    const tab = tabId ? this.hooks.getTab?.(tabId) : null;
    let host = null;
    if (tab?.url) {
      try {
        const url = new URL(tab.url);
        if (['http:', 'https:'].includes(url.protocol)) host = url.hostname.toLowerCase();
      } catch { /* about:blank */ }
    }
    const site = host ? registrableDomain(host) : null;
    return { host, site, siteAllowed: site ? this.engine.allowlist.has(site) : false };
  }

  getState(tabId) {
    const { host, site, siteAllowed } = this.siteInfoForTab(tabId);
    const stats = this.engine.sourceStats();
    return {
      enabled: this.engine.enabled,
      host,
      site,
      siteAllowed,
      blockedOnPage: this.tabCounts.get(tabId) || 0,
      totalRules: this.engine.totalRules,
      builtinRules: stats.find((entry) => entry.name === 'builtin')?.ruleCount || 0,
      updating: Boolean(this.updating),
      lists: DEFAULT_LISTS.map((list) => {
        const meta = this.config.lists[list.id] || {};
        return {
          id: list.id,
          name: list.name,
          url: list.url,
          ruleCount: stats.find((entry) => entry.name === list.id)?.ruleCount || 0,
          updatedAt: meta.updatedAt || null,
          error: meta.error || null
        };
      })
    };
  }

  setEnabled(enabled) {
    this.engine.enabled = Boolean(enabled);
    this.config.enabled = this.engine.enabled;
    this.persistConfig();
    return { enabled: this.engine.enabled };
  }

  toggleSite(tabId) {
    const { site } = this.siteInfoForTab(tabId);
    if (!site) throw new Error('Откройте сайт, чтобы настроить адблок для него.');
    const siteAllowed = !this.engine.allowlist.has(site);
    if (siteAllowed) this.engine.allowlist.add(site);
    else this.engine.allowlist.delete(site);
    this.config.allowlist = Array.from(this.engine.allowlist);
    this.persistConfig();
    return { site, siteAllowed };
  }

  updateLists() {
    if (this.updating) return this.updating;
    this.updating = this.runUpdate().finally(() => { this.updating = null; });
    return this.updating;
  }

  async runUpdate() {
    const results = [];
    for (const list of DEFAULT_LISTS) {
      const meta = this.config.lists[list.id] || {};
      try {
        const response = await fetchText(list.url, { etag: meta.etag, lastModified: meta.lastModified });
        if (response.notModified) {
          meta.updatedAt = Date.now();
          meta.error = null;
          results.push({ id: list.id, name: list.name, status: 'not-modified' });
        } else {
          const filePath = path.join(this.listsDir, `${list.id}.txt`);
          const temporaryPath = `${filePath}.${process.pid}.tmp`;
          fs.writeFileSync(temporaryPath, response.body, 'utf8');
          fs.renameSync(temporaryPath, filePath);
          const ruleCount = this.engine.setSourceText(list.id, response.body);
          meta.etag = response.etag;
          meta.lastModified = response.lastModified;
          meta.updatedAt = Date.now();
          meta.error = null;
          results.push({ id: list.id, name: list.name, status: 'updated', ruleCount });
        }
      } catch (error) {
        meta.error = error.message;
        results.push({ id: list.id, name: list.name, status: 'error', error: error.message });
      }
      this.config.lists[list.id] = meta;
    }
    this.persistConfig();
    return results;
  }

  dispose() {
    this.disposed = true;
    for (const timer of this.timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    this.timers = [];
    for (const timer of this.pendingStats.values()) clearTimeout(timer);
    this.pendingStats.clear();
    try {
      this.session.webRequest.onBeforeRequest(null);
    } catch { /* сессия уже уничтожена */ }
  }
}

module.exports = {
  AdblockEngine,
  AdblockManager,
  parseFilterLine,
  registrableDomain,
  fetchText,
  DEFAULT_LISTS,
  BUILTIN_DOMAINS
};
