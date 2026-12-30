<?php

namespace App\Controllers;

use App\Config\Database;
use App\Security\AccessControl;
use App\Services\DatabaseManagementService;
use App\Utils\Response;
use Throwable;

class DatabaseManagementController
{
    private DatabaseManagementService $service;

    public function __construct()
    {
        $this->service = new DatabaseManagementService(
            Database::getInstance()->getConnection()
        );
    }

    public function stats(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        try {
            Response::success($this->service->getStats());
        } catch (Throwable $error) {
            $this->serverError('Database stats failed', $error);
        }
    }

    public function listBackups(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        try {
            Response::success($this->service->getBackups());
        } catch (Throwable $error) {
            $this->serverError('Could not load backup history', $error);
        }
    }

    public function createBackup(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        try {
            Response::success($this->service->createBackup('manual'), 'Database backup created');
        } catch (Throwable $error) {
            $this->serverError('Database backup failed', $error);
        }
    }

    public function downloadBackup(array $user, string $name): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        try {
            $path = $this->service->getBackupPath($name);
            header('Content-Type: application/gzip');
            header('Content-Disposition: inline; filename="' . basename($path) . '"');
            header('Content-Length: ' . filesize($path));
            header('X-Content-Type-Options: nosniff');
            readfile($path);
            exit;
        } catch (Throwable $error) {
            error_log('Database backup download failed: ' . $error->getMessage());
            Response::notFound('Backup not found');
        }
    }

    public function deleteBackup(array $user, string $name): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        try {
            $this->service->deleteBackup($name);
            Response::success(null, 'Backup deleted');
        } catch (Throwable $error) {
            error_log('Database backup deletion failed: ' . $error->getMessage());
            Response::notFound('Backup could not be found or deleted');
        }
    }

    public function restoreBackup(array $user, string $name): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        $body = $this->decodeBody();
        if (($body['confirmation'] ?? '') !== 'RESTORE DATABASE') {
            Response::badRequest('Type RESTORE DATABASE to confirm this operation');
            return;
        }
        try {
            Response::success($this->service->restoreBackup($name, $body['confirmation']), 'Database restored');
        } catch (Throwable $error) {
            $this->serverError('Database restore failed', $error);
        }
    }

    public function restoreUpload(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        $confirmation = (string) ($_POST['confirmation'] ?? '');
        if ($confirmation !== 'RESTORE DATABASE') {
            Response::badRequest('Type RESTORE DATABASE to confirm this operation');
            return;
        }
        try {
            Response::success(
                $this->service->restoreUploadedFile($_FILES['backup_file'] ?? [], $confirmation),
                'SQL import completed'
            );
        } catch (Throwable $error) {
            $this->serverError('SQL import failed', $error);
        }
    }

    public function maintenance(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        $body = $this->decodeBody();
        $operation = (string) ($body['operation'] ?? '');
        $allowed = ['optimize', 'analyze', 'repair', 'compact', 'clean_logs'];
        if (!in_array($operation, $allowed, true)) {
            Response::badRequest('Choose a supported database maintenance operation');
            return;
        }
        if ($operation === 'clean_logs' && ($body['confirmation'] ?? '') !== 'CLEAN LOGS') {
            Response::badRequest('Type CLEAN LOGS to confirm deletion of logs older than 90 days');
            return;
        }
        try {
            Response::success($this->service->runMaintenance($operation), 'Maintenance operation completed');
        } catch (Throwable $error) {
            $this->serverError('Database maintenance failed', $error);
        }
    }

    public function reset(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        $body = $this->decodeBody();
        if (($body['confirmation'] ?? '') !== 'RESET DATABASE') {
            Response::badRequest('Type RESET DATABASE to confirm this operation');
            return;
        }
        try {
            Response::success($this->service->resetDatabase($body['confirmation']), 'Database reset completed');
        } catch (Throwable $error) {
            $this->serverError('Database reset failed', $error);
        }
    }

    public function getSchedule(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        try {
            Response::success($this->service->getSchedule());
        } catch (Throwable $error) {
            $this->serverError('Could not load backup schedule', $error);
        }
    }

    public function saveSchedule(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        $body = $this->decodeBody();
        try {
            Response::success($this->service->saveSchedule($body), 'Backup schedule saved');
        } catch (Throwable $error) {
            Response::badRequest($error->getMessage());
        }
    }

    public function deleteSchedule(array $user): void
    {
        if (!$this->requireSuperAdmin($user)) return;
        try {
            $this->service->deleteSchedule();
            Response::success(null, 'Backup schedule removed');
        } catch (Throwable $error) {
            $this->serverError('Could not remove backup schedule', $error);
        }
    }

    private function requireSuperAdmin(array $user): bool
    {
        if (AccessControl::isSuperAdmin($user)) {
            return true;
        }
        Response::forbidden('Super admin access required');
        return false;
    }

    private function decodeBody(): array
    {
        $data = json_decode((string) file_get_contents('php://input'), true);
        return is_array($data) ? $data : [];
    }

    private function serverError(string $message, Throwable $error): void
    {
        error_log($message . ': ' . $error->getMessage());
        Response::serverError($message);
    }
}
