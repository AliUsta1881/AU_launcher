// Veritabanı erişimi. Tüm sorgular parametreli (prepared statement); SQL metnine kullanıcı girdisi eklenmez.
import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';

export type BanStatus = 'active' | 'lifted' | 'upheld';
export type AppealStatus = 'open' | 'lifted' | 'upheld' | 'closed';

export interface BanRow {
    ban_code: string;
    discord_id: string;
    discord_name: string | null;
    license: string | null;
    license2: string | null;
    hwid_hash: string | null;
    reason: string;
    evidence_json: string;
    screenshot_file: string | null;
    status: BanStatus;
    created_at: Date;
    resolved_at: Date | null;
    resolved_by: string | null;
}

export interface AppealRow {
    id: number;
    ban_code: string;
    discord_id: string;
    statement: string;
    appeal_channel_id: string | null;
    evidence_channel_id: string | null;
    status: AppealStatus;
    created_at: Date;
    closed_at: Date | null;
    closed_by: string | null;
}

export interface QbxBanRow {
    name: string | null;
    license: string | null;
    discord: string | null;
    reason: string | null;
    expire: number | null;
    bannedby: string | null;
}

export interface History {
    bans: BanRow[];
    appeals: AppealRow[];
    qbx: QbxBanRow[];
}

export interface Repo {
    getBan(banCode: string): Promise<BanRow | null>;
    createAppeal(input: { banCode: string; discordId: string; statement: string }): Promise<{ ok: true; id: number } | { ok: false; reason: 'already_open' }>;
    setAppealChannels(id: number, appealChannelId: string, evidenceChannelId: string): Promise<void>;
    getOpenAppeal(banCode: string): Promise<AppealRow | null>;
    /** Kanıt kanalına ait en son itiraz (açık ya da karar verilmiş). */
    getAppealByEvidenceChannel(channelId: string): Promise<AppealRow | null>;
    closeAppeal(id: number, status: Exclude<AppealStatus, 'open'>, by: string): Promise<boolean>;
    /** Yalnız 'active' durumdaki banı değiştirir; değişmediyse false (çift tıklama yarışı). */
    decideBan(banCode: string, status: 'lifted' | 'upheld', by: string): Promise<boolean>;
    deleteQbxBan(banCode: string): Promise<number>;
    history(ids: { discordId: string; hwidHash: string | null; license: string | null; license2: string | null }, excludeCode?: string): Promise<History>;
}

const QBX_BANNED_BY = 'AU_launcher';
export const qbxReason = (banCode: string) => `AU_launcher ban kodu: ${banCode}`;
const HISTORY_LIMIT = 15;

export class MysqlRepo implements Repo {
    constructor(private readonly pool: Pool) {}

    async getBan(banCode: string): Promise<BanRow | null> {
        const [rows] = await this.pool.execute<(BanRow & RowDataPacket)[]>(
            'SELECT ban_code, discord_id, discord_name, license, license2, hwid_hash, reason, evidence_json, screenshot_file, status, created_at, resolved_at, resolved_by FROM au_launcher_bans WHERE ban_code = ? LIMIT 1',
            [banCode],
        );
        return rows[0] ?? null;
    }

    async createAppeal(input: { banCode: string; discordId: string; statement: string }) {
        try {
            const [res] = await this.pool.execute<ResultSetHeader>(
                'INSERT INTO au_launcher_appeals (ban_code, discord_id, statement, open_key) VALUES (?, ?, ?, ?)',
                [input.banCode, input.discordId, input.statement, input.banCode],
            );
            return { ok: true as const, id: res.insertId };
        } catch (err) {
            if ((err as { code?: string }).code === 'ER_DUP_ENTRY') return { ok: false as const, reason: 'already_open' as const };
            throw err;
        }
    }

    async setAppealChannels(id: number, appealChannelId: string, evidenceChannelId: string): Promise<void> {
        await this.pool.execute('UPDATE au_launcher_appeals SET appeal_channel_id = ?, evidence_channel_id = ? WHERE id = ?', [appealChannelId, evidenceChannelId, id]);
    }

    async getOpenAppeal(banCode: string): Promise<AppealRow | null> {
        const [rows] = await this.pool.execute<(AppealRow & RowDataPacket)[]>(
            "SELECT id, ban_code, discord_id, statement, appeal_channel_id, evidence_channel_id, status, created_at, closed_at, closed_by FROM au_launcher_appeals WHERE open_key = ? LIMIT 1",
            [banCode],
        );
        return rows[0] ?? null;
    }

    async getAppealByEvidenceChannel(channelId: string): Promise<AppealRow | null> {
        const [rows] = await this.pool.execute<(AppealRow & RowDataPacket)[]>(
            'SELECT id, ban_code, discord_id, statement, appeal_channel_id, evidence_channel_id, status, created_at, closed_at, closed_by FROM au_launcher_appeals WHERE evidence_channel_id = ? ORDER BY id DESC LIMIT 1',
            [channelId],
        );
        return rows[0] ?? null;
    }

    async closeAppeal(id: number, status: Exclude<AppealStatus, 'open'>, by: string): Promise<boolean> {
        const [res] = await this.pool.execute<ResultSetHeader>(
            'UPDATE au_launcher_appeals SET status = ?, open_key = NULL, closed_at = NOW(), closed_by = ? WHERE id = ? AND open_key IS NOT NULL',
            [status, by, id],
        );
        return res.affectedRows > 0;
    }

    async decideBan(banCode: string, status: 'lifted' | 'upheld', by: string): Promise<boolean> {
        const [res] = await this.pool.execute<ResultSetHeader>(
            "UPDATE au_launcher_bans SET status = ?, resolved_at = NOW(), resolved_by = ? WHERE ban_code = ? AND status = 'active'",
            [status, by, banCode],
        );
        return res.affectedRows > 0;
    }

    async deleteQbxBan(banCode: string): Promise<number> {
        const [res] = await this.pool.execute<ResultSetHeader>('DELETE FROM bans WHERE bannedby = ? AND reason = ?', [QBX_BANNED_BY, qbxReason(banCode)]);
        return res.affectedRows;
    }

    async history(ids: { discordId: string; hwidHash: string | null; license: string | null; license2: string | null }, excludeCode?: string): Promise<History> {
        const clauses = ['discord_id = ?'];
        const params: string[] = [ids.discordId];
        for (const [column, value] of [['hwid_hash', ids.hwidHash], ['license', ids.license], ['license2', ids.license2]] as const) {
            if (value) {
                clauses.push(`${column} = ?`);
                params.push(value);
            }
        }
        const [bans] = await this.pool.execute<(BanRow & RowDataPacket)[]>(
            `SELECT ban_code, discord_id, discord_name, license, license2, hwid_hash, reason, evidence_json, screenshot_file, status, created_at, resolved_at, resolved_by
             FROM au_launcher_bans WHERE (${clauses.join(' OR ')}) AND ban_code <> ? ORDER BY id DESC LIMIT ${HISTORY_LIMIT}`,
            [...params, excludeCode ?? ''],
        );
        const codes = [excludeCode ?? '', ...bans.map((b) => b.ban_code)];
        const [appeals] = await this.pool.execute<(AppealRow & RowDataPacket)[]>(
            `SELECT id, ban_code, discord_id, statement, appeal_channel_id, evidence_channel_id, status, created_at, closed_at, closed_by
             FROM au_launcher_appeals WHERE discord_id = ? OR ban_code IN (${codes.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT ${HISTORY_LIMIT}`,
            [ids.discordId, ...codes],
        );
        // qbx `bans.license` sütunu license2 ya da license taşır; boş kimlikler sorguya girmez.
        const qbxParams = [`discord:${ids.discordId}`, ...[ids.license, ids.license2].filter((v): v is string => !!v)];
        const qbxClauses = ['discord = ?', ...qbxParams.slice(1).map(() => 'license = ?')];
        const [qbx] = await this.pool.execute<(QbxBanRow & RowDataPacket)[]>(
            `SELECT name, license, discord, reason, expire, bannedby FROM bans WHERE ${qbxClauses.join(' OR ')} ORDER BY expire DESC LIMIT ${HISTORY_LIMIT}`,
            qbxParams,
        );
        return { bans, appeals, qbx };
    }
}
