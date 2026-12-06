'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AdblockEngine, AdblockManager, parseFilterLine, registrableDomain } = require('./adblock');

function engineWith(text) {
  const engine = new AdblockEngine();
  engine.setSourceText('test', text);
  return engine;
}

/* ---------------- парсер ---------------- */

test('parseFilterLine: базовое доменное правило', () => {
  const rule = parseFilterLine('||example.com^');
  assert.equal(rule.host, 'example.com');
  assert.equal(rule.exception, false);
});

test('parseFilterLine: опции third-party и domain', () => {
  const rule = parseFilterLine('||ads.net^$third-party,domain=site.com|~sub.site.com');
  assert.equal(rule.thirdPartyOnly, true);
  assert.ok(rule.includeDomains.has('site.com'));
  assert.ok(rule.excludeDomains.has('sub.site.com'));
});

test('parseFilterLine: комментарии, косметика, пути и неизвестные опции пропускаются', () => {
  assert.equal(parseFilterLine('! comment'), null);
  assert.equal(parseFilterLine('[Adblock Plus 2.0]'), null);
  assert.equal(parseFilterLine('example.com##.ad-banner'), null);
  assert.equal(parseFilterLine('||example.com/banner.js'), null);
  assert.equal(parseFilterLine('||example.com^$redirect=noopjs'), null);
  assert.equal(parseFilterLine('||example.com^$removeparam=utm'), null);
  assert.equal(parseFilterLine('/ads/track.js'), null);
  assert.equal(parseFilterLine('||example.*^'), null);
});

test('parseFilterLine: hosts-формат (Peter Lowe)', () => {
  const rule = parseFilterLine('0.0.0.0 tracker.example.org');
  assert.equal(rule.host, 'tracker.example.org');
  assert.equal(parseFilterLine('127.0.0.1 localhost'), null);
});

/* ---------------- матчинг ---------------- */

test('блокирует домен и его поддомены', () => {
  const engine = engineWith('||doubleclick.net^');
  assert.equal(engine.shouldBlock({
    url: 'https://g.doubleclick.net/tag.js',
    pageUrl: 'https://news.com/article',
    resourceType: 'script'
  }).blocked, true);
  assert.equal(engine.shouldBlock({
    url: 'https://doubleclick.net/x',
    pageUrl: 'https://news.com/',
    resourceType: 'image'
  }).blocked, true);
});

test('не блокирует похожие, но другие домены', () => {
  const engine = engineWith('||ads.com^');
  assert.equal(engine.shouldBlock({
    url: 'https://notads.com/x', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, false);
  assert.equal(engine.shouldBlock({
    url: 'https://ads.com.fake.net/x', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, false);
});

test('исключение @@ побеждает обычный блок', () => {
  const engine = engineWith('||tracker.net^\n@@||tracker.net^$domain=friendly.com');
  assert.equal(engine.shouldBlock({
    url: 'https://tracker.net/pixel.js', pageUrl: 'https://friendly.com/', resourceType: 'script'
  }).blocked, false);
  assert.equal(engine.shouldBlock({
    url: 'https://tracker.net/pixel.js', pageUrl: 'https://other.com/', resourceType: 'script'
  }).blocked, true);
});

test('$important обходит исключение', () => {
  const engine = engineWith('||tracker.net^\n@@||tracker.net^\n||tracker.net^$important');
  assert.equal(engine.shouldBlock({
    url: 'https://tracker.net/x', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, true);
});

test('$third-party: свой домен не блокируется', () => {
  const engine = engineWith('||analytics.example.com^$third-party');
  assert.equal(engine.shouldBlock({
    url: 'https://analytics.example.com/a.js', pageUrl: 'https://example.com/', resourceType: 'script'
  }).blocked, false);
  assert.equal(engine.shouldBlock({
    url: 'https://analytics.example.com/a.js', pageUrl: 'https://elsewhere.com/', resourceType: 'script'
  }).blocked, true);
});

test('опции типов ресурсов', () => {
  const engine = engineWith('||cdn.net^$script,image');
  assert.equal(engine.shouldBlock({
    url: 'https://cdn.net/a.js', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, true);
  assert.equal(engine.shouldBlock({
    url: 'https://cdn.net/video.mp4', pageUrl: 'https://site.com/', resourceType: 'media'
  }).blocked, false);
});

test('mainFrame не блокируется никогда', () => {
  const engine = engineWith('||doubleclick.net^');
  assert.equal(engine.shouldBlock({
    url: 'https://doubleclick.net/', pageUrl: null, resourceType: 'mainFrame'
  }).blocked, false);
});

test('белый список сайтов отключает блокировку для страницы', () => {
  const engine = engineWith('||doubleclick.net^');
  engine.allowlist.add('news.com');
  assert.equal(engine.shouldBlock({
    url: 'https://doubleclick.net/x', pageUrl: 'https://www.news.com/article', resourceType: 'script'
  }).blocked, false);
  assert.equal(engine.shouldBlock({
    url: 'https://doubleclick.net/x', pageUrl: 'https://other.com/', resourceType: 'script'
  }).blocked, true);
});

test('выключенный движок ничего не блокирует', () => {
  const engine = engineWith('||doubleclick.net^');
  engine.enabled = false;
  assert.equal(engine.shouldBlock({
    url: 'https://doubleclick.net/x', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, false);
});

test('websocket-запросы блокируются, file:// — нет', () => {
  const engine = engineWith('||tracker.net^');
  assert.equal(engine.shouldBlock({
    url: 'wss://tracker.net/socket', pageUrl: 'https://site.com/', resourceType: 'webSocket'
  }).blocked, true);
  assert.equal(engine.shouldBlock({
    url: 'file:///tracker.net/x', pageUrl: 'https://site.com/', resourceType: 'other'
  }).blocked, false);
});

test('$badfilter отключает правило, в том числе из другого списка', () => {
  const engine = new AdblockEngine();
  engine.setSourceText('easylist', '||broken.net^$third-party');
  assert.equal(engine.shouldBlock({
    url: 'https://broken.net/x', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, true);
  engine.setSourceText('ruadlist', '||broken.net^$third-party,badfilter');
  assert.equal(engine.shouldBlock({
    url: 'https://broken.net/x', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, false);
});

test('setSourceText заменяет правила списка, а не добавляет', () => {
  const engine = engineWith('||old.net^');
  engine.setSourceText('test', '||new.net^');
  assert.equal(engine.shouldBlock({
    url: 'https://old.net/x', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, false);
  assert.equal(engine.shouldBlock({
    url: 'https://new.net/x', pageUrl: 'https://site.com/', resourceType: 'script'
  }).blocked, true);
});

/* ---------------- домены ---------------- */

test('registrableDomain учитывает составные суффиксы', () => {
  assert.equal(registrableDomain('www.example.com'), 'example.com');
  assert.equal(registrableDomain('shop.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('a.b.c.example.com.ru'), 'example.com.ru');
  assert.equal(registrableDomain('example.com'), 'example.com');
  assert.equal(registrableDomain('127.0.0.1'), '127.0.0.1');
});

/* ---------------- менеджер ---------------- */

function makeManager(t, tab) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-adblock-test-'));
  const listeners = {};
  const fakeSession = {
    webRequest: {
      onBeforeRequest(filterOrListener, listener) {
        listeners.beforeRequest = typeof filterOrListener === 'function' ? filterOrListener : listener;
      }
    }
  };
  const manager = new AdblockManager(fakeSession, dataDir, {
    getMainWindow: () => null,
    getTab: (id) => (tab && tab.id === id ? tab : null),
    getTabByWebContentsId: (wcId) => (tab && tab.wcId === wcId ? tab : null)
  });
  t.after(() => {
    manager.dispose();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { manager, listeners, dataDir };
}

test('менеджер: встроенный список работает сразу, запрос вкладки блокируется', async (t) => {
  const tab = { id: 'tab-1', wcId: 42, url: 'https://news.com/article' };
  const { manager, listeners } = makeManager(t, tab);
  await manager.init();

  assert.ok(manager.engine.totalRules > 100);

  let decision;
  listeners.beforeRequest(
    { webContentsId: 42, url: 'https://mc.yandex.ru/metrika/tag.js', resourceType: 'script' },
    (result) => { decision = result; }
  );
  assert.equal(decision.cancel, true);
  assert.equal(manager.getState('tab-1').blockedOnPage, 1);

  listeners.beforeRequest(
    { webContentsId: 42, url: 'https://news.com/app.js', resourceType: 'script' },
    (result) => { decision = result; }
  );
  assert.deepEqual(decision, {});
});

test('менеджер: запросы неизвестных webContents (OAuth-окно, UI) не трогаются', async (t) => {
  const tab = { id: 'tab-1', wcId: 42, url: 'https://news.com/' };
  const { manager, listeners } = makeManager(t, tab);
  await manager.init();

  let decision;
  listeners.beforeRequest(
    { webContentsId: 999, url: 'https://doubleclick.net/x', resourceType: 'script' },
    (result) => { decision = result; }
  );
  assert.deepEqual(decision, {});
});

test('менеджер: toggleSite persist и сброс счётчика при навигации', async (t) => {
  const tab = { id: 'tab-1', wcId: 42, url: 'https://www.news.com/article' };
  const { manager, listeners, dataDir } = makeManager(t, tab);
  await manager.init();

  const result = manager.toggleSite('tab-1');
  assert.equal(result.site, 'news.com');
  assert.equal(result.siteAllowed, true);

  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  assert.ok(stored.allowlist.includes('news.com'));

  let decision;
  listeners.beforeRequest(
    { webContentsId: 42, url: 'https://doubleclick.net/x', resourceType: 'script' },
    (r) => { decision = r; }
  );
  assert.deepEqual(decision, {});

  // повторное переключение возвращает блокировку
  assert.equal(manager.toggleSite('tab-1').siteAllowed, false);

  // счётчик сбрасывается при mainFrame-навигации
  manager.tabCounts.set('tab-1', 5);
  listeners.beforeRequest(
    { webContentsId: 42, url: 'https://news.com/next', resourceType: 'mainFrame' },
    (r) => { decision = r; }
  );
  assert.deepEqual(decision, {});
  assert.equal(manager.tabCounts.get('tab-1'), 0);
});

test('менеджер: setEnabled сохраняется в конфиг', async (t) => {
  const { manager, dataDir } = makeManager(t, null);
  await manager.init();
  manager.setEnabled(false);
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  assert.equal(stored.enabled, false);
  assert.equal(manager.getState(null).enabled, false);
});
