<?php
// fixerMarker: 2026-11-30 grading-system-limit-150
/**
 * Migration: widen institution_settings.grading_system to varchar(150).
 * Run with: php lms-api/migrations/widen_institution_settings_grading_system.php
 *
 * Idempotent and non-destructive. Fresh databases already declare the wider
 * column in db/init/01-lms.sql; existing volumes are widened in place.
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

    echo "Running migration: widen institution_settings.grading_system to 150...\n";

    $stmt = $pdo->prepare("
        SELECT CHARACTER_MAXIMUM_LENGTH
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'institution_settings'
          AND COLUMN_NAME = 'grading_system'
    ");
    $stmt->execute();
    $column = $stmt->fetch(PDO::FETCH_ASSOC);

    if (!$column) {
        throw new RuntimeException('institution_settings.grading_system column not found');
    }

    $length = (int) ($column['CHARACTER_MAXIMUM_LENGTH'] ?? 0);
    if ($length >= 150) {
        echo "  OK grading_system already allows {$length} characters\n";
        echo "Migration complete.\n";
        exit(0);
    }

    $pdo->exec("ALTER TABLE `institution_settings` MODIFY COLUMN `grading_system` varchar(150) DEFAULT 'percentage'");
    echo "  OK grading_system widened from {$length} to 150 characters\n";

    echo "Migration complete.\n";
} catch (\Throwable $e) {
    fwrite(STDERR, 'Migration failed: ' . $e->getMessage() . "\n");
    exit(1);
}
