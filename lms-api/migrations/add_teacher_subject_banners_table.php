<?php
/**
 * Migration: Create teacher_subject_banners table (per-teacher subject banner override).
 * Run: php lms-api/migrations/add_teacher_subject_banners_table.php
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

$pdo->exec("CREATE TABLE IF NOT EXISTS teacher_subject_banners (
  id INT AUTO_INCREMENT PRIMARY KEY,
  institution_id INT NOT NULL,
  teacher_id INT NOT NULL,
  subject_id INT NOT NULL,
  banner_url VARCHAR(500) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_teacher_subject_banner (institution_id, teacher_id, subject_id),
  KEY idx_tsb_subject (subject_id),
  KEY idx_tsb_teacher (teacher_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
echo "teacher_subject_banners table ready\n";
echo "Done\n";
