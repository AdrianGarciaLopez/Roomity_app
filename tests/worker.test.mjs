import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { pbkdf2Sync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { createWorker } from '../src/worker.mjs';
import { dateToday } from '../src/domain.mjs';

const origin = 'https://roomity.example.test';
const migration = readFileSync(new URL('../drizzle/0000_roomity.sql', import.meta.url), 'utf8');

function d1(sqlite) {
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
    const DB = d1(sqlite);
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

test('requires permission and sets a secure Roomity session', async (t) => {
    const visitor = fixture(t).client();
    const denied = await visitor.send('/api/action', { data: demoLogin, accessGranted: false });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get('Set-Cookie'), null);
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
    assert.equal(state.tasks.filter(task => task.status === 'Por hacer').length, 2);
    assert.equal(new Set(state.tasks.filter(task => task.status === 'Completado').map(task => task.completedOn)).size, 2);
    assert.equal(state.shopping.length, 3);
    assert.equal(state.expenses.find(expense => expense.concept === 'Utensilios varios').status, 'Muy retrasado');
    assert.equal(state.expenses.find(expense => expense.concept === 'Productos de limpieza').status, 'Por hacer');
    assert.equal(state.expenses.reduce((sum, expense) => sum + expense.amount, 0), 8299);
    assert.equal(state.balances[0].balance, -1266);
    assert.ok(!Object.hasOwn(state.user, 'password') && !Object.hasOwn(state.user, 'recovery'));
    assert.equal((await visitor.send('/api/state', { accessGranted: false })).status, 401);
});

test('preserves passwords and recovery codes from the previous desktop app', async (t) => {
    const { client, sqlite } = fixture(t);
    const account = client();
    const email = 'cuenta-anterior@example.test';
    const { state } = await account.perform('register', signup(email));
    await account.perform('logout');

    const password = 'Contraseña anterior 123';
    const recovery = '09AB23CD45EF6789';
    const salt = '0123456789abcdef0123456789abcdef';
    const legacy = (text) => `${salt}:${pbkdf2Sync(text, Buffer.from(salt, 'hex'), 300_000, 32, 'sha256').toString('hex')}`;
    const db = JSON.parse(sqlite.prepare('SELECT payload FROM roomity_state WHERE id = 1').get().payload);
    const user = db.users.find(({ id }) => id === state.user.id);
    Object.assign(user, { password: legacy(password), recovery: legacy(recovery) });
    sqlite.prepare('UPDATE roomity_state SET payload = ? WHERE id = 1').run(JSON.stringify(db));

    await account.perform('login', { email, password: 'incorrecta' }, 400);
    assert.equal((await account.perform('login', { email, password })).state.user.email, email);
    const reset = await account.perform('reset', { email, code: recovery, password: 'Nueva contraseña 123' });
    assert.notEqual(reset.recovery, recovery);
    await account.perform('reset', { email, code: recovery, password: 'Otra contraseña 123' }, 400);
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
    assert.match(updatedTask.completedOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(updatedTask.description, 'Aspirar');

    const expense = { concept: 'Compra común', amount: 2401, payer: owner, members: [owner, member] };
    const { id: expenseId } = await original.perform('save_expense', expense);
    await lateMember.perform('register', signup('late@example.test'));
    await lateMember.perform('join_flat', { code: 'TEST123' });
    await companion.perform('expense_status', { id: expenseId, status: 'Completado' }, 400);
    const [recordedExpense] = (await lateMember.state()).expenses;
    assert.equal(recordedExpense.status, 'Por hacer');
    assert.deepEqual(recordedExpense.shares, [
        { user_id: owner, amount: 1200, pending: 0 },
        { user_id: member, amount: 1201, pending: 1201 },
    ]);
    await companion.perform('payment', { sender: member, receiver: owner, amount: 1202 }, 400);
    await companion.perform('payment', { sender: member, receiver: owner, amount: 201 });
    assert.equal((await original.state()).expenses[0].pending, 1000);
    const simulation = { sender: member, receiver: owner, amount: 1000, expense_id: expenseId, simulation_id: crypto.randomUUID() };
    await original.perform('simulate_bizum', simulation, 400);
    const settled = await companion.perform('simulate_bizum', simulation);
    assert.equal(settled.state.expenses[0].status, 'Completado');
    assert.equal(settled.state.payments[0].simulated, true);
    const retriedPayment = await companion.perform('simulate_bizum', simulation);
    assert.equal(retriedPayment.state.payments.length, 2);
    assert.deepEqual((await original.state()).balances.map(({ balance }) => balance), [0, 0, 0]);

    const shopping = (await original.perform('add_shopping', { name: 'Jabón' })).state.shopping[0];
    await companion.perform('toggle_shopping', { id: shopping.id });
    assert.equal((await original.state()).shopping[0].done, 1);
    const pendingProduct = (await original.perform('add_shopping', { name: 'Pan' })).state.shopping
        .find(({ name }) => name === 'Pan');
    const reminders = await Promise.all([
        original.perform('add_shopping_reminder'),
        companion.perform('add_shopping_reminder'),
    ]);
    const reminderId = reminders[0].id;
    assert.equal(reminders[1].id, reminderId);
    const pending = (await companion.state()).tasks.filter(task => task.shoppingReminder);
    assert.deepEqual(pending.map(task => [task.name, task.status]), [['Lista de la compra', 'Por hacer']]);
    const completed = await companion.perform('task_status', { id: reminderId, status: 'Completado' });
    assert.deepEqual(completed.state.shopping.map(({ done }) => done), [1, 1]);
    await original.perform('add_shopping', { name: 'Leche' });
    const retried = await companion.perform('task_status', { id: reminderId, status: 'Completado' });
    const addedLater = retried.state.shopping.find(({ name }) => name === 'Leche');
    assert.equal(addedLater.done, 0);
    const newReminder = await original.perform('add_shopping_reminder');
    assert.notEqual(newReminder.id, reminderId);
    await companion.perform('task_status', { id: reminderId, status: 'Por hacer' }, 400);
    await companion.perform('delete_shopping', { id: pendingProduct.id });
    await companion.perform('delete_shopping', { id: addedLater.id });
    await companion.perform('delete_shopping', { id: shopping.id });
    assert.deepEqual((await original.state()).shopping, []);

    await original.perform('join_flat', { code: 'ROOMITY' });
    await original.perform('task_status', { id: taskId, status: 'Por hacer', flat_id: flat }, 400);
    await original.perform('switch_flat', { id: flat });
    assert.equal((await original.state()).tasks.find(task => task.id === taskId).status, 'Completado');
});

test('settles expenses independently through direct and net payments', async (t) => {
    const { client, sqlite } = fixture(t);
    const first = client();
    const middle = client();
    const last = client();
    const firstId = (await first.perform('register', signup('first@example.test'))).state.user.id;
    const middleId = (await middle.perform('register', signup('middle@example.test'))).state.user.id;
    const lastId = (await last.perform('register', signup('last@example.test'))).state.user.id;
    await first.perform('create_flat', {
        address: 'Calle Test 1', city: 'Madrid', postal: '28001', code: 'NETTEST',
    });
    await middle.perform('join_flat', { code: 'NETTEST' });
    await last.perform('join_flat', { code: 'NETTEST' });

    await middle.perform('save_expense', { concept: 'Primera compra', amount: 1000, payer: middleId, members: [firstId] });
    await last.perform('save_expense', { concept: 'Segunda compra', amount: 1000, payer: lastId, members: [middleId] });
    const payment = { sender: firstId, receiver: lastId };
    const partial = await first.perform('payment', { ...payment, amount: 400 });
    assert.deepEqual(partial.state.expenses.map(({ pending, status }) => [pending, status]), [
        [600, 'Por hacer'], [600, 'Por hacer'],
    ]);
    const result = await first.perform('simulate_bizum', {
        ...payment, amount: 600, simulation_id: crypto.randomUUID(),
    });
    assert.deepEqual(result.state.balances.map(({ balance }) => balance), [0, 0, 0]);
    assert.deepEqual(result.state.expenses.map(({ pending, status }) => [pending, status]), [
        [0, 'Completado'], [0, 'Completado'],
    ]);

    await first.perform('save_expense', { concept: 'Compra A', amount: 500, payer: firstId, members: [lastId] });
    const offset = await last.perform('save_expense', { concept: 'Compra B', amount: 500, payer: lastId, members: [firstId] });
    assert.deepEqual(offset.state.balances.map(({ balance }) => balance), [0, 0, 0]);
    assert.deepEqual(offset.state.expenses.map(({ pending, status }) => [pending, status]), [
        [0, 'Por hacer'], [0, 'Por hacer'], [0, 'Completado'], [0, 'Completado'],
    ]);
    assert.equal(offset.state.payments.length, 2);

    const small = await first.perform('save_expense', { concept: 'Otra compra', amount: 100, payer: firstId, members: [middleId] });
    const unpaid = await last.perform('save_expense', { concept: 'Reembolso restante', amount: 200, payer: lastId, members: [firstId] });
    const stillOpen = await middle.perform('payment', {
        sender: middleId, receiver: firstId, amount: 100, expense_id: small.id,
    });
    const paidShare = stillOpen.state.expenses.find(expense => expense.id === small.id);
    assert.deepEqual([paidShare.pending, paidShare.status], [0, 'Completado']);
    assert.equal(stillOpen.state.expenses.find(expense => expense.id === unpaid.id).status, 'Por hacer');
    const dueDay = new Date(Date.parse(dateToday()) - 5 * 86_400_000).toISOString().slice(0, 10);
    const db = JSON.parse(sqlite.prepare('SELECT payload FROM roomity_state WHERE id = 1').get().payload);
    for (const entry of [...db.expenses, ...db.payments]) {
        if (entry.ledgerOrder) entry.day = dueDay;
    }
    sqlite.prepare('UPDATE roomity_state SET payload = ? WHERE id = 1').run(JSON.stringify(db));
    const afterFiveDays = await first.state();
    assert.equal(afterFiveDays.expenses.find(expense => expense.id === unpaid.id).status, 'Muy retrasado');
    assert.equal(afterFiveDays.expenses.find(expense => expense.id === small.id).status, 'Completado');
    const allPaid = await first.perform('payment', { sender: firstId, receiver: lastId, amount: 200 });
    assert.ok(allPaid.state.expenses.every(expense => expense.status === 'Completado'));

    const ownExpense = await first.perform('save_expense', { concept: 'Compra personal', amount: 50, payer: firstId, members: [firstId] });
    assert.equal(ownExpense.state.expenses.find(expense => expense.id === ownExpense.id).status, 'Por hacer');
});

test('retains both simultaneous writes in the database', async (t) => {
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

test('shares the optional flat name and preserves older flats with only an address', async (t) => {
    const { client } = fixture(t);
    const owner = client();
    const companion = client();
    const legacy = (await owner.perform('login', demoLogin)).state.flat;
    assert.equal(legacy.address, 'Calle Mayor, 12, 2º A');
    assert.equal(legacy.name ?? '', '');

    await companion.perform('register', signup('named-flat-member@example.test'));
    const address = 'Calle de las Flores, 8';
    const named = (await owner.perform('create_flat', {
        name: '  La casa azul  ', address, city: 'Madrid', postal: '28001', code: 'CASAAZUL',
    })).state.flat;
    const joined = (await companion.perform('join_flat', { code: 'CASAAZUL' })).state;
    assert.equal(named.name, 'La casa azul');
    assert.equal(named.address, address);
    assert.deepEqual(joined.flat, named);
    assert.deepEqual(joined.flats, [named]);

    const unnamed = (await owner.perform('create_flat', {
        address: 'Calle del Prado, 19', city: 'Madrid', postal: '28001', code: 'PISOPRADO',
    })).state.flat;
    assert.equal(unnamed.name ?? '', '');
    assert.equal(unnamed.address, 'Calle del Prado, 19');

    const switched = (await owner.perform('switch_flat', { id: legacy.id })).state;
    assert.deepEqual(switched.flat, legacy);
    assert.deepEqual(switched.flats, [legacy, named, unnamed]);
});

test('reverses payments in their flat, preserving history and recalculating the ledger', async (t) => {
    const { client } = fixture(t);
    const sender = client();
    const intermediary = client();
    const receiver = client();
    const senderId = (await sender.perform('register', signup('reversal-sender@example.test'))).state.user.id;
    const intermediaryId = (await intermediary.perform('register', signup('reversal-middle@example.test'))).state.user.id;
    const receiverId = (await receiver.perform('register', signup('reversal-receiver@example.test'))).state.user.id;
    const { id: flatId } = (await sender.perform('create_flat', {
        address: 'Calle de la Luna, 9', city: 'Madrid', postal: '28001', code: 'LUNAPISO',
    })).state.flat;
    await intermediary.perform('join_flat', { code: 'LUNAPISO' });
    await receiver.perform('join_flat', { code: 'LUNAPISO' });

    await intermediary.perform('save_expense', {
        concept: 'Primera compra del piso', amount: 1001, payer: intermediaryId, members: [senderId],
    });
    await receiver.perform('save_expense', {
        concept: 'Segunda compra del piso', amount: 1001, payer: receiverId, members: [intermediaryId],
    });
    const payment = { flat_id: flatId, sender: senderId, receiver: receiverId };
    const manual = (await sender.perform('payment', { ...payment, amount: 400 })).state.payments[0];
    const simulation = { ...payment, amount: 601, simulation_id: crypto.randomUUID() };
    const settled = (await sender.perform('simulate_bizum', simulation)).state;
    const bizum = settled.payments[0];
    assert.equal(bizum.simulated, true);
    assert.deepEqual(settled.balances.map(({ balance }) => balance), [0, 0, 0]);
    assert.deepEqual(settled.expenses.map(({ pending, status }) => [pending, status]), [
        [0, 'Completado'], [0, 'Completado'],
    ]);

    const otherFlat = (await sender.perform('create_flat', {
        address: 'Calle del Sol, 6', city: 'Madrid', postal: '28001', code: 'SOLPISO',
    })).state.flat;
    await sender.perform('reverse_payment', { id: manual.id, flat_id: flatId }, 400);
    await sender.perform('reverse_payment', { id: manual.id, flat_id: otherFlat.id }, 400);
    assert.deepEqual((await sender.state()).payments, []);
    await sender.perform('switch_flat', { id: flatId });
    assert.deepEqual((await sender.state()).payments, settled.payments);

    const reversal = { id: manual.id, flat_id: flatId };
    const reopened = (await receiver.perform('reverse_payment', reversal)).state;
    assert.deepEqual(reopened.balances.map(({ balance }) => balance), [-400, 0, 400]);
    assert.deepEqual(reopened.expenses.map(({ pending, status }) => [pending, status]), [
        [400, 'Por hacer'], [400, 'Por hacer'],
    ]);
    assert.equal(reopened.payments.length, 2);
    assert.deepEqual(reopened.payments[0], bizum);
    assert.deepEqual(reopened.payments[1], { ...manual, reversedOn: dateToday() });
    const repeated = (await receiver.perform('reverse_payment', reversal)).state;
    assert.deepEqual(repeated.payments, reopened.payments);
    assert.deepEqual(repeated.expenses, reopened.expenses);
    assert.deepEqual(repeated.balances, reopened.balances);

    const reversedBizum = (await sender.perform('reverse_payment', { id: bizum.id, flat_id: flatId })).state;
    assert.deepEqual(reversedBizum.balances.map(({ balance }) => balance), [-1001, 0, 1001]);
    assert.ok(reversedBizum.expenses.every(({ pending, status }) => pending === 1001 && status === 'Por hacer'));
    assert.deepEqual(reversedBizum.payments, [
        { ...bizum, reversedOn: dateToday() }, { ...manual, reversedOn: dateToday() },
    ]);
    await sender.perform('simulate_bizum', simulation, 400);
    assert.deepEqual((await sender.state()).payments, reversedBizum.payments);
    const newPayment = (await sender.perform('simulate_bizum', {
        ...simulation, simulation_id: crypto.randomUUID(),
    })).state;
    assert.equal(newPayment.payments.length, 3);
    assert.ok(newPayment.expenses.every(({ pending }) => pending === 400));
});
