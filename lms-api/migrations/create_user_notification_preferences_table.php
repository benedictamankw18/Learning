<?php
/**
 * Migration: Create user_notification_preferences table (per-user email & desktop alert toggles).
 * Run: php lms-api/migrations/create_user_notification_preferences_table.php
 */
$possiblePaths = [__DIR__ . '/../.env', __DIR__ . '/../../.env', dirname(__DIR__, 2) . '/.env'];
foreach ($possiblePaths as $envPath) {
    if (file_exists($envPath)) {
        foreach (file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#' || strpos($line, '=') === false) continue;
            [$k, $v] = explode('=', $line, 2);
            $k = trim($k);
            if ($k === '' || getenv($k) !== false) continue; // don't override real env (Docker)
            $_ENV[$k] = trim($v, " \t\n\r\0\x0B\"'");
        }
        break;
    }
}
$host = $_ENV['DB_HOST'] ?? getenv('DB_HOST') ?: '127.0.0.1';
$port = (int)($_ENV['DB_PORT'] ?? getenv('DB_PORT') ?: 3306);
$db = $_ENV['DB_NAME'] ?? getenv('DB_NAME') ?: 'lms_db';
$user = $_ENV['DB_USER'] ?? getenv('DB_USER') ?: 'root';
$pass = str_replace(['"', "'"], '', (string)($_ENV['DB_PASS'] ?? getenv('DB_PASS') ?: ''));
$dsn = "mysql:host={$host};port={$port};dbname={$db};charset=utf8mb4";
try {
    $pdo = new PDO($dsn, $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    echo "Connected\n";
} catch (Throwable $e) {
    echo "Connect failed: {$e->getMessage()}\n";
    $dsn = "mysql:host={$host};dbname={$db};charset=utf8mb4";
    $pdo = new PDO($dsn, $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    echo "Connected (fallback)\n";
}

$pdo->exec("CREATE TABLE IF NOT EXISTS `user_notification_preferences` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `email_enabled` tinyint(1) NOT NULL DEFAULT 1,
  `desktop_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `assignment_submissions` tinyint(1) NOT NULL DEFAULT 1,
  `attendance_reminders` tinyint(1) NOT NULL DEFAULT 1,
  `grade_updates` tinyint(1) NOT NULL DEFAULT 1,
  `schedule_changes` tinyint(1) NOT NULL DEFAULT 1,
  `assessment_reminders` tinyint(1) NOT NULL DEFAULT 1,
  `announcements` tinyint(1) NOT NULL DEFAULT 1,
  `sms_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `system_maintenance` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_notification_prefs_user` (`user_id`),
  CONSTRAINT `fk_user_notification_prefs_user` FOREIGN KEY (`user_id`)
    REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
$columns = [
    'assessment_reminders' => "ALTER TABLE `user_notification_preferences` ADD COLUMN `assessment_reminders` tinyint(1) NOT NULL DEFAULT 1 AFTER `schedule_changes`",
    'announcements' => "ALTER TABLE `user_notification_preferences` ADD COLUMN `announcements` tinyint(1) NOT NULL DEFAULT 1 AFTER `assessment_reminders`",
    'sms_enabled' => "ALTER TABLE `user_notification_preferences` ADD COLUMN `sms_enabled` tinyint(1) NOT NULL DEFAULT 0 AFTER `announcements`",
    'system_maintenance' => "ALTER TABLE `user_notification_preferences` ADD COLUMN `system_maintenance` tinyint(1) NOT NULL DEFAULT 1 AFTER `sms_enabled`",
];
foreach ($columns as $column => $sql) {
    $stmt = $pdo->prepare("SHOW COLUMNS FROM `user_notification_preferences` LIKE :column");
    $stmt->execute(['column' => $column]);
    if (!$stmt->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec($sql);
    }
}
echo "user_notification_preferences table ready\n";
echo "Done\n";
