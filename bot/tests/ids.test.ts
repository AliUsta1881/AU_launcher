import { describe, expect, it } from 'vitest';
import { normalizeBanCode, parseStaffButtonId, staffButtonId } from '../src/ids.js';

describe('normalizeBanCode', () => {
    it.each([
        ['AU-7K2M-9QXD', 'AU-7K2M-9QXD'],
        ['  au-7k2m-9qxd ', 'AU-7K2M-9QXD'],
        ['AU7K2M9QXD', 'AU-7K2M-9QXD'],
        ['AU-7K2M -9QXD', 'AU-7K2M-9QXD'],
        ['AU-OOOO-IIII', 'AU-0000-1111'],
        ['AU-LLLL-0000', 'AU-1111-0000'],
    ])('%s -> %s', (input, expected) => {
        expect(normalizeBanCode(input)).toBe(expected);
    });

    it.each([
        'AU-UUUU-0000',
        'AU-7K2M-9QX',
        "AU-7K2M-9QXD' OR 1=1",
        'XX-7K2M-9QXD',
        '',
        'A'.repeat(100),
        null,
        42,
        { code: 'AU-7K2M-9QXD' },
    ])('geçersiz: %s', (input) => {
        expect(normalizeBanCode(input)).toBeNull();
    });
});

describe('staff button ids', () => {
    it('gidiş-dönüş', () => {
        expect(parseStaffButtonId(staffButtonId('lift', 'AU-7K2M-9QXD'))).toEqual({ action: 'lift', banCode: 'AU-7K2M-9QXD' });
    });

    it.each([
        'au:delete:AU-7K2M-9QXD',
        'au:lift:AU-7K2M-9QXD:extra',
        'au:lift:../../x',
        'au:lift:AU-UUUU-0000',
        'au:appeal:open',
        '',
    ])('reddedilir: %s', (id) => {
        expect(parseStaffButtonId(id)).toBeNull();
    });
});
