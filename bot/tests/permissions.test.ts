import { PermissionFlagsBits } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { appealChannelOverwrites, evidenceChannelOverwrites, hasReaderRole } from '../src/permissions.js';

const GUILD = '100000000000000000';
const BOT = '200000000000000000';
const PLAYER = '300000000000000000';
const ROLE = '400000000000000000';
const VIEW = PermissionFlagsBits.ViewChannel;

const find = (list: ReturnType<typeof appealChannelOverwrites>, id: string) => list.find((o) => o.id === id);

describe('kanal izinleri', () => {
    it('itiraz kanalı: herkes kapalı, oyuncu + rol + bot açık', () => {
        const o = appealChannelOverwrites(GUILD, BOT, PLAYER, ROLE);
        expect(find(o, GUILD)!.deny).toContain(VIEW);
        expect(find(o, PLAYER)!.allow).toContain(VIEW);
        expect(find(o, PLAYER)!.deny).toContain(PermissionFlagsBits.MentionEveryone);
        expect(find(o, ROLE)!.allow).toContain(VIEW);
        expect(find(o, BOT)!.allow).toContain(VIEW);
    });

    it('kanıt kanalı: oyuncu HİÇ yok, yalnız rol ve bot', () => {
        const o = evidenceChannelOverwrites(GUILD, BOT, ROLE);
        expect(find(o, GUILD)!.deny).toContain(VIEW);
        expect(find(o, PLAYER)).toBeUndefined();
        expect(find(o, ROLE)!.allow).toContain(VIEW);
        expect(o.map((x) => x.id).sort()).toEqual([GUILD, BOT, ROLE].sort());
    });

    it('rol kontrolü', () => {
        expect(hasReaderRole([ROLE], ROLE)).toBe(true);
        expect(hasReaderRole(['500000000000000000'], ROLE)).toBe(false);
        expect(hasReaderRole([], ROLE)).toBe(false);
        expect(hasReaderRole(null, ROLE)).toBe(false);
        expect(hasReaderRole(undefined, ROLE)).toBe(false);
    });
});
