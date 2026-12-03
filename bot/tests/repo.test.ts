import { describe, expect, it } from 'vitest';
import { MysqlRepo, qbxReason } from '../src/repo.js';

interface Call { sql: string; params: unknown[] }

function fakePool(respond: (sql: string) => unknown = () => [[]]) {
    const calls: Call[] = [];
    const pool = {
        calls,
        async execute(sql: string, params: unknown[]) {
            calls.push({ sql, params });
            return respond(sql);
        },
    };
    return pool;
}

const placeholders = (sql: string) => (sql.match(/\?/g) ?? []).length;
const EVIL = "1' OR '1'='1'; DROP TABLE bans; --";

describe('MysqlRepo', () => {
    it('kullanıcı girdisi SQL metnine girmez, yer tutucu sayısı parametrelerle eşleşir', async () => {
        const pool = fakePool();
        const repo = new MysqlRepo(pool as never);
        await repo.getBan(EVIL);
        await repo.history({ discordId: EVIL, hwidHash: EVIL, license: EVIL, license2: null }, EVIL);
        await repo.deleteQbxBan(EVIL);
        await repo.decideBan(EVIL, 'lifted', EVIL);
        await repo.closeAppeal(1, 'closed', EVIL);
        await repo.setAppealChannels(1, EVIL, EVIL);
        await repo.getOpenAppeal(EVIL);
        await repo.getAppealByEvidenceChannel(EVIL);
        for (const c of pool.calls) {
            expect(c.sql).not.toContain('DROP TABLE');
            expect(placeholders(c.sql)).toBe(c.params.length);
        }
    });

    it('createAppeal yinelenen açık itirazda already_open döner', async () => {
        const pool = fakePool(() => {
            throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
        });
        const repo = new MysqlRepo(pool as never);
        expect(await repo.createAppeal({ banCode: 'AU-0000-0000', discordId: '1', statement: 'x' })).toEqual({ ok: false, reason: 'already_open' });
    });

    it('createAppeal diğer DB hatalarını yukarı fırlatır', async () => {
        const pool = fakePool(() => {
            throw Object.assign(new Error('bağlantı yok'), { code: 'ECONNREFUSED' });
        });
        await expect(new MysqlRepo(pool as never).createAppeal({ banCode: 'AU-0000-0000', discordId: '1', statement: 'x' })).rejects.toThrow('bağlantı yok');
    });

    it('decideBan yalnız aktif banı değiştirir (çift tıklama yarışı)', async () => {
        const pool = fakePool(() => [{ affectedRows: 0 }]);
        const repo = new MysqlRepo(pool as never);
        expect(await repo.decideBan('AU-0000-0000', 'lifted', '1')).toBe(false);
        expect(pool.calls[0]!.sql).toContain("status = 'active'");
    });

    it('qbx ban silme yalnız AU_launcher satırını hedefler', async () => {
        const pool = fakePool(() => [{ affectedRows: 1 }]);
        await new MysqlRepo(pool as never).deleteQbxBan('AU-0000-0000');
        expect(pool.calls[0]!.params).toEqual(['AU_launcher', qbxReason('AU-0000-0000')]);
    });

    it('qbx geçmişinde boş license sorguya girmez', async () => {
        const pool = fakePool();
        await new MysqlRepo(pool as never).history({ discordId: '1', hwidHash: null, license: null, license2: null });
        const qbx = pool.calls.find((c) => c.sql.includes('FROM bans'))!;
        expect(qbx.params).toEqual(['discord:1']);
    });
});
