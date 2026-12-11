import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const currentLegacyName = 'roomity.db';
const earlierLegacyName = 'roomity.sqlite';
const entityTables = ['users', 'flats', 'tasks', 'expenses', 'payments', 'shopping'];
const schema = `CREATE TABLE IF NOT EXISTS roomity_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  payload TEXT NOT NULL
)`;

function d1(database) {
  function bind(statement, values) {
    return {
      bind: (...bindings) => bind(statement, bindings),
      async first(column) {
        const row = statement.get(...values);
        return (column === undefined ? row : row?.[column]) ?? null;
      },
      async run() {
        const { changes } = statement.run(...values);
        return { success: true, meta: { changes } };
      },
    };
  }
  return { prepare: sql => bind(database.prepare(sql), []) };
}

function fileInfo(path, stat = Deno.statSync) {
  try {
    return stat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  }
}

function legacyPayload(path, read) {
  const file = fileInfo(path);
  if (!file || (file.isFile && file.size === 0)) return null;

  let source;
  try {
    source = new DatabaseSync(path, { readOnly: true });
    source.exec('PRAGMA busy_timeout = 10000');
    source.exec('BEGIN');
    return read(source);
  } catch (error) {
    throw new Error('No se pudieron leer los datos de la instalación anterior de ROOMITY.', { cause: error });
  } finally {
    source?.close();
  }
}

function relationalPayload(source) {
  const readAll = sql => source.prepare(sql).all();
  const users = readAll('SELECT id, name, email, phone, password, recovery, active_flat FROM users ORDER BY id');
  if (users.length === 0) return null;

  const shares = new Map();
  for (const { expense_id, user_id, amount } of readAll('SELECT expense_id, user_id, amount FROM shares ORDER BY user_id')) {
    if (!shares.has(expense_id)) shares.set(expense_id, []);
    shares.get(expense_id).push({ user_id, amount });
  }

  const state = {
    nextIds: {},
    users,
    flats: readAll('SELECT id, address, city, postal, code FROM flats ORDER BY id'),
    members: readAll('SELECT flat_id, user_id FROM members ORDER BY flat_id, user_id'),
    tasks: readAll('SELECT id, flat_id, name, assignee, due, category, description, status FROM tasks ORDER BY id'),
    expenses: readAll('SELECT id, flat_id, concept, amount, payer, day, status FROM expenses ORDER BY id')
      .map(expense => ({ ...expense, shares: shares.get(expense.id) ?? [] })),
    payments: readAll('SELECT id, flat_id, sender, receiver, amount, day FROM payments ORDER BY id'),
    shopping: readAll('SELECT id, flat_id, name, done FROM shopping ORDER BY id'),
    sessions: readAll(`SELECT token, user_id, COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', created), created) AS created
      FROM sessions ORDER BY rowid`),
  };

  const hasSequence = source.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_sequence'").get();
  const sequences = hasSequence ? readAll('SELECT name, seq FROM sqlite_sequence') : [];
  const highWater = new Map(sequences.map(({ name, seq }) => [name, seq]));
  for (const table of entityTables) {
    state.nextIds[table] = Math.max(highWater.get(table) ?? 0, state[table].at(-1)?.id ?? 0);
  }

  return JSON.stringify(state);
}

function snapshotPayload(source) {
  const row = source.prepare('SELECT payload FROM roomity_state WHERE id = 1').get();
  if (!row) return null;
  const state = JSON.parse(row.payload);
  const tables = [...entityTables, 'members', 'sessions'];
  if (!state?.nextIds || typeof state.nextIds !== 'object' || Array.isArray(state.nextIds)
    || !tables.every(table => Array.isArray(state[table]))) {
    throw new Error('Formato de datos desconocido.');
  }
  return state.users.length ? row.payload : null;
}

function initialize(database, directory) {
  database.exec('PRAGMA busy_timeout = 10000');
  database.exec('BEGIN IMMEDIATE');
  try {
    database.exec(schema);
    const initialized = database.prepare('SELECT 1 FROM roomity_state WHERE id = 1').get();
    if (!initialized) {
      const payload = legacyPayload(join(directory, currentLegacyName), relationalPayload)
        ?? legacyPayload(join(directory, earlierLegacyName), snapshotPayload);
      if (payload !== null) {
        database.prepare('INSERT INTO roomity_state (id, revision, payload) VALUES (1, 0, ?)').run(payload);
      }
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function openStorage(dataDirectory, { filename = 'roomity-E3.sqlite' } = {}) {
  if (!filename || /[\\/]|[ .]$/.test(filename)
    || [currentLegacyName, earlierLegacyName].includes(filename.toLowerCase())) {
    throw new Error('El nuevo archivo de datos de ROOMITY necesita un nombre distinto al de la versión anterior.');
  }

  Deno.mkdirSync(dataDirectory, { recursive: true });
  const path = join(dataDirectory, filename);
  if (fileInfo(path, Deno.lstatSync)?.isSymlink) {
    throw new Error('El archivo de datos de ROOMITY debe ser un archivo local.');
  }
  const database = new DatabaseSync(path);
  try {
    initialize(database, dataDirectory);
    return { database, DB: d1(database) };
  } catch (error) {
    database.close();
    throw error;
  }
}
