'use strict';
// Launcher ile ortak protokol: imza, ban kodu, temel doğrulayıcılar. FXServer'a bağımlı değil (Node'da test edilir).
const crypto = require('crypto');

const PROTOCOL_TAG = 'AU1';
const MAX_CLOCK_SKEW_SECONDS = 60;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BAN_CODE_RE = /^AU-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const DISCORD_ID_RE = /^[0-9]{17,20}$/;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

function sha256Hex(text) {
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function canonicalString(path, sessionId, seq, ts, payload) {
    return [PROTOCOL_TAG, path, sessionId, String(seq), String(ts), sha256Hex(payload)].join('\n');
}

function sign(keyBuffer, path, sessionId, seq, ts, payload) {
    return crypto.createHmac('sha256', keyBuffer)
        .update(canonicalString(path, sessionId, seq, ts, payload), 'utf8')
        .digest('hex');
}

// Sabit zamanlı karşılaştırma; biçimi bozuk imza da false döner (istisna fırlatmaz).
function verifySignature(keyBuffer, path, sessionId, seq, ts, payload, sigHex) {
    if (typeof sigHex !== 'string' || !HEX64_RE.test(sigHex)) return false;
    const expected = Buffer.from(sign(keyBuffer, path, sessionId, seq, ts, payload), 'hex');
    const given = Buffer.from(sigHex, 'hex');
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function hmacHex(keyText, value) {
    return crypto.createHmac('sha256', Buffer.from(keyText, 'utf8')).update(value, 'utf8').digest('hex');
}

// 40 bit rastgele -> 8 Crockford karakteri (her biri 5 bit).
function generateBanCode(randomBytes = crypto.randomBytes) {
    const bytes = randomBytes(5);
    let bits = 0n;
    for (const b of bytes) bits = (bits << 8n) | BigInt(b);
    let chars = '';
    for (let i = 7; i >= 0; i--) chars += CROCKFORD[Number((bits >> BigInt(i * 5)) & 31n)];
    return `AU-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

function isBanCode(value) {
    return typeof value === 'string' && BAN_CODE_RE.test(value);
}

function newSessionId() {
    return crypto.randomBytes(16).toString('base64url'); // 22 karakter
}

function newSessionKey() {
    return crypto.randomBytes(32);
}

// "1.2.3" karşılaştırması: a<b -> -1, eşit -> 0, a>b -> 1
function compareVersions(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
    }
    return 0;
}

module.exports = {
    PROTOCOL_TAG,
    MAX_CLOCK_SKEW_SECONDS,
    BAN_CODE_RE,
    HEX64_RE,
    DISCORD_ID_RE,
    SESSION_ID_RE,
    VERSION_RE,
    sha256Hex,
    canonicalString,
    sign,
    verifySignature,
    hmacHex,
    generateBanCode,
    isBanCode,
    newSessionId,
    newSessionKey,
    compareVersions,
};
