import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStorage } from '../src/storage.mjs';

const select = 'SELECT revision, payload FROM roomity_state WHERE id = 1';
const schema = 'CREATE TABLE roomity_state (id INTEGER PRIMARY KEY, revision INTEGER, payload TEXT)';

function fixture(run) {
  return async () => {
    const directory = Deno.makeTempDirSync({ prefix: 'roomity-storage-' });
    try {
      await run(directory);
    } finally {
      Deno.removeSync(directory, { recursive: true });
    }
  };
}

function writeSnapshot(directory, state) {
  const path = join(directory, 'roomity.sqlite');
  const database = new DatabaseSync(path);
  try {
    database.exec(schema);
    database.prepare('INSERT INTO roomity_state VALUES (1, 23, ?)').run(JSON.stringify(state));
  } finally {
    database.close();
  }
  return path;
}

const earlierState = {
  nextIds: { users: 8, tasks: 9, ledger: 20 },
  users: [{ id: 8, name: 'Laura' }],
  flats: [], members: [], shopping: [], sessions: [],
  tasks: [{ id: 9, completedOn: '2026-12-01', shoppingReminder: true }],
  expenses: [{ id: 4, ledgerOrder: 19 }],
  payments: [{ id: 3, expense_id: 4, ledgerOrder: 20, simulated: true }],
};

Deno.test('migrates relational Windows data and retains it when reopened', fixture(async directory => {
  writeSnapshot(directory, earlierState);
  const legacyPath = join(directory, 'roomity.db');
  const old = new DatabaseSync(legacyPath);
  try {
    old.exec(`
      CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT, name, email, phone, password, recovery, active_flat);
      CREATE TABLE flats(id INTEGER PRIMARY KEY AUTOINCREMENT, address, city, postal, code);
      CREATE TABLE members(flat_id, user_id);
      CREATE TABLE tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, flat_id, name, assignee, due, category, description, status);
      CREATE TABLE expenses(id INTEGER PRIMARY KEY AUTOINCREMENT, flat_id, concept, amount, payer, day, status);
      CREATE TABLE shares(expense_id, user_id, amount);
      CREATE TABLE payments(id INTEGER PRIMARY KEY AUTOINCREMENT, flat_id, sender, receiver, amount, day);
      CREATE TABLE shopping(id INTEGER PRIMARY KEY AUTOINCREMENT, flat_id, name, done);
      CREATE TABLE sessions(token, user_id, created);
      INSERT INTO users VALUES (1,'Ana','ana@example.com','','preserve-password','preserve-recovery',2),
        (3,'Pablo','pablo@example.com','','p','r',2);
      INSERT INTO flats VALUES (2,'Calle Mayor','Madrid','28001','CASA');
      INSERT INTO members VALUES (2,1), (2,3);
      INSERT INTO tasks VALUES (12,2,'Limpiar',1,'2026-12-04','Baño','','Completado');
      INSERT INTO expenses VALUES (5,2,'Compra',101,1,'2026-12-04','Por hacer');
      INSERT INTO shares VALUES (5,3,51), (5,1,50);
      INSERT INTO payments VALUES (6,2,3,1,51,'2026-12-05');
      INSERT INTO shopping VALUES (4,2,'Café',1), (31,2,'Limones',0);
      DELETE FROM shopping WHERE id = 31;
      INSERT INTO sessions VALUES ('token',1,'2026-12-04 18:25:00.123');
    `);
  } finally {
    old.close();
  }
  const oldBytes = Deno.readFileSync(legacyPath);

  const storage = openStorage(directory);
  try {
    const snapshot = await storage.DB.prepare(select).first();
    const migrated = JSON.parse(snapshot.payload);
    assert.equal(snapshot.revision, 0);
    assert.equal(migrated.users[0].password, 'preserve-password');
    assert.equal(migrated.users[0].recovery, 'preserve-recovery');
    assert.equal(migrated.users[0].active_flat, 2);
    assert.deepEqual(migrated.members, [{ flat_id: 2, user_id: 1 }, { flat_id: 2, user_id: 3 }]);
    assert.equal(migrated.tasks[0].status, 'Completado');
    assert.deepEqual(migrated.expenses[0].shares, [{ user_id: 1, amount: 50 }, { user_id: 3, amount: 51 }]);
    assert.deepEqual(migrated.payments, [{ id: 6, flat_id: 2, sender: 3, receiver: 1, amount: 51, day: '2026-12-05' }]);
    assert.deepEqual(migrated.sessions, [{ token: 'token', user_id: 1, created: '2026-12-04T18:25:00.123Z' }]);
    assert.equal(migrated.nextIds.shopping, 31);
    const result = await storage.DB.prepare('UPDATE roomity_state SET revision = ?').bind(7).run();
    assert.equal(result.meta.changes, 1);
  } finally {
    storage.database.close();
  }

  const reopened = openStorage(directory);
  try {
    assert.equal(await reopened.DB.prepare(select).first('revision'), 7);
  } finally {
    reopened.database.close();
  }
  assert.deepEqual(Deno.readFileSync(legacyPath), oldBytes);
}));

Deno.test('preserves the full earlier snapshot when the current legacy database is absent', fixture(async directory => {
  const path = writeSnapshot(directory, earlierState);
  const sourceBytes = Deno.readFileSync(path);
  const storage = openStorage(directory, { filename: 'custom.sqlite' });
  try {
    assert.deepEqual(JSON.parse(await storage.DB.prepare(select).first('payload')), earlierState);
  } finally {
    storage.database.close();
  }
  assert.deepEqual(Deno.readFileSync(path), sourceBytes);
}));

Deno.test('initializes empty storage and protects legacy filenames', fixture(async directory => {
  for (const filename of ['ROOMITY.DB', 'Roomity.SQLite', 'roomity.db.']) {
    assert.throws(() => openStorage(directory, { filename }), /nombre distinto/);
  }
  const storage = openStorage(directory);
  try {
    assert.equal(await storage.DB.prepare(select).first(), null);
  } finally {
    storage.database.close();
  }
}));
