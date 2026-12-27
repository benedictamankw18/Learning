<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;
use PDOException;

class NotificationPreferenceRepository
{
    private PDO $db;

    public function __construct()
    {
        $this->db = Database::getInstance()->getConnection();
    }

    public function findByUserId(int $userId): ?array
    {
        try {
            $stmt = $this->db->prepare(
                'SELECT user_id, email_enabled, desktop_enabled, assignment_submissions,
                        attendance_reminders, grade_updates, schedule_changes,
                        assessment_reminders, announcements, sms_enabled, system_maintenance,
                        created_at, updated_at
                 FROM user_notification_preferences
                 WHERE user_id = :user_id
                 LIMIT 1'
            );
            $stmt->execute(['user_id' => $userId]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            return $row ?: null;
        } catch (PDOException $e) {
            error_log('NotificationPreferenceRepository::findByUserId error: ' . $e->getMessage());
            return null;
        }
    }

    public function getOrCreateForUser(int $userId): array
    {
        $existing = $this->findByUserId($userId);
        if ($existing) {
            return $existing;
        }

        try {
            $stmt = $this->db->prepare(
                'INSERT INTO user_notification_preferences (user_id)
                 VALUES (:user_id)
                 ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)'
            );
            $stmt->execute(['user_id' => $userId]);
        } catch (PDOException $e) {
            error_log('NotificationPreferenceRepository::getOrCreateForUser error: ' . $e->getMessage());
        }

        return $this->findByUserId($userId) ?: [
            'user_id' => $userId,
            'email_enabled' => 1,
            'desktop_enabled' => 0,
            'assignment_submissions' => 1,
            'attendance_reminders' => 1,
            'grade_updates' => 1,
            'schedule_changes' => 1,
            'assessment_reminders' => 1,
            'announcements' => 1,
            'sms_enabled' => 0,
            'system_maintenance' => 1,
        ];
    }

    public function updateForUser(int $userId, array $preferences): array
    {
        $allowed = [
            'email_enabled',
            'desktop_enabled',
            'assignment_submissions',
            'attendance_reminders',
            'grade_updates',
            'schedule_changes',
            'assessment_reminders',
            'announcements',
            'sms_enabled',
            'system_maintenance',
        ];
        $values = [];
        foreach ($allowed as $key) {
            $values[$key] = isset($preferences[$key]) ? ((bool) $preferences[$key] ? 1 : 0) : null;
        }

        try {
            $stmt = $this->db->prepare(
                'INSERT INTO user_notification_preferences (
                    user_id, email_enabled, desktop_enabled, assignment_submissions,
                    attendance_reminders, grade_updates, schedule_changes,
                    assessment_reminders, announcements, sms_enabled, system_maintenance
                 ) VALUES (
                    :user_id, :email_enabled, :desktop_enabled, :assignment_submissions,
                    :attendance_reminders, :grade_updates, :schedule_changes,
                    :assessment_reminders, :announcements, :sms_enabled, :system_maintenance
                 )
                 ON DUPLICATE KEY UPDATE
                    email_enabled = VALUES(email_enabled),
                    desktop_enabled = VALUES(desktop_enabled),
                    assignment_submissions = VALUES(assignment_submissions),
                    attendance_reminders = VALUES(attendance_reminders),
                    grade_updates = VALUES(grade_updates),
                    schedule_changes = VALUES(schedule_changes),
                    assessment_reminders = VALUES(assessment_reminders),
                    announcements = VALUES(announcements),
                    sms_enabled = VALUES(sms_enabled),
                    system_maintenance = VALUES(system_maintenance)'
            );
            $current = $this->getOrCreateForUser($userId);
            $stmt->execute([
                'user_id' => $userId,
                'email_enabled' => $values['email_enabled'] ?? (int) $current['email_enabled'],
                'desktop_enabled' => $values['desktop_enabled'] ?? (int) $current['desktop_enabled'],
                'assignment_submissions' => $values['assignment_submissions'] ?? (int) $current['assignment_submissions'],
                'attendance_reminders' => $values['attendance_reminders'] ?? (int) $current['attendance_reminders'],
                'grade_updates' => $values['grade_updates'] ?? (int) $current['grade_updates'],
                'schedule_changes' => $values['schedule_changes'] ?? (int) $current['schedule_changes'],
                'assessment_reminders' => $values['assessment_reminders'] ?? (int) $current['assessment_reminders'],
                'announcements' => $values['announcements'] ?? (int) $current['announcements'],
                'sms_enabled' => $values['sms_enabled'] ?? (int) $current['sms_enabled'],
                'system_maintenance' => $values['system_maintenance'] ?? (int) $current['system_maintenance'],
            ]);
        } catch (PDOException $e) {
            error_log('NotificationPreferenceRepository::updateForUser error: ' . $e->getMessage());
            throw $e;
        }

        return $this->getOrCreateForUser($userId);
    }
}
