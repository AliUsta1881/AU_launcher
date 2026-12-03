import { describe, expect, it } from 'vitest';
import { LIMITS, buildEvidenceEmbeds, chunkLines, escapeText, fitEmbed, parseFindings } from '../src/evidence.js';
import { appeal, ban } from './fakeRepo.js';

const embedSize = (e: { title?: string; description?: string; footer?: { text: string }; fields?: { name: string; value: string }[] }) =>
    (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0) + (e.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0);

describe('escapeText', () => {
    it.each([
        ['@everyone', '@everyone'],
        ['@here', '@here'],
        ['<@&400000000000000000>', '<@&'],
        ['<@400000000000000000>', '<@4'],
        ['https://discord.gg/davet', 'discord.gg/'],
    ])('bahsetme/davet nötrlenir: %s', (input, forbidden) => {
        expect(escapeText(input)).not.toContain(forbidden);
    });

    it('markdown ve kod bloğu kaçışı', () => {
        const out = escapeText('```js\n**kalın** [link](http://x) `kod`');
        expect(out).not.toContain('```');
        expect(out).toContain('\\*\\*');
        expect(out).toContain('\\[link\\]');
        expect(out).not.toContain('\n');
    });

    it('uzunluk sınırı', () => {
        expect(escapeText('x'.repeat(500), 50).length).toBe(50);
    });

    it('null/undefined güvenli', () => {
        expect(escapeText(undefined)).toBe('');
        expect(escapeText(null)).toBe('');
    });
});

describe('chunkLines / fitEmbed', () => {
    it('alan değerleri 1024 karakteri aşmaz', () => {
        const fields = chunkLines('Bulgular', Array.from({ length: 200 }, (_, i) => `• satır ${i} ${'x'.repeat(50)}`), 25);
        for (const f of fields) expect(f.value.length).toBeLessThanOrEqual(LIMITS.fieldValue);
        expect(fields.length).toBeLessThanOrEqual(25);
    });

    it('tek satır 1024\'ten uzunsa kırpılır', () => {
        const [f] = chunkLines('x', ['y'.repeat(5000)], 5);
        expect(f!.value.length).toBeLessThanOrEqual(LIMITS.fieldValue);
    });

    it('embed toplamı 6000 ve 25 alan sınırında kalır', () => {
        const e = fitEmbed({ title: 't', fields: Array.from({ length: 40 }, () => ({ name: 'n', value: 'v'.repeat(1000) })) });
        expect(e.fields!.length).toBeLessThanOrEqual(25);
        expect(embedSize(e)).toBeLessThanOrEqual(LIMITS.embedTotal);
    });
});

describe('buildEvidenceEmbeds', () => {
    it('kötü niyetli kanıt metinleri kimseyi etiketleyemez ve sınırları aşmaz', () => {
        const findings = Array.from({ length: 50 }, (_, i) => ({
            kind: 'window',
            ruleId: `w:${i}`,
            title: `@everyone <@&400000000000000000> \`\`\`${'A'.repeat(300)}`,
        }));
        const b = ban({ evidence_json: JSON.stringify({ findings }), discord_name: '@here' });
        const embeds = buildEvidenceEmbeds(b, appeal({ statement: '@everyone yardım ```' }), {
            bans: Array.from({ length: 15 }, (_, i) => ban({ ban_code: `AU-0000-000${i % 10}`, reason: '@everyone'.repeat(30) })),
            appeals: [appeal({ id: 2, status: 'upheld' })],
            qbx: [{ name: 'x', license: 'l', discord: 'd', reason: '<@&1>', expire: 2147483647, bannedby: 'Anti Cheat' }],
        });
        for (const e of embeds) {
            const all = JSON.stringify(e);
            expect(all).not.toMatch(/@everyone|@here|<@&\d/);
            expect(embedSize(e)).toBeLessThanOrEqual(LIMITS.embedTotal);
            expect(e.fields!.length).toBeLessThanOrEqual(LIMITS.fields);
        }
    });

    it('geçmiş kayıtlarda farklı Discord hesabı (HWID eşleşmesi) belirtilir', () => {
        const embeds = buildEvidenceEmbeds(ban(), appeal(), {
            bans: [ban({ ban_code: 'AU-0000-0001', discord_id: '555555555555555555' })],
            appeals: [],
            qbx: [],
        });
        expect(JSON.stringify(embeds[1])).toContain('farklı Discord');
    });

    it('bozuk kanıt JSON\'u çökertmez', () => {
        expect(parseFindings('{bozuk')).toEqual([]);
        expect(parseFindings('{"findings":"x"}')).toEqual([]);
        expect(() => buildEvidenceEmbeds(ban({ evidence_json: 'null' }), appeal(), { bans: [], appeals: [], qbx: [] })).not.toThrow();
    });

    it('sahte sha256 değerleri kod bloğuna girmez', () => {
        const b = ban({ evidence_json: JSON.stringify({ findings: [{ kind: 'file', sha256: '`<@&1>`' }] }) });
        expect(JSON.stringify(buildEvidenceEmbeds(b, appeal(), { bans: [], appeals: [], qbx: [] }))).not.toContain('<@&1>');
    });
});
