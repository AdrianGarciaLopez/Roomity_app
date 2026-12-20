const STATUSES = ['Por hacer', 'Completado', 'Muy retrasado'];
const CATEGORIES = ['Baño', 'Cocina', 'Salón', 'Otros'];
const madridDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Madrid',
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export class Problem extends Error {}

export function requireValue(condition, message) {
  if (!condition) throw new Problem(message);
}

export function clean(value, label, maximum = 100) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  requireValue(trimmed && [...trimmed].length <= maximum, `Revisa ${label}.`);
  return trimmed;
}

export function allocateId(db, table) {
  const id = (db.nextIds[table] ?? 0) + 1;
  db.nextIds[table] = id;
  return id;
}

export function dateToday() {
  return madridDate.format(new Date());
}

export function splitAmount(amount, memberIds) {
  const base = Math.floor(amount / memberIds.length);
  const remainderStart = memberIds.length - amount % memberIds.length;
  return memberIds.map((user_id, index) => ({
    user_id,
    amount: base + Number(index >= remainderStart),
  }));
}

function balances(members, expenses, payments) {
  const totals = new Map(members.map(({ id, name }) => [id, {
    id, name, paid: 0, share: 0, balance: 0,
  }]));

  for (const { payer, amount, shares } of expenses) {
    totals.get(payer).paid += amount;
    for (const share of shares) totals.get(share.user_id).share += share.amount;
  }

  for (const total of totals.values()) total.balance = total.paid - total.share;

  for (const { sender, receiver, amount } of payments) {
    totals.get(sender).balance += amount;
    totals.get(receiver).balance -= amount;
  }

  return [...totals.values()];
}

function debtPath(outgoing, from, to) {
  const queue = [from];
  const previous = new Map([[from, null]]);
  for (const member of queue) {
    if (member === to) {
      const path = [];
      for (let edge = previous.get(to); edge; edge = previous.get(edge.from)) path.push(edge);
      return path;
    }
    for (const edge of outgoing.get(member) ?? []) {
      if (edge.share.pending > 0 && !previous.has(edge.to)) {
        previous.set(edge.to, edge);
        queue.push(edge.to);
      }
    }
  }
  return [];
}

function addDebt(outgoing, from, to, share, onApplied) {
  // Opposing debts and payment credits reduce the existing path before adding a new edge.
  while (share.pending > 0) {
    const path = debtPath(outgoing, to, from);
    if (!path.length) break;
    const applied = path.reduce((amount, edge) => Math.min(amount, edge.share.pending), share.pending);
    share.pending -= applied;
    for (const edge of path) {
      edge.share.pending -= applied;
      onApplied?.(edge.share);
    }
  }
  if (share.pending > 0) {
    if (!outgoing.has(from)) outgoing.set(from, []);
    outgoing.get(from).push({ from, to, share });
  }
}

function expenseSettlements(expenses, payments, today) {
  const entries = expenses.map(({ id, concept, amount, payer, day, shares, ledgerOrder }) => ({
    id, concept, amount, payer, day, ledgerOrder,
    shares: shares.map(({ user_id, amount }) => ({
      user_id, amount, pending: user_id === payer ? 0 : amount,
    })).sort((a, b) => a.user_id - b.user_id),
  })).sort((a, b) => a.id - b.id);

  const outgoing = new Map();
  const byId = new Map(entries.map(expense => [expense.id, expense]));
  const expenseByShare = new Map(entries.flatMap(expense => expense.shares.map(share => [share, expense])));
  const awaitingClose = new Set();
  const completed = new Set();
  const net = new Map();
  const moveBalance = (from, to, amount) => {
    for (const [member, change] of [[from, -amount], [to, amount]]) {
      const balance = (net.get(member) ?? 0) + change;
      if (balance === 0) net.delete(member);
      else net.set(member, balance);
    }
  };
  // Older records have day precision only. New records also preserve same-day transaction order.
  const events = [
    ...entries.map(expense => ({ day: expense.day, order: expense.ledgerOrder ?? 0, expense })),
    ...payments.map(payment => ({ day: payment.day, order: payment.ledgerOrder ?? 0, payment })),
  ].sort((a, b) => a.day.localeCompare(b.day) || a.order - b.order);
  for (const { expense, payment } of events) {
    if (expense) {
      awaitingClose.add(expense.id);
      for (const share of expense.shares) {
        if (share.pending === 0) continue;
        moveBalance(share.user_id, expense.payer, share.pending);
        addDebt(outgoing, share.user_id, expense.payer, share);
      }
      continue;
    }

    // An earmarked payment first reduces its own share. General payments offset the net debt.
    const linked = byId.get(payment.expense_id);
    const share = linked?.payer === payment.receiver && awaitingClose.has(linked.id)
      ? linked.shares.find(share => share.user_id === payment.sender) : null;
    const applied = Math.min(payment.amount, share?.pending ?? 0);
    const affected = new Set();
    if (applied > 0) {
      share.pending -= applied;
      affected.add(linked);
    }
    addDebt(outgoing, payment.receiver, payment.sender, { pending: payment.amount - applied }, share => {
      const expense = expenseByShare.get(share);
      if (expense) affected.add(expense);
    });
    for (const expense of affected) {
      if (expense.shares.every(share => share.pending === 0)) {
        completed.add(expense.id);
        awaitingClose.delete(expense.id);
      }
    }
    moveBalance(payment.receiver, payment.sender, payment.amount);
    if (payment.amount > 0 && net.size === 0) {
      for (const id of awaitingClose) completed.add(id);
      awaitingClose.clear();
    }
  }

  return entries.reverse().map(({ ledgerOrder, ...expense }) => {
    const pending = expense.shares.reduce((total, share) => total + share.pending, 0);
    const age = (Date.parse(today) - Date.parse(expense.day)) / 86_400_000;
    return { ...expense, pending, status: completed.has(expense.id) ? 'Completado' : pending > 0 && age >= 5 ? 'Muy retrasado' : 'Por hacer' };
  });
}

export function getState(db, user) {
  if (!user) return { user: null };

  const { id, name, email, phone, active_flat } = user;
  const flatIds = new Set(db.members.filter(member => member.user_id === id).map(member => member.flat_id));
  const flats = db.flats.filter(flat => flatIds.has(flat.id))
    .sort((a, b) => a.id - b.id)
    .map(({ id, address, city, postal, code, name }) => ({ id, address, city, postal, code, ...(name && { name }) }));
  const flat = flats.find(flat => flat.id === active_flat) ?? null;
  const state = {
    user: { id, name, email, phone, active_flat },
    flats,
    flat,
    members: [],
    tasks: [],
    expenses: [],
    payments: [],
    shopping: [],
    balances: [],
  };
  if (!flat) return state;

  const memberIds = new Set(db.members.filter(member => member.flat_id === flat.id).map(member => member.user_id));
  const inFlat = row => row.flat_id === flat.id;

  state.members = db.users.filter(user => memberIds.has(user.id))
    .sort((a, b) => a.id - b.id)
    .map(({ id, name }) => ({ id, name }));
  state.tasks = db.tasks.filter(inFlat)
    .sort((a, b) => a.due.localeCompare(b.due) || a.id - b.id)
    .map(({ id, name, assignee, due, category, description, status, shoppingReminder, completedOn }) => ({
      id, name, assignee, due, category, description, status, shoppingReminder: !!shoppingReminder, completedOn: completedOn ?? null,
    }));
  const flatPayments = db.payments.filter(inFlat);
  state.expenses = expenseSettlements(db.expenses.filter(inFlat), flatPayments, dateToday());
  const reversedPayments = (db.reversedPayments ?? []).filter(inFlat);
  state.payments = [...flatPayments, ...reversedPayments].sort((a, b) => b.id - a.id)
    .map(({ id, sender, receiver, amount, day, simulated, reversedOn }) => ({
      id, sender, receiver, amount, day, simulated: !!simulated, ...(reversedOn && { reversedOn }),
    }));
  state.shopping = db.shopping.filter(inFlat)
    .sort((a, b) => a.done - b.done || a.id - b.id)
    .map(({ id, name, done }) => ({ id, name, done }));
  state.balances = balances(state.members, state.expenses, flatPayments);
  return state;
}

function integer(value, label) {
  requireValue(Number.isSafeInteger(value), `Revisa ${label}.`);
  return value;
}

function record(db, table, flatId, id) {
  integer(id, 'el elemento');
  const row = db[table].find(row => row.id === id && row.flat_id === flatId);
  requireValue(row, 'El elemento ya no existe en este piso.');
  return row;
}

function taskDate(value) {
  requireValue(typeof value === 'string', 'Selecciona una fecha válida.');
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  const iso = compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : value;
  const date = new Date(`${iso}T00:00:00Z`);
  requireValue(/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(iso)
    && !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === iso, 'Selecciona una fecha válida.');
  return iso;
}

function createFlat(db, user, data) {
  const code = clean(data.code, 'el código').toUpperCase();
  requireValue(/^[A-Z0-9-]{4,24}$/.test(code), 'El código debe tener 4–24 letras, números o guiones.');
  requireValue(!db.flats.some(flat => flat.code === code), 'El código ya está en uso.');
  const postal = clean(data.postal, 'el código postal', 10);
  requireValue(/^\p{Decimal_Number}{5}$/u.test(postal), 'Introduce un código postal de 5 cifras.');
  const address = clean(data.address, 'la dirección', 180);
  const city = clean(data.city, 'la ciudad');
  const rawName = data.name ?? '';
  const name = typeof rawName === 'string' && !rawName.trim() ? '' : clean(rawName, 'el nombre del piso');
  const id = allocateId(db, 'flats');
  db.flats.push({ id, address, city, postal, code, ...(name && { name }) });
  db.members.push({ flat_id: id, user_id: user.id });
  user.active_flat = id;
  return {};
}

function pendingShoppingReminder(db, flatId) {
  return db.tasks.find(task => task.flat_id === flatId && task.shoppingReminder && task.status !== 'Completado');
}

function saveTask(db, flatId, memberIds, data, shoppingReminder = false) {
  const name = clean(data.name, 'el nombre de la tarea');
  const assignee = integer(data.assignee, 'el responsable');
  requireValue(memberIds.has(assignee), 'Selecciona un integrante del piso.');
  const due = taskDate(data.due);
  const category = data.category;
  requireValue(CATEGORIES.includes(category), 'Selecciona una etiqueta válida.');
  const rawDescription = 'description' in data ? data.description : '';
  requireValue(typeof rawDescription === 'string', 'Revisa los datos introducidos.');
  const description = rawDescription.trim();
  requireValue([...description].length <= 1000, 'La descripción es demasiado larga.');
  const fields = { name, assignee, due, category, description };
  if (data.id != null) {
    Object.assign(record(db, 'tasks', flatId, data.id), fields);
    return { id: data.id };
  }

  const id = allocateId(db, 'tasks');
  db.tasks.push({ id, flat_id: flatId, ...fields, status: 'Por hacer', ...(shoppingReminder && { shoppingReminder }) });
  return { id };
}

function saveExpense(db, user, flatId, memberIds, data) {
  const concept = clean(data.concept, 'el concepto');
  const amount = integer(data.amount, 'el importe');
  requireValue(amount > 0 && amount <= 100_000_000, 'El importe debe ser mayor que cero y no superar 1.000.000 €.');
  const payer = integer(data.payer, 'quién ha pagado');
  requireValue(memberIds.has(payer), 'Selecciona quién ha pagado.');
  const selected = data.members;
  requireValue(Array.isArray(selected) && selected.length && selected.every(id => memberIds.has(id)),
    'Selecciona al menos un integrante para el reparto.');
  const shares = splitAmount(amount, [...new Set(selected)].sort((a, b) => a - b));
  const fields = { concept, amount, payer, shares };
  if (data.id != null) {
    const expense = record(db, 'expenses', flatId, data.id);
    const current = getState(db, user).expenses.find(entry => entry.id === expense.id);
    const settled = current.status === 'Completado' || current.shares.some(share => share.user_id !== current.payer && share.pending < share.amount);
    requireValue(!settled || (amount === expense.amount && payer === expense.payer
      && shares.length === current.shares.length && shares.every((share, i) => share.user_id === current.shares[i].user_id)),
      'Este gasto tiene pagos registrados. Solo puedes cambiar el concepto.');
    Object.assign(expense, fields);
    return { id: data.id };
  }

  const id = allocateId(db, 'expenses');
  db.expenses.push({ id, flat_id: flatId, ...fields, day: dateToday(), ledgerOrder: allocateId(db, 'ledger'), status: 'Por hacer' });
  return { id };
}

function savePayment(db, user, flatId, memberIds, data, simulated) {
  const sender = integer(data.sender, 'quién paga');
  const receiver = integer(data.receiver, 'quién recibe');
  const amount = integer(data.amount, 'el importe');
  requireValue(sender !== receiver && memberIds.has(sender) && memberIds.has(receiver), 'Selecciona dos integrantes distintos.');
  if (simulated) {
    requireValue(sender === user.id, 'Solo puedes simular tus propios pagos.');
    requireValue(typeof data.simulation_id === 'string' && /^[a-f0-9-]{36}$/.test(data.simulation_id), 'Vuelve a iniciar la simulación.');
    const matchesSimulation = payment => payment.flat_id === flatId && payment.sender === sender
      && payment.simulation_id === data.simulation_id;
    requireValue(!db.reversedPayments?.some(matchesSimulation), 'Este Bizum simulado se anuló. Inicia una nueva simulación.');
    if (db.payments.some(matchesSimulation)) return;
  }
  const state = getState(db, user);
  if (data.expense_id != null) {
    const expense = state.expenses.find(entry => entry.id === data.expense_id);
    const share = expense?.shares.find(share => share.user_id === sender);
    requireValue(expense && expense.payer === receiver && amount > 0 && amount === share?.pending,
      'El importe pendiente ha cambiado. Vuelve a abrir el gasto.');
  } else {
    const net = new Map(state.balances.map(({ id, balance }) => [id, balance]));
    requireValue(amount > 0 && amount <= Math.min(-net.get(sender), net.get(receiver)),
      'El importe supera la deuda pendiente o los saldos han cambiado.');
  }
  const id = allocateId(db, 'payments');
  db.payments.push({ id, flat_id: flatId, sender, receiver, amount, day: dateToday(),
    ledgerOrder: allocateId(db, 'ledger'), expense_id: data.expense_id ?? null, simulated, simulation_id: simulated ? data.simulation_id : null });
}

export function applyAction(db, user, name, data) {
  if (name === 'create_flat') return createFlat(db, user, data);

  const isMember = (flatId, userId) => db.members.some(member => member.flat_id === flatId && member.user_id === userId);
  if (name === 'join_flat') {
    const code = clean(data.code, 'el código').toUpperCase();
    const flat = db.flats.find(flat => flat.code === code);
    requireValue(flat, 'No existe un piso con ese código.');
    if (!isMember(flat.id, user.id)) db.members.push({ flat_id: flat.id, user_id: user.id });
    user.active_flat = flat.id;
    return {};
  }
  if (name === 'switch_flat') {
    const flatId = integer(data.id, 'el piso');
    requireValue(isMember(flatId, user.id), 'No perteneces a ese piso.');
    user.active_flat = flatId;
    return {};
  }

  const flatId = user.active_flat;
  requireValue(!('flat_id' in data) || data.flat_id === flatId, 'El piso activo ha cambiado. Vuelve a abrir la sección.');
  requireValue(flatId != null && isMember(flatId, user.id), 'Primero crea o únete a un piso.');
  const memberIds = new Set(db.members.filter(member => member.flat_id === flatId).map(member => member.user_id));

  switch (name) {
    case 'save_task':
      return saveTask(db, flatId, memberIds, data);
    case 'add_shopping_reminder': {
      const existing = pendingShoppingReminder(db, flatId);
      if (existing) return { id: existing.id, alreadyPending: true };
      return saveTask(db, flatId, memberIds, {
        name: 'Lista de la compra',
        assignee: user.id,
        due: dateToday(),
        category: 'Otros',
        description: 'Revisa los productos pendientes en la lista de la compra.',
      }, true);
    }
    case 'save_expense':
      return saveExpense(db, user, flatId, memberIds, data);
    case 'task_status': {
      const item = record(db, 'tasks', flatId, data.id);
      requireValue(STATUSES.includes(data.status), 'Estado no válido.');
      if (item.shoppingReminder && item.status !== data.status) {
        if (data.status === 'Completado') {
          for (const product of db.shopping) {
            if (product.flat_id === flatId) product.done = 1;
          }
        } else if (item.status === 'Completado') {
          requireValue(!pendingShoppingReminder(db, flatId), 'Ya hay un recordatorio de la compra pendiente.');
        }
      }
      if (item.status !== data.status) {
        if (data.status === 'Completado') item.completedOn = dateToday();
        else delete item.completedOn;
      }
      item.status = data.status;
      break;
    }
    case 'payment':
    case 'simulate_bizum':
      savePayment(db, user, flatId, memberIds, data, name === 'simulate_bizum');
      break;
    case 'reverse_payment': {
      requireValue(data.flat_id === flatId, 'Vuelve a abrir la sección del piso para anular el pago.');
      if (db.reversedPayments?.some(payment => payment.id === data.id && payment.flat_id === flatId)) break;
      const payment = record(db, 'payments', flatId, data.id);
      // Older versions use the active payments directly when calculating balances.
      (db.reversedPayments ??= []).push({ ...payment, reversedOn: dateToday() });
      db.payments.splice(db.payments.indexOf(payment), 1);
      break;
    }
    case 'add_shopping': {
      const name = clean(data.name, 'el producto');
      const id = allocateId(db, 'shopping');
      db.shopping.push({ id, flat_id: flatId, name, done: 0 });
      break;
    }
    case 'toggle_shopping': {
      const item = record(db, 'shopping', flatId, data.id);
      item.done = 1 - item.done;
      break;
    }
    case 'delete_shopping': {
      const item = record(db, 'shopping', flatId, data.id);
      db.shopping.splice(db.shopping.indexOf(item), 1);
      break;
    }
    default:
      throw new Problem('Acción no disponible.');
  }
  return {};
}
