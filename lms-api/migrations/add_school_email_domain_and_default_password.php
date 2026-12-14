<?php
/**
 * Migration: Add school_email_domain and default_user_password to
 * institution_settings.
 *
 * Run this with: php migrations/add_school_email_domain_and_default_password.php
 *
 * The school email domain is used to build missing student/teacher emails
 * during CSV import (for example janedoe@gmail.com). The default user password
 * is assigned when a CSV row does not provide one. Both values are additive and
 * keep the previous import behaviour working when unset.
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

    echo "🔄 Running migration: Add school email domain and default password...\n";

    $columns = [
        'school_email_domain' => "ALTER TABLE institution_settings ADD COLUMN school_email_domain VARCHAR(190) NOT NULL DEFAULT 'gmail.com' AFTER require_email_verification",
        'default_user_password' => "ALTER TABLE institution_settings ADD COLUMN default_user_password VARCHAR(255) NOT NULL DEFAULT '12345678' AFTER school_email_domain",
    ];

    foreach ($columns as $column => $sql) {
        $stmt = $pdo->prepare("SHOW COLUMNS FROM institution_settings LIKE :column");
        $stmt->execute(['column' => $column]);
        if ($stmt->fetch()) {
            echo "✅ Column {$column} already exists. Skipping.\n";
            continue;
        }

        echo "  → Adding column {$column}...\n";
        $pdo->exec($sql);
    }

    echo "✅ Migration completed successfully!\n";
    exit(0);

} catch (PDOException $e) {
    echo "❌ Migration failed: " . $e->getMessage() . "\n";
    exit(1);
} catch (Exception $e) {
    echo "❌ Error: " . $e->getMessage() . "\n";
    exit(1);
}
