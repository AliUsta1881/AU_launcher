'use strict';
// Hile imza listesi: yükleme, doğrulama, launcher bulgularının sunucuda yeniden kontrolü.
const protocol = require('./protocol');

const LIMITS = {
    maxEntries: 2000,
    maxNameLength: 128,
    maxPatternLength: 200,
    maxTitleLength: 256,
    maxPathLength: 520,
    maxFindings: 50,
};

const FILE_NAME_RE = /^[^\\/:*?"<>|\u0000-\u001f]{1,128}$/;

function emptyRules() {
    return normalize({ processNames: [], fileHashes: [], windowTitlePatterns: [], driverNames: [] });
}

/**
 * Ham JSON metnini doğrular ve normalleştirir. Hatalıysa istisna fırlatır (yükleyen taraf eski listeyi korur).
 */
function parseRules(text) {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('rules: nesne bekleniyordu');
    return normalize(raw);
}

function normalize(raw) {
    const processNames = stringList(raw.processNames, 'processNames', (v) => FILE_NAME_RE.test(v)).map(lower);
    const fileHashes = stringList(raw.fileHashes, 'fileHashes', (v) => protocol.HEX64_RE.test(v.toLowerCase())).map(lower);
    const windowTitlePatterns = stringList(raw.windowTitlePatterns, 'windowTitlePatterns', (v) => v.length <= LIMITS.maxPatternLength);
    const driverNames = stringList(raw.driverNames, 'driverNames', (v) => FILE_NAME_RE.test(v)).map(lower);
    const body = { processNames, fileHashes, windowTitlePatterns, driverNames };
    return { version: protocol.sha256Hex(JSON.stringify(body)).slice(0, 16), ...body };
}

function stringList(value, field, isValid) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error(`rules.${field}: dizi bekleniyordu`);
    if (value.length > LIMITS.maxEntries) throw new Error(`rules.${field}: en fazla ${LIMITS.maxEntries} girdi`);
    for (const item of value) {
        if (typeof item !== 'string' || item.length === 0 || !isValid(item)) {
            throw new Error(`rules.${field}: geçersiz girdi`);
        }
    }
    return [...value];
}

function lower(v) {
    return v.toLowerCase();
}

function ruleIndex(ruleId, prefix) {
    if (typeof ruleId !== 'string') return -1;
    const m = /^([phwd]):(\d{1,5})$/.exec(ruleId);
    if (!m || m[1] !== prefix) return -1;
    return Number(m[2]);
}

function optionalString(value, max) {
    return value === undefined || (typeof value === 'string' && value.length <= max);
}

/**
 * Launcher'ın gönderdiği bulguları güncel kurallara karşı doğrular.
 * Geçerli bulguları temizlenmiş biçimde döner; geçersizleri atar.
 */
function validateFindings(rules, findings) {
    if (!Array.isArray(findings) || findings.length === 0 || findings.length > LIMITS.maxFindings) return [];
    const valid = [];
    for (const f of findings) {
        if (!f || typeof f !== 'object') continue;
        if (!optionalString(f.path, LIMITS.maxPathLength) || !optionalString(f.name, LIMITS.maxNameLength)) continue;
        if (!optionalString(f.title, LIMITS.maxTitleLength)) continue;
        if (f.sha256 !== undefined && !(typeof f.sha256 === 'string' && protocol.HEX64_RE.test(f.sha256))) continue;

        switch (f.kind) {
            case 'process': {
                const i = ruleIndex(f.ruleId, 'p');
                if (i < 0 || typeof f.name !== 'string' || rules.processNames[i] !== f.name.toLowerCase()) continue;
                valid.push(pick(f, ['kind', 'ruleId', 'name', 'path', 'sha256']));
                break;
            }
            case 'file': {
                const i = ruleIndex(f.ruleId, 'h');
                if (i < 0 || typeof f.sha256 !== 'string' || rules.fileHashes[i] !== f.sha256) continue;
                valid.push(pick(f, ['kind', 'ruleId', 'name', 'path', 'sha256']));
                break;
            }
            case 'window': {
                const i = ruleIndex(f.ruleId, 'w');
                // Desen sunucuda yeniden çalıştırılmaz: JS regex'inde zaman aşımı yok (ReDoS) ve sözdizimi .NET'ten farklı.
                // Bulgu zaten oturum sahibinin imzasıyla geliyor; yanlış bulgu yalnız göndereni banlayabilir.
                if (i < 0 || typeof f.title !== 'string' || f.title.length === 0 || i >= rules.windowTitlePatterns.length) continue;
                valid.push(pick(f, ['kind', 'ruleId', 'title']));
                break;
            }
            case 'driver': {
                const i = ruleIndex(f.ruleId, 'd');
                if (i < 0 || typeof f.name !== 'string' || rules.driverNames[i] !== f.name.toLowerCase()) continue;
                valid.push(pick(f, ['kind', 'ruleId', 'name']));
                break;
            }
            default:
                break;
        }
    }
    return valid;
}

function pick(obj, keys) {
    const out = {};
    for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
    return out;
}

module.exports = { LIMITS, emptyRules, parseRules, validateFindings };
