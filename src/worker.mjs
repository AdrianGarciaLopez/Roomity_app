import { accountActions, applyAccountAction, createDemoDatabase, getUser } from './accounts.mjs';
import { applyAction, getState, Problem, requireValue } from './domain.mjs';

const MAX_BODY_BYTES = 100_000;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const securityHeaders = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };

function json(body, status = 200, cookie) {
  const headers = new Headers({ ...securityHeaders, 'Cache-Control': 'no-store' });
  if (cookie !== undefined) {
    headers.set('Set-Cookie', `roomity=${cookie}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${cookie ? SESSION_SECONDS : 0}`);
  }
  return Response.json(body, { status, headers });
}

function sessionToken(request) {
  return request.headers.get('Cookie')?.match(/(?:^|;\s*)roomity=([A-Za-z0-9_-]+)(?:;|$)/)?.[1] ?? '';
}

async function readAction(request, url) {
  const origin = request.headers.get('Origin');
  requireValue(!origin || origin === url.origin, 'Origen no permitido.');
  requireValue(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() === 'application/json', 'Formato no válido.');
  const sizeError = 'Solicitud demasiado grande o vacía.';
  requireValue(request.body && Number(request.headers.get('Content-Length')) <= MAX_BODY_BYTES, sizeError);

  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.byteLength > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Problem(sizeError);
    }
    bytes.set(value, length);
    length += value.byteLength;
  }
  requireValue(length > 0, sizeError);

  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
  } catch {
    throw new Problem('Revisa los datos introducidos.');
  }
  requireValue(data && typeof data === 'object' && !Array.isArray(data), 'Formato no válido.');
  return data;
}

function readSnapshot(database) {
  return database.prepare('SELECT revision, payload FROM roomity_state WHERE id = 1').first();
}

async function ensureSnapshot(database) {
  const snapshot = await readSnapshot(database);
  if (snapshot) return snapshot;

  const payload = JSON.stringify(await createDemoDatabase());
  const result = await database.prepare('INSERT OR IGNORE INTO roomity_state (id, revision, payload) VALUES (1, 0, ?)')
    .bind(payload).run();
  return result.meta.changes ? { revision: 0, payload } : readSnapshot(database);
}

async function mutate(database, token, data) {
  let snapshot = await ensureSnapshot(database);
  for (let attempt = 0; attempt < 8; attempt++) {
    const db = JSON.parse(snapshot.payload);
    let user = getUser(db, token);
    let extras, cookie;

    if (accountActions.has(data.action)) {
      ({ user, extras, cookie } = await applyAccountAction(db, user, token, data.action, data));
    } else {
      requireValue(user, 'Inicia sesión para continuar.');
      extras = applyAction(db, user, data.action, data);
    }

    const state = getState(db, user);
    const result = await database.prepare('UPDATE roomity_state SET payload = ?, revision = revision + 1 WHERE id = 1 AND revision = ?')
      .bind(JSON.stringify(db), snapshot.revision).run();
    if (result.meta.changes) return json({ state, ...extras }, 200, cookie);
    snapshot = await readSnapshot(database);
  }
  return json({ error: 'Hay otro cambio en curso. Inténtalo de nuevo.' }, 409);
}

export function createWorker(assets) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const { pathname } = url;
      const { method } = request;
      if (pathname === '/api/state' || pathname === '/api/action') {
        if (env.accessGranted !== true) {
          return json({ error: 'Inicia sesión para abrir ROOMITY.' }, 401);
        }
        try {
          const token = sessionToken(request);
          if (pathname === '/api/state' && method === 'GET') {
            if (!token) return json({ user: null });
            const snapshot = await readSnapshot(env.DB);
            if (!snapshot) return json({ user: null });
            const db = JSON.parse(snapshot.payload);
            return json(getState(db, getUser(db, token)));
          }
          if (pathname === '/api/action' && method === 'POST') {
            return await mutate(env.DB, token, await readAction(request, url));
          }
          return json({ error: 'Método no permitido.' }, 405);
        } catch (error) {
          if (error instanceof Problem) return json({ error: error.message }, 400);
          console.error('ROOMITY API:', error instanceof Error ? error.name : 'Error');
          return json({ error: 'No se ha podido completar la solicitud. Inténtalo de nuevo.' }, 500);
        }
      }

      const asset = Object.hasOwn(assets, pathname) ? assets[pathname] : null;
      if ((method === 'GET' || method === 'HEAD') && asset) {
        return new Response(method === 'HEAD' ? null : asset.body, {
          headers: { ...securityHeaders, 'Content-Type': asset.type, 'Cache-Control': 'no-cache' },
        });
      }
      return new Response('Página no encontrada.', { status: 404, headers: securityHeaders });
    },
  };
}
