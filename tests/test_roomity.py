"""Pruebas de API y persistencia. Ejecutar: python -m unittest discover -s tests -v"""
import hashlib
import http.client
import http.cookiejar
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import server

class RoomityTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.original_db = server.DB
        self.original_legacy_db = server.LEGACY_DB
        self.addCleanup(self.restore_database_paths)
        server.DB = Path(self.temp.name) / 'test.db'
        server.LEGACY_DB = Path(self.temp.name) / 'previous.sqlite'
        self.httpd = None
        self.addCleanup(self.stop_server)
        self.start_server()
        self.client = self.new_client()

    def start_server(self):
        server.init_db()
        self.httpd = server.LocalServer(('127.0.0.1', 0), server.Handler)
        self.url = f'http://127.0.0.1:{self.httpd.server_port}'
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def stop_server(self):
        if self.httpd is not None:
            self.httpd.shutdown()
            self.httpd.server_close()
            self.thread.join()
            self.httpd = None

    def restore_database_paths(self):
        server.DB = self.original_db
        server.LEGACY_DB = self.original_legacy_db

    @staticmethod
    def new_client():
        return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def api(self, action=None, client=None, error=False, **data):
        client = client or self.client
        req = urllib.request.Request(self.url + ('/api/state' if action is None else '/api/action'), data=None if action is None else json.dumps({'action':action, **data}).encode(), headers={'Content-Type':'application/json'})
        try:
            with client.open(req, timeout=5) as response:
                self.assertFalse(error, 'La API aceptó una acción inválida')
                return json.load(response)
        except urllib.error.HTTPError as e:
            if not error:
                raise AssertionError(e.read().decode()) from e
            self.assertEqual(e.code, 400)
            return json.load(e)

    def login(self, client=None, email='alejandro@example.com', password='Roomity2026'):
        return self.api('login', client, email=email,password=password)['state']

    def register(self, client=None, email='test@example.com'):
        return self.api('register',client,email=email,name='Lucía',phone='612345678',password='Prueba1234')

    def test_mobile_install_assets(self):
        with self.client.open(self.url + '/') as response:
            html = response.read().decode()
            self.assertIn('apple-touch-icon', html)
            self.assertIn('viewport-fit=cover', html)
        with self.client.open(self.url + '/manifest.webmanifest') as response:
            self.assertEqual(response.headers.get_content_type(), 'application/manifest+json')
            manifest = json.load(response)
            self.assertEqual(manifest['display'], 'standalone')
            self.assertEqual(manifest['start_url'], '/')
        for path in ['/icon-180.png', '/logo.png', '/symbol.png', '/wordmark.png'] + [icon['src'] for icon in manifest['icons']]:
            with self.client.open(self.url + path) as response:
                self.assertEqual(response.headers.get_content_type(), 'image/png')
                self.assertEqual(response.read(8), b'\x89PNG\r\n\x1a\n')
        for path in ['/sw.js', '/offline.html']:
            with self.client.open(self.url + path) as response:
                self.assertEqual(response.status, 200)

    def test_account_recovery_profile(self):
        self.assertIsNone(self.api()['user'])
        self.api('login',error=True,email='alejandro@example.com',password='incorrecta')
        result=self.register(); code=result['recovery']
        self.assertIsNone(result['state']['flat'])
        self.api('register',error=True,email='test@example.com',name='Lucía',phone='612345678',password='Prueba1234')
        self.api('profile',name='Lucía Pérez',email='test@example.com',phone='612345678')
        self.assertEqual(self.api()['user']['name'],'Lucía Pérez')
        self.api('password',error=True,current='incorrecta',password='Nueva1234')
        self.api('password',current='Prueba1234',password='Nueva1234')
        self.api('logout');self.assertIsNone(self.api()['user'])
        self.login(email='test@example.com',password='Nueva1234')
        self.api('logout')
        self.api('reset',error=True,email='test@example.com',code='0000',password='Nueva12345')
        reset=self.api('reset',email='test@example.com',code=code,password='Nueva12345')
        self.assertNotEqual(reset['recovery'],code)
        self.api('reset',error=True,email='test@example.com',code=code,password='Nueva123456')

    def test_password_and_recovery_from_previous_version(self):
        def previous_hash(value):
            salt = bytes.fromhex('0123456789abcdef0123456789abcdef')
            digest = hashlib.pbkdf2_hmac('sha256', value.encode(), salt, 100000)
            return f'pbkdf2-sha256:100000:{salt.hex()}:{digest.hex()}'

        email = 'alejandro@example.com'
        old_password = 'Contraseña anterior'
        old_recovery = '1234567890ABCDEF'
        with closing(server.connect()) as db, db:
            db.execute('UPDATE users SET password=?, recovery=? WHERE email=?', (
                previous_hash(old_password), previous_hash(old_recovery), email,
            ))

        self.assertEqual(self.login(email=email, password=old_password)['user']['name'], 'Alejandro')
        reset = self.api('reset', email=email, code=old_recovery, password='Contraseña nueva')
        self.assertNotEqual(reset['recovery'], old_recovery)
        self.login(email=email, password='Contraseña nueva')

    def test_local_origin_and_host(self):
        payload = {'action': 'login', 'email': 'alejandro@example.com', 'password': 'Roomity2026'}
        req = urllib.request.Request(
            self.url + '/api/action',
            data=json.dumps(payload).encode(),
            headers={'Content-Type': 'application/json', 'Origin': 'http://example.test'},
        )
        with self.assertRaises(urllib.error.HTTPError) as caught:
            self.client.open(req, timeout=5)
        with caught.exception as response:
            self.assertEqual(response.code, 400)
            self.assertEqual(json.load(response), {'error': 'Origen no permitido.'})

        port = self.httpd.server_port
        with closing(http.client.HTTPConnection('127.0.0.1', port, timeout=5)) as connection:
            connection.request('GET', '/', headers={'Host': 'example.test'})
            with connection.getresponse() as response:
                self.assertEqual(response.status, 400)

    def test_flat_and_shared_tasks(self):
        a=self.register()['state']; uid=a['user']['id']
        self.api('save_task',error=True,name='No permitido',assignee=uid,due='2026-12-05',category='Otros')
        self.api('create_flat',address='Calle Test 1',city='Madrid',postal='28001',code='TEST123')
        flat=self.api()['flat']['id']
        self.api('save_task',error=True,name='',assignee=uid,due='2026-12-05',category='Salón')
        task=self.api('save_task',name='Limpiar el salón',assignee=uid,due='2026-12-05',category='Salón',description='Aspirar')['id']
        second=self.new_client(); self.register(second,email='otro@example.com')
        self.api('join_flat',second,error=True,code='DESCONOCIDO')
        self.api('join_flat',second,code='TEST123')
        self.assertEqual(self.api(client=second)['tasks'][0]['id'],task)
        other=self.api(client=second)['user']['id']
        self.api('save_task',second,id=task,name='Limpiar salón',assignee=other,due='2026-12-06',category='Salón',description='Fregar')
        self.api('task_status',second,id=task,status='Completado')
        t=self.api()['tasks'][0]; self.assertEqual((t['assignee'],t['status']),(other,'Completado'))
        self.api('join_flat',code='ROOMITY')
        self.api('task_status',error=True,id=task,status='Por hacer')
        self.api('switch_flat',id=flat)
        self.assertEqual(self.api()['tasks'][0]['id'],task)
        self.assertEqual(len(self.api()['members']),2)

    def test_expenses_and_payments(self):
        state=self.login(); members=[m['id'] for m in state['members']]; alex,marta,pablo=members
        self.assertEqual(sum(e['amount'] for e in state['expenses']),8299)
        self.assertEqual(state['balances'][0]['balance'],-1266)
        self.api('save_expense',error=True,concept='Compra',amount=0,payer=alex,members=members)
        exp=self.api('save_expense',concept='Compra común',amount=2400,payer=alex,members=members)
        eid=exp['id']; self.assertEqual(sum(e['amount'] for e in exp['state']['expenses']),10699)
        self.api('save_expense',id=eid,concept='Compra común editada',amount=2401,payer=alex,members=members)
        state=self.api(); expense=next(e for e in state['expenses'] if e['id']==eid)
        self.assertEqual(sum(s['amount'] for s in expense['shares']),2401)
        self.assertEqual(sum(b['balance'] for b in state['balances']),0)
        self.api('expense_status',id=eid,status='Completado')
        self.assertEqual(next(e for e in self.api()['expenses'] if e['id']==eid)['status'],'Completado')
        self.api('payment',error=True,sender=pablo,receiver=marta,amount=999999)
        net={b['id']:b['balance'] for b in self.api()['balances']}
        amount=min(-net[pablo],net[marta]); self.assertGreater(amount,0)
        self.api('payment',sender=pablo,receiver=marta,amount=amount)
        final=self.api(); final_net={b['id']:b['balance'] for b in final['balances']}
        self.assertEqual(final_net[pablo],net[pablo]+amount)
        self.assertEqual(final_net[marta],net[marta]-amount)
        self.assertEqual(sum(final_net.values()),0)
        self.assertEqual(len(final['payments']),1)
        # Una cuenta nueva no modifica el reparto histórico.
        new=self.new_client();self.register(new,email='nuevo@example.com');self.api('join_flat',new,code='ROOMITY')
        self.assertEqual(len(next(e for e in self.api()['expenses'] if e['id']==eid)['shares']),3)

    def test_shopping_and_persistence(self):
        self.login()
        self.api('add_shopping',name='Jabón')
        item=next(i for i in self.api()['shopping'] if i['name']=='Jabón')
        self.api('toggle_shopping',id=item['id'])
        other=self.new_client();self.login(other,email='marta@example.com')
        self.assertEqual(next(i for i in self.api(client=other)['shopping'] if i['id']==item['id'])['done'],1)
        self.api('delete_shopping',other,id=item['id'])
        self.assertFalse(any(i['id']==item['id'] for i in self.api()['shopping']))
        with closing(server.connect()) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM shopping').fetchone()[0],3)

    def test_simultaneous_writes(self):
        self.login()
        second = self.new_client()
        self.login(second, email='marta@example.com')
        start = threading.Barrier(2, timeout=5)

        def add_product(client, name):
            start.wait()
            self.api('add_shopping', client, name=name)

        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(add_product, self.client, 'Café')
            other = pool.submit(add_product, second, 'Leche')
            first.result(timeout=10)
            other.result(timeout=10)

        names = {item['name'] for item in self.api()['shopping']}
        self.assertTrue({'Café', 'Leche'} <= names)

    def test_reopening_preserves_session_and_changes(self):
        self.login()
        self.api('add_shopping', name='Café para la presentación')
        self.stop_server()
        self.start_server()

        state = self.api()
        self.assertEqual(state['user']['name'], 'Alejandro')
        self.assertIn('Café para la presentación', {item['name'] for item in state['shopping']})

    def test_split_cents(self):
        for total in range(1,100):
            parts=server.split_amount(total,[1,2,3])
            self.assertEqual(sum(a for _,a in parts),total)
            self.assertLessEqual(max(a for _,a in parts)-min(a for _,a in parts),1)

if __name__=='__main__':
    unittest.main()
