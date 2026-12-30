<?php

require_once __DIR__ . '/../vendor/autoload.php';

use App\Config\Database;
use App\Services\DatabaseManagementService;
use Dotenv\Dotenv;

$apiRoot = dirname(__DIR__);
$dotenv = Dotenv::createImmutable($apiRoot);
if (is_file($apiRoot . '/.env')) {
    $dotenv->load();
} else {
    $dotenv->safeLoad();
}

$timezone = $_ENV['APP_TIMEZONE'] ?? getenv('APP_TIMEZONE');
if (!is_string($timezone) || $timezone === '') {
    $timezone = 'UTC';
}
if (is_string($timezone) && $timezone !== '') {
    date_default_timezone_set($timezone);
}

try {
    $service = new DatabaseManagementService(Database::getInstance()->getConnection());
    $backup = $service->runScheduledBackupIfDue();
    if ($backup !== null) {
        fwrite(STDOUT, 'Scheduled backup created: ' . $backup['name'] . PHP_EOL);
    }
} catch (Throwable $error) {
    fwrite(STDERR, 'Scheduled backup failed: ' . $error->getMessage() . PHP_EOL);
    exit(1);
}
