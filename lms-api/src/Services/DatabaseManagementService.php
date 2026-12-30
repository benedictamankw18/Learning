<?php

namespace App\Services;

use PDO;
use RuntimeException;

class DatabaseManagementService
{
    private PDO $db;
    private string $databaseName;
    private string $backupDirectory;

    public function __construct(PDO $db)
    {
        $this->db = $db;
        $this->databaseName = $this->env('DB_NAME');
        if ($this->databaseName === '') {
            throw new RuntimeException('Database name is not configured');
        }

        $configuredDirectory = $this->env('LMS_DATABASE_BACKUP_DIR');
        $localDataDirectory = stripos(PHP_OS, 'WIN') === 0 ? $this->env('LOCALAPPDATA') : '';
        $this->backupDirectory = $configuredDirectory !== ''
            ? $configuredDirectory
            : ($localDataDirectory !== ''
                ? $localDataDirectory . DIRECTORY_SEPARATOR . 'Learning' . DIRECTORY_SEPARATOR . 'database-backups'
                : sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'learning-lms-database-backups');
    }

    public function getStats(): array
    {
        $stmt = $this->db->prepare("
            SELECT COUNT(*) AS table_count,
                   COALESCE(SUM(data_length + index_length), 0) AS size_bytes
            FROM information_schema.TABLES
            WHERE table_schema = :schema AND table_type = 'BASE TABLE'
        ");
        $stmt->execute(['schema' => $this->databaseName]);
        $stats = $stmt->fetch(PDO::FETCH_ASSOC) ?: [];
        $backups = $this->getBackups();

        return [
            'database_size_bytes' => (int) ($stats['size_bytes'] ?? 0),
            'table_count' => (int) ($stats['table_count'] ?? 0),
            'backup_count' => $this->countBackups(),
            'last_backup' => $backups[0] ?? null,
        ];
    }

    public function getBackups(): array
    {
        $this->ensureBackupDirectory();
        $files = glob($this->backupDirectory . DIRECTORY_SEPARATOR . 'lmsdb_*.sql.gz') ?: [];
        $backups = [];
        foreach ($files as $path) {
            $name = basename($path);
            if (!$this->isValidBackupName($name) || !is_file($path)) {
                continue;
            }
            $backups[] = [
                'name' => $name,
                'created_at' => date(DATE_ATOM, (int) filemtime($path)),
                'size_bytes' => (int) filesize($path),
                'status' => 'complete',
            ];
        }
        usort($backups, static function (array $a, array $b): int {
            return strcmp($b['created_at'], $a['created_at']);
        });

        return array_slice($backups, 0, 100);
    }

    private function countBackups(): int
    {
        $this->ensureBackupDirectory();
        $count = 0;
        foreach (glob($this->backupDirectory . DIRECTORY_SEPARATOR . 'lmsdb_*.sql.gz') ?: [] as $path) {
            if ($this->isValidBackupName(basename($path)) && is_file($path)) {
                $count++;
            }
        }
        return $count;
    }

    public function createBackup(string $type = 'manual'): array
    {
        $allowedTypes = ['manual', 'scheduled', 'pre-restore', 'pre-reset', 'pre-clean-logs'];
        if (!in_array($type, $allowedTypes, true)) {
            throw new RuntimeException('Unsupported backup type');
        }

        $this->ensureBackupDirectory();
        $name = 'lmsdb_' . date('Y-m-d_H-i-s') . '_' . bin2hex(random_bytes(3)) . '_' . $type . '.sql.gz';
        $finalPath = $this->backupDirectory . DIRECTORY_SEPARATOR . $name;
        $temporaryPath = $finalPath . '.tmp';
        $errorPath = $temporaryPath . '.err';
        $gzip = gzopen($temporaryPath, 'wb9');
        if ($gzip === false) {
            throw new RuntimeException('Could not create temporary backup file');
        }

        $pipes = [];
        $process = $this->withMysqlPassword(function () use (&$pipes, $errorPath) {
            return proc_open(
                $this->mysqlDumpCommand(),
                [
                    0 => ['pipe', 'r'],
                    1 => ['pipe', 'w'],
                    2 => ['file', $errorPath, 'a'],
                ],
                $pipes
            );
        });
        if (!is_resource($process)) {
            gzclose($gzip);
            @unlink($temporaryPath);
            throw new RuntimeException('Could not start mysqldump. Configure MYSQLDUMP_PATH or install the MySQL client.');
        }

        fclose($pipes[0]);
        $writeFailed = false;
        $pendingSql = '';
        while (!feof($pipes[1])) {
            $chunk = fread($pipes[1], 65536);
            if ($chunk === false) {
                $writeFailed = true;
                break;
            }
            $chunk = $this->stripDefinerComments($chunk, $pendingSql);
            if ($chunk !== '' && gzwrite($gzip, $chunk) !== strlen($chunk)) {
                $writeFailed = true;
                break;
            }
        }
        if (!$writeFailed) {
            $tail = $this->stripDefinerComments('', $pendingSql) . $pendingSql;
            if ($tail !== '' && gzwrite($gzip, $tail) !== strlen($tail)) {
                $writeFailed = true;
            }
        }
        fclose($pipes[1]);
        gzclose($gzip);
        $exitCode = proc_close($process);
        $error = $this->readErrorFile($errorPath);
        @unlink($errorPath);

        if ($writeFailed || $exitCode !== 0 || !is_file($temporaryPath) || filesize($temporaryPath) === 0) {
            @unlink($temporaryPath);
            throw new RuntimeException('Database backup failed' . ($error !== '' ? ': ' . $error : ''));
        }
        if (!rename($temporaryPath, $finalPath)) {
            @unlink($temporaryPath);
            throw new RuntimeException('Could not finalize database backup');
        }
        if (!chmod($finalPath, 0600)) {
            throw new RuntimeException('Could not restrict backup file permissions');
        }

        return [
            'name' => $name,
            'created_at' => date(DATE_ATOM, (int) filemtime($finalPath)),
            'size_bytes' => (int) filesize($finalPath),
            'status' => 'complete',
            'type' => $type,
        ];
    }

    public function getBackupPath(string $name): string
    {
        if (!$this->isValidBackupName($name)) {
            throw new RuntimeException('Invalid backup name');
        }
        $path = $this->backupDirectory . DIRECTORY_SEPARATOR . $name;
        if (!is_file($path)) {
            throw new RuntimeException('Backup not found');
        }
        return $path;
    }

    public function deleteBackup(string $name): void
    {
        $path = $this->getBackupPath($name);
        if (!unlink($path)) {
            throw new RuntimeException('Could not delete backup');
        }
    }

    public function restoreBackup(string $name, string $confirmation): array
    {
        if ($confirmation !== 'RESTORE DATABASE') {
            throw new RuntimeException('Type RESTORE DATABASE to confirm this operation');
        }

        $path = $this->getBackupPath($name);
        $safetyBackup = $this->createBackup('pre-restore');
        $this->restoreWithSafetyBackup($path, true, $safetyBackup);

        return ['safety_backup' => $safetyBackup];
    }

    public function restoreUploadedFile(array $upload, string $confirmation): array
    {
        if ($confirmation !== 'RESTORE DATABASE') {
            throw new RuntimeException('Type RESTORE DATABASE to confirm this operation');
        }
        if (($upload['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || empty($upload['tmp_name'])) {
            throw new RuntimeException('Choose a valid SQL or SQL.GZ file');
        }
        $extension = strtolower(pathinfo((string) ($upload['name'] ?? ''), PATHINFO_EXTENSION));
        if (!in_array($extension, ['sql', 'gz'], true)) {
            throw new RuntimeException('Only .sql and .sql.gz files can be imported');
        }
        if (!is_uploaded_file($upload['tmp_name'])) {
            throw new RuntimeException('Uploaded SQL file is invalid');
        }
        if ((int) ($upload['size'] ?? 0) > 100 * 1024 * 1024) {
            throw new RuntimeException('SQL import must not exceed 100 MB');
        }

        $safetyBackup = $this->createBackup('pre-restore');
        $this->restoreWithSafetyBackup($upload['tmp_name'], $extension === 'gz', $safetyBackup);

        return ['safety_backup' => $safetyBackup];
    }

    public function runMaintenance(string $operation): array
    {
        if ($operation === 'clean_logs') {
            $safetyBackup = $this->createBackup('pre-clean-logs');
            return [
                'operation' => $operation,
                'deleted_rows' => $this->cleanLogs(),
                'retention_days' => 90,
                'safety_backup' => $safetyBackup,
            ];
        }

        $sqlOperation = [
            'optimize' => 'OPTIMIZE',
            'compact' => 'OPTIMIZE',
            'analyze' => 'ANALYZE',
            'repair' => 'REPAIR',
        ][$operation] ?? null;
        if ($sqlOperation === null) {
            throw new RuntimeException('Unsupported maintenance operation');
        }

        $results = [];
        foreach ($this->getTableNames() as $table) {
            $quoted = $this->quoteIdentifier($table);
            try {
                $stmt = $this->db->query($sqlOperation . ' TABLE ' . $quoted);
                foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $result) {
                    $message = (string) ($result['Msg_text'] ?? '');
                    $status = strtolower((string) ($result['Msg_type'] ?? 'status'));
                    $unsupportedRepair = $operation === 'repair'
                        && preg_match('/does not support repair|doesn.t support repair/i', $message);
                    if ($status === 'error') {
                        $status = 'error';
                    } elseif ($unsupportedRepair) {
                        $status = 'unsupported';
                    }
                    $results[] = [
                        'table' => $table,
                        'status' => $status,
                        'message' => $message,
                    ];
                }
            } catch (\PDOException $error) {
                $results[] = ['table' => $table, 'status' => 'error', 'message' => $error->getMessage()];
            }
        }

        return ['operation' => $operation, 'tables' => $results];
    }

    public function resetDatabase(string $confirmation): array
    {
        if ($confirmation !== 'RESET DATABASE') {
            throw new RuntimeException('Type RESET DATABASE to confirm this operation');
        }

        $safetyBackup = $this->createBackup('pre-reset');
        $tables = $this->getTableNames();
        if (!in_array('users', $tables, true) || !in_array('user_roles', $tables, true) || !in_array('roles', $tables, true)) {
            throw new RuntimeException('Cannot reset safely: required user and role tables are missing');
        }

        $superAdmins = $this->getSuperAdminRows();
        if (!$superAdmins) {
            throw new RuntimeException('Cannot reset safely because no superadmin account was found');
        }

        $userIds = array_map(static function (array $row): int { return (int) $row['user_id']; }, $superAdmins);
        $institutionIds = array_values(array_unique(array_filter(array_map(
            static function (array $row): int { return (int) ($row['institution_id'] ?? 0); },
            $superAdmins
        ))));
        $preservedTables = ['roles', 'permissions', 'role_permissions', 'system_settings', 'settings'];
        $deleted = [];

        $this->db->beginTransaction();
        try {
            $this->db->exec('SET FOREIGN_KEY_CHECKS = 0');
            foreach ($tables as $table) {
                if (in_array($table, $preservedTables, true) || $this->isMigrationTable($table)) {
                    continue;
                }
                if ($table === 'users') {
                    $deleted[$table] = $this->deleteExceptIds($table, 'user_id', $userIds);
                } elseif ($table === 'user_roles') {
                    $deleted[$table] = $this->deleteExceptIds($table, 'user_id', $userIds);
                } elseif ($table === 'institutions' && $institutionIds) {
                    $deleted[$table] = $this->deleteExceptIds($table, 'institution_id', $institutionIds);
                } elseif ($table === 'institutions' && !$institutionIds) {
                    $deleted[$table] = $this->db->exec('DELETE FROM ' . $this->quoteIdentifier($table));
                } else {
                    $deleted[$table] = $this->db->exec('DELETE FROM ' . $this->quoteIdentifier($table));
                }
            }
            $this->db->commit();
        } catch (\Throwable $error) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $error;
        } finally {
            $this->db->exec('SET FOREIGN_KEY_CHECKS = 1');
        }

        return [
            'safety_backup' => $safetyBackup,
            'preserved_superadmins' => count($superAdmins),
            'deleted_rows' => $deleted,
        ];
    }

    public function getSchedule(): array
    {
        $this->ensureBackupDirectory();
        $path = $this->schedulePath();
        if (!is_file($path)) {
            $schedule = $this->normalizeSchedule([
                'enabled' => false,
                'times' => ['02:00'],
                'retention_days' => 14,
                'last_runs' => [],
            ]);
            $schedule['configured'] = false;
            return $this->addScheduleStatus($schedule);
        }
        $schedule = json_decode((string) file_get_contents($path), true);
        if (!is_array($schedule)) {
            throw new RuntimeException('Backup schedule file is invalid');
        }
        $schedule = $this->normalizeSchedule($schedule);
        $schedule['configured'] = true;
        return $this->addScheduleStatus($schedule);
    }

    public function saveSchedule(array $input): array
    {
        $enabled = filter_var($input['enabled'] ?? false, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
        $rawTimes = $input['times'] ?? (isset($input['time']) ? [$input['time']] : null);
        $retentionDays = filter_var($input['retention_days'] ?? null, FILTER_VALIDATE_INT);
        if ($enabled === null || $retentionDays === false || $retentionDays < 1 || $retentionDays > 365) {
            throw new \InvalidArgumentException('Provide a valid enabled flag and retention between 1 and 365 days');
        }
        $times = $this->validateScheduleTimes($rawTimes);

        $existing = $this->getSchedule();
        $scheduleChanged = (bool) ($existing['enabled'] ?? false) !== $enabled
            || $existing['times'] !== $times;
        $lastRuns = [];
        foreach ($times as $time) {
            if (isset($existing['last_runs'][$time])) {
                $lastRuns[$time] = $existing['last_runs'][$time];
            }
        }
        $schedule = [
            'enabled' => $enabled,
            'times' => $times,
            'retention_days' => $retentionDays,
            'last_runs' => $lastRuns,
            'updated_at' => $scheduleChanged ? date(DATE_ATOM) : ($existing['updated_at'] ?? null),
        ];
        $this->writeSchedule($schedule);
        $schedule['configured'] = true;
        return $this->addScheduleStatus($schedule);
    }

    public function deleteSchedule(): void
    {
        $this->ensureBackupDirectory();
        $lock = fopen($this->backupDirectory . DIRECTORY_SEPARATOR . 'schedule.lock', 'c');
        if ($lock === false || !flock($lock, LOCK_EX)) {
            throw new RuntimeException('Could not lock backup scheduler');
        }

        try {
            $path = $this->schedulePath();
            if (is_file($path) && !unlink($path)) {
                throw new RuntimeException('Could not remove backup schedule');
            }
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    public function runScheduledBackupIfDue(): ?array
    {
        $this->ensureBackupDirectory();
        $lock = fopen($this->backupDirectory . DIRECTORY_SEPARATOR . 'schedule.lock', 'c');
        if ($lock === false || !flock($lock, LOCK_EX)) {
            throw new RuntimeException('Could not lock backup scheduler');
        }
        try {
            $schedule = $this->getSchedule();
            $now = new \DateTimeImmutable('now', $this->scheduleTimezone());
            $today = $now->format('Y-m-d');
            if (empty($schedule['enabled'])) {
                return null;
            }

            $dueTime = $this->dueScheduleTime($schedule, $now);
            if ($dueTime === null) {
                return null;
            }

            $backup = $this->createBackup('scheduled');
            $schedule['last_runs'][$dueTime] = [
                'date' => $today,
                'at' => $now->format(DATE_ATOM),
            ];
            unset(
                $schedule['timezone'],
                $schedule['next_run_at'],
                $schedule['next_run_time'],
                $schedule['next_run_due'],
                $schedule['next_run_label'],
                $schedule['next_runs']
            );
            $this->writeSchedule($schedule);
            $this->removeExpiredBackups((int) $schedule['retention_days']);
            return $backup;
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    private function addScheduleStatus(array $schedule): array
    {
        $timezone = $this->scheduleTimezone();
        $schedule['timezone'] = $timezone->getName();
        $schedule['next_run_at'] = null;
        $schedule['next_run_time'] = null;
        $schedule['next_run_due'] = false;
        $schedule['next_runs'] = [];

        if (empty($schedule['enabled'])) {
            return $schedule;
        }

        $now = new \DateTimeImmutable('now', $timezone);
        $today = $now->format('Y-m-d');
        $nextRuns = [];
        foreach ($schedule['times'] as $time) {
            $nextRun = $now->setTime(
                (int) substr($time, 0, 2),
                (int) substr($time, 3, 2)
            );
            $hasRunToday = $this->hasRunAtTimeToday($schedule, $time, $today);
            if ($hasRunToday) {
                $nextRun = $nextRun->modify('+1 day');
            }
            $nextRuns[] = [
                'time' => $time,
                'at' => $nextRun,
                'due' => !$hasRunToday && $nextRun <= $now,
            ];
        }
        usort($nextRuns, static function (array $left, array $right): int {
            return $left['at'] <=> $right['at'];
        });

        $schedule['next_runs'] = array_map(static function (array $run): array {
            return [
                'time' => $run['time'],
                'next_run_at' => $run['at']->format(DATE_ATOM),
                'next_run_label' => $run['at']->format('Y-m-d H:i'),
                'due' => $run['due'],
            ];
        }, $nextRuns);
        $nextRun = $schedule['next_runs'][0];
        $schedule['next_run_at'] = $nextRun['next_run_at'];
        $schedule['next_run_time'] = $nextRun['time'];
        $schedule['next_run_due'] = $nextRun['due'];
        $schedule['next_run_label'] = $nextRun['next_run_label'];
        return $schedule;
    }

    private function normalizeSchedule(array $schedule): array
    {
        $legacyTime = (string) ($schedule['time'] ?? '02:00');
        $times = array_key_exists('times', $schedule)
            ? $this->validateScheduleTimes($schedule['times'])
            : $this->validateScheduleTimes([$legacyTime]);

        $lastRuns = $schedule['last_runs'] ?? [];
        if (!is_array($lastRuns)) {
            throw new RuntimeException('Backup schedule run history is invalid');
        }
        if (!array_key_exists('last_runs', $schedule) && !empty($schedule['last_run_date'])) {
            $lastRuns[$legacyTime] = [
                'date' => $schedule['last_run_date'],
                'at' => $schedule['last_run_at'] ?? null,
                'updated_at' => $schedule['updated_at'] ?? null,
                'legacy' => true,
            ];
        }

        $normalizedRuns = [];
        foreach ($times as $time) {
            if (isset($lastRuns[$time]) && is_array($lastRuns[$time])) {
                $normalizedRuns[$time] = $lastRuns[$time];
            }
        }

        unset($schedule['time'], $schedule['last_run_date'], $schedule['last_run_at']);
        unset(
            $schedule['timezone'],
            $schedule['next_run_at'],
            $schedule['next_run_time'],
            $schedule['next_run_due'],
            $schedule['next_run_label'],
            $schedule['next_runs']
        );
        $schedule['times'] = $times;
        $schedule['last_runs'] = $normalizedRuns;
        $schedule['enabled'] = (bool) ($schedule['enabled'] ?? false);
        $schedule['retention_days'] = (int) ($schedule['retention_days'] ?? 14);
        return $schedule;
    }

    private function validateScheduleTimes(mixed $times): array
    {
        if (!is_array($times) || count($times) < 1 || count($times) > 10) {
            throw new \InvalidArgumentException('Choose between 1 and 10 daily backup times');
        }

        $validated = [];
        foreach ($times as $time) {
            if (!is_string($time) || !preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/', $time)) {
                throw new \InvalidArgumentException('Each backup time must use HH:MM in 24-hour format');
            }
            if (in_array($time, $validated, true)) {
                throw new \InvalidArgumentException('Backup times must be unique');
            }
            $validated[] = $time;
        }
        sort($validated, SORT_STRING);
        return $validated;
    }

    private function dueScheduleTime(array $schedule, \DateTimeImmutable $now): ?string
    {
        $today = $now->format('Y-m-d');
        foreach ($schedule['times'] as $time) {
            if ($now->format('H:i') >= $time && !$this->hasRunAtTimeToday($schedule, $time, $today)) {
                return $time;
            }
        }
        return null;
    }

    private function hasRunAtTimeToday(array $schedule, string $time, string $today): bool
    {
        $run = $schedule['last_runs'][$time] ?? null;
        if (!is_array($run) || ($run['date'] ?? '') !== $today) {
            return false;
        }
        if (empty($run['legacy'])) {
            return true;
        }
        if (empty($run['updated_at'])) {
            return true;
        }
        if (empty($run['at'])) {
            return false;
        }

        return new \DateTimeImmutable($run['at'])
            >= new \DateTimeImmutable($run['updated_at']);
    }

    private function scheduleTimezone(): \DateTimeZone
    {
        $timezone = $this->env('APP_TIMEZONE');
        return new \DateTimeZone($timezone !== '' ? $timezone : 'UTC');
    }

    private function cleanLogs(): array
    {
        $logTables = [
            'user_activity',
            'admin_activity',
            'teacher_activity',
            'student_activity',
            'parent_activity',
            'superadmin_activity',
            'login_activity',
            'system_logs',
            'error_logs',
        ];
        $existing = array_flip($this->getTableNames());
        $deleted = [];
        foreach ($logTables as $table) {
            if (!isset($existing[$table]) || !in_array('created_at', $this->getColumnNames($table), true)) {
                continue;
            }
            $stmt = $this->db->prepare(
                'DELETE FROM ' . $this->quoteIdentifier($table) . ' WHERE created_at < DATE_SUB(NOW(), INTERVAL 90 DAY)'
            );
            $stmt->execute();
            $deleted[$table] = $stmt->rowCount();
        }
        return $deleted;
    }

    private function getSuperAdminRows(): array
    {
        $userColumns = $this->getColumnNames('users');
        $superAdminFlag = in_array('is_super_admin', $userColumns, true) ? 'COALESCE(u.is_super_admin, 0) = 1 OR ' : '';
        $stmt = $this->db->query("
            SELECT DISTINCT u.user_id, u.institution_id
            FROM users u
            LEFT JOIN user_roles ur ON ur.user_id = u.user_id
            LEFT JOIN roles r ON r.role_id = ur.role_id
            WHERE {$superAdminFlag}LOWER(r.role_name) IN ('super_admin', 'superadmin')
        ");
        return $stmt->fetchAll(PDO::FETCH_ASSOC);
    }

    private function deleteExceptIds(string $table, string $column, array $ids): int
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $ids))));
        if (!$ids) {
            return (int) $this->db->exec('DELETE FROM ' . $this->quoteIdentifier($table));
        }
        $idList = implode(',', $ids);
        return (int) $this->db->exec(
            'DELETE FROM ' . $this->quoteIdentifier($table) .
            ' WHERE ' . $this->quoteIdentifier($column) . ' NOT IN (' . $idList . ')'
        );
    }

    private function getTableNames(): array
    {
        $stmt = $this->db->query('SHOW FULL TABLES WHERE Table_type = \'BASE TABLE\'');
        return array_map(static function (array $row): string { return (string) $row[0]; }, $stmt->fetchAll(PDO::FETCH_NUM));
    }

    private function getColumnNames(string $table): array
    {
        $stmt = $this->db->query('SHOW COLUMNS FROM ' . $this->quoteIdentifier($table));
        return array_map(static function (array $row): string { return (string) $row['Field']; }, $stmt->fetchAll(PDO::FETCH_ASSOC));
    }

    private function isMigrationTable(string $name): bool
    {
        return in_array(strtolower($name), ['migrations', 'schema_migrations', 'phinxlog'], true);
    }

    private function mysqlDumpCommand(): array
    {
        $binary = $this->resolveClientBinary('MYSQLDUMP_PATH', 'mysqldump');
        return [
            $binary,
            '--single-transaction',
            '--routines',
            '--triggers',
            '--events',
            '--hex-blob',
            '--default-character-set=utf8mb4',
            '--host=' . $this->env('DB_HOST'),
            '--port=' . ($this->env('DB_PORT') ?: '3306'),
            '--user=' . $this->env('DB_USER'),
            $this->databaseName,
        ];
    }

    private function mysqlCommand(): array
    {
        return [
            $this->resolveClientBinary('MYSQL_PATH', 'mysql'),
            '--default-character-set=utf8mb4',
            '--host=' . $this->env('DB_HOST'),
            '--port=' . ($this->env('DB_PORT') ?: '3306'),
            '--user=' . $this->env('DB_USER'),
            $this->databaseName,
        ];
    }

    private function restoreSqlFile(string $path, bool $compressed): void
    {
        $errorPath = tempnam(sys_get_temp_dir(), 'lms-db-restore-');
        if ($errorPath === false) {
            throw new RuntimeException('Could not create restore error file');
        }

        $pipes = [];
        $process = $this->withMysqlPassword(function () use (&$pipes, $errorPath) {
            return proc_open(
                $this->mysqlCommand(),
                [
                    0 => ['pipe', 'r'],
                    1 => ['file', $this->nullDevice(), 'w'],
                    2 => ['file', $errorPath, 'a'],
                ],
                $pipes
            );
        });
        if (!is_resource($process)) {
            @unlink($errorPath);
            throw new RuntimeException('Could not start mysql client. Configure MYSQL_PATH or install the MySQL client.');
        }

        $input = $compressed ? gzopen($path, 'rb') : fopen($path, 'rb');
        if ($input === false) {
            fclose($pipes[0]);
            proc_terminate($process);
            proc_close($process);
            @unlink($errorPath);
            throw new RuntimeException('Could not read SQL restore file');
        }

        $writeFailed = false;
        $pendingSql = '';
        while ($compressed ? !gzeof($input) : !feof($input)) {
            $chunk = $compressed ? gzread($input, 65536) : fread($input, 65536);
            if ($chunk === false) {
                $writeFailed = true;
                break;
            }
            $chunk = $this->stripDefinerComments($chunk, $pendingSql);
            $offset = 0;
            while ($offset < strlen($chunk)) {
                $written = fwrite($pipes[0], substr($chunk, $offset));
                if ($written === false || $written === 0) {
                    $writeFailed = true;
                    break 2;
                }
                $offset += $written;
            }
        }
        if (!$writeFailed) {
            $tail = $this->stripDefinerComments('', $pendingSql) . $pendingSql;
            $offset = 0;
            while ($offset < strlen($tail)) {
                $written = fwrite($pipes[0], substr($tail, $offset));
                if ($written === false || $written === 0) {
                    $writeFailed = true;
                    break;
                }
                $offset += $written;
            }
        }
        $compressed ? gzclose($input) : fclose($input);
        fclose($pipes[0]);
        $exitCode = proc_close($process);
        $error = $this->readErrorFile($errorPath);
        @unlink($errorPath);

        if ($writeFailed || $exitCode !== 0) {
            throw new RuntimeException('Database restore failed' . ($error !== '' ? ': ' . $error : ''));
        }
    }

    private function stripDefinerComments(string $chunk, string &$pending): string
    {
        $buffer = $pending . $chunk;
        $pending = '';
        $output = '';
        $offset = 0;

        while (($start = strpos($buffer, '/*!', $offset)) !== false) {
            $output .= substr($buffer, $offset, $start - $offset);
            $end = strpos($buffer, '*/', $start + 3);
            if ($end === false) {
                $pending = substr($buffer, $start);
                return $output;
            }

            $comment = substr($buffer, $start, $end + 2 - $start);
            if (!preg_match('/^\/\*!\d{5,6}\s+DEFINER\s*=/i', $comment)) {
                $output .= $comment;
            }
            $offset = $end + 2;
        }

        $remaining = substr($buffer, $offset);
        $marker = '/*!';
        $keepLength = 0;
        for ($length = min(strlen($marker), strlen($remaining)); $length > 0; $length--) {
            if (substr($remaining, -$length) === substr($marker, 0, $length)) {
                $keepLength = $length;
                break;
            }
        }
        $output .= $keepLength > 0 ? substr($remaining, 0, -$keepLength) : $remaining;
        $pending = $keepLength > 0 ? substr($remaining, -$keepLength) : '';

        return $output;
    }

    private function restoreWithSafetyBackup(string $path, bool $compressed, array $safetyBackup): void
    {
        try {
            $this->restoreSqlFile($path, $compressed);
        } catch (\Throwable $restoreError) {
            try {
                $this->restoreSqlFile($this->getBackupPath($safetyBackup['name']), true);
            } catch (\Throwable $rollbackError) {
                throw new RuntimeException(
                    'Restore failed: ' . $restoreError->getMessage() .
                    '; automatic recovery also failed: ' . $rollbackError->getMessage() .
                    '. Safety backup: ' . $safetyBackup['name'] . '.',
                    0,
                    $rollbackError
                );
            }
            throw new RuntimeException(
                'Restore failed; the pre-restore safety backup was automatically restored. Original error: ' .
                $restoreError->getMessage(),
                0,
                $restoreError
            );
        }
    }

    private function removeExpiredBackups(int $retentionDays): void
    {
        $cutoff = time() - ($retentionDays * 86400);
        foreach (glob($this->backupDirectory . DIRECTORY_SEPARATOR . 'lmsdb_*.sql.gz') ?: [] as $path) {
            if ($this->isValidBackupName(basename($path)) && filemtime($path) < $cutoff) {
                if (!unlink($path)) {
                    throw new RuntimeException('Could not remove expired backup: ' . basename($path));
                }
            }
        }
    }

    private function ensureBackupDirectory(): void
    {
        if (!is_dir($this->backupDirectory)
            && !mkdir($this->backupDirectory, 0700, true)
            && !is_dir($this->backupDirectory)) {
            throw new RuntimeException('Could not create backup storage directory');
        }
        if (!is_writable($this->backupDirectory)) {
            throw new RuntimeException('Backup storage directory is not writable');
        }
        if (!chmod($this->backupDirectory, 0700)) {
            throw new RuntimeException('Could not restrict backup directory permissions');
        }
    }

    private function isValidBackupName(string $name): bool
    {
        return (bool) preg_match(
            '/^lmsdb_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_[a-f0-9]{6}_(manual|scheduled|pre-restore|pre-reset|pre-clean-logs)\.sql\.gz$/',
            $name
        );
    }

    private function schedulePath(): string
    {
        return $this->backupDirectory . DIRECTORY_SEPARATOR . 'schedule.json';
    }

    private function writeSchedule(array $schedule): void
    {
        $this->ensureBackupDirectory();
        $path = $this->schedulePath();
        $temporaryPath = $path . '.tmp';
        $json = json_encode($schedule, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
        if ($json === false || file_put_contents($temporaryPath, $json, LOCK_EX) === false
            || !rename($temporaryPath, $path)) {
            @unlink($temporaryPath);
            throw new RuntimeException('Could not save backup schedule');
        }
        if (!chmod($path, 0600)) {
            throw new RuntimeException('Could not restrict backup schedule permissions');
        }
    }

    private function quoteIdentifier(string $identifier): string
    {
        return '`' . str_replace('`', '``', $identifier) . '`';
    }

    private function resolveClientBinary(string $environmentKey, string $defaultName): string
    {
        $configured = $this->env($environmentKey);
        if ($configured !== '') {
            return $configured;
        }
        if (stripos(PHP_OS, 'WIN') === 0) {
            $xamppBinary = 'C:\\xampp\\mysql\\bin\\' . $defaultName . '.exe';
            if (is_file($xamppBinary)) {
                return $xamppBinary;
            }
            return $defaultName . '.exe';
        }
        return $defaultName;
    }

    private function nullDevice(): string
    {
        return stripos(PHP_OS, 'WIN') === 0 ? 'NUL' : '/dev/null';
    }

    private function withMysqlPassword(callable $callback)
    {
        $password = $this->env('DB_PASS');
        $previousPassword = getenv('MYSQL_PWD');
        putenv('MYSQL_PWD=' . $password);
        try {
            return $callback();
        } finally {
            if ($previousPassword === false) {
                putenv('MYSQL_PWD');
            } else {
                putenv('MYSQL_PWD=' . $previousPassword);
            }
        }
    }

    private function readErrorFile(string $path): string
    {
        $error = is_file($path) ? trim((string) file_get_contents($path)) : '';
        return $error === '' ? '' : substr($error, 0, 2000);
    }

    private function env(string $key): string
    {
        $value = $_ENV[$key] ?? $_SERVER[$key] ?? getenv($key);
        return is_string($value) ? $value : '';
    }
}
