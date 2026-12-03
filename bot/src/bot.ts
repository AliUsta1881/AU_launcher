// Discord yapıştırıcısı: komutlar, ticket paneli, itiraz/kanıt kanalları, yetkili butonları.
import {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    Client,
    Events,
    GatewayIntentBits,
    MessageFlags,
    ModalBuilder,
    PermissionFlagsBits,
    SlashCommandBuilder,
    TextInputBuilder,
    TextInputStyle,
    type ButtonInteraction,
    type ChatInputCommandInteraction,
    type Guild,
    type GuildMember,
    type APIInteractionGuildMember,
    type ModalSubmitInteraction,
    type TextChannel,
} from 'discord.js';
import fs from 'node:fs';
import { AppealService, checkStaffAction, OPEN_APPEAL_MESSAGES, STATEMENT_MAX, STATEMENT_MIN } from './appeals.js';
import type { BotConfig } from './config.js';
import { buildEvidenceEmbeds, chunkLines, escapeText, fitEmbed } from './evidence.js';
import { formatTranscript, resolveScreenshotPath } from './files.js';
import {
    APPEAL_MODAL,
    MODAL_CODE_FIELD,
    MODAL_STATEMENT_FIELD,
    OPEN_APPEAL_BUTTON,
    normalizeBanCode,
    parseStaffButtonId,
    staffButtonId,
} from './ids.js';
import { appealChannelOverwrites, evidenceChannelOverwrites, hasReaderRole } from './permissions.js';
import type { Repo } from './repo.js';

const NO_MENTIONS = { parse: [] as never[] };
const TRANSCRIPT_MAX_MESSAGES = 1000;

export function log(msg: string): void {
    console.log(`[${new Date().toISOString()}] ${msg}`);
}

function memberRoleIds(member: GuildMember | APIInteractionGuildMember | null): string[] {
    if (!member) return [];
    const roles = (member as GuildMember).roles;
    if (roles && 'cache' in roles) return [...roles.cache.keys()];
    return Array.isArray((member as APIInteractionGuildMember).roles) ? (member as APIInteractionGuildMember).roles : [];
}

export function startBot(config: BotConfig, repo: Repo): Client {
    const client = new Client({
        // MessageContent yalnız kapanışta transkript için (Discord geliştirici portalında açılmalı).
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
        allowedMentions: NO_MENTIONS,
    });
    const appeals = new AppealService(repo);

    client.once(Events.ClientReady, async (c) => {
        log(`bot hazır: ${c.user.tag}`);
        const guild = await c.guilds.fetch(config.guildId);
        await guild.commands.set([
            new SlashCommandBuilder()
                .setName('itiraz-panel')
                .setDescription('Bu kanala ban itiraz panelini gönderir')
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
                .setDMPermission(false)
                .toJSON(),
            new SlashCommandBuilder()
                .setName('bangecmisi')
                .setDescription('Bir oyuncunun AU_launcher ban geçmişini gösterir (yalnız yetkili)')
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
                .setDMPermission(false)
                .addUserOption((o) => o.setName('kullanici').setDescription('Discord kullanıcısı'))
                .addStringOption((o) => o.setName('kod').setDescription('Ban kodu (AU-XXXX-XXXX)').setMaxLength(32))
                .toJSON(),
        ]);
        log('komutlar kaydedildi');
    });

    client.on(Events.InteractionCreate, async (interaction) => {
        try {
            if (!interaction.inGuild() || interaction.guildId !== config.guildId) return;
            if (interaction.isChatInputCommand()) {
                if (interaction.commandName === 'itiraz-panel') await postPanel(interaction);
                else if (interaction.commandName === 'bangecmisi') await showHistory(interaction);
            } else if (interaction.isButton()) {
                if (interaction.customId === OPEN_APPEAL_BUTTON) await showAppealModal(interaction);
                else await handleStaffButton(interaction);
            } else if (interaction.isModalSubmit() && interaction.customId === APPEAL_MODAL) {
                await handleAppealModal(interaction);
            }
        } catch (err) {
            log(`etkileşim hatası: ${err instanceof Error ? err.stack : String(err)}`);
            if (interaction.isRepliable()) {
                const payload = { content: 'Bir hata oluştu, yetkililere bildir.', flags: MessageFlags.Ephemeral as const, allowedMentions: NO_MENTIONS };
                if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => undefined);
                else await interaction.reply(payload).catch(() => undefined);
            }
        }
    });

    // ---------- Panel ----------
    async function postPanel(interaction: ChatInputCommandInteraction): Promise<void> {
        const channel = interaction.channel;
        if (!channel || channel.type !== ChannelType.GuildText) {
            await interaction.reply({ content: 'Bu komut yalnız metin kanalında kullanılabilir.', flags: MessageFlags.Ephemeral });
            return;
        }
        await channel.send({
            embeds: [{
                title: 'Ban itirazı',
                color: 0x5865f2,
                description:
                    'Launcher tarafından banlandıysan ve bunun bir hata olduğunu düşünüyorsan aşağıdaki butona bas.\n\n' +
                    '• Launcher\'da gördüğün **ban kodunu** (`AU-XXXX-XXXX`) hazır tut.\n' +
                    '• İtirazı, launcher\'a giriş yaptığın **aynı Discord hesabıyla** açmalısın.\n' +
                    '• Senin için yalnız senin ve yetkililerin görebildiği bir kanal açılır.',
            }],
            components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder().setCustomId(OPEN_APPEAL_BUTTON).setLabel('Ban itirazı aç').setStyle(ButtonStyle.Primary),
            )],
            allowedMentions: NO_MENTIONS,
        });
        await interaction.reply({ content: 'Panel gönderildi.', flags: MessageFlags.Ephemeral });
    }

    async function showAppealModal(interaction: ButtonInteraction): Promise<void> {
        const modal = new ModalBuilder().setCustomId(APPEAL_MODAL).setTitle('Ban itirazı');
        modal.addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder().setCustomId(MODAL_CODE_FIELD).setLabel('Ban kodu').setPlaceholder('AU-XXXX-XXXX')
                    .setStyle(TextInputStyle.Short).setMinLength(10).setMaxLength(16).setRequired(true),
            ),
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder().setCustomId(MODAL_STATEMENT_FIELD).setLabel('Neden haksız olduğunu düşünüyorsun?')
                    .setStyle(TextInputStyle.Paragraph).setMinLength(STATEMENT_MIN).setMaxLength(STATEMENT_MAX).setRequired(true),
            ),
        );
        await interaction.showModal(modal);
    }

    // ---------- İtiraz açma ----------
    async function handleAppealModal(interaction: ModalSubmitInteraction): Promise<void> {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const userId = interaction.user.id;
        const result = await appeals.open(
            userId,
            interaction.fields.getTextInputValue(MODAL_CODE_FIELD),
            interaction.fields.getTextInputValue(MODAL_STATEMENT_FIELD),
        );
        if (!result.ok) {
            await interaction.editReply({ content: OPEN_APPEAL_MESSAGES[result.reason], allowedMentions: NO_MENTIONS });
            return;
        }

        const { ban, appealId } = result;
        const guild = interaction.guild ?? (await client.guilds.fetch(config.guildId));
        const botId = client.user!.id;
        let appealChannel: TextChannel | null = null;
        let evidenceChannel: TextChannel | null = null;
        try {
            const suffix = ban.ban_code.toLowerCase();
            appealChannel = await guild.channels.create({
                name: `itiraz-${suffix}`,
                type: ChannelType.GuildText,
                parent: config.ticketCategoryId,
                permissionOverwrites: appealChannelOverwrites(guild.id, botId, userId, config.readerRoleId),
                reason: `Ban itirazı ${ban.ban_code}`,
            });
            evidenceChannel = await guild.channels.create({
                name: `kanit-${suffix}`,
                type: ChannelType.GuildText,
                parent: config.ticketCategoryId,
                permissionOverwrites: evidenceChannelOverwrites(guild.id, botId, config.readerRoleId),
                reason: `Ban kanıtı ${ban.ban_code}`,
            });
            await repo.setAppealChannels(appealId, appealChannel.id, evidenceChannel.id);

            const appealRow = (await repo.getOpenAppeal(ban.ban_code))!;
            await appealChannel.send({
                content: `<@${userId}> itirazın alındı. <@&${config.readerRoleId}> en kısa sürede inceleyecek. Ek bilgi ya da kanıtın varsa bu kanala yazabilirsin.`,
                embeds: [{
                    title: `İtiraz — ${ban.ban_code}`,
                    color: 0x5865f2,
                    description: escapeText(appealRow.statement, 1000),
                }],
                allowedMentions: { parse: [], users: [userId], roles: [config.readerRoleId] },
            });

            const history = await repo.history({ discordId: ban.discord_id, hwidHash: ban.hwid_hash, license: ban.license, license2: ban.license2 }, ban.ban_code);
            const shotPath = resolveScreenshotPath(config.screenshotDir, ban.screenshot_file);
            const files = shotPath && fs.existsSync(shotPath)
                ? [new AttachmentBuilder(shotPath, { name: `kanit-${suffix}${shotPath.endsWith('.png') ? '.png' : '.jpg'}` })]
                : [];
            await evidenceChannel.send({
                content: `İtiraz kanalı: <#${appealChannel.id}>`,
                embeds: buildEvidenceEmbeds(ban, appealRow, history),
                files,
                components: [staffButtons(ban.ban_code)],
                allowedMentions: NO_MENTIONS,
            });
            log(`itiraz açıldı: ${ban.ban_code} (discord ${userId})`);
            await interaction.editReply({ content: `İtirazın açıldı: <#${appealChannel.id}>`, allowedMentions: NO_MENTIONS });
        } catch (err) {
            // Yarım kalan itiraz temizlenir ki oyuncu yeniden deneyebilsin.
            log(`itiraz kanalları oluşturulamadı (${ban.ban_code}): ${err instanceof Error ? err.message : String(err)}`);
            await repo.closeAppeal(appealId, 'closed', 'system').catch(() => undefined);
            await appealChannel?.delete('İtiraz oluşturma hatası').catch(() => undefined);
            await evidenceChannel?.delete('İtiraz oluşturma hatası').catch(() => undefined);
            await interaction.editReply({ content: 'İtiraz kanalı açılamadı. Bir yetkiliye haber ver.', allowedMentions: NO_MENTIONS });
        }
    }

    function staffButtons(banCode: string, disabled = false): ActionRowBuilder<ButtonBuilder> {
        return new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(staffButtonId('lift', banCode)).setLabel('Banı kaldır').setStyle(ButtonStyle.Success).setDisabled(disabled),
            new ButtonBuilder().setCustomId(staffButtonId('uphold', banCode)).setLabel('Banı onayla').setStyle(ButtonStyle.Danger).setDisabled(disabled),
            new ButtonBuilder().setCustomId(staffButtonId('close', banCode)).setLabel('Kapat ve arşivle').setStyle(ButtonStyle.Secondary),
        );
    }

    // ---------- Yetkili butonları ----------
    async function handleStaffButton(interaction: ButtonInteraction): Promise<void> {
        const parsed = parseStaffButtonId(interaction.customId);
        if (!parsed) return;
        if (!hasReaderRole(memberRoleIds(interaction.member), config.readerRoleId)) {
            await interaction.reply({ content: 'Bu işlem için yetkin yok.', flags: MessageFlags.Ephemeral });
            return;
        }
        const appeal = await repo.getAppealByEvidenceChannel(interaction.channelId);
        const check = checkStaffAction(appeal, parsed.action, parsed.banCode, interaction.channelId);
        if (check !== 'ok' || !appeal) {
            const content = check === 'already_decided' ? 'Bu itiraz için zaten karar verilmiş.' : 'Bu itiraz artık açık değil.';
            await interaction.reply({ content, flags: MessageFlags.Ephemeral });
            return;
        }
        const staffId = interaction.user.id;
        const guild = interaction.guild ?? (await client.guilds.fetch(config.guildId));
        const appealChannel = appeal.appeal_channel_id ? await fetchText(guild, appeal.appeal_channel_id) : null;

        if (parsed.action === 'close') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await archiveAndDelete(guild, [appeal.appeal_channel_id, appeal.evidence_channel_id], parsed.banCode, staffId);
            await repo.closeAppeal(appeal.id, 'closed', staffId);
            log(`itiraz kapatıldı: ${parsed.banCode} (yetkili ${staffId})`);
            return;
        }

        const status = parsed.action === 'lift' ? 'lifted' : 'upheld';
        if (!(await repo.decideBan(parsed.banCode, status, staffId))) {
            await interaction.reply({ content: 'Bu ban için zaten karar verilmiş.', flags: MessageFlags.Ephemeral });
            return;
        }
        if (status === 'lifted') await repo.deleteQbxBan(parsed.banCode);
        // Karar verilen itiraz kapanır ama kanallar "Kapat" butonuna kadar kalır.
        await repo.closeAppeal(appeal.id, status, staffId);
        await interaction.update({ components: [staffButtons(parsed.banCode, true)] });
        const text = status === 'lifted'
            ? `✅ Banın kaldırıldı (<@${staffId}>). Launcher ile yeniden giriş yapabilirsin.`
            : `❌ İtirazın reddedildi, ban devam ediyor (<@${staffId}>).`;
        await appealChannel?.send({ content: text, allowedMentions: NO_MENTIONS });
        await sendLog(guild, `${parsed.banCode}: ${status === 'lifted' ? 'ban kaldırıldı' : 'ban onaylandı'} — yetkili <@${staffId}>`);
        log(`karar: ${parsed.banCode} -> ${status} (yetkili ${staffId})`);
    }

    async function archiveAndDelete(guild: Guild, channelIds: (string | null)[], banCode: string, staffId: string): Promise<void> {
        const files: AttachmentBuilder[] = [];
        for (const id of channelIds) {
            if (!id) continue;
            const channel = await fetchText(guild, id);
            if (!channel) continue;
            const messages = await fetchAllMessages(channel);
            const text = formatTranscript(channel.name, messages.map((m) => ({
                author: m.author.tag,
                authorId: m.author.id,
                createdAt: m.createdAt,
                content: m.content + (m.embeds.length ? ` [${m.embeds.length} embed]` : ''),
                attachments: [...m.attachments.values()].map((a) => a.url),
            })));
            files.push(new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `${channel.name}.txt` }));
        }
        await sendLog(guild, `${banCode}: itiraz kapatıldı — yetkili <@${staffId}>`, files);
        for (const id of channelIds) {
            if (!id) continue;
            const channel = await fetchText(guild, id);
            await channel?.delete(`İtiraz ${banCode} kapatıldı`).catch((e: unknown) => log(`kanal silinemedi ${id}: ${String(e)}`));
        }
    }

    async function fetchAllMessages(channel: TextChannel) {
        const all = [];
        let before: string | undefined;
        while (all.length < TRANSCRIPT_MAX_MESSAGES) {
            const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
            if (batch.size === 0) break;
            all.push(...batch.values());
            before = batch.last()?.id;
        }
        return all.reverse();
    }

    async function fetchText(guild: Guild, id: string): Promise<TextChannel | null> {
        const channel = await guild.channels.fetch(id).catch(() => null);
        return channel && channel.type === ChannelType.GuildText ? channel : null;
    }

    async function sendLog(guild: Guild, content: string, files: AttachmentBuilder[] = []): Promise<void> {
        const channel = await fetchText(guild, config.logChannelId);
        await channel?.send({ content, files, allowedMentions: NO_MENTIONS }).catch((e: unknown) => log(`log kanalına yazılamadı: ${String(e)}`));
    }

    // ---------- /bangecmisi ----------
    async function showHistory(interaction: ChatInputCommandInteraction): Promise<void> {
        if (!hasReaderRole(memberRoleIds(interaction.member), config.readerRoleId)) {
            await interaction.reply({ content: 'Bu komut için yetkin yok.', flags: MessageFlags.Ephemeral });
            return;
        }
        const user = interaction.options.getUser('kullanici');
        const rawCode = interaction.options.getString('kod');
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        let ids: { discordId: string; hwidHash: string | null; license: string | null; license2: string | null } | null = null;
        if (rawCode) {
            const code = normalizeBanCode(rawCode);
            const ban = code ? await repo.getBan(code) : null;
            if (ban) ids = { discordId: ban.discord_id, hwidHash: ban.hwid_hash, license: ban.license, license2: ban.license2 };
        } else if (user) {
            ids = { discordId: user.id, hwidHash: null, license: null, license2: null };
        }
        if (!ids) {
            await interaction.editReply({ content: 'Kullanıcı ya da geçerli bir ban kodu ver.' });
            return;
        }
        const history = await repo.history(ids);
        const lines = history.bans.map((b) => `• \`${b.ban_code}\` — <t:${Math.floor(new Date(b.created_at).getTime() / 1000)}:d> — ${b.status} — ${escapeText(b.reason, 150)}`);
        const appealLines = history.appeals.map((a) => `• \`${a.ban_code}\` — ${a.status}`);
        await interaction.editReply({
            embeds: [fitEmbed({
                title: `Ban geçmişi — ${ids.discordId}`,
                color: 0x5865f2,
                fields: [
                    ...chunkLines('AU banları', lines.length ? lines : ['Yok'], 10),
                    ...chunkLines('İtirazlar', appealLines.length ? appealLines : ['Yok'], 5),
                    ...chunkLines('qbx_core banları', history.qbx.length ? history.qbx.map((q) => `• ${escapeText(q.reason ?? '-', 150)} — ${escapeText(q.bannedby ?? '-', 40)}`) : ['Yok'], 5),
                ],
            })],
            allowedMentions: NO_MENTIONS,
        });
    }

    return client;
}
