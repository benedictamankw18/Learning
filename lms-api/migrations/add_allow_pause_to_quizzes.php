<?php
/**
 * Migration: Add allow_pause column to quizzes table
 * Run this with: php migrations/add_allow_pause_to_quizzes.php
 *
 * Controls the "Can the quiz be paused" quiz setting. When disabled, a student
 * may not close or pause an attempt that has started but is not finished.
 */

require_once __DIR__ . '/../vendor/autoload.php';

$envFile = __DIR__ . '/../.env';
if (file_exists($envFile)) {
    $lines = file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    foreach ($lines as $line) {
        if (strpos($line, '=') && !strpos($line, '#')) {
            [$key, $value] = explode('=', $line, 2);
            $_ENV[trim($key)] = trim($value);
        }
    }
}

try {
    $host = $_ENV['DB_HOST'] ?? 'localhost';
    $dbname = $_ENV['DB_NAME'] ?? 'lms';
    $user = $_ENV['DB_USER'] ?? 'root';
    $pass = $_ENV['DB_PASS'] ?? '';
    $port = $_ENV['DB_PORT'] ?? 3306;

    $pdo = new PDO("mysql:host={$host};port={$port};dbname={$dbname};charset=utf8mb4", $user, $pass);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    echo "🔄 Running migration: Add allow_pause to quizzes table...\n";

    $stmt = $pdo->prepare("SHOW COLUMNS FROM quizzes LIKE 'allow_pause'");
    $stmt->execute();
    if ($stmt->fetch()) {
        echo "✅ Column allow_pause already exists on quizzes. Skipping migration.\n";
        exit(0);
    }

    echo "  → Adding column allow_pause to quizzes...\n";
    $pdo->exec(
        "ALTER TABLE quizzes ADD COLUMN allow_pause TINYINT(1) NOT NULL DEFAULT 0 AFTER prevent_backtracking"
    );

    echo "✅ Migration completed successfully!\n";
    exit(0);

} catch (PDOException $e) {
    echo "❌ Migration failed: " . $e->getMessage() . "\n";
    exit(1);
} catch (Exception $e) {
    echo "❌ Error: " . $e->getMessage() . "\n";
    exit(1);
}
