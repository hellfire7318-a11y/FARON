const path = require('node:path');
const net = require('node:net');
const dns = require('node:dns');
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') net.setDefaultAutoSelectFamily(false);

let electronNet = null;
if (process.versions.electron) {
  try {
    electronNet = require('electron').net;
  } catch {}
}

function httpFetch(url, options) {
  const target = String(url);
  if (target.startsWith('https://discord.com/')) {
    return fetch(target, options).catch(() =>
      electronNet && typeof electronNet.fetch === 'function'
        ? electronNet.fetch(target, options)
        : Promise.reject(new Error('Discord fetch failed'))
    );
  }
  if (electronNet && typeof electronNet.fetch === 'function') {
    return electronNet.fetch(target, options);
  }
  return fetch(url, options);
}
require('dotenv').config({
  path: process.env.FARON_ENV_PATH || path.join(__dirname, '.env')
});

const crypto = require('node:crypto');
const express = require('express');
const cors = require('cors');
const session = require('express-session');
const passport = require('passport');
const DiscordStrategy = require('passport-discord').Strategy;
const { OAuth2Client } = require('google-auth-library');
const cheerio = require('cheerio');
const { rateLimit } = require('express-rate-limit');
const {
  createPersistentSecret,
  getDefaultDataDirectory,
  getLegacyProductDataDirectory,
  loadStore,
  writeJsonFile
} = require('./storage');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const DATA_DIRECTORY = getDefaultDataDirectory();
const STORE_PATH = path.join(DATA_DIRECTORY, 'faron-store.json');
const LEGACY_STORE_PATHS = [
  path.join(__dirname, 'data', 'faron-store.json'),
  path.join(getLegacyProductDataDirectory(), 'faron-store.json')
].filter((filePath, index, list) => list.indexOf(filePath) === index);
const legacyStorePaths = process.env.FARON_DISABLE_LEGACY_MIGRATION === '1'
  ? []
  : LEGACY_STORE_PATHS;

function getConfiguredEnv(name) {
  const value = typeof process.env[name] === 'string' ? process.env[name].trim() : '';
  if (!value || /^(YOUR_|GENERATE_|CHANGEME_|TODO_|<.*>$)/i.test(value)) return null;
  return value;
}

function supportStaffOnly(req, res, next) {
  if (!req.faronUser || !isSupportAgent(req.faronUser)) {
    res.status(403).json({ error: 'Доступ к обращениям есть только у техподдержки, модераторов и администраторов.' });
    return;
  }
  next();
}

const configuredSessionSecret = getConfiguredEnv('SESSION_SECRET');
const SESSION_SECRET = configuredSessionSecret &&
  Buffer.byteLength(configuredSessionSecret) >= 32 &&
  [
    /[a-z]/.test(configuredSessionSecret),
    /[A-Z]/.test(configuredSessionSecret),
    /\d/.test(configuredSessionSecret),
    /[^a-zA-Z0-9]/.test(configuredSessionSecret)
  ].filter(Boolean).length >= 3
  ? configuredSessionSecret
  : createPersistentSecret(path.join(DATA_DIRECTORY, '.session-secret'));
const DISCORD_CLIENT_ID = getConfiguredEnv('DISCORD_CLIENT_ID');
const DISCORD_CLIENT_SECRET = getConfiguredEnv('DISCORD_CLIENT_SECRET');
const DISCORD_CALLBACK_URL = getConfiguredEnv('DISCORD_CALLBACK_URL') || `http://${HOST
}:${PORT
}/api/auth/discord/callback`;
const GOOGLE_CLIENT_ID = getConfiguredEnv('GOOGLE_CLIENT_ID');
const GOOGLE_CLIENT_SECRET = getConfiguredEnv('GOOGLE_CLIENT_SECRET');
const GOOGLE_CALLBACK_URL = getConfiguredEnv('GOOGLE_CALLBACK_URL') || `http://${HOST
}:${PORT
}/api/auth/google/callback`;
const DISCORD_SUPPORT_ROLE_ID = getConfiguredEnv('DISCORD_SUPPORT_ROLE_ID') || '1565679562929471498';
const AI_MODEL = 'deepseek-v4-1-flash-1017';

const storedData = loadStore(STORE_PATH, legacyStorePaths);
const currentDay = new Date().toISOString().slice(0, 10);
const users = new Map((Array.isArray(storedData.users) ? storedData.users : [])
  .filter((user) => user && /^\d{1,32}$/.test(String(user.id)))
  .map((user) => [String(user.id), {
    id: String(user.id),
    provider: user.provider === 'discord' ? 'discord' : 'google',
    username: typeof user.username === 'string' ? user.username.slice(0, 40) : 'User',
    avatar: typeof user.avatar === 'string' ? user.avatar : '',
    status: user.status === 'banned' ? 'banned' : 'active',
    banReason: typeof user.banReason === 'string' ? user.banReason.slice(0, 300) : '',
    bannedUntil: typeof user.bannedUntil === 'string' &&
      Number.isFinite(Date.parse(user.bannedUntil)) ? user.bannedUntil : null,
    roleOverride: ['user', 'helper', 'moderator'].includes(user.roleOverride)
      ? user.roleOverride
      : ['helper', 'moderator'].includes(user.role) ? user.role : null,
    warnings: Array.isArray(user.warnings) ? user.warnings.slice(-20) : [],
    mutedUntil: typeof user.mutedUntil === 'string' &&
      Number.isFinite(Date.parse(user.mutedUntil)) ? user.mutedUntil : null,
    muteReason: typeof user.muteReason === 'string' ? user.muteReason.slice(0, 300) : '',
    premiumGrantedByAdmin: user.premiumGrantedByAdmin === true,
    premiumUntil: typeof user.premiumUntil === 'string' && Number.isFinite(Date.parse(user.premiumUntil)) ? user.premiumUntil : null,
    premiumRole: user.premiumRole === true,
    supportRole: false,
    boosting: false,
    aiLimit: Number.isInteger(user.aiLimit) && user.aiLimit >= 0 && user.aiLimit <= 500
      ? user.aiLimit
      : null,
    cookies: Number.isInteger(user.cookies) && user.cookies >= 0 ? user.cookies : 0,
    ownedDecorations: Array.isArray(user.ownedDecorations)
      ? Array.from(new Set(user.ownedDecorations.filter((d) => typeof d === 'string')))
      : [],
    activeDecoration: typeof user.activeDecoration === 'string' ? user.activeDecoration : null,
    ownedNickColors: Array.isArray(user.ownedNickColors)
      ? Array.from(new Set(user.ownedNickColors.filter((c) => typeof c === 'string')))
      : [],
    activeNickColor: typeof user.activeNickColor === 'string' ? user.activeNickColor : null,
    adventClaimed: Array.isArray(user.adventClaimed)
      ? Array.from(new Set(user.adventClaimed.filter((d) => Number.isInteger(d) && d >= 1 && d <= 31)))
      : [],
    questClaims: user.questClaims && typeof user.questClaims === 'object' ? user.questClaims : {},
    minigameClaims: user.minigameClaims && typeof user.minigameClaims === 'object' ? user.minigameClaims : {}
  }]));
const accessTokens = new Map((Array.isArray(storedData.sessions) ? storedData.sessions : [])
  .filter((entry) => Array.isArray(entry) && /^[a-f0-9]{64}$/i.test(entry[0]) &&
    entry[1] && /^\d{1,32}$/.test(String(entry[1].userId)) &&
    Number.isFinite(entry[1].expiresAt) && entry[1].expiresAt > Date.now())
  .map(([hash, record]) => [hash, { userId: String(record.userId), expiresAt: record.expiresAt }]));
const usage = new Map((Array.isArray(storedData.usage) ? storedData.usage : [])
  .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' &&
    Number.isInteger(entry[1]) && entry[1] >= 0 && entry[0].endsWith(currentDay)));
const supportMessages = (Array.isArray(storedData.supportMessages) ? storedData.supportMessages : [])
  .filter((item) => item && /^\d{1,32}$/.test(String(item.userId)) &&
    typeof item.message === 'string' && typeof item.createdAt === 'string')
  .slice(-2000)
  .map((item) => ({
    id: typeof item.id === 'string' ? item.id : crypto.randomUUID(),
    userId: String(item.userId),
    username: typeof item.username === 'string' ? item.username.slice(0, 40) : 'User',
    senderId: typeof item.senderId === 'string' ? item.senderId : String(item.userId),
    senderName: typeof item.senderName === 'string' ? item.senderName.slice(0, 40)
      : typeof item.username === 'string' ? item.username.slice(0, 40) : 'User',
    senderRole: item.senderRole === 'support' ? 'support' : 'user',
    message: item.message.slice(0, 2000),
    createdAt: item.createdAt
  }));
const supportTickets = new Map((Array.isArray(storedData.supportTickets) ? storedData.supportTickets : [])
  .filter((entry) => Array.isArray(entry) && /^\d{1,32}$/.test(String(entry[0])) && entry[1] && typeof entry[1] === 'object')
  .map(([userId, record]) => [String(userId), {
    status: ['open', 'escalated', 'closed'].includes(record.status) ? record.status : 'open',
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : new Date().toISOString(),
    closedBy: typeof record.closedBy === 'string' ? record.closedBy : null,
    escalatedBy: typeof record.escalatedBy === 'string' ? record.escalatedBy : null,
    sessionStartedAt: typeof record.sessionStartedAt === 'string' ? record.sessionStartedAt : null
  }]));
const premiumKeys = (Array.isArray(storedData.premiumKeys) ? storedData.premiumKeys : [])
  .filter((k) => k && typeof k.code === 'string')
  .slice(-500);
const redeemedKeys = new Set(Array.isArray(storedData.redeemedKeys) ? storedData.redeemedKeys : []);
let forceUpdatePayload = storedData.forceUpdatePayload && typeof storedData.forceUpdatePayload === 'object'
  ? storedData.forceUpdatePayload
  : { at: Number(storedData.forceUpdateAt) || 0, title: 'Доступно обновление — рекомендуем скачать', description: '', imageUrl: '' };
const presenceUsers = new Map();
const presenceGuests = new Map();
const PRESENCE_TTL_MS = 90000;
const installsMap = new Map(
  Array.isArray(storedData.installs)
    ? storedData.installs.filter((item) => item && typeof item.deviceId === 'string').map((item) => [item.deviceId, item])
    : []
);
function upsertInstall(deviceId, meta) {
  if (!deviceId) return;
  const now = Date.now();
  const prev = installsMap.get(deviceId);
  const isNewSession = Boolean(meta.isLaunch) || !prev || (now - (prev.lastSeenAt || 0) > 5 * 60 * 1000);
  installsMap.set(deviceId, {
    deviceId,
    firstSeenAt: prev ? prev.firstSeenAt : now,
    lastSeenAt: now,
    launchCount: prev ? ((Number(prev.launchCount) || 1) + (isNewSession ? 1 : 0)) : 1,
    appVersion: meta.appVersion || prev?.appVersion || '',
    platform: meta.platform || prev?.platform || '',
    userId: meta.userId || prev?.userId || null,
    username: meta.username || prev?.username || ''
  });
  if (isNewSession) {
    try { persistStore(); } catch {}
  }
}
function prunePresence() {
  const now = Date.now();
  for (const [uid, rec] of presenceUsers.entries()) {
    if (!rec || now - rec.lastSeenAt > PRESENCE_TTL_MS) presenceUsers.delete(uid);
  }
  for (const [gid, rec] of presenceGuests.entries()) {
    if (!rec || now - rec.lastSeenAt > PRESENCE_TTL_MS) presenceGuests.delete(gid);
  }
}
const tokenLifetimeMs = 10 * 365 * 24 * 60 * 60 * 1000;

function getTicket(userId) {
  return supportTickets.get(String(userId)) || {
    status: 'open',
    updatedAt: null,
    closedBy: null,
    escalatedBy: null,
    sessionStartedAt: null
  };
}

function persistStore() {
  const data = {
    users: Array.from(users.values()),
    supportMessages: supportMessages.slice(-2000),
    supportTickets: Array.from(supportTickets.entries()),
    usage: Array.from(usage.entries()).filter(([key, count]) => (
      Number.isInteger(count) && count >= 0 && key.endsWith(new Date().toISOString().slice(0, 10))
    )),
    sessions: Array.from(accessTokens.entries())
      .filter(([, record]) => record.expiresAt > Date.now()),
    premiumKeys: premiumKeys.slice(-500),
    redeemedKeys: Array.from(redeemedKeys).slice(-1000),
    forceUpdatePayload,
    installs: Array.from(installsMap.values()).slice(-5000),
    schemaVersion: 1,
    legacyMigrated: storedData.legacyMigrated === true
  };
  try {
    writeJsonFile(STORE_PATH, data);
  } catch (error) {
    console.error('Could not persist FARON user data:', error);
    throw new Error('Не удалось сохранить данные FARON Browser. Проверьте доступ к папке данных и свободное место на диске.');
  }
}

function releaseAiRequest(key, next) {
  const reserved = usage.get(key) || 0;
  if (reserved <= 1) usage.delete(key);
  else usage.set(key, reserved - 1);
  try {
    persistStore();
    return true;
  } catch (error) {
    next(error);
    return false;
  }
}
const googleClient = new OAuth2Client(
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_CALLBACK_URL
);

function getKeySigningSecret() {
  return getConfiguredEnv('KEY_SIGNING_SECRET') || SESSION_SECRET;
}

function generateSignedPremiumKey() {
  const id = crypto.randomBytes(4).toString('hex').toUpperCase();
  const sig = crypto.createHmac('sha256', getKeySigningSecret()).update(id).digest('hex').slice(0, 8).toUpperCase();
  return `FARON-${id}-${sig}`;
}

function isValidSignedKeyFormat(code) {
  const match = /^FARON-([A-F0-9]{8})-([A-F0-9]{8})$/.exec(String(code || '').trim().toUpperCase());
  if (!match) return false;
  const expected = crypto.createHmac('sha256', getKeySigningSecret()).update(match[1]).digest('hex').slice(0, 8).toUpperCase();
  return match[2] === expected;
}

async function isDiscordUserInGuild(discordUserId) {
  const botToken = getConfiguredEnv('DISCORD_BOT_TOKEN');
  const guildId = getConfiguredEnv('DISCORD_GUILD_ID') || '1556304495351169175';
  if (!botToken) return true;
  try {
    const response = await httpFetch(
      `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(discordUserId)}`,
      {
        headers: {
          Authorization: `Bot ${botToken}`,
          'User-Agent': 'DiscordBot (https://github.com/hellfire7318-a11y/FARON, 1.0)'
        },
        signal: AbortSignal.timeout(4000)
      }
    );
    if (response.status === 404) return false;
    return true;
  } catch {
    return true;
  }
}

function findOrCreateUser(profile, provider) {
  const id = String(profile.id);
  const user = users.get(id) || {
    id,
    provider,
    username: 'User',
    avatar: '',
    status: 'active',
    banReason: '',
    bannedUntil: null,
    roleOverride: null,
    warnings: [],
    mutedUntil: null,
    muteReason: '',
    premiumGrantedByAdmin: false,
    premiumUntil: null,
    premiumRole: false,
    supportRole: false,
    boosting: false,
    aiLimit: null,
    cookies: 0,
    ownedDecorations: [],
    activeDecoration: null,
    ownedNickColors: [],
    activeNickColor: null,
    adventClaimed: [],
    questClaims: {},
    minigameClaims: {}
  };
  user.username = profile.username || profile.displayName || user.username;
  user.avatar = profile.avatar
    ? `https://cdn.discordapp.com/avatars/${id
}/${profile.avatar
}.png`
    : profile.picture || user.avatar;
  user.provider = provider;
  users.set(id, user);
  persistStore();
  return user;
}

if (DISCORD_CLIENT_ID && DISCORD_CLIENT_SECRET) {
  passport.use(new DiscordStrategy({
    clientID: DISCORD_CLIENT_ID,
    clientSecret: DISCORD_CLIENT_SECRET,
    callbackURL: DISCORD_CALLBACK_URL,
    scope: ['identify']
  }, async (_accessToken, _refreshToken, profile, done) => {
    try {
      const inGuild = await isDiscordUserInGuild(String(profile.id));
      if (!inGuild) {
        done(null, false, { message: 'Для входа в FARON Browser нужно сначала зайти на наш Discord-сервер.' });
        return;
      }
      done(null, findOrCreateUser(profile, 'discord'));
    } catch (error) {
      done(error);
    }
  }));
}

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser((id, done) => done(null, users.get(String(id)) || false));

const app = express();
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false
});
const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много запросов к ИИ. Подождите минуту и попробуйте снова.' }
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток входа. Подождите 15 минут.' }
});
const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false
});
const supportLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false
});

app.disable('x-powered-by');
app.set('trust proxy', 1);
const isRemoteHosted = Boolean(process.env.PORT || process.env.PUBLIC_URL || HOST !== '127.0.0.1');
const allowedOrigins = new Set([
  'null',
  'file://',
  `http://${HOST}:${PORT}`,
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`
]);
if (process.env.PUBLIC_URL) {
  allowedOrigins.add(process.env.PUBLIC_URL.trim().replace(/\/+$/, ''));
}
app.use((req, res, next) => {
  if (!isRemoteHosted) {
    const host = (req.get('host') || '').toLowerCase();
    const localPort = Number(req.socket.localPort) || PORT;
    const isAllowedHost = host === HOST || host === 'localhost' ||
      host === `${HOST}:${localPort}` || host === `localhost:${localPort}`;
    if (!isAllowedHost) {
      res.status(421).json({ error: 'Неверный адрес локального API.' });
      return;
    }
  }
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cache-Control': 'no-store'
  });
  const origin = req.get('origin');
  if (origin && !allowedOrigins.has(origin)) {
    res.status(403).json({ error: 'Источник запроса не разрешён.' });
    return;
  }
  next();
});
app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || allowedOrigins.has(origin));
  },
  credentials: false,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json({ limit: '1mb' }));
app.use(session({
  name: 'faron.sid',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    maxAge: 24 * 60 * 60 * 1000
  }
}));
app.use(passport.initialize());
app.use(passport.session());
app.use('/api', apiLimiter);
app.use('/api/auth', authLimiter);

function escapeJsonForHtml(value) {
  return JSON.stringify(value).replace(/[<>&]/g, (character) => ({
    '<': '\\u003c',
    '>': '\\u003e',
    '&': '\\u0026'
  })[character]);
}

function oauthPopup(res, payload) {
  const data = escapeJsonForHtml(payload);
  res.set({
    'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    'Cache-Control': 'no-store',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>FARON Browser</title></head>
<body style="background:#020503;color:#00ff66;font:16px sans-serif"><p>Завершение входа...</p>
<script>if(window.opener){window.opener.postMessage(${data
},'*');}window.close();</script></body></html>`);
}

function authenticateUser(req, res, next, allowRestricted = false) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const user = getTokenUser(token);
  if (!user) {
    res.status(401).json({ error: 'Требуется вход в FARON Browser.' });
    return;
  }
  req.faronUser = user;
  req.authTokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const restriction = getAccountRestriction(user);
  if (!allowRestricted && restriction) {
    res.status(403).json({
      error: restriction.type === 'banned'
        ? 'Доступ к аккаунту ограничен.'
        : 'Во время мута доступ к браузеру отключён.',
      user: publicUser(user),
      restriction
    });
    return;
  }
  next();
}

function authUser(req, res, next) {
  authenticateUser(req, res, next);
}

function supportUser(req, res, next) {
  authenticateUser(req, res, next, true);
}

function optionalAuthUser(req, res, next) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const user = getTokenUser(header.slice(7).trim());
    if (user) {
      req.faronUser = user;
      next();
      return;
    }
  }
  if (req.isAuthenticated && req.isAuthenticated() && req.user) {
    req.faronUser = req.user;
    next();
    return;
  }
  req.faronUser = null;
  next();
}

function getTokenUser(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) return null;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const record = accessTokens.get(tokenHash);
  if (!record) return null;
  if (record.expiresAt <= Date.now()) {
    accessTokens.delete(tokenHash);
    persistStore();
    return null;
  }
  record.expiresAt = Date.now() + tokenLifetimeMs;
  return users.get(record.userId) || null;
}

function issueAccessToken(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  accessTokens.set(tokenHash, { userId: user.id, expiresAt: Date.now() + tokenLifetimeMs });
  persistStore();
  return token;
}

function clearExpiredBan(user) {
  if (!user || user.status !== 'banned' || !user.bannedUntil) return false;
  const expiresAt = Date.parse(user.bannedUntil);
  if (!Number.isFinite(expiresAt) || expiresAt > Date.now()) return false;
  user.status = 'active';
  user.banReason = '';
  user.bannedUntil = null;
  persistStore();
  return true;
}

function isMuted(user) {
  if (!user || !user.mutedUntil) return false;
  if (Date.parse(user.mutedUntil) <= Date.now()) {
    user.mutedUntil = null;
    user.muteReason = '';
    persistStore();
    return false;
  }
  return true;
}

function getAccountRestriction(user) {
  if (!user) return null;
  clearExpiredBan(user);
  if (user.status === 'banned') {
    return {
      type: 'banned',
      reason: user.banReason || 'Доступ к аккаунту ограничен администрацией.',
      expiresAt: user.bannedUntil
    };
  }
  if (isMuted(user)) {
    return {
      type: 'muted',
      reason: user.muteReason || 'Временно ограничена активность аккаунта.',
      expiresAt: user.mutedUntil
    };
  }
  return null;
}

function isAdmin(user) {
  return isOwner(user);
}

function isOwner(user) {
  if (!user) return false;
  const configuredOwner = (getConfiguredEnv('OWNER_DISCORD_ID') || '').trim();
  if (/^\d{1,32}$/.test(configuredOwner)) return user.id === configuredOwner;
  const firstAdminId = (getConfiguredEnv('ADMIN_IDS') || '')
    .split(',')
    .map((id) => id.trim())
    .find((id) => /^\d{1,32}$/.test(id));
  return Boolean(firstAdminId && user.id === firstAdminId);
}

function getRole(user) {
  if (isAdmin(user)) return 'admin';
  if (user.roleOverride === 'user') return 'user';
  if (user.roleOverride === 'helper') return 'helper';
  if (user.roleOverride === 'moderator') return 'moderator';
  const moderators = (getConfiguredEnv('MODERATOR_IDS') || '').split(',').map((id) => id.trim()).filter(Boolean);
  if (moderators.includes(user.id)) return 'moderator';
  const helpers = (getConfiguredEnv('HELPER_IDS') || '').split(',').map((id) => id.trim()).filter(Boolean);
  return helpers.includes(user.id) ? 'helper' : 'user';
}

function isStaff(user) {
  return getRole(user) !== 'user';
}

function isSupportAgent(user) {
  return Boolean(user && (user.supportRole || ['admin', 'moderator', 'helper'].includes(getRole(user))));
}

function hasKeyPremium(user) {
  if (!user || !user.premiumGrantedByAdmin) return false;
  if (!user.premiumUntil) return true;
  const untilMs = Date.parse(user.premiumUntil);
  return Number.isFinite(untilMs) && untilMs > Date.now();
}

function hasPremium(user) {
  return Boolean(user.boosting || user.premiumRole || hasKeyPremium(user));
}

function getAiLimit(user) {
  if (Number.isInteger(user.aiLimit) && user.aiLimit >= 0 && user.aiLimit <= 500) return user.aiLimit;
  return hasPremium(user) ? 10 : 5;
}

function hasPremiumRole(member, roleId) {
  const target = String(roleId || '').trim();
  return Boolean(target && member && Array.isArray(member.roles) && member.roles.some((r) => String(r).trim() === target));
}

function hasSupportRole(member, roleId) {
  const target = String(roleId || '').trim();
  return Boolean(target && member && Array.isArray(member.roles) && member.roles.some((r) => String(r).trim() === target));
}

function prioritizeSearchResultsByLanguage(results, query) {
  if (!/[\u0400-\u04ff]/i.test(query)) return results;
  const score = (result) => {
    let value = 0;
    if (/[\u0400-\u04ff]/i.test(result.title)) value += 2;
    if (typeof result.snippet === 'string' && /[\u0400-\u04ff]/i.test(result.snippet)) value += 1;
    try {
      if (/\.(ru|xn--p1ai|su|by|kz|ua)$/i.test(new URL(result.url).hostname)) value += 1;
    } catch {
      return value;
    }
    return value;
  };
  return results
    .map((result, index) => ({ result, index, score: score(result) }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ result }) => result);
}

function normalizeOfficialSearchToken(value) {
  const transliteration = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh',
    з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
    п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts',
    ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
  };
  return String(value).toLowerCase()
    .replace(/[а-яё]/g, (character) => transliteration[character] || '')
    .replace(/[^a-z0-9]/g, '');
}

function areOfficialTokensSimilar(left, right) {
  if (!left || !right) return false;
  if (left === right || (left.length >= 4 && right.includes(left))) return true;
  const maximumDistance = Math.min(left.length, right.length) >= 7 ? 2 : 1;
  if (Math.abs(left.length - right.length) > maximumDistance) return false;
  let previous = Array.from({ length: right.length + 1 }, (_value, index) => index);
  for (let leftIndex = 0; leftIndex < left.length; leftIndex += 1) {
    const current = [leftIndex + 1];
    for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
      current.push(Math.min(
        current[rightIndex] + 1,
        previous[rightIndex + 1] + 1,
        previous[rightIndex] + (left[leftIndex] === right[rightIndex] ? 0 : 1)
      ));
    }
    previous = current;
  }
  return previous[right.length] <= maximumDistance;
}

function scoreOfficialResult(result, query) {
  const genericTokens = new Set([
    'how', 'what', 'when', 'where', 'which', 'create', 'make', 'build', 'site',
    'website', 'official', 'download', 'free', 'buy', 'best', 'for', 'with',
    'как', 'что', 'где', 'когда', 'создать', 'сделать', 'сайт', 'официальный',
    'официальная', 'официальное', 'скачать', 'бесплатно', 'купить', 'для'
  ].map(normalizeOfficialSearchToken));
  const aliases = {
    diskord: 'discord',
    yutub: 'youtube',
    gugl: 'google',
    maykrosoft: 'microsoft',
    stim: 'steam',
    vatsap: 'whatsapp',
    feysbuk: 'facebook'
  };
  const queryTokens = query.split(/\s+/)
    .map(normalizeOfficialSearchToken)
    .map((token) => aliases[token] || token)
    .filter((token) => token.length >= 3 && !genericTokens.has(token));
  if (!queryTokens.length) return 0;
  const titleTokens = result.title.split(/\s+/).map(normalizeOfficialSearchToken).filter(Boolean);
  const titleMatchesQuery = queryTokens.some((queryToken) =>
    titleTokens.some((titleToken) => areOfficialTokensSimilar(queryToken, titleToken))
  );
  let hostname;
  try {
    hostname = new URL(result.url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 0;
  }
  const labels = hostname.split('.');
  const domainIndex = labels.length > 2 && ['ac', 'co', 'com', 'edu', 'gov', 'net', 'org']
    .includes(labels[labels.length - 2]) && labels[labels.length - 1].length === 2
    ? labels.length - 3
    : labels.length - 2;
  const domainToken = normalizeOfficialSearchToken(labels[Math.max(0, domainIndex)]);
  const domainMatchesQuery = queryTokens.some((queryToken) =>
    areOfficialTokensSimilar(queryToken, domainToken)
  );
  const hasOfficialLabel = /(?:official(?:\s+(?:website|site))?|официальн\w*\s+сайт)/i
    .test(`${result.title
} ${result.snippet || ''
}`);
  const governmentDomain = /\.(?:gov|mil)(?:\.[a-z]{2})?$/i.test(hostname);
  return (domainMatchesQuery ? 2 : 0) +
    (hasOfficialLabel && titleMatchesQuery ? 2 : 0) +
    (governmentDomain && titleMatchesQuery ? 1 : 0);
}

function prioritizeOfficialResults(results, query) {
  return results
    .map((result, index) => ({ result, index, score: scoreOfficialResult(result, query) }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ result }) => result);
}

function extractDuckDuckGoApiResults(data) {
  const results = [];
  const addTopic = (item) => {
    if (!item || typeof item.FirstURL !== 'string' || typeof item.Text !== 'string') return;
    const text = item.Text.trim();
    const divider = text.search(/\s+[—–-]\s+/);
    results.push({
      title: divider > 0 ? text.slice(0, divider).trim() : text,
      url: item.FirstURL,
      snippet: divider > 0 ? text.slice(divider).replace(/^\s+[—–-]\s+/, '').trim() : ''
    });
  };
  const visitTopics = (topics) => {
    if (!Array.isArray(topics)) return;
    for (const topic of topics) {
      if (Array.isArray(topic?.Topics)) visitTopics(topic.Topics);
      else addTopic(topic);
    }
  };

  if (data && typeof data.AbstractURL === 'string' && data.AbstractURL &&
      typeof data.AbstractText === 'string' && data.AbstractText) {
    results.push({
      title: data.AbstractSource || data.Heading || '',
      url: data.AbstractURL,
      snippet: data.AbstractText
    });
  }
  visitTopics(data?.Results);
  visitTopics(data?.RelatedTopics);
  return results;
}

function sanitizeSearchResults(results) {
  const seen = new Set();
  const cleaned = [];
  for (const result of results) {
    if (!result || typeof result.title !== 'string' || typeof result.url !== 'string') continue;
    try {
      const url = new URL(result.url);
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
      if ((hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) &&
          /^\/feed(?:\/|$)/i.test(url.pathname)) continue;
      const canonical = new URL(url.href);
      canonical.hash = '';
      canonical.hostname = hostname;
      for (const key of [...canonical.searchParams.keys()]) {
        if (/^(utm_.+|fbclid|gclid|mc_cid|mc_eid|ref_src)$/i.test(key)) {
          canonical.searchParams.delete(key);
        }
      }
      const key = canonical.href;
      if (seen.has(key)) continue;
      const title = result.title.trim();
      if (!title) continue;
      seen.add(key);
      cleaned.push({
        title: title.slice(0, 300),
        url: url.href,
        snippet: typeof result.snippet === 'string' ? result.snippet.trim().slice(0, 1200) : ''
      });
    } catch {
      continue;
    }
  }
  return cleaned.slice(0, 20);
}

async function applyDiscordModeration(userId, action, options = {}) {
  const botToken = getConfiguredEnv('DISCORD_BOT_TOKEN');
  const guildId = getConfiguredEnv('DISCORD_GUILD_ID') || '1556304495351169175';
  const premiumRoleId = getConfiguredEnv('DISCORD_PREMIUM_ROLE_ID') || '1570643066816176251';
  if (!botToken || !/^\d{1,32}$/.test(String(userId || ''))) return;

  const headers = {
    Authorization: `Bot ${botToken}`,
    'User-Agent': 'DiscordBot (https://github.com/hellfire7318-a11y/FARON, 1.0)',
    'Content-Type': 'application/json'
  };

  try {
    if (action === 'ban') {
      await httpFetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/bans/${encodeURIComponent(userId)}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({ delete_message_seconds: 0 }),
          signal: AbortSignal.timeout(10000)
        }
      );
    } else if (action === 'unban') {
      await httpFetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/bans/${encodeURIComponent(userId)}`,
        { method: 'DELETE', headers, signal: AbortSignal.timeout(10000) }
      );
    } else if (action === 'mute') {
      const until = options.mutedUntil || null;
      await httpFetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ communication_disabled_until: until }),
          signal: AbortSignal.timeout(10000)
        }
      );
    } else if (action === 'grant-premium') {
      await httpFetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}/roles/${encodeURIComponent(premiumRoleId)}`,
        { method: 'PUT', headers, signal: AbortSignal.timeout(10000) }
      );
    } else if (action === 'revoke-premium') {
      await httpFetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}/roles/${encodeURIComponent(premiumRoleId)}`,
        { method: 'DELETE', headers, signal: AbortSignal.timeout(10000) }
      );
    }
  } catch (error) {
    console.warn(`Could not sync Discord moderation (${action}) for ${userId}: ${error.message}`);
  }
}

async function syncDiscordBoost(user, force = false) {
  const botToken = getConfiguredEnv('DISCORD_BOT_TOKEN');
  const guildId = getConfiguredEnv('DISCORD_GUILD_ID') || '1556304495351169175';
  const premiumRoleId = getConfiguredEnv('DISCORD_PREMIUM_ROLE_ID') || '1570643066816176251';
  const supportRoleId = getConfiguredEnv('DISCORD_SUPPORT_ROLE_ID') || DISCORD_SUPPORT_ROLE_ID;
  const now = Date.now();
  if (user.provider !== 'discord') return;
  if (!botToken) {
    user.discordPremiumSync = 'not-configured';
    return;
  }
  if (!force && user.boostCheckedAt && now - user.boostCheckedAt < 15 * 1000) return;

  user.boostCheckedAt = now;
  const headers = {
    Authorization: `Bot ${botToken}`,
    'User-Agent': 'DiscordBot (https://github.com/hellfire7318-a11y/FARON, 1.0)'
  };

  try {
    const [memberRes, banRes] = await Promise.all([
      httpFetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(user.id)}`,
        { headers, signal: AbortSignal.timeout(12000) }
      ),
      httpFetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/bans/${encodeURIComponent(user.id)}`,
        { headers, signal: AbortSignal.timeout(12000) }
      ).catch(() => null)
    ]);

    if (banRes && banRes.ok) {
      const banData = await banRes.json().catch(() => ({}));
      user.status = 'banned';
      user.banSource = 'discord';
      user.banReason = (banData.reason || 'Блокировка на сервере Discord.').slice(0, 300);
      user.bannedUntil = null;
    } else if (banRes && banRes.status === 404 && user.banSource === 'discord') {
      user.status = 'active';
      user.banSource = null;
      user.banReason = '';
      user.bannedUntil = null;
    }

    if (memberRes.status === 404) {
      user.boosting = false;
      user.premiumRole = false;
      user.supportRole = false;
      user.discordPremiumSync = 'not-in-guild';
      user.status = 'banned';
      user.banSource = 'discord-guild';
      user.banReason = 'Вы не состоите на Discord-сервере FARON. Зайдите на сервер для доступа.';
      user.bannedUntil = null;
    } else if (memberRes.ok) {
      if (user.banSource === 'discord-guild') {
        user.status = 'active';
        user.banSource = null;
        user.banReason = '';
        user.bannedUntil = null;
      }
      const member = await memberRes.json();
      user.boosting = Boolean(member.premium_since);
      user.premiumRole = hasPremiumRole(member, premiumRoleId);
      user.supportRole = hasSupportRole(member, supportRoleId);
      user.discordPremiumSync = user.premiumRole || user.boosting ? 'active' : 'role-missing';

      const timeoutUntil = member.communication_disabled_until;
      if (timeoutUntil && Date.parse(timeoutUntil) > Date.now()) {
        user.mutedUntil = timeoutUntil;
        user.muteSource = 'discord';
        user.muteReason = 'Тайм-аут на сервере Discord.';
      } else if (user.muteSource === 'discord') {
        user.mutedUntil = null;
        user.muteSource = null;
        user.muteReason = '';
      }
    } else {
      const errText = await memberRes.text().catch(() => '');
      throw new Error(`Discord HTTP ${memberRes.status}: ${errText.slice(0, 160)}`);
    }
  } catch (error) {
    user.boostCheckedAt = now - 10 * 1000;
    user.discordPremiumSync = 'error';
    console.warn(`Could not verify Discord status for ${user.id}: ${error.message}`);
    return;
  }
  persistStore();
}

function staffOnly(req, res, next) {
  if (!req.faronUser || !isStaff(req.faronUser)) {
    res.status(403).json({ error: 'Недостаточно прав.' });
    return;
  }
  next();
}

function adminOnly(req, res, next) {
  if (!isOwner(req.faronUser)) {
    res.status(403).json({ error: 'Это действие доступно только владельцу браузера.' });
    return;
  }
  next();
}

function publicUser(user) {
  clearExpiredBan(user);
  isMuted(user);
  return {
    id: user.id,
    provider: user.provider,
    username: user.username,
    avatar: user.avatar,
    status: user.status,
    banReason: user.banReason,
    bannedUntil: user.bannedUntil,
    muteReason: user.muteReason,
    tier: hasPremium(user) ? 'premium' : 'free',
    premiumSource: user.premiumRole ? 'discord-role'
      : user.boosting ? 'boost'
        : hasKeyPremium(user) ? 'admin' : null,
    premiumUntil: hasKeyPremium(user) ? user.premiumUntil : null,
    premiumRole: Boolean(user.premiumRole),
    discordPremiumSync: user.provider === 'discord' ? user.discordPremiumSync || null : null,
    supportRole: Boolean(user.supportRole),
    boosting: Boolean(user.boosting),
    role: getRole(user),
    aiLimit: getAiLimit(user),
    warnings: user.warnings.length,
    mutedUntil: user.mutedUntil,
    cookies: Number.isInteger(user.cookies) && user.cookies >= 0 ? user.cookies : 0,
    ownedDecorations: Array.isArray(user.ownedDecorations) ? user.ownedDecorations : [],
    activeDecoration: user.activeDecoration || null,
    ownedNickColors: Array.isArray(user.ownedNickColors) ? user.ownedNickColors : [],
    activeNickColor: user.activeNickColor || null
  };
}

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'FARON Browser API', apiVersion: 8 }));

app.get('/api/auth/status', (_req, res) => {
  res.json({
    discord: Boolean(DISCORD_CLIENT_ID && DISCORD_CLIENT_SECRET),
    google: Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET)
  });
});

app.get('/api/auth/discord', (req, res, next) => {
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    oauthPopup(res, { type: 'faron-auth-error', error: 'Discord OAuth не настроен. Замените шаблонные credentials в .env.' });
    return;
  }
  passport.authenticate('discord', { state: true })(req, res, next);
});

app.get('/api/auth/discord/callback', (req, res, next) => {
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    oauthPopup(res, { type: 'faron-auth-error', error: 'Discord OAuth не настроен. Замените шаблонные credentials в .env.' });
    return;
  }
  passport.authenticate('discord', {}, (error, user, info) => {
    if (error || !user) {
      console.error('Discord OAuth callback failed:', error || info || 'No Discord user profile');
      oauthPopup(res, {
        type: 'faron-auth-error',
        error: (info && info.message) || 'Не удалось войти через Discord. Проверьте Client ID, Client Secret и callback URL приложения.'
      });
      return;
    }
    clearExpiredBan(user);
    if (user.status === 'banned') {
      const token = issueAccessToken(user);
      oauthPopup(res, {
        type: 'faron-auth',
        token,
        user: publicUser(user),
        restriction: getAccountRestriction(user)
      });
      return;
    }
    req.logIn(user, (loginError) => {
      if (loginError) return next(loginError);
      syncDiscordBoost(user, true).then(() => {
        const token = issueAccessToken(user);
        oauthPopup(res, { type: 'faron-auth', token, user: publicUser(user) });
      }).catch(next);
    });
  })(req, res, next);
});

app.get('/api/auth/google', (req, res) => {
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    oauthPopup(res, { type: 'faron-auth-error', error: 'Google OAuth не настроен. Замените шаблонные credentials в .env.' });
    return;
  }
  const state = crypto.randomBytes(24).toString('hex');
  req.session.googleOAuthState = state;
  res.redirect(googleClient.generateAuthUrl({
    access_type: 'online',
    scope: ['openid', 'email', 'profile'],
    state
  }));
});

app.get('/api/auth/google/callback', async (req, res, next) => {
  try {
    if (!req.query.code || !req.query.state || req.query.state !== req.session.googleOAuthState) {
      console.warn('Google OAuth state check failed.');
      oauthPopup(res, { type: 'faron-auth-error', error: 'Google отклонил вход: проверка OAuth state не пройдена.' });
      return;
    }
    delete req.session.googleOAuthState;
    const { tokens } = await googleClient.getToken(String(req.query.code));
    if (!tokens.id_token) throw new Error('Google did not return an ID token.');
    const ticket = await googleClient.verifyIdToken({
      idToken: tokens.id_token,
      audience: GOOGLE_CLIENT_ID
    });
    const profile = ticket.getPayload();
    if (!profile || !profile.sub) throw new Error('Google profile is unavailable.');
    const user = findOrCreateUser({
      id: profile.sub,
      displayName: profile.name,
      picture: profile.picture
    }, 'google');
    clearExpiredBan(user);
    if (user.status === 'banned') {
      const token = issueAccessToken(user);
      oauthPopup(res, {
        type: 'faron-auth',
        token,
        user: publicUser(user),
        restriction: getAccountRestriction(user)
      });
      return;
    }
    req.logIn(user, (loginError) => {
      if (loginError) return next(loginError);
      const token = issueAccessToken(user);
      oauthPopup(res, { type: 'faron-auth', token, user: publicUser(user) });
    });
  } catch (error) {
    console.error('Google OAuth callback failed:', error);
    oauthPopup(res, {
      type: 'faron-auth-error',
      error: 'Не удалось войти через Google. Проверьте Client ID, Client Secret и callback URL приложения.'
    });
  }
});

app.get('/api/auth/failure', (_req, res) => {
  oauthPopup(res, { type: 'faron-auth-error', error: 'OAuth провайдер отклонил вход или не вернул профиль пользователя.' });
});

app.get('/api/me', authUser, (req, res) => {
  syncDiscordBoost(req.faronUser).catch(() => {});
  res.json({ user: publicUser(req.faronUser), forceUpdate: forceUpdatePayload });
});

app.post('/api/me/refresh-premium', authUser, async (req, res, next) => {
  try {
    await syncDiscordBoost(req.faronUser, true);
    res.json({ user: publicUser(req.faronUser) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/logout', supportUser, (req, res) => {
  accessTokens.delete(req.authTokenHash);
  persistStore();
  res.json({ ok: true });
});

function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host === '::1') return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
  return false;
}

app.get('/api/images/proxy', searchLimiter, optionalAuthUser, async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  let target;
  try {
    target = new URL(rawUrl);
  } catch {
    res.status(400).json({ error: 'Некорректный URL изображения.' });
    return;
  }
  if (!['http:', 'https:'].includes(target.protocol) || isPrivateHost(target.hostname)) {
    res.status(400).json({ error: 'Недопустимый адрес изображения.' });
    return;
  }
  try {
    const response = await httpFetch(target.href, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/gif,image/*,*/*;q=0.8',
        Referer: target.origin
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      res.status(502).json({ error: `Источник вернул HTTP ${response.status
}.` });
      return;
    }
    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
      res.status(415).json({ error: 'Файл не является изображением.' });
      return;
    }
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > 15 * 1024 * 1024) {
      res.status(413).json({ error: 'Изображение слишком большое.' });
      return;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > 15 * 1024 * 1024) {
      res.status(413).json({ error: 'Изображение слишком большое.' });
      return;
    }
    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'private, max-age=300');
    res.send(buffer);
  } catch (error) {
    res.status(502).json({ error: `Не удалось загрузить изображение: ${error.message
}` });
  }
});

app.get('/api/images', searchLimiter, optionalAuthUser, async (req, res) => {
  const restriction = req.faronUser ? getAccountRestriction(req.faronUser) : null;
  if (restriction) {
    res.status(403).json({
      error: restriction.type === 'banned'
        ? 'Доступ к аккаунту ограничен.'
        : 'Во время мута поиск отключён.',
      restriction
    });
    return;
  }
  const query = typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g, ' ') : '';
  if (!query || query.length > 300) {
    res.status(400).json({ error: 'Введите поисковый запрос длиной до 300 символов.' });
    return;
  }

  const rawType = typeof req.query.type === 'string' ? req.query.type : 'all';
  const rawSize = typeof req.query.size === 'string' ? req.query.size : 'all';
  const imageType = ['all', 'gif', 'photo', 'transparent'].includes(rawType) ? rawType : 'all';
  const imageSize = ['all', 'large', 'medium', 'small'].includes(rawSize) ? rawSize : 'all';

  const browserHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7'
  };

  const safeHttpsUrl = (value, source) => {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:') return null;
      const host = url.hostname.toLowerCase();
      const allowed = source === 'bing'
        ? host === 'bing.net' || host.endsWith('.bing.net') || host === 'bing.com' || host.endsWith('.bing.com')
        : source === 'duckduckgo'
          ? host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com') || host === 'bing.net' || host.endsWith('.bing.net') || host === 'bing.com' || host.endsWith('.bing.com')
          : source === 'google'
            ? host === 'gstatic.com' || host.endsWith('.gstatic.com') || host.endsWith('.googleusercontent.com')
            : source === 'wikimedia-commons' && host === 'upload.wikimedia.org';
      return allowed ? url.href : null;
    } catch {
      return null;
    }
  };

  const safePageUrl = (value, fallback) => {
    try {
      const url = new URL(value || fallback);
      return ['https:', 'http:'].includes(url.protocol) ? url.href : fallback;
    } catch {
      return fallback;
    }
  };

  const normalizeImageResult = (source, item) => {
    const thumbnailUrl = safeHttpsUrl(item.thumbnailUrl, source);
    const imageUrl = safePageUrl(item.imageUrl, '');
    if (!thumbnailUrl || !imageUrl) return null;
    const pageUrl = safePageUrl(item.pageUrl, imageUrl);
    return {
      title: String(item.title || 'Изображение').trim().slice(0, 300) || 'Изображение',
      thumbnailUrl,
      imageUrl,
      pageUrl,
      source,
      width: Number.isInteger(item.width) ? item.width : null,
      height: Number.isInteger(item.height) ? item.height : null
    };
  };

  const fetchDuckDuckGoImages = async () => {
    try {
      const pageUrl = new URL('https://duckduckgo.com/');
      pageUrl.searchParams.set('q', query);
      pageUrl.searchParams.set('iax', 'images');
      pageUrl.searchParams.set('ia', 'images');
      const pageRes = await httpFetch(pageUrl, {
        headers: browserHeaders,
        signal: AbortSignal.timeout(7000)
      });
      if (!pageRes.ok) return { id: 'duckduckgo', results: [], available: false };
      const html = await pageRes.text();
      const vqdMatch = html.match(/vqd(?:=|%3D|:\s*)["']?([0-9]+-[0-9a-zA-Z_-]+)["']?/i);
      if (!vqdMatch) return { id: 'duckduckgo', results: [], available: false };

      const ddgSizeMap = { large: 'Large', medium: 'Medium', small: 'Small' };
      const ddgTypeMap = { gif: 'gif', photo: 'photo', transparent: 'transparent' };
      const fParam = `${ddgSizeMap[imageSize] || ''
},,${ddgTypeMap[imageType] || ''
},,`;

      const fetchDdgPage = async (offset) => {
        const apiUrl = new URL('https://duckduckgo.com/i.js');
        apiUrl.searchParams.set('l', 'ru-ru');
        apiUrl.searchParams.set('kl', 'ru-ru');
        apiUrl.searchParams.set('o', 'json');
        apiUrl.searchParams.set('q', query);
        apiUrl.searchParams.set('vqd', vqdMatch[1]);
        apiUrl.searchParams.set('f', fParam);
        apiUrl.searchParams.set('p', '1');
        if (offset > 0) apiUrl.searchParams.set('s', String(offset));
        const jsonRes = await httpFetch(apiUrl, {
          headers: {
            ...browserHeaders,
            Referer: 'https://duckduckgo.com/',
            Accept: 'application/json'
          },
          signal: AbortSignal.timeout(7000)
        });
        if (!jsonRes.ok) return [];
        const data = await jsonRes.json();
        return (Array.isArray(data.results) ? data.results : []).flatMap((item) => {
          const result = normalizeImageResult('duckduckgo', {
            title: item.title,
            thumbnailUrl: item.thumbnail,
            imageUrl: item.image,
            pageUrl: item.url,
            width: item.width,
            height: item.height
          });
          return result ? [result] : [];
        });
      };

      const pages = await Promise.all([fetchDdgPage(0), fetchDdgPage(100)]);
      return { id: 'duckduckgo', results: pages.flat(), available: true };
    } catch (error) {
      console.warn(`Image search source duckduckgo failed: ${error.message
}`);
      return { id: 'duckduckgo', results: [], available: false };
    }
  };

  const fetchBingImages = async () => {
    try {
      const bingFilters = [];
      if (imageType === 'gif') bingFilters.push('+filterui:photo-animatedgif');
      else if (imageType === 'photo') bingFilters.push('+filterui:photo-photo');
      else if (imageType === 'transparent') bingFilters.push('+filterui:photo-transparent');
      if (imageSize === 'large') bingFilters.push('+filterui:imagesize-large');
      else if (imageSize === 'medium') bingFilters.push('+filterui:imagesize-medium');
      else if (imageSize === 'small') bingFilters.push('+filterui:imagesize-small');
      const qft = bingFilters.join('');

      const fetchBingPage = async (first) => {
        const bingUrl = new URL('https://www.bing.com/images/async');
        bingUrl.searchParams.set('q', query);
        bingUrl.searchParams.set('first', String(first));
        bingUrl.searchParams.set('count', '35');
        bingUrl.searchParams.set('adlt', 'moderate');
        bingUrl.searchParams.set('mkt', 'ru-RU');
        bingUrl.searchParams.set('setLang', 'ru');
        if (qft) bingUrl.searchParams.set('qft', qft);

        const response = await httpFetch(bingUrl, {
          headers: browserHeaders,
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) return { ok: false, items: [] };
        const $ = cheerio.load(await response.text());
        const items = [];
        $('a.iusc').each((_index, element) => {
          try {
            const metadata = JSON.parse($(element).attr('m') || '{}');
            const result = normalizeImageResult('bing', {
              title: metadata.t || $(element).find('img').attr('alt'),
              thumbnailUrl: metadata.turl,
              imageUrl: metadata.murl,
              pageUrl: metadata.purl || metadata.murl
            });
            if (result) items.push(result);
          } catch {
            return;
          }
        });
        return { ok: true, items };
      };

      const pages = await Promise.all([fetchBingPage(1), fetchBingPage(36), fetchBingPage(71)]);
      if (!pages.some((p) => p.ok)) return { id: 'bing', results: [], available: false };
      return { id: 'bing', results: pages.flatMap((p) => p.items), available: true };
    } catch (error) {
      console.warn(`Image search source bing failed: ${error.message
}`);
      return { id: 'bing', results: [], available: false };
    }
  };

  const fetchGoogleImages = async () => {
    try {
      const googleUrl = new URL('https://www.google.com/search');
      googleUrl.searchParams.set('udm', '2');
      googleUrl.searchParams.set('q', query);
      googleUrl.searchParams.set('safe', 'active');
      googleUrl.searchParams.set('hl', 'ru');
      googleUrl.searchParams.set('gl', 'ru');
      const tbsParts = [];
      if (imageType === 'gif') tbsParts.push('itp:animated');
      else if (imageType === 'photo') tbsParts.push('itp:photo');
      else if (imageType === 'transparent') tbsParts.push('ic:trans');
      if (imageSize === 'large') tbsParts.push('isz:l');
      else if (imageSize === 'medium') tbsParts.push('isz:m');
      else if (imageSize === 'small') tbsParts.push('isz:i');
      if (tbsParts.length) googleUrl.searchParams.set('tbs', tbsParts.join(','));

      const response = await httpFetch(googleUrl, {
        headers: {
          ...browserHeaders,
          Cookie: 'CONSENT=YES+cb.20210720-07-p0.ru+FX+410'
        },
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) return { id: 'google', results: [], available: false };
      const html = await response.text();
      const results = [];

      const $ = cheerio.load(html);
      $('a[href*="/imgres?"]').each((_index, element) => {
        const link = $(element);
        const image = link.find('img').first();
        try {
          const target = new URL(link.attr('href'), 'https://www.google.com');
          const originalUrl = target.searchParams.get('imgurl');
          const result = normalizeImageResult('google', {
            title: link.attr('aria-label') || image.attr('alt'),
            thumbnailUrl: image.attr('src') || image.attr('data-src'),
            imageUrl: originalUrl,
            pageUrl: target.searchParams.get('imgrefurl') || originalUrl
          });
          if (result) results.push(result);
        } catch {
          return;
        }
      });

      if (!results.length) {
        const regex = /\["(https:\/\/encrypted-tbn0\.gstatic\.com\/images\?q=[^"]+)",\d+,\d+\],\["(https?:\/\/[^"]+)",\d+,\d+\]/g;
        let match;
        while ((match = regex.exec(html)) !== null && results.length < 50) {
          const thumb = match[1].replace(/\\u003d/g, '=').replace(/\\u0026/g, '&');
          const orig = match[2].replace(/\\u003d/g, '=').replace(/\\u0026/g, '&');
          const result = normalizeImageResult('google', {
            title: query,
            thumbnailUrl: thumb,
            imageUrl: orig,
            pageUrl: orig
          });
          if (result) results.push(result);
        }
      }
      return { id: 'google', results, available: true };
    } catch (error) {
      console.warn(`Image search source google failed: ${error.message
}`);
      return { id: 'google', results: [], available: false };
    }
  };

  const fetchWikimediaImages = async () => {
    try {
      const commonsUrl = new URL('https://commons.wikimedia.org/w/api.php');
      commonsUrl.searchParams.set('action', 'query');
      commonsUrl.searchParams.set('generator', 'search');
      commonsUrl.searchParams.set('gsrsearch', imageType === 'gif' ? `${query
} filetype:gif` : query);
      commonsUrl.searchParams.set('gsrnamespace', '6');
      commonsUrl.searchParams.set('gsrlimit', '30');
      commonsUrl.searchParams.set('gsrsort', 'relevance');
      commonsUrl.searchParams.set('prop', 'imageinfo');
      commonsUrl.searchParams.set('iiprop', 'url|size');
      commonsUrl.searchParams.set('iiurlwidth', '480');
      commonsUrl.searchParams.set('format', 'json');
      commonsUrl.searchParams.set('formatversion', '2');

      const response = await httpFetch(commonsUrl, {
        headers: {
          'User-Agent': 'FARON-Browser/1.0',
          'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.7'
        },
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) return { id: 'wikimedia-commons', results: [], available: false };
      const payload = await response.json();
      const pages = Array.isArray(payload.query?.pages)
        ? payload.query.pages
        : Object.values(payload.query?.pages || {});
      const results = pages.flatMap((page) => {
        const info = page && Array.isArray(page.imageinfo) ? page.imageinfo[0] : null;
        if (!info || typeof page.title !== 'string') return [];
        if (imageSize === 'large' && info.width && info.width < 1000) return [];
        if (imageSize === 'small' && info.width && info.width > 500) return [];
        const title = page.title.replace(/^File:/i, '');
        const result = normalizeImageResult('wikimedia-commons', {
          title,
          thumbnailUrl: info.thumburl,
          imageUrl: info.url,
          pageUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title).replace(/%3A/gi, ':')
}`,
          width: info.width,
          height: info.height
        });
        return result ? [result] : [];
      });
      return { id: 'wikimedia-commons', results, available: true };
    } catch (error) {
      console.warn(`Image search source wikimedia-commons failed: ${error.message
}`);
      return { id: 'wikimedia-commons', results: [], available: false };
    }
  };

  const sourceResults = await Promise.all([
    fetchGoogleImages(),
    fetchDuckDuckGoImages(),
    fetchBingImages(),
    fetchWikimediaImages()
  ]);

  if (!sourceResults.some((source) => source.available)) {
    res.status(503).json({ error: 'Поиск изображений временно недоступен. Повторите попытку позже.' });
    return;
  }

  const results = [];
  const seen = new Set();
  const primarySources = sourceResults.filter((source) => source.id !== 'wikimedia-commons');
  const wikiSource = sourceResults.find((source) => source.id === 'wikimedia-commons');
  const maxPrimary = Math.max(0, ...primarySources.map((source) => source.results.length));
  for (let index = 0; index < maxPrimary && results.length < 100; index += 1) {
    for (const source of primarySources) {
      const result = source.results[index];
      if (!result) continue;
      const key = `${result.thumbnailUrl}|${result.pageUrl}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(result);
      if (results.length >= 100) break;
    }
  }
  if (results.length < 24 && wikiSource) {
    for (const result of wikiSource.results) {
      const key = `${result.thumbnailUrl}|${result.pageUrl}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(result);
      if (results.length >= 100) break;
    }
  }
  const contributingSources = sourceResults
    .filter((source) => source.results.length)
    .map((source) => source.id);
  res.json({
    query,
    provider: contributingSources.length ? contributingSources.join(',') : 'none',
    results
  });
});

function decodeBingTargetUrl(href) {
  try {
    const parsed = new URL(href);
    if (parsed.hostname.endsWith('bing.com') && parsed.pathname === '/ck/a') {
      const encoded = parsed.searchParams.get('u');
      if (encoded && encoded.startsWith('a1')) {
        const b64 = encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        const decoded = Buffer.from(b64, 'base64').toString('utf8');
        if (/^https?:\/\//i.test(decoded)) return decoded;
      }
    }
    return href;
  } catch {
    return href;
  }
}

app.get('/api/search', searchLimiter, optionalAuthUser, async (req, res, next) => {
  const restriction = req.faronUser ? getAccountRestriction(req.faronUser) : null;
  if (restriction) {
    res.status(403).json({
      error: restriction.type === 'banned'
        ? 'Доступ к аккаунту ограничен.'
        : 'Во время мута поиск отключён.',
      restriction
    });
    return;
  }
  const query = typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g, ' ') : '';
  if (!query || query.length > 300) {
    res.status(400).json({ error: 'Введите поисковый запрос длиной до 300 символов.' });
    return;
  }
  try {
    const fetchSearch = async (url) => {
      try {
        return await httpFetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7'
          },
          signal: AbortSignal.timeout(10000)
        });
      } catch (error) {
        console.warn(`FarSearch source ${url.hostname
} failed: ${error.message
}`);
        return null;
      }
    };

    const duckApiUrl = new URL('https://api.duckduckgo.com/');
    duckApiUrl.searchParams.set('q', query);
    duckApiUrl.searchParams.set('format', 'json');
    duckApiUrl.searchParams.set('no_html', '1');
    duckApiUrl.searchParams.set('no_redirect', '1');
    duckApiUrl.searchParams.set('skip_disambig', '1');
    duckApiUrl.searchParams.set('kl', 'ru-ru');
    const duckUrl = new URL('https://html.duckduckgo.com/html/');
    duckUrl.searchParams.set('q', query);
    duckUrl.searchParams.set('kl', 'ru-ru');
    duckUrl.searchParams.set('safesearch', 'moderate');
    const bingUrl = new URL('https://www.bing.com/search');
    bingUrl.searchParams.set('q', query);
    bingUrl.searchParams.set('count', '30');
    bingUrl.searchParams.set('cc', 'RU');
    bingUrl.searchParams.set('setlang', 'ru-RU');
    bingUrl.searchParams.set('mkt', 'ru-RU');
    const googleUrl = new URL('https://www.google.com/search');
    googleUrl.searchParams.set('udm', '14');
    googleUrl.searchParams.set('q', query);
    googleUrl.searchParams.set('num', '20');
    googleUrl.searchParams.set('hl', 'ru');
    googleUrl.searchParams.set('gl', 'ru');
    const wikiUrl = new URL('https://ru.wikipedia.org/w/api.php');
    wikiUrl.searchParams.set('action', 'query');
    wikiUrl.searchParams.set('list', 'search');
    wikiUrl.searchParams.set('srsearch', query);
    wikiUrl.searchParams.set('format', 'json');
    wikiUrl.searchParams.set('utf8', '1');
    wikiUrl.searchParams.set('srlimit', '20');
    const sources = [
      { id: 'duckduckgo-api', url: duckApiUrl },
      { id: 'duckduckgo', url: duckUrl },
      { id: 'bing', url: bingUrl },
      { id: 'google', url: googleUrl },
      { id: 'wikipedia', url: wikiUrl }
    ];
    const responses = await Promise.all(sources.map(async (source) => ({
      source,
      response: await fetchSearch(source.url)
    })));
    const resultsBySource = await Promise.all(responses.map(async ({ source, response }) => {
      if (!response?.ok) return [];
      try {
        let results = [];
        if (source.id === 'duckduckgo-api') {
          results = extractDuckDuckGoApiResults(await response.json());
        } else if (source.id === 'duckduckgo') {
          const $ = cheerio.load(await response.text());
          if (!$('.anomaly-modal, #challenge-form').length) {
            $('.result').each((_index, element) => {
              const result = $(element);
              const link = result.find('a.result__a').first();
              const href = link.attr('href');
              const title = link.text().trim();
              const snippet = result.find('.result__snippet').text().trim();
              if (!href || !title) return;
              try {
                const parsed = new URL(href, 'https://duckduckgo.com');
                const redirected = parsed.searchParams.get('uddg');
                if (redirected) results.push({ title, url: redirected, snippet });
                else if (/^https?:$/.test(parsed.protocol) && /^https?:\/\//i.test(href)) {
                  results.push({ title, url: href, snippet });
                }
              } catch {
                return;
              }
            });
          }
        } else if (source.id === 'bing') {
          const $ = cheerio.load(await response.text());
          $('li.b_algo').each((_index, element) => {
            const item = $(element);
            const link = item.find('h2 a').first();
            const rawHref = link.attr('href');
            const href = rawHref ? decodeBingTargetUrl(rawHref) : '';
            const title = link.text().trim();
            const snippet = item.find('.b_caption p, .b_algoSlug, .b_lineclamp2, .b_lineclamp3').first().text().trim();
            if (href && title && /^https?:\/\//i.test(href)) {
              results.push({ title, url: href, snippet });
            }
          });
        } else if (source.id === 'google') {
          const $ = cheerio.load(await response.text());
          $('a:has(h3)').each((_index, element) => {
            const link = $(element);
            const title = link.find('h3').first().text().trim();
            const href = link.attr('href');
            if (!title || !href) return;
            try {
              const parsed = new URL(href, 'https://www.google.com');
              const targetHref = parsed.pathname === '/url' ? parsed.searchParams.get('q') || parsed.href : parsed.href;
              const url = new URL(targetHref);
              if (/^https?:\/\//i.test(url.href) && !url.hostname.endsWith('google.com')) {
                const container = link.closest('div.g, div[data-sokoban-container], div');
                const snippet = container.find('.VwiC3b, [data-sncf], span').filter((_i, el) => $(el).text().trim().length > 40).first().text().trim();
                results.push({ title, url: url.href, snippet });
              }
            } catch {
              return;
            }
          });
        } else {
          const body = await response.json();
          results = Array.isArray(body.query?.search)
            ? body.query.search
              .filter((item) => item && Number.isInteger(Number(item.pageid)) &&
                typeof item.title === 'string' && item.title)
              .map((item) => ({
                title: item.title,
                url: `https://ru.wikipedia.org/?curid=${Number(item.pageid)
}`,
                snippet: cheerio.load(item.snippet || '').text().trim()
              }))
            : [];
        }
        return sanitizeSearchResults(results);
      } catch (error) {
        console.warn(`FarSearch source ${source.id
} returned invalid data: ${error.message
}`);
        return [];
      }
    }));

    const contributingSources = sources.filter((_source, index) => resultsBySource[index].length);
    const mergedResults = [];
    const maxSourceResults = Math.max(0, ...resultsBySource.map((results) => results.length));
    for (let index = 0; index < maxSourceResults; index += 1) {
      for (const results of resultsBySource) {
        if (results[index]) mergedResults.push(results[index]);
      }
    }
    const results = prioritizeOfficialResults(
      prioritizeSearchResultsByLanguage(sanitizeSearchResults(mergedResults), query),
      query
    );
    if (results.length) {
      res.json({
        query,
        results,
        provider: contributingSources.length > 1
          ? 'multiple'
          : contributingSources[0].id
      });
      return;
    }

    res.status(503).json({ error: 'Источники FarSearch временно не вернули результаты. Повторите поиск позже.' });
  } catch (error) {
    next(error);
  }
});

app.post('/api/ai/chat', aiLimiter, authUser, async (req, res, next) => {
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 12000) {
    res.status(400).json({ error: 'Сообщение должно содержать от 1 до 12000 символов.' });
    return;
  }
  const user = req.faronUser;
  if (user) {
    try {
      await syncDiscordBoost(user);
    } catch (error) {
      next(error);
      return;
    }
  }
  if (user && user.status === 'banned') {
    res.status(403).json({ error: 'Доступ к аккаунту ограничен.' });
    return;
  }
  if (isMuted(user)) {
    res.status(403).json({ error: 'Для аккаунта временно отключена отправка сообщений.' });
    return;
  }
  const userKey = user.id;
  const day = new Date().toISOString().slice(0, 10);
  const key = `${userKey
}:${day
}`;
  const current = usage.get(key) || 0;
  const limit = getAiLimit(user);
  if (current >= limit) {
    res.status(429).json({ error: `Дневной лимит ИИ исчерпан (${limit
} запросов).` });
    return;
  }

  const apiUrl = getConfiguredEnv('COARENA_API_URL');
  const keys = [getConfiguredEnv('AI_KEY_1'), getConfiguredEnv('AI_KEY_2')].filter(Boolean);
  if (!apiUrl || keys.length === 0) {
    res.status(503).json({ error: 'ИИ не настроен: задайте COARENA_API_URL и AI_KEY_1 или AI_KEY_2.' });
    return;
  }
  try {
    const endpoint = new URL(apiUrl);
    if (endpoint.protocol !== 'https:' && endpoint.hostname !== 'localhost' && endpoint.hostname !== '127.0.0.1') {
      res.status(400).json({ error: 'COARENA_API_URL должен использовать HTTPS.' });
      return;
    }
    const secret = keys[current % keys.length];
    usage.set(key, current + 1);
    persistStore();
    const response = await httpFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret
}`
      },
      body: JSON.stringify({
        model: AI_MODEL,
        messages: [{ role: 'user', content: message }],
        message
      }),
      signal: AbortSignal.timeout(45000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (!releaseAiRequest(key, next)) return;
      res.status(502).json({ error: body.error?.message || body.error || `Провайдер ИИ вернул HTTP ${response.status
}.` });
      return;
    }
    const answer = body.answer || body.response || body.message?.content ||
      body.choices?.[0]?.message?.content || body.choices?.[0]?.text;
    if (typeof answer !== 'string' || !answer.trim()) {
      if (!releaseAiRequest(key, next)) return;
      res.status(502).json({ error: 'Провайдер ИИ вернул ответ в неизвестном формате.' });
      return;
    }
    res.json({ answer: answer.trim(), remaining: limit - current - 1 });
  } catch (error) {
    if (!releaseAiRequest(key, next)) return;
    next(error);
  }
});

app.post('/api/sync-user', authUser, (req, res) => {
  const username = typeof req.body.username === 'string' ? req.body.username.trim().slice(0, 40) : '';
  if (username) {
    req.faronUser.username = username;
    persistStore();
  }
  res.json({ user: publicUser(req.faronUser) });
});

function appendSupportMessage(user, sender, message) {
  const record = {
    id: crypto.randomUUID(),
    userId: user.id,
    username: user.username,
    senderId: sender.id,
    senderName: sender.username,
    senderRole: sender.role,
    message,
    createdAt: new Date().toISOString()
  };
  supportMessages.push(record);
  if (supportMessages.length > 2000) supportMessages.splice(0, supportMessages.length - 2000);
  persistStore();
  return record;
}

app.get('/api/support/messages', supportUser, (req, res) => {
  const ticket = getTicket(req.faronUser.id);
  const messages = ticket.status === 'closed'
    ? []
    : supportMessages.filter((message) =>
      message.userId === req.faronUser.id &&
      (!ticket.sessionStartedAt || message.createdAt >= ticket.sessionStartedAt)
    );
  res.json({ messages, ticket });
});

app.post('/api/support/new', supportUser, (req, res) => {
  const now = new Date().toISOString();
  const nextTicket = {
    status: 'open',
    updatedAt: now,
    closedBy: null,
    escalatedBy: null,
    sessionStartedAt: now
  };
  supportTickets.set(req.faronUser.id, nextTicket);
  persistStore();
  res.json({ ticket: nextTicket });
});

app.post('/api/support', supportLimiter, supportUser, (req, res) => {
  const currentTicket = getTicket(req.faronUser.id);
  if (currentTicket.status === 'closed') {
    res.status(403).json({ error: 'Тикет закрыт. Нажмите «Начать новый тикет», чтобы написать снова.' });
    return;
  }
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 2000) {
    res.status(400).json({ error: 'Сообщение должно содержать от 1 до 2000 символов.' });
    return;
  }
  const nextTicket = {
    status: currentTicket.status === 'escalated' ? 'escalated' : 'open',
    updatedAt: new Date().toISOString(),
    closedBy: null,
    escalatedBy: currentTicket.status === 'escalated' ? currentTicket.escalatedBy : null,
    sessionStartedAt: currentTicket.sessionStartedAt || null
  };
  supportTickets.set(req.faronUser.id, nextTicket);
  appendSupportMessage(req.faronUser, {
    id: req.faronUser.id,
    username: req.faronUser.username,
    role: 'user'
  }, message);
  res.status(201).json({ message: 'Сообщение отправлено. Ответ появится в этом чате.', ticket: nextTicket });
});



const EVENT_DECORATIONS = [
  { id: 'frost', name: 'Морозная рамка', price: 180 },
  { id: 'garland', name: 'Гирлянда', price: 180 },
  { id: 'santa', name: 'Шапка Санты', price: 220 },
  { id: 'crown', name: 'Золотая корона', price: 260 },
  { id: 'aurora', name: 'Северное сияние', price: 240 },
  { id: 'crystal', name: 'Снежинка-аура', price: 200 }
];
const EVENT_DECORATION_IDS = new Set(EVENT_DECORATIONS.map((d) => d.id));
const EVENT_NICK_COLORS = [
  { id: 'newyear', name: 'Новогодний', price: 220 },
  { id: 'frost_nick', name: 'Ледяной градиент', price: 180 },
  { id: 'gold_nick', name: 'Золотое сияние', price: 240 },
  { id: 'aurora_nick', name: 'Северное сияние', price: 260 },
  { id: 'candy_nick', name: 'Леденец', price: 200 }
];
const EVENT_NICK_COLOR_IDS = new Set(EVENT_NICK_COLORS.map((c) => c.id));
const EVENT_QUESTS = [
  { id: 'daily_search', title: 'Сделай 3 веб-поиска', target: 3, reward: 15 },
  { id: 'daily_images', title: 'Найди картинки / GIF 2 раза', target: 2, reward: 15 },
  { id: 'daily_tabs', title: 'Открой 3 новые вкладки', target: 3, reward: 10 },
  { id: 'daily_visit', title: 'Посети любой сайт', target: 1, reward: 10 },
  { id: 'daily_timer', title: 'Укажи свою дату на таймере', target: 1, reward: 20 },
  { id: 'daily_winter', title: 'Включи зимнюю тему или снег', target: 1, reward: 10 }
];
const EVENT_QUEST_MAP = new Map(EVENT_QUESTS.map((q) => [q.id, q]));
const EVENT_MINIGAMES = [
  { id: 'gift_hunt', title: 'Поймай подарок', reward: 12, maxPerDay: 2 },
  { id: 'memory_pairs', title: 'Зимняя память', reward: 18, maxPerDay: 2 },
  { id: 'reflex_flake', title: 'Быстрая реакция', reward: 10, maxPerDay: 2 }
];
const EVENT_MINIGAME_MAP = new Map(EVENT_MINIGAMES.map((g) => [g.id, g]));
const WHEEL_SEGMENTS = [
  { id: 'prem25', label: 'Premium 25 дн.', weight: 1, type: 'premium', days: 25 },
  { id: 'decor', label: 'Украшение', weight: 12, type: 'decoration' },
  { id: 'nick', label: 'Цвет ника', weight: 10, type: 'nickcolor' },
  { id: 'c100', label: '+100 🍪', weight: 8, type: 'cookies', amount: 100 },
  { id: 'c50', label: '+50 🍪', weight: 18, type: 'cookies', amount: 50 },
  { id: 'c20', label: '+20 🍪', weight: 25, type: 'cookies', amount: 20 },
  { id: 'c10', label: '+10 🍪', weight: 26, type: 'cookies', amount: 10 }
];
const ADVENT_REWARDS = Array.from({ length: 31 }, (_v, idx) => {
  const day = idx + 1;
  if (day === 7) return { day, cookies: 30, decoration: 'frost', premiumDays: 0, label: '30 🍪 + Морозная рамка' };
  if (day === 14) return { day, cookies: 40, decoration: 'garland', premiumDays: 0, label: '40 🍪 + Гирлянда' };
  if (day === 21) return { day, cookies: 50, decoration: 'santa', premiumDays: 0, label: '50 🍪 + Шапка Санты' };
  if (day === 25) return { day, cookies: 60, decoration: null, premiumDays: 1, label: '60 🍪 + Premium 1 дн.' };
  if (day === 31) return { day, cookies: 150, decoration: 'aurora', premiumDays: 3, label: '150 🍪 + Сияние + Premium 3 дн.' };
  const cookies = 15 + ((day * 5) % 35);
  return { day, cookies, decoration: null, premiumDays: 0, label: `${cookies} 🍪` };
});

function ensureUserEventFields(user) {
  if (!Number.isInteger(user.cookies) || user.cookies < 0) user.cookies = 0;
  if (!Array.isArray(user.ownedDecorations)) user.ownedDecorations = [];
  if (typeof user.activeDecoration !== 'string' || !EVENT_DECORATION_IDS.has(user.activeDecoration)) {
    user.activeDecoration = null;
  }
  if (!Array.isArray(user.ownedNickColors)) user.ownedNickColors = [];
  if (typeof user.activeNickColor !== 'string' || !EVENT_NICK_COLOR_IDS.has(user.activeNickColor)) {
    user.activeNickColor = null;
  }
  if (!Array.isArray(user.adventClaimed)) user.adventClaimed = [];
  if (!user.questClaims || typeof user.questClaims !== 'object') user.questClaims = {};
  if (!user.minigameClaims || typeof user.minigameClaims !== 'object') user.minigameClaims = {};
}

function grantTimedPremiumDays(user, days) {
  const now = Date.now();
  const currentUntil = user.premiumUntil ? Date.parse(user.premiumUntil) : 0;
  const base = Number.isFinite(currentUntil) && currentUntil > now ? currentUntil : now;
  user.premiumGrantedByAdmin = true;
  user.premiumUntil = new Date(base + days * 24 * 60 * 60 * 1000).toISOString();
}

function buildEventState(user) {
  ensureUserEventFields(user);
  const todayKey = new Date().toISOString().slice(0, 10);
  const claimedToday = Array.isArray(user.questClaims[todayKey]) ? user.questClaims[todayKey] : [];
  const minigameToday = user.minigameClaims[todayKey] && typeof user.minigameClaims[todayKey] === 'object'
    ? user.minigameClaims[todayKey]
    : {};
  const now = new Date();
  const isDec = now.getMonth() === 11;
  const unlockedDay = isDec ? now.getDate() : 0;
  return {
    cookies: user.cookies,
    ownedDecorations: user.ownedDecorations,
    activeDecoration: user.activeDecoration,
    ownedNickColors: user.ownedNickColors,
    activeNickColor: user.activeNickColor,
    claimedToday,
    minigameToday,
    adventClaimed: user.adventClaimed,
    unlockedDay,
    todayKey
  };
}

app.get('/api/event/state', authUser, (req, res) => {
  res.json({ event: buildEventState(req.faronUser), user: publicUser(req.faronUser) });
});

app.post('/api/event/minigame/win', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  const gameId = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
  const game = EVENT_MINIGAME_MAP.get(gameId);
  if (!game) {
    res.status(400).json({ error: 'Мини-игра не найдена.' });
    return;
  }
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayMap = user.minigameClaims[todayKey] && typeof user.minigameClaims[todayKey] === 'object'
    ? { ...user.minigameClaims[todayKey] }
    : {};
  const wins = Number.isInteger(todayMap[gameId]) ? todayMap[gameId] : 0;
  if (wins >= game.maxPerDay) {
    res.status(400).json({ error: `Лимит побед на сегодня исчерпан (${game.maxPerDay}/${game.maxPerDay}).` });
    return;
  }
  todayMap[gameId] = wins + 1;
  user.minigameClaims = { [todayKey]: todayMap };
  user.cookies += game.reward;
  persistStore();
  res.json({ reward: game.reward, wins: todayMap[gameId], event: buildEventState(user), user: publicUser(user) });
});

app.post('/api/event/quest/claim', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  const questId = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
  const quest = EVENT_QUEST_MAP.get(questId);
  if (!quest) {
    res.status(400).json({ error: 'Квест не найден.' });
    return;
  }
  const todayKey = new Date().toISOString().slice(0, 10);
  const claimedToday = Array.isArray(user.questClaims[todayKey]) ? user.questClaims[todayKey] : [];
  if (claimedToday.includes(questId)) {
    res.status(400).json({ error: 'Награда за этот квест уже получена сегодня.' });
    return;
  }
  claimedToday.push(questId);
  user.questClaims = { [todayKey]: claimedToday };
  user.cookies += quest.reward;
  persistStore();
  res.json({ reward: quest.reward, event: buildEventState(user), user: publicUser(user) });
});

app.post('/api/event/spin', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  if (user.cookies < 30) {
    res.status(400).json({ error: 'Нужно 30 печений для вращения колеса.' });
    return;
  }
  user.cookies -= 30;
  const totalWeight = WHEEL_SEGMENTS.reduce((sum, s) => sum + s.weight, 0);
  let roll = Math.random() * totalWeight;
  let segmentIndex = WHEEL_SEGMENTS.length - 1;
  for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
    roll -= WHEEL_SEGMENTS[i].weight;
    if (roll <= 0) {
      segmentIndex = i;
      break;
    }
  }
  const seg = WHEEL_SEGMENTS[segmentIndex];
  let message = '';
  let grantedDecoration = null;
  if (seg.type === 'premium') {
    grantTimedPremiumDays(user, seg.days);
    message = `ЛЕГЕНДАРНЫЙ ДРОП! FARON Premium на ${seg.days} дней!`;
  } else if (seg.type === 'decoration') {
    const locked = EVENT_DECORATIONS.filter((d) => !user.ownedDecorations.includes(d.id));
    if (locked.length) {
      const picked = locked[Math.floor(Math.random() * locked.length)];
      user.ownedDecorations.push(picked.id);
      if (!user.activeDecoration) user.activeDecoration = picked.id;
      grantedDecoration = picked;
      message = `Выпало украшение: «${picked.name}»!`;
    } else {
      user.cookies += 40;
      message = 'Все украшения уже есть — компенсация +40 🍪!';
    }
  } else if (seg.type === 'nickcolor') {
    const lockedColors = EVENT_NICK_COLORS.filter((c) => !user.ownedNickColors.includes(c.id));
    if (lockedColors.length) {
      const pickedColor = lockedColors[Math.floor(Math.random() * lockedColors.length)];
      user.ownedNickColors.push(pickedColor.id);
      if (!user.activeNickColor) user.activeNickColor = pickedColor.id;
      grantedDecoration = pickedColor;
      message = `Выпал цвет ника: «${pickedColor.name}»!`;
    } else {
      user.cookies += 45;
      message = 'Все цвета ника уже есть — компенсация +45 🍪!';
    }
  } else {
    user.cookies += seg.amount;
    message = `Выпало +${seg.amount} печений 🍪!`;
  }
  persistStore();
  res.json({
    segmentIndex,
    reward: { id: seg.id, label: seg.label, type: seg.type, message, decoration: grantedDecoration },
    event: buildEventState(user),
    user: publicUser(user)
  });
});

app.post('/api/event/buy-premium', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  if (user.cookies < 1000) {
    res.status(400).json({ error: 'Нужно 1000 печений.' });
    return;
  }
  user.cookies -= 1000;
  grantTimedPremiumDays(user, 3);
  persistStore();
  res.json({ event: buildEventState(user), user: publicUser(user) });
});

app.post('/api/event/decorations/buy', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  const decorId = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
  const decor = EVENT_DECORATIONS.find((d) => d.id === decorId);
  if (!decor) {
    res.status(400).json({ error: 'Украшение не найдено.' });
    return;
  }
  if (user.ownedDecorations.includes(decor.id)) {
    res.status(400).json({ error: 'Это украшение уже куплено.' });
    return;
  }
  if (user.cookies < decor.price) {
    res.status(400).json({ error: `Нужно ${decor.price} печений.` });
    return;
  }
  user.cookies -= decor.price;
  user.ownedDecorations.push(decor.id);
  user.activeDecoration = decor.id;
  persistStore();
  res.json({ decoration: decor, event: buildEventState(user), user: publicUser(user) });
});

app.post('/api/event/decorations/equip', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  const decorId = req.body?.id ? String(req.body.id).trim() : null;
  if (decorId && !user.ownedDecorations.includes(decorId)) {
    res.status(403).json({ error: 'Сначала получите это украшение.' });
    return;
  }
  user.activeDecoration = decorId || null;
  persistStore();
  res.json({ event: buildEventState(user), user: publicUser(user) });
});

app.post('/api/event/nick-colors/buy', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  const colorId = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
  const nickColor = EVENT_NICK_COLORS.find((c) => c.id === colorId);
  if (!nickColor) {
    res.status(400).json({ error: 'Цвет ника не найден.' });
    return;
  }
  if (user.ownedNickColors.includes(nickColor.id)) {
    res.status(400).json({ error: 'Этот цвет ника уже куплен.' });
    return;
  }
  if (user.cookies < nickColor.price) {
    res.status(400).json({ error: `Нужно ${nickColor.price} печений.` });
    return;
  }
  user.cookies -= nickColor.price;
  user.ownedNickColors.push(nickColor.id);
  user.activeNickColor = nickColor.id;
  persistStore();
  res.json({ nickColor, event: buildEventState(user), user: publicUser(user) });
});

app.post('/api/event/nick-colors/equip', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  const colorId = req.body?.id ? String(req.body.id).trim() : null;
  if (colorId && !user.ownedNickColors.includes(colorId)) {
    res.status(403).json({ error: 'Сначала получите этот цвет ника.' });
    return;
  }
  user.activeNickColor = colorId || null;
  persistStore();
  res.json({ event: buildEventState(user), user: publicUser(user) });
});

app.post('/api/event/advent/claim', authUser, (req, res) => {
  const user = req.faronUser;
  ensureUserEventFields(user);
  const day = Number(req.body?.day);
  if (!Number.isInteger(day) || day < 20 || day > 31) {
    res.status(400).json({ error: 'Адвент-календарь доступен только с 20 по 31 декабря.' });
    return;
  }
  const now = new Date();
  const currentDay = now.getMonth() === 11 ? now.getDate() : 0;
  if (currentDay < 20) {
    res.status(400).json({ error: 'Адвент-календарь откроется 20 декабря.' });
    return;
  }
  if (day < currentDay) {
    res.status(400).json({ error: 'Вы пропустили этот день — забрать награду уже нельзя.' });
    return;
  }
  if (day > currentDay) {
    res.status(400).json({ error: 'Этот день ещё не наступил.' });
    return;
  }
  if (user.adventClaimed.includes(day)) {
    res.status(400).json({ error: 'Награда за этот день уже получена.' });
    return;
  }
  const reward = ADVENT_REWARDS[day - 1];
  user.adventClaimed.push(day);
  user.cookies += reward.cookies;
  if (reward.decoration && !user.ownedDecorations.includes(reward.decoration)) {
    user.ownedDecorations.push(reward.decoration);
    if (!user.activeDecoration) user.activeDecoration = reward.decoration;
  }
  if (reward.premiumDays > 0) {
    grantTimedPremiumDays(user, reward.premiumDays);
  }
  persistStore();
  res.json({ reward, event: buildEventState(user), user: publicUser(user) });
});

app.get('/api/premium/keys', authUser, adminOnly, (_req, res) => {
  res.json({ keys: premiumKeys.slice().reverse() });
});

app.post('/api/premium/keys', authUser, adminOnly, (req, res) => {
  const rawDays = req.body?.days;
  const rawExpiresAt = typeof req.body?.expiresAt === 'string' ? req.body.expiresAt.trim() : '';
  let durationDays = null;
  let expiresAt = null;
  if (rawDays !== undefined && rawDays !== null && rawDays !== '') {
    const parsedDays = Number(rawDays);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 3650) {
      res.status(400).json({ error: 'Укажите срок в днях от 1 до 3650.' });
      return;
    }
    durationDays = parsedDays;
  } else if (rawExpiresAt) {
    const isoTarget = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiresAt) ? `${rawExpiresAt}T23:59:59.999Z` : rawExpiresAt;
    const parsedMs = Date.parse(isoTarget);
    if (!Number.isFinite(parsedMs) || parsedMs <= Date.now()) {
      res.status(400).json({ error: 'Укажите корректную будущую дату окончания.' });
      return;
    }
    expiresAt = new Date(parsedMs).toISOString();
  }
  const code = generateSignedPremiumKey();
  const record = {
    code,
    durationDays,
    expiresAt,
    createdAt: new Date().toISOString(),
    createdBy: req.faronUser.username,
    usedBy: null,
    usedByName: null,
    usedAt: null
  };
  premiumKeys.push(record);
  if (premiumKeys.length > 500) premiumKeys.splice(0, premiumKeys.length - 500);
  persistStore();
  res.status(201).json({ key: record });
});

app.patch('/api/premium/keys/:code', authUser, adminOnly, (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const record = premiumKeys.find((k) => k.code === code);
  if (!record) {
    res.status(404).json({ error: 'Ключ не найден.' });
    return;
  }
  const rawDelta = req.body?.deltaDays;
  const rawExpiresAt = typeof req.body?.expiresAt === 'string' ? req.body.expiresAt.trim() : '';
  const hasDelta = rawDelta !== undefined && rawDelta !== null && rawDelta !== '';
  const deltaDays = hasDelta ? Number(rawDelta) : 0;
  if (hasDelta && (!Number.isInteger(deltaDays) || deltaDays === 0 || deltaDays < -3650 || deltaDays > 3650)) {
    res.status(400).json({ error: 'Укажите изменение в днях (целое число от -3650 до 3650, не 0).' });
    return;
  }
  let explicitExpiresAt = null;
  if (rawExpiresAt) {
    const isoTarget = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiresAt) ? `${rawExpiresAt}T23:59:59.999Z` : rawExpiresAt;
    const parsedMs = Date.parse(isoTarget);
    if (!Number.isFinite(parsedMs)) {
      res.status(400).json({ error: 'Некорректная дата окончания.' });
      return;
    }
    explicitExpiresAt = new Date(parsedMs).toISOString();
  }
  if (!hasDelta && !explicitExpiresAt) {
    res.status(400).json({ error: 'Укажите deltaDays или expiresAt.' });
    return;
  }

  let updatedUser = null;
  if (record.usedBy) {
    const targetUser = users.get(String(record.usedBy));
    if (!targetUser) {
      res.status(404).json({ error: 'Пользователь, активировавший ключ, не найден.' });
      return;
    }
    if (explicitExpiresAt) {
      targetUser.premiumUntil = explicitExpiresAt;
      targetUser.premiumGrantedByAdmin = Date.parse(explicitExpiresAt) > Date.now();
    } else {
      const currentUntilMs = targetUser.premiumUntil ? Date.parse(targetUser.premiumUntil) : NaN;
      const baseMs = Number.isFinite(currentUntilMs) ? currentUntilMs : Date.now();
      const nextMs = baseMs + deltaDays * 24 * 60 * 60 * 1000;
      targetUser.premiumUntil = new Date(nextMs).toISOString();
      targetUser.premiumGrantedByAdmin = nextMs > Date.now();
    }
    record.expiresAt = targetUser.premiumUntil;
    updatedUser = publicUser(targetUser);
  } else if (explicitExpiresAt) {
    record.expiresAt = explicitExpiresAt;
    record.durationDays = null;
  } else if (record.expiresAt) {
    const baseMs = Date.parse(record.expiresAt);
    record.expiresAt = new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) + deltaDays * 24 * 60 * 60 * 1000).toISOString();
  } else {
    const nextDays = (Number.isInteger(record.durationDays) ? record.durationDays : 0) + deltaDays;
    if (nextDays < 1) {
      res.status(400).json({ error: 'Срок неактивированного ключа не может быть меньше 1 дня.' });
      return;
    }
    record.durationDays = nextDays;
  }

  persistStore();
  res.json({ key: record, user: updatedUser });
});

app.delete('/api/premium/keys/:code', authUser, adminOnly, (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const idx = premiumKeys.findIndex((k) => k.code === code);
  if (idx === -1) {
    res.status(404).json({ error: 'Ключ не найден.' });
    return;
  }
  premiumKeys.splice(idx, 1);
  persistStore();
  res.json({ ok: true });
});

app.post('/api/premium/redeem', authUser, (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
  if (!code) {
    res.status(400).json({ error: 'Введите ключ активации.' });
    return;
  }
  const isPermanentPremium = Boolean(
    req.faronUser.boosting ||
    req.faronUser.premiumRole ||
    (req.faronUser.premiumGrantedByAdmin && !req.faronUser.premiumUntil)
  );
  if (isPermanentPremium) {
    res.status(400).json({ error: 'У вас уже активен бессрочный FARON Premium.' });
    return;
  }
  const storedKey = premiumKeys.find((k) => k.code === code);
  if (storedKey) {
    if (storedKey.usedBy) {
      res.status(400).json({ error: 'Этот ключ уже использован.' });
      return;
    }
    if (storedKey.expiresAt && Date.parse(storedKey.expiresAt) <= Date.now()) {
      res.status(400).json({ error: 'Срок действия этого ключа уже истёк.' });
      return;
    }
    storedKey.usedBy = req.faronUser.id;
    storedKey.usedByName = req.faronUser.username;
    storedKey.usedAt = new Date().toISOString();
  } else if (!isValidSignedKeyFormat(code) || redeemedKeys.has(code)) {
    res.status(400).json({ error: 'Неверный или уже использованный ключ.' });
    return;
  }
  redeemedKeys.add(code);
  req.faronUser.premiumGrantedByAdmin = true;
  if (storedKey?.expiresAt) {
    req.faronUser.premiumUntil = storedKey.expiresAt;
  } else if (Number.isInteger(storedKey?.durationDays) && storedKey.durationDays > 0) {
    const currentUntilMs = req.faronUser.premiumUntil ? Date.parse(req.faronUser.premiumUntil) : 0;
    const baseMs = Number.isFinite(currentUntilMs) && currentUntilMs > Date.now() ? currentUntilMs : Date.now();
    req.faronUser.premiumUntil = new Date(baseMs + storedKey.durationDays * 24 * 60 * 60 * 1000).toISOString();
  } else {
    req.faronUser.premiumUntil = null;
  }
  persistStore();
  res.json({ user: publicUser(req.faronUser) });
});

let lastDiscordSyncAt = 0;
async function syncDiscordMembersIntoStore(force = false) {
  if (!force && Date.now() - lastDiscordSyncAt < 30000) return;
  const botToken = getConfiguredEnv('DISCORD_BOT_TOKEN');
  if (!botToken) return;
  lastDiscordSyncAt = Date.now();
  const guildId = getConfiguredEnv('DISCORD_GUILD_ID') || '1556304495351169175';
  const premiumRoleId = getConfiguredEnv('DISCORD_PREMIUM_ROLE_ID') || '1570643066816176251';
  const supportRoleId = getConfiguredEnv('DISCORD_SUPPORT_ROLE_ID') || DISCORD_SUPPORT_ROLE_ID;
  try {
    let after = '0';
    let changed = false;
    for (let page = 0; page < 5; page += 1) {
      const response = await httpFetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/members?limit=1000&after=${encodeURIComponent(after)}`,
        {
          headers: {
            Authorization: `Bot ${botToken}`,
            'User-Agent': 'DiscordBot (https://github.com/hellfire7318-a11y/FARON, 1.0)'
          },
          signal: AbortSignal.timeout(10000)
        }
      );
      if (!response.ok) break;
      const members = await response.json();
      if (!Array.isArray(members) || !members.length) break;
      for (const member of members) {
        if (!member?.user?.id) continue;
        after = String(member.user.id);
        if (member.user.bot) continue;
        const id = String(member.user.id);
        const existing = users.get(id);
        const pRole = hasPremiumRole(member, premiumRoleId);
        const sRole = hasSupportRole(member, supportRoleId);
        const boost = Boolean(member.premium_since);
        const timeoutUntil = member.communication_disabled_until && Date.parse(member.communication_disabled_until) > Date.now()
          ? member.communication_disabled_until
          : null;
        if (existing) {
          existing.premiumRole = pRole;
          existing.supportRole = sRole;
          existing.boosting = boost;
          existing.discordPremiumSync = pRole || boost ? 'active' : 'role-missing';
          if (timeoutUntil) {
            existing.mutedUntil = timeoutUntil;
            existing.muteSource = 'discord';
            existing.muteReason = 'Тайм-аут на сервере Discord.';
          } else if (existing.muteSource === 'discord') {
            existing.mutedUntil = null;
            existing.muteSource = null;
            existing.muteReason = '';
          }
          changed = true;
        } else {
          users.set(id, {
            id,
            provider: 'discord',
            username: String(member.nick || member.user.global_name || member.user.username || 'User').slice(0, 40),
            avatar: member.user.avatar ? `https://cdn.discordapp.com/avatars/${id}/${member.user.avatar}.png` : '',
            status: 'active',
            banReason: '',
            bannedUntil: null,
            roleOverride: null,
            warnings: [],
            mutedUntil: timeoutUntil,
            muteSource: timeoutUntil ? 'discord' : null,
            muteReason: timeoutUntil ? 'Тайм-аут на сервере Discord.' : '',
            premiumGrantedByAdmin: false,
            premiumRole: pRole,
            supportRole: sRole,
            boosting: boost,
            discordPremiumSync: pRole || boost ? 'active' : 'role-missing',
            aiLimit: null
          });
          changed = true;
        }
      }
      if (members.length < 1000) break;
    }
    if (changed) persistStore();
  } catch (error) {
    console.warn(`Could not sync Discord members: ${error.message}`);
  }
}

app.get('/api/admin/users', authUser, staffOnly, async (_req, res) => {
  await syncDiscordMembersIntoStore(true);
  if (false) {
  const botToken = getConfiguredEnv('DISCORD_BOT_TOKEN');
  const guildId = getConfiguredEnv('DISCORD_GUILD_ID') || '1556304495351169175';
  const premiumRoleId = getConfiguredEnv('DISCORD_PREMIUM_ROLE_ID') || '1570643066816176251';
  const supportRoleId = getConfiguredEnv('DISCORD_SUPPORT_ROLE_ID') || DISCORD_SUPPORT_ROLE_ID;

  if (botToken) {
    try {
      let after = '0';
      let changed = false;
      for (let page = 0; page < 5; page += 1) {
        const response = await httpFetch(
          `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/members?limit=1000&after=${encodeURIComponent(after)}`,
          {
            headers: {
              Authorization: `Bot ${botToken}`,
              'User-Agent': 'DiscordBot (https://github.com/hellfire7318-a11y/FARON, 1.0)'
            },
            signal: AbortSignal.timeout(10000)
          }
        );
        if (!response.ok) break;
        const members = await response.json();
        if (!Array.isArray(members) || !members.length) break;
        for (const member of members) {
          if (!member?.user?.id) continue;
          after = String(member.user.id);
          if (member.user.bot) continue;
          const id = String(member.user.id);
          const existing = users.get(id);
          const pRole = hasPremiumRole(member, premiumRoleId);
          const sRole = hasSupportRole(member, supportRoleId);
          const boost = Boolean(member.premium_since);
          const timeoutUntil = member.communication_disabled_until && Date.parse(member.communication_disabled_until) > Date.now()
            ? member.communication_disabled_until
            : null;
          if (existing) {
            existing.premiumRole = pRole;
            existing.supportRole = sRole;
            existing.boosting = boost;
            existing.discordPremiumSync = pRole || boost ? 'active' : 'role-missing';
            if (timeoutUntil) {
              existing.mutedUntil = timeoutUntil;
              existing.muteSource = 'discord';
              existing.muteReason = 'Тайм-аут на сервере Discord.';
            } else if (existing.muteSource === 'discord') {
              existing.mutedUntil = null;
              existing.muteSource = null;
              existing.muteReason = '';
            }
            changed = true;
          } else {
            users.set(id, {
              id,
              provider: 'discord',
              username: String(member.nick || member.user.global_name || member.user.username || 'User').slice(0, 40),
              avatar: member.user.avatar ? `https://cdn.discordapp.com/avatars/${id}/${member.user.avatar}.png` : '',
              status: 'active',
              banReason: '',
              bannedUntil: null,
              roleOverride: null,
              warnings: [],
              mutedUntil: timeoutUntil,
              muteSource: timeoutUntil ? 'discord' : null,
              muteReason: timeoutUntil ? 'Тайм-аут на сервере Discord.' : '',
              premiumGrantedByAdmin: false,
              premiumRole: pRole,
              supportRole: sRole,
              boosting: boost,
              discordPremiumSync: pRole || boost ? 'active' : 'role-missing',
              aiLimit: null
            });
            changed = true;
          }
        }
        if (members.length < 1000) break;
      }
      if (changed) persistStore();
    } catch (error) {
      console.warn(`Could not sync Discord members: ${error.message}`);
    }
  }
  }

  res.json({
    forceUpdate: forceUpdatePayload,
    users: Array.from(users.values(), (user) => ({
      ...publicUser(user),
      status: user.status,
      mutedUntil: user.mutedUntil,
      warnings: user.warnings.slice(-5),
      customAiLimit: user.aiLimit
    }))
  });
});

app.post('/api/admin/broadcast-update', authUser, adminOnly, (req, res) => {
  const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
  const rawDesc = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1000) : '';
  const rawImage = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : '';
  let safeImage = '';
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+=*$/i.test(rawImage) && rawImage.length <= 750000) {
    safeImage = rawImage;
  } else if (/^https:\/\//i.test(rawImage) && rawImage.length <= 500) {
    safeImage = rawImage;
  }
  forceUpdatePayload = {
    at: Date.now(),
    title: rawTitle || 'Доступно обновление — рекомендуем скачать',
    description: rawDesc,
    imageUrl: safeImage
  };
  persistStore();
  res.json({ ok: true, forceUpdate: forceUpdatePayload });
});
app.get('/api/support/inbox', authUser, supportStaffOnly, (_req, res) => {
  const threads = new Map();
  for (const message of supportMessages) {
    const ticket = getTicket(message.userId);
    const thread = threads.get(message.userId) || {
      userId: message.userId,
      username: message.username,
      messageCount: 0,
      lastMessage: '',
      updatedAt: '',
      status: ticket.status,
      escalatedBy: ticket.escalatedBy,
      closedBy: ticket.closedBy
    };
    thread.messageCount += 1;
    thread.lastMessage = message.message;
    thread.updatedAt = message.createdAt;
    threads.set(message.userId, thread);
  }
  const statusWeight = { escalated: 0, open: 1, closed: 2 };
  res.json({
    conversations: Array.from(threads.values()).sort((left, right) =>
      (statusWeight[left.status] ?? 1) - (statusWeight[right.status] ?? 1) ||
      right.updatedAt.localeCompare(left.updatedAt)
    )
  });
});

app.get('/api/support/inbox/:userId', authUser, supportStaffOnly, (req, res) => {
  const userId = String(req.params.userId);
  const user = users.get(userId);
  if (!user) {
    res.status(404).json({ error: 'Пользователь не найден.' });
    return;
  }
  res.json({
    user: {
      id: user.id,
      username: user.username,
      avatar: user.avatar,
      provider: user.provider
    },
    ticket: getTicket(userId),
    messages: supportMessages.filter((message) => message.userId === userId)
  });
});

app.post('/api/support/inbox/:userId/reply', supportLimiter, authUser, supportStaffOnly, (req, res) => {
  const user = users.get(String(req.params.userId));
  if (!user) {
    res.status(404).json({ error: 'Пользователь не найден.' });
    return;
  }
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 2000) {
    res.status(400).json({ error: 'Ответ должен содержать от 1 до 2000 символов.' });
    return;
  }
  const currentTicket = getTicket(user.id);
  const nextTicket = {
    status: currentTicket.status === 'escalated' ? 'escalated' : 'open',
    updatedAt: new Date().toISOString(),
    closedBy: null,
    escalatedBy: currentTicket.status === 'escalated' ? currentTicket.escalatedBy : null,
    sessionStartedAt: currentTicket.sessionStartedAt || null
  };
  supportTickets.set(user.id, nextTicket);
  const reply = appendSupportMessage(user, {
    id: req.faronUser.id,
    username: req.faronUser.username,
    role: 'support'
  }, message);
  res.status(201).json({ message: reply, ticket: nextTicket });
});

app.post('/api/support/inbox/:userId/status', authUser, supportStaffOnly, (req, res) => {
  const userId = String(req.params.userId);
  const user = users.get(userId);
  if (!user) {
    res.status(404).json({ error: 'Пользователь не найден.' });
    return;
  }
  const status = typeof req.body.status === 'string' ? req.body.status : '';
  if (!['open', 'closed', 'escalated'].includes(status)) {
    res.status(400).json({ error: 'Недопустимый статус тикета.' });
    return;
  }
  const prev = getTicket(userId);
  const nextTicket = {
    status,
    updatedAt: new Date().toISOString(),
    closedBy: status === 'closed' ? req.faronUser.username : null,
    escalatedBy: status === 'escalated' ? req.faronUser.username : (status === 'open' ? null : prev.escalatedBy),
    sessionStartedAt: prev.sessionStartedAt || null
  };
  supportTickets.set(userId, nextTicket);
  persistStore();
  res.json({ ticket: nextTicket });
});

app.post('/api/admin/moderate', authUser, staffOnly, (req, res) => {
  const { userId, action, durationMinutes, reason, limit, delta } = req.body || {};
  const target = users.get(String(userId || ''));
  if (!target) {
    res.status(404).json({ error: 'Пользователь не найден.' });
    return;
  }
  const actorRole = getRole(req.faronUser);
  const adminAction = [
    'unban', 'grant-premium', 'revoke-premium', 'set-ai-limit',
    'adjust-ai-limit', 'reset-ai-limit', 'set-role'
  ].includes(action);
  const moderationAction = ['ban', 'mute', 'warn'].includes(action);
  if ((adminAction && !isOwner(req.faronUser)) || (!adminAction && !moderationAction)) {
    res.status(403).json({ error: 'Недостаточно прав для этого действия.' });
    return;
  }
  const ownerSelfGrant = isOwner(req.faronUser) &&
    target.id === req.faronUser.id &&
    ['grant-premium', 'revoke-premium', 'set-ai-limit', 'adjust-ai-limit', 'reset-ai-limit'].includes(action);
  if (actorRole === 'helper' && action === 'ban') {
    res.status(403).json({ error: 'Хелперы могут выдавать предупреждения и мут, но не бан.' });
    return;
  }
  if ((getRole(target) === 'admin' && !ownerSelfGrant) ||
      (['moderator', 'helper'].includes(actorRole) && getRole(target) !== 'user')) {
    res.status(403).json({ error: 'Нельзя применять это действие к администратору или сотруднику.' });
    return;
  }
  const note = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
  if (action === 'ban') {
    let minutes = 0;
    if (durationMinutes !== undefined) {
      minutes = Number(durationMinutes);
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 43200) {
        res.status(400).json({ error: 'Бан должен быть бессрочным или длиться от 1 минуты до 30 дней.' });
        return;
      }
    }
    target.status = 'banned';
    target.banReason = note || 'Блокировка администрацией.';
    target.bannedUntil = minutes > 0
      ? new Date(Date.now() + minutes * 60 * 1000).toISOString()
      : null;
    for (const [hash, record] of accessTokens) {
      if (record.userId === target.id) accessTokens.delete(hash);
    }
  } else if (action === 'unban') {
    target.status = 'active';
    target.banReason = '';
    target.bannedUntil = null;
  } else if (action === 'mute') {
    const minutes = Number(durationMinutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10080) {
      res.status(400).json({ error: 'Mute должен длиться от 1 минуты до 7 дней.' });
      return;
    }
    target.mutedUntil = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    target.muteReason = note || 'Временно ограничена активность аккаунта.';
  } else if (action === 'warn') {
    target.warnings.push({ reason: note, createdAt: new Date().toISOString() });
    target.warnings = target.warnings.slice(-20);
  } else if (action === 'grant-premium') {
    target.premiumGrantedByAdmin = true;
  } else if (action === 'revoke-premium') {
    target.premiumGrantedByAdmin = false;
  } else if (action === 'set-ai-limit') {
    const newLimit = Number(limit);
    if (!Number.isInteger(newLimit) || newLimit < 0 || newLimit > 500) {
      res.status(400).json({ error: 'Лимит ИИ должен быть целым числом от 0 до 500.' });
      return;
    }
    target.aiLimit = newLimit;
  } else if (action === 'adjust-ai-limit') {
    const change = Number(delta);
    const newLimit = getAiLimit(target) + change;
    if (!Number.isInteger(change) || change === 0 || newLimit < 0 || newLimit > 500) {
      res.status(400).json({ error: 'Изменение должно оставить лимит в диапазоне от 0 до 500.' });
      return;
    }
    target.aiLimit = newLimit;
  } else if (action === 'reset-ai-limit') {
    target.aiLimit = null;
  } else if (action === 'set-role') {
    if (!['user', 'helper', 'moderator'].includes(req.body.role)) {
      res.status(400).json({ error: 'Роль должна быть user, helper или moderator.' });
      return;
    }
    target.roleOverride = req.body.role;
  } else {
    res.status(400).json({ error: 'Неизвестное действие.' });
    return;
  }
  persistStore();
  if (target.provider === 'discord' && ['ban', 'unban', 'mute', 'grant-premium', 'revoke-premium'].includes(action)) {
    applyDiscordModeration(target.id, action, { mutedUntil: target.mutedUntil });
  }
  res.json({ user: publicUser(target), action, reason: note });
});


app.post('/api/presence/ping', optionalAuthUser, (req, res) => {
  prunePresence();
  const now = Date.now();
  const appVersion = String(req.body?.appVersion || '').trim().slice(0, 24);
  const platform = String(req.body?.platform || '').trim().slice(0, 24);
  const deviceId = String(req.body?.deviceId || req.body?.guestId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  const isLaunch = Boolean(req.body?.isLaunch);
  const authedUser = req.faronUser || req.user;
  if (authedUser && authedUser.id) {
    if (deviceId) presenceGuests.delete(deviceId);
    const uid = String(authedUser.id);
    const prev = presenceUsers.get(uid);
    const rec = {
      userId: uid,
      deviceId: deviceId || prev?.deviceId || '',
      startedAt: prev ? prev.startedAt : now,
      lastSeenAt: now,
      appVersion: appVersion || prev?.appVersion || '',
      platform: platform || prev?.platform || ''
    };
    presenceUsers.set(uid, rec);
    const target = users.get(uid);
    if (target) target.lastSeenAt = now;
    upsertInstall(deviceId || `u_${uid}`, {
      appVersion,
      platform,
      userId: uid,
      username: target?.username || authedUser.username || '',
      isLaunch
    });
    res.json({ ok: true, kind: 'user' });
    return;
  }
  if (deviceId) {
    const prev = presenceGuests.get(deviceId);
    presenceGuests.set(deviceId, {
      guestId: deviceId,
      startedAt: prev ? prev.startedAt : now,
      lastSeenAt: now,
      appVersion: appVersion || prev?.appVersion || '',
      platform: platform || prev?.platform || ''
    });
    upsertInstall(deviceId, { appVersion, platform, isLaunch });
  }
  res.json({ ok: true, kind: 'guest' });
});

app.get('/api/admin/overview', authUser, adminOnly, (_req, res) => {
  prunePresence();
  const now = Date.now();
  let onlineUsers = 0;
  let premiumCount = 0;
  let bannedCount = 0;
  const userList = Array.from(users.values(), (u) => {
    const pub = publicUser(u);
    const p = presenceUsers.get(String(u.id)) || null;
    const online = Boolean(p);
    if (online) onlineUsers += 1;
    if (pub.premium) premiumCount += 1;
    if (u.status === 'banned') bannedCount += 1;
    return {
      id: pub.id,
      username: pub.username,
      avatar: pub.avatar || '',
      provider: u.provider || 'discord',
      role: pub.role,
      premium: Boolean(pub.premium),
      status: u.status || 'active',
      mutedUntil: u.mutedUntil || null,
      banReason: u.banReason || '',
      cookies: Number(u.cookies) || 0,
      online,
      lastSeenAt: p ? p.lastSeenAt : (u.lastSeenAt || null),
      durationSec: p ? Math.max(0, Math.floor((now - p.startedAt) / 1000)) : 0,
      appVersion: p?.appVersion || '',
      platform: p?.platform || ''
    };
  });
  userList.sort((a, b) => Number(b.online) - Number(a.online) || (b.lastSeenAt || 0) - (a.lastSeenAt || 0) || a.username.localeCompare(b.username, 'ru'));

  const guests = Array.from(presenceGuests.values(), (g) => ({
    guestId: g.guestId,
    label: `Гость #${g.guestId.slice(-4).toUpperCase()}`,
    lastSeenAt: g.lastSeenAt,
    durationSec: Math.max(0, Math.floor((now - g.startedAt) / 1000)),
    appVersion: g.appVersion || '',
    platform: g.platform || ''
  }));
  guests.sort((a, b) => b.lastSeenAt - a.lastSeenAt);

  const installs = Array.from(installsMap.values(), (item) => {
    const online = Boolean(
      presenceGuests.has(item.deviceId) ||
      (item.userId && presenceUsers.has(String(item.userId)))
    );
    return {
      deviceId: item.deviceId,
      label: item.username || `Устройство #${String(item.deviceId).slice(-4).toUpperCase()}`,
      userId: item.userId || null,
      username: item.username || '',
      firstSeenAt: item.firstSeenAt || null,
      lastSeenAt: item.lastSeenAt || null,
      launchCount: Number(item.launchCount) || 1,
      appVersion: item.appVersion || '',
      platform: item.platform || '',
      online
    };
  });
  installs.sort((a, b) => Number(b.online) - Number(a.online) || (b.lastSeenAt || 0) - (a.lastSeenAt || 0));

  res.json({
    stats: {
      totalUsers: userList.length,
      onlineUsers,
      onlineGuests: guests.length,
      totalOnline: onlineUsers + guests.length,
      totalInstalls: installs.length,
      premiumCount,
      bannedCount
    },
    users: userList,
    guests,
    installs
  });
});

app.use((error, _req, res, _next) => {
  console.error('FARON API error:', error);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
});

function startServer() {
  const server = app.listen(PORT, HOST);
  server.headersTimeout = 15000;
  server.requestTimeout = 60000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 100;
  server.on('listening', () => console.log(`FARON API listening at http://${HOST
}:${PORT
}`));
  return server;
}

if (require.main === module) startServer();

module.exports = {
  app,
  startServer,
  hasPremiumRole,
  hasSupportRole,
  isOwner,
  issueAccessToken,
  getTokenUser,
  getAiLimit,
  users,
  extractDuckDuckGoApiResults,
  sanitizeSearchResults,
  prioritizeSearchResultsByLanguage,
  prioritizeOfficialResults,
  syncDiscordBoost
};