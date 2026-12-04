import hashlib
import json
import sqlite3
import unittest
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import server
from migrate_local import PreviousDatabaseError


def previous_data():
    salt = bytes.fromhex('0123456789abcdef0123456789abcdef')
    digest = hashlib.pbkdf2_hmac('sha256', b'ClaveAnterior123', salt, 100_000).hex()
    password = f'pbkdf2-sha256:100000:{salt.hex()}:{digest}'
    created = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    return {
        'nextIds': {'users': 9, 'flats': 4, 'expenses': 6, 'shopping': 12},
        'users': [
            {'id': ident, 'name': name, 'email': email, 'phone': '',
             'password': password, 'recovery': '', 'active_flat': 4}
            for ident, name, email in [(9, 'Inés', 'ines@example.invalid'), (2, 'Pablo', 'pablo@example.invalid')]
        ],
        'flats': [{'id': 4, 'address': 'Calle Mayor', 'city': 'Madrid', 'postal': '28013', 'code': 'DEMO'}],
        'members': [{'flat_id': 4, 'user_id': 9}, {'flat_id': 4, 'user_id': 2}],
        'tasks': [],
        'expenses': [{'id': 6, 'flat_id': 4, 'concept': 'Comida', 'amount': 13, 'payer': 9, 'day': '2026-12-05',
                      'status': 'Por hacer', 'shares': [{'user_id': 9, 'amount': 7}, {'user_id': 2, 'amount': 6}]}],
        'payments': [],
        'shopping': [{'id': 3, 'flat_id': 4, 'name': 'Café', 'done': 1}],
        'sessions': [{'token': 'a' * 64, 'user_id': 9, 'created': created}],
    }


class PreviousDatabaseTest(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        folder = Path(temporary.name)
        self.previous = folder / 'previous # database.sqlite'
        paths = patch.multiple(server, DB=folder / 'current.sqlite', LEGACY_DB=self.previous)
        paths.start()
        self.addCleanup(paths.stop)

    def create_previous(self, state):
        with closing(sqlite3.connect(self.previous)) as source, source:
            source.execute('CREATE TABLE roomity_state(id INTEGER PRIMARY KEY, revision INTEGER, payload TEXT)')
            source.execute('INSERT INTO roomity_state VALUES (1, 0, ?)', (json.dumps(state),))

    def test_imports_saved_data_without_changing_original(self):
        saved = previous_data()
        self.create_previous(saved)
        original = self.previous.read_bytes()
        server.init_db()
        server.init_db()

        with closing(server.connect()) as current, current:
            user = server.get_user(current, saved['sessions'][0]['token'])
            self.assertEqual(user['name'], 'Inés')
            self.assertTrue(server.verify('ClaveAnterior123', user['password']))
            state = server.get_state(current, user)
            self.assertEqual(state['flat']['id'], 4)
            self.assertEqual(state['members'], [{'id': 2, 'name': 'Pablo'}, {'id': 9, 'name': 'Inés'}])
            self.assertEqual(state['expenses'][0]['shares'], [{'user_id': 2, 'amount': 6}, {'user_id': 9, 'amount': 7}])
            self.assertEqual([entry['balance'] for entry in state['balances']], [-6, 6])
            self.assertEqual(state['shopping'], [{'id': 3, 'name': 'Café', 'done': 1}])
            item = current.execute("INSERT INTO shopping (flat_id, name) VALUES (4, 'Papel')")
            self.assertEqual(item.lastrowid, 13)

        self.assertEqual(self.previous.read_bytes(), original)

    def test_rolls_back_if_an_expense_share_is_inconsistent(self):
        state = previous_data()
        state['expenses'][0]['shares'][0]['user_id'] = 9999
        self.create_previous(state)

        with self.assertRaises(PreviousDatabaseError):
            server.init_db()
        with closing(server.connect()) as current:
            self.assertEqual(current.execute('SELECT count(*) FROM users').fetchone()[0], 0)
            self.assertEqual(current.execute('SELECT count(*) FROM flats').fetchone()[0], 0)
