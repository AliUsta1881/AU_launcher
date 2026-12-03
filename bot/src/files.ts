// Ekran görüntüsü yolu: yalnız sunucunun ürettiği ad biçimi kabul edilir, klasör dışına çıkılamaz.
import path from 'node:path';

const FILE_RE = /^[a-f0-9]{32}\.(jpg|png)$/;

export function resolveScreenshotPath(dir: string, file: string | null | undefined): string | null {
    if (!file || !FILE_RE.test(file)) return null;
    const base = path.resolve(dir);
    const full = path.resolve(base, file);
    if (path.dirname(full) !== base) return null;
    return full;
}

/** Kanal mesajlarını düz metin transkripte çevirir (yalnız log kanalına ek olarak gider). */
export function formatTranscript(channelName: string, messages: { author: string; authorId: string; createdAt: Date; content: string; attachments: string[] }[]): string {
    const lines = [`# ${channelName} — ${messages.length} mesaj`, ''];
    for (const m of messages) {
        const when = m.createdAt.toISOString().replace('T', ' ').slice(0, 19);
        lines.push(`[${when}] ${m.author} (${m.authorId}): ${m.content}`);
        for (const a of m.attachments) lines.push(`    ek: ${a}`);
    }
    return lines.join('\n');
}
