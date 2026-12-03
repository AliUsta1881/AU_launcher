'use strict';
// HTTP API mantığı. FXServer'dan bağımsız: main.js istek/yanıtı buraya çevirir, testler doğrudan çağırır.
const protocol = require('./protocol');
const { validateFindings } = require('./rules');

const OAUTH_CODE_RE = /^[A-Za-z0-9]{1,128}$/;
const CODE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const CONSENT_RE = /^[0-9A-Za-z.\-]{1,16}$/;

/**
 * @param {object} deps
 * @param {object} deps.config  { minVersion, consentVersion, clientId, clientSecret, hwidPepper, redirectPorts,
 *                                connectAddress, heartbeatSeconds, scanSeconds, screenshotDir, maxBodyBytes }
 * @param {import('./sessions').SessionStore} deps.sessions
 * @param {import('./bans').BanService} deps.bans
 * @param {() => object} deps.getRules
 * @param {(args: object) => Promise<{id: string, username: string} | null>} deps.exchangeCode
 * @param {{ decode: Function, save: Function }} deps.screenshots
 * @param {{ start: import('./ratelimit').RateLimiter, general: import('./ratelimit').RateLimiter }} deps.limiters
 * @param {(discordId: string) => ({ src: number, name: string, license?: string, license2?: string } | null)} deps.findPlayer
 * @param {(src: number, message: string) => void} deps.dropPlayer
 * @param {(msg: string) => void} [deps.log]
 */
function createApi(deps) {
    const { config, sessions, bans, getRules, exchangeCode, screenshots, limiters, findPlayer, dropPlayer } = deps;
    const log = deps.log || (() => {});
    const allowedRedirects = new Set(config.redirectPorts.map((p) => `http://127.0.0.1:${p}/callback`));

    async function handle({ method, path, body, ip }) {
        try {
            if (method !== 'POST') return reply(405, { ok: false, error: 'method_not_allowed' });
            if (typeof body !== 'string' || Buffer.byteLength(body, 'utf8') > bodyLimit(path, config)) {
                if (!limiters.general.take(`ip:${ip}`)) return reply(429, { ok: false, error: 'rate_limited' });
                return reply(413, { ok: false, error: 'too_large' });
            }
            let json;
            try {
                json = JSON.parse(body);
            } catch {
                json = null;
            }
            // Var olan bir oturumun imzalı istekleri oturum başına sınırlanır: proxy/NAT arkasındaki oyuncular
            // aynı IP kovasını paylaşıp toplu olarak düşmesin. Diğer her şey IP başına sınırlanır.
            if (!limiters.general.take(limitKey(json, ip))) return reply(429, { ok: false, error: 'rate_limited' });
            if (json === null) return reply(400, { ok: false, error: 'bad_json' });
            if (typeof json !== 'object' || Array.isArray(json)) return reply(400, { ok: false, error: 'bad_request' });

            switch (path) {
                case '/session/start':
                    if (!limiters.start.take(ip)) return reply(429, { ok: false, error: 'rate_limited' });
                    return await start(json, ip);
                case '/session/heartbeat':
                    return heartbeat(json);
                case '/session/detect':
                    return await detect(json);
                case '/session/end':
                    return end(json);
                default:
                    return reply(404, { ok: false, error: 'not_found' });
            }
        } catch (err) {
            // İç ayrıntı istemciye gitmez, yalnız sunucu konsoluna.
            log(`api hata (${path}): ${err && err.stack ? err.stack : err}`);
            return reply(500, { ok: false, error: 'internal' });
        }
    }

    function limitKey(json, ip) {
        const id = json && typeof json === 'object' ? json.sessionId : undefined;
        if (typeof id === 'string' && protocol.SESSION_ID_RE.test(id) && sessions.get(id)) return `s:${id}`;
        return `ip:${ip}`;
    }

    async function start(req, ip) {
        const { launcherVersion, consentVersion, oauthCode, codeVerifier, redirectUri, hwid } = req;
        if (typeof launcherVersion !== 'string' || !protocol.VERSION_RE.test(launcherVersion)) return bad();
        if (typeof consentVersion !== 'string' || !CONSENT_RE.test(consentVersion)) return bad();
        if (typeof oauthCode !== 'string' || !OAUTH_CODE_RE.test(oauthCode)) return bad();
        if (typeof codeVerifier !== 'string' || !CODE_VERIFIER_RE.test(codeVerifier)) return bad();
        if (typeof redirectUri !== 'string' || !allowedRedirects.has(redirectUri)) return bad();
        if (typeof hwid !== 'string' || !protocol.HEX64_RE.test(hwid)) return bad();

        if (protocol.compareVersions(launcherVersion, config.minVersion) < 0) {
            return reply(426, { ok: false, error: 'outdated', minVersion: config.minVersion });
        }
        if (consentVersion !== config.consentVersion) {
            return reply(403, { ok: false, error: 'consent_required', consentVersion: config.consentVersion });
        }

        const user = await exchangeCode({
            clientId: config.clientId,
            clientSecret: config.clientSecret,
            code: oauthCode,
            codeVerifier,
            redirectUri,
        });
        if (!user || !protocol.DISCORD_ID_RE.test(user.id)) return reply(401, { ok: false, error: 'oauth_failed' });

        const hwidHash = protocol.hmacHex(config.hwidPepper, hwid);
        const ban = await bans.findActive({ discordId: user.id, hwidHash });
        if (ban) {
            log(`banlı giriş denemesi: discord ${user.id} -> ${ban.banCode}`);
            return reply(403, { ok: false, error: 'banned', banCode: ban.banCode });
        }

        await bans.recordConsent(user.id, consentVersion);
        const session = sessions.create({ discordId: user.id, username: user.username, hwidHash, ip });
        const rules = getRules();
        session.rulesVersion = rules.version;
        return reply(200, {
            ok: true,
            sessionId: session.id,
            sessionKey: session.key.toString('base64'),
            discordId: user.id,
            username: user.username,
            heartbeatSeconds: config.heartbeatSeconds,
            scanSeconds: config.scanSeconds,
            connectAddress: config.connectAddress,
            rules,
        });
    }

    function heartbeat(envelope) {
        const v = sessions.verifyEnvelope('/session/heartbeat', envelope);
        if (!v.ok) return reply(v.status, { ok: false, error: v.error });
        const payload = parsePayload(v.payload);
        if (!payload || typeof payload.fivemRunning !== 'boolean' || typeof payload.rulesVersion !== 'string' || payload.rulesVersion.length > 32) {
            return bad();
        }
        v.session.fivemRunning = payload.fivemRunning;
        const rules = getRules();
        if (payload.rulesVersion !== rules.version) {
            v.session.rulesVersion = rules.version;
            return reply(200, { ok: true, rules });
        }
        return reply(200, { ok: true });
    }

    async function detect(envelope) {
        const v = sessions.verifyEnvelope('/session/detect', envelope);
        if (!v.ok) return reply(v.status, { ok: false, error: v.error });
        const payload = parsePayload(v.payload);
        if (!payload) return bad();

        const findings = validateFindings(getRules(), payload.findings);
        if (findings.length === 0) return reply(400, { ok: false, error: 'no_valid_findings' });

        let screenshotFile = null;
        if (payload.screenshot !== undefined) {
            const shot = screenshots.decode(payload.screenshot, payload.screenshotType);
            if (shot.ok) screenshotFile = screenshots.save(config.screenshotDir, shot.buffer, shot.ext);
            else log(`ekran görüntüsü reddedildi (${shot.error}), discord ${v.session.discordId}`);
        }

        const session = v.session;
        const player = findPlayer(session.discordId);
        const ban = await bans.create({
            discordId: session.discordId,
            discordName: session.username,
            license: player && player.license,
            license2: player && player.license2,
            hwidHash: session.hwidHash,
            findings,
            screenshotFile,
            playerName: player && player.name,
        });
        sessions.end(session.id);
        log(`BAN ${ban.banCode}: discord ${session.discordId} (${ban.reason})`);
        if (player) dropPlayer(player.src, `Sunucudan banlandın. Ban kodu: ${ban.banCode} — itiraz için Discord'daki ticket sistemini kullan.`);
        return reply(200, { ok: true, banCode: ban.banCode });
    }

    function end(envelope) {
        const v = sessions.verifyEnvelope('/session/end', envelope);
        if (!v.ok) return reply(v.status, { ok: false, error: v.error });
        sessions.end(v.session.id);
        return reply(200, { ok: true });
    }

    return { handle };
}

// Yalnız /session/detect ekran görüntüsü taşır; diğer uçlar küçük gövde kabul eder.
const SMALL_BODY_BYTES = 16 * 1024;
function bodyLimit(path, config) {
    return path === '/session/detect' ? config.maxBodyBytes : SMALL_BODY_BYTES;
}

function parsePayload(text) {
    try {
        const value = JSON.parse(text);
        return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch {
        return null;
    }
}

function reply(status, body) {
    return { status, body: JSON.stringify(body) };
}

function bad() {
    return reply(400, { ok: false, error: 'bad_request' });
}

module.exports = { createApi, bodyLimit, SMALL_BODY_BYTES };
