const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const originalDataDirectory = process.env.FARON_DATA_DIR;
const testDataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-server-test-'));
process.env.FARON_DATA_DIR = testDataDirectory;
process.env.FARON_DISABLE_LEGACY_MIGRATION = '1';

const {
  app,
  getTokenUser,
  getAiLimit,
  isOwner,
  issueAccessToken,
  extractDuckDuckGoApiResults,
  prioritizeSearchResultsByLanguage,
  prioritizeOfficialResults,
  syncDiscordBoost,
  sanitizeSearchResults,
  users
} = require('./server');

process.on('exit', () => {
  if (originalDataDirectory === undefined) delete process.env.FARON_DATA_DIR;
  else process.env.FARON_DATA_DIR = originalDataDirectory;
  delete process.env.FARON_DISABLE_LEGACY_MIGRATION;
  fs.rmSync(testDataDirectory, { recursive: true, force: true });
});

test('only the configured owner can use owner privileges', (context) => {
  const previousOwner = process.env.OWNER_DISCORD_ID;
  const previousAdmins = process.env.ADMIN_IDS;
  context.after(() => {
    if (previousOwner === undefined) delete process.env.OWNER_DISCORD_ID;
    else process.env.OWNER_DISCORD_ID = previousOwner;
    if (previousAdmins === undefined) delete process.env.ADMIN_IDS;
    else process.env.ADMIN_IDS = previousAdmins;
  });

  process.env.ADMIN_IDS = '100000000000000001,100000000000000002';
  delete process.env.OWNER_DISCORD_ID;
  assert.equal(isOwner({ id: '100000000000000001' }), true);
  assert.equal(isOwner({ id: '100000000000000002' }), false);

  process.env.OWNER_DISCORD_ID = '100000000000000002';
  assert.equal(isOwner({ id: '100000000000000002' }), true);
  assert.equal(isOwner({ id: '100000000000000001' }), false);
  assert.equal(isOwner(null), false);
});

test('FarSearch removes duplicate links and YouTube feed pages', () => {
  const results = sanitizeSearchResults([
    { title: 'YouTube', url: 'https://www.youtube.com/' },
    { title: 'YouTube feed', url: 'https://www.youtube.com/feed' },
    { title: 'Duplicate home', url: 'https://youtube.com/?utm_source=search' },
    { title: 'Video', url: 'https://www.youtube.com/watch?v=video-id' },
    { title: 'Unsafe', url: 'javascript:alert(1)' }
  ]);
  assert.deepEqual(results.map((result) => result.title), ['YouTube', 'Video']);
});

test('FarSearch prioritizes Russian results without dropping global results', () => {
  const results = [
    { title: 'Discord - Group Chat', url: 'https://discord.com/' },
    { title: 'Чат для общения', url: 'https://example.com/chat' },
    { title: 'News', url: 'https://example.ru/news' },
    { title: 'Discord help article', url: 'https://support.discord.com/hc/ru', snippet: 'Нужна помощь с настройками?' }
  ];
  assert.deepEqual(
    prioritizeSearchResultsByLanguage(results, 'дискорд').map((result) => result.title),
    ['Чат для общения', 'News', 'Discord help article', 'Discord - Group Chat']
  );
  assert.equal(prioritizeSearchResultsByLanguage(results, 'discord').length, 4);
});

test('FarSearch ranks likely official brand sites ahead of other results', () => {
  const results = [
    { title: 'Discord community discussions', url: 'https://community.example.net/' },
    { title: 'Discord — Official Website', url: 'https://discord.com/' },
    { title: 'Дискорд — официальный сайт', url: 'https://discord.com/ru' }
  ];
  assert.deepEqual(
    prioritizeOfficialResults(results, 'дискорд').map((result) => result.url),
    ['https://discord.com/', 'https://discord.com/ru', 'https://community.example.net/']
  );
  const genericResults = [
    { title: 'Website builder', url: 'https://builder.example/' },
    { title: 'Official website guide', url: 'https://guide.example/' }
  ];
  assert.deepEqual(
    prioritizeOfficialResults(genericResults, 'как создать сайт'),
    genericResults
  );
  assert.equal(
    prioritizeOfficialResults([
      { title: 'Видео и каналы', url: 'https://videos.example/' },
      { title: 'YouTube', url: 'https://youtube.com/' }
    ], 'ютуб')[0].url,
    'https://youtube.com/'
  );
});

test('DuckDuckGo API parser collects answers and nested topics', () => {
  const results = extractDuckDuckGoApiResults({
    AbstractText: 'Описание на русском',
    AbstractSource: 'Источник',
    AbstractURL: 'https://example.ru/abstract',
    Results: [{ Text: 'Результат - Краткое описание', FirstURL: 'https://example.ru/result' }],
    RelatedTopics: [{
      Name: 'Тема',
      Topics: [{ Text: 'Связанный результат - Подробность', FirstURL: 'https://example.ru/related' }]
    }]
  });
  assert.deepEqual(results.map((result) => result.title), [
    'Источник',
    'Результат',
    'Связанный результат'
  ]);
  assert.equal(results[1].snippet, 'Краткое описание');
  assert.equal(results[2].url, 'https://example.ru/related');
});

test('FarSearch uses DuckDuckGo API results alongside fallback providers', async (context) => {
  const searchUser = {
    id: '523456789012345678',
    provider: 'google',
    username: 'Search user',
    status: 'active',
    roleOverride: null,
    warnings: [],
    mutedUntil: null,
    premiumGrantedByAdmin: false,
    premiumRole: false,
    supportRole: false,
    boosting: false,
    aiLimit: null
  };
  users.set(searchUser.id, searchUser);
  const searchToken = issueAccessToken(searchUser);
  const previousFetch = global.fetch;
  context.after(() => {
    global.fetch = previousFetch;
  });
  global.fetch = async (url, options) => {
    const requestUrl = new URL(url);
    assert.match(options.headers['Accept-Language'], /^ru-RU/);
    if (requestUrl.hostname !== 'api.duckduckgo.com') {
      return { ok: false, status: 503 };
    }
    assert.equal(requestUrl.searchParams.get('kl'), 'ru-ru');
    return {
      ok: true,
      json: async () => ({
        RelatedTopics: [{
          Text: 'Дискорд - Сервис для общения',
          FirstURL: 'https://example.ru/discord'
        }]
      })
    };
  };
  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  try {
    const response = await new Promise((resolve, reject) => {
      http.get({
        hostname: '127.0.0.1',
        port: apiServer.address().port,
        path: `/api/search?q=${encodeURIComponent('дискорд')}`,
        headers: { Authorization: `Bearer ${searchToken}` }
      }, (result) => {
        let body = '';
        result.setEncoding('utf8');
        result.on('data', (chunk) => { body += chunk; });
        result.on('end', () => resolve({ status: result.statusCode, data: JSON.parse(body) }));
      }).once('error', reject);
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.provider, 'duckduckgo-api');
    assert.equal(response.data.results[0].url, 'https://example.ru/discord');
  } finally {
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('image search combines web image providers and filters untrusted previews', async (context) => {
  const searchUser = {
    id: '723456789012345678',
    provider: 'google',
    username: 'Image search user',
    status: 'active',
    roleOverride: null,
    warnings: [],
    mutedUntil: null,
    premiumGrantedByAdmin: false,
    premiumRole: false,
    supportRole: false,
    boosting: false,
    aiLimit: null
  };
  users.set(searchUser.id, searchUser);
  const searchToken = issueAccessToken(searchUser);
  const previousFetch = global.fetch;
  context.after(() => {
    global.fetch = previousFetch;
  });
  global.fetch = async (input, options) => {
    const url = new URL(input);
    assert.match(options.headers['User-Agent'], /Mozilla/);
    if (url.hostname === 'www.bing.com') {
      assert.equal(url.pathname, '/images/search');
      assert.equal(url.searchParams.get('q'), 'котики');
      return {
        ok: true,
        text: async () => '<a class="iusc" m=\'{"t":"Bing cat","turl":"https://tse1.mm.bing.net/th?id=1","murl":"https://media.example/cat.jpg","purl":"https://cats.example/cat"}\'></a>'
      };
    }
    if (url.hostname === 'www.google.com') {
      assert.equal(url.searchParams.get('tbm'), 'isch');
      assert.equal(url.searchParams.get('q'), 'котики');
      return {
        ok: true,
        text: async () => '<a href="/imgres?imgurl=https%3A%2F%2Fmedia.example%2Fkitten.jpg&imgrefurl=https%3A%2F%2Fcats.example%2Fkitten"><img src="https://encrypted-tbn0.gstatic.com/images?q=tbn%3Ag"></a>'
      };
    }
    assert.equal(url.hostname, 'commons.wikimedia.org');
    assert.equal(url.searchParams.get('gsrnamespace'), '6');
    assert.equal(url.searchParams.get('gsrsearch'), 'котики');
    return {
      ok: true,
      json: async () => ({
        query: {
          pages: [
            {
              title: 'File:Cat.jpg',
              imageinfo: [{
                thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/cat.jpg',
                url: 'https://upload.wikimedia.org/wikipedia/commons/cat.jpg',
                width: 800,
                height: 600
              }]
            },
            {
              title: 'File:Untrusted.jpg',
              imageinfo: [{
                thumburl: 'https://example.com/image.jpg',
                url: 'https://upload.wikimedia.org/wikipedia/commons/image.jpg'
              }]
            }
          ]
        }
      })
    };
  };
  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  try {
    const response = await new Promise((resolve, reject) => {
      http.get({
        hostname: '127.0.0.1',
        port: apiServer.address().port,
        path: `/api/images?q=${encodeURIComponent('котики')}`,
        headers: { Authorization: `Bearer ${searchToken}` }
      }, (result) => {
        let body = '';
        result.setEncoding('utf8');
        result.on('data', (chunk) => { body += chunk; });
        result.on('end', () => resolve({ status: result.statusCode, data: JSON.parse(body) }));
      }).once('error', reject);
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.provider, 'bing,google,wikimedia-commons');
    assert.equal(response.data.results.length, 3);
    assert.deepEqual(response.data.results.map((result) => result.source), [
      'bing', 'google', 'wikimedia-commons'
    ]);
    assert.equal(response.data.results[0].title, 'Bing cat');
    assert.equal(response.data.results[0].pageUrl, 'https://cats.example/cat');
    assert.equal(response.data.results[1].pageUrl, 'https://cats.example/kitten');
    assert.equal(response.data.results[2].title, 'Cat.jpg');
    assert.equal(response.data.results[2].pageUrl, 'https://commons.wikimedia.org/wiki/File:Cat.jpg');
    assert.equal(response.data.results[2].width, 800);
  } finally {
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('FarSearch combines results from multiple web sources', async (context) => {
  const searchUser = {
    id: '623456789012345678',
    provider: 'google',
    username: 'Search user',
    status: 'active',
    roleOverride: null,
    warnings: [],
    mutedUntil: null,
    premiumGrantedByAdmin: false,
    premiumRole: false,
    supportRole: false,
    boosting: false,
    aiLimit: null
  };
  users.set(searchUser.id, searchUser);
  const searchToken = issueAccessToken(searchUser);
  const previousFetch = global.fetch;
  const requestedHosts = new Set();
  context.after(() => {
    global.fetch = previousFetch;
  });
  global.fetch = async (input) => {
    const url = new URL(input);
    requestedHosts.add(url.hostname);
    if (url.hostname === 'api.duckduckgo.com') {
      return { ok: true, json: async () => ({}) };
    }
    if (url.hostname === 'html.duckduckgo.com') {
      return {
        ok: true,
        text: async () => '<div class="result"><a class="result__a" href="https://duck.example/">Duck result</a></div>'
      };
    }
    if (url.hostname === 'www.bing.com') {
      return {
        ok: true,
        text: async () => '<li class="b_algo"><h2><a href="https://bing.example/">Русский результат</a></h2></li>'
      };
    }
    if (url.hostname === 'www.google.com') {
      return {
        ok: true,
        text: async () => '<a href="https://google.example/"><h3>Google result</h3></a>'
      };
    }
    if (url.hostname === 'ru.wikipedia.org') {
      return {
        ok: true,
        json: async () => ({
          query: { search: [{ pageid: 42, title: 'Статья Википедии', snippet: 'Описание' }] }
        })
      };
    }
    return { ok: false, status: 503 };
  };
  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  try {
    const response = await new Promise((resolve, reject) => {
      http.get({
        hostname: '127.0.0.1',
        port: apiServer.address().port,
        path: `/api/search?q=${encodeURIComponent('тест')}`,
        headers: { Authorization: `Bearer ${searchToken}` }
      }, (result) => {
        let body = '';
        result.setEncoding('utf8');
        result.on('data', (chunk) => { body += chunk; });
        result.on('end', () => resolve({ status: result.statusCode, data: JSON.parse(body) }));
      }).once('error', reject);
    });
    const data = response.data;
    assert.equal(response.status, 200);
    assert.equal(data.provider, 'multiple');
    assert.deepEqual(
      data.results.map((result) => result.title).sort(),
      ['Duck result', 'Google result', 'Русский результат', 'Статья Википедии'].sort()
    );
    assert.equal(requestedHosts.size, 5);
  } finally {
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('FARON API health reports the current compatibility version', async () => {
  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  try {
    const response = await new Promise((resolve, reject) => {
      http.get({
        hostname: '127.0.0.1',
        port: apiServer.address().port,
        path: '/api/health'
      }, (result) => {
        let body = '';
        result.setEncoding('utf8');
        result.on('data', (chunk) => { body += chunk; });
        result.on('end', () => resolve({ status: result.statusCode, data: JSON.parse(body) }));
      }).once('error', reject);
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.apiVersion, 8);
  } finally {
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('Discord Premium role is checked immediately on fresh login', async (context) => {
  const previousToken = process.env.DISCORD_BOT_TOKEN;
  const previousGuild = process.env.DISCORD_GUILD_ID;
  const previousRole = process.env.DISCORD_PREMIUM_ROLE_ID;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = previousToken;
    if (previousGuild === undefined) delete process.env.DISCORD_GUILD_ID;
    else process.env.DISCORD_GUILD_ID = previousGuild;
    if (previousRole === undefined) delete process.env.DISCORD_PREMIUM_ROLE_ID;
    else process.env.DISCORD_PREMIUM_ROLE_ID = previousRole;
    global.fetch = previousFetch;
  });

  process.env.DISCORD_BOT_TOKEN = 'test-bot-token';
  process.env.DISCORD_GUILD_ID = '1556304495351169175';
  process.env.DISCORD_PREMIUM_ROLE_ID = 'premium-role-id';
  global.fetch = async (url, options) => {
    assert.match(String(url), /guilds\/1556304495351169175\/members\/123456789012345678$/);
    assert.equal(options.headers.Authorization, 'Bot test-bot-token');
    return {
      ok: true,
      status: 200,
      json: async () => ({ roles: ['premium-role-id'], premium_since: null })
    };
  };
  const user = {
    id: '123456789012345678',
    provider: 'discord',
    premiumRole: false,
    boosting: false,
    supportRole: false,
    boostCheckedAt: Date.now()
  };

  await syncDiscordBoost(user, true);

  assert.equal(user.premiumRole, true);
  assert.equal(user.discordPremiumSync, 'active');
});

test('access tokens survive a server restart and are stored only as hashes', () => {
  const user = {
    id: '123456789012345678',
    provider: 'discord',
    username: 'Persistent user',
    avatar: '',
    status: 'active',
    roleOverride: null,
    warnings: [],
    mutedUntil: null,
    premiumGrantedByAdmin: false,
    premiumRole: false,
    supportRole: false,
    boosting: false,
    aiLimit: null
  };
  users.set(user.id, user);
  const token = issueAccessToken(user);
  const storePath = path.join(testDataDirectory, 'faron-store.json');
  const persisted = JSON.parse(fs.readFileSync(storePath, 'utf8'));

  const persistedSession = persisted.sessions.find(([, record]) => record.userId === user.id);
  assert.ok(persistedSession);
  assert.notEqual(persistedSession[0], token);
  assert.equal(getTokenUser(token).id, user.id);

  delete require.cache[require.resolve('./server')];
  const restartedServer = require('./server');
  assert.equal(restartedServer.getTokenUser(token).id, user.id);
});

test('FARON AI requires an authenticated user', async () => {
  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${apiServer.address().port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'test' })
    });
    assert.equal(response.status, 401);
    const searchResponse = await fetch(
      `http://127.0.0.1:${apiServer.address().port}/api/search?q=test`
    );
    assert.equal(searchResponse.status, 401);
  } finally {
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('OAuth popup can return its result to the Electron file-origin window', async () => {
  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${apiServer.address().port}/api/auth/failure`);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /window\.opener\.postMessage\(.+,\s*'\*'\)/);
  } finally {
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('local API rejects untrusted hosts and browser origins', async () => {
  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  const base = `http://127.0.0.1:${apiServer.address().port}/api/health`;
  try {
    const wrongHost = await new Promise((resolve, reject) => {
      const request = http.get({
        hostname: '127.0.0.1',
        port: apiServer.address().port,
        path: '/api/health',
        headers: { Host: 'attacker.example' }
      }, (response) => {
        response.resume();
        resolve(response);
      });
      request.once('error', reject);
    });
    assert.equal(wrongHost.statusCode, 421);

    const wrongOrigin = await fetch(base, { headers: { Origin: 'https://attacker.example' } });
    assert.equal(wrongOrigin.status, 403);

    const trustedOrigin = await fetch(base, { headers: { Origin: 'null' } });
    assert.equal(trustedOrigin.status, 200);
    assert.equal(trustedOrigin.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(trustedOrigin.headers.get('access-control-allow-origin'), 'null');
  } finally {
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('failed concurrent AI requests do not erase successful quota usage', async () => {
  const previousUrl = process.env.COARENA_API_URL;
  const previousKey = process.env.AI_KEY_1;
  process.env.COARENA_API_URL = 'https://coarena.test/chat';
  process.env.AI_KEY_1 = 'test-key';
  const user = {
    id: '223456789012345678',
    provider: 'google',
    username: 'AI quota user',
    avatar: '',
    status: 'active',
    roleOverride: null,
    warnings: [],
    mutedUntil: null,
    premiumGrantedByAdmin: false,
    premiumRole: false,
    supportRole: false,
    boosting: false,
    aiLimit: null
  };
  users.set(user.id, user);
  const token = issueAccessToken(user);
  const nativeFetch = global.fetch;
  let providerCall = 0;
  global.fetch = async (input, options) => {
    if (String(input).startsWith('https://coarena.test/')) {
      providerCall += 1;
      const callNumber = providerCall;
      if (callNumber === 1) await new Promise((resolve) => setTimeout(resolve, 30));
      return callNumber === 1
        ? new Response(JSON.stringify({ error: 'provider failure' }), { status: 500 })
        : new Response(JSON.stringify({ answer: 'ok' }), { status: 200 });
    }
    return nativeFetch(input, options);
  };

  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${apiServer.address().port}/api/ai/chat`;
    const send = () => nativeFetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'test' })
    });
    const responses = await Promise.all([send(), send()]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 502]);

    const persisted = JSON.parse(fs.readFileSync(path.join(testDataDirectory, 'faron-store.json'), 'utf8'));
    const usageKey = `${user.id}:${new Date().toISOString().slice(0, 10)}`;
    assert.equal(persisted.usage.find(([key]) => key === usageKey)[1], 1);
  } finally {
    global.fetch = nativeFetch;
    if (previousUrl === undefined) delete process.env.COARENA_API_URL;
    else process.env.COARENA_API_URL = previousUrl;
    if (previousKey === undefined) delete process.env.AI_KEY_1;
    else process.env.AI_KEY_1 = previousKey;
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('FARON AI applies free and premium daily quotas and sends the configured model', async () => {
  const previousUrl = process.env.COARENA_API_URL;
  const previousKey = process.env.AI_KEY_1;
  process.env.COARENA_API_URL = 'https://coarena.test/chat';
  process.env.AI_KEY_1 = 'test-key';
  const freeUser = {
    id: '323456789012345678',
    provider: 'google',
    username: 'Free quota user',
    status: 'active',
    roleOverride: null,
    warnings: [],
    mutedUntil: null,
    premiumGrantedByAdmin: false,
    premiumRole: false,
    supportRole: false,
    boosting: false,
    aiLimit: null
  };
  const premiumUser = {
    ...freeUser,
    id: '423456789012345678',
    username: 'Premium quota user',
    premiumGrantedByAdmin: true
  };
  users.set(freeUser.id, freeUser);
  users.set(premiumUser.id, premiumUser);
  const freeToken = issueAccessToken(freeUser);
  const premiumToken = issueAccessToken(premiumUser);
  const nativeFetch = global.fetch;
  let sentModel;
  assert.equal(getAiLimit(freeUser), 5);
  assert.equal(getAiLimit(premiumUser), 10);
  global.fetch = async (input, options) => {
    if (String(input).startsWith('https://coarena.test/')) {
      sentModel = JSON.parse(options.body).model;
      return new Response(JSON.stringify({ answer: 'ok' }), { status: 200 });
    }
    return nativeFetch(input, options);
  };

  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${apiServer.address().port}/api/ai/chat`;
    const send = (token) => nativeFetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'test' })
    });
    const freeResponse = await send(freeToken);
    assert.equal(freeResponse.status, 200);
    assert.equal((await freeResponse.json()).remaining, 4);
    assert.equal(sentModel, 'deepseek-v4-1-flash-1017');

    const premiumResponse = await send(premiumToken);
    assert.equal(premiumResponse.status, 200);
    assert.equal((await premiumResponse.json()).remaining, 9);
  } finally {
    global.fetch = nativeFetch;
    if (previousUrl === undefined) delete process.env.COARENA_API_URL;
    else process.env.COARENA_API_URL = previousUrl;
    if (previousKey === undefined) delete process.env.AI_KEY_1;
    else process.env.AI_KEY_1 = previousKey;
    await new Promise((resolve, reject) => {
      apiServer.close((error) => error ? reject(error) : resolve());
    });
  }
});
