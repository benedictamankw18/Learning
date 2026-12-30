<?php

/**
 * Create storage for TOTP secrets, recovery codes, and login challenges.
 * Run with: php lms-api/migrations/create_user_mfa_tables.php
 */

$cliOptions = [];
foreach (array_slice($argv ?? [], 1) as $argument) {
    if (preg_match('/^--db-(host|port|name|user|pass)=(.*)$/', $argument, $matches)) {
        $cliOptions['DB_' . strtoupper($matches[1])] = $matches[2];
    }
}

$envFile = __DIR__ . '/../.env';
if (file_exists($envFile)) {
    foreach (file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#' || strpos($line, '=') === false) {
            continue;
        }
        [$key, $value] = explode('=', $line, 2);
        $key = trim($key);
        if (!array_key_exists($key, $cliOptions) && getenv($key) === false && !isset($_ENV[$key])) {
            $_ENV[$key] = trim($value, " \t\n\r\0\x0B\"'");
        }
    }
}

$envValue = static function (string $key, string $default) use ($cliOptions): string {
    if (array_key_exists($key, $cliOptions)) {
        return $cliOptions[$key];
    }
    $value = getenv($key);
    if ($value !== false) {
        return $value;
    }
    return isset($_ENV[$key]) && $_ENV[$key] !== '' ? (string) $_ENV[$key] : $default;
};

try {
    $pdo = new PDO(
        'mysql:host=' . $envValue('DB_HOST', 'localhost')
            . ';port=' . $envValue('DB_PORT', '3306')
            . ';dbname=' . $envValue('DB_NAME', 'lms')
            . ';charset=utf8mb4',
        $envValue('DB_USER', 'root'),
        $envValue('DB_PASS', ''),
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]
    );

    $statements = [
        "CREATE TABLE IF NOT EXISTS `user_mfa_settings` (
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
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        "CREATE TABLE IF NOT EXISTS `user_mfa_recovery_codes` (
            `recovery_code_id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
            `user_id` int(11) NOT NULL,
            `code_hash` varchar(255) NOT NULL,
            `used_at` datetime DEFAULT NULL,
            `created_at` datetime NOT NULL DEFAULT current_timestamp(),
            PRIMARY KEY (`recovery_code_id`),
            KEY `idx_user_mfa_recovery_user_used` (`user_id`, `used_at`),
            CONSTRAINT `fk_user_mfa_recovery_user` FOREIGN KEY (`user_id`)
                REFERENCES `users` (`user_id`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        "CREATE TABLE IF NOT EXISTS `user_mfa_login_challenges` (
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
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
    ];

    foreach ($statements as $statement) {
        $pdo->exec($statement);
    }
    echo "User MFA tables are ready.\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'MFA migration failed: ' . $e->getMessage() . "\n");
    exit(1);
}
