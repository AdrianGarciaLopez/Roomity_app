"""Importa los datos de las versiones anteriores de ROOMITY para Windows."""

import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path


class PreviousDatabaseError(RuntimeError):
    """La base anterior existe pero no se ha podido importar."""


# Se insertan primero las filas a las que apuntan las claves foráneas.
TABLE_COLUMNS = {
    'flats': ('id', 'address', 'city', 'postal', 'code'),
    'users': ('id', 'name', 'email', 'phone', 'password', 'recovery', 'active_flat'),
    'members': ('flat_id', 'user_id'),
    'tasks': ('id', 'flat_id', 'name', 'assignee', 'due', 'category', 'description', 'status'),
    'expenses': ('id', 'flat_id', 'concept', 'amount', 'payer', 'day', 'status'),
    'payments': ('id', 'flat_id', 'sender', 'receiver', 'amount', 'day'),
    'shopping': ('id', 'flat_id', 'name', 'done'),
}


def previous_state(previous_path):
    try:
        path = Path(previous_path).resolve(strict=True)
    except FileNotFoundError:
        return None

    # Una conexión normal podría crear o modificar datos en el archivo anterior.
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=10)) as previous:
        row = previous.execute('SELECT payload FROM roomity_state WHERE id = 1').fetchone()
    if row is None:
        return None

    state = json.loads(row[0])
    tables = (*TABLE_COLUMNS, 'sessions')
    if (
        not isinstance(state, dict)
        or not state.get('users')
        or any(not isinstance(state.get(table), list) for table in tables)
        or not isinstance(state.get('nextIds'), dict)
    ):
        raise ValueError('Formato de datos desconocido')
    return state


def preserve_id_sequences(db, state):
    if not db.execute("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_sequence'").fetchone():
        return

    for table, columns in TABLE_COLUMNS.items():
        if 'id' not in columns:
            continue
        maximum = state['nextIds'].get(table, 0)
        if type(maximum) is not int or maximum < 0:
            raise ValueError('Contador de identificadores incorrecto')
        if not maximum:
            continue
        updated = db.execute('UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = ?', (maximum, table))
        if not updated.rowcount:
            db.execute('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', (table, maximum))


def import_previous_database(db, previous_path):
    """Copia una versión anterior a una base nueva y deja intacto el original."""
    try:
        state = previous_state(previous_path)
        if state is None:
            return False

        db.execute('SAVEPOINT import_previous_roomity')
        try:
            for table, columns in TABLE_COLUMNS.items():
                names = ', '.join(columns)
                values = ', '.join('?' for _ in columns)
                rows = (tuple(row[column] for column in columns) for row in state[table])
                db.executemany(f'INSERT INTO {table} ({names}) VALUES ({values})', rows)

            shares = (
                (expense['id'], share['user_id'], share['amount'])
                for expense in state['expenses']
                for share in expense['shares']
            )
            db.executemany('INSERT INTO shares (expense_id, user_id, amount) VALUES (?, ?, ?)', shares)

            for session in state['sessions']:
                created = datetime.fromisoformat(session['created'].replace('Z', '+00:00'))
                if created.tzinfo is None:
                    raise ValueError('Fecha de sesión sin zona horaria')
                stamp = created.astimezone(timezone.utc).replace(tzinfo=None).isoformat(sep=' ', timespec='milliseconds')
                db.execute('INSERT INTO sessions (token, user_id, created) VALUES (?, ?, ?)',
                           (session['token'], session['user_id'], stamp))

            preserve_id_sequences(db, state)
        except Exception:
            db.execute('ROLLBACK TO import_previous_roomity')
            db.execute('RELEASE import_previous_roomity')
            raise
        db.execute('RELEASE import_previous_roomity')
    except (OSError, sqlite3.Error, KeyError, TypeError, ValueError, AttributeError) as error:
        raise PreviousDatabaseError('No se pudieron importar los datos de la instalación anterior de ROOMITY.') from error

    return True
