'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeApi, startBody, call, login, fakeDb, protocol, RateLimiter, DISCORD_ID, PEPPER, JPEG_1PX, rulesLib } = require('./helpers');

// ---------- /session/start ----------

test('start: başarılı giriş oturum ve kuralları döner, rıza kaydedilir', async () => {
    const ctx = makeApi();
    const res = await call(ctx.api, '/session/start', startBody());
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.match(res.json.sessionId, protocol.SESSION_ID_RE);
    assert.equal(Buffer.from(res.json.sessionKey, 'base64').length, 32);
    assert.equal(res.json.discordId, DISCORD_ID);
    assert.equal(res.json.connectAddress, 'cfx.re/join/abc123');
    assert.ok(res.json.rules.version);
    assert.ok(ctx.db.calls.some((c) => c.sql.startsWith('INSERT IGNORE INTO au_launcher_consents')));
    const session = ctx.sessions.findByDiscord(DISCORD_ID);
    assert.equal(session.hwidHash, protocol.hmacHex(PEPPER, 'a'.repeat(64)), 'ham HWID saklanmaz, pepper ile HMAC');
});

test('start: geçersiz alanlar 400', async () => {
    const ctx = makeApi();
    const cases = [
        { launcherVersion: '1.0' },
        { launcherVersion: '1.0.0; DROP TABLE bans' },
        { consentVersion: '' },
        { oauthCode: "x' OR 1=1 --" },
        { oauthCode: 'a'.repeat(129) },
        { codeVerifier: 'kisa' },
        { codeVerifier: 'v'.repeat(129) },
        { redirectUri: 'http://127.0.0.1:9999/callback' },
        { redirectUri: 'http://evil.com:47801/callback' },
        { redirectUri: 'http://127.0.0.1:47801/callback/../x' },
        { hwid: 'A'.repeat(64) },
        { hwid: 'a'.repeat(63) },
        { hwid: 5 },
    ];
    for (const c of cases) {
        const res = await call(ctx.api, '/session/start', startBody(c));
        assert.equal(res.status, 400, JSON.stringify(c));
        assert.deepEqual(res.json, { ok: false, error: 'bad_request' });
    }
    assert.equal(ctx.sessions.size(), 0);
});

test('start: eski launcher sürümü 426', async () => {
    const ctx = makeApi();
    const res = await call(ctx.api, '/session/start', startBody({ launcherVersion: '0.9.9' }));
    assert.equal(res.status, 426);
    assert.equal(res.json.error, 'outdated');
});

test('start: güncel rıza yoksa 403 consent_required', async () => {
    const ctx = makeApi();
    const res = await call(ctx.api, '/session/start', startBody({ consentVersion: '2025-01-01' }));
    assert.equal(res.status, 403);
    assert.equal(res.json.error, 'consent_required');
    assert.equal(res.json.consentVersion, '2026-12-01');
});

test('start: Discord kodu geçersizse 401, oturum açılmaz', async () => {
    const ctx = makeApi();
    const res = await call(ctx.api, '/session/start', startBody({ oauthCode: 'badcode' }));
    assert.equal(res.status, 401);
    assert.equal(res.json.error, 'oauth_failed');
    assert.equal(ctx.sessions.size(), 0);
});

test('start: Discord beklenmedik kimlik dönerse reddedilir', async () => {
    const ctx = makeApi({ exchangeCode: async () => ({ id: '1 OR 1=1', username: 'x' }) });
    assert.equal((await call(ctx.api, '/session/start', startBody())).status, 401);
});

test('start: banlı Discord hesabı ban koduyla reddedilir', async () => {
    const ctx = makeApi({ db: fakeDb({ activeBans: [{ ban_code: 'AU-AAAA-BBBB', discord_id: DISCORD_ID }] }) });
    const res = await call(ctx.api, '/session/start', startBody());
    assert.equal(res.status, 403);
    assert.deepEqual(res.json, { ok: false, error: 'banned', banCode: 'AU-AAAA-BBBB' });
    assert.equal(ctx.sessions.size(), 0);
});

test('start: banlı bilgisayar (HWID) yeni Discord hesabıyla da reddedilir', async () => {
    const hwidHash = protocol.hmacHex(PEPPER, 'a'.repeat(64));
    const ctx = makeApi({ db: fakeDb({ activeBans: [{ ban_code: 'AU-CCCC-DDDD', discord_id: '999999999999999999', hwid_hash: hwidHash }] }) });
    const res = await call(ctx.api, '/session/start', startBody());
    assert.equal(res.json.error, 'banned');
    assert.equal(res.json.banCode, 'AU-CCCC-DDDD');
});

test('start: IP başına hız sınırı', async () => {
    const ctx = makeApi({
        limiters: {
            general: new RateLimiter({ capacity: 100, refillPerSecond: 0 }),
            start: new RateLimiter({ capacity: 2, refillPerSecond: 0 }),
        },
    });
    assert.equal((await call(ctx.api, '/session/start', startBody(), '9.9.9.9')).status, 200);
    assert.equal((await call(ctx.api, '/session/start', startBody(), '9.9.9.9')).status, 200);
    assert.equal((await call(ctx.api, '/session/start', startBody(), '9.9.9.9')).status, 429);
    assert.equal((await call(ctx.api, '/session/start', startBody(), '8.8.8.8')).status, 200);
});

// ---------- genel ----------

test('genel: imzalı istekler oturum başına sınırlanır, aynı IP\'deki diğer istekler etkilenmez', async () => {
    const ctx = makeApi({
        limiters: {
            general: new RateLimiter({ capacity: 2, refillPerSecond: 0 }),
            start: new RateLimiter({ capacity: 100, refillPerSecond: 0 }),
        },
    });
    const client = await login(ctx); // IP kovasından 1 jeton
    const hb = { rulesVersion: client.start.rules.version, fivemRunning: true };
    assert.equal((await client.send('/session/heartbeat', hb)).status, 200);
    assert.equal((await client.send('/session/heartbeat', hb)).status, 200);
    assert.equal((await client.send('/session/heartbeat', hb)).status, 429, 'oturum kovası bitti');

    // Aynı IP'nin kendi kovasında hâlâ 1 jeton var; bilinmeyen oturum kimliği de IP kovasına düşer.
    const unknown = { sessionId: 'A'.repeat(22), seq: 1, ts: ctx.clock.t, payload: '{}', sig: '0'.repeat(64) };
    assert.equal((await call(ctx.api, '/session/heartbeat', unknown)).json.error, 'no_session');
    assert.equal((await call(ctx.api, '/session/heartbeat', unknown)).status, 429);
});

test('genel: yöntem, yol, JSON ve boyut kontrolleri', async () => {
    const ctx = makeApi();
    assert.equal((await ctx.api.handle({ method: 'GET', path: '/session/start', body: '', ip: 'x' })).status, 405);
    assert.equal((await call(ctx.api, '/yok', {})).status, 404);
    assert.equal((await call(ctx.api, '/session/start', '{bozuk')).status, 400);
    assert.equal((await call(ctx.api, '/session/start', '[]')).status, 400);
    assert.equal((await call(ctx.api, '/session/start', 'null')).status, 400);
    assert.equal((await call(ctx.api, '/session/heartbeat', 'x'.repeat(16 * 1024 + 1))).status, 413);
    assert.equal((await call(ctx.api, '/session/detect', 'x'.repeat(6 * 1024 * 1024 + 1))).status, 413);
    assert.equal((await ctx.api.handle({ method: 'POST', path: '/session/start', body: undefined, ip: 'x' })).status, 413);
});

test('genel: iç hata ayrıntısı istemciye sızmaz', async () => {
    const ctx = makeApi({ exchangeCode: async () => { throw new Error('GIZLI-IC-HATA client_secret=abc'); } });
    const res = await call(ctx.api, '/session/start', startBody());
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'internal' });
    assert.ok(ctx.logs.some((l) => l.includes('GIZLI-IC-HATA')), 'hata sunucu loguna yazılmalı');
});

test('genel: proto kirletme denemesi etkisiz', async () => {
    const ctx = makeApi();
    await call(ctx.api, '/session/start', '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}');
    assert.equal({}.polluted, undefined);
});

// ---------- heartbeat ----------

test('heartbeat: imzalı istek kabul, kural sürümü farklıysa yeni kurallar gelir', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    let res = await client.send('/session/heartbeat', { rulesVersion: client.start.rules.version, fivemRunning: true });
    assert.deepEqual(res.json, { ok: true });
    assert.equal(ctx.sessions.findByDiscord(DISCORD_ID).fivemRunning, true);

    ctx.setRules(rulesLib.parseRules('{"processNames":["yeni.exe"]}'));
    res = await client.send('/session/heartbeat', { rulesVersion: client.start.rules.version, fivemRunning: true });
    assert.deepEqual(res.json.rules.processNames, ['yeni.exe']);
});

test('heartbeat: sahte imza, replay, eski zaman, başka oturum anahtarı reddedilir', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    const payload = { rulesVersion: 'x', fivemRunning: false };
    assert.equal((await client.send('/session/heartbeat', payload, { sig: '0'.repeat(64) })).json.error, 'bad_signature');
    assert.equal((await client.send('/session/heartbeat', payload, { key: Buffer.alloc(32, 7) })).json.error, 'bad_signature');
    assert.equal((await client.send('/session/heartbeat', payload, { signPath: '/session/end' })).json.error, 'bad_signature');

    const env = client.envelope('/session/heartbeat', payload, { seq: 50 });
    assert.equal((await call(ctx.api, '/session/heartbeat', env)).status, 200);
    assert.equal((await call(ctx.api, '/session/heartbeat', env)).json.error, 'replay');

    assert.equal((await client.send('/session/heartbeat', payload, { seq: 60, ts: ctx.clock.t - 120 })).json.error, 'stale');
});

test('heartbeat: bozuk payload 400', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    for (const p of ['{bozuk', '[]', { fivemRunning: 'evet', rulesVersion: 'x' }, { fivemRunning: true }, { fivemRunning: true, rulesVersion: 'x'.repeat(33) }]) {
        assert.equal((await client.send('/session/heartbeat', p)).status, 400, JSON.stringify(p));
    }
});

// ---------- detect ----------

test('detect: geçerli bulgu banlar, ekran görüntüsünü kaydeder, oyuncuyu düşürür, oturumu kapatır', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    const res = await client.send('/session/detect', {
        findings: [{ kind: 'process', ruleId: 'p:0', name: 'cheat.exe', path: 'C:\\x\\cheat.exe', sha256: 'cd'.repeat(32) }],
        screenshot: JPEG_1PX.toString('base64'),
        screenshotType: 'jpeg',
    });
    assert.equal(res.status, 200);
    assert.match(res.json.banCode, protocol.BAN_CODE_RE);

    const insert = ctx.db.calls.find((c) => c.sql.startsWith('INSERT INTO au_launcher_bans'));
    assert.equal(insert.params[1], DISCORD_ID);
    assert.equal(insert.params[3], 'license:aaa');
    assert.equal(insert.params[4], 'license2:bbb');
    const evidence = JSON.parse(insert.params[7]);
    assert.equal(evidence.findings[0].name, 'cheat.exe');
    const shotName = insert.params[8];
    assert.ok(fs.existsSync(path.join(ctx.config.screenshotDir, shotName)));

    assert.equal(ctx.dropped.length, 1);
    assert.equal(ctx.dropped[0].src, 7);
    assert.ok(ctx.dropped[0].msg.includes(res.json.banCode));
    assert.equal(ctx.sessions.findByDiscord(DISCORD_ID), null);
});

test('detect: kurala uymayan bulgu ban yazmaz', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    const res = await client.send('/session/detect', { findings: [{ kind: 'process', ruleId: 'p:0', name: 'notepad.exe' }] });
    assert.equal(res.status, 400);
    assert.equal(res.json.error, 'no_valid_findings');
    assert.ok(!ctx.db.calls.some((c) => c.sql.startsWith('INSERT INTO au_launcher_bans')));
    assert.ok(ctx.sessions.findByDiscord(DISCORD_ID), 'oturum açık kalır');
});

test('detect: bozuk ekran görüntüsü banı engellemez ama kaydedilmez', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    const res = await client.send('/session/detect', {
        findings: [{ kind: 'driver', ruleId: 'd:0', name: 'evil.sys' }],
        screenshot: Buffer.from('<html>').toString('base64'),
        screenshotType: 'jpeg',
    });
    assert.equal(res.status, 200);
    const insert = ctx.db.calls.find((c) => c.sql.startsWith('INSERT INTO au_launcher_bans'));
    assert.equal(insert.params[8], null);
    assert.equal(fs.readdirSync(ctx.config.screenshotDir).length, 0);
});

test('detect: oyuncu oyunda değilse ban yazılır, kimse düşürülmez', async () => {
    const ctx = makeApi({ findPlayer: () => null });
    const client = await login(ctx);
    const res = await client.send('/session/detect', { findings: [{ kind: 'window', ruleId: 'w:0', title: 'Evil Menu' }] });
    assert.equal(res.status, 200);
    assert.equal(ctx.dropped.length, 0);
});

test('detect: imzasız istek ban yazamaz (başkası adına ban yok)', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    const res = await client.send('/session/detect', { findings: [{ kind: 'driver', ruleId: 'd:0', name: 'evil.sys' }] }, { sig: 'a'.repeat(64) });
    assert.equal(res.status, 401);
    assert.ok(!ctx.db.calls.some((c) => c.sql.startsWith('INSERT INTO au_launcher_bans')));
});

test('end: oturumu kapatır', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    assert.equal((await client.send('/session/end', {})).status, 200);
    assert.equal(ctx.sessions.size(), 0);
    assert.equal((await client.send('/session/end', {})).json.error, 'no_session');
});

test('SQL: hiçbir sorgu metni kullanıcı girdisi içermez', async () => {
    const ctx = makeApi();
    const client = await login(ctx);
    await client.send('/session/detect', { findings: [{ kind: 'window', ruleId: 'w:0', title: "Evil Menu'); DROP TABLE bans; --" }] });
    for (const c of ctx.db.calls) assert.ok(!c.sql.includes('DROP TABLE'), c.sql);
});
