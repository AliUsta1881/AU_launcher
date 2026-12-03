-- AU_launcher tabloları (MariaDB 10.4+ / MySQL 8+)
-- qbx_core'un `bans` tablosuna dokunmaz; o tabloya yalnızca satır eklenir/silinir.

CREATE TABLE IF NOT EXISTS `au_launcher_bans` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `ban_code`        CHAR(12)     NOT NULL,
  `discord_id`      VARCHAR(20)  NOT NULL,
  `discord_name`    VARCHAR(64)  NULL,
  `license`         VARCHAR(64)  NULL,
  `license2`        VARCHAR(64)  NULL,
  `hwid_hash`       CHAR(64)     NULL,
  `reason`          VARCHAR(255) NOT NULL,
  `evidence_json`   MEDIUMTEXT   NOT NULL,
  `screenshot_file` VARCHAR(48)  NULL,
  `status`          ENUM('active','lifted','upheld') NOT NULL DEFAULT 'active',
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `resolved_at`     DATETIME     NULL,
  `resolved_by`     VARCHAR(20)  NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ban_code` (`ban_code`),
  KEY `ix_discord` (`discord_id`),
  KEY `ix_license` (`license`),
  KEY `ix_license2` (`license2`),
  KEY `ix_hwid` (`hwid_hash`),
  KEY `ix_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- `open_key` açık itirazda ban kodunu taşır, kapanınca NULL olur: aynı ban için iki açık itiraz UNIQUE ile engellenir.
CREATE TABLE IF NOT EXISTS `au_launcher_appeals` (
  `id`                  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `ban_code`            CHAR(12)     NOT NULL,
  `discord_id`          VARCHAR(20)  NOT NULL,
  `statement`           TEXT         NOT NULL,
  `appeal_channel_id`   VARCHAR(20)  NULL,
  `evidence_channel_id` VARCHAR(20)  NULL,
  `status`              ENUM('open','lifted','upheld','closed') NOT NULL DEFAULT 'open',
  `open_key`            CHAR(12)     NULL,
  `created_at`          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `closed_at`           DATETIME     NULL,
  `closed_by`           VARCHAR(20)  NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_open_key` (`open_key`),
  KEY `ix_ban_code` (`ban_code`),
  KEY `ix_discord` (`discord_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `au_launcher_consents` (
  `discord_id`      VARCHAR(20) NOT NULL,
  `consent_version` VARCHAR(16) NOT NULL,
  `accepted_at`     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`discord_id`, `consent_version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
