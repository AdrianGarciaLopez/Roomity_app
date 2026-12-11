import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStorage } from './src/storage.mjs';
import { createWorker } from './src/worker.mjs';

const host = '127.0.0.1';
const defaultPort = 4173;
const contentTypes = {
  'index.html': 'text/html; charset=utf-8',
  'offline.html': 'text/html; charset=utf-8',
  'app.js': 'application/javascript; charset=utf-8',
  'sw.js': 'application/javascript; charset=utf-8',
  'styles.css': 'text/css; charset=utf-8',
  'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
  'icon-180.png': 'image/png',
  'icon-192.png': 'image/png',
  'icon-512.png': 'image/png',
  'logo.png': 'image/png',
  'symbol.png': 'image/png',
  'wordmark.png': 'image/png',
};

const project = new URL('./', import.meta.url);
const executable = Deno.execPath();
const directory = /^deno(?:\.exe)?$/i.test(basename(executable))
  ? fileURLToPath(project)
  : dirname(executable);

const portIndex = Deno.args.indexOf('--port');
const requestedPort = portIndex < 0 ? null : Number(Deno.args[portIndex + 1]);
if (requestedPort !== null && (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535)) {
  throw new Error('El puerto debe estar entre 0 y 65535.');
}

const assets = Object.fromEntries(Object.entries(contentTypes).map(([name, type]) => [
  `/${name}`, { type, body: Deno.readFileSync(new URL(`static/${name}`, project)) },
]));
assets['/'] = assets['/index.html'];

const explicitDatabase = Deno.env.get('ROOMITY_DB');
const databaseFile = explicitDatabase ? resolve(explicitDatabase) : null;
const { database, DB } = openStorage(databaseFile ? dirname(databaseFile) : join(directory, '.local'),
  databaseFile ? { filename: basename(databaseFile) } : undefined);

const application = createWorker(assets);
const environment = { DB, accessGranted: true };
const controller = new AbortController();
let authority;

async function handle(request) {
  if (request.headers.get('Host') !== authority) {
    return new Response('Abre ROOMITY con la dirección de la consola.', { status: 400 });
  }
  const response = await application.fetch(request, environment);
  const cookie = response.headers.get('Set-Cookie');
  // El navegador se conecta por HTTP al servidor del mismo ordenador.
  if (cookie) response.headers.set('Set-Cookie', cookie.replace(/; Secure(?=;|$)/, ''));
  return response;
}

function start(port) {
  return Deno.serve({
    hostname: host,
    port,
    signal: controller.signal,
    onListen(address) {
      authority = `${host}:${address.port}`;
      const url = `http://${authority}/`;
      console.log(`ROOMITY está abierta en ${url}`);
      console.log('Mantén esta ventana abierta mientras uses ROOMITY.');
      if (!Deno.args.includes('--no-browser')) {
        try {
          new Deno.Command('explorer.exe', { args: [url] }).spawn().unref();
        } catch {
          console.log(`Abre ${url} en tu navegador.`);
        }
      }
    },
  }, handle);
}

try {
  let server;
  try {
    server = start(requestedPort ?? defaultPort);
  } catch (error) {
    const portUnavailable = error instanceof Deno.errors.AddrInUse || error instanceof Deno.errors.PermissionDenied;
    if (requestedPort !== null || !portUnavailable) throw error;
    server = start(0);
  }
  Deno.addSignalListener('SIGINT', () => controller.abort());
  await server.finished;
} finally {
  database.close();
}
