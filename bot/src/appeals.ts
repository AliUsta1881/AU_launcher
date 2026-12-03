// İtiraz iş kuralları: Discord'dan bağımsız (testlerde sahte Repo ile çalışır).
import { normalizeBanCode, type StaffAction } from './ids.js';
import type { AppealRow, BanRow, Repo } from './repo.js';

/**
 * Yetkili butonunun bu itiraz için geçerli olup olmadığına karar verir.
 * Buton yalnız o itirazın kanıt kanalında geçerlidir. Karar (kaldır/onayla) bir kez verilir; "Kapat" karardan
 * sonra da çalışır ki kanallar arşivlenip silinebilsin.
 */
export function checkStaffAction(
    appeal: AppealRow | null,
    action: StaffAction,
    banCode: string,
    channelId: string,
): 'ok' | 'not_found' | 'already_decided' {
    if (!appeal || appeal.ban_code !== banCode || appeal.evidence_channel_id !== channelId) return 'not_found';
    if (action !== 'close' && appeal.status !== 'open') return 'already_decided';
    return 'ok';
}

export const STATEMENT_MIN = 10;
export const STATEMENT_MAX = 1000;
export const COOLDOWN_MS = 60_000;

export type OpenAppealResult =
    | { ok: true; appealId: number; ban: BanRow }
    | { ok: false; reason: 'invalid_code' | 'not_found' | 'already_lifted' | 'already_decided' | 'already_open' | 'bad_statement' | 'cooldown' };

/** Kullanıcıya gösterilecek mesajlar. not_found hem "yok" hem "başkasının" için aynıdır (kod tahmini/sızıntı olmasın). */
export const OPEN_APPEAL_MESSAGES: Record<Exclude<OpenAppealResult, { ok: true }>['reason'], string> = {
    invalid_code: 'Ban kodu biçimi geçersiz. Kod `AU-XXXX-XXXX` biçimindedir.',
    not_found: 'Bu ban kodu bulunamadı ya da senin Discord hesabına ait değil. Launcher\'a giriş yaptığın hesapla itiraz açmalısın.',
    already_lifted: 'Bu ban zaten kaldırılmış.',
    already_decided: 'Bu bana yapılan itiraz daha önce değerlendirilip reddedildi.',
    already_open: 'Bu ban için zaten açık bir itirazın var.',
    bad_statement: `Açıklama ${STATEMENT_MIN}-${STATEMENT_MAX} karakter olmalı.`,
    cooldown: 'Çok sık deneme yaptın. Bir dakika sonra tekrar dene.',
};

export class AppealService {
    private readonly lastAttempt = new Map<string, number>();

    constructor(
        private readonly repo: Repo,
        private readonly now: () => number = Date.now,
    ) {}

    async open(userId: string, rawCode: unknown, rawStatement: unknown): Promise<OpenAppealResult> {
        const now = this.now();
        const last = this.lastAttempt.get(userId);
        if (last !== undefined && now - last < COOLDOWN_MS) return { ok: false, reason: 'cooldown' };
        this.lastAttempt.set(userId, now);
        this.sweep(now);

        const code = normalizeBanCode(rawCode);
        if (!code) return { ok: false, reason: 'invalid_code' };
        const statement = typeof rawStatement === 'string' ? rawStatement.trim() : '';
        if (statement.length < STATEMENT_MIN || statement.length > STATEMENT_MAX) return { ok: false, reason: 'bad_statement' };

        const ban = await this.repo.getBan(code);
        if (!ban || ban.discord_id !== userId) return { ok: false, reason: 'not_found' };
        if (ban.status === 'lifted') return { ok: false, reason: 'already_lifted' };
        if (ban.status === 'upheld') return { ok: false, reason: 'already_decided' };

        const created = await this.repo.createAppeal({ banCode: code, discordId: userId, statement });
        if (!created.ok) return { ok: false, reason: 'already_open' };
        return { ok: true, appealId: created.id, ban };
    }

    private sweep(now: number): void {
        if (this.lastAttempt.size < 10_000) return;
        for (const [user, t] of this.lastAttempt) if (now - t >= COOLDOWN_MS) this.lastAttempt.delete(user);
    }
}
