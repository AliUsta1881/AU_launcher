'use strict';
// Ban kayıtları. db: { query(sql, params) => Promise<rows>, execute(sql, params) => Promise<any> } — testte sahte DB verilir.
const protocol = require('./protocol');

const QBX_BANNED_BY = 'AU_launcher';
const QBX_PERMANENT = 2147483647;

function qbxReason(banCode) {
    return `AU_launcher ban kodu: ${banCode}`;
}

class BanService {
    constructor(db, options = {}) {
        this.db = db;
        this.generateCode = options.generateCode || protocol.generateBanCode;
    }

    /**
     * Verilen kimliklerden herhangi biri aktif bir AU banına denk geliyorsa banı döner.
     * @param {{ discordId?: string, hwidHash?: string, license?: string, license2?: string }} ids
     */
    async findActive(ids) {
        const clauses = [];
        const params = [];
        for (const [column, value] of [['discord_id', ids.discordId], ['hwid_hash', ids.hwidHash], ['license', ids.license], ['license2', ids.license2]]) {
            if (typeof value === 'string' && value.length > 0) {
                clauses.push(`${column} = ?`);
                params.push(value);
            }
        }
        if (clauses.length === 0) return null;
        const rows = await this.db.query(
            `SELECT ban_code, discord_id FROM au_launcher_bans WHERE status IN ('active','upheld') AND (${clauses.join(' OR ')}) ORDER BY id DESC LIMIT 1`,
            params,
        );
        return rows && rows.length > 0 ? { banCode: rows[0].ban_code, discordId: rows[0].discord_id } : null;
    }

    async recordConsent(discordId, consentVersion) {
        await this.db.execute(
            'INSERT IGNORE INTO au_launcher_consents (discord_id, consent_version) VALUES (?, ?)',
            [discordId, consentVersion],
        );
    }

    /**
     * Ban yazar: AU tablosu + qbx_core `bans` (IP'siz, kalıcı). Ban kodu çakışırsa yeniden üretir.
     */
    async create({ discordId, discordName, license, license2, hwidHash, findings, screenshotFile, playerName }) {
        const reason = summarize(findings);
        const evidence = JSON.stringify({ findings });
        for (let attempt = 0; attempt < 5; attempt++) {
            const banCode = this.generateCode();
            try {
                await this.db.execute(
                    'INSERT INTO au_launcher_bans (ban_code, discord_id, discord_name, license, license2, hwid_hash, reason, evidence_json, screenshot_file) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [banCode, discordId, discordName || null, license || null, license2 || null, hwidHash || null, reason, evidence, screenshotFile || null],
                );
            } catch (err) {
                if (isDuplicate(err)) continue;
                throw err;
            }
            await this.db.execute(
                'INSERT INTO bans (name, license, discord, ip, reason, expire, bannedby) VALUES (?, ?, ?, NULL, ?, ?, ?)',
                [(playerName || discordName || 'AU_launcher').slice(0, 50), license2 || license || null, `discord:${discordId}`, qbxReason(banCode), QBX_PERMANENT, QBX_BANNED_BY],
            );
            return { banCode, reason };
        }
        throw new Error('ban kodu üretilemedi');
    }
}

function isDuplicate(err) {
    const text = String((err && (err.code || err.message)) || '');
    return text.includes('ER_DUP_ENTRY') || text.includes('Duplicate entry');
}

function summarize(findings) {
    const parts = findings.slice(0, 5).map((f) => `${f.kind}:${f.name || f.title || f.sha256 || '?'}`);
    return `Launcher tespiti (${parts.join(', ')})`.slice(0, 255);
}

module.exports = { BanService, QBX_BANNED_BY, QBX_PERMANENT, qbxReason };
