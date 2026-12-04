import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const project = new URL('../', import.meta.url);

async function startServer(dbPath, stops) {
    const child = spawn(process.execPath, ['server.js'], {
        cwd: project,
        env: { ...process.env, PORT: '0', ROOMITY_DB: dbPath },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
    });
    const closed = new Promise(resolve => child.once('close', resolve));
    async function stop() {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        await closed;
    }
    stops.push(stop);

    let stdout = '';
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    let timer;
    try {
        const origin = await new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(new Error(`ROOMITY no inició a tiempo.\n${stderr}`)), 8000);
            child.once('error', reject);
            child.once('close', code => reject(new Error(`ROOMITY cerró con código ${code}.\n${stderr}`)));
            child.stdout.setEncoding('utf8').on('data', chunk => {
                stdout += chunk;
                const address = stdout.match(/http:\/\/127\.0\.0\.1:[0-9]+(?=\s)/)?.[0];
                if (address) resolve(address);
            });
        });
        return { origin, stop };
    } finally {
        clearTimeout(timer);
    }
}

function forgedHostStatus(origin) {
    return new Promise((resolve, reject) => {
        get(`${origin}/api/state`, { headers: { Host: 'otro.example.test' } }, response => {
            response.resume();
            response.once('end', () => resolve(response.statusCode));
            response.once('error', reject);
        }).once('error', reject);
    });
}

test('ROOMITY sirve los archivos del iPhone y conserva datos tras reiniciar en Windows', { timeout: 20000 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'roomity-test-'));
    const database = join(directory, 'roomity.sqlite');
    const stops = [];
    t.after(async () => {
        await Promise.all(stops.map(stop => stop()));
        await Promise.all(['', '-journal', '-shm', '-wal'].map(suffix => rm(database + suffix, { force: true })));
        await rmdir(directory);
    });

    const first = await startServer(database, stops);
    const assets = [
        ['/', 'index.html', /^text\/html\b/],
        ['/manifest.webmanifest', 'manifest.webmanifest', /^application\/manifest\+json\b/],
        ['/icon-180.png', 'icon-180.png', /^image\/png\b/],
        ['/sw.js', 'sw.js', /javascript\b/],
    ];
    for (const [path, name, mime] of assets) {
        const response = await fetch(first.origin + path);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('Content-Type'), mime);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(new URL(`static/${name}`, project)));
    }

    const login = { action: 'login', email: 'alejandro@example.com', password: 'Roomity2026' };
    function post(data, headers) {
        return fetch(`${first.origin}/api/action`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: first.origin, ...headers },
            body: JSON.stringify(data),
        });
    }

    const crossOrigin = await post(login, { Origin: 'https://otro.example.test' });
    assert.equal(crossOrigin.status, 400);
    assert.deepEqual(await crossOrigin.json(), { error: 'Origen no permitido.' });
    const blockedHost = await forgedHostStatus(first.origin);
    assert.ok(blockedHost >= 400 && blockedHost < 500);

    const signedIn = await post(login);
    assert.equal(signedIn.status, 200);
    const setCookie = signedIn.headers.get('Set-Cookie');
    assert.match(setCookie, /^roomity=[^;]+/);
    assert.match(setCookie, /(?:^|;\s*)HttpOnly(?:;|$)/i);
    assert.match(setCookie, /(?:^|;\s*)SameSite=Strict(?:;|$)/i);
    assert.doesNotMatch(setCookie, /(?:^|;\s*)Secure(?:;|$)/i);
    assert.equal((await signedIn.json()).state.user.name, 'Alejandro');

    const headers = { Cookie: setCookie.split(';', 1)[0] };
    const shopping = await post({ action: 'add_shopping', name: 'Café de prueba' }, headers);
    assert.equal(shopping.status, 200);
    assert.ok((await shopping.json()).state.shopping.some(item => item.name === 'Café de prueba'));
    await first.stop();

    const second = await startServer(database, stops);
    const stored = await fetch(`${second.origin}/api/state`, { headers });
    assert.equal(stored.status, 200);
    const state = await stored.json();
    assert.equal(state.user.name, 'Alejandro');
    assert.ok(state.shopping.some(item => item.name === 'Café de prueba'));
});
