import type { AppealRow, BanRow, History, Repo } from '../src/repo.js';

export function ban(overrides: Partial<BanRow> = {}): BanRow {
    return {
        ban_code: 'AU-7K2M-9QXD',
        discord_id: '111111111111111111',
        discord_name: 'oyuncu',
        license: 'license:aaa',
        license2: 'license2:bbb',
        hwid_hash: 'f'.repeat(64),
        reason: 'Launcher tespiti (process:cheat.exe)',
        evidence_json: JSON.stringify({ findings: [{ kind: 'process', ruleId: 'p:0', name: 'cheat.exe', path: 'C:\\x\\cheat.exe', sha256: 'a'.repeat(64) }] }),
        screenshot_file: null,
        status: 'active',
        created_at: new Date('2026-12-01T10:00:00Z'),
        resolved_at: null,
        resolved_by: null,
        ...overrides,
    };
}

export function appeal(overrides: Partial<AppealRow> = {}): AppealRow {
    return {
        id: 1,
        ban_code: 'AU-7K2M-9QXD',
        discord_id: '111111111111111111',
        statement: 'Hile kullanmadım, bu bir hata.',
        appeal_channel_id: '222222222222222222',
        evidence_channel_id: '333333333333333333',
        status: 'open',
        created_at: new Date('2026-12-02T10:00:00Z'),
        closed_at: null,
        closed_by: null,
        ...overrides,
    };
}

export class FakeRepo implements Repo {
    bans = new Map<string, BanRow>();
    openAppeals = new Set<string>();
    getBanCalls = 0;
    nextId = 1;

    async getBan(code: string) {
        this.getBanCalls++;
        return this.bans.get(code) ?? null;
    }
    async createAppeal(input: { banCode: string }) {
        if (this.openAppeals.has(input.banCode)) return { ok: false as const, reason: 'already_open' as const };
        this.openAppeals.add(input.banCode);
        return { ok: true as const, id: this.nextId++ };
    }
    async setAppealChannels() {}
    async getOpenAppeal() {
        return null;
    }
    async getAppealByEvidenceChannel() {
        return null;
    }
    async closeAppeal() {
        return true;
    }
    async decideBan() {
        return true;
    }
    async deleteQbxBan() {
        return 1;
    }
    async history(): Promise<History> {
        return { bans: [], appeals: [], qbx: [] };
    }
}
