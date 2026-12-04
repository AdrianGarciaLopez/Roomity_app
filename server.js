import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createWorker } from './src/worker.mjs';

const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('El puerto debe ser un número entero entre 0 y 65535.');
}

const databasePath = resolve(process.env.ROOMITY_DB || fileURLToPath(new URL('./.local/roomity.sqlite', import.meta.url)));
mkdirSync(dirname(databasePath), { recursive: true });
const database = new DatabaseSync(databasePath);
database.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE;');
try {
  const table = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'roomity_state'").get();
  if (!table) database.exec(readFileSync(new URL('./drizzle/0000_roomity.sql', import.meta.url), 'utf8'));
  database.exec('COMMIT;');
} catch (error) {
  database.exec('ROLLBACK;');
  database.close();
  throw error;
}

// El adaptador conecta la API web con la base de datos SQLite local.
const storage = {
  prepare(sql) {
    const statement = database.prepare(sql);
    function withValues(values) {
      return {
        first: () => statement.get(...values) ?? null,
        run: () => ({ meta: { changes: statement.run(...values).changes } }),
      };
    }
    return { ...withValues([]), bind: (...values) => withValues(values) };
  },
};

const staticDirectory = new URL('./static/', import.meta.url);
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};
const assets = {};
for (const file of readdirSync(staticDirectory, { withFileTypes: true })) {
  const type = contentTypes[extname(file.name)];
  if (file.isFile() && type) {
    assets[`/${file.name}`] = { type, body: readFileSync(new URL(encodeURIComponent(file.name), staticDirectory)) };
  }
}
assets['/'] = assets['/index.html'];
const app = createWorker(assets);
const environment = { DB: storage, accessGranted: true };

const server = createServer(async (incoming, outgoing) => {
  const authority = `${host}:${server.address().port}`;
  if (incoming.headers.host !== authority || !incoming.url?.startsWith('/')) {
    outgoing.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    outgoing.end('Abre ROOMITY con la dirección local indicada en la consola.');
    return;
  }

  try {
    const headers = new Headers(incoming.headers);
    const options = { method: incoming.method, headers };
    if (incoming.method !== 'GET' && incoming.method !== 'HEAD') {
      options.body = Readable.toWeb(incoming);
      options.duplex = 'half';
    }
    const response = await app.fetch(new Request(`http://${authority}${incoming.url}`, options), environment);
    for (const [name, value] of response.headers) {
      if (name !== 'set-cookie') outgoing.setHeader(name, value);
    }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) {
      // El servidor de desarrollo utiliza HTTP y solo escucha en este ordenador.
      outgoing.setHeader('Set-Cookie', cookies.map(cookie => cookie.replace(/; Secure(?=;|$)/, '')));
    }
    const body = response.body === null ? undefined : Buffer.from(await response.arrayBuffer());
    outgoing.writeHead(response.status);
    outgoing.end(body);
  } catch (error) {
    console.error('Error en el servidor local:', error);
    outgoing.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    outgoing.end('No se pudo completar la solicitud.');
  }
});

server.once('close', () => database.close());
process.once('SIGINT', () => server.close());
process.once('SIGTERM', () => server.close());

server.listen(port, host, () => {
  console.log(`ROOMITY disponible en http://${host}:${server.address().port}`);
});
