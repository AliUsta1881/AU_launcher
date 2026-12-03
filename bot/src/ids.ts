// Ban kodu ve Discord bileşen kimlikleri (customId) — tek yerden doğrulanır.

export const BAN_CODE_RE = /^AU-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

/** Kullanıcının yazdığı kodu normalleştirir: boşluk/küçük harf/Crockford karışıklıkları (O->0, I/L->1). */
export function normalizeBanCode(input: unknown): string | null {
    if (typeof input !== 'string' || input.length > 32) return null;
    let code = input.trim().toUpperCase().replace(/\s+/g, '');
    if (/^AU[0-9A-Z]{8}$/.test(code)) code = `AU-${code.slice(2, 6)}-${code.slice(6)}`;
    const m = /^AU-([0-9A-Z]{4})-([0-9A-Z]{4})$/.exec(code);
    if (!m) return null;
    const fix = (s: string) => s.replace(/O/g, '0').replace(/[IL]/g, '1');
    code = `AU-${fix(m[1]!)}-${fix(m[2]!)}`;
    return BAN_CODE_RE.test(code) ? code : null;
}

export const OPEN_APPEAL_BUTTON = 'au:appeal:open';
export const APPEAL_MODAL = 'au:appeal:modal';
export const MODAL_CODE_FIELD = 'code';
export const MODAL_STATEMENT_FIELD = 'statement';

export type StaffAction = 'lift' | 'uphold' | 'close';
const STAFF_ACTIONS: readonly StaffAction[] = ['lift', 'uphold', 'close'];

export function staffButtonId(action: StaffAction, banCode: string): string {
    return `au:${action}:${banCode}`;
}

export function parseStaffButtonId(customId: string): { action: StaffAction; banCode: string } | null {
    const m = /^au:(lift|uphold|close):(AU-[0-9A-Z]{4}-[0-9A-Z]{4})$/.exec(customId);
    if (!m || !STAFF_ACTIONS.includes(m[1] as StaffAction) || !BAN_CODE_RE.test(m[2]!)) return null;
    return { action: m[1] as StaffAction, banCode: m[2]! };
}
