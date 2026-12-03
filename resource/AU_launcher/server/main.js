'use strict';
// FXServer yapıştırıcısı: convar'lar, HTTP handler, bağlantı kontrolü, nöbetçi döngü.
// Asıl mantık server/lib altında; orada FXServer native'i kullanılmaz (Node'da test edilir).
const fs = require('fs');
const path = require('path');

const RESOURCE = GetCurrentResourceName();
const ROOT = GetResourcePath(RESOURCE);
// Yalnız aşağıdaki sabit modül adlarıyla çağrılır; dışarıdan girdi almaz.
// nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal -- sabit ad listesi
const lib = (name) => require(path.join(ROOT, 'server', 'lib', name));

const protocol = lib('protocol.js');
const { SessionStore } = lib('sessions.js');
const { RateLimiter } = lib('ratelimit.js');
const rulesLib = lib('rules.js');
const screenshots = lib('screenshots.js');
const { exchangeCode } = lib('discord.js');
const { BanService } = lib('bans.js');
const { createApi, bodyLimit } = lib('api.js');

const CONNECT_ADDRESS_RE = /^(cfx\.re\/join\/[a-z0-9]{4,10}|[A-Za-z0-9.-]{1,253}(:\d{1,5})?)$/;
const BYPASS_ACE = 'au_launcher.bypass';

function log(msg) {
    console.log(`[AU_launcher] ${msg}`);
}

// ---------- Yapılandırma ----------
const config = {
    clientId: GetConvar('au_launcher_discord_client_id', ''),
    clientSecret: GetConvar('au_launcher_discord_client_secret', ''),
    hwidPepper: GetConvar('au_launcher_hwid_pepper', ''),
    dataDir: GetConvar('au_launcher_data_dir', ''),
    minVersion: GetConvar('au_launcher_min_version', '1.0.0'),
    consentVersion: GetConvar('au_launcher_consent_version', '2026-12-01'),
    connectAddress: GetConvar('au_launcher_connect_address', ''),
    redirectPorts: GetConvar('au_launcher_redirect_ports', '47801,47802,47803')
        .split(',')
        .map((p) => Number(p.trim()))
        .filter((p) => Number.isInteger(p) && p >= 1024 && p <= 65535),
    heartbeatSeconds: 30,
    scanSeconds: 15,
    heartbeatTimeout: GetConvarInt('au_launcher_heartbeat_timeout', 90),
    retentionDays: GetConvarInt('au_launcher_screenshot_retention_days', 90),
    trustProxy: GetConvar('au_launcher_trust_proxy', 'false') === 'true',
    // Açıksa oyun bağlantısının IP'si launcher oturumunun IP'siyle aynı olmalı (launcher'ı başka PC'de çalıştırıp
    // hileli PC'den girmeyi zorlaştırır). IPv4/IPv6 farkı yüzünden yanlış red olabilir, bu yüzden varsayılan kapalı.
    bindIp: GetConvar('au_launcher_bind_ip', 'false') === 'true',
    enforce: GetConvar('au_launcher_enforce', 'true') === 'true',
    maxBodyBytes: 6 * 1024 * 1024,
};
config.screenshotDir = config.dataDir ? path.join(config.dataDir, 'screenshots') : '';

function configProblems() {
    const problems = [];
    if (!/^[0-9]{17,20}$/.test(config.clientId)) problems.push('au_launcher_discord_client_id');
    if (config.clientSecret.length < 16) problems.push('au_launcher_discord_client_secret');
    if (config.hwidPepper.length < 32) problems.push('au_launcher_hwid_pepper (en az 32 karakter)');
    if (!config.dataDir || !path.isAbsolute(config.dataDir)) problems.push('au_launcher_data_dir (mutlak yol)');
    if (path.resolve(config.dataDir || '.').toLowerCase().startsWith(path.resolve(ROOT, '..', '..').toLowerCase())) {
        problems.push('au_launcher_data_dir resources klasörünün DIŞINDA olmalı');
    }
    if (!CONNECT_ADDRESS_RE.test(config.connectAddress)) problems.push('au_launcher_connect_address');
    if (!protocol.VERSION_RE.test(config.minVersion)) problems.push('au_launcher_min_version');
    if (config.redirectPorts.length === 0) problems.push('au_launcher_redirect_ports');
    return problems;
}

const problems = configProblems();
const configOk = problems.length === 0;
if (!configOk) {
    log(`YAPILANDIRMA EKSİK: ${problems.join(', ')} — API kapalı${config.enforce ? ', yalnız bypass yetkilileri girebilir' : ''}.`);
}

// ---------- Kural listesi ----------
let rules = rulesLib.emptyRules();
let rulesMtime = 0;
function reloadRules() {
    if (!config.dataDir) return;
    const file = path.join(config.dataDir, 'rules.json');
    let fd;
    try {
        // stat ve okuma aynı dosya tanıtıcısından: arada dosya değişse bile tutarlı (TOCTOU yok).
        fd = fs.openSync(file, 'r');
        const stat = fs.fstatSync(fd);
        if (stat.mtimeMs === rulesMtime) return;
        rules = rulesLib.parseRules(fs.readFileSync(fd, 'utf8'));
        rulesMtime = stat.mtimeMs;
        log(`kurallar yüklendi (sürüm ${rules.version}): ${rules.processNames.length} süreç, ${rules.fileHashes.length} hash, ${rules.windowTitlePatterns.length} pencere, ${rules.driverNames.length} sürücü`);
    } catch (err) {
        if (err && err.code === 'ENOENT') {
            if (rulesMtime !== -1) log(`UYARI: ${file} yok, boş kural listesi kullanılıyor`);
            rulesMtime = -1;
        } else {
            log(`kural dosyası okunamadı, önceki liste korunuyor: ${err.message}`);
        }
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

// ---------- Oyuncu yardımcıları ----------
function identifiersOf(src) {
    const ids = {};
    const count = GetNumPlayerIdentifiers(src);
    for (let i = 0; i < count; i++) {
        const id = GetPlayerIdentifier(src, i);
        const colon = id ? id.indexOf(':') : -1;
        if (colon > 0) {
            const type = id.slice(0, colon);
            if (!ids[type]) ids[type] = id;
        }
    }
    return ids;
}

function discordIdOf(ids) {
    return ids.discord ? ids.discord.slice('discord:'.length) : null;
}

function onlinePlayers() {
    const list = [];
    const count = GetNumPlayerIndices();
    for (let i = 0; i < count; i++) list.push(Number(GetPlayerFromIndex(i)));
    return list;
}

function findPlayer(discordId) {
    for (const src of onlinePlayers()) {
        const ids = identifiersOf(src);
        if (discordIdOf(ids) === discordId) {
            return { src, name: GetPlayerName(String(src)) || '', license: ids.license, license2: ids.license2 };
        }
    }
    return null;
}

function hasBypass(src) {
    return IsPlayerAceAllowed(String(src), BYPASS_ACE);
}

// ---------- Servisler ----------
// FXServer export nesnesi global.exports'tadır (oxmysql de aynı yolu kullanır).
const fx = global.exports;
const db = {
    query: (sql, params) => fx.oxmysql.query_async(sql, params),
    execute: (sql, params) => fx.oxmysql.query_async(sql, params),
};
const sessions = new SessionStore();
const bans = new BanService(db);
const limiters = {
    general: new RateLimiter({ capacity: 30, refillPerSecond: 0.5 }),
    start: new RateLimiter({ capacity: 5, refillPerSecond: 5 / 60 }),
};
const api = createApi({
    config,
    sessions,
    bans,
    getRules: () => rules,
    exchangeCode,
    screenshots: { decode: screenshots.decodeScreenshot, save: screenshots.saveScreenshot },
    limiters,
    findPlayer,
    dropPlayer: (src, msg) => DropPlayer(String(src), msg),
    log,
});

// ---------- HTTP ----------
function clientIp(req) {
    if (config.trustProxy) {
        // En SAĞDAKİ değer güvenilir proxy'nin eklediği adrestir; soldakileri istemci yazabilir (sahte IP ile
        // hız sınırı atlatılmasın).
        const fwd = header(req, 'x-forwarded-for');
        if (fwd) {
            const last = fwd.split(',').pop().trim();
            if (/^[0-9a-fA-F:.]{2,45}$/.test(last)) return last;
        }
    }
    const addr = String(req.address || '');
    const v6 = /^\[([^\]]+)\]:\d+$/.exec(addr);
    if (v6) return v6[1];
    const v4 = /^([^:]+):\d+$/.exec(addr);
    return v4 ? v4[1] : addr;
}

function header(req, name) {
    const headers = req.headers || {};
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === name) return String(headers[key]);
    }
    return '';
}

function normalizePath(p) {
    let value = String(p || '/').split('?')[0];
    const prefix = `/${RESOURCE}`;
    if (value.startsWith(prefix + '/')) value = value.slice(prefix.length);
    return value;
}

SetHttpHandler((req, res) => {
    const send = (r) => {
        res.writeHead(r.status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        });
        res.send(r.body);
    };
    const p = normalizePath(req.path);
    if (!configOk) return send({ status: 503, body: '{"ok":false,"error":"unavailable"}' });
    if (req.method !== 'POST') return send({ status: 405, body: '{"ok":false,"error":"method_not_allowed"}' });
    const declared = Number(header(req, 'content-length') || 0);
    if (declared > bodyLimit(p, config)) return send({ status: 413, body: '{"ok":false,"error":"too_large"}' });

    req.setDataHandler((body) => {
        api.handle({ method: req.method, path: p, body: String(body || ''), ip: clientIp(req) })
            .then(send)
            .catch((err) => {
                log(`http hata: ${err && err.stack ? err.stack : err}`);
                send({ status: 500, body: '{"ok":false,"error":"internal"}' });
            });
    });
});

// ---------- Bağlantı kontrolü ----------
async function checkConnecting(src) {
    if (hasBypass(src)) return null;
    const ids = identifiersOf(src);
    const discordId = discordIdOf(ids);
    if (!discordId) {
        return 'AU_launcher: Discord kimliğin okunamadı. Discord uygulaması açıkken FiveM\'i launcher ile başlat.';
    }
    const ban = await bans.findActive({ discordId, license: ids.license, license2: ids.license2 });
    if (ban) return `Sunucudan banlısın. Ban kodu: ${ban.banCode} — itiraz için Discord'daki ticket sistemini kullan.`;
    if (!configOk) return 'AU_launcher: sistem bakımda, kısa süre sonra tekrar dene.';
    if (!config.enforce) return null;
    const session = sessions.findByDiscord(discordId);
    if (!sessions.isFresh(session, config.heartbeatTimeout)) {
        return 'Sunucuya yalnızca AU_launcher ile girebilirsin. Launcher\'ı aç, Discord ile giriş yap ve "Oyna"ya bas.';
    }
    if (config.bindIp && session.ip !== endpointIp(src)) {
        log(`IP uyuşmazlığı, giriş reddedildi: ${src} (discord ${discordId})`);
        return 'AU_launcher: oyun ve launcher aynı bilgisayardan/bağlantıdan çalışmalı.';
    }
    return null;
}

function endpointIp(src) {
    const addr = String(GetPlayerEndpoint(String(src)) || '');
    const v6 = /^\[([^\]]+)\]:\d+$/.exec(addr);
    if (v6) return v6[1];
    const v4 = /^([0-9.]+):\d+$/.exec(addr);
    return v4 ? v4[1] : addr;
}

on('playerConnecting', (name, setKickReason, deferrals) => {
    const src = global.source;
    deferrals.defer();
    setTimeout(() => {
        deferrals.update('AU_launcher: launcher oturumu kontrol ediliyor...');
        checkConnecting(src)
            .then((reason) => (reason ? deferrals.done(reason) : deferrals.done()))
            .catch((err) => {
                log(`bağlantı kontrolü hatası: ${err && err.stack ? err.stack : err}`);
                deferrals.done('AU_launcher: kontrol sırasında hata oluştu, tekrar dene.');
            });
    }, 0);
});

// ---------- Nöbetçi: launcher'ı kapanan oyuncuyu düşür ----------
setInterval(() => {
    reloadRules();
    sessions.prune(config.heartbeatTimeout * 4);
    limiters.general.sweep();
    limiters.start.sweep();
    if (!config.enforce || !configOk) return;
    for (const src of onlinePlayers()) {
        if (hasBypass(src)) continue;
        const discordId = discordIdOf(identifiersOf(src));
        const session = discordId ? sessions.findByDiscord(discordId) : null;
        if (!sessions.isFresh(session, config.heartbeatTimeout)) {
            log(`launcher sinyali yok, oyuncu düşürülüyor: ${src} (discord ${discordId || '-'})`);
            DropPlayer(String(src), 'AU_launcher bağlantısı kesildi. Launcher açıkken tekrar bağlan.');
        }
    }
}, 15000);

// Saatte bir: saklama süresi dolan ekran görüntülerini sil.
setInterval(() => {
    if (!config.screenshotDir) return;
    try {
        const removed = screenshots.pruneScreenshots(config.screenshotDir, config.retentionDays);
        if (removed.length > 0) log(`${removed.length} eski ekran görüntüsü silindi`);
    } catch (err) {
        log(`ekran görüntüsü temizliği hatası: ${err.message}`);
    }
}, 3600 * 1000);

reloadRules();
log(`hazır. API: ${GetConvar('web_baseUrl', '(web_baseUrl yok)')}/${RESOURCE}/ · zorunlu mod: ${config.enforce}`);
