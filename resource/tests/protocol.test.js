'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { protocol } = require('./helpers');

const vectors = require(path.join(__dirname, '..', '..', 'docs', 'test-vectors.json'));

test('imza ortak test vektörüyle aynı (launcher ile birebir)', () => {
    const v = vectors.signature;
    const key = Buffer.from(v.keyBase64, 'base64');
    assert.equal(protocol.canonicalString(v.path, v.sessionId, v.seq, v.ts, v.payload), v.canonical);
    assert.equal(protocol.sign(key, v.path, v.sessionId, v.seq, v.ts, v.payload), v.sig);
    assert.equal(protocol.verifySignature(key, v.path, v.sessionId, v.seq, v.ts, v.payload, v.sig), true);
});

test('imza: her alan değişikliği doğrulamayı bozar', () => {
    const v = vectors.signature;
    const key = Buffer.from(v.keyBase64, 'base64');
    const verify = (o) => protocol.verifySignature(o.key || key, o.path || v.path, o.sessionId || v.sessionId, o.seq ?? v.seq, o.ts ?? v.ts, o.payload ?? v.payload, o.sig || v.sig);
    assert.equal(verify({ path: '/session/detect' }), false);
    assert.equal(verify({ sessionId: 'BAAAAAAAAAAAAAAAAAAAAA' }), false);
    assert.equal(verify({ seq: 8 }), false);
    assert.equal(verify({ ts: v.ts + 1 }), false);
    assert.equal(verify({ payload: v.payload.replace('true', 'false') }), false);
    assert.equal(verify({ key: Buffer.alloc(32, 1) }), false);
});

test('imza: bozuk biçimli imza istisna fırlatmadan reddedilir', () => {
    const key = Buffer.alloc(32);
    for (const sig of [undefined, null, 42, '', 'zz', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), { length: 64 }]) {
        assert.equal(protocol.verifySignature(key, '/x', 's', 1, 1, '{}', sig), false);
    }
});

test('ban kodu biçimi ve çakışmasızlık', () => {
    const seen = new Set();
    for (let i = 0; i < 5000; i++) {
        const code = protocol.generateBanCode();
        assert.match(code, protocol.BAN_CODE_RE);
        assert.equal(protocol.isBanCode(code), true);
        seen.add(code);
    }
    assert.ok(seen.size > 4990, 'ban kodları rastgele olmalı');
});

test('ban kodu: belirli baytlar beklenen karakterleri üretir', () => {
    assert.equal(protocol.generateBanCode(() => Buffer.from([0, 0, 0, 0, 0])), 'AU-0000-0000');
    assert.equal(protocol.generateBanCode(() => Buffer.from([255, 255, 255, 255, 255])), 'AU-ZZZZ-ZZZZ');
});

test('ban kodu doğrulayıcı kötü girdileri reddeder', () => {
    for (const bad of ['AU-IIII-0000', 'AU-0000-000', 'au-0000-0000', "AU-0000-0000' OR 1=1", 'AU-0000-0000\n', null, 12]) {
        assert.equal(protocol.isBanCode(bad), false, String(bad));
    }
});

test('sürüm karşılaştırma', () => {
    assert.equal(protocol.compareVersions('1.0.0', '1.0.0'), 0);
    assert.equal(protocol.compareVersions('1.0.9', '1.0.10'), -1);
    assert.equal(protocol.compareVersions('2.0.0', '1.99.99'), 1);
});

test('oturum kimliği ve anahtarı uzunlukları', () => {
    assert.match(protocol.newSessionId(), protocol.SESSION_ID_RE);
    assert.equal(protocol.newSessionKey().length, 32);
});
