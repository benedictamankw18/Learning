<?php
/**
 * Migration: Add email verification fields to users.
 * Run: php lms-api/migrations/add_user_email_verification_fields.php
 */
$possiblePaths = [__DIR__ . '/../.env', __DIR__ . '/../../.env', dirname(__DIR__, 2) . '/.env'];
foreach ($possiblePaths as $envPath) {
    if (file_exists($envPath)) {
        foreach (file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#' || strpos($line, '=') === false) continue;
            [$key, $value] = explode('=', $line, 2);
            if (getenv(trim($key)) !== false) continue;
            $_ENV[trim($key)] = trim($value, " \t\n\r\0\x0B\"'");
        }
        break;
    }
}

$host = $_ENV['DB_HOST'] ?? getenv('DB_HOST') ?: '127.0.0.1';
$port = (int) ($_ENV['DB_PORT'] ?? getenv('DB_PORT') ?: 3306);
$dbname = $_ENV['DB_NAME'] ?? getenv('DB_NAME') ?: 'lms_db';
$username = $_ENV['DB_USER'] ?? getenv('DB_USER') ?: 'root';
$password = str_replace(['"', "'"], '', (string) ($_ENV['DB_PASS'] ?? getenv('DB_PASS') ?: ''));
$dsn = "mysql:host={$host};port={$port};dbname={$dbname};charset=utf8mb4";
$pdo = new PDO($dsn, $username, $password, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);

$columns = [
    'is_email_verified' => "ALTER TABLE users ADD COLUMN is_email_verified tinyint(1) NOT NULL DEFAULT 1 AFTER is_active",
    'email_verification_token_hash' => "ALTER TABLE users ADD COLUMN email_verification_token_hash char(64) DEFAULT NULL AFTER is_email_verified",
    'email_verification_expires_at' => "ALTER TABLE users ADD COLUMN email_verification_expires_at datetime DEFAULT NULL AFTER email_verification_token_hash",
];
foreach ($columns as $column => $sql) {
    $stmt = $pdo->prepare("SHOW COLUMNS FROM users LIKE :column");
    $stmt->execute(['column' => $column]);
    if (!$stmt->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec($sql);
        echo "Added {$column}\n";
    } else {
        echo "{$column} already exists\n";
    }
}
echo "Email verification fields ready\n";
