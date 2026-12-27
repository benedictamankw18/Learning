<?php

namespace App\Services;

use App\Config\Database;
use App\Repositories\NotificationPreferenceRepository;
use App\Repositories\SystemSettingsRepository;
use PDO;

/**
 * Sends best-effort email alerts for in-app notifications, honouring the
 * institution's global email switch and each recipient's notification
 * preferences. Transactional account/security emails bypass this service.
 */
class EventEmailService
{
    private const MAX_RECIPIENTS = 50;

    /** Longest/most specific prefixes first. */
    private const CATEGORY_MAP = [
        'grade_report_published_student' => 'grade_updates',
        'grade_report_published' => 'grade_updates',
        'grade_report_approved' => 'grade_updates',
        'grade_report_correction' => 'grade_updates',
        'grade_scale_' => 'grade_updates',
        'grade_level_' => 'grade_updates',
        'grading' => 'grade_updates',
        'assessment_submission_' => 'assignment_submissions',
        'assignment_almost_due' => 'assignment_submissions',
        'assignment_submitted' => 'assignment_submissions',
        'quiz_submitted' => 'assignment_submissions',
        'attendance_reminder' => 'attendance_reminders',
        'attendance_marked' => 'attendance_reminders',
        'timetable_published' => 'schedule_changes',
        'course_schedule_' => 'schedule_changes',
        'lesson_plan_' => 'schedule_changes',
        'announcement' => 'announcements',
        'event_published' => 'announcements',
    ];

    private ?PDO $db = null;
    private ?NotificationPreferenceRepository $preferenceRepo = null;
    private ?SystemSettingsRepository $settingsRepo = null;
    private ?EmailService $emailService;

    public function __construct(?EmailService $emailService = null)
    {
        $this->emailService = $emailService;
    }

    private function db(): PDO
    {
        if ($this->db === null) {
            $this->db = Database::getInstance()->getConnection();
        }
        return $this->db;
    }

    private function preferenceRepo(): NotificationPreferenceRepository
    {
        if ($this->preferenceRepo === null) {
            $this->preferenceRepo = new NotificationPreferenceRepository();
        }
        return $this->preferenceRepo;
    }

    private function settingsRepo(): SystemSettingsRepository
    {
        if ($this->settingsRepo === null) {
            $this->settingsRepo = new SystemSettingsRepository();
        }
        return $this->settingsRepo;
    }

    private function mailer(): EmailService
    {
        if ($this->emailService === null) {
            $this->emailService = new EmailService();
        }
        return $this->emailService;
    }

    public function categoryForType(?string $notificationType): ?string
    {
        $type = strtolower(trim((string) $notificationType));
        if ($type === '') {
            return null;
        }
        foreach (self::CATEGORY_MAP as $prefix => $category) {
            if (str_starts_with($type, $prefix)) {
                return $category;
            }
        }
        return null;
    }

    public function isGloballyEnabled(): bool
    {
        $settings = $this->settingsRepo()->getSettings();
        if (array_key_exists('enable_email_notifications', $settings)
            && (int) $settings['enable_email_notifications'] !== 1) {
            return false;
        }
        return $this->mailer()->isEnabled();
    }

    public function shouldSendToUser(int $userId, string $category): bool
    {
        if ($userId <= 0 || $category === '' || !$this->isGloballyEnabled()) {
            return false;
        }

        $prefs = $this->preferenceRepo()->findByUserId($userId);
        if ($prefs !== null) {
            if ((int) $prefs['email_enabled'] !== 1) {
                return false;
            }
            if (!array_key_exists($category, $prefs) || (int) $prefs[$category] !== 1) {
                return false;
            }
        }

        try {
            $stmt = $this->db()->prepare(
                'SELECT u.email, u.first_name, u.last_name, u.username, u.is_active,
                        p.prefers_email_notifications
                 FROM users u
                 LEFT JOIN parents p ON p.user_id = u.user_id
                 WHERE u.user_id = :user_id
                 LIMIT 1'
            );
            $stmt->execute(['user_id' => $userId]);
            $user = $stmt->fetch(PDO::FETCH_ASSOC);
        } catch (\PDOException $e) {
            error_log('EventEmailService user lookup error: ' . $e->getMessage());
            return false;
        }

        if (!$user || (int) $user['is_active'] !== 1) {
            return false;
        }
        if (array_key_exists('prefers_email_notifications', $user)
            && $user['prefers_email_notifications'] !== null
            && (int) $user['prefers_email_notifications'] !== 1) {
            return false;
        }

        return filter_var((string) $user['email'], FILTER_VALIDATE_EMAIL) !== false;
    }

    /**
     * Dispatch an email for a notification. Failures are logged and never
     * propagated so email delivery cannot disrupt the originating action.
     */
    public function dispatch(array $notification, ?string $category = null): int
    {
        try {
            $category = $category ?: $this->categoryForType($notification['notification_type'] ?? null);
            if ($category === null || !$this->isGloballyEnabled()) {
                return 0;
            }

            $recipients = array_slice($this->resolveRecipients($notification), 0, self::MAX_RECIPIENTS);
            $title = trim((string) ($notification['title'] ?? 'LMS Notification'));
            $message = trim((string) ($notification['message'] ?? ''));
            $link = $this->absoluteLink($notification['link'] ?? null);
            $sent = 0;

            foreach ($recipients as $userId) {
                if (!$this->shouldSendToUser($userId, $category)) {
                    continue;
                }
                $user = $this->recipientDetails($userId);
                if ($user === null) {
                    continue;
                }
                $name = trim(($user['first_name'] ?? '') . ' ' . ($user['last_name'] ?? ''))
                    ?: (string) ($user['username'] ?? 'User');
                $safeTitle = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
                $safeMessage = nl2br(htmlspecialchars($message, ENT_QUOTES, 'UTF-8'));
                $body = '<p>Hello ' . htmlspecialchars($name, ENT_QUOTES, 'UTF-8') . ',</p>'
                    . '<h3>' . $safeTitle . '</h3>'
                    . '<p>' . $safeMessage . '</p>'
                    . ($link !== '' ? '<p><a href="' . htmlspecialchars($link, ENT_QUOTES, 'UTF-8') . '">View in LMS</a></p>' : '');
                $alt = "Hello {$name},\n\n{$title}\n\n{$message}"
                    . ($link !== '' ? "\n\nView in LMS: {$link}" : '');

                if ($this->mailer()->send((string) $user['email'], $title, $body, $name, $alt)) {
                    $sent++;
                }
            }
            return $sent;
        } catch (\Throwable $e) {
            error_log('EventEmailService::dispatch error: ' . $e->getMessage());
            return 0;
        }
    }

    private function recipientDetails(int $userId): ?array
    {
        $stmt = $this->db->prepare(
            'SELECT email, first_name, last_name, username FROM users WHERE user_id = :user_id LIMIT 1'
        );
        $stmt->execute(['user_id' => $userId]);
        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    private function resolveRecipients(array $notification): array
    {
        if (!empty($notification['user_id'])) {
            return [(int) $notification['user_id']];
        }

        $targetRole = strtolower(trim((string) ($notification['target_role'] ?? '')));
        if ($targetRole === '') {
            return [];
        }

        $institutionId = (int) ($notification['institution_id'] ?? 0);
        $sql = 'SELECT DISTINCT u.user_id
                FROM users u
                INNER JOIN user_roles ur ON ur.user_id = u.user_id
                INNER JOIN roles r ON r.role_id = ur.role_id
                WHERE LOWER(r.role_name) = :role
                  AND u.is_active = 1';
        $params = ['role' => $targetRole];
        if ($institutionId > 0) {
            $sql .= ' AND u.institution_id = :institution_id';
            $params['institution_id'] = $institutionId;
        }
        $sql .= ' ORDER BY u.user_id LIMIT ' . self::MAX_RECIPIENTS;

        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);

        return array_map('intval', $stmt->fetchAll(PDO::FETCH_COLUMN));
    }

    private function absoluteLink(?string $link): string
    {
        $link = trim((string) $link);
        if ($link === '' || !str_starts_with($link, '/') || str_starts_with($link, '//')) {
            return '';
        }
        $base = rtrim((string) ($_ENV['FRONTEND_URL'] ?? $_ENV['APP_URL'] ?? ''), '/');
        return $base !== '' ? $base . $link : $link;
    }
}
