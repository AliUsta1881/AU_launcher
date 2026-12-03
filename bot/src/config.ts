// Ortam değişkenlerinden yapılandırma. Eksik/hatalı değerde bot başlamaz (gizli değerler loglanmaz).
import path from 'node:path';

export interface BotConfig {
    token: string;
    guildId: string;
    ticketCategoryId: string;
    logChannelId: string;
    readerRoleId: string;
    db: { host: string; port: number; user: string; password: string; database: string };
    screenshotDir: string;
}

const SNOWFLAKE = /^[0-9]{17,20}$/;

export function loadConfig(env: NodeJS.ProcessEnv): BotConfig {
    const problems: string[] = [];
    const get = (name: string, check?: (v: string) => boolean): string => {
        const value = env[name]?.trim() ?? '';
        if (value === '' || (check && !check(value))) problems.push(name);
        return value;
    };
    const snowflake = (v: string) => SNOWFLAKE.test(v);

    const config: BotConfig = {
        token: get('DISCORD_TOKEN', (v) => v.length >= 50),
        guildId: get('DISCORD_GUILD_ID', snowflake),
        ticketCategoryId: get('DISCORD_TICKET_CATEGORY_ID', snowflake),
        logChannelId: get('DISCORD_LOG_CHANNEL_ID', snowflake),
        readerRoleId: get('DISCORD_READER_ROLE_ID', snowflake),
        db: {
            host: env.DB_HOST?.trim() || '127.0.0.1',
            port: Number(env.DB_PORT ?? 3306),
            user: get('DB_USER'),
            password: get('DB_PASSWORD'),
            database: get('DB_NAME', (v) => /^[A-Za-z0-9_]{1,64}$/.test(v)),
        },
        screenshotDir: get('SCREENSHOT_DIR', (v) => path.isAbsolute(v)),
    };
    if (!Number.isInteger(config.db.port) || config.db.port < 1 || config.db.port > 65535) problems.push('DB_PORT');
    if (problems.length > 0) throw new Error(`Eksik ya da hatalı ortam değişkenleri: ${problems.join(', ')}`);
    return config;
}
