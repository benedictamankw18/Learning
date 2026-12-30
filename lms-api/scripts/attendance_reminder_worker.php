<?php

require_once __DIR__ . '/../vendor/autoload.php';

use App\Config\Database;
use App\Repositories\SystemSettingsRepository;
use App\Services\EmailService;
use Dotenv\Dotenv;

$dotenv = Dotenv::createImmutable(__DIR__ . '/../');
$dotenv->safeLoad();

$timezone = $_ENV['APP_TIMEZONE'] ?? 'UTC';
date_default_timezone_set($timezone);

$hour = (int) ($_ENV['ATTENDANCE_REMINDER_HOUR'] ?? 17);
$minute = (int) ($_ENV['ATTENDANCE_REMINDER_MINUTE'] ?? 0);
$now = (int) date('H') * 60 + (int) date('i');
$target = max(0, min(1439, $hour * 60 + $minute));
$windowMinutes = (int) ($_ENV['ATTENDANCE_REMINDER_WINDOW_MINUTES'] ?? 30);
if ($now < $target || $now >= $target + max(1, $windowMinutes)) {
    echo '[' . date('Y-m-d H:i:s') . "] Outside attendance reminder window\n";
    exit(0);
}

try {
    $pdo = Database::getInstance()->getConnection();
    $today = date('Y-m-d');

    $stmt = $pdo->prepare(
        "SELECT DISTINCT
            p.parent_id,
            p.institution_id,
            p.prefers_email_notifications,
            pu.user_id AS parent_user_id,
            pu.email AS parent_email,
            pu.first_name AS parent_first_name,
            s.student_id,
            su.first_name AS student_first_name,
            su.last_name AS student_last_name,
            a.status
         FROM attendance a
         INNER JOIN students s ON s.student_id = a.student_id
         INNER JOIN users su ON su.user_id = s.user_id
         INNER JOIN parent_students ps ON ps.student_id = s.student_id
         INNER JOIN parents p ON p.parent_id = ps.parent_id
         INNER JOIN users pu ON pu.user_id = p.user_id
         LEFT JOIN user_notification_preferences unp ON unp.user_id = p.user_id
         WHERE a.attendance_date = :today
           AND a.status IN ('absent', 'late')
           AND COALESCE(unp.attendance_reminders, 1) = 1
           AND COALESCE(unp.email_enabled, 1) = 1"
    );
    $stmt->execute(['today' => $today]);
    $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC);

    $settings = (new SystemSettingsRepository())->getSettings();
    $globalEmailEnabled = !array_key_exists('enable_email_notifications', $settings)
        || (int) $settings['enable_email_notifications'] === 1;
    $email = new EmailService();
    $emailEnabled = $globalEmailEnabled && $email->isEnabled();
    $sent = 0;

    foreach ($rows as $row) {
        $studentName = trim(($row['student_first_name'] ?? '') . ' ' . ($row['student_last_name'] ?? ''));
        $status = ucfirst((string) $row['status']);
        $title = "Attendance {$status}: {$studentName}";
        $message = "{$studentName} was marked {$row['status']} for {$today}.";
        $parentUserId = (int) $row['parent_user_id'];

        $dedupe = $pdo->prepare(
            "SELECT 1 FROM notifications
             WHERE user_id = :user_id
               AND notification_type = 'attendance_reminder'
               AND title = :title
               AND DATE(created_at) = :today
             LIMIT 1"
        );
        $dedupe->execute([
            'user_id' => $parentUserId,
            'title' => $title,
            'today' => $today,
        ]);

        if (!$dedupe->fetchColumn()) {
            $insert = $pdo->prepare(
                "INSERT INTO notifications
                    (institution_id, sender_id, user_id, target_role, title, message, notification_type, link)
                 VALUES
                    (:institution_id, NULL, :user_id, 'parent', :title, :message, 'attendance_reminder',
                     '/parent/dashboard.html#attendance')"
            );
            $insert->execute([
                'institution_id' => (int) $row['institution_id'],
                'user_id' => $parentUserId,
                'title' => $title,
                'message' => $message,
            ]);
        }

        if ($emailEnabled
            && (int) $row['prefers_email_notifications'] === 1
            && trim((string) $row['parent_email']) !== '') {
            $email->send(
                (string) $row['parent_email'],
                $title,
                '<p>' . htmlspecialchars($message, ENT_QUOTES, 'UTF-8') . '</p>',
                trim((string) $row['parent_first_name'])
            );
            $sent++;
        }
    }

    echo '[' . date('Y-m-d H:i:s') . "] Attendance reminder worker processed " . count($rows) . " record(s); sent {$sent} email(s)\n";
} catch (Throwable $e) {
    fwrite(STDERR, '[' . date('Y-m-d H:i:s') . '] Attendance reminder worker failed: ' . $e->getMessage() . "\n");
    exit(1);
}
