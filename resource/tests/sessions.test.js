'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { protocol, SessionStore, clock } = require('./helpers');

function setup() {
    const c = clock();
    const store = new SessionStore({ now: c.now });
    const s = store.create({ discordId: '123456789012345678', username: 'x', hwidHash: 'h', ip: '1.1.1.1' });
    const env = (seq, ts = c.t, payload = '{}', path = '/session/heartbeat') => ({
        sessionId: s.id,
        seq,
        ts,
        payload,
        sig: protocol.sign(s.key, path, s.id, seq, ts, payload),
    });
    return { c, store, s, env };
}

test('geçerli zarf kabul edilir, seq ilerler', () => {
    const { store, env } = setup();
    assert.equal(store.verifyEnvelope('/session/heartbeat', env(1)).ok, true);
    assert.equal(store.verifyEnvelope('/session/heartbeat', env(2)).ok, true);
});

test('replay: aynı ya da eski seq reddedilir', () => {
    const { store, env } = setup();
    const e = env(5);
    assert.equal(store.verifyEnvelope('/session/heartbeat', e).ok, true);
    assert.deepEqual(store.verifyEnvelope('/session/heartbeat', e), { ok: false, status: 401, error: 'replay' });
    assert.equal(store.verifyEnvelope('/session/heartbeat', env(4)).error, 'replay');
});

test('eski/ileri zaman damgası reddedilir', () => {
    const { store, env, c } = setup();
    assert.equal(store.verifyEnvelope('/session/heartbeat', env(1, c.t - 61)).error, 'stale');
    assert.equal(store.verifyEnvelope('/session/heartbeat', env(2, c.t + 61)).error, 'stale');
    assert.equal(store.verifyEnvelope('/session/heartbeat', env(3, c.t + 60)).ok, true);
});

test('başka uca imzalanmış zarf bu uçta geçmez', () => {
    const { store, env } = setup();
    assert.equal(store.verifyEnvelope('/session/detect', env(1, undefined, '{}', '/session/heartbeat')).error, 'bad_signature');
});

test('imza hatası seq tüketmez (saldırgan meşru isteği engelleyemez)', () => {
    const { store, env, s } = setup();
    const forged = { ...env(10), sig: 'f'.repeat(64) };
    assert.equal(store.verifyEnvelope('/session/heartbeat', forged).error, 'bad_signature');
    assert.equal(s.lastSeq, 0);
    assert.equal(store.verifyEnvelope('/session/heartbeat', env(1)).ok, true);
});

test('bozuk zarflar 400 döner', () => {
    const { store, env } = setup();
    const good = env(1);
    const cases = [
        null,
        'x',
        { ...good, sessionId: '../../etc' },
        { ...good, seq: 0 },
        { ...good, seq: 1.5 },
        { ...good, seq: '1' },
        { ...good, ts: -1 },
        { ...good, payload: { a: 1 } },
        { ...good, seq: Number.MAX_SAFE_INTEGER + 2 },
    ];
    for (const c of cases) assert.equal(store.verifyEnvelope('/session/heartbeat', c).status, 400, JSON.stringify(c));
});

test('bilinmeyen oturum 401 no_session', () => {
    const { store, env } = setup();
    assert.equal(store.verifyEnvelope('/session/heartbeat', { ...env(1), sessionId: 'Z'.repeat(22) }).error, 'no_session');
});

test('aynı Discord ile yeni oturum eskisini kapatır', () => {
    const { store, s } = setup();
    const s2 = store.create({ discordId: s.discordId, username: 'x', hwidHash: 'h', ip: '1.1.1.1' });
    assert.equal(store.get(s.id), null);
    assert.equal(store.findByDiscord(s.discordId), s2);
    assert.equal(store.size(), 1);
});

test('tazelik ve temizlik', () => {
    const { store, s, c } = setup();
    assert.equal(store.isFresh(s, 90), true);
    c.t += 91;
    assert.equal(store.isFresh(s, 90), false);
    assert.equal(store.isFresh(null, 90), false);
    store.prune(90);
    assert.equal(store.size(), 0);
    assert.equal(store.findByDiscord(s.discordId), null);
});
