// Giriş noktası: yapılandırma -> veritabanı havuzu -> bot.
import mysql from 'mysql2/promise';
import { log, startBot } from './bot.js';
import { loadConfig } from './config.js';
import { MysqlRepo } from './repo.js';

async function main(): Promise<void> {
    const config = loadConfig(process.env);
    const pool = mysql.createPool({
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        database: config.db.database,
        connectionLimit: 5,
        charset: 'utf8mb4',
        // Çoklu ifade kapalı: olası bir enjeksiyonda bile ikinci sorgu çalışmaz.
        multipleStatements: false,
        timezone: 'Z',
    });
    await pool.query('SELECT 1');
    log('veritabanı bağlantısı tamam');

    const client = startBot(config, new MysqlRepo(pool));
    await client.login(config.token);

    const shutdown = async (signal: string) => {
        log(`${signal} alındı, kapanıyor`);
        await client.destroy();
        await pool.end();
        process.exit(0);
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

process.on('unhandledRejection', (err) => log(`yakalanmamış hata: ${err instanceof Error ? err.stack : String(err)}`));

main().catch((err: unknown) => {
    // Hata mesajı yazdırılır; token/şifre hiçbir zaman loglanmaz.
    log(`başlatılamadı: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
});
