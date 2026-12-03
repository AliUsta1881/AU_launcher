'use strict';
// Tespit anındaki ekran görüntüsünü doğrular ve resource klasörü DIŞINDA rastgele adla saklar.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 4 * 1024 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const FILE_RE = /^[a-f0-9]{32}\.(jpg|png)$/;

/**
 * @returns {{ ok: true, buffer: Buffer, ext: 'jpg'|'png' } | { ok: false, error: string }}
 */
function decodeScreenshot(base64, type) {
    if (typeof base64 !== 'string' || base64.length === 0) return { ok: false, error: 'no_screenshot' };
    // Çözülmeden önce boyut sınırı: 4 MB -> en fazla ~5.6M base64 karakter.
    if (base64.length > Math.ceil(MAX_BYTES / 3) * 4) return { ok: false, error: 'screenshot_too_large' };
    if (base64.length % 4 !== 0 || !BASE64_RE.test(base64)) return { ok: false, error: 'bad_screenshot' };
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_BYTES) return { ok: false, error: 'screenshot_too_large' };

    const isJpeg = buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (type === 'jpeg' && isJpeg) return { ok: true, buffer, ext: 'jpg' };
    if (type === 'png' && isPng) return { ok: true, buffer, ext: 'png' };
    return { ok: false, error: 'bad_screenshot' };
}

/**
 * Yalnız FILE_RE'ye uyan adı klasöre bağlar ve sonucun klasör içinde kaldığını doğrular.
 * Ad ya sunucunun ürettiği rastgele hex ya da readdir'den gelip FILE_RE'den geçmiş bir addır.
 */
function safeJoin(dir, name) {
    if (!FILE_RE.test(name)) throw new Error('geçersiz ekran görüntüsü adı');
    // dir sunucu yapılandırmasından (convar) gelir; ad FILE_RE ile sınırlı ve aşağıda klasör içi kontrolü var
    // (semgrep yol geçişi uyarıları yanlış pozitif).
    const base = path.resolve(dir); // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
    const full = path.resolve(base, name); // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
    if (path.dirname(full) !== base) throw new Error('ekran görüntüsü klasör dışına çıkamaz');
    return full;
}

/** Dosyayı yalnızca sunucunun ürettiği adla yazar (istemciden gelen ad kullanılmaz). */
function saveScreenshot(dir, buffer, ext) {
    if (ext !== 'jpg' && ext !== 'png') throw new Error('geçersiz uzantı');
    fs.mkdirSync(dir, { recursive: true });
    const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    fs.writeFileSync(safeJoin(dir, name), buffer, { flag: 'wx', mode: 0o600 });
    return name;
}

/** Saklama süresi dolan görüntüleri siler; silinen dosya adlarını döner. */
function pruneScreenshots(dir, retentionDays, nowMs = Date.now()) {
    if (!fs.existsSync(dir)) return [];
    const limit = nowMs - retentionDays * 86400 * 1000;
    const removed = [];
    for (const name of fs.readdirSync(dir)) {
        if (!FILE_RE.test(name)) continue;
        const full = safeJoin(dir, name);
        const stat = fs.statSync(full);
        if (stat.isFile() && stat.mtimeMs < limit) {
            fs.unlinkSync(full);
            removed.push(name);
        }
    }
    return removed;
}

module.exports = { MAX_BYTES, FILE_RE, safeJoin, decodeScreenshot, saveScreenshot, pruneScreenshots };
