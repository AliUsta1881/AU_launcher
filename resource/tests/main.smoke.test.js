'use strict';
// main.js'i sahte FXServer native'leriyle yükler: HTTP handler ve playerConnecting bağlantısını uçtan uca dener.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { tmpDir, fakeDb } = require('./helpers');

const RESOURCE_ROOT = path.join(__dirname, '..', 'AU_launcher');

function loadMain({ convars = {}, players = {}, aces = {}, db = fakeDb() } = {}) {
    const handlers = {};
    let httpHandler = null;
    const dropped = [];
    const timers = [];
    const g = global;
    const saved = {};
    const fxGlobals = {
        GetCurrentResourceName: () => 'AU_launcher',
        GetResourcePath: () => RESOURCE_ROOT,
        GetConvar: (name, def) => (name in convars ? convars[name] : def),
        GetConvarInt: (name, def) => (name in convars ? Number(convars[name]) : def),
        SetHttpHandler: (fn) => {
            httpHandler = fn;
        },
        on: (name, fn) => {
            handlers[name] = fn;
        },
        GetNumPlayerIdentifiers: (src) => (players[src] || []).length,
        GetPlayerIdentifier: (src, i) => players[src][i],
        GetNumPlayerIndices: () => Object.keys(players).filter((k) => Number(k) < 60000).length,
        GetPlayerFromIndex: (i) => Object.keys(players).filter((k) => Number(k) < 60000)[i],
        GetPlayerName: () => 'Oyuncu',
        IsPlayerAceAllowed: (src, ace) => !!(aces[src] && aces[src].includes(ace)),
        DropPlayer: (src, msg) => dropped.push({ src, msg }),
        setInterval: (fn) => timers.push(fn),
        exports: { oxmysql: { query_async: (sql, params) => db.execute(sql, params).then(() => db.query(sql, params)) } },
    };
    for (const [k, v] of Object.entries(fxGlobals)) {
        saved[k] = g[k];
        g[k] = v;
    }
    const mainPath = path.join(RESOURCE_ROOT, 'server', 'main.js');
    delete require.cache[require.resolve(mainPath)];
    const origLog = console.log;
    const logs = [];
    console.log = (m) => logs.push(String(m));
    try {
        require(mainPath);
    } finally {
        console.log = origLog;
        for (const [k, v] of Object.entries(saved)) g[k] = v;
    }

    function http(method, reqPath, body, headers = {}) {
        return new Promise((resolve) => {
            const res = {
                status: 0,
                headers: null,
                writeHead(status, h) {
                    this.status = status;
                    this.headers = h;
                },
                send(b) {
                    resolve({ status: this.status, headers: this.headers, json: JSON.parse(b) });
                },
            };
            httpHandler(
                {
                    method,
                    path: reqPath,
                    address: '5.6.7.8:12345',
                    headers,
                    setDataHandler: (cb) => cb(body),
                },
                res,
            );
        });
    }

    function connect(src) {
        return new Promise((resolve) => {
            const deferrals = {
                defer() {},
                update() {},
                done: (reason) => resolve(reason),
            };
            g.source = src;
            for (const [k, v] of Object.entries(fxGlobals)) g[k] = v;
            handlers.playerConnecting('Oyuncu', () => {}, deferrals);
        }).finally(() => {
            for (const [k, v] of Object.entries(saved)) g[k] = v;
        });
    }

    return { http, connect, dropped, logs, timers, fxGlobals, saved };
}

const GOOD_CONVARS = (dir) => ({
    au_launcher_discord_client_id: '111111111111111111',
    au_launcher_discord_client_secret: 'secret-secret-secret',
    au_launcher_hwid_pepper: 'p'.repeat(32),
    au_launcher_data_dir: dir,
    au_launcher_connect_address: 'cfx.re/join/abc123',
});

test('yapılandırma eksikse API 503 döner ve sorun loglanır', async () => {
    const m = loadMain();
    const res = await m.http('POST', '/session/start', '{}');
    assert.equal(res.status, 503);
    assert.ok(m.logs.some((l) => l.includes('YAPILANDIRMA EKSİK')));
});

test('data_dir resources içindeyse reddedilir', () => {
    const inside = path.join(RESOURCE_ROOT, '..', 'data');
    const m = loadMain({ convars: GOOD_CONVARS(path.resolve(inside)) });
    assert.ok(m.logs.some((l) => l.includes('resources klasörünün DIŞINDA')));
});

test('HTTP: güvenlik başlıkları, yöntem ve Content-Length kontrolü', async () => {
    const m = loadMain({ convars: GOOD_CONVARS(tmpDir()) });
    const get = await m.http('GET', '/session/start', '');
    assert.equal(get.status, 405);
    assert.equal(get.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(get.headers['Cache-Control'], 'no-store');
    const big = await m.http('POST', '/session/heartbeat', '{}', { 'Content-Length': String(20000) });
    assert.equal(big.status, 413);
    const nf = await m.http('POST', '/AU_launcher/yok', '{}');
    assert.equal(nf.status, 404, 'resource önekli yol da normalleşir');
});

test('bağlantı: Discord kimliği yoksa red', async () => {
    const m = loadMain({ convars: GOOD_CONVARS(tmpDir()), players: { 65535: ['license:aaa'] } });
    const reason = await m.connect(65535);
    assert.match(reason, /Discord kimliğin okunamadı/);
});

test('bağlantı: launcher oturumu yoksa red', async () => {
    const m = loadMain({ convars: GOOD_CONVARS(tmpDir()), players: { 65535: ['license:aaa', 'discord:123456789012345678'] } });
    const reason = await m.connect(65535);
    assert.match(reason, /yalnızca AU_launcher ile/);
});

test('bağlantı: banlı oyuncu ban koduyla reddedilir', async () => {
    const db = fakeDb({ activeBans: [{ ban_code: 'AU-AAAA-BBBB', discord_id: '123456789012345678' }] });
    const m = loadMain({ convars: GOOD_CONVARS(tmpDir()), players: { 65535: ['discord:123456789012345678'] }, db });
    const reason = await m.connect(65535);
    assert.match(reason, /AU-AAAA-BBBB/);
});

test('bağlantı: bypass yetkisi olan girer, enforce=false iken herkes girer', async () => {
    const m = loadMain({ convars: GOOD_CONVARS(tmpDir()), players: { 65535: ['license:a'] }, aces: { 65535: ['au_launcher.bypass'] } });
    assert.equal(await m.connect(65535), undefined);
    const m2 = loadMain({ convars: { ...GOOD_CONVARS(tmpDir()), au_launcher_enforce: 'false' }, players: { 65535: ['discord:123456789012345678'] } });
    assert.equal(await m2.connect(65535), undefined);
});

test('nöbetçi: launcher sinyali olmayan oyuncu düşürülür, bypass düşmez', () => {
    const m = loadMain({
        convars: GOOD_CONVARS(tmpDir()),
        players: { 1: ['discord:123456789012345678'], 2: ['discord:223456789012345678'] },
        aces: { 2: ['au_launcher.bypass'] },
    });
    const g = global;
    for (const [k, v] of Object.entries(m.fxGlobals)) g[k] = v;
    const origLog = console.log;
    console.log = () => {};
    try {
        m.timers[0]();
    } finally {
        console.log = origLog;
        for (const [k, v] of Object.entries(m.saved)) g[k] = v;
    }
    assert.deepEqual(m.dropped.map((d) => d.src), ['1']);
});
