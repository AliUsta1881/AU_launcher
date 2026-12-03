// Kanal izinleri: itiraz kanalı (oyuncu + rol) ve kanıt kanalı (yalnız rol).
import { PermissionFlagsBits, OverwriteType } from 'discord.js';

export interface Overwrite {
    id: string;
    type: OverwriteType;
    allow: bigint[];
    deny: bigint[];
}

const VIEW = PermissionFlagsBits.ViewChannel;
const SEND = PermissionFlagsBits.SendMessages;
const HISTORY = PermissionFlagsBits.ReadMessageHistory;
const ATTACH = PermissionFlagsBits.AttachFiles;
const EMBED = PermissionFlagsBits.EmbedLinks;
const MANAGE = PermissionFlagsBits.ManageChannels;
const MENTION_EVERYONE = PermissionFlagsBits.MentionEveryone;
const THREADS = [PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.CreatePrivateThreads];

function base(guildId: string, botId: string): Overwrite[] {
    return [
        // @everyone rolünün kimliği sunucu kimliğiyle aynıdır.
        { id: guildId, type: OverwriteType.Role, allow: [], deny: [VIEW] },
        { id: botId, type: OverwriteType.Member, allow: [VIEW, SEND, HISTORY, ATTACH, EMBED, MANAGE], deny: [] },
    ];
}

export function appealChannelOverwrites(guildId: string, botId: string, playerId: string, readerRoleId: string): Overwrite[] {
    return [
        ...base(guildId, botId),
        { id: playerId, type: OverwriteType.Member, allow: [VIEW, SEND, HISTORY, ATTACH], deny: [MENTION_EVERYONE, ...THREADS] },
        { id: readerRoleId, type: OverwriteType.Role, allow: [VIEW, SEND, HISTORY, ATTACH], deny: [] },
    ];
}

export function evidenceChannelOverwrites(guildId: string, botId: string, readerRoleId: string): Overwrite[] {
    return [
        ...base(guildId, botId),
        { id: readerRoleId, type: OverwriteType.Role, allow: [VIEW, SEND, HISTORY], deny: [] },
    ];
}

/** Rol kontrolü her zaman sunucu tarafında; kanal görünürlüğüne güvenilmez. */
export function hasReaderRole(memberRoleIds: readonly string[] | null | undefined, readerRoleId: string): boolean {
    return Array.isArray(memberRoleIds) && memberRoleIds.includes(readerRoleId);
}
