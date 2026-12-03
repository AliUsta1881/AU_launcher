import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { formatTranscript, resolveScreenshotPath } from '../src/files.js';

const DIR = path.resolve('/srv/shots');

describe('resolveScreenshotPath', () => {
    it('geçerli ad klasör içine çözülür', () => {
        expect(resolveScreenshotPath(DIR, `${'a'.repeat(32)}.jpg`)).toBe(path.join(DIR, `${'a'.repeat(32)}.jpg`));
    });

    it.each([
        '../../../windows/win.ini',
        '..\\..\\secret.jpg',
        `${'a'.repeat(32)}.exe`,
        `${'A'.repeat(32)}.jpg`,
        `/etc/${'a'.repeat(32)}.jpg`,
        `C:\\${'a'.repeat(32)}.jpg`,
        `${'a'.repeat(32)}.jpg\u0000.txt`,
        '',
        null,
        undefined,
    ])('reddedilir: %s', (file) => {
        expect(resolveScreenshotPath(DIR, file as string | null)).toBeNull();
    });
});

describe('formatTranscript', () => {
    it('mesajları sırayla yazar', () => {
        const t = formatTranscript('itiraz-x', [
            { author: 'a#1', authorId: '1', createdAt: new Date('2026-12-01T10:00:00Z'), content: 'merhaba', attachments: ['https://cdn/x.png'] },
        ]);
        expect(t).toContain('[2026-12-01 10:00:00] a#1 (1): merhaba');
        expect(t).toContain('ek: https://cdn/x.png');
    });
});

describe('loadConfig', () => {
    const valid = {
        DISCORD_TOKEN: 'T'.repeat(70),
        DISCORD_GUILD_ID: '100000000000000000',
        DISCORD_TICKET_CATEGORY_ID: '100000000000000001',
        DISCORD_LOG_CHANNEL_ID: '100000000000000002',
        DISCORD_READER_ROLE_ID: '100000000000000003',
        DB_USER: 'bot',
        DB_PASSWORD: 'cok-gizli-sifre',
        DB_NAME: 'pacific',
        SCREENSHOT_DIR: path.resolve('/srv/shots'),
    };

    it('geçerli yapılandırma', () => {
        const c = loadConfig(valid);
        expect(c.db.port).toBe(3306);
        expect(c.db.host).toBe('127.0.0.1');
    });

    it('eksik değerler listelenir ama gizli değerler hata mesajına girmez', () => {
        expect(() => loadConfig({ ...valid, DISCORD_GUILD_ID: 'abc', DB_PORT: '99999' })).toThrow(/DISCORD_GUILD_ID.*DB_PORT/);
        try {
            loadConfig({ ...valid, DB_NAME: 'x; DROP' });
        } catch (e) {
            const msg = String(e);
            expect(msg).not.toContain(valid.DB_PASSWORD);
            expect(msg).not.toContain(valid.DISCORD_TOKEN);
        }
    });

    it('göreli ekran görüntüsü klasörü reddedilir', () => {
        expect(() => loadConfig({ ...valid, SCREENSHOT_DIR: 'shots' })).toThrow(/SCREENSHOT_DIR/);
    });
});
