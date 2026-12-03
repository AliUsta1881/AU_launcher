'use strict';
// Bellekteki launcher oturumları. Sunucu yeniden başlarsa oturumlar düşer, launcher yeniden giriş yapar.
const protocol = require('./protocol');

class SessionStore {
    /**
     * @param {{ now?: () => number }} [options] now: saniye cinsinden unix zamanı (testte sabitlenir)
     */
    constructor(options = {}) {
        this.now = options.now || (() => Math.floor(Date.now() / 1000));
        this.byId = new Map();
        this.byDiscord = new Map();
    }

    create({ discordId, username, hwidHash, ip }) {
        const old = this.byDiscord.get(discordId);
        if (old) this.end(old.id);
        const session = {
            id: protocol.newSessionId(),
            key: protocol.newSessionKey(),
            discordId,
            username,
            hwidHash,
            ip,
            lastSeq: 0,
            createdAt: this.now(),
            lastSeen: this.now(),
            fivemRunning: false,
            rulesVersion: null,
        };
        this.byId.set(session.id, session);
        this.byDiscord.set(discordId, session);
        return session;
    }

    get(id) {
        return this.byId.get(id) || null;
    }

    findByDiscord(discordId) {
        return this.byDiscord.get(discordId) || null;
    }

    end(id) {
        const session = this.byId.get(id);
        if (!session) return;
        this.byId.delete(id);
        if (this.byDiscord.get(session.discordId) === session) this.byDiscord.delete(session.discordId);
    }

    isFresh(session, timeoutSeconds) {
        return !!session && this.now() - session.lastSeen <= timeoutSeconds;
    }

    /**
     * İmzalı zarfı doğrular. Başarılıysa seq/lastSeen güncellenir.
     * @returns {{ ok: true, session: object, payload: string } | { ok: false, status: number, error: string }}
     */
    verifyEnvelope(path, envelope) {
        if (!envelope || typeof envelope !== 'object') return fail(400, 'bad_request');
        const { sessionId, seq, ts, payload, sig } = envelope;
        if (typeof sessionId !== 'string' || !protocol.SESSION_ID_RE.test(sessionId)) return fail(400, 'bad_request');
        if (!Number.isSafeInteger(seq) || seq < 1) return fail(400, 'bad_request');
        if (!Number.isSafeInteger(ts) || ts < 0) return fail(400, 'bad_request');
        if (typeof payload !== 'string') return fail(400, 'bad_request');

        const session = this.byId.get(sessionId);
        if (!session) return fail(401, 'no_session');
        // Önce imza: imzasız istek seq/zaman bilgisi bile sızdırmasın.
        if (!protocol.verifySignature(session.key, path, sessionId, seq, ts, payload, sig)) return fail(401, 'bad_signature');
        if (Math.abs(this.now() - ts) > protocol.MAX_CLOCK_SKEW_SECONDS) return fail(401, 'stale');
        if (seq <= session.lastSeq) return fail(401, 'replay');

        session.lastSeq = seq;
        session.lastSeen = this.now();
        return { ok: true, session, payload };
    }

    // Uzun süre sinyal vermeyen oturumları temizle.
    prune(maxIdleSeconds) {
        const now = this.now();
        for (const session of [...this.byId.values()]) {
            if (now - session.lastSeen > maxIdleSeconds) this.end(session.id);
        }
    }

    size() {
        return this.byId.size;
    }
}

function fail(status, error) {
    return { ok: false, status, error };
}

module.exports = { SessionStore };
