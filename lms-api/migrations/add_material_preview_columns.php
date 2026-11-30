<?php
// fixerMarker: 2026-11-29 material-preview-libreoffice
/**
 * Migration: add server-side Office preview cache metadata to course_materials.
 * Run with: php lms-api/migrations/add_material_preview_columns.php
 *
 * Additive and idempotent. Fresh databases already declare these columns in
 * db/init/01-lms.sql; existing volumes get them added without touching rows.
 *
 * The generated PDFs themselves are stored in a private cache outside uploads:
 *   /var/www/html/material-preview-cache/<institution>/<material>/<hash>.pdf
 */

$cliOptions = [];
foreach (array_slice($argv ?? [], 1) as $argument) {
    if (preg_match('/^--db-(host|port|name|user|pass)=(.*)$/', $argument, $matches) === 1) {
        $cliOptions['DB_' . strtoupper($matches[1])] = $matches[2];
    }
}

$envFile = __DIR__ . '/../.env';
if (file_exists($envFile)) {
    $lines = file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    foreach ($lines as $line) {
        if (strpos($line, '=') && strpos($line, '#') === false) {
            [$key, $value] = explode('=', $line, 2);
            $key = trim($key);
            if (!array_key_exists($key, $cliOptions) && getenv($key) === false && !isset($_ENV[$key])) {
                $_ENV[$key] = trim($value);
            }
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
    $host = $envValue('DB_HOST', 'localhost');
    $dbname = $envValue('DB_NAME', 'lms');
    $user = $envValue('DB_USER', 'root');
    $pass = $envValue('DB_PASS', '');
    $port = $envValue('DB_PORT', '3306');

    $pdo = new PDO("mysql:host={$host};port={$port};dbname={$dbname};charset=utf8mb4", $user, $pass);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    echo "Running migration: add material preview columns...\n";

    $columns = [
        'preview_pdf_path' => "ALTER TABLE `course_materials` ADD COLUMN `preview_pdf_path` varchar(500) DEFAULT NULL AFTER `tags`",
        'preview_generated_at' => "ALTER TABLE `course_materials` ADD COLUMN `preview_generated_at` datetime DEFAULT NULL AFTER `preview_pdf_path`",
        'preview_source_path' => "ALTER TABLE `course_materials` ADD COLUMN `preview_source_path` varchar(500) DEFAULT NULL AFTER `preview_generated_at`",
        'preview_attempted_at' => "ALTER TABLE `course_materials` ADD COLUMN `preview_attempted_at` datetime DEFAULT NULL AFTER `preview_source_path`",
    ];

    foreach ($columns as $name => $sql) {
        $check = $pdo->prepare("SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'course_materials' AND COLUMN_NAME = :column_name");
        $check->execute(['column_name' => $name]);

        if ((int) $check->fetchColumn() > 0) {
            echo "  OK {$name} already exists\n";
            continue;
        }

        $pdo->exec($sql);
        echo "  OK {$name} added\n";
    }

    echo "Migration complete.\n";
} catch (\Throwable $e) {
    fwrite(STDERR, 'Migration failed: ' . $e->getMessage() . "\n");
    exit(1);
}
