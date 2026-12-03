'use strict';
// Testler için sahte bağımlılıklar.
const path = require('path');
const os = require('os');
const fs = require('fs');

const LIB = path.join(__dirname, '..', 'AU_launcher', 'server', 'lib');
const lib = (name) => require(path.join(LIB, name));

const protocol = lib('protocol.js');
const { SessionStore } = lib('sessions.js');
const { RateLimiter } = lib('ratelimit.js');
const rulesLib = lib('rules.js');
const screenshots = lib('screenshots.js');
const { BanService } = lib('bans.js');
const { createApi } = lib('api.js');

const DISCORD_ID = '123456789012345678';
const PEPPER = 'pepper-for-tests-only-0123456789abcdef';

function clock(start = 1764806400) {
    const c = { t: start, now: () => c.t };
    return c;
}

/** SQL ve parametreleri kaydeden sahte DB. */
function fakeDb({ activeBans = [], failInsertTimes = 0 } = {}) {
    const calls = [];
    let failures = failInsertTimes;
    return {
        calls,
        async query(sql, params) {
            calls.push({ sql, params });
            if (sql.startsWith('SELECT ban_code')) {
                const hit = activeBans.find((b) => params.includes(b.discord_id) || params.includes(b.hwid_hash) || params.includes(b.license));
                return hit ? [hit] : [];
            }
            return [];
        },
        async execute(sql, params) {
            calls.push({ sql, params });
            if (sql.startsWith('INSERT INTO au_launcher_bans') && failures > 0) {
                failures--;
                throw new Error("Duplicate entry 'AU-XXXX-XXXX' for key 'uq_ban_code'");
            }
            return { affectedRows: 1 };
        },
    };
}

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'au-launcher-test-'));
}

function makeApi(overrides = {}) {
    const c = overrides.clock || clock();
    const sessions = new SessionStore({ now: c.now });
    const db = overrides.db || fakeDb();
    const bans = new BanService(db);
    const dropped = [];
    const logs = [];
    let rules = overrides.rules || rulesLib.parseRules(JSON.stringify({
        processNames: ['cheat.exe'],
        fileHashes: ['ab'.repeat(32)],
        windowTitlePatterns: ['^Evil Menu'],
        driverNames: ['evil.sys'],
    }));
    const config = {
        minVersion: '1.0.0',
        consentVersion: '2026-12-01',
        clientId: '111111111111111111',
        clientSecret: 'secret-secret-secret',
        hwidPepper: PEPPER,
        redirectPorts: [47801, 47802],
        connectAddress: 'cfx.re/join/abc123',
        heartbeatSeconds: 30,
        scanSeconds: 15,
        screenshotDir: overrides.screenshotDir || tmpDir(),
        maxBodyBytes: 6 * 1024 * 1024,
    };
    const api = createApi({
        config,
        sessions,
        bans,
        getRules: () => rules,
        exchangeCode: overrides.exchangeCode || (async ({ code }) => (code === 'goodcode' ? { id: DISCORD_ID, username: 'oyuncu' } : null)),
        screenshots: { decode: screenshots.decodeScreenshot, save: screenshots.saveScreenshot },
        limiters: overrides.limiters || {
            general: new RateLimiter({ capacity: 1000, refillPerSecond: 1000 }),
            start: new RateLimiter({ capacity: 1000, refillPerSecond: 1000 }),
        },
        findPlayer: overrides.findPlayer || ((id) => (id === DISCORD_ID ? { src: 7, name: 'Oyuncu', license: 'license:aaa', license2: 'license2:bbb' } : null)),
        dropPlayer: (src, msg) => dropped.push({ src, msg }),
        log: (m) => logs.push(m),
    });
    return {
        api,
        sessions,
        db,
        config,
        clock: c,
        dropped,
        logs,
        setRules: (r) => {
            rules = r;
        },
    };
}

function startBody(extra = {}) {
    return JSON.stringify({
        launcherVersion: '1.0.0',
        consentVersion: '2026-12-01',
        oauthCode: 'goodcode',
        codeVerifier: 'v'.repeat(43),
        redirectUri: 'http://127.0.0.1:47801/callback',
        hwid: 'a'.repeat(64),
        ...extra,
    });
}

async function call(api, path, body, ip = '1.2.3.4') {
    const res = await api.handle({ method: 'POST', path, body: typeof body === 'string' ? body : JSON.stringify(body), ip });
    return { status: res.status, json: JSON.parse(res.body) };
}

/** Oturum açıp imzalı istek gönderebilen küçük istemci. */
async function login(ctx) {
    const res = await call(ctx.api, '/session/start', startBody());
    if (res.status !== 200) throw new Error(`login başarısız: ${JSON.stringify(res.json)}`);
    const key = Buffer.from(res.json.sessionKey, 'base64');
    let seq = 0;
    return {
        start: res.json,
        envelope(path, payloadObj, opts = {}) {
            seq = opts.seq !== undefined ? opts.seq : seq + 1;
            const ts = opts.ts !== undefined ? opts.ts : ctx.clock.t;
            const payload = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
            const signPath = opts.signPath || path;
            const sig = opts.sig || protocol.sign(opts.key || key, signPath, res.json.sessionId, seq, ts, payload);
            return { sessionId: opts.sessionId || res.json.sessionId, seq, ts, payload, sig };
        },
        send(path, payloadObj, opts) {
            return call(ctx.api, path, this.envelope(path, payloadObj, opts));
        },
    };
}

const JPEG_1PX = Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
    'base64',
);
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

module.exports = {
    protocol,
    SessionStore,
    RateLimiter,
    rulesLib,
    screenshots,
    BanService,
    DISCORD_ID,
    PEPPER,
    clock,
    fakeDb,
    tmpDir,
    makeApi,
    startBody,
    call,
    login,
    JPEG_1PX,
    PNG_1PX,
};
