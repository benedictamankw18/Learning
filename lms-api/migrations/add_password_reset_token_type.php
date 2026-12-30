<?php
/**
 * Migration: Distinguish account invitations from password-reset tokens.
 * Run: php lms-api/migrations/add_password_reset_token_type.php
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

$stmt = $pdo->query("SHOW COLUMNS FROM password_reset_tokens LIKE 'token_type'");
if (!$stmt->fetch(PDO::FETCH_ASSOC)) {
    $pdo->exec("
        ALTER TABLE password_reset_tokens
        ADD COLUMN token_type varchar(50) NOT NULL DEFAULT 'password_reset' AFTER user_id
    ");
    echo "Added token_type\n";
} else {
    echo "token_type already exists\n";
}
