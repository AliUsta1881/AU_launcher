// Kanıt kanalına gönderilecek embed'ler. Oyuncudan/launcher'dan gelen her metin kaçışlanır ve Discord sınırlarına kırpılır.
import type { APIEmbed, APIEmbedField } from 'discord.js';
import type { AppealRow, BanRow, History } from './repo.js';

export const LIMITS = { fieldValue: 1024, fields: 25, embedTotal: 6000, title: 256, description: 4096 } as const;

const STATUS_TR: Record<string, string> = {
    active: 'Aktif',
    lifted: 'Kaldırıldı',
    upheld: 'Onaylandı (itiraz reddedildi)',
    open: 'Açık',
    closed: 'Kapatıldı',
};

/** Markdown, bahsetme ve kod bloğu kaçışı. Discord'un kendi escapeMarkdown'ından bağımsız, test edilebilir. */
export function escapeText(value: unknown, max = 200): string {
    const text = String(value ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/[\\`*_~|>#\-[\]()]/g, (c) => `\\${c}`)
        .replace(/@/g, '@​')
        .replace(/<(?=[@#:&!a])/g, '<​')
        .replace(/discord\.gg\//gi, 'discord​.gg/');
    return truncate(text, max);
}

export function truncate(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}

function date(d: Date | null | undefined): string {
    if (!d) return '-';
    const t = Math.floor(new Date(d).getTime() / 1000);
    return Number.isFinite(t) ? `<t:${t}:f>` : '-';
}

interface Finding {
    kind?: unknown;
    name?: unknown;
    path?: unknown;
    sha256?: unknown;
    title?: unknown;
    ruleId?: unknown;
}

const KIND_TR: Record<string, string> = { process: 'Süreç', file: 'Dosya (hash)', window: 'Pencere', driver: 'Sürücü' };

export function parseFindings(evidenceJson: string): Finding[] {
    try {
        const parsed = JSON.parse(evidenceJson) as { findings?: unknown };
        return Array.isArray(parsed.findings) ? (parsed.findings.slice(0, 50) as Finding[]) : [];
    } catch {
        return [];
    }
}

function findingLine(f: Finding): string {
    const kind = KIND_TR[String(f.kind)] ?? 'Bilinmeyen';
    const parts = [`**${kind}**`];
    if (f.name) parts.push(escapeText(f.name, 80));
    if (f.title) parts.push(`başlık: ${escapeText(f.title, 120)}`);
    if (f.path) parts.push(`yol: ${escapeText(f.path, 160)}`);
    if (typeof f.sha256 === 'string' && /^[0-9a-f]{64}$/.test(f.sha256)) parts.push(`sha256: \`${f.sha256}\``);
    if (f.ruleId) parts.push(`kural: ${escapeText(f.ruleId, 10)}`);
    return `• ${parts.join(' — ')}`;
}

/** Satırları 1024 karakterlik alanlara böler. */
export function chunkLines(name: string, lines: string[], maxFields: number): APIEmbedField[] {
    const fields: APIEmbedField[] = [];
    let current = '';
    for (const raw of lines) {
        const line = truncate(raw, LIMITS.fieldValue);
        if (current.length + line.length + 1 > LIMITS.fieldValue) {
            fields.push({ name: fields.length === 0 ? name : `${name} (devam)`, value: current });
            current = '';
            if (fields.length >= maxFields) return fields;
        }
        current = current ? `${current}\n${line}` : line;
    }
    if (current && fields.length < maxFields) fields.push({ name: fields.length === 0 ? name : `${name} (devam)`, value: current });
    if (fields.length === 0) fields.push({ name, value: '—' });
    return fields;
}

export function buildEvidenceEmbeds(ban: BanRow, appeal: AppealRow, history: History): APIEmbed[] {
    const main: APIEmbed = {
        title: truncate(`Kanıt — ${ban.ban_code}`, LIMITS.title),
        color: 0xed4245,
        description: truncate(`**İtiraz metni:**\n${escapeText(appeal.statement, 1000)}`, LIMITS.description),
        fields: [
            { name: 'Discord', value: `<@${ban.discord_id}> (\`${ban.discord_id}\`)`, inline: true },
            { name: 'Discord adı', value: escapeText(ban.discord_name ?? '-', 64), inline: true },
            { name: 'Durum', value: STATUS_TR[ban.status] ?? ban.status, inline: true },
            { name: 'Ban tarihi', value: date(ban.created_at), inline: true },
            { name: 'License', value: escapeText(ban.license2 ?? ban.license ?? '-', 80), inline: true },
            { name: 'HWID özeti', value: ban.hwid_hash ? `\`${ban.hwid_hash.slice(0, 16)}…\`` : '-', inline: true },
            { name: 'Sebep', value: escapeText(ban.reason, 1000) },
            ...chunkLines('Bulgular', parseFindings(ban.evidence_json).map(findingLine), 8),
        ],
        footer: { text: ban.screenshot_file ? 'Ekran görüntüsü ekte.' : 'Ekran görüntüsü yok.' },
    };

    const banLines = history.bans.map(
        (b) => `• \`${b.ban_code}\` — ${date(b.created_at)} — ${STATUS_TR[b.status] ?? b.status} — ${escapeText(b.reason, 150)}${b.discord_id !== ban.discord_id ? ` — farklı Discord: \`${b.discord_id}\`` : ''}`,
    );
    const appealLines = history.appeals
        .filter((a) => a.id !== appeal.id)
        .map((a) => `• \`${a.ban_code}\` — ${date(a.created_at)} — ${STATUS_TR[a.status] ?? a.status}`);
    const qbxLines = history.qbx.map(
        (q) => `• ${escapeText(q.reason ?? '-', 150)} — veren: ${escapeText(q.bannedby ?? '-', 40)} — bitiş: ${q.expire && q.expire < 2147483647 ? `<t:${q.expire}:d>` : 'kalıcı'}`,
    );

    const past: APIEmbed = {
        title: 'Geçmiş kayıtlar',
        color: 0x5865f2,
        fields: [
            ...chunkLines(`Önceki AU banları (${history.bans.length})`, banLines.length ? banLines : ['Yok'], 4),
            ...chunkLines(`Önceki itirazlar (${appealLines.length})`, appealLines.length ? appealLines : ['Yok'], 3),
            ...chunkLines(`qbx_core ban kayıtları (${history.qbx.length})`, qbxLines.length ? qbxLines : ['Yok'], 3),
        ],
    };

    return [fitEmbed(main), fitEmbed(past)];
}

/** Toplam 6000 karakter ve 25 alan sınırını garanti eder. */
export function fitEmbed(embed: APIEmbed): APIEmbed {
    const fields = (embed.fields ?? []).slice(0, LIMITS.fields);
    const size = (e: APIEmbed, f: APIEmbedField[]) =>
        (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0) + f.reduce((n, x) => n + x.name.length + x.value.length, 0);
    while (fields.length > 0 && size(embed, fields) > LIMITS.embedTotal) fields.pop();
    return { ...embed, fields };
}
