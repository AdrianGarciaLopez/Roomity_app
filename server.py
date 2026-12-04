"""ROOMITY: servidor HTTP y persistencia SQLite, sin dependencias externas."""
import argparse
import errno
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import socket
import sys
import webbrowser
from contextlib import closing
from datetime import date, timedelta
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from migrate_local import import_previous_database

ROOT = Path(__file__).resolve().parent
APP_FOLDER = Path(sys.executable).resolve().parent if getattr(sys, 'frozen', False) else ROOT
DB = Path(os.environ.get('ROOMITY_DB', APP_FOLDER / '.local' / 'roomity.db'))
LEGACY_DB = DB.with_name('roomity.sqlite')
if DB.resolve() == LEGACY_DB.resolve():
    DB = LEGACY_DB.with_name('roomity.db')
HOST = '127.0.0.1'
DEFAULT_PORT = 4173
STATUS = ('Por hacer', 'Completado', 'Muy retrasado')
CATEGORIES = ('Baño', 'Cocina', 'Salón', 'Otros')
STATIC_TYPES = {
    'index.html': 'text/html; charset=utf-8',
    'app.js': 'application/javascript; charset=utf-8',
    'styles.css': 'text/css; charset=utf-8',
    'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
    'sw.js': 'application/javascript; charset=utf-8',
    'offline.html': 'text/html; charset=utf-8',
}
STATIC_TYPES.update(dict.fromkeys((
    'logo.png', 'symbol.png', 'wordmark.png', 'icon-180.png', 'icon-192.png', 'icon-512.png',
), 'image/png'))

class Problem(Exception):
    pass

def require(condition, message):
    if not condition:
        raise Problem(message)

def clean(value, label, maximum=100):
    require(isinstance(value, str) and 0 < len(value.strip()) <= maximum, f'Revisa {label}.')
    return value.strip()

def password_hash(password):
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 300_000).hex()
    return f'{salt}:{digest}'

def verify(password, encoded):
    if not isinstance(password, str) or len(password) > 128 or not encoded:
        return False
    parts = encoded.split(':')
    if len(parts) == 2:
        salt, digest = parts
        iterations = 300_000
    elif len(parts) == 4 and parts[:2] == ['pbkdf2-sha256', '100000']:
        _, _, salt, digest = parts
        iterations = 100_000
    else:
        return False
    if not re.fullmatch(r'[0-9a-f]{32}', salt) or not re.fullmatch(r'[0-9a-f]{64}', digest):
        return False
    actual = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), iterations).hex()
    return hmac.compare_digest(actual, digest)

def valid_password(p):
    require(isinstance(p, str) and 8 <= len(p) <= 128, 'La contraseña debe tener entre 8 y 128 caracteres.')
    return p

def email_value(value):
    value = clean(value, 'el correo electrónico', 160).lower()
    require(re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', value), 'Introduce un correo electrónico válido.')
    return value

def connect():
    db = sqlite3.connect(DB, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys = ON')
    return db

def split_amount(amount, members):
    """Distribuye céntimos sobrantes desde el último integrante, sin perder dinero."""
    base, rest = divmod(amount, len(members))
    return [(member, base + int(i >= len(members)-rest)) for i, member in enumerate(members)]

def balances(members, expenses, payments):
    result = {m['id']: {'id': m['id'], 'name': m['name'], 'paid': 0, 'share': 0, 'balance': 0} for m in members}
    for e in expenses:
        result[e['payer']]['paid'] += e['amount']
        for s in e['shares']:
            result[s['user_id']]['share'] += s['amount']
    for m in result.values():
        m['balance'] = m['paid'] - m['share']
    for p in payments:
        result[p['sender']]['balance'] += p['amount']
        result[p['receiver']]['balance'] -= p['amount']
    return list(result.values())

def init_db():
    DB.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as db, db:
        db.executescript('''
        CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone TEXT NOT NULL, password TEXT NOT NULL, recovery TEXT NOT NULL, active_flat INTEGER);
        CREATE TABLE IF NOT EXISTS flats(id INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT NOT NULL, city TEXT NOT NULL, postal TEXT NOT NULL, code TEXT UNIQUE NOT NULL);
        CREATE TABLE IF NOT EXISTS members(flat_id INTEGER REFERENCES flats(id), user_id INTEGER REFERENCES users(id), PRIMARY KEY(flat_id,user_id));
        CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), created TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, flat_id INTEGER REFERENCES flats(id), name TEXT NOT NULL, assignee INTEGER REFERENCES users(id), due TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, status TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY AUTOINCREMENT, flat_id INTEGER REFERENCES flats(id), concept TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), payer INTEGER REFERENCES users(id), day TEXT NOT NULL, status TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS shares(expense_id INTEGER REFERENCES expenses(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id), amount INTEGER NOT NULL, PRIMARY KEY(expense_id,user_id));
        CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY AUTOINCREMENT, flat_id INTEGER REFERENCES flats(id), sender INTEGER REFERENCES users(id), receiver INTEGER REFERENCES users(id), amount INTEGER NOT NULL CHECK(amount>0), day TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS shopping(id INTEGER PRIMARY KEY AUTOINCREMENT, flat_id INTEGER REFERENCES flats(id), name TEXT NOT NULL, done INTEGER DEFAULT 0);
        ''')
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM users LIMIT 1').fetchone():
            return
        if import_previous_database(db, LEGACY_DB):
            return
        flat = db.execute('INSERT INTO flats(address,city,postal,code) VALUES(?,?,?,?)', ('Calle Mayor, 12, 2º A','Madrid','28013','ROOMITY')).lastrowid
        people = []
        demo_password = password_hash('Roomity2026')
        for name, email in [('Alejandro','alejandro@example.com'),('Marta','marta@example.com'),('Pablo','pablo@example.com')]:
            uid = db.execute('INSERT INTO users(name,email,phone,password,recovery,active_flat) VALUES(?,?,?,?,?,?)', (name,email,'',demo_password,password_hash(secrets.token_hex(12)),flat)).lastrowid
            people.append(uid)
            db.execute('INSERT INTO members VALUES(?,?)',(flat,uid))
        today = date.today()
        for name, who, due, cat in [('Limpiar el baño',people[0],today,'Baño'),('Limpiar la cocina',people[1],today+timedelta(days=3),'Cocina')]:
            db.execute('INSERT INTO tasks(flat_id,name,assignee,due,category,description,status) VALUES(?,?,?,?,?,?,?)',(flat,name,who,due.isoformat(),cat,'','Por hacer'))
        for concept, amount, payer, days in [('Utensilios varios',3799,people[1],7),('Productos de limpieza',1500,people[0],4),('Compra semanal',3000,people[1],0)]:
            eid = db.execute('INSERT INTO expenses(flat_id,concept,amount,payer,day,status) VALUES(?,?,?,?,?,?)',(flat,concept,amount,payer,(today-timedelta(days=days)).isoformat(),'Por hacer')).lastrowid
            db.executemany('INSERT INTO shares VALUES(?,?,?)', [(eid,u,a) for u,a in split_amount(amount,people)])
        db.executemany('INSERT INTO shopping(flat_id,name) VALUES(?,?)', [(flat,x) for x in ('Detergente','Papel','Lavavajillas')])

def rows(db, sql, args=()):
    return [dict(row) for row in db.execute(sql,args)]

def get_user(db, token):
    return db.execute('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND datetime(s.created) > datetime(\'now\',\'-30 days\')',(token,)).fetchone()

def get_state(db, user):
    public = {k:user[k] for k in ('id','name','email','phone','active_flat')}
    flats = rows(db,'SELECT f.* FROM flats f JOIN members m ON m.flat_id=f.id WHERE m.user_id=? ORDER BY f.id',(user['id'],))
    flat = next((f for f in flats if f['id']==user['active_flat']),None)
    state = dict(user=public,flats=flats,flat=flat,members=[],tasks=[],expenses=[],payments=[],shopping=[],balances=[])
    if not flat:
        return state
    fid = flat['id']
    state['members'] = rows(db,'SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE m.flat_id=? ORDER BY u.id',(fid,))
    state['tasks'] = rows(db,'SELECT id,name,assignee,due,category,description,status FROM tasks WHERE flat_id=? ORDER BY due,id',(fid,))
    state['expenses'] = rows(db,'SELECT id,concept,amount,payer,day,status FROM expenses WHERE flat_id=? ORDER BY id DESC',(fid,))
    for e in state['expenses']:
        e['shares'] = rows(db,'SELECT user_id,amount FROM shares WHERE expense_id=? ORDER BY user_id',(e['id'],))
    state['payments'] = rows(db,'SELECT id,sender,receiver,amount,day FROM payments WHERE flat_id=? ORDER BY id DESC',(fid,))
    state['shopping'] = rows(db,'SELECT id,name,done FROM shopping WHERE flat_id=? ORDER BY done,id',(fid,))
    state['balances'] = balances(state['members'],state['expenses'],state['payments'])
    return state

def integer(value, label):
    require(type(value) is int, f'Revisa {label}.')
    return value

def record(db, table, fid, ident):
    # table only comes from fixed server-side names.
    row = db.execute(f'SELECT * FROM {table} WHERE id=? AND flat_id=?',(integer(ident,'el elemento'),fid)).fetchone()
    require(row is not None, 'El elemento ya no existe en este piso.')
    return row

def action(db, user, name, data):
    uid = user['id']
    if name == 'profile':
        email = email_value(data.get('email'))
        require(not db.execute('SELECT 1 FROM users WHERE email=? AND id<>?',(email,uid)).fetchone(),'Ese correo ya está registrado.')
        phone = data.get('phone','').strip()
        require(len(phone)<=30 and (not phone or re.fullmatch(r'[+\d ()-]{6,30}',phone)), 'Introduce un teléfono válido.')
        db.execute('UPDATE users SET name=?,email=?,phone=? WHERE id=?',(clean(data.get('name'),'el nombre'),email,phone,uid))
    elif name == 'password':
        require(verify(data.get('current'),user['password']),'La contraseña actual no es correcta.')
        db.execute('UPDATE users SET password=? WHERE id=?',(password_hash(valid_password(data.get('password'))),uid))
    elif name == 'recovery':
        require(verify(data.get('current'),user['password']),'La contraseña actual no es correcta.')
        code = secrets.token_hex(8).upper()
        db.execute('UPDATE users SET recovery=? WHERE id=?',(password_hash(code),uid))
        return {'recovery':code}
    elif name == 'create_flat':
        code = clean(data.get('code'),'el código').upper()
        require(re.fullmatch(r'[A-Z0-9-]{4,24}',code),'El código debe tener 4–24 letras, números o guiones.')
        require(not db.execute('SELECT 1 FROM flats WHERE code=?',(code,)).fetchone(),'El código ya está en uso.')
        postal = clean(data.get('postal'),'el código postal',10)
        require(re.fullmatch(r'\d{5}',postal),'Introduce un código postal de 5 cifras.')
        fid = db.execute('INSERT INTO flats(address,city,postal,code) VALUES(?,?,?,?)',(clean(data.get('address'),'la dirección',180),clean(data.get('city'),'la ciudad'),postal,code)).lastrowid
        db.execute('INSERT INTO members VALUES(?,?)',(fid,uid))
        db.execute('UPDATE users SET active_flat=? WHERE id=?',(fid,uid))
    elif name == 'join_flat':
        code = clean(data.get('code'),'el código').upper()
        flat = db.execute('SELECT id FROM flats WHERE code=?',(code,)).fetchone()
        require(flat is not None,'No existe un piso con ese código.')
        fid = flat['id']
        db.execute('INSERT OR IGNORE INTO members VALUES(?,?)',(fid,uid))
        db.execute('UPDATE users SET active_flat=? WHERE id=?',(fid,uid))
    elif name == 'switch_flat':
        fid = integer(data.get('id'),'el piso')
        require(db.execute('SELECT 1 FROM members WHERE flat_id=? AND user_id=?',(fid,uid)).fetchone(),'No perteneces a ese piso.')
        db.execute('UPDATE users SET active_flat=? WHERE id=?',(fid,uid))
    else:
        fid = user['active_flat']
        require(data.get('flat_id', fid) == fid, 'El piso activo ha cambiado. Vuelve a abrir la sección.')
        require(fid is not None and db.execute('SELECT 1 FROM members WHERE flat_id=? AND user_id=?',(fid,uid)).fetchone(),'Primero crea o únete a un piso.')
        member_ids = [r[0] for r in db.execute('SELECT user_id FROM members WHERE flat_id=? ORDER BY user_id',(fid,))]
        if name == 'save_task':
            title = clean(data.get('name'),'el nombre de la tarea')
            who = integer(data.get('assignee'),'el responsable')
            require(who in member_ids,'Selecciona un integrante del piso.')
            try:
                due = date.fromisoformat(data.get('due','')).isoformat()
            except (TypeError,ValueError):
                raise Problem('Selecciona una fecha válida.')
            category = data.get('category')
            require(category in CATEGORIES,'Selecciona una etiqueta válida.')
            description = data.get('description','').strip()
            require(len(description)<=1000,'La descripción es demasiado larga.')
            ident = data.get('id')
            if ident is not None:
                record(db,'tasks',fid,ident)
                db.execute('UPDATE tasks SET name=?,assignee=?,due=?,category=?,description=? WHERE id=?',(title,who,due,category,description,ident))
            else:
                ident = db.execute('INSERT INTO tasks(flat_id,name,assignee,due,category,description,status) VALUES(?,?,?,?,?,?,?)',(fid,title,who,due,category,description,'Por hacer')).lastrowid
            return {'id':ident}
        if name == 'save_expense':
            concept = clean(data.get('concept'),'el concepto')
            amount = integer(data.get('amount'),'el importe')
            require(0 < amount <= 100_000_000,'El importe debe ser mayor que cero y no superar 1.000.000 €.')
            payer = integer(data.get('payer'),'quién ha pagado')
            selected = data.get('members')
            require(payer in member_ids,'Selecciona quién ha pagado.')
            require(isinstance(selected,list) and selected and all(type(x) is int and x in member_ids for x in selected),'Selecciona al menos un integrante para el reparto.')
            selected = sorted(set(selected))
            ident = data.get('id')
            if ident is not None:
                record(db,'expenses',fid,ident)
                db.execute('UPDATE expenses SET concept=?,amount=?,payer=? WHERE id=?',(concept,amount,payer,ident))
                db.execute('DELETE FROM shares WHERE expense_id=?',(ident,))
            else:
                ident = db.execute('INSERT INTO expenses(flat_id,concept,amount,payer,day,status) VALUES(?,?,?,?,?,?)',(fid,concept,amount,payer,date.today().isoformat(),'Por hacer')).lastrowid
            db.executemany('INSERT INTO shares VALUES(?,?,?)',[(ident,u,a) for u,a in split_amount(amount,selected)])
            return {'id':ident}
        if name in ('task_status','expense_status'):
            table = 'tasks' if name=='task_status' else 'expenses'
            ident = record(db,table,fid,data.get('id'))['id']
            status = data.get('status')
            require(status in STATUS,'Estado no válido.')
            db.execute(f'UPDATE {table} SET status=? WHERE id=?',(status,ident))
        elif name == 'payment':
            sender = integer(data.get('sender'),'quién paga')
            receiver = integer(data.get('receiver'),'quién recibe')
            amount = integer(data.get('amount'),'el importe')
            require(sender!=receiver and sender in member_ids and receiver in member_ids,'Selecciona dos integrantes distintos.')
            net = {r['id']:r['balance'] for r in get_state(db,user)['balances']}
            require(0 < amount <= min(-net[sender],net[receiver]),'El importe supera la deuda pendiente o los saldos han cambiado.')
            db.execute('INSERT INTO payments(flat_id,sender,receiver,amount,day) VALUES(?,?,?,?,?)',(fid,sender,receiver,amount,date.today().isoformat()))
        elif name == 'add_shopping':
            db.execute('INSERT INTO shopping(flat_id,name) VALUES(?,?)',(fid,clean(data.get('name'),'el producto')))
        elif name in ('toggle_shopping','delete_shopping'):
            item = record(db,'shopping',fid,data.get('id'))
            if name=='toggle_shopping':
                db.execute('UPDATE shopping SET done=? WHERE id=?',(1-item['done'],item['id']))
            else:
                db.execute('DELETE FROM shopping WHERE id=?',(item['id'],))
        else:
            raise Problem('Acción no disponible.')
    return {}

class LocalServer(ThreadingHTTPServer):
    def server_bind(self):
        if os.name == 'nt':
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class Handler(BaseHTTPRequestHandler):
    def valid_host(self):
        if self.headers.get('Host') == f'{HOST}:{self.server.server_port}':
            return True
        self.respond(400, {'error': 'Abre ROOMITY con la dirección de la consola.'})
        return False

    def respond(self, code, payload, cookie=None):
        body = json.dumps(payload,ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        self.send_header('Content-Length',str(len(body)))
        if cookie is not None:
            self.send_header('Set-Cookie',f'roomity={cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age={2592000 if cookie else 0}')
        self.end_headers()
        self.wfile.write(body)

    def token(self):
        try:
            cookie = SimpleCookie(self.headers.get('Cookie',''))
        except CookieError:
            return ''
        return cookie['roomity'].value if 'roomity' in cookie else ''

    def do_GET(self):
        if not self.valid_host():
            return
        path = urlparse(self.path).path
        if path == '/api/state':
            with closing(connect()) as db:
                db.execute('BEGIN')
                user = get_user(db,self.token())
                state = get_state(db, user) if user else {'user': None}
            self.respond(200, state)
            return
        if path == '/api/action':
            self.respond(405, {'error': 'Método no permitido.'})
            return
        self.send_asset(path)

    def do_HEAD(self):
        if self.valid_host():
            self.send_asset(urlparse(self.path).path, head_only=True)

    def send_asset(self, path, head_only=False):
        filename = 'index.html' if path == '/' else path[1:]
        mime = STATIC_TYPES.get(filename)
        if mime is None:
            self.send_error(404)
            return
        content = (ROOT / 'static' / filename).read_bytes()
        self.send_response(200)
        self.send_header('Content-Type',mime)
        self.send_header('Cache-Control','no-cache')
        self.send_header('Content-Length',str(len(content)))
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        self.end_headers()
        if not head_only:
            self.wfile.write(content)

    def do_POST(self):
        if not self.valid_host():
            return
        path = urlparse(self.path).path
        if path == '/api/state':
            self.respond(405, {'error': 'Método no permitido.'})
            return
        if path != '/api/action':
            self.send_error(404)
            return
        try:
            origin = self.headers.get('Origin')
            require(not origin or origin == f'http://{HOST}:{self.server.server_port}', 'Origen no permitido.')
            require(self.headers.get_content_type() == 'application/json', 'Formato no válido.')
            size = int(self.headers.get('Content-Length','0'))
            require(0 < size <= 100_000,'Solicitud demasiado grande o vacía.')
            data = json.loads(self.rfile.read(size))
            require(isinstance(data,dict),'Formato no válido.')
            name = data.get('action')
            cookie = None
            with closing(connect()) as db, db:
                db.execute('BEGIN IMMEDIATE')
                user = get_user(db,self.token())
                extra = {}
                if name in ('login','register','reset'):
                    email = email_value(data.get('email'))
                    account = db.execute('SELECT * FROM users WHERE email=?',(email,)).fetchone()
                    if name=='login':
                        require(account and verify(data.get('password'),account['password']),'Correo o contraseña incorrectos.')
                        uid = account['id']
                    elif name=='register':
                        require(not account,'Ya existe una cuenta con ese correo.')
                        password = valid_password(data.get('password'))
                        phone = clean(data.get('phone'),'el número de teléfono',30)
                        require(re.fullmatch(r'[+\d ()-]{6,30}',phone),'Introduce un número de teléfono válido.')
                        recovery = secrets.token_hex(8).upper()
                        uid = db.execute('INSERT INTO users(name,email,phone,password,recovery) VALUES(?,?,?,?,?)',(clean(data.get('name'),'el nombre'),email,phone,password_hash(password),password_hash(recovery))).lastrowid
                        extra['recovery'] = recovery
                    else:
                        require(account and verify(str(data.get('code','')).strip().upper(),account['recovery']),'Correo o código de recuperación incorrectos.')
                        recovery = secrets.token_hex(8).upper()
                        uid = account['id']
                        db.execute('UPDATE users SET password=?,recovery=? WHERE id=?',(password_hash(valid_password(data.get('password'))),password_hash(recovery),uid))
                        db.execute('DELETE FROM sessions WHERE user_id=?',(uid,))
                        extra['recovery'] = recovery
                    db.execute("DELETE FROM sessions WHERE token=? OR datetime(created) <= datetime('now','-30 days')", (self.token(),))
                    cookie = secrets.token_urlsafe(32)
                    db.execute('INSERT INTO sessions(token,user_id) VALUES(?,?)',(cookie,uid))
                    user = db.execute('SELECT * FROM users WHERE id=?',(uid,)).fetchone()
                elif name=='logout':
                    db.execute('DELETE FROM sessions WHERE token=?',(self.token(),))
                    user, cookie = None, ''
                else:
                    require(user is not None,'Inicia sesión para continuar.')
                    extra = action(db,user,name,data)
                    user = db.execute('SELECT * FROM users WHERE id=?',(user['id'],)).fetchone()
                result = get_state(db,user) if user else {'user':None}
            self.respond(200,{'state':result,**extra},cookie)
        except Problem as e:
            self.respond(400,{'error':str(e)})
        except (ValueError,TypeError,AttributeError,sqlite3.IntegrityError):
            self.respond(400,{'error':'Revisa los datos introducidos.'})
        except Exception as e:
            print('Error:',repr(e))
            self.respond(500,{'error':'No se ha podido guardar. Inténtalo de nuevo.'})

def open_server(port):
    try:
        return LocalServer((HOST, DEFAULT_PORT if port is None else port), Handler)
    except OSError as error:
        busy_port = error.errno in (errno.EADDRINUSE, 10048, 10013)
        if port is not None or not busy_port:
            raise
        return LocalServer((HOST, 0), Handler)


def main():
    parser = argparse.ArgumentParser(description='ROOMITY para este ordenador')
    parser.add_argument('--port', type=int, help='Puerto local (0 elige uno disponible)')
    parser.add_argument('--no-browser', action='store_true', help='Inicia ROOMITY sin abrir el navegador')
    args = parser.parse_args()
    if args.port is not None and not 0 <= args.port <= 65535:
        parser.error('El puerto debe estar entre 0 y 65535.')
    try:
        init_db()
        with open_server(args.port) as server:
            url = f'http://{HOST}:{server.server_port}/'
            print(f'ROOMITY está abierta en {url}', flush=True)
            print('Mantén esta ventana abierta mientras uses ROOMITY.', flush=True)
            if not args.no_browser:
                webbrowser.open(url)
            server.serve_forever()
    except KeyboardInterrupt:
        return 0
    except (OSError, sqlite3.Error, RuntimeError) as error:
        print(f'No se pudo iniciar ROOMITY. {error}', file=sys.stderr, flush=True)
        if getattr(sys, 'frozen', False) and not args.no_browser:
            input('Pulsa Intro para salir.')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
