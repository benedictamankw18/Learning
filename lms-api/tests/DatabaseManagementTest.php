<?php

declare(strict_types=1);

test('Database management endpoints are authenticated and superadmin-only', function () {
    $routes = file_get_contents(__DIR__ . '/../src/Routes/api.php');
    $controller = file_get_contents(__DIR__ . '/../src/Controllers/DatabaseManagementController.php');
    $download = testMethodBody($controller, 'downloadBackup');

    foreach ([
        'GET /database-management/stats',
        'GET /database-management/backups',
        'POST /database-management/backups',
        'GET /database-management/backups/{name}/download',
        'DELETE /database-management/backups/{name}',
        'POST /database-management/backups/{name}/restore',
        'POST /database-management/restore-upload',
        'POST /database-management/maintenance',
        'POST /database-management/reset',
        'GET /database-management/schedule',
        'PUT /database-management/schedule',
    ] as $route) {
        assertContains("'" . $route . "' => ['controller' => 'DatabaseManagementController'", $routes);
    }
    assertContains("'auth' => true", substr($routes, strpos($routes, "'GET /database-management/stats'"), 2000));
    assertContains('AccessControl::isSuperAdmin($user)', $controller);
    assertContains("Content-Disposition: inline", $download);
});

test('Destructive database actions require typed confirmation and create safety backups', function () {
    $controller = file_get_contents(__DIR__ . '/../src/Controllers/DatabaseManagementController.php');
    $service = file_get_contents(__DIR__ . '/../src/Services/DatabaseManagementService.php');
    $restore = testMethodBody($controller, 'restoreBackup');
    $reset = testMethodBody($controller, 'reset');
    $restoreService = testMethodBody($service, 'restoreBackup');
    $restoreRecovery = testMethodBody($service, 'restoreWithSafetyBackup');
    $resetService = testMethodBody($service, 'resetDatabase');
    $cleanLogs = testMethodBody($service, 'runMaintenance');

    assertContains('RESTORE DATABASE', $restore);
    assertContains('RESET DATABASE', $reset);
    assertContains('$this->createBackup(\'pre-restore\')', $restoreService);
    assertContains('$this->restoreWithSafetyBackup', $restoreService);
    assertContains('$this->restoreSqlFile($this->getBackupPath($safetyBackup[\'name\']), true)', $restoreRecovery);
    assertContains('$restoreError->getMessage()', $restoreRecovery);
    assertContains('$rollbackError->getMessage()', $restoreRecovery);
    assertContains('$this->createBackup(\'pre-reset\')', $resetService);
    assertTrue(strpos($resetService, "createBackup('pre-reset')") < strpos($resetService, 'SET FOREIGN_KEY_CHECKS = 0'));
    assertContains('$this->createBackup(\'pre-clean-logs\')', $cleanLogs);
    assertContains("'roles', 'permissions', 'role_permissions', 'system_settings', 'settings'", $resetService);
});

test('Database backup and restore streams remove MariaDB DEFINER comments across chunk boundaries', function () {
    require_once __DIR__ . '/../src/Services/DatabaseManagementService.php';
    $_ENV['DB_NAME'] = 'test_database';
    $service = new \App\Services\DatabaseManagementService(new PDO('sqlite::memory:'));
    $method = new ReflectionMethod($service, 'stripDefinerComments');
    $method->setAccessible(true);
    $pending = '';
    $sql = '';

    foreach ([
        '/*!50003 CREATE*/ /*!50017 DEFINER=`root`@`local',
        'host`*/ /*!50003 TRIGGER `test_trigger` AFTER INSERT ON `example` FOR EACH ROW SET @value = 1; */',
    ] as $chunk) {
        $arguments = [$chunk, &$pending];
        $sql .= $method->invokeArgs($service, $arguments);
    }
    $sql .= $pending;

    assertContains('/*!50003 CREATE*/', $sql);
    assertContains('/*!50003 TRIGGER `test_trigger`', $sql);
    assertTrue(strpos($sql, 'DEFINER=') === false);
});

test('Changing a daily schedule resets its run guard but retention edits preserve it', function () {
    require_once __DIR__ . '/../src/Services/DatabaseManagementService.php';

    $backupDirectory = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'lms-schedule-test-' . bin2hex(random_bytes(4));
    mkdir($backupDirectory, 0700, true);
    $previousEnvironment = [];
    foreach (['DB_NAME', 'LMS_DATABASE_BACKUP_DIR', 'APP_TIMEZONE'] as $key) {
        $previousEnvironment[$key] = $_ENV[$key] ?? null;
    }
    $_ENV['DB_NAME'] = 'test_database';
    $_ENV['LMS_DATABASE_BACKUP_DIR'] = $backupDirectory;
    $_ENV['APP_TIMEZONE'] = 'UTC';

    try {
        $service = new \App\Services\DatabaseManagementService(new PDO('sqlite::memory:'));
        $today = (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d');
        file_put_contents($backupDirectory . DIRECTORY_SEPARATOR . 'schedule.json', json_encode([
            'enabled' => true,
            'time' => '01:00',
            'retention_days' => 14,
            'last_run_date' => $today,
            'last_run_at' => $today . 'T01:00:00+00:00',
        ]));

        $rescheduled = $service->saveSchedule([
            'enabled' => true,
            'time' => '02:35',
            'retention_days' => 14,
        ]);
        assertSame(null, $rescheduled['last_run_date']);
        assertSame('UTC', $rescheduled['timezone']);
        assertTrue(is_string($rescheduled['next_run_at']));
        assertTrue(is_string($rescheduled['next_run_label']));

        $dueSchedule = $service->saveSchedule([
            'enabled' => true,
            'time' => '00:00',
            'retention_days' => 14,
        ]);
        assertSame(true, $dueSchedule['next_run_due']);

        $hasRunToday = new ReflectionMethod($service, 'hasRunToday');
        $hasRunToday->setAccessible(true);
        assertSame(false, $hasRunToday->invoke($service, [
            'last_run_date' => $today,
            'updated_at' => $today . 'T02:34:58+00:00',
        ], $today));
        assertSame(false, $hasRunToday->invoke($service, [
            'last_run_date' => $today,
            'last_run_at' => $today . 'T01:41:38+00:00',
            'updated_at' => $today . 'T02:35:00+00:00',
        ], $today));
        assertSame(true, $hasRunToday->invoke($service, [
            'last_run_date' => $today,
            'last_run_at' => $today . 'T02:35:00+00:00',
            'updated_at' => $today . 'T01:41:38+00:00',
        ], $today));

        file_put_contents($backupDirectory . DIRECTORY_SEPARATOR . 'schedule.json', json_encode([
            'enabled' => true,
            'time' => '02:35',
            'retention_days' => 14,
            'last_run_date' => $today,
            'last_run_at' => $today . 'T02:35:00+00:00',
        ]));
        $retentionUpdate = $service->saveSchedule([
            'enabled' => true,
            'time' => '02:35',
            'retention_days' => 30,
        ]);
        assertSame($today, $retentionUpdate['last_run_date']);
        assertSame(30, $retentionUpdate['retention_days']);
    } finally {
        foreach (['DB_NAME', 'LMS_DATABASE_BACKUP_DIR', 'APP_TIMEZONE'] as $key) {
            if ($previousEnvironment[$key] === null) {
                unset($_ENV[$key]);
            } else {
                $_ENV[$key] = $previousEnvironment[$key];
            }
        }
        @unlink($backupDirectory . DIRECTORY_SEPARATOR . 'schedule.json');
        @unlink($backupDirectory . DIRECTORY_SEPARATOR . 'schedule.json.tmp');
        @rmdir($backupDirectory);
    }
});

test('Database backups are stored outside the public root with persistent compose mounts', function () {
    $service = file_get_contents(__DIR__ . '/../src/Services/DatabaseManagementService.php');
    $localCompose = file_get_contents(dirname(__DIR__, 2) . '/docker-compose.yml');
    $productionCompose = file_get_contents(dirname(__DIR__, 2) . '/deployment/learning-production/compose/docker-compose.production.yml');
    $dockerfile = file_get_contents(dirname(__DIR__) . '/Dockerfile');
    $runner = file_get_contents(__DIR__ . '/../scripts/database_backup_scheduler.php');

    assertContains("LMS_DATABASE_BACKUP_DIR", $service);
    assertContains('lms_database_backups:/var/www/html/database-backups', $localCompose);
    assertContains('database_backups:/var/www/html/database-backups', $productionCompose);
    assertContains('backup-scheduler:', $localCompose);
    assertContains('backup-scheduler:', $productionCompose);
    assertContains('sleep 60', $localCompose);
    assertContains('sleep 60', $productionCompose);
    assertContains('user: www-data', $localCompose);
    assertContains('user: www-data', $productionCompose);
    assertContains('chown -R www-data:www-data /var/www/html/database-backups', $dockerfile);
    assertContains('runScheduledBackupIfDue', $runner);
    assertContains('--single-transaction', $service);
    assertContains('MYSQLDUMP_PATH', $service);
    assertContains("'backup_count' => \$this->countBackups()", testMethodBody($service, 'getStats'));
    assertContains('isValidBackupName', testMethodBody($service, 'countBackups'));
});

test('Database management page wires live stats, backup controls, and automatic schedule UI', function () {
    $service = file_get_contents(dirname(__DIR__) . '/src/Services/DatabaseManagementService.php');
    $page = file_get_contents(dirname(__DIR__, 2) . '/lms-frontend/superadmin/page/database.html');
    $script = file_get_contents(dirname(__DIR__, 2) . '/lms-frontend/superadmin/js/database.js');
    $styles = file_get_contents(dirname(__DIR__, 2) . '/lms-frontend/superadmin/superadmin.css');
    $dashboard = file_get_contents(dirname(__DIR__, 2) . '/lms-frontend/superadmin/dashboard.html');
    $api = file_get_contents(dirname(__DIR__, 2) . '/lms-frontend/assets/js/api.js');

    foreach (['dbSizeValue', 'dbTableCount', 'dbBackupRows', 'dbCreateBackup', 'dbScheduleBackup', 'dbReset'] as $id) {
        assertContains('id="' . $id . '"', $page);
    }
    assertContains('DatabaseManagementAPI.getStats()', $script);
    assertContains('DatabaseManagementAPI.createBackup()', $script);
    assertContains("Daily backup schedule saved.", $script);
    assertContains("DatabaseManagementAPI.getSchedule()", $script);
    assertContains("Automatic backup schedule", $script);
    assertContains("schedule.next_run_due", $script);
    assertContains("schedule.next_run_label", $script);
    assertTrue(strpos($script, 'Ensure the server scheduler is installed') === false);
    assertContains('Disable download-manager extensions such as IDM for localhost', $api);
    assertTrue(strpos($script, 'loadSchedule()') === false);
    assertContains('RESTORE DATABASE', $script);
    assertContains('RESET DATABASE', $script);
    assertContains("'unsupported'", testMethodBody($service, 'runMaintenance'));
    assertContains("table.status === 'unsupported'", $script);
    assertContains('InnoDB tables are reported as unsupported', $page);
    assertContains('.db-schedule-dialog[open]', $styles);
    assertContains('translate(-50%, -50%)', $styles);
    assertTrue(strpos($page, '<dialog id="dbScheduleDialog"') < strrpos($page, '</div>'));
    assertContains('./js/database.js', $dashboard);
    assertContains('DATABASE_MANAGEMENT', $api);
});

