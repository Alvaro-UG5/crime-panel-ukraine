import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.CRIME_DATA_DIR || path.join(root, 'data');
const dataFile = path.join(dataDir, 'events.json');
const settingsFile = path.join(dataDir, 'settings.json');
const notificationsFile = path.join(dataDir, 'notifications.json');
const fundsReportsFile = path.join(dataDir, 'funds-reports.json');
const curatorInfoFile = path.join(dataDir, 'curator-info.json');
const leaderTasksFile = path.join(dataDir, 'leader-tasks.json');
const analyticsFile = path.join(dataDir, 'analytics.json');
const host = process.env.CRIME_HOST || '0.0.0.0';
const port = Number(process.env.PORT || process.env.CRIME_PORT || 4173);
const legacyAdminUser = process.env.CRIME_ADMIN_USER || 'Alvaro';
const legacyAdminPassword = process.env.CRIME_ADMIN_PASSWORD || '';
let adminCredentials = [];
if (process.env.CRIME_ADMIN_USERS) {
  try {
    const parsed = JSON.parse(process.env.CRIME_ADMIN_USERS);
    if (!Array.isArray(parsed)) throw new Error('CRIME_ADMIN_USERS must be a JSON array.');
    adminCredentials = parsed.map(item => { const username = String(item.username || '').trim(); return { username, password: String(item.password || ''), role: item.role || (username === legacyAdminUser ? 'chief' : 'curator'), faction: String(item.faction || '').trim() }; });
  } catch (error) {
    console.error(`Invalid CRIME_ADMIN_USERS: ${error.message}`);
    process.exit(1);
  }
} else {
  adminCredentials = [{ username: legacyAdminUser, password: legacyAdminPassword, role: 'chief', faction: '' }];
}
const sessionDuration = 8 * 60 * 60 * 1000;
const allowedTypes = new Set(['Захоплення території', 'Напад на ФЗ', 'Перекриття поставок', 'Саботаж дамби', 'Заявки на відкат територій Гетто']);
const staffSlots = [
  { id: 'crime-chief', role: 'Головний куратор CRIME' },
  { id: 'crime-curator-1', role: 'Куратор CRIME' },
  { id: 'crime-curator-2', role: 'Куратор CRIME' },
  { id: 'crime-curator-3', role: 'Куратор CRIME' }
];
const defaultSettings = {
  factions: ['The Families', 'The Ballas Gang', 'Northside Vagos', 'Marabunta Grande', 'The Bloods Gang'],
  weapons: ['Heavy Revolver', 'Carbine Rifle', 'Carbine Rifle MK 2', 'Special Carbine', 'Special Carbine MK 2']
};
const sessions = new Map();

const normalizedAdminNames = adminCredentials.map(item => item.username.toLowerCase());
if (!adminCredentials.length || adminCredentials.some(item => !item.username || item.password.length < 12 || !['chief', 'headadmin', 'curator', 'leader'].includes(item.role) || (item.role === 'leader' && !defaultSettings.factions.includes(item.faction))) || new Set(normalizedAdminNames).size !== normalizedAdminNames.length) {
  console.error('Configure one or more unique admin usernames and passwords of at least 12 characters.');
  process.exit(1);
}
const adminAccounts = adminCredentials.map(item => {
  const salt = crypto.randomBytes(16);
  return { username: item.username, role: item.role, faction: item.faction, salt, passwordHash: crypto.scryptSync(item.password, salt, 64) };
});
adminCredentials = []; 
fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(dataFile)) fs.writeFileSync(dataFile, '[]\n', 'utf8');
if (!fs.existsSync(settingsFile)) fs.writeFileSync(settingsFile, `${JSON.stringify({ ...defaultSettings, leaders: [] }, null, 2)}\n`, 'utf8');
if (!fs.existsSync(notificationsFile)) fs.writeFileSync(notificationsFile, '[]\n', 'utf8');
if (!fs.existsSync(fundsReportsFile)) fs.writeFileSync(fundsReportsFile, '[]\n', 'utf8');
if (!fs.existsSync(curatorInfoFile)) fs.writeFileSync(curatorInfoFile, '{"announcements":[],"territories":[]}\n', 'utf8');
if (!fs.existsSync(leaderTasksFile)) fs.writeFileSync(leaderTasksFile, '[]\n', 'utf8');
if (!fs.existsSync(analyticsFile)) fs.writeFileSync(analyticsFile, '{"pageViews":0,"visitors":{},"daily":{},"logins":0,"loginRoles":{},"accounts":{}}\n', 'utf8');

function readAnalytics() {
  try {
    const value = JSON.parse(fs.readFileSync(analyticsFile, 'utf8'));
    return { pageViews: Number(value.pageViews) || 0, visitors: value.visitors && typeof value.visitors === 'object' ? value.visitors : {}, daily: value.daily && typeof value.daily === 'object' ? value.daily : {}, logins: Number(value.logins) || 0, loginRoles: value.loginRoles && typeof value.loginRoles === 'object' ? value.loginRoles : {}, accounts: value.accounts && typeof value.accounts === 'object' ? value.accounts : {} };
  } catch { return { pageViews: 0, visitors: {}, daily: {}, logins: 0, loginRoles: {}, accounts: {} }; }
}
function writeAnalytics(value) {
  const temp = `${analyticsFile}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, analyticsFile);
}
function recordAnalyticsLogin(username, role) {
  const stats = readAnalytics(), day = new Date().toISOString().slice(0, 10);
  stats.logins += 1;
  stats.loginRoles[role] = (Number(stats.loginRoles[role]) || 0) + 1;
  const account = stats.accounts[username] || { role, logins: 0, firstLogin: new Date().toISOString() };
  account.role = role; account.logins += 1; account.lastLogin = new Date().toISOString(); stats.accounts[username] = account;
  if (!stats.daily[day]) stats.daily[day] = { visits: 0, uniqueVisitorIds: [], logins: 0 };
  stats.daily[day].logins = (Number(stats.daily[day].logins) || 0) + 1;
  writeAnalytics(stats);
}

function readLeaderTasks() {
  try { const value = JSON.parse(fs.readFileSync(leaderTasksFile, 'utf8')); return Array.isArray(value) ? value : []; } catch { return []; }
}
function writeLeaderTasks(value) {
  const temp = `${leaderTasksFile}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, leaderTasksFile);
}

function readCuratorInfo() {
  try {
    const value = JSON.parse(fs.readFileSync(curatorInfoFile, 'utf8'));
    return { announcements: Array.isArray(value.announcements) ? value.announcements : [], territories: Array.isArray(value.territories) ? value.territories : [] };
  } catch { return { announcements: [], territories: [] }; }
}
function writeCuratorInfo(value) {
  const temp = `${curatorInfoFile}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, curatorInfoFile);
}

function syncRecoveredTerritory(event, actor = 'Куратор CRIME') {
  const info = readCuratorInfo();
  const existing = info.territories.find(item => item.sourceEventId === event.id);
  const details = event.details || {};
  const territoryNumber = Number(event.territoryNumber || details.territoryNumber);
  const fromFaction = clean(details.fromFaction, 80);
  const toFaction = clean(details.toFaction, 80);
  const validFaction = readSettings().factions.includes(toFaction) ? toFaction : fromFaction;
  const shouldPublish = event.type === 'Заявки на відкат територій Гетто' && event.status === 'approved' && event.transferred === true && Number.isInteger(territoryNumber) && territoryNumber >= 1 && territoryNumber <= 100 && readSettings().factions.includes(validFaction);
  if (!shouldPublish) {
    if (existing) writeCuratorInfo({ ...info, territories: info.territories.filter(item => item.sourceEventId !== event.id) });
    return;
  }
  const item = {
    ...(existing || {}),
    id: existing?.id || crypto.randomUUID(), sourceEventId: event.id, territoryNumber,
    faction: validFaction,
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(event.date || '')) ? event.date : new Date().toISOString().slice(0, 10),
    note: `Передано від ${fromFaction || '—'} до ${toFaction || validFaction}. Заявка ${event.id}.${details.reason ? ` Причина: ${clean(details.reason, 500)}` : ''}`,
    author: actor || existing?.author || 'Куратор CRIME',
    createdAt: existing?.createdAt || new Date().toISOString()
  };
  if (existing) info.territories = info.territories.map(record => record.sourceEventId === event.id ? item : record);
  else info.territories.unshift(item);
  writeCuratorInfo(info);
}

function readFundsReports() {
  try { const value = JSON.parse(fs.readFileSync(fundsReportsFile, 'utf8')); return Array.isArray(value) ? value : []; } catch { return []; }
}
function writeFundsReports(items) {
  const temp = `${fundsReportsFile}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(items, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, fundsReportsFile);
}

function readEvents() {
  try {
    const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeEvents(events) {
  const temp = `${dataFile}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(events, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, dataFile);
}

function readSettings() {
  try {
    const value = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    const list = input => [...new Set((Array.isArray(input) ? input : []).map(item => clean(item, 80)).filter(Boolean))].slice(0, 50);
    const factions = list(value.factions).filter(name => name !== 'MG-13');
    const weapons = list(value.weapons);
    const leaders = (Array.isArray(value.leaders) ? value.leaders : []).slice(0, 100).map(item => ({ faction: clean(item.faction, 80), nickname: clean(item.nickname || item.name, 120), staticId: clean(item.staticId, 80), leaderTerm: clean(item.leaderTerm, 20), term: clean(item.term, 20), discord: clean(item.discord || item.contact, 200), points: Number.isFinite(Number(item.points)) ? Number(item.points) : 0 })).filter(item => item.faction && item.faction !== 'MG-13');
    const activeFactions = factions.length ? factions : defaultSettings.factions;
    const savedStaff = Array.isArray(value.staff) ? value.staff : [];
    const staff = staffSlots.map(slot => { const item = savedStaff.find(entry => entry.id === slot.id) || {}; const rawFactions = Array.isArray(item.factions) ? item.factions : (item.faction ? [item.faction] : []); const factions = slot.id === 'crime-chief' ? [] : [...new Set(rawFactions.map(name => clean(name, 80)).filter(name => activeFactions.includes(name)))]; return { ...slot, name: clean(item.name, 120), staticId: clean(item.staticId, 80), factions, discord: clean(item.discord, 200) }; });
    return { factions: activeFactions, weapons: weapons.length ? weapons : defaultSettings.weapons, leaders, staff };
  } catch {
    return defaultSettings;
  }
}

function writeSettings(value) {
  const previousPoints = new Map(readSettings().leaders.map(item => [item.faction, item.points]));
  const settings = {
    factions: [...new Set((Array.isArray(value.factions) ? value.factions : []).map(item => clean(item, 80)).filter(item => item && item !== 'MG-13'))].slice(0, 50),
    weapons: [...new Set((Array.isArray(value.weapons) ? value.weapons : []).map(item => clean(item, 80)).filter(Boolean))].slice(0, 50),
    leaders: (Array.isArray(value.leaders) ? value.leaders : []).slice(0, 100).map(item => ({ faction: clean(item.faction, 80), nickname: clean(item.nickname || item.name, 120), staticId: clean(item.staticId, 80), leaderTerm: clean(item.leaderTerm, 20), term: clean(item.term, 20), discord: clean(item.discord || item.contact, 200), points: Number.isFinite(Number(item.points)) ? Number(item.points) : (previousPoints.get(clean(item.faction, 80)) || 0) })).filter(item => item.faction && item.faction !== 'MG-13'),
    staff: staffSlots.map(slot => { const item = (Array.isArray(value.staff) ? value.staff : []).find(entry => entry.id === slot.id) || {}; const rawFactions = Array.isArray(item.factions) ? item.factions : (item.faction ? [item.faction] : []); const factions = slot.id === 'crime-chief' ? [] : [...new Set(rawFactions.map(name => clean(name, 80)).filter(name => Array.isArray(value.factions) && value.factions.includes(name) && name !== 'MG-13'))]; return { ...slot, name: clean(item.name, 120), staticId: clean(item.staticId, 80), factions, discord: clean(item.discord, 200) }; })
  };
  if (!settings.factions.length || !settings.weapons.length) throw new Error('У кожному списку має залишитися хоча б один варіант.');
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  return settings;
}

function setLeaderPoints(faction, points) {
  const settings = readSettings();
  if (!settings.factions.includes(faction)) throw new Error('Фракцію не знайдено.');
  let leader = settings.leaders.find(item => item.faction === faction);
  if (!leader) {
    leader = { faction, nickname: '', staticId: '', leaderTerm: '', term: '', discord: '', points: 0 };
    settings.leaders.push(leader);
  }
  leader.points = points;
  writeSettings(settings);
  return leader;
}

function readNotifications() {
  try { const value = JSON.parse(fs.readFileSync(notificationsFile, 'utf8')); return Array.isArray(value) ? value : []; } catch { return []; }
}
function writeNotifications(items) {
  const temp = notificationsFile + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(items.slice(-1000), null, 2) + '\n', 'utf8');
  fs.renameSync(temp, notificationsFile);
}
function addStatusNotification(event) {
  if (!event.ownerId) return;
  const items = readNotifications();
  items.push({ id: crypto.randomUUID(), ownerId: event.ownerId, eventId: event.id, type: event.type, status: event.status, reviewNote: event.reviewNote || '', createdAt: new Date().toISOString() });
  writeNotifications(items);
}

function clean(value, max = 500) {
  return String(value ?? '').trim().slice(0, max);
}

function newId() {
  return `CP-${Date.now().toString().slice(-7)}-${crypto.randomInt(100, 999)}`;
}

function normalizeNew(payload) {
  if (!payload || typeof payload !== 'object' || !allowedTypes.has(payload.type)) throw new Error('Тип події некоректний.');
  const details = payload.details && typeof payload.details === 'object' && !Array.isArray(payload.details) ? payload.details : {};
  const type = payload.type;
  const initiator = clean(details.fromFaction || details.initiator || details.organization, 100);
  const date = clean(details.eventDate, 20);
  const time = clean(details.eventTime, 10);
  if (!initiator || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new Error('Заповни організацію, дату й час події.');
  const settings = readSettings();
  if (type === 'Захоплення території') {
    const territoryNumber = Number(details.territoryNumber);
    const armorCount = Number(details.armorCount);
    const participants = clean(details.participants, 30);
    const allowedWeapons = new Set(['Heavy Revolver', 'Carbine Rifle', 'Carbine Rifle MK 2', 'Special Carbine', 'Special Carbine MK 2']);
    if (!settings.factions.includes(initiator) || !settings.factions.includes(clean(details.defender, 100)) || !Number.isInteger(territoryNumber) || territoryNumber < 1 || territoryNumber > 100 || !/^(?:[1-9]|1\d|2\d|30)х(?:[1-9]|1\d|2\d|30)$/.test(participants)) throw new Error('Обери ініціатора, захисника, територію та кількість гравців зі списків.');
    if (!Number.isInteger(armorCount) || armorCount < 0 || armorCount > 10 || !settings.weapons.includes(clean(details.weapon, 120))) throw new Error('Обери кількість бронежилетів від 0 до 10 та зброю зі списку.');
  } else if (type === 'Заявки на відкат територій Гетто') {
    const territoryNumber = Number(details.territoryNumber);
    if (!Number.isInteger(territoryNumber) || territoryNumber < 1 || territoryNumber > 100 || !clean(details.contact, 120) || !settings.factions.includes(clean(details.fromFaction, 100)) || !settings.factions.includes(clean(details.toFaction, 100)) || !clean(details.reason, 2000)) {
      throw new Error('Заповни нікнейм, фракції, номер території та причину передачі.');
    }
  } else if (!clean(details.leader, 100) || !clean(details.alliedFaction, 100)) {
    throw new Error('Заповни лідера та союзну фракцію.');
  } else if (!settings.factions.includes(initiator) || (details.alliedFaction !== 'Без союзників' && !settings.factions.includes(clean(details.alliedFaction, 100)))) {
    throw new Error('Обери фракції зі списку налаштувань.');
  }
  const savedDetails = {};
  for (const [key, value] of Object.entries(details)) savedDetails[key] = clean(value, key === 'plan' ? 2000 : 200);
  const place = type === 'Захоплення території' || type === 'Заявки на відкат територій Гетто'
    ? `Територія №${clean(details.territoryNumber, 20)}`
    : type === 'Саботаж дамби' ? 'Дамба'
      : type === 'Перекриття поставок' ? 'Маршрут поставки' : 'Форт Занкудо';
  return {
    id: newId(), type, org: initiator, initiator, ownerId: /^[a-zA-Z0-9-]{8,80}$/.test(clean(payload.ownerId, 80)) ? clean(payload.ownerId, 80) : '',
    defender: type === 'Захоплення території' ? clean(details.defender, 100) : '',
    date, time, people: type === 'Захоплення території' ? clean(details.participants, 30) : '',
    place, territoryNumber: type === 'Захоплення території' || type === 'Заявки на відкат територій Гетто' ? clean(details.territoryNumber, 20) : '',
    details: savedDetails, desc: clean(details.plan, 2000), status: type === 'Заявки на відкат територій Гетто' ? 'pending' : '', reviewNote: '', transferred: false, submittedAt: new Date().toISOString()
  };
}

function normalizeImported(event) {
  if (!event || typeof event !== 'object' || !allowedTypes.has(event.type)) return null;
  const details = event.details && typeof event.details === 'object' && !Array.isArray(event.details) ? event.details : {};
  const id = clean(event.id, 50) || newId();
  const org = clean(event.initiator || event.org || details.initiator || details.organization, 100);
  const savedDetails = {};
  for (const [key, value] of Object.entries(details)) savedDetails[clean(key, 50)] = clean(value, key === 'plan' ? 2000 : 200);
  return {
    id, type: event.type, org, initiator: org, ownerId: /^[a-zA-Z0-9-]{8,80}$/.test(clean(event.ownerId, 80)) ? clean(event.ownerId, 80) : '',
    defender: clean(event.defender || details.defender, 100),
    date: clean(event.date || details.eventDate, 20), time: clean(event.time || details.eventTime, 10),
    people: clean(event.people || details.participants, 30), place: clean(event.place, 100),
    territoryNumber: clean(event.territoryNumber || details.territoryNumber, 20),
    details: savedDetails, desc: clean(event.desc || details.plan, 2000),
    status: event.type === 'Заявки на відкат територій Гетто' && ['pending', 'approved', 'rejected'].includes(event.status) ? event.status : event.type === 'Заявки на відкат територій Гетто' ? 'pending' : '',
    reviewNote: event.type === 'Заявки на відкат територій Гетто' ? clean(event.reviewNote, 500) : '',
    transferred: event.type === 'Заявки на відкат територій Гетто' && event.transferred === true,
    submittedAt: clean(event.submittedAt, 40) || new Date().toISOString()
  };
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store', ...extraHeaders });
  res.end(body);
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const index = part.indexOf('=');
    return index < 0 ? [part, ''] : [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
  }));
}

function getAdminSession(req) {
  const token = parseCookies(req.headers.cookie).crime_admin;
  const session = sessions.get(token);
  if (!token || !session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return null;
  }
  session.expiresAt = Date.now() + sessionDuration;
  return session;
}

function getAdmin(req) {
  return Boolean(getAdminSession(req));
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  return !origin || new URL(origin).host === req.headers.host;
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error('Запит завеликий.');
  }
  return body ? JSON.parse(body) : {};
}

function mime(file) {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.js') || file.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  return 'application/octet-stream';
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'GET' && url.pathname === '/api/events') return sendJson(res, 200, readEvents());
    if (req.method === 'GET' && url.pathname === '/api/settings') return sendJson(res, 200, readSettings());
    if (req.method === 'GET' && url.pathname === '/api/curator-info') return sendJson(res, 200, readCuratorInfo());
    if (req.method === 'GET' && url.pathname === '/api/leader-tasks') {
      const session = getAdminSession(req);
      if (!session || !['chief', 'headadmin', 'curator', 'leader'].includes(session.role)) return sendJson(res, 401, { error: 'Увійди в лідерський або адміністративний акаунт.' });
      const tasks = readLeaderTasks();
      if (session.role === 'leader') return sendJson(res, 200, tasks.filter(item => item.faction === session.faction));
      const selectedFaction = clean(url.searchParams.get('faction'), 80);
      return sendJson(res, 200, selectedFaction ? tasks.filter(item => item.faction === selectedFaction) : tasks);
    }
    if (req.method === 'GET' && url.pathname === '/api/funds-reports') {
      const session = getAdminSession(req);
      if (!session || !['chief', 'headadmin', 'curator', 'leader'].includes(session.role)) return sendJson(res, 401, { error: 'Для перегляду журналу увійди як ГК, куратор або лідер.' });
      const reports = readFundsReports();
      const withdrawals = reports.filter(item => item.kind === 'treasury-withdrawal');
      if (session.role === 'leader') return sendJson(res, 200, withdrawals.filter(item => item.faction === session.faction));
      const selectedFaction = clean(url.searchParams.get('faction'), 80);
      return sendJson(res, 200, selectedFaction ? withdrawals.filter(item => item.faction === selectedFaction) : withdrawals);
    }
    if (req.method === 'GET' && url.pathname === '/api/notifications') {
      const ownerId = clean(url.searchParams.get('ownerId'), 80);
      if (!/^[a-zA-Z0-9-]{8,80}$/.test(ownerId)) return sendJson(res, 200, []);
      return sendJson(res, 200, readNotifications().filter(item => item.ownerId === ownerId).slice(-50).reverse());
    }
    if (url.pathname.startsWith('/api/')) {
      if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Cross-origin request rejected.' });
      if (req.method === 'POST' && url.pathname === '/api/analytics/visit') {
        const cookies = parseCookies(req.headers.cookie);
        let visitorId = /^[a-f0-9]{32}$/.test(cookies.crime_visitor || '') ? cookies.crime_visitor : '';
        if (!visitorId) visitorId = crypto.randomBytes(16).toString('hex');
        const stats = readAnalytics(), day = new Date().toISOString().slice(0, 10), now = new Date().toISOString();
        const visitor = stats.visitors[visitorId] || { firstSeen: now, visits: 0 };
        visitor.visits += 1; visitor.lastSeen = now; stats.visitors[visitorId] = visitor; stats.pageViews += 1;
        if (!stats.daily[day]) stats.daily[day] = { visits: 0, uniqueVisitorIds: [], logins: 0 };
        stats.daily[day].visits += 1;
        if (!stats.daily[day].uniqueVisitorIds.includes(visitorId)) stats.daily[day].uniqueVisitorIds.push(visitorId);
        writeAnalytics(stats);
        const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
        return sendJson(res, 200, { recorded: true }, { 'set-cookie': `crime_visitor=${visitorId}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${secure}` });
      }
      if (req.method === 'POST' && url.pathname === '/api/events') {
        const event = normalizeNew(await readBody(req));
        const events = readEvents();
        events.unshift(event);
        writeEvents(events);
        return sendJson(res, 201, event);
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/session') { const session = getAdminSession(req); return sendJson(res, 200, { authenticated: Boolean(session), username: session?.username || '', role: session?.role || '', faction: session?.faction || '' }); }
      if (req.method === 'POST' && url.pathname === '/api/admin/login') {
        const body = await readBody(req);
        const account = adminAccounts.find(item => item.username === String(body.username || ''));
        if (!account) return sendJson(res, 401, { error: 'Неправильний логін або пароль.' });
        const given = crypto.scryptSync(String(body.password || ''), account.salt, 64);
        if (!crypto.timingSafeEqual(given, account.passwordHash)) return sendJson(res, 401, { error: 'Неправильний логін або пароль.' });
        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, { expiresAt: Date.now() + sessionDuration, username: account.username, role: account.role, faction: account.faction || '' });
        recordAnalyticsLogin(account.username, account.role);
        const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
        return sendJson(res, 200, { authenticated: true, username: account.username, role: account.role, faction: account.faction || '' }, { 'set-cookie': `crime_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}` });
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/logout') {
        const token = parseCookies(req.headers.cookie).crime_admin;
        if (token) sessions.delete(token);
        return sendJson(res, 200, { authenticated: false }, { 'set-cookie': 'crime_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      }
      const adminSession = getAdminSession(req);
      if (!adminSession) return sendJson(res, 401, { error: 'Потрібен адмін-вхід.' });
      if (req.method === 'GET' && url.pathname === '/api/admin/analytics') {
        if (!['chief', 'headadmin', 'curator'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Статистика доступна лише адміністрації.' });
        const stats = readAnalytics(), today = new Date(), daily = [];
        for (let offset = 13; offset >= 0; offset--) {
          const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - offset)).toISOString().slice(0, 10);
          const item = stats.daily[date] || { visits: 0, uniqueVisitorIds: [], logins: 0 };
          daily.push({ date, visits: Number(item.visits) || 0, uniqueVisitors: Array.isArray(item.uniqueVisitorIds) ? item.uniqueVisitorIds.length : 0, logins: Number(item.logins) || 0 });
        }
        const events = readEvents(), eventCounts = Object.fromEntries([...new Set(events.map(item => item.type))].map(type => [type, events.filter(item => item.type === type).length]));
        return sendJson(res, 200, { pageViews: stats.pageViews, uniqueVisitors: Object.keys(stats.visitors).length, logins: stats.logins, uniqueAdminAccounts: Object.keys(stats.accounts).length, loginRoles: stats.loginRoles, daily, applications: { total: events.length, byType: eventCounts } });
      }
      if (req.method === 'PATCH' && url.pathname.startsWith('/api/leaders/') && url.pathname.endsWith('/points')) {
        if (!['chief', 'headadmin', 'curator'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Бали може змінювати лише адміністрація.' });
        const faction = decodeURIComponent(url.pathname.slice('/api/leaders/'.length, -'/points'.length));
        const body = await readBody(req), points = Number(body.points);
        if (!Number.isFinite(points) || points < -99999 || points > 99999) return sendJson(res, 400, { error: 'Вкажи коректну кількість балів.' });
        try { const leader = setLeaderPoints(faction, points); return sendJson(res, 200, leader); } catch (error) { return sendJson(res, 404, { error: clean(error.message, 200) }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/leader-tasks') {
        if (!['chief', 'headadmin', 'curator'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Тижневі завдання може призначати лише адміністрація.' });
        const body = await readBody(req), title = clean(body.title, 160), description = clean(body.description, 1000), faction = clean(body.faction, 80), points = Number(body.points), weekStart = clean(body.weekStart, 10), dueDate = clean(body.dueDate, 10);
        if (!title || !readSettings().factions.includes(faction) || !Number.isInteger(points) || points < 1 || points > 1000 || !/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate < weekStart) return sendJson(res, 400, { error: 'Перевір назву, фракцію, бали й дати завдання.' });
        const tasks = readLeaderTasks();
        const task = { id: crypto.randomUUID(), title, description, faction, points, weekStart, dueDate, status: 'assigned', createdBy: adminSession.username, createdAt: new Date().toISOString(), completedBy: '', completedAt: '', completionNote: '' };
        tasks.unshift(task); writeLeaderTasks(tasks);
        return sendJson(res, 201, task);
      }
      if ((req.method === 'PUT' || req.method === 'DELETE') && url.pathname.startsWith('/api/leader-tasks/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/leader-tasks/'.length));
        const tasks = readLeaderTasks(), index = tasks.findIndex(item => item.id === id);
        if (index < 0) return sendJson(res, 404, { error: 'Завдання не знайдено.' });
        const task = tasks[index], completed = task.status === 'completed';
        if (completed && !['chief', 'headadmin'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Виконане завдання може змінити або видалити лише ГК.' });
        if (!completed && !['chief', 'headadmin', 'curator'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Редагувати завдання може лише адміністрація.' });
        if (req.method === 'DELETE') {
          if (completed) setLeaderPoints(task.faction, (readSettings().leaders.find(item => item.faction === task.faction)?.points || 0) - task.points);
          tasks.splice(index, 1); writeLeaderTasks(tasks);
          return sendJson(res, 200, { deleted: true, id });
        }
        const body = await readBody(req), title = clean(body.title, 160), description = clean(body.description, 1000), faction = clean(body.faction, 80), points = Number(body.points), weekStart = clean(body.weekStart, 10), dueDate = clean(body.dueDate, 10);
        if (!title || !readSettings().factions.includes(faction) || !Number.isInteger(points) || points < 1 || points > 1000 || !/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate < weekStart) return sendJson(res, 400, { error: 'Перевір назву, фракцію, бали й дати завдання.' });
        if (completed && faction !== task.faction) return sendJson(res, 400, { error: 'У виконаному завданні не можна змінити фракцію.' });
        if (completed && points !== task.points) setLeaderPoints(task.faction, (readSettings().leaders.find(item => item.faction === task.faction)?.points || 0) + points - task.points);
        Object.assign(task, { title, description, faction, points, weekStart, dueDate, updatedBy: adminSession.username, updatedAt: new Date().toISOString() });
        writeLeaderTasks(tasks);
        return sendJson(res, 200, task);
      }
      if (req.method === 'POST' && url.pathname === '/api/curator-info/announcements') {
        if (!['chief', 'headadmin', 'curator'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Оголошення можуть публікувати лише ГК і куратори.' });
        const body = await readBody(req);
        const title = clean(body.title, 160), text = clean(body.text, 4000);
        if (!title || !text) return sendJson(res, 400, { error: 'Вкажи заголовок і текст оголошення.' });
        const info = readCuratorInfo();
        const item = { id: crypto.randomUUID(), title, text, author: adminSession.username, createdAt: new Date().toISOString() };
        info.announcements.unshift(item);
        writeCuratorInfo(info);
        return sendJson(res, 201, item);
      }
      if (req.method === 'POST' && url.pathname === '/api/curator-info/territories') {
        if (!['chief', 'headadmin', 'curator'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Відкачені території можуть додавати лише ГК і куратори.' });
        const body = await readBody(req);
        const territoryNumber = Number(body.territoryNumber), faction = clean(body.faction, 80), date = clean(body.date, 10), note = clean(body.note, 1000);
        if (!Number.isInteger(territoryNumber) || territoryNumber < 1 || territoryNumber > 100 || !readSettings().factions.includes(faction) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return sendJson(res, 400, { error: 'Перевір номер території, фракцію та дату.' });
        const info = readCuratorInfo();
        const item = { id: crypto.randomUUID(), territoryNumber, faction, date, note, author: adminSession.username, createdAt: new Date().toISOString() };
        info.territories.unshift(item);
        writeCuratorInfo(info);
        return sendJson(res, 201, item);
      }
      if (req.method === 'DELETE' && url.pathname.startsWith('/api/curator-info/')) {
        if (!['chief', 'headadmin', 'curator'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Видаляти ці записи можуть лише ГК і куратори.' });
        const parts = url.pathname.split('/').filter(Boolean);
        const group = parts.at(-2), id = parts.at(-1);
        if (!['announcements', 'territories'].includes(group)) return sendJson(res, 404, { error: 'Запис не знайдено.' });
        const info = readCuratorInfo(), list = info[group], next = list.filter(item => item.id !== id);
        if (next.length === list.length) return sendJson(res, 404, { error: 'Запис не знайдено.' });
        info[group] = next;
        writeCuratorInfo(info);
        return sendJson(res, 200, info);
      }
      if (req.method === 'POST' && url.pathname === '/api/funds-reports') {
        if (adminSession.role !== 'leader' || !adminSession.faction) return sendJson(res, 403, { error: 'Звіт може подати лише лідер із призначеною фракцією.' });
        const body = await readBody(req);
        const nickname = clean(body.nickname, 120), staticId = clean(body.staticId, 40), reason = clean(body.reason, 2000), date = clean(body.date, 10), amount = Number(body.amount);
        if (!nickname || !staticId || !reason || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || amount <= 0) return sendJson(res, 400, { error: 'Заповни нікнейм, Static ID, суму, причину та дату.' });
        const reports = readFundsReports();
        const report = { id: `FR-${Date.now().toString().slice(-8)}-${crypto.randomInt(100, 999)}`, kind: 'treasury-withdrawal', faction: adminSession.faction, submittedBy: adminSession.username, nickname, staticId, amount, reason, date, submittedAt: new Date().toISOString() };
        reports.unshift(report);
        writeFundsReports(reports);
        return sendJson(res, 201, report);
      }
      const leaderEdit = req.method === 'PATCH' && url.pathname.startsWith('/api/events/') && url.pathname.endsWith('/edit');
      const leaderTaskComplete = req.method === 'PATCH' && url.pathname.startsWith('/api/leader-tasks/') && url.pathname.endsWith('/complete');
      if (!['chief', 'headadmin', 'curator'].includes(adminSession.role) && !((leaderEdit || leaderTaskComplete) && adminSession.role === 'leader')) return sendJson(res, 403, { error: 'Ця дія недоступна для лідерського доступу.' });
      const chiefOnly = (req.method === 'POST' && url.pathname === '/api/admin/import') || (req.method === 'PUT' && url.pathname === '/api/admin/settings') || (req.method === 'PATCH' && url.pathname.startsWith('/api/events/') && url.pathname.endsWith('/transfer')) || (req.method === 'DELETE' && url.pathname.startsWith('/api/events/'));
      if (chiefOnly && !['chief', 'headadmin'].includes(adminSession.role)) return sendJson(res, 403, { error: 'Ця дія доступна лише головному куратору CRIME.' });
      if (req.method === 'POST' && url.pathname === '/api/admin/import') {
        const body = await readBody(req);
        const events = readEvents();
        const known = new Set(events.map(event => event.id));
        let imported = 0;
        for (const item of (Array.isArray(body.events) ? body.events : []).slice(0, 1000)) {
          const normalized = normalizeImported(item);
          if (normalized && !known.has(normalized.id)) { events.push(normalized); known.add(normalized.id); imported++; }
        }
        writeEvents(events);
        return sendJson(res, 200, { events, imported });
      }
      if (req.method === 'PUT' && url.pathname === '/api/admin/settings') {
        const settings = writeSettings(await readBody(req));
        return sendJson(res, 200, settings);
      }
      if (req.method === 'PATCH' && url.pathname.startsWith('/api/events/') && url.pathname.endsWith('/status')) {
        const id = decodeURIComponent(url.pathname.slice('/api/events/'.length, -'/status'.length));
        const body = await readBody(req);
        const { status } = body;
        if (!['pending', 'approved', 'rejected'].includes(status)) return sendJson(res, 400, { error: 'Некоректний статус заявки.' });
        if (status === 'rejected' && !clean(body.reviewNote, 500)) return sendJson(res, 400, { error: 'Для відмови вкажи причину.' });
        const events = readEvents();
        const event = events.find(item => item.id === id);
        if (!event || event.type !== 'Заявки на відкат територій Гетто') return sendJson(res, 404, { error: 'Заявку на відкат не знайдено.' });
        const previousStatus = event.status || 'pending';
        event.status = status;
        event.reviewNote = status === 'rejected' ? clean(body.reviewNote, 500) : '';
        writeEvents(events);
        syncRecoveredTerritory(event, adminSession.username);
        if (previousStatus !== status) addStatusNotification(event);
        return sendJson(res, 200, event);
      }
      if (leaderEdit) {
        const id = decodeURIComponent(url.pathname.slice('/api/events/'.length, -'/edit'.length));
        const events = readEvents();
        const event = events.find(item => item.id === id);
        if (!event) return sendJson(res, 404, { error: 'Заявку не знайдено.' });
        const ownerFaction = clean(event.initiator || event.org || event.details?.fromFaction, 100);
        if (adminSession.role !== 'leader' || ownerFaction !== adminSession.faction) return sendJson(res, 403, { error: 'Можна редагувати лише заявки своєї фракції.' });
        const body = await readBody(req);
        const updated = normalizeNew({ type: event.type, details: body.details, ownerId: event.ownerId });
        if (updated.initiator !== adminSession.faction) return sendJson(res, 403, { error: 'Фракцію ініціатора змінювати не можна.' });
        Object.assign(event, updated, { id: event.id, submittedAt: event.submittedAt, ownerId: event.ownerId, status: event.status, reviewNote: event.reviewNote, transferred: event.transferred });
        writeEvents(events);
        syncRecoveredTerritory(event, adminSession.username);
        return sendJson(res, 200, event);
      }
      if (leaderTaskComplete) {
        if (adminSession.role !== 'leader') return sendJson(res, 403, { error: 'Відмічати виконання може лише лідер.' });
        const id = decodeURIComponent(url.pathname.slice('/api/leader-tasks/'.length, -'/complete'.length));
        const tasks = readLeaderTasks(), task = tasks.find(item => item.id === id);
        if (!task) return sendJson(res, 404, { error: 'Завдання не знайдено.' });
        if (task.faction !== adminSession.faction) return sendJson(res, 403, { error: 'Можна звітувати лише за завдання своєї фракції.' });
        if (task.status !== 'completed') {
          const body = await readBody(req);
          task.status = 'completed'; task.completedBy = adminSession.username; task.completedAt = new Date().toISOString(); task.completionNote = clean(body.note, 2000);
          setLeaderPoints(task.faction, (readSettings().leaders.find(item => item.faction === task.faction)?.points || 0) + task.points);
          writeLeaderTasks(tasks);
        }
        return sendJson(res, 200, task);
      }
      if (req.method === 'PATCH' && url.pathname.startsWith('/api/events/') && url.pathname.endsWith('/transfer')) {
        const id = decodeURIComponent(url.pathname.slice('/api/events/'.length, -'/transfer'.length));
        const body = await readBody(req);
        const events = readEvents();
        const event = events.find(item => item.id === id);
        if (!event || event.type !== 'Заявки на відкат територій Гетто') return sendJson(res, 404, { error: 'Заявку на відкат не знайдено.' });
        if (body.transferred === true && event.status !== 'approved') return sendJson(res, 400, { error: 'Спочатку схвали заявку.' });
        event.transferred = body.transferred === true;
        writeEvents(events);
        syncRecoveredTerritory(event, adminSession.username);
        return sendJson(res, 200, event);
      }
      if (req.method === 'DELETE' && url.pathname.startsWith('/api/events/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/events/'.length));
        const events = readEvents();
        const removed = events.find(event => event.id === id);
        const next = events.filter(event => event.id !== id);
        if (next.length === events.length) return sendJson(res, 404, { error: 'Заявку не знайдено.' });
        writeEvents(next);
        if (removed?.type === 'Заявки на відкат територій Гетто') syncRecoveredTerritory({ ...removed, status: 'deleted', transferred: false });
        return sendJson(res, 200, { events: next });
      }
      return sendJson(res, 404, { error: 'API endpoint not found.' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed.' });
    const requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.resolve(root, `.${requested}`);
    if (!file.startsWith(`${root}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return sendJson(res, 404, { error: 'Not found.' });
    const content = fs.readFileSync(file);
    res.writeHead(200, { 'content-type': mime(file), 'content-length': content.length, 'cache-control': file.endsWith('index.html') ? 'no-store' : 'public, max-age=3600' });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch (error) {
    sendJson(res, 400, { error: error instanceof SyntaxError ? 'Некоректні дані запиту.' : clean(error.message, 300) });
  }
});

server.listen(port, host, () => console.log(`CRIME Panel server: http://${host}:${port} (${adminAccounts.length} admin account(s))`));

