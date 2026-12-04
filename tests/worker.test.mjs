import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { createWorker } from '../src/worker.mjs';

const origin = 'https://roomity.example.test';
const migration = readFileSync(new URL('../drizzle/0000_roomity.sql', import.meta.url), 'utf8');

function sqliteStorage(sqlite) {
    function statement(query, values = []) {
        return {
            bind: (...bindings) => statement(query, bindings),
            async first(column) {
                const row = query.get(...values);
                return (column === undefined ? row : row?.[column]) ?? null;
            },
            async run() {
                const { changes } = query.run(...values);
                return { success: true, meta: { changes } };
            },
        };
    }

    return { prepare: (sql) => statement(sqlite.prepare(sql)) };
}

function fixture(t) {
    const sqlite = new DatabaseSync(':memory:');
    t.after(() => sqlite.close());
    sqlite.exec(migration);
    const DB = sqliteStorage(sqlite);
    const worker = createWorker({});

    function client() {
        let cookie;

        async function send(path, options = {}) {
            const { data, from = origin, accessGranted = true } = options;
            const headers = new Headers();
            if (cookie) headers.set('Cookie', cookie);
            const init = { headers };
            if (data !== undefined) {
                headers.set('Content-Type', 'application/json');
                headers.set('Origin', from);
                init.method = 'POST';
                init.body = JSON.stringify(data);
            }
            const response = await worker.fetch(new Request(origin + path, init), { DB, accessGranted });
            const setCookie = response.headers.get('Set-Cookie');
            if (setCookie) cookie = setCookie.split(';', 1)[0];
            return response;
        }

        return {
            send,
            async state() {
                const response = await send('/api/state');
                assert.equal(response.status, 200);
                return response.json();
            },
            async perform(action, fields = {}, expectedStatus = 200) {
                const response = await send('/api/action', { data: { action, ...fields } });
                const payload = await response.json();
                assert.equal(response.status, expectedStatus, JSON.stringify(payload));
                return payload;
            },
        };
    }

    return { client, sqlite };
}

const demoLogin = { action: 'login', email: 'alejandro@example.com', password: 'Roomity2026' };

function signup(email) {
    return { name: 'Lucía', phone: '612345678', password: 'Prueba1234', email };
}

test('requires server-granted access and sets a secure Roomity session', async (t) => {
    const visitor = fixture(t).client();
    const blocked = await visitor.send('/api/action', { data: demoLogin, accessGranted: false });
    assert.equal(blocked.status, 401);
    assert.equal(blocked.headers.get('Set-Cookie'), null);
    const crossOrigin = await visitor.send('/api/action', { data: demoLogin, from: 'https://other.example.test' });
    assert.ok(crossOrigin.status >= 400 && crossOrigin.status < 500);
    assert.equal(crossOrigin.headers.get('Set-Cookie'), null);
    assert.deepEqual(await visitor.state(), { user: null });

    const login = await visitor.send('/api/action', { data: demoLogin });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('Set-Cookie');
    assert.match(cookie, /^roomity=[^;]+/);
    assert.match(cookie, /(?:^|;\s*)Secure(?:;|$)/i);
    assert.match(cookie, /(?:^|;\s*)HttpOnly(?:;|$)/i);
    assert.match(cookie, /(?:^|;\s*)SameSite=Strict(?:;|$)/i);
    const state = await visitor.state();
    assert.equal(state.user.name, 'Alejandro');
    assert.equal(state.tasks.length, 2);
    assert.equal(state.shopping.length, 3);
    assert.equal(state.expenses.reduce((sum, expense) => sum + expense.amount, 0), 8299);
    assert.equal(state.balances[0].balance, -1266);
    assert.ok(!Object.hasOwn(state.user, 'password') && !Object.hasOwn(state.user, 'recovery'));
    assert.equal((await visitor.send('/api/state', { accessGranted: false })).status, 401);
});

test('preserves signup, profile, password changes and one-time recovery', async (t) => {
    const account = fixture(t).client();
    const email = 'lucia@example.test';
    const registration = await account.perform('register', signup(email));
    assert.equal(registration.state.flat, null);
    assert.ok(registration.recovery);
    await account.perform('register', signup(email), 400);
    await account.perform('profile', { name: 'Lucía Pérez', email, phone: '612345678' });
    assert.equal((await account.state()).user.name, 'Lucía Pérez');
    await account.perform('password', { current: 'incorrecta', password: 'Nueva1234' }, 400);
    await account.perform('password', { current: 'Prueba1234', password: 'Nueva1234' });
    await account.perform('logout');
    assert.equal((await account.state()).user, null);
    await account.perform('login', { email, password: 'Prueba1234' }, 400);
    await account.perform('login', { email, password: 'Nueva1234' });
    const reset = await account.perform('reset', { email, code: registration.recovery, password: 'Nueva12345' });
    assert.notEqual(reset.recovery, registration.recovery);
    await account.perform('reset', { email, code: registration.recovery, password: 'Nueva123456' }, 400);
});

test('shares tasks, balances and purchases between accounts in a flat', async (t) => {
    const { client } = fixture(t);
    const original = client();
    const companion = client();
    const lateMember = client();
    const owner = (await original.perform('register', signup('owner@example.test'))).state.user.id;
    const member = (await companion.perform('register', signup('member@example.test'))).state.user.id;
    const flat = (await original.perform('create_flat', {
        address: 'Calle Test 1', city: 'Madrid', postal: '28001', code: 'TEST123',
    })).state.flat.id;
    await companion.perform('join_flat', { code: 'TEST123' });

    const task = { name: 'Limpiar el salón', category: 'Salón', assignee: member, due: '2026-12-05' };
    const { id: taskId } = await original.perform('save_task', task);
    await companion.perform('save_task', { ...task, id: taskId, description: 'Aspirar' });
    await companion.perform('task_status', { id: taskId, status: 'Completado' });
    const updatedTask = (await original.state()).tasks[0];
    assert.equal(updatedTask.status, 'Completado');
    assert.equal(updatedTask.description, 'Aspirar');

    const expense = { concept: 'Compra común', amount: 2401, payer: owner, members: [owner, member] };
    const { id: expenseId } = await original.perform('save_expense', expense);
    await lateMember.perform('register', signup('late@example.test'));
    await lateMember.perform('join_flat', { code: 'TEST123' });
    await companion.perform('expense_status', { id: expenseId, status: 'Completado' });
    const [recordedExpense] = (await lateMember.state()).expenses;
    assert.equal(recordedExpense.status, 'Completado');
    assert.deepEqual(recordedExpense.shares, [
        { user_id: owner, amount: 1200 },
        { user_id: member, amount: 1201 },
    ]);
    await companion.perform('payment', { sender: member, receiver: owner, amount: 1202 }, 400);
    await companion.perform('payment', { sender: member, receiver: owner, amount: 1201 });
    assert.deepEqual((await original.state()).balances.map(({ balance }) => balance), [0, 0, 0]);

    const shopping = (await original.perform('add_shopping', { name: 'Jabón' })).state.shopping[0];
    await companion.perform('toggle_shopping', { id: shopping.id });
    assert.equal((await original.state()).shopping[0].done, 1);
    await companion.perform('delete_shopping', { id: shopping.id });
    assert.deepEqual((await original.state()).shopping, []);

    await original.perform('join_flat', { code: 'ROOMITY' });
    await original.perform('task_status', { id: taskId, status: 'Por hacer', flat_id: flat }, 400);
    await original.perform('switch_flat', { id: flat });
    assert.equal((await original.state()).tasks[0].status, 'Completado');
});

test('retains both simultaneous writes in SQLite', async (t) => {
    const { client, sqlite } = fixture(t);
    const first = client();
    const second = client();
    await first.perform('login', demoLogin);
    await second.perform('login', { ...demoLogin, email: 'marta@example.com' });

    const before = sqlite.prepare('SELECT revision FROM roomity_state WHERE id = 1').get().revision;
    await Promise.all([
        first.perform('add_shopping', { name: 'Café' }),
        second.perform('add_shopping', { name: 'Leche' }),
    ]);
    const after = sqlite.prepare('SELECT revision FROM roomity_state WHERE id = 1').get().revision;
    assert.equal(after, before + 2);
    const names = (await first.state()).shopping.map(({ name }) => name);
    assert.ok(names.includes('Café') && names.includes('Leche'));
});
