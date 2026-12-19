'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const zlib = require('node:zlib');
const { writeJsonFile, loadStore } = require('../storage');

const ADBLOCK_PROTOCOLS = [
  { id: 'soft', name: 'Мягкий', desc: 'Только доменные правила и трекеры. Максимум совместимости.' },
  { id: 'strict', name: 'Жёсткий', desc: 'Все домены, списки EasyList/RU AdList, path-правила и косметическое скрытие баннеров.' },
  { id: 'antispy', name: 'ANTISPY', desc: 'Физически не даёт сайту вызвать рекламу (блок попапов, реальный обрыв fetch/XHR, блок createElement), режет сетевые запросы и скрывается от детекторов.' }
];
const ADBLOCK_PROTOCOL_IDS = new Set(ADBLOCK_PROTOCOLS.map((p) => p.id));
const DEFAULT_PROTOCOL = 'antispy';
const EMPTY_JS_DATA_URL = 'data:application/javascript;charset=utf-8,';
const EMPTY_CSS_DATA_URL = 'data:text/css;charset=utf-8,';
const EMPTY_GIF_DATA_URL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const BUILTIN_DOMAINS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'google-analytics.com', 'adservice.google.com', 'adservice.google.ru',
  'googletagservices.com', '2mdn.net', 'admob.com', 'app-measurement.com',
  'googletagmanager.com', 'pagead2.googlesyndication.com',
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
  'assoc-amazon.com', 'advmaker.net', 'advmaker.ru', 'advmaker.com',
  'popads.net', 'popcash.net', 'propellerads.com', 'propellerclick.com',
  'popmyads.com', 'exoclick.com', 'exosrv.com', 'juicyads.com',
  'trafficjunky.net', 'trafficfactory.biz', 'adsterra.com',
  'hilltopads.com', 'hilltopads.net', 'clickadu.com', 'adcash.com',
  'a-ads.com', 'coinzilla.io', 'ad-maven.com', 'revenuehits.com',
  'revrtb.com', 'rtbhouse.com', 'bidswitch.net', 'mfadsrvr.com',
  'adhigh.net', 'adrecover.com', 'blockthrough.com', 'admiral.mgr.consensu.org',
  'getadmiral.com', 'acceptableads.com', 'adblockanalytics.com',
  'scorecardresearch.com', 'quantserve.com', 'quantcount.com',
  'imrworldwide.com', 'chartbeat.com', 'chartbeat.net',
  'hotjar.com', 'hotjar.io', 'mouseflow.com', 'crazyegg.com',
  'luckyorange.com', 'fullstory.com', 'inspectlet.com', 'clicktale.net',
  'mixpanel.com', 'mxpnl.com', 'segment.io', 'amplitude.com',
  'heapanalytics.com', 'nr-data.net', 'clarity.ms', 'bat.bing.com',
  'sentry.io', 'bugsnag.com', 'logrocket.io', 'smartlook.com',
  'krxd.net', 'bluekai.com', 'exelator.com', 'eyeota.net', 'lotame.com',
  'crwdcntrl.net', 'adsymptotic.com', 'agkn.com', 'mathtag.com',
  'rfihub.com', 'simpli.fi', 'sitescout.com', 'tapad.com', 'turn.com',
  'w55c.net', 'bidr.io', 'company-target.com', 'demdex.net', 'omtrdc.net',
  'everesttech.net', '2o7.net', 'adsafeprotected.com', 'doubleverify.com',
  'moatads.com', 'stickyadstv.com', 'springserve.com', 'lkqd.net',
  'connect.facebook.net', 'pixel.facebook.com',
  'static.ads-twitter.com', 'ads-twitter.com', 'analytics.twitter.com',
  'px.ads.linkedin.com', 'snap.licdn.com', 'analytics.tiktok.com',
  'mc.yandex.ru', 'an.yandex.ru', 'awaps.yandex.ru', 'webvisor.org',
  'yandexadexchange.net', 'adfox.ru', 'adriver.ru', 'rotaban.ru',
  'directadvert.ru', 'actionteaser.ru', 'begun.ru', 'sape.ru',
  'gnezdo.ru', 'visitweb.com', 'trafmag.com', 'relap.io',
  'top-fwz1.mail.ru', 'ad.mail.ru', 'target.my.com', 'r.mradx.net',
  'counter.rambler.ru', 'st.top100.ru', 'counter.yadro.ru',
  'openstat.net', 'spylog.com', 'spylog.ru', 'hotlog.ru', 'tns-counter.ru',
  'recreativ.ru', 'marketgid.ru', 'teaser.net', 'admitad.com',
  'fyber.com', 's.youtube.com', 'posthog.com', 'eu.i.posthog.com',
  'bnc.lt', 'kochava.com', 'control.kochava.com',
  'an.facebook.com', 'tr.facebook.com',
  'ads-api.twitter.com', 'ads-api.x.com',
  'd.reddit.com', 'pixel.quora.com',
  'cdn.cookielaw.org', 'geolocation.onetrust.com',
  'consent.cookiebot.com', 'consent.trustarc.com',
  'sdk.privacy-center.org', 'cdn.privacy-mgmt.com', 'app.usercentrics.eu',
  'dynamicyield.com', 'cdn.dynamicyield.com',
  'widget.intercom.io', 'dai.google.com', 'g.jwpsrv.com'
];

const BUILTIN_RULES_TEXT = BUILTIN_DOMAINS.map((domain) => `||${domain}^`).join('\n');

const BUILTIN_PATH_PATTERNS = [
  /\/pagead\//i,
  /\/adserver\//i,
  /\/adservice\//i,
  /\/adunit\//i,
  /\/adslot\//i,
  /\/adframe\//i,
  /\/adsystem\//i,
  /\/adsbygoogle/i,
  /\/googlesyndication/i,
  /\/doubleclick/i,
  /\/advmaker/i,
  /\/yandex_rtb/i,
  /\/banners?\/[^/?#]*\.(?:png|jpe?g|gif|webp|svg|js|html?)/i,
  /(?:^|[\/_.-])(?:468x60|728x90|300x250|300x600|160x600|120x600|320x50|320x100|970x250|970x90|240x400)(?:[\/_.-]|$)/i,
  /\/ads[\/_-](?:banner|loader|script|pixel|frame|tag|init|core|delivery|server)/i,
  /\/(?:popunder|clickunder|popads|teaser(?:block|net|ads)?)(?:[\/_.-]|$)/i,
  /\/(?:prebid|pubads|gpt|show_ads|adsense|adexchange|adbanner)(?:\.min)?\.js(?:[?#]|$)/i,
  /\/(?:gtag\/js|analytics\.js|fbevents\.js|metrika\/tag\.js|watch\.js|pixel\.(?:gif|png|js))(?:[?#]|$)/i,
  /\/(?:anti-?adblock|adblock-?detect|fuckadblock|blockadblock|adblocker)(?:[\/_.-]|$)/i,
  /[?&](?:ad_client|ad_slot|adunit|utm_source=doubleclick|google_ad_client)=/i
];

const BUILTIN_PATH_ALLOWLIST_HOSTS = new Set([
  'github.com', 'raw.githubusercontent.com', 'gist.github.com',
  'discord.com', 'discordapp.com', 'cdn.discordapp.com',
  'accounts.google.com', 'oauth2.googleapis.com', 'localhost', '127.0.0.1'
]);

const BUILTIN_COSMETIC_SELECTORS = [
  'ins.adsbygoogle',
  '.adsbygoogle',
  '[data-ad-slot]',
  '[data-ad-client]',
  '[data-ad-unit]',
  '[data-adunit]',
  '[data-google-query-id]',
  '[id^="google_ads_iframe_"]',
  '[id^="div-gpt-ad-"]',
  '[id^="yandex_rtb_"]',
  '[class*="yandex_rtb"]',
  '[id^="adfox_"]',
  'iframe[src*="doubleclick.net"]',
  'iframe[src*="googlesyndication.com"]',
  'iframe[src*="adservice.google"]',
  'iframe[src*="adserver"]',
  'iframe[src*="advmaker"]',
  'iframe[src*="taboola.com"]',
  'iframe[src*="outbrain.com"]',
  'iframe[src*="mgid.com"]',
  'img[src*="advmaker"]',
  'img[src*="doubleclick.net"]',
  'img[src*="googlesyndication.com"]',
  'img[src*="/banner/"]',
  'img[src*="/banners/"]',
  'img[src*="468x60"]',
  'img[src*="728x90"]',
  'img[src*="300x250"]',
  'img[src*="160x600"]',
  'img[src*="970x250"]',
  'img[alt*="advmaker" i]',
  'a[href*="advmaker"]',
  'a[href*="doubleclick.net"]',
  'a[href*="googleadservices.com"]',
  'a[href*="propellerads.com"]',
  'a[href*="exoclick.com"]',
  'a[href*="adsterra.com"]',
  '.ad-banner',
  '.banner-ad',
  '.ads-banner',
  '.ad-container',
  '.ad-wrapper',
  '.ad-slot',
  '.ad-unit',
  '.ad-box',
  '.ad-block-banner',
  '.advert-banner',
  '.sponsored-ad',
  '.teaser-block',
  '.mgid-widget',
  '.taboola-widget',
  '.outbrain-widget',
  '#ad-banner',
  '#banner-ad',
  '#top-ad',
  '#bottom-ad',
  '#sidebar-ad',
  '.static-banner',
  '[data-banner-id]'
];

const STEALTH_SCRIPTLET = `
(() => {
  try {
    const defineSafe = (obj, prop, value) => {
      try {
        Object.defineProperty(obj, prop, {
          configurable: true,
          enumerable: true,
          get: () => value,
          set: () => {}
        });
      } catch {}
    };
    const noop = () => {};
    defineSafe(window, 'canRunAds', true);
    defineSafe(window, 'isAdBlockActive', false);
    defineSafe(window, 'adBlockDetected', false);
    defineSafe(window, 'adblockDetected', false);
    defineSafe(window, 'hasAdblock', false);
    defineSafe(window, 'noAdBlock', true);
    defineSafe(window, 'google_ad_status', 1);
    if (!Array.isArray(window.adsbygoogle)) {
      const q = [];
      q.loaded = true;
      q.push = function () { return this.length; };
      defineSafe(window, 'adsbygoogle', q);
    }
    if (typeof window.ga !== 'function') {
      const gaStub = function () {};
      gaStub.q = [];
      gaStub.l = Date.now();
      defineSafe(window, 'ga', gaStub);
    }
    if (typeof window.gtag !== 'function') {
      defineSafe(window, 'gtag', noop);
    }
    if (typeof window.fbq !== 'function') {
      const fbqStub = function () {};
      fbqStub.callMethod = noop;
      fbqStub.queue = [];
      fbqStub.loaded = true;
      fbqStub.version = '2.0';
      defineSafe(window, 'fbq', fbqStub);
    }
    if (typeof window.ym !== 'function') {
      defineSafe(window, 'ym', noop);
    }
    const stubDetector = {
      onDetected: () => stubDetector,
      onNotDetected: (cb) => { if (typeof cb === 'function') setTimeout(cb, 0); return stubDetector; },
      on: (_t, cb) => { if (typeof cb === 'function' && _t === false) setTimeout(cb, 0); return stubDetector; },
      check: () => false,
      emitEvent: () => stubDetector,
      setOption: () => stubDetector
    };
    if (!window.fuckAdBlock) defineSafe(window, 'fuckAdBlock', stubDetector);
    if (!window.blockAdBlock) defineSafe(window, 'blockAdBlock', stubDetector);
    if (!window.sniffAdBlock) defineSafe(window, 'sniffAdBlock', stubDetector);
    const hideBannerImages = () => {
      try {
        const imgs = document.querySelectorAll('img[src*="advmaker"],img[src*="468x60"],img[src*="728x90"],img[src*="300x250"],img[src*="160x600"],img[src*="/banner/"],img[src*="/banners/"],iframe[src*="doubleclick"],iframe[src*="googlesyndication"],ins.adsbygoogle');
        for (const el of imgs) {
          el.style.setProperty('display', 'none', 'important');
          el.style.setProperty('visibility', 'hidden', 'important');
          el.style.setProperty('width', '0', 'important');
          el.style.setProperty('height', '0', 'important');
          const parent = el.parentElement;
          if (parent && parent.tagName === 'A' && parent.children.length === 1) {
            parent.style.setProperty('display', 'none', 'important');
            parent.style.setProperty('visibility', 'hidden', 'important');
          }
        }
      } catch {}
    };
    hideBannerImages();
    if (!window.__faronAdObserver && typeof MutationObserver === 'function') {
      window.__faronAdObserver = new MutationObserver(hideBannerImages);
      window.__faronAdObserver.observe(document.documentElement || document.body, { childList: true, subtree: true });
    }
  } catch {}
})();
`;

const ANTISPY_HARD_GUARD = `
(() => {
  try {
    if (window.__faronAntispyActive) return;
    window.__faronAntispyActive = true;
    const AD_RE = /(doubleclick|googlesyndication|googleadservices|adsbygoogle|pagead|adservice|adserver|advmaker|popads|popcash|propellerads|exoclick|adsterra|taboola|outbrain|mgid|marketgid|criteo|adnxs|rubiconproject|pubmatic|openx|smartadserver|yandex_rtb|adfox|adriver|fyber|kochava|dynamicyield|cookielaw|cookiebot|onetrust|popunder|clickunder|anti-?adblock|adblock-?detect|fuckadblock|blockadblock)/i;
    const isAdUrl = (val) => {
      if (typeof val !== 'string' || !val) return false;
      return AD_RE.test(val);
    };
    const origOpen = window.open;
    if (typeof origOpen === 'function') {
      window.open = function (url, target, features) {
        if (!url || isAdUrl(String(url))) return null;
        return origOpen.call(window, url, target, features);
      };
    }
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (input, init) {
        const u = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        if (isAdUrl(u)) return Promise.reject(new TypeError('Failed to fetch'));
        return origFetch.call(window, input, init);
      };
    }
    const origXhrOpen = XMLHttpRequest.prototype.open;
    const origXhrSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      if (isAdUrl(String(url || ''))) {
        this.__faronBlockedXhr = true;
        return origXhrOpen.call(this, method, 'data:text/plain;charset=utf-8,', ...rest);
      }
      this.__faronBlockedXhr = false;
      return origXhrOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      if (this.__faronBlockedXhr) {
        try {
          Object.defineProperty(this, 'readyState', { configurable: true, get: () => 4 });
          Object.defineProperty(this, 'status', { configurable: true, get: () => 0 });
        } catch {}
        setTimeout(() => {
          try { this.dispatchEvent(new Event('error')); } catch {}
          try { if (typeof this.onerror === 'function') this.onerror(new Event('error')); } catch {}
          try { if (typeof this.onloadend === 'function') this.onloadend(new Event('loadend')); } catch {}
        }, 0);
        return;
      }
      return origXhrSend.apply(this, args);
    };
    const origCreateElement = document.createElement.bind(document);
    document.createElement = function (tagName, options) {
      const el = origCreateElement(tagName, options);
      const tag = String(tagName || '').toLowerCase();
      if (tag === 'script' || tag === 'iframe' || tag === 'img') {
        const origSetAttr = el.setAttribute.bind(el);
        el.setAttribute = function (name, value) {
          if (String(name || '').toLowerCase() === 'src' && isAdUrl(String(value || ''))) {
            return;
          }
          return origSetAttr(name, value);
        };
      }
      return el;
    };
  } catch {}
})();
`;

const DEFAULT_LISTS = [
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt' },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt' },
  { id: 'ruadlist', name: 'RU AdList', url: 'https://easylist-downloads.adblockplus.org/ruadlist.txt' },
  { id: 'peterlowe', name: 'Peter Lowe · Ad Servers', url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext' }
];

const STALE_AFTER_MS = 48 * 60 * 60 * 1000;
const UPDATE_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const MAX_LIST_BYTES = 18 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20000;
const STATS_THROTTLE_MS = 250;
const MAX_PATH_RULES = 25000;
const MAX_DOMAIN_COSMETIC = 8000;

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
  'com.cn', 'net.cn', 'org.cn', 'com.ua', 'com.pl', 'net.pl',
  'co.il', 'org.il', 'com.ge', 'com.am', 'com.kz', 'com.kg', 'com.uz',
  'com.az', 'com.by', 'com.md', 'com.ru', 'net.ru', 'org.ru', 'pp.ru',
  'msk.ru', 'spb.ru', 'com.lv', 'com.lt', 'com.ee', 'com.hr', 'com.mk',
  'com.al', 'com.ba', 'com.gr', 'com.pt', 'com.es', 'com.ro', 'com.bg',
  'com.tn', 'com.ma', 'com.dz', 'com.ly', 'com.et', 'com.gh',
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

function isSafeSelector(selector) {
  if (!selector || selector.length > 220) return false;
  if (/[{};]|url\(|expression|behavior|@import/i.test(selector)) return false;
  return true;
}

function parseCosmeticLine(rawLine) {
  const line = String(rawLine || '').trim();
  if (!line || line.startsWith('!') || line.startsWith('[') || line.includes('#@#') || line.includes('#$#') || line.includes('#?#')) {
    return null;
  }
  const idx = line.indexOf('##');
  if (idx === -1) return null;
  const domainsPart = line.slice(0, idx).trim();
  const selector = line.slice(idx + 2).trim();
  if (!isSafeSelector(selector)) return null;
  if (!domainsPart) return null;
  const domains = domainsPart
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter((d) => d && !d.startsWith('~') && /^[a-z0-9.-]+$/.test(d) && d.includes('.'));
  if (!domains.length) return null;
  return { domains, selector };
}

function parseFilterLine(rawLine) {
  const line = String(rawLine || '').trim();
  if (!line || line.startsWith('!') || line.startsWith('[') || line.startsWith('#')) return null;
  if (line.includes('##') || line.includes('#@#') || line.includes('#$#') || line.includes('#?#')) return null;

  const hosts = HOSTS_LINE.exec(line);
  if (hosts) {
    const host = hosts[1].toLowerCase().replace(/\.$/, '');
    if (HOSTS_SKIP.has(host) || !host.includes('.')) return null;
    return makeRule({ host, pathPrefix: null, exception: false, options: [] });
  }

  let rest = line;
  let exception = false;
  if (rest.startsWith('@@')) {
    exception = true;
    rest = rest.slice(2);
  }
  if (!rest.startsWith('||')) return null;
  rest = rest.slice(2);

  const optIdx = rest.indexOf('$');
  let optionsText = '';
  let pattern = rest;
  if (optIdx !== -1) {
    pattern = rest.slice(0, optIdx);
    optionsText = rest.slice(optIdx + 1);
  }

  const sepIdx = pattern.search(/[\^/]/);
  const host = (sepIdx === -1 ? pattern : pattern.slice(0, sepIdx)).toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) return null;

  let pathPrefix = null;
  if (sepIdx !== -1) {
    const tail = pattern.slice(sepIdx);
    if (tail.startsWith('^')) {
      const after = tail.slice(1);
      if (after) {
        if (!after.startsWith('/') || after.includes('*') || after.length < 3 || after.length > 140) return null;
        pathPrefix = after.replace(/\^$/, '').toLowerCase();
      }
    } else if (tail.startsWith('/')) {
      if (tail.includes('*') || tail.length < 3 || tail.length > 140) return null;
      pathPrefix = tail.replace(/\^$/, '').toLowerCase();
    }
  }

  const options = optionsText
    ? optionsText.split(',').map((option) => option.trim().toLowerCase()).filter(Boolean)
    : [];
  return makeRule({ host, pathPrefix, exception, options });
}

function makeRule({ host, pathPrefix, exception, options }) {
  const rule = {
    host,
    pathPrefix: pathPrefix || null,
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
      continue;
    } else if (option === 'all' || option === 'match-case') {
      normalizedOptions.push(option);
      continue;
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
      return null;
    }
    normalizedOptions.push(option);
  }

  if (rule.thirdPartyOnly && rule.firstPartyOnly) return null;

  normalizedOptions.sort();
  const pathKey = rule.pathPrefix || '^';
  rule.key = `${exception ? '@@' : ''}||${host}${pathKey}${normalizedOptions.length ? `$${normalizedOptions.join(',')}` : ''}`;
  return rule;
}

class AdblockEngine {
  constructor() {
    this.enabled = true;
    this.protocol = DEFAULT_PROTOCOL;
    this.allowlist = new Set();
    this.sources = new Map();
    this.cosmeticByDomain = new Map();
    this.badFilters = new Set();
    this.byHost = new Map();
    this.totalRules = 0;
  }

  setSourceText(name, text) {
    const rules = [];
    const cosmetic = new Map();
    let pathCount = 0;
    let cosmeticCount = 0;

    for (const line of String(text || '').split(/\r?\n/)) {
      const rule = parseFilterLine(line);
      if (rule) {
        if (rule.pathPrefix) {
          if (pathCount >= MAX_PATH_RULES) continue;
          pathCount += 1;
        }
        rules.push(rule);
        continue;
      }
      if (name !== 'builtin' && cosmeticCount < MAX_DOMAIN_COSMETIC) {
        const c = parseCosmeticLine(line);
        if (c) {
          for (const d of c.domains) {
            let list = cosmetic.get(d);
            if (!list) {
              list = [];
              cosmetic.set(d, list);
            }
            if (list.length < 180) {
              list.push(c.selector);
              cosmeticCount += 1;
            }
          }
        }
      }
    }

    this.sources.set(name, { rules, cosmetic });
    this.rebuild();
    return rules.length;
  }

  removeSource(name) {
    this.sources.delete(name);
    this.rebuild();
  }

  rebuild() {
    this.badFilters.clear();
    for (const source of this.sources.values()) {
      for (const rule of source.rules) if (rule.badfilter) this.badFilters.add(rule.key);
    }
    this.byHost.clear();
    this.cosmeticByDomain.clear();
    let count = 0;
    for (const source of this.sources.values()) {
      for (const rule of source.rules) {
        if (rule.badfilter || this.badFilters.has(rule.key)) continue;
        const bucket = this.byHost.get(rule.host);
        if (bucket) bucket.push(rule);
        else this.byHost.set(rule.host, [rule]);
        count += 1;
      }
      for (const [domain, selectors] of source.cosmetic.entries()) {
        let bucket = this.cosmeticByDomain.get(domain);
        if (!bucket) {
          bucket = new Set();
          this.cosmeticByDomain.set(domain, bucket);
        }
        for (const s of selectors) {
          if (bucket.size < 260) bucket.add(s);
        }
      }
    }
    this.totalRules = count;
  }

  sourceStats() {
    return Array.from(this.sources, ([name, source]) => ({
      name,
      ruleCount: source.rules.filter((rule) => !rule.badfilter && !this.badFilters.has(rule.key)).length
    }));
  }

  getCosmeticCss(pageUrl) {
    if (this.protocol === 'soft') return '';
    let pageHost = null;
    if (pageUrl) {
      try {
        const parsed = new URL(pageUrl);
        if (['http:', 'https:'].includes(parsed.protocol)) pageHost = parsed.hostname.toLowerCase();
      } catch {}
    }
    if (pageHost && this.allowlist.has(registrableDomain(pageHost))) return '';
    if (pageHost && BUILTIN_PATH_ALLOWLIST_HOSTS.has(registrableDomain(pageHost))) return '';

    const selectors = new Set(BUILTIN_COSMETIC_SELECTORS);
    if (pageHost) {
      for (const suffix of hostSuffixes(pageHost)) {
        const bucket = this.cosmeticByDomain.get(suffix);
        if (!bucket) continue;
        for (const s of bucket) selectors.add(s);
      }
    }
    if (!selectors.size) return '';
    return `${Array.from(selectors).join(',\n')} { display: none !important; visibility: hidden !important; opacity: 0 !important; pointer-events: none !important; height: 0 !important; min-height: 0 !important; max-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; }`;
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
    if (rule.pathPrefix && (this.protocol === 'soft' || !context.pathAndQuery.startsWith(rule.pathPrefix))) return false;
    return true;
  }

  shouldBlock({ url, pageUrl, resourceType }) {
    if (!this.enabled) return { blocked: false };
    if (resourceType === 'mainFrame') return { blocked: false };

    let target;
    let requestHost;
    try {
      target = new URL(url);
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
      } catch {}
    }

    if (pageHost && this.allowlist.has(registrableDomain(pageHost))) return { blocked: false };

    const pathAndQuery = `${target.pathname}${target.search}`.toLowerCase();
    const thirdParty = pageHost
      ? registrableDomain(requestHost) !== registrableDomain(pageHost)
      : true;
    const context = { requestHost, pageHost, resourceType, thirdParty, pathAndQuery };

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

    if (blockRule && blockRule.important) return { blocked: true, rule: blockRule.key };
    if (exceptionRule) return { blocked: false };
    if (blockRule) return { blocked: true, rule: blockRule.key };

    const regReq = registrableDomain(requestHost);
    if ((this.protocol === 'strict' || this.protocol === 'antispy') && !BUILTIN_PATH_ALLOWLIST_HOSTS.has(regReq) && (!pageHost || !BUILTIN_PATH_ALLOWLIST_HOSTS.has(registrableDomain(pageHost)))) {
      for (const re of BUILTIN_PATH_PATTERNS) {
        if (re.test(pathAndQuery)) {
          return { blocked: true, rule: `builtin-path:${re.source}` };
        }
      }
    }

    return { blocked: false };
  }
}

function fetchText(url, { etag, lastModified } = {}, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'FARON-Browser/1.1', 'Accept-Encoding': 'gzip, deflate, br' };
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

class AdblockManager {
  constructor(electronSession, dataDir, hooks) {
    this.session = electronSession;
    this.dataDir = dataDir;
    this.hooks = hooks || {};
    this.engine = new AdblockEngine();
    this.config = { enabled: true, protocol: DEFAULT_PROTOCOL, allowlist: [], lists: {} };
    this.configPath = path.join(dataDir, 'config.json');
    this.listsDir = path.join(dataDir, 'lists');
    this.tabCounts = new Map();
    this.pendingStats = new Map();
    this.hookedWebContents = new Set();
    this.timers = [];
    this.updating = null;
    this.disposed = false;
  }

  async init() {
    this.loadConfig();
    this.engine.enabled = this.config.enabled !== false;
    this.engine.protocol = ADBLOCK_PROTOCOL_IDS.has(this.config.protocol) ? this.config.protocol : DEFAULT_PROTOCOL;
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
      }, 6000));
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
        protocol: ADBLOCK_PROTOCOL_IDS.has(stored.protocol) ? stored.protocol : DEFAULT_PROTOCOL,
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

  ensureTabProtection(tab) {
    if (!tab || !tab.view || !tab.view.webContents) return;
    const wc = tab.view.webContents;
    if (wc.isDestroyed() || this.hookedWebContents.has(wc.id)) return;
    this.hookedWebContents.add(wc.id);

    const inject = () => {
      if (this.disposed || !this.engine.enabled || this.engine.protocol === 'soft' || wc.isDestroyed()) return;
      const pageUrl = wc.getURL() || tab.url;
      if (!pageUrl || !/^https?:\/\//i.test(pageUrl)) return;
      const css = this.engine.getCosmeticCss(pageUrl);
      if (css) wc.insertCSS(css, { cssOrigin: 'user' }).catch(() => {});
      try {
        const host = new URL(pageUrl).hostname.toLowerCase();
        if (!this.engine.allowlist.has(registrableDomain(host)) && !BUILTIN_PATH_ALLOWLIST_HOSTS.has(registrableDomain(host))) {
          wc.executeJavaScript(STEALTH_SCRIPTLET, true).catch(() => {});
          if (this.engine.protocol === 'antispy') {
            wc.executeJavaScript(ANTISPY_HARD_GUARD, true).catch(() => {});
          }
        }
      } catch {}
    };

    wc.on('dom-ready', inject);
    wc.on('did-finish-load', inject);
    wc.once('destroyed', () => {
      this.hookedWebContents.delete(wc.id);
    });
  }

  handleRequest(details, callback) {
    try {
      if (this.disposed) return callback({});

      const mainWindow = this.hooks.getMainWindow?.();
      if (mainWindow && !mainWindow.isDestroyed() && details.webContentsId === mainWindow.webContents.id) {
        return callback({});
      }

      const tab = this.hooks.getTabByWebContentsId?.(details.webContentsId);
      if (!tab) return callback({});

      this.ensureTabProtection(tab);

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
      } catch {}
    }
    const site = host ? registrableDomain(host) : null;
    return { host, site, siteAllowed: site ? this.engine.allowlist.has(site) : false };
  }

  getState(tabId) {
    const { host, site, siteAllowed } = this.siteInfoForTab(tabId);
    const stats = this.engine.sourceStats();
    return {
      enabled: this.engine.enabled,
      protocol: this.engine.protocol,
      protocols: ADBLOCK_PROTOCOLS,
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

  setProtocol(protocol) {
    const next = typeof protocol === 'string' ? protocol.trim().toLowerCase() : '';
    if (!ADBLOCK_PROTOCOL_IDS.has(next)) {
      throw new Error('Неизвестный протокол блокировщика рекламы.');
    }
    this.engine.protocol = next;
    this.config.protocol = next;
    this.persistConfig();
    return { protocol: this.engine.protocol, protocols: ADBLOCK_PROTOCOLS };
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
    this.hookedWebContents.clear();
    try {
      this.session.webRequest.onBeforeRequest(null);
    } catch {}
  }
}

module.exports = {
  AdblockEngine,
  AdblockManager,
  parseFilterLine,
  parseCosmeticLine,
  registrableDomain,
  fetchText,
  ADBLOCK_PROTOCOLS,
  DEFAULT_LISTS,
  BUILTIN_DOMAINS
};