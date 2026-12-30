-- User authenticator-app MFA settings, single-use recovery codes, and
-- short-lived login challenges. Keep this in sync with
-- lms-api/migrations/create_user_mfa_tables.php.
CREATE TABLE IF NOT EXISTS `user_mfa_settings` (
  `user_id` int(11) NOT NULL,
  `secret_ciphertext` varchar(512) DEFAULT NULL,
  `pending_secret_ciphertext` varchar(512) DEFAULT NULL,
  `enabled_at` datetime DEFAULT NULL,
  `last_totp_counter` bigint(20) DEFAULT NULL,
  `failed_login_attempts` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `locked_until` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_user_mfa_settings_user` FOREIGN KEY (`user_id`)
    REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_mfa_recovery_codes` (
  `recovery_code_id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `code_hash` varchar(255) NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`recovery_code_id`),
  KEY `idx_user_mfa_recovery_user_used` (`user_id`, `used_at`),
  CONSTRAINT `fk_user_mfa_recovery_user` FOREIGN KEY (`user_id`)
    REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_mfa_login_challenges` (
  `challenge_hash` char(64) NOT NULL,
  `user_id` int(11) NOT NULL,
  `expires_at` datetime NOT NULL,
  `failed_attempts` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`challenge_hash`),
  KEY `idx_user_mfa_challenge_user` (`user_id`),
  KEY `idx_user_mfa_challenge_expiry` (`expires_at`),
  CONSTRAINT `fk_user_mfa_challenge_user` FOREIGN KEY (`user_id`)
    REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
