import { describe, expect, it } from 'vitest';
import { AppealService, checkStaffAction, COOLDOWN_MS, OPEN_APPEAL_MESSAGES } from '../src/appeals.js';
import { FakeRepo, appeal, ban } from './fakeRepo.js';

const OWNER = '111111111111111111';
const OTHER = '999999999999999999';
const STATEMENT = 'Hile kullanmadım, bu bir hata.';

function setup() {
    const repo = new FakeRepo();
    repo.bans.set('AU-7K2M-9QXD', ban());
    let t = 1_000_000;
    const clock = { advance: (ms: number) => (t += ms) };
    const svc = new AppealService(repo, () => t);
    return { repo, svc, clock };
}

describe('AppealService.open', () => {
    it('ban sahibi itiraz açabilir', async () => {
        const { svc } = setup();
        const r = await svc.open(OWNER, 'au-7k2m-9qxd', STATEMENT);
        expect(r.ok).toBe(true);
    });

    it('başkasının ban koduyla itiraz açılamaz ve mesaj "yok" ile aynıdır', async () => {
        const { svc, clock } = setup();
        const other = await svc.open(OTHER, 'AU-7K2M-9QXD', STATEMENT);
        clock.advance(COOLDOWN_MS);
        const missing = await svc.open(OTHER, 'AU-0000-0000', STATEMENT);
        expect(other).toEqual({ ok: false, reason: 'not_found' });
        expect(missing).toEqual({ ok: false, reason: 'not_found' });
    });

    it('kaldırılmış ve onaylanmış banlara itiraz yok', async () => {
        const { svc, repo, clock } = setup();
        repo.bans.set('AU-7K2M-9QXD', ban({ status: 'lifted' }));
        expect(await svc.open(OWNER, 'AU-7K2M-9QXD', STATEMENT)).toEqual({ ok: false, reason: 'already_lifted' });
        clock.advance(COOLDOWN_MS);
        repo.bans.set('AU-7K2M-9QXD', ban({ status: 'upheld' }));
        expect(await svc.open(OWNER, 'AU-7K2M-9QXD', STATEMENT)).toEqual({ ok: false, reason: 'already_decided' });
    });

    it('aynı ban için ikinci açık itiraz engellenir', async () => {
        const { svc, clock } = setup();
        await svc.open(OWNER, 'AU-7K2M-9QXD', STATEMENT);
        clock.advance(COOLDOWN_MS);
        expect(await svc.open(OWNER, 'AU-7K2M-9QXD', STATEMENT)).toEqual({ ok: false, reason: 'already_open' });
    });

    it('geçersiz kod veritabanına gitmez', async () => {
        const { svc, repo } = setup();
        expect(await svc.open(OWNER, "x' OR 1=1 --", STATEMENT)).toEqual({ ok: false, reason: 'invalid_code' });
        expect(repo.getBanCalls).toBe(0);
    });

    it.each(['kısa', '', '   ', 'x'.repeat(1001), 42])('açıklama sınırları: %s', async (statement) => {
        const { svc } = setup();
        expect(await svc.open(OWNER, 'AU-7K2M-9QXD', statement)).toEqual({ ok: false, reason: 'bad_statement' });
    });

    it('kullanıcı başına bekleme süresi kod tahminini yavaşlatır', async () => {
        const { svc, clock } = setup();
        await svc.open(OTHER, 'AU-0000-0001', STATEMENT);
        expect(await svc.open(OTHER, 'AU-0000-0002', STATEMENT)).toEqual({ ok: false, reason: 'cooldown' });
        clock.advance(COOLDOWN_MS);
        expect((await svc.open(OTHER, 'AU-0000-0003', STATEMENT)).ok).toBe(false);
    });

    it('her hata kodu için Türkçe mesaj var', () => {
        for (const key of ['invalid_code', 'not_found', 'already_lifted', 'already_decided', 'already_open', 'bad_statement', 'cooldown'] as const) {
            expect(OPEN_APPEAL_MESSAGES[key].length).toBeGreaterThan(5);
        }
    });
});

describe('checkStaffAction', () => {
    const CODE = 'AU-7K2M-9QXD';
    const EVIDENCE = '333333333333333333';

    it('açık itirazda kanıt kanalındaki her buton geçerli', () => {
        for (const action of ['lift', 'uphold', 'close'] as const) {
            expect(checkStaffAction(appeal(), action, CODE, EVIDENCE)).toBe('ok');
        }
    });

    it('karar verildikten sonra yalnız Kapat çalışır (kanallar arşivlenebilsin)', () => {
        const decided = appeal({ status: 'lifted' });
        expect(checkStaffAction(decided, 'close', CODE, EVIDENCE)).toBe('ok');
        expect(checkStaffAction(decided, 'lift', CODE, EVIDENCE)).toBe('already_decided');
        expect(checkStaffAction(decided, 'uphold', CODE, EVIDENCE)).toBe('already_decided');
    });

    it('başka kanaldan, başka ban koduyla ya da itirazsız buton reddedilir', () => {
        expect(checkStaffAction(appeal(), 'lift', CODE, '222222222222222222')).toBe('not_found');
        expect(checkStaffAction(appeal(), 'lift', 'AU-0000-0000', EVIDENCE)).toBe('not_found');
        expect(checkStaffAction(null, 'close', CODE, EVIDENCE)).toBe('not_found');
    });
});