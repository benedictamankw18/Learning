<?php
/**
 * Migration: Add questions_per_page column to quizzes table
 * Run this with: php migrations/add_questions_per_page_to_quizzes.php
 *
 * Controls how many questions the student attempt view shows per page. A value
 * of 1 preserves the original one-question-at-a-time behaviour.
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

    echo "🔄 Running migration: Add questions_per_page to quizzes table...\n";

    $stmt = $pdo->prepare("SHOW COLUMNS FROM quizzes LIKE 'questions_per_page'");
    $stmt->execute();
    if ($stmt->fetch()) {
        echo "✅ Column questions_per_page already exists on quizzes. Skipping migration.\n";
        exit(0);
    }

    echo "  → Adding column questions_per_page to quizzes...\n";
    $pdo->exec(
        "ALTER TABLE quizzes ADD COLUMN questions_per_page INT(11) NOT NULL DEFAULT 1 AFTER allow_pause"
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
