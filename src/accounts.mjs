import { allocateId, clean, dateToday, requireValue, splitAmount } from './domain.mjs';

export const accountActions = new Set([
  'login', 'register', 'reset', 'logout', 'profile', 'password', 'recovery',
]);

const sessionLifetime = 30 * 24 * 60 * 60 * 1000;
const passwordAlgorithm = 'pbkdf2-sha256';
const passwordIterations = 100_000;
const legacyPasswordIterations = 300_000;
const encoder = new TextEncoder();

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomHex(length) {
  return hex(crypto.getRandomValues(new Uint8Array(length)));
}

async function derivePassword(password, salt, iterations = passwordIterations) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = Uint8Array.from(salt.match(/../g), (byte) => Number.parseInt(byte, 16));
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations,
  }, key, 256);
  return hex(new Uint8Array(bits));
}

async function passwordHash(password) {
  const salt = randomHex(16);
  return `${passwordAlgorithm}:${passwordIterations}:${salt}:${await derivePassword(password, salt)}`;
}

async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || [...password].length > 128 || typeof encoded !== 'string') return false;
  const fields = encoded.split(':');
  let salt, digest, iterations;
  if (fields.length === 2) {
    [salt, digest] = fields;
    iterations = legacyPasswordIterations;
  } else {
    const [algorithm, count] = fields;
    if (fields.length !== 4 || algorithm !== passwordAlgorithm || Number(count) !== passwordIterations) return false;
    [salt, digest] = fields.slice(2);
    iterations = passwordIterations;
  }
  if (!/^[0-9a-f]{32}$/.test(salt) || !/^[0-9a-f]{64}$/.test(digest)) return false;
  const actual = await derivePassword(password, salt, iterations);
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual.charCodeAt(index) ^ digest.charCodeAt(index);
  }
  return difference === 0;
}

function validPassword(password) {
  const length = typeof password === 'string' ? [...password].length : 0;
  requireValue(length >= 8 && length <= 128, 'La contraseña debe tener entre 8 y 128 caracteres.');
  return password;
}

function emailValue(value) {
  const email = clean(value, 'el correo electrónico', 160).toLowerCase();
  requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Introduce un correo electrónico válido.');
  return email;
}

function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export async function createDemoDatabase() {
  const db = { nextIds: {}, users: [], flats: [], members: [], tasks: [], expenses: [], payments: [], shopping: [], sessions: [] };
  const flatId = allocateId(db, 'flats');
  db.flats.push({ id: flatId, address: 'Calle Mayor, 12, 2º A', city: 'Madrid', postal: '28013', code: 'ROOMITY' });

  const password = await passwordHash('Roomity2026');
  for (const [name, email] of [
    ['Alejandro', 'alejandro@example.com'], ['Marta', 'marta@example.com'], ['Pablo', 'pablo@example.com'],
  ]) {
    const id = allocateId(db, 'users');
    db.users.push({ id, name, email, phone: '', password, recovery: '', active_flat: flatId });
    db.members.push({ flat_id: flatId, user_id: id });
  }

  const members = db.users.map(({ id }) => id);
  const today = dateToday();
  for (const [name, assignee, due, category] of [
    ['Limpiar el baño', members[0], today, 'Baño'],
    ['Limpiar la cocina', members[1], shiftDate(today, 3), 'Cocina'],
  ]) {
    db.tasks.push({
      id: allocateId(db, 'tasks'), flat_id: flatId, name, assignee, due, category, description: '', status: 'Por hacer',
    });
  }
  for (const [name, assignee, category, daysAgo] of [
    ['Bajar la basura', members[0], 'Otros', 0],
    ['Recoger el salón', members[1], 'Salón', 1],
  ]) {
    const day = shiftDate(today, -daysAgo);
    db.tasks.push({
      id: allocateId(db, 'tasks'), flat_id: flatId, name, assignee, due: day, category,
      description: '', status: 'Completado', completedOn: day,
    });
  }
  for (const [concept, amount, payer, daysAgo] of [
    ['Utensilios varios', 3799, members[1], 7],
    ['Productos de limpieza', 1500, members[0], 4],
    ['Compra semanal', 3000, members[1], 0],
  ]) {
    db.expenses.push({
      id: allocateId(db, 'expenses'), flat_id: flatId, concept, amount, payer, day: shiftDate(today, -daysAgo),
      status: 'Por hacer', shares: splitAmount(amount, members),
    });
  }
  for (const name of ['Detergente', 'Papel', 'Lavavajillas']) {
    db.shopping.push({ id: allocateId(db, 'shopping'), flat_id: flatId, name, done: 0 });
  }
  return db;
}

export function getUser(db, token) {
  if (!token) return null;
  const now = Date.now();
  const session = db.sessions.find(({ token: stored, created }) => stored === token && Date.parse(created) > now - sessionLifetime);
  return session ? db.users.find(({ id }) => id === session.user_id) ?? null : null;
}

async function startSession(db, token, name, data) {
  const email = emailValue(data.email);
  let user = db.users.find((account) => account.email === email);
  const extras = {};

  if (name === 'login') {
    requireValue(user && await verifyPassword(data.password, user.password), 'Correo o contraseña incorrectos.');
  } else if (name === 'register') {
    requireValue(!user, 'Ya existe una cuenta con ese correo.');
    const password = validPassword(data.password);
    const phone = clean(data.phone, 'el número de teléfono', 30);
    requireValue(/^[+\d ()-]{6,30}$/.test(phone), 'Introduce un número de teléfono válido.');
    const accountName = clean(data.name, 'el nombre');
    extras.recovery = randomHex(8).toUpperCase();
    const [passwordDigest, recoveryDigest] = await Promise.all([passwordHash(password), passwordHash(extras.recovery)]);
    user = {
      id: allocateId(db, 'users'), name: accountName, email, phone,
      password: passwordDigest, recovery: recoveryDigest, active_flat: null,
    };
    db.users.push(user);
  } else {
    const code = String(data.code ?? '').trim().toUpperCase();
    requireValue(user && await verifyPassword(code, user.recovery), 'Correo o código de recuperación incorrectos.');
    const password = validPassword(data.password);
    extras.recovery = randomHex(8).toUpperCase();
    const [passwordDigest, recoveryDigest] = await Promise.all([passwordHash(password), passwordHash(extras.recovery)]);
    Object.assign(user, { password: passwordDigest, recovery: recoveryDigest });
    db.sessions = db.sessions.filter((session) => session.user_id !== user.id);
  }

  const cookie = randomHex(32);
  const now = Date.now();
  db.sessions = db.sessions.filter((session) => session.token !== token && Date.parse(session.created) > now - sessionLifetime);
  db.sessions.push({ token: cookie, user_id: user.id, created: new Date(now).toISOString() });
  return { user, extras, cookie };
}

export async function applyAccountAction(db, user, token, name, data) {
  if (name === 'login' || name === 'register' || name === 'reset') return startSession(db, token, name, data);
  if (name === 'logout') {
    db.sessions = db.sessions.filter((session) => session.token !== token);
    return { user: null, extras: {}, cookie: '' };
  }

  requireValue(user, 'Inicia sesión para continuar.');
  const extras = {};
  if (name === 'profile') {
    const email = emailValue(data.email);
    requireValue(!db.users.some((account) => account.email === email && account.id !== user.id), 'Ese correo ya está registrado.');
    requireValue(data.phone === undefined || typeof data.phone === 'string', 'Introduce un teléfono válido.');
    const phone = (data.phone ?? '').trim();
    requireValue(!phone || /^[+\d ()-]{6,30}$/.test(phone), 'Introduce un teléfono válido.');
    Object.assign(user, { name: clean(data.name, 'el nombre'), email, phone });
  } else {
    requireValue(await verifyPassword(data.current, user.password), 'La contraseña actual no es correcta.');
    if (name === 'password') {
      user.password = await passwordHash(validPassword(data.password));
    } else {
      extras.recovery = randomHex(8).toUpperCase();
      user.recovery = await passwordHash(extras.recovery);
    }
  }
  return { user, extras };
}
