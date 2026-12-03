-- Discord botu için en az yetkili veritabanı kullanıcısı.
-- <DB_ADI> ve <GUCLU_SIFRE> yer tutucularını kendi değerlerinle değiştir; bu dosyaya gerçek şifre yazıp commit etme.
CREATE USER IF NOT EXISTS 'au_launcher_bot'@'localhost' IDENTIFIED BY '<GUCLU_SIFRE>';

GRANT SELECT, UPDATE         ON `<DB_ADI>`.`au_launcher_bans`    TO 'au_launcher_bot'@'localhost';
GRANT SELECT, INSERT, UPDATE ON `<DB_ADI>`.`au_launcher_appeals` TO 'au_launcher_bot'@'localhost';
GRANT SELECT, DELETE         ON `<DB_ADI>`.`bans`                TO 'au_launcher_bot'@'localhost';

FLUSH PRIVILEGES;
